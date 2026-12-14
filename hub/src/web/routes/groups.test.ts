import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionGroupSchema, type SessionGroup, type SessionGroupLifecycleResult, type SyncEvent } from '@hapi/protocol'
import { SessionSchema } from '@hapi/protocol/schemas'
import { Store } from '../../store'
import { SyncEngine } from '../../sync/syncEngine'
import type { RpcGateway } from '../../sync/rpcGateway'
import { RpcRegistry } from '../../socket/rpcRegistry'
import type { WebAppEnv } from '../middleware/auth'
import { createGroupsRoutes } from './groups'
import { createMachinesRoutes } from './machines'
import { createSessionsRoutes } from './sessions'
import { MACHINE_CAPABILITIES } from '@hapi/protocol'

function fixture(path = ':memory:') {
    const store = new Store(path)
    const events: SyncEvent[] = []
    const engine = new SyncEngine(store, {} as never, new RpcRegistry(), { broadcast: (event: SyncEvent) => events.push(event) } as never)
    const a = engine.getOrCreateSession('a', { path: '/work', host: 'test', name: 'Coordinator', lifecycleState: 'running' }, null, 'team')
    const b = engine.getOrCreateSession('b', { path: '/work', host: 'test', flavor: 'codex', name: 'Worker' }, { requests: { q: { tool: 'AskUserQuestion', arguments: {}, createdAt: Date.now() } } }, 'team')
    const foreign = engine.getOrCreateSession('foreign', { path: '/work', host: 'test' }, null, 'other')
    const app = new Hono<WebAppEnv>()
    app.use('*', async (c, next) => { c.set('namespace', c.req.header('X-Namespace') ?? 'team'); await next() })
    app.route('/api', createGroupsRoutes(() => engine))
    app.route('/api', createMachinesRoutes(() => engine))
    app.route('/api', createSessionsRoutes(() => engine))
    const send = (path: string, method = 'GET', body?: unknown, namespace = 'team') => app.request(`/api${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Namespace': namespace }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const create = async (name: string) => (await (await send('/groups', 'POST', { name })).json() as { group: SessionGroup }).group
    return { store, engine, events, a, b, foreign, send, create, close: () => { engine.stop(); store.close() } }
}

describe('user-owned groups through hub API', () => {
    it('persists tab order, pins and independent history through migration and reopen', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'hapi-groups-'))
        const path = join(dir, 'hub.db')
        // Start with the previously shipped schema and existing chats.
        let f = fixture(path)
        const oldId = f.a.id
        f.store.messages.addMessage(oldId, { role: 'user', content: { type: 'text', text: 'Independent history' } })
        f.close()
        const db = new Database(path)
        db.exec('DROP TABLE session_group_members; DROP TABLE session_groups; PRAGMA user_version = 38')
        db.close()
        f = fixture(path)
        try {
            const group = await f.create('HAPI')
            const saved = await (await f.send(`/groups/${group.id}`, 'PUT', { ...group, pinned: true, name: 'HAPI workspace', members: [{ sessionId: f.b.id, pinned: false }, { sessionId: oldId, pinned: true }] })).json() as { group: SessionGroup }
            expect(saved.group.pinned).toBe(true)
            expect(saved.group.members).toEqual([{ sessionId: oldId, pinned: true }, { sessionId: f.b.id, pinned: false }])
            expect(f.events.at(-1)).toEqual({ type: 'groups-updated', namespace: 'team' })
            f.close()
            f = fixture(path)
            const info = await (await f.send(`/groups/${group.id}`)).json() as { group: SessionGroup; sessions: { id: string; metadata: { lifecycleState: string } }[] }
            expect(info.group).toEqual(saved.group)
            expect(info.sessions.map(s => s.id)).toEqual([oldId, f.b.id])
            expect(info.sessions[0].metadata.lifecycleState).toBe('running')
            expect(f.store.messages.getMessages(oldId)[0].content).toEqual({ role: 'user', content: { type: 'text', text: 'Independent history' } })
            expect(f.store.messages.getMessages(f.b.id)).toHaveLength(0)
            expect((await (await f.send(`/sessions/${oldId}/group`)).json() as { group: SessionGroup }).group.id).toBe(group.id)
        } finally { f.close(); rmSync(dir, { recursive: true, force: true }) }
    })

    it('migrates existing groups and rejects metadata-only parking without touching chats', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'hapi-group-park-'))
        const path = join(dir, 'hub.db')
        let f = fixture(path)
        try {
            const created = await f.create('Workspace')
            const group = f.store.groups.update('team', created.id, { ...created, members: [{ sessionId: f.a.id, pinned: true }] })
            f.close()
            const legacy = new Database(path)
            legacy.exec('ALTER TABLE session_groups DROP COLUMN parked; ALTER TABLE session_groups DROP COLUMN closed; PRAGMA user_version = 41')
            legacy.close()
            f = fixture(path)
            const response = await f.send(`/groups/${group.id}`, 'PUT', { ...group, parked: true })
            expect(response.status).toBe(409)
            expect(f.store.groups.get('team', group.id)).toEqual(group)
        } finally { f.close(); rmSync(dir, { recursive: true, force: true }) }
    })

    it('migrates surviving archived membership without fabricating a closing time', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'hapi-group-history-'))
        const path = join(dir, 'hub.db')
        let f = fixture(path)
        try {
            const group = await f.create('Workspace')
            f.store.groups.add('team', group.id, f.a.id)
            const archivedId = f.a.id
            f.store.groups.add('team', group.id, f.b.id)
            f.close()
            const legacy = new Database(path)
            legacy.exec('ALTER TABLE session_group_members DROP COLUMN closed_individually; PRAGMA user_version = 54')
            legacy.query("UPDATE sessions SET metadata = json_set(metadata, '$.lifecycleState', 'archived') WHERE id = ?").run(archivedId)
            legacy.close()
            f = fixture(path)
            expect(f.store.groups.get('team', group.id)).toMatchObject({
                members: [{ sessionId: f.b.id, pinned: false }],
                closedChats: [{ sessionId: archivedId, title: 'Coordinator', closedAt: null }],
            })
        } finally { f.close(); rmSync(dir, { recursive: true, force: true }) }
    })

    it.each([
        { thinking: true },
        { backgroundTaskCount: 1 },
        { agentState: { requests: { q: { tool: 'AskUserQuestion', arguments: {}, createdAt: 1 } } } },
        { agentState: { requests: { q: { tool: 'Bash', arguments: {}, createdAt: 1 } } } },
        { agentState: { codexAsyncQuestions: { q: { tool: 'request_user_input_async', arguments: {}, createdAt: 1 } } } },
    ])('rejects parking the whole group before stopping any chat when a member is busy: %j', async patch => {
        const f = fixture()
        try {
            const created = await f.create('Workspace')
            const group = f.store.groups.update('team', created.id, { ...created, members: [
                { sessionId: f.a.id, pinned: true }, { sessionId: f.b.id, pinned: false },
            ] })
            Object.assign(f.engine.getSession(f.b.id)!, patch)
            let kills = 0
            ;(f.engine as unknown as { rpcGateway: { killSession: () => Promise<object> } }).rpcGateway.killSession = async () => { kills++; return {} }
            const response = await f.send(`/groups/${group.id}/park`, 'POST', { version: group.version })
            expect(response.status).toBe(409)
            expect(await response.json()).toMatchObject({ code: 'session_busy' })
            expect(kills).toBe(0)
            expect(f.store.groups.get('team', group.id)).toEqual(group)
        } finally { f.close() }
    })

    it.each(['close', 'park'] as const)('%s stops all chats without losing tabs or history and reopens them after hub restart', async action => {
        const dir = mkdtempSync(join(tmpdir(), 'hapi-group-close-'))
        const path = join(dir, 'hub.db')
        let f = fixture(path)
        const members = ['one', 'two'].map(name => f.engine.getOrCreateSession(`pty-${name}`, {
            path: '/work', host: 'test', flavor: 'agy', machineId: 'runner', agySessionId: `native-${name}`, lifecycleState: 'running',
        }, { startingMode: 'pty' }, 'team'))
        const created = await f.create('Workspace')
        let group = f.store.groups.update('team', created.id, { ...created, members: members.map((session, index) => ({ sessionId: session.id, pinned: index === 0 })) })
        f.store.messages.addMessage(members[0].id, { role: 'user', content: { type: 'text', text: 'Keep history' } })
        const rpc = (f.engine as unknown as { rpcGateway: { killSession: (id: string) => Promise<unknown>; stopRunnerSession: () => Promise<string> } }).rpcGateway
        const stopped: string[] = []
        rpc.killSession = async id => { stopped.push(id); return {} }
        rpc.stopRunnerSession = async () => 'stopped'
        try {
            expect((await f.send(`/groups/${group.id}/${action}`, 'POST', { version: group.version }, 'other')).status).toBe(404)
            const result = await (await f.send(`/groups/${group.id}/${action}`, 'POST', { version: group.version })).json() as SessionGroupLifecycleResult
            expect(result.failures).toEqual([])
            expect(stopped).toEqual(members.map(session => session.id))
            expect(result.group).toMatchObject({ closed: action === 'close', parked: action === 'park', members: group.members })
            for (const session of members) {
                expect(f.engine.getSession(session.id)?.metadata).toMatchObject({ lifecycleState: action === 'park' ? 'parked' : 'archived', restoreOnRestart: false })
                expect(f.engine.getSession(session.id)?.active).toBe(false)
            }
            expect((await f.send(`/groups/${group.id}/reopen`, 'POST', { version: group.version })).status).toBe(409)
            f.close()
            f = fixture(path)
            group = f.store.groups.get('team', group.id)!
            expect(group.members).toEqual(result.group.members)
            const internals = f.engine as unknown as {
                machineCache: unknown; waitForSessionActive: unknown; waitForSessionReady: unknown;
                rpcGateway: { spawnSession: (...args: unknown[]) => Promise<unknown> }
            }
            internals.machineCache = { getOnlineMachinesByNamespace: () => [{ id: 'runner', metadata: { host: 'test' } }], expireInactive() {} }
            internals.waitForSessionActive = async () => true
            internals.waitForSessionReady = async () => 'ready'
            internals.rpcGateway.spawnSession = async (...args) => ({ type: 'success', sessionId: args[12] })
            const reopened = await (await f.send(`/groups/${group.id}/reopen`, 'POST', { version: group.version })).json() as SessionGroupLifecycleResult
            expect(reopened.failures).toEqual([])
            expect(reopened.group).toMatchObject({ closed: false, parked: false, members: group.members })
            for (const session of members) expect(f.engine.getSession(session.id)?.active).toBe(true)
            expect(f.store.messages.getMessages(members[0].id)).toHaveLength(1)
        } finally { f.close(); rmSync(dir, { recursive: true, force: true }) }
    })

    it('does not stop a chat that becomes busy after the group preflight', async () => {
        const f = fixture()
        try {
            f.store.sessions.updateSessionAgentState(f.b.id, null, f.b.agentStateVersion, 'team')
            f.engine.getSession(f.b.id)!.agentState = null
            const created = await f.create('Workspace')
            const group = f.store.groups.update('team', created.id, { ...created, members: [
                { sessionId: f.a.id, pinned: true }, { sessionId: f.b.id, pinned: false },
            ] })
            const killed: string[] = []
            ;(f.engine as unknown as { rpcGateway: { killSession: (id: string) => Promise<object> } }).rpcGateway.killSession = async id => {
                killed.push(id)
                f.engine.getSession(f.b.id)!.thinking = true
                return {}
            }
            const result = await (await f.send(`/groups/${group.id}/park`, 'POST', { version: group.version })).json() as SessionGroupLifecycleResult
            expect(killed).toEqual([f.a.id])
            expect(result.failures).toEqual([{ sessionId: f.b.id, message: 'Chat is working or waiting for a reply. Wait for it to finish before parking.' }])
            expect(result.group).toMatchObject({ parked: false, closed: false, members: group.members })
            expect(f.engine.getSession(f.a.id)?.metadata?.lifecycleState).toBe('parked')
            expect(f.engine.getSession(f.b.id)?.metadata?.lifecycleState).not.toBe('parked')
        } finally { f.close() }
    })

    it.each(['close', 'park'] as const)('%s reports partial stop failures, blocks concurrent edits and retries only remaining chats', async action => {
        const f = fixture()
        f.store.sessions.updateSessionAgentState(f.b.id, null, f.b.agentStateVersion, 'team')
        f.engine.getSession(f.b.id)!.agentState = null
        const created = await f.create('Workspace')
        const group = f.store.groups.update('team', created.id, { ...created, members: [{ sessionId: f.a.id, pinned: true }, { sessionId: f.b.id, pinned: false }] })
        const rpc = (f.engine as unknown as { rpcGateway: { killSession: (id: string) => Promise<unknown> } }).rpcGateway
        let unlock!: () => void
        const blocked = new Promise<void>(resolve => { unlock = resolve })
        let started!: () => void
        const began = new Promise<void>(resolve => { started = resolve })
        rpc.killSession = async id => {
            if (id === f.a.id) { started(); await blocked; return {} }
            throw new Error('Runner offline')
        }
        try {
            const closing = f.send(`/groups/${group.id}/${action}`, 'POST', { version: group.version })
            await began
            const current = f.store.groups.get('team', group.id)!
            expect((await f.send(`/groups/${group.id}`, 'PUT', { ...current, members: [] })).status).toBe(409)
            expect((await f.send(`/groups/${group.id}/reopen`, 'POST', { version: current.version })).status).toBe(409)
            unlock()
            const result = await (await closing).json() as SessionGroupLifecycleResult
            expect(result.failures).toEqual([{ sessionId: f.b.id, message: 'Runner offline' }])
            expect(result.group).toMatchObject({ closed: action === 'close', parked: false, members: group.members })
            const calls: string[] = []
            rpc.killSession = async id => { calls.push(id); return {} }
            const retry = await (await f.send(`/groups/${group.id}/${action}`, 'POST', { version: result.group.version })).json() as SessionGroupLifecycleResult
            expect(retry.failures).toEqual([])
            expect(calls).toEqual([f.b.id])
            const reopen = await (await f.send(`/groups/${group.id}/reopen`, 'POST', { version: retry.group.version })).json() as SessionGroupLifecycleResult
            expect(reopen.failures.map(failure => failure.sessionId)).toEqual([f.a.id, f.b.id])
            expect(reopen.group).toMatchObject({ closed: true, members: group.members })
        } finally { unlock(); f.close() }
    })

    it('replays durable group creation across retries and restart, scoped by namespace', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'hapi-group-create-'))
        const path = join(dir, 'hub.db')
        let f = fixture(path)
        const existing = await f.create('Existing group')
        f.store.groups.add('team', existing.id, f.b.id)
        f.close()
        const previousDb = new Database(path)
        previousDb.exec('DROP TABLE session_group_creation_requests; PRAGMA user_version = 39')
        previousDb.close()
        f = fixture(path)
        const input = { name: '  MCP workspace  ', requestId: 'create-1' }
        const create = async (namespace = 'team', body = input) => {
            const response = await f.send('/groups', 'POST', body, namespace)
            expect(response.status).toBe(201)
            return (await response.json() as { group: SessionGroup }).group
        }
        try {
            const [group, concurrent] = await Promise.all([create(), create()])
            expect(concurrent.id).toBe(group.id)
            expect(group.name).toBe('MCP workspace')
            expect(group.members).toEqual([])
            expect(f.events.at(-1)).toEqual({ type: 'groups-updated', namespace: 'team' })
            expect(f.store.groups.forSession('team', f.a.id)).toBeNull()
            // A later user rename is retained; retries compare the original creation input.
            f.store.groups.update('team', group.id, { ...group, name: 'Renamed', members: [{ sessionId: f.a.id, pinned: true }] })
            f.close()
            f = fixture(path)
            const retried = await create()
            expect(retried).toMatchObject({ id: group.id, name: 'Renamed', members: [{ sessionId: f.a.id, pinned: true }] })
            expect((await f.send('/groups', 'POST', { ...input, name: 'Another' })).status).toBe(409)
            expect(f.store.groups.list('team')).toHaveLength(2)
            expect(f.store.groups.get('team', existing.id)?.members).toEqual([{ sessionId: f.b.id, pinned: false }])
            expect((await create('other')).id).not.toBe(group.id)
            expect((await create('team', { ...input, requestId: 'create-2' })).id).not.toBe(group.id)
            for (const name of ['', '   ', 'x'.repeat(121)]) {
                expect((await f.send('/groups', 'POST', { name, requestId: 'invalid' })).status).toBe(400)
            }
            expect((await f.send('/groups', 'POST', { name: 'Valid', requestId: ' ' })).status).toBe(400)
        } finally { f.close(); rmSync(dir, { recursive: true, force: true }) }
    })

    it('moves a chat atomically, rejects stale device edits and detaches without changing the chat', async () => {
        const f = fixture()
        try {
            const first = await f.create('First')
            const second = await f.create('Second')
            const before = f.store.sessions.getSession(f.a.id)
            const original = (await (await f.send(`/groups/${first.id}`, 'PUT', { ...first, members: [{ sessionId: f.a.id, pinned: true }] })).json() as { group: SessionGroup }).group
            const moved = (await (await f.send(`/groups/${second.id}`, 'PUT', { ...second, members: [{ sessionId: f.a.id, pinned: false }] })).json() as { group: SessionGroup }).group
            expect((await (await f.send(`/groups/${first.id}`)).json() as { group: SessionGroup }).group.members).toEqual([])
            expect((await f.send(`/groups/${first.id}`, 'PUT', original)).status).toBe(409)
            expect((await f.send(`/groups/${second.id}`, 'PUT', { ...moved, members: [] })).status).toBe(200)
            expect((await (await f.send(`/sessions/${f.a.id}/group`)).json() as { group: SessionGroup | null }).group).toBeNull()
            expect(f.store.sessions.getSession(f.a.id)).toEqual(before)
            expect((await f.send(`/groups/${first.id}/members`, 'POST', { sessionId: f.a.id })).status).toBe(200)
            const version = f.store.groups.get('team', first.id)!.version
            expect((await f.send(`/groups/${first.id}/members`, 'POST', { sessionId: f.a.id })).status).toBe(200)
            expect(f.store.groups.get('team', first.id)!.version).toBe(version)
            // Session deletion removes only membership, leaving the workspace available.
            await f.engine.deleteSession(f.a.id)
            expect(f.store.groups.get('team', first.id)?.members).toEqual([])
            expect(f.events.at(-1)).toEqual({ type: 'groups-updated', namespace: 'team' })
        } finally { f.close() }
    })

    it.each(['archive', 'park'] as const)('keeps individual %s reversible until runner cleanup is confirmed', async action => {
        const f = fixture()
        try {
            const chat = f.engine.getOrCreateSession('stopping', {
                path: '/work', host: 'test', flavor: 'codex', machineId: 'runner', startedBy: 'runner', lifecycleState: 'running',
            }, null, 'team')
            f.engine.handleSessionAlive({ sid: chat.id, time: Date.now(), thinking: false, mode: 'remote' })
            const group = await f.create('Workspace')
            f.store.groups.add('team', group.id, chat.id)
            const rpc = (f.engine as unknown as { rpcGateway: RpcGateway }).rpcGateway
            rpc.killSession = async () => ({})
            let confirmCleanup!: (status: 'stopped' | 'still_alive') => void
            let runnerStarted!: () => void
            const waitingForRunner = new Promise<void>(resolve => { runnerStarted = resolve })
            rpc.stopRunnerSession = () => new Promise(resolve => {
                confirmCleanup = resolve
                runnerStarted()
            })

            const request = f.send(`/sessions/${chat.id}/${action}`, 'POST', {})
            try {
                await waitingForRunner
                const row = f.store.sessions.getSession(chat.id)!
                // The CLI can send its final archive write before the runner replies.
                const result = f.store.sessions.updateSessionMetadata(chat.id, {
                    ...row.metadata as object, lifecycleState: 'archived', summary: { text: 'Final summary', updatedAt: Date.now() },
                }, row.metadataVersion, 'team')
                expect(result.result).toBe('success')
            } finally {
                confirmCleanup(action === 'park' ? 'stopped' : 'still_alive')
            }

            const response = await request
            expect(response.status).toBe(action === 'park' ? 200 : 409)
            expect(f.store.groups.forSession('team', chat.id)?.id).toBe(group.id)
            expect(f.store.sessions.getSession(chat.id)?.metadata).toMatchObject({
                lifecycleState: action === 'park' ? 'parked' : 'running',
                summary: { text: 'Final summary' },
            })
        } finally { f.close() }
    })

    it('keeps individual archives in group history across group edits and lifecycle actions', async () => {
        const f = fixture()
        try {
            const group = await f.create('HAPI')
            f.store.groups.add('team', group.id, f.a.id)
            f.store.groups.add('team', group.id, f.b.id)
            f.store.messages.addMessage(f.a.id, { role: 'user', content: { type: 'text', text: 'Keep history' } })
            const beforeClose = f.store.groups.get('team', group.id)!
            const rpc = (f.engine as unknown as { rpcGateway: { killSession: () => Promise<unknown> } }).rpcGateway
            rpc.killSession = async () => ({})
            await f.engine.archiveSession(f.a.id)
            expect(f.store.groups.get('team', group.id)?.members.map(m => m.sessionId)).toEqual([f.b.id])
            const afterClose = f.store.groups.get('team', group.id)!
            const closedAt = f.engine.getSession(f.a.id)?.metadata?.lifecycleStateSince ?? 0
            expect(closedAt).toBeGreaterThan(0)
            expect(SessionGroupSchema.parse(afterClose).closedChats).toEqual([
                { sessionId: f.a.id, title: 'Coordinator', closedAt },
            ])
            expect(f.store.groups.forSession('team', f.a.id)?.id).toBe(group.id)
            expect(f.store.messages.getMessages(f.a.id)).toHaveLength(1)
            expect((await f.send(`/groups/${group.id}`, 'PUT', beforeClose)).status).toBe(409)
            expect((await f.send(`/groups/${group.id}/members`, 'POST', { sessionId: f.a.id })).status).toBe(400)
            // Native self-close uses the same metadata owner as hub archive.
            const worker = f.store.sessions.getSession(f.b.id)!
            expect(f.store.sessions.updateSessionMetadata(f.b.id, { ...worker.metadata as object, lifecycleState: 'archived', lifecycleStateSince: closedAt + 1 }, worker.metadataVersion, 'team').result).toBe('success')
            expect(f.store.groups.get('team', group.id)?.members).toEqual([])
            const closed = f.store.groups.get('team', group.id)!
            expect(closed.closedChats?.map(chat => chat.sessionId)).toEqual([f.b.id, f.a.id])
            const renamed = f.store.groups.update('team', group.id, { ...closed, name: 'Renamed' })
            expect(renamed.closedChats).toEqual(closed.closedChats)
            const stopped = await (await f.send(`/groups/${group.id}/close`, 'POST', { version: renamed.version })).json() as SessionGroupLifecycleResult
            const reopened = await (await f.send(`/groups/${group.id}/reopen`, 'POST', { version: stopped.group.version })).json() as SessionGroupLifecycleResult
            expect(reopened).toMatchObject({ group: { closed: false, members: [], closedChats: closed.closedChats }, failures: [] })
            await f.engine.renameSession(f.a.id, 'Renamed archived chat')
            expect(f.store.groups.get('team', group.id)?.closedChats?.[1]).toEqual({
                sessionId: f.a.id, title: 'Renamed archived chat', closedAt,
            })
            const archived = f.store.sessions.getSession(f.a.id)!
            expect(f.store.sessions.updateSessionMetadata(f.a.id, { ...archived.metadata as object, lifecycleState: 'running' }, archived.metadataVersion, 'team', { allowUnarchive: true }).result).toBe('success')
            expect(f.store.groups.forSession('team', f.a.id)?.members).toEqual([{ sessionId: f.a.id, pinned: false }])
            expect(f.events.some(e => e.type === 'groups-updated' && e.namespace === 'team')).toBe(true)
        } finally { f.close() }
    })

    it('persists user protection and rejects agent archive before any stop, read or group change', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'hapi-close-protection-'))
        const path = join(dir, 'hub.db')
        let f = fixture(path)
        try {
            const group = await f.create('Protected workspace')
            f.store.groups.add('team', group.id, f.a.id)
            const session = `/sessions/${f.a.id}`
            expect((await f.send(`${session}/agent-close`)).status).toBe(200)
            expect((await f.send(`${session}/agent-close-protection`, 'PUT', { protected: true }, 'other')).status).toBe(403)
            expect((await f.send(`${session}/agent-close-protection`, 'PUT', { protected: true })).status).toBe(200)
            f.close()
            f = fixture(path)
            Object.assign(f.engine.getSession(f.a.id)!, { active: true })
            const detail = await (await f.send(session)).json() as { session: unknown }
            expect(SessionSchema.parse(detail.session).metadata?.agentCloseProtected).toBe(true)
            const before = f.store.sessions.getSession(f.a.id)
            const beforeGroup = f.store.groups.get('team', group.id)
            let kills = 0
            const rpc = (f.engine as unknown as { rpcGateway: { killSession: () => Promise<object> } }).rpcGateway
            rpc.killSession = async () => { kills++; return {} }
            for (const body of [undefined, {}, { markRead: true }, { source: 'agent' }]) {
                const denied = body ? await f.send(`${session}/archive`, 'POST', body) : await f.send(`${session}/agent-close`)
                expect(denied.status).toBe(403)
                expect(await denied.json()).toMatchObject({ code: 'session_agent_close_protected' })
            }
            expect(kills).toBe(0)
            expect(f.store.sessions.getSession(f.a.id)).toEqual(before)
            expect(f.store.groups.get('team', group.id)).toEqual(beforeGroup)
            expect(f.engine.getSession(f.a.id)?.active).toBe(true)
            expect((await f.send(`${session}/archive`, 'POST', { source: 'user' })).status).toBe(200)
            expect(kills).toBe(1)
            expect(f.store.groups.get('team', group.id)?.closedChats?.[0]?.sessionId).toBe(f.a.id)
            expect((await f.send(`${session}/agent-close-protection`, 'PUT', { protected: false })).status).toBe(200)
            expect((await f.send(`${session}/agent-close`)).status).toBe(200)
        } finally { f.close(); rmSync(dir, { recursive: true, force: true }) }
    })

    it('rejects foreign groups and chats without partial membership changes', async () => {
        const f = fixture()
        try {
            const group = await f.create('Private')
            expect((await f.send(`/groups/${group.id}`, 'GET', undefined, 'other')).status).toBe(404)
            expect((await (await f.send('/groups', 'GET', undefined, 'other')).json() as { groups: SessionGroup[] }).groups).toEqual([])
            expect((await f.send(`/groups/${group.id}`, 'PUT', { ...group, members: [{ sessionId: f.a.id, pinned: true }, { sessionId: f.foreign.id, pinned: false }] })).status).toBe(404)
            expect((await (await f.send(`/groups/${group.id}`)).json() as { group: SessionGroup }).group).toEqual(group)
            expect((await f.send(`/sessions/${f.foreign.id}/group`)).status).toBe(403)
            expect((await f.send(`/groups/${group.id}/members`, 'POST', { sessionId: f.foreign.id })).status).toBe(404)
            expect((await f.send(`/groups/${group.id}`, 'PUT', { ...group, members: [{ sessionId: f.a.id, pinned: false }, { sessionId: f.a.id, pinned: true }] })).status).toBe(400)
            expect((await f.send('/groups', 'POST', { name: '   ' })).status).toBe(400)
        } finally { f.close() }
    })

    it('assigns a spawned chat before responding and denies an inaccessible group before spawn', async () => {
        const f = fixture()
        try {
            const group = await f.create('HAPI')
            const machine = f.engine.getOrCreateMachine('runner', { host: 'test', platform: 'linux', happyCliVersion: 'test', capabilities: [MACHINE_CAPABILITIES.AgentAvailability] }, null, 'team')
            let calls = 0
            const rpc = (f.engine as unknown as { rpcGateway: Pick<RpcGateway, 'spawnSession'> }).rpcGateway
            rpc.spawnSession = async (...args) => {
                calls++
                const sessionId = args[17] // reservedSessionId
                if (!sessionId) throw new Error('Runner did not receive the reserved session id')
                // The agent may call MCP before the runner returns the spawn receipt.
                expect(f.store.groups.forSession('team', sessionId)?.id).toBe(group.id)
                return { type: 'success', sessionId }
            }
            const spawn = (groupId: string) => f.send(`/machines/${machine.id}/spawn`, 'POST', { directory: '/work', agent: 'codex', groupId })
            expect((await spawn('inaccessible')).status).toBe(404)
            expect(calls).toBe(0)
            const result = await spawn(group.id)
            expect(result.status).toBe(200)
            const receipt = await result.json() as Awaited<ReturnType<RpcGateway['spawnSession']>>
            if (receipt.type !== 'success') throw new Error(receipt.message)
            expect(typeof receipt.sessionId).toBe('string')
            expect(f.store.groups.forSession('team', receipt.sessionId)?.id).toBe(group.id)
            expect(calls).toBe(1)
        } finally { f.close() }
    })
})
