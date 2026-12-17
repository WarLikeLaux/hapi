import { Hono } from 'hono'
import { z } from 'zod'
import type { Store } from '../../store'
import { ProjectDeletionConflict, type SyncEngine } from '../../sync/syncEngine'
import type { WebAppEnv } from '../middleware/auth'
import { requireSyncEngine } from './guards'

const projectIdentitySchema = z.object({
    machineId: z.string().trim().min(1).max(256),
    path: z.string().trim().min(1).max(4096).refine(path => path.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('\\\\')),
})
const projectSchema = projectIdentitySchema.extend({
    alias: z.string().trim().max(80).nullable(),
    section: z.enum(['auto', 'work', 'recent']),
    priority: z.boolean(),
    isDefault: z.boolean(),
    hidden: z.boolean().optional(),
})
const projectsSchema = z.array(projectSchema).max(500)
    .refine(projects => new Set(projects.map(p => JSON.stringify([p.machineId, p.path]))).size === projects.length)
    .refine(projects => projects.filter(p => p.isDefault).length <= 1)
    .refine(projects => projects.every(p => !p.hidden || !p.isDefault))

const projectDeletionSchema = projectIdentitySchema.extend({ revision: z.string().regex(/^[0-9a-f]{64}$/) })

export function createProjectPreferenceRoutes(store: Store, getSyncEngine: () => SyncEngine | null): Hono<WebAppEnv> {
    const app = new Hono<WebAppEnv>()
    app.get('/project-preferences', c => {
        c.header('Cache-Control', 'no-store')
        return c.json({ projects: store.projectPreferences.list(c.get('namespace')) })
    })
    app.put('/project-preferences', async c => {
        const parsed = projectsSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid project preferences' }, 400)
        store.projectPreferences.save(c.get('namespace'), parsed.data)
        c.header('Cache-Control', 'no-store')
        return c.json({ projects: parsed.data })
    })
    app.post('/project-preferences/delete-preview', async c => {
        const parsed = projectIdentitySchema.safeParse(await c.req.json().catch(() => null))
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
