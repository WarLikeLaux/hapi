import { Hono } from 'hono'
import { z } from 'zod'
import {
    ProjectDeletionRevisionSchema,
    ProjectIdentitySchema,
    ProjectPreferenceSchema,
    ProjectUpdateSchema,
    type ProjectIdentity,
    type ProjectPreference,
} from '@hapi/protocol/apiTypes'
import type { Machine } from '@hapi/protocol/types'
import type { Store } from '../../store'
import { projectIdentityFromMetadata, sameProject } from '../../store/projectPreferenceStore'
import { ProjectDeletionConflict, type SyncEngine } from '../../sync/syncEngine'
import type { WebAppEnv } from '../middleware/auth'
import { requireSyncEngine } from './guards'

const maxPreferences = 500
const projectsSchema = z.array(ProjectPreferenceSchema).max(maxPreferences)
    .refine(projects => new Set(projects.map(p => JSON.stringify([p.machineId, p.path]))).size === projects.length)
    .refine(projects => projects.filter(p => p.isDefault).length <= 1)
    .refine(projects => projects.every(p => !p.hidden || !p.isDefault))

const projectDeletionSchema = ProjectIdentitySchema.extend({ revision: ProjectDeletionRevisionSchema })
type FolderStatus = 'available' | 'missing' | 'outside' | 'offline' | 'unknown'

function defaultPreference({ machineId, path }: ProjectIdentity): ProjectPreference {
    return { machineId, path, alias: null, section: 'auto', priority: false, isDefault: false }
}

// Inventory and shortcut responses are also used as agent tool results.
function projectView({ avatarDataUrl: _avatar, ...preference }: ProjectPreference) {
    return {
        ...preference,
        name: preference.alias || preference.path.split(/[/\\]/).filter(Boolean).at(-1) || preference.path,
        hidden: Boolean(preference.hidden),
        pinned: preference.priority,
        manualOrder: preference.manualOrder ?? null,
    }
}

async function listProjects(store: Store, engine: SyncEngine | null, namespace: string, machineFilter?: string, checkFolders = true) {
    type Row = ReturnType<typeof projectView> & { configured: boolean; chatCount: number; folderStatus: FolderStatus }
    const machines = new Map<string, { machineId: string; machine: string; online: boolean; rows: Map<string, Row> }>()
    for (const machine of store.machines.getMachinesByNamespace(namespace)) {
        if (machineFilter && machineFilter !== machine.id) continue
        const metadata = machine.metadata as Machine['metadata']
        machines.set(machine.id, {
            machineId: machine.id,
            machine: metadata?.displayName || metadata?.host || machine.id,
            online: Boolean(engine?.getMachineByNamespace(machine.id, namespace)?.active),
            rows: new Map(),
        })
    }

    function addRow(project: ProjectPreference, configured: boolean): Row {
        let group = machines.get(project.machineId)
        if (!group) {
            group = { machineId: project.machineId, machine: project.machineId, online: false, rows: new Map() }
            machines.set(project.machineId, group)
        }
        const existing = group.rows.get(project.path)
        if (existing) return existing
        const row: Row = {
            ...projectView(project), configured, chatCount: 0,
            folderStatus: !engine || group.online ? 'unknown' : 'offline',
        }
        group.rows.set(project.path, row)
        return row
    }

    for (const project of store.projectPreferences.list(namespace)) {
        if (!machineFilter || machineFilter === project.machineId) addRow(project, true)
    }
    for (const session of store.sessions.getSessionsByNamespace(namespace)) {
        const project = projectIdentityFromMetadata(session.metadata)
        if (project && (!machineFilter || machineFilter === project.machineId)) {
            addRow(defaultPreference(project), false).chatCount++
        }
    }

    return await Promise.all([...machines.values()].map(async ({ rows, ...machine }) => {
        if (engine && machine.online && checkFolders) {
            const paths = [...rows.keys()]
            for (let offset = 0; offset < paths.length; offset += 1000) {
                const batch = paths.slice(offset, offset + 1000)
                const result = await engine.checkPathsExist(machine.machineId, batch).catch(() => null)
                if (!result) continue
                const outside = new Set(result.outsideWorkspaceRoots)
                const missing = new Set(result.missingPaths)
                for (const path of batch) {
                    const row = rows.get(path)!
                    if (outside.has(path)) row.folderStatus = 'outside'
                    else if (result.exists[path] === true) row.folderStatus = 'available'
                    else if (missing.has(path)) row.folderStatus = 'missing'
                }
            }
        }
        return { ...machine, projects: [...rows.values()] }
    }))
}

