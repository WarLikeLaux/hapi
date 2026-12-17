import { describe, expect, it, spyOn } from 'bun:test'
import { Hono } from 'hono'
import { Database } from 'bun:sqlite'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

    it('persists badge and thumbnail changes, rejects foreign images and publishes each save', async () => {
        const store = new Store(':memory:')
        const engine = new SyncEngine(store, {} as never, new RpcRegistry(), { broadcast() {} } as never)
        try {
            const app = new Hono<WebAppEnv>()
            app.use('/api/*', createAuthMiddleware(secret))
            app.route('/api', createProjectPreferenceRoutes(store, () => engine))
            const events: string[] = []
            engine.subscribe(event => {
                if (event.type === 'project-preferences-updated') events.push(event.namespace)
            })
            const auth = await headers('default')
            const url = '/api/project-preferences'
            const project = { machineId: 'r3', path: '/code/api', alias: 'Rem', section: 'auto', priority: false, isDefault: false } as const
            const save = (patch: object) => app.request(url, {
                method: 'PUT', headers: auth, body: JSON.stringify([{ ...project, ...patch }]),
            })
            // Transparent 80 x 80 canvas.
            const avatarDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFAAAABQCAYAAACOEfKtAAABK0lEQVR4AezcMQ7CQBAEQYv/P5p4w1U78OmKbINGUB5Sfo9XEgCY+J4HIMAoEHMLBBgFYm6BAKNAzC0QYBSIuQUCjAIxv3GBkWzmAKfH+gK4JpsBwOmxvgCuyWYAcHqsL4BrshkAnB7rC+CabAYAp8f6ArgmmwHA6bG+AK7JZnAI4PzQX7oAxqcBEGAUiLkFAowCMbdAgFEg5hYIMArE3AIBRoGYW+BnAeMHOyW3wPikAAKMAjG3QIBRIOYWCDAKxNwCAUaBmFsgwCgQcwt8EzC+15W5BcbHDhBgFIi5BQKMAjG3QIBRIOYWCDAKxNwCAUaBmF+/wOjn39sAVoHY+wkDjAIxt0CAUSDmFggwCsTcAgFGgZhbIMAoEPMTFxi/8rs5wOgJEGAUiPkfAAD//+alV6wAAAAGSURBVAMAI4AAoUQB40AAAAAASUVORK5CYII='
            const appearance = { avatarDataUrl, colorHue: 0 }
            expect((await save(appearance)).status).toBe(200)
            for (const patch of [{ colorHue: 360 }, { colorHue: -1 }, { avatarDataUrl: 'https://example.org/a.png' },
                { avatarDataUrl: 'data:image/svg+xml;base64,abc' }, { avatarDataUrl: avatarDataUrl + 'a'.repeat(36000) }]) {
                expect((await save(patch)).status).toBe(400)
            }
            expect(await (await app.request(url, { headers: auth })).json()).toEqual({ projects: [{ ...project, ...appearance }] })
            expect(await (await app.request(url + '/inventory', { headers: auth })).text()).not.toContain('base64')
            expect((await save({ avatarDataUrl: null, colorHue: null })).status).toBe(200)
            expect(store.projectPreferences.list('default')).toEqual([{ ...project, avatarDataUrl: null, colorHue: null }])
            expect(events).toEqual(['default', 'default'])
        } finally { engine.stop(); store.close() }
    })

    it('persists ordered projects independently of sessions and isolates namespaces', async () => {
        const store = new Store(':memory:')
        try {
            const app = new Hono<WebAppEnv>()
            app.use('/api/*', createAuthMiddleware(secret))
            app.route('/api', createProjectPreferenceRoutes(store, () => null))
            const first = await headers('default')
            const other = await headers('other')
            const projects = [{ machineId: 'm1', path: '/code/hapi', alias: 'HAPI', section: 'work', manualOrder: 2, priority: true, isDefault: true }]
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
        const inventory = (query = '') => app.request(`/api/project-preferences/inventory${query}`, { headers: auth })
        const shortcut = (method: string, body: unknown) => app.request('/api/project-preferences/shortcut', {
            method, headers: auth, body: JSON.stringify(body),
        })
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
        return { store, engine, add, preview, remove, inventory, shortcut }
    }

    it('lists counted chats and saved shortcuts by machine, without changing preferences', async () => {
        const f = await fixture()
        try {
            const empty = { ...preference, path: '/code/manual', isDefault: false, priority: true, hidden: true }
            const other = { ...project, machineId: 'm2' }
            f.store.machines.getOrCreateMachine('m1', { host: 'R3' }, null, 'default')
            f.store.machines.getOrCreateMachine('m2', { host: 'R4' }, null, 'default')
            f.store.machines.getOrCreateMachine('m3', { host: 'Private' }, null, 'other')
            f.store.projectPreferences.save('default', [preference, empty])
            f.add('archived')
            f.add('another', { ...project, path: project.path + ' ' })
            f.add('same path on other machine', other)
            f.add('separate namespace', project, 'other')
            const check = spyOn(f.engine, 'checkPathsExist').mockResolvedValue({
                exists: { [project.path]: true, [empty.path]: false },
                missingPaths: [empty.path],
            })
            spyOn(f.engine, 'getMachineByNamespace').mockImplementation((id, namespace) =>
                id === 'm1' && namespace === 'default' ? { active: true } as never : undefined,
            )

            const response = await f.inventory()
            expect(response.status).toBe(200)
            expect(response.headers.get('Cache-Control')).toBe('no-store')
            const { machines } = await response.json() as { machines: { machineId: string; projects: unknown[] }[] }
            expect(machines).toEqual(expect.arrayContaining([
                expect.objectContaining({ machineId: 'm1', machine: 'R3', online: true, projects: [
                    expect.objectContaining({ ...project, name: 'project', chatCount: 2, isDefault: true, folderStatus: 'available', configured: true }),
                    expect.objectContaining({ ...empty, chatCount: 0, pinned: true, folderStatus: 'missing', configured: true }),
                ] }),
                expect.objectContaining({ machineId: 'm2', machine: 'R4', online: false, projects: [
                    expect.objectContaining({ ...other, chatCount: 1, hidden: false, folderStatus: 'offline', configured: false }),
                ] }),
            ]))
            expect(machines).toHaveLength(2)
            expect(check.mock.calls).toEqual([['m1', [project.path, empty.path]]])
            expect(await (await f.inventory('?machineId=m1&checkFolders=false')).json()).toMatchObject({
                machines: [{ machineId: 'm1', projects: [{ folderStatus: 'unknown' }, { folderStatus: 'unknown' }] }],
            })
            expect(check.mock.calls).toHaveLength(1)
            expect(f.store.projectPreferences.list('default')).toEqual([preference, empty])
        } finally { f.engine.stop(); f.store.close() }
    })

    it('adds and removes a shortcut on one machine while retaining its chats and other preferences', async () => {
        const f = await fixture()
        try {
            const target = { ...project, machineId: 'm2' }
            f.store.machines.getOrCreateMachine('m2', { host: 'R4' }, null, 'default')
            f.store.machines.getOrCreateMachine('private', { host: 'Private' }, null, 'other')
            const events: string[] = []
            f.engine.subscribe(event => {
                if (event.type === 'project-preferences-updated') events.push(event.namespace)
            })
            expect((await f.shortcut('POST', { ...target, machineId: 'private' })).status).toBe(404)
            expect(await (await f.shortcut('POST', target)).json()).toMatchObject({ added: true, project: { ...target, pinned: false } })
            expect(await (await f.shortcut('POST', target)).json()).toMatchObject({ added: false })
            const id = f.add('chat', target)
            expect(await (await f.shortcut('DELETE', target)).json()).toEqual({ ...target, removed: true })
            expect(await (await f.shortcut('DELETE', target)).json()).toEqual({ ...target, removed: false })
            expect(f.store.projectPreferences.list('default')).toEqual([preference])
            expect(f.store.messages.getMessages(id)).toHaveLength(1)
            expect(await (await f.inventory('?machineId=m2')).json()).toMatchObject({
                machines: [{ projects: [{ ...target, chatCount: 1, configured: false }] }],
            })
            expect(events).toEqual(['default', 'default'])
        } finally { f.engine.stop(); f.store.close() }
    })

    it('lists, updates and resets only the requested project rank', async () => {
        const f = await fixture()
        try {
            const other = { ...project, machineId: 'm2' }
            f.add('other host', other)
            for (const manualOrder of [-1, 0.5, '2']) {
                expect((await f.shortcut('PATCH', { ...other, manualOrder })).status).toBe(400)
            }
            expect((await f.shortcut('PATCH', { ...other, manualOrder: 0 })).status).toBe(200)
            await f.shortcut('PATCH', { ...other, alias: 'Rem' })
            expect(await (await f.inventory('?machineId=m2')).json()).toMatchObject({
                machines: [{ projects: [{ ...other, alias: 'Rem', manualOrder: 0 }] }],
            })
            expect(await (await f.shortcut('PATCH', { ...other, manualOrder: null })).json()).toMatchObject({
                project: { ...other, alias: 'Rem', manualOrder: null },
            })
            const [untouched, reset] = f.store.projectPreferences.list('default')
            expect(untouched).toEqual(preference)
            expect(reset).not.toHaveProperty('manualOrder')
        } finally { f.engine.stop(); f.store.close() }
    })

    it('updates alias, section, priority and visibility on existing projects and clears a hidden default', async () => {
        const f = await fixture()
        try {
            const id = f.add('kept chat')
            const edited = { ...project, alias: 'Renamed', section: 'work', priority: true, hidden: true }
            expect(await (await f.shortcut('PATCH', edited)).json()).toMatchObject({
                project: { ...edited, name: 'Renamed', pinned: true, isDefault: false },
            })
            const shown = { ...project, hidden: false, pinned: false, alias: null }
            expect(await (await f.shortcut('PATCH', shown)).json()).toMatchObject({
                project: { ...shown, name: 'project', priority: false, section: 'work', isDefault: false },
            })
            expect((await f.shortcut('PATCH', { ...project, priority: true, pinned: false })).status).toBe(400)
            expect((await f.shortcut('PATCH', { ...shown, path: '/code/typo' })).status).toBe(404)
            const automatic = { ...project, path: '/code/automatic' }
            f.add('first chat on automatic', automatic)
            expect(await (await f.shortcut('PATCH', { ...automatic, hidden: true })).json()).toMatchObject({
                project: { ...automatic, hidden: true },
            })
            expect(f.store.messages.getMessages(id)).toHaveLength(1)
        } finally { f.engine.stop(); f.store.close() }
    })

    it('deletes only the confirmed machine and path, its preference and messages', async () => {
        const f = await fixture()
        const path = mkdtempSync(join(tmpdir(), 'hapi-project-delete-'))
        const identity = { ...project, path }
        const file = join(path, 'keep.txt')
        try {
            writeFileSync(file, 'Preserve the project files')
            const target = f.add('archived', identity)
            const active = f.add('active', identity)
            f.engine.handleSessionAlive({ sid: active, time: Date.now() })
            const otherMachine = f.add('other machine', { ...identity, machineId: 'm2' })
            const nested = f.add('other path', { ...identity, path: join(path, 'nested') })
            const otherNamespace = f.add('other namespace', identity, 'other')
            const otherPreference = { ...preference, path, machineId: 'm2', isDefault: false }
            f.store.projectPreferences.save('default', [{ ...preference, path }, otherPreference])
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
            const summary = await (await f.preview(identity)).json() as ReturnType<SyncEngine['previewProjectDeletion']>
            expect(summary).toMatchObject({ sessionCount: 2, activeCount: 1 })
            const response = await f.remove(summary.revision, identity)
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
            expect(readFileSync(file, 'utf8')).toBe('Preserve the project files')
            expect(await (await f.inventory('?machineId=m1')).json()).toMatchObject({
                machines: [{ projects: [{ path: join(path, 'nested') }] }],
            })
        } finally { f.engine.stop(); f.store.close(); rmSync(path, { recursive: true, force: true }) }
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
