import { describe, expect, it, spyOn } from 'bun:test'
import { Hono } from 'hono'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SignJWT } from 'jose'
import { Store } from '../../store'
import { RpcRegistry } from '../../socket/rpcRegistry'
import { SyncEngine } from '../../sync/syncEngine'
import { createAuthMiddleware, type WebAppEnv } from '../middleware/auth'
import { createProjectPreferenceRoutes } from './projectPreferences'

const secret = new TextEncoder().encode('project-preferences-test-secret')
async function headers(namespace: string) {
    const token = await new SignJWT({ uid: 1, ns: namespace }).setProtectedHeader({ alg: 'HS256' }).sign(secret)
    return { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
}

describe('project preferences', () => {
    it('migrates an existing version 44 database while keeping sessions', () => {
        const dir = mkdtempSync(join(tmpdir(), 'hapi-project-migration-'))
        const path = join(dir, 'hapi.db')
        try {
            const before = new Store(path)
            const session = before.sessions.getOrCreateSession('existing', { path: '/code/old' }, null, 'default')
            before.close()
            const raw = new Database(path)
            raw.exec('DROP TABLE project_preferences; PRAGMA user_version = 44')
            raw.close()
            const after = new Store(path)
            expect(after.sessions.getSessionByNamespace(session.id, 'default')).not.toBeNull()
            expect(after.projectPreferences.list('default')).toEqual([])
            after.close()
        } finally { rmSync(dir, { recursive: true, force: true }) }
    })

    it('persists ordered projects independently of sessions and isolates namespaces', async () => {
        const store = new Store(':memory:')
        try {
            const app = new Hono<WebAppEnv>()
            app.use('/api/*', createAuthMiddleware(secret))
            app.route('/api', createProjectPreferenceRoutes(store, () => null))
            const first = await headers('default')
            const other = await headers('other')
            const projects = [{ machineId: 'm1', path: '/code/hapi', alias: 'HAPI', section: 'work', priority: true, isDefault: true }]
            expect((await app.request('/api/project-preferences', { method: 'PUT', headers: first, body: JSON.stringify(projects) })).status).toBe(200)
            expect(await (await app.request('/api/project-preferences', { headers: first })).json()).toEqual({ projects })
            expect(await (await app.request('/api/project-preferences', { headers: other })).json()).toEqual({ projects: [] })
            expect((await app.request('/api/project-preferences', { method: 'PUT', headers: first, body: JSON.stringify([{ ...projects[0], path: 'relative' }]) })).status).toBe(400)
            expect((await app.request('/api/project-preferences', { method: 'PUT', headers: first, body: JSON.stringify([...projects, { ...projects[0], path: '/other' }]) })).status).toBe(400)
        } finally { store.close() }
    })
})

describe('project deletion', () => {
    const project = { machineId: 'm1', path: '/code/project' }
    const preference = { ...project, alias: null, section: 'auto', priority: false, isDefault: true } as const

    async function fixture() {
        const store = new Store(':memory:')
        const engine = new SyncEngine(store, {} as never, new RpcRegistry(), { broadcast() {} } as never)
        const app = new Hono<WebAppEnv>()
        app.use('/api/*', createAuthMiddleware(secret))
        app.route('/api', createProjectPreferenceRoutes(store, () => engine))
        const auth = await headers('default')
        const preview = (target = project) => app.request('/api/project-preferences/delete-preview', {
            method: 'POST', headers: auth, body: JSON.stringify(target),
        })
        const remove = (revision: string, target = project) => app.request('/api/project-preferences/project', {
            method: 'DELETE', headers: auth, body: JSON.stringify({ ...target, revision }),
        })
        const add = (tag: string, target = project, namespace = 'default') => {
            const session = engine.getOrCreateSession(tag, { ...target, host: 'test' }, null, namespace)
            store.messages.addMessage(session.id, { role: 'user', content: { type: 'text', text: tag } })
            return session.id
        }
        store.projectPreferences.save('default', [preference])
        return { store, engine, add, preview, remove }
    }

    it('deletes only the confirmed machine and path, its preference and messages', async () => {
        const f = await fixture()
        try {
            const target = f.add('archived')
            const active = f.add('active')
            f.engine.handleSessionAlive({ sid: active, time: Date.now() })
            const otherMachine = f.add('other machine', { machineId: 'm2', path: project.path })
            const nested = f.add('other path', { ...project, path: `${project.path}/nested` })
            const otherNamespace = f.add('other namespace', project, 'other')
            const otherPreference = { ...preference, machineId: 'm2', isDefault: false }
            f.store.projectPreferences.save('default', [preference, otherPreference])
            f.store.projectPreferences.save('other', [preference])
            const events: string[] = []
            f.engine.subscribe(event => {
                if (event.type === 'session-removed') {
                    // Subscribers learn about deletion only after both session rows are gone.
                    expect(f.engine.getSession(target)).toBeUndefined()
                    expect(f.engine.getSession(active)).toBeUndefined()
                    events.push(event.sessionId)
                }
            })
            const archive = spyOn(f.engine, 'archiveSession').mockImplementation(async id => {
                f.engine.handleSessionEnd({ sid: id, time: Date.now() })
            })
            const summary = await (await f.preview()).json() as ReturnType<SyncEngine['previewProjectDeletion']>
            expect(summary).toMatchObject({ sessionCount: 2, activeCount: 1 })
            const response = await f.remove(summary.revision)
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ projects: [otherPreference], deletedSessionIds: [target, active].sort() })
            expect(archive.mock.calls).toEqual([[active]])
            expect(events.sort()).toEqual([target, active].sort())
            for (const id of [target, active]) {
                expect(f.store.sessions.getSession(id)).toBeNull()
                expect(f.store.messages.getMessages(id)).toEqual([])
            }
            for (const id of [otherMachine, nested, otherNamespace]) {
                expect(f.store.messages.getMessages(id)).toHaveLength(1)
            }
            expect(f.store.projectPreferences.list('other')).toEqual([preference])
        } finally { f.engine.stop(); f.store.close() }
    })

    it('rejects a stale confirmation and preserves matching history', async () => {
        const f = await fixture()
        try {
            const first = f.add('first')
            const summary = await (await f.preview()).json() as ReturnType<SyncEngine['previewProjectDeletion']>
            const newSession = f.add('newly created')
            const response = await f.remove(summary.revision)
            expect(response.status).toBe(409)
            expect(await response.json()).toMatchObject({ code: 'project_deletion_changed' })
            for (const id of [first, newSession]) expect(f.store.messages.getMessages(id)).toHaveLength(1)
            expect(f.store.projectPreferences.list('default')).toEqual([preference])
        } finally { f.engine.stop(); f.store.close() }
    })

    it('preserves every dialog when an active session cannot be stopped', async () => {
        const f = await fixture()
        try {
            const archived = f.add('archived')
            const active = f.add('active')
            f.engine.handleSessionAlive({ sid: active, time: Date.now() })
            spyOn(f.engine, 'archiveSession').mockRejectedValue(new Error('stop failed'))
            const { revision } = f.engine.previewProjectDeletion('default', project)
            const response = await f.remove(revision)
            expect(response.status).toBe(409)
            expect(await response.json()).toMatchObject({ code: 'project_deletion_blocked' })
            for (const id of [archived, active]) expect(f.store.messages.getMessages(id)).toHaveLength(1)
            expect(f.store.projectPreferences.list('default')).toEqual([preference])
        } finally { f.engine.stop(); f.store.close() }
    })

    it('rolls back deleted rows and keeps the cache if removing project preferences fails', async () => {
        const f = await fixture()
        try {
            const id = f.add('first')
            const preview = f.engine.previewProjectDeletion('default', project)
            spyOn(f.store.projectPreferences, 'save').mockImplementation(() => { throw new Error('test database failure') })
            await expect(f.engine.deleteProject('default', project, preview.revision)).rejects.toThrow('test database failure')
            expect(f.store.messages.getMessages(id)).toHaveLength(1)
            expect(f.engine.getSession(id)).toBeDefined()
            expect(f.store.projectPreferences.list('default')).toEqual([preference])
        } finally { f.engine.stop(); f.store.close() }
    })
})