export function createProjectPreferenceRoutes(store: Store, getSyncEngine: () => SyncEngine | null): Hono<WebAppEnv> {
    const app = new Hono<WebAppEnv>()
    function savePreferences(namespace: string, preferences: ProjectPreference[]): void {
        store.projectPreferences.save(namespace, preferences)
        getSyncEngine()?.publishProjectPreferencesChanged(namespace)
    }

    app.get('/project-preferences', c => {
        c.header('Cache-Control', 'no-store')
        return c.json({ projects: store.projectPreferences.list(c.get('namespace')) })
    })
    app.put('/project-preferences', async c => {
        const parsed = projectsSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid project preferences' }, 400)
        savePreferences(c.get('namespace'), parsed.data)
        c.header('Cache-Control', 'no-store')
        return c.json({ projects: parsed.data })
    })
    app.get('/project-preferences/inventory', async c => {
        const machineId = c.req.query('machineId')
        const machines = await listProjects(store, getSyncEngine(), c.get('namespace'), machineId, c.req.query('checkFolders') !== 'false')
        c.header('Cache-Control', 'no-store')
        return c.json({ machines })
    })
    app.post('/project-preferences/shortcut', async c => {
        const parsed = ProjectIdentitySchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid project' }, 400)
        const namespace = c.get('namespace')
        const identity = parsed.data
        const preferences = store.projectPreferences.list(namespace)
        const existing = preferences.find(project => sameProject(project, identity))
        if (existing) return c.json({ project: projectView(existing), added: false })
        if (!store.machines.getMachineByNamespace(identity.machineId, namespace)) {
            return c.json({ error: 'Unknown machine', ...identity }, 404)
        }
        if (preferences.length >= maxPreferences) return c.json({ error: 'Project preference limit reached', ...identity }, 409)
        const project = defaultPreference(identity)
        savePreferences(namespace, [...preferences, project])
        return c.json({ project: projectView(project), added: true })
    })
    app.patch('/project-preferences/shortcut', async c => {
        const parsed = ProjectUpdateSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid project update' }, 400)
        const namespace = c.get('namespace')
        const { machineId, path, alias, section, priority, pinned, hidden, manualOrder } = parsed.data
        const identity = { machineId, path }
        const preferences = store.projectPreferences.list(namespace)
        const index = preferences.findIndex(project => sameProject(project, identity))
        if (index === -1) {
            const exists = store.sessions.getSessionsByNamespace(namespace).some(session => {
                const project = projectIdentityFromMetadata(session.metadata)
                return project && sameProject(project, identity)
            })
            if (!exists) return c.json({ error: 'Unknown project', ...identity }, 404)
            if (preferences.length >= maxPreferences) return c.json({ error: 'Project preference limit reached', ...identity }, 409)
        }
        const current = preferences[index] ?? defaultPreference(identity)
        const project: ProjectPreference = {
            ...current,
            alias: alias === undefined ? current.alias : alias,
            section: section ?? current.section,
            priority: pinned ?? priority ?? current.priority,
            manualOrder: manualOrder === undefined ? current.manualOrder : manualOrder ?? undefined,
            hidden: hidden ?? current.hidden,
            isDefault: hidden ? false : current.isDefault,
        }
        if (index === -1) preferences.push(project)
        else preferences[index] = project
        savePreferences(namespace, preferences)
        return c.json({ project: projectView(project) })
    })
    app.delete('/project-preferences/shortcut', async c => {
        const parsed = ProjectIdentitySchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid project' }, 400)
        const namespace = c.get('namespace')
        const preferences = store.projectPreferences.list(namespace)
        const remaining = preferences.filter(project => !sameProject(project, parsed.data))
        const removed = remaining.length < preferences.length
        if (removed) savePreferences(namespace, remaining)
        return c.json({ ...parsed.data, removed })
    })
    app.post('/project-preferences/delete-preview', async c => {
        const parsed = ProjectIdentitySchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid project' }, 400)
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) return engine
        c.header('Cache-Control', 'no-store')
        return c.json(engine.previewProjectDeletion(c.get('namespace'), parsed.data))
    })
    app.delete('/project-preferences/project', async c => {
        const parsed = projectDeletionSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid project deletion' }, 400)
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) return engine
        try {
            const result = await engine.deleteProject(c.get('namespace'), parsed.data, parsed.data.revision)
            c.header('Cache-Control', 'no-store')
            return c.json(result)
        } catch (error) {
            if (error instanceof ProjectDeletionConflict) {
                return c.json({ error: error.message, code: error.code }, 409)
            }
            throw error
        }
    })
    return app
}
