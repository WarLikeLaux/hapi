import { describe, expect, it } from 'bun:test'
import { MACHINE_CAPABILITIES, RPC_METHODS, type SessionGroup, type SessionSummary } from '@hapi/protocol'
import { Hono } from 'hono'
import type { SessionProcessIdentity } from '@hapi/protocol/schemas'
import { registerSessionHandlers } from '../socket/handlers/cli/sessionHandlers'
import { RpcRegistry, rpcKey } from '../socket/rpcRegistry'
import { Store } from '../store'
import type { WebAppEnv } from '../web/middleware/auth'
import { createGroupsRoutes } from '../web/routes/groups'
import { createSessionsRoutes } from '../web/routes/sessions'
import { SyncEngine } from './syncEngine'

describe('upgrading session processes', () => {
    it.each([
        [true, 'success'],
        [false, 'defer once'],
        [false, 'success'],
        [true, 'spawn failed'],
        [false, 'spawn failed'],
        [true, 'cleanup unconfirmed'],
        [true, 'delayed OpenCode exit'],
        [true, 'replacement already connected'],
        [true, 'parked while waiting'],
    ] as const)('keeps the group and restart intent during a CLI upgrade (archive flush: %s, result: %s)', async (flushArchive, outcome) => {
        const store = new Store(':memory:')
        const registry = new RpcRegistry()
        const rpcCalls: Array<{ method: string; params: unknown }> = []
        let deferUpgrade = outcome === 'defer once'
        const delayedExit = outcome === 'delayed OpenCode exit'
            || outcome === 'replacement already connected' || outcome === 'parked while waiting'
        let stopAttempts = 0
        const stalePid = 100
        const currentPid = 200
        const machineId = 'machine'
        const namespace = 'default'
        const sockets = new Map<string, unknown>()
        const engine = new SyncEngine(
            store, { of: () => ({ sockets, to: () => ({ emit() {} }) }) } as never, registry, { broadcast() {} } as never,
            { autoRestoreSessions: true, autoRestoreDelayMs: 60_000 }
        )
        const addSession = (tag: string, pid: number, thinking: boolean) => {
            const session = engine.getOrCreateSession(tag, {
                path: '/tmp/project',
                host: 'localhost',
                hostPid: pid,
                hostStartMarker: String(pid),
                machineId,
                ...(delayedExit && tag === 'stale'
                    ? { flavor: 'opencode', opencodeSessionId: 'stale-thread' }
                    : { flavor: 'codex', codexSessionId: `${tag}-thread` }),
                startedBy: 'runner',
                lifecycleState: 'running',
                restoreOnRestart: true,
            }, { startingMode: 'remote' }, namespace, 'gpt-6.2-sol', undefined, 'medium')
            engine.handleSessionAlive({ sid: session.id, time: Date.now(), thinking, serviceTier: 'fast' })
            return session
        }

        try {
            engine.getOrCreateMachine(machineId, {
                host: 'localhost',
                platform: 'linux',
                happyCliVersion: '1',
                capabilities: [MACHINE_CAPABILITIES.FindStaleSessionProcesses],
            }, { status: 'running', pid: 1, startedAt: 1 }, namespace)
            const stale = addSession('stale', stalePid, true)
            const current = addSession('current', currentPid, false)
            const other = engine.getOrCreateSession('other', { path: '/tmp/project', host: 'localhost' }, null, namespace)
            const created = store.groups.create(namespace, 'Upgrade test')
            const group = store.groups.update(namespace, created.id, { ...created, members: [
                { sessionId: current.id, pinned: true },
                { sessionId: stale.id, pinned: true },
                { sessionId: other.id, pinned: false },
            ] })
            const app = new Hono<WebAppEnv>()
            app.use('*', async (c, next) => { c.set('namespace', namespace); await next() })
            app.route('/', createGroupsRoutes(() => engine))
            app.route('/', createSessionsRoutes(() => engine))
            const readWorkspace = async () => {
                const response = await app.request(`/groups/${group.id}`)
                expect(response.status).toBe(200)
                return await response.json() as { group: SessionGroup; sessions: SessionSummary[] }
            }

            let workspaceBeforeSpawn: Awaited<ReturnType<typeof readWorkspace>> | undefined
            let resolveUpgradeAttempt!: () => void
            const upgradeAttempted = new Promise<void>(resolve => { resolveUpgradeAttempt = resolve })
            const handlers = new Map<string, (data: unknown, ack: (result: unknown) => void) => void>()
            const updateCliMetadata = (lifecycleState: 'archived' | 'running') => {
                const row = store.sessions.getSession(stale.id)!
                const lifecycleMetadata = lifecycleState === 'archived'
                    ? { archivedBy: 'cli', restoreOnRestart: false }
                    : { hostPid: 300, hostStartMarker: '300' }
                handlers.get('update-metadata')!({
                    sid: stale.id,
                    metadata: {
                        ...row.metadata as object,
                        lifecycleState,
                        lifecycleStateSince: Date.now(),
                        ...lifecycleMetadata,
                    },
                    expectedVersion: row.metadataVersion,
                }, result => expect(result).toMatchObject({ result: 'success' }))
            }
            const socket = {
                id: 'test-socket',
                on(event: string, handler: (data: unknown, ack: (result: unknown) => void) => void) {
                    handlers.set(event, handler)
                    return this
                },
                to: () => ({ emit() {} }),
                timeout() { return this },
                async emitWithAck(_: string, request: { method: string; params: string }) {
                    const params = JSON.parse(request.params)
                    rpcCalls.push({ method: request.method, params })
                    if (request.method === `${machineId}:${RPC_METHODS.FindStaleSessionProcesses}`) {
                        return (params as SessionProcessIdentity[]).map(process => process.pid).filter(pid => pid === stalePid)
                    }
                    if (request.method.endsWith(':' + RPC_METHODS.KillSession)) {
                        if (deferUpgrade) {
                            deferUpgrade = false
                            return { success: false, upgradeDeferred: true }
                        }
                        if (flushArchive) updateCliMetadata('archived')
                        if (delayedExit) {
                            engine.handleSessionEnd({ sid: stale.id, time: Date.now() })
                            return { success: true, pid: stalePid, processStartMarker: String(stalePid), machineId }
                        }
                        return { success: true }
                    }
                    if (request.method.endsWith(':' + RPC_METHODS.StopSession)) {
                        if (delayedExit) {
                            // The CLI has disconnected but its ACP children are still exiting.
                            stopAttempts++
                            return { success: true, status: stopAttempts < 3 ? 'still_alive' : 'already_gone' }
                        }
                        if (outcome === 'cleanup unconfirmed') {
                            resolveUpgradeAttempt()
                            return { success: true, status: 'still_alive' }
                        }
                        return { success: true, status: 'stopped' }
                    }
                    if (request.method.endsWith(':' + RPC_METHODS.SpawnHappySession)) {
                        workspaceBeforeSpawn = await readWorkspace()
                        resolveUpgradeAttempt()
                        if (outcome === 'spawn failed') {
                            return { type: 'error', errorMessage: 'Previous session process did not finish before restart', childStarted: false }
                        }
                        updateCliMetadata('running')
                        engine.handleSessionAlive({ sid: params.existingSessionId, time: Date.now(), thinking: false })
                        engine.handleSessionReady({ sid: params.existingSessionId, time: Date.now() })
                        return { type: 'success', sessionId: params.existingSessionId }
                    }
                    throw new Error(`Unexpected RPC: ${request.method}`)
                },
            }
            registerSessionHandlers(socket as never, {
                store,
                resolveSessionAccess: () => ({ ok: true, value: store.sessions.getSession(stale.id)! }),
                emitAccessError() {},
                onWebappEvent: event => engine.handleRealtimeEvent(event),
            })
            sockets.set(socket.id, socket)
            for (const [scope, id, method] of [
                ['machine', machineId, RPC_METHODS.FindStaleSessionProcesses],
                ['machine', machineId, RPC_METHODS.StopSession],
                ['machine', machineId, RPC_METHODS.SpawnHappySession],
                ['session', stale.id, RPC_METHODS.KillSession],
                ['session', current.id, RPC_METHODS.KillSession],
            ] as const) registry.register(socket as never, rpcKey(scope, id, `${id}:${method}`), () => true)

            engine.handleMachineAlive({ machineId, time: Date.now() })
            await Bun.sleep(0)
            expect(rpcCalls.some(call => call.method.endsWith(':' + RPC_METHODS.KillSession))).toBe(false)
            expect(engine.getSession(stale.id)?.thinking).toBe(true)

            engine.handleSessionIdle(stale.id, Date.now())
            engine.handleMachineAlive({ machineId, time: Date.now() })
            if (outcome === 'defer once') {
                await Bun.sleep(0)
                expect(deferUpgrade).toBe(false)
                expect(engine.getSession(stale.id)?.active).toBe(true)
                expect(rpcCalls.at(-1)).toEqual({
                    method: `${stale.id}:${RPC_METHODS.KillSession}`, params: { upgrade: true },
                })
                rpcCalls.length = 0
                engine.handleMachineAlive({ machineId, time: Date.now() })
            }
            if (delayedExit) {
                for (const attempt of [1, 2]) {
                    await Bun.sleep(0)
                    expect(stopAttempts).toBe(attempt)
                    expect(engine.getSession(stale.id)?.active).toBe(false)
                    expect(rpcCalls.some(call => call.method.endsWith(':' + RPC_METHODS.SpawnHappySession))).toBe(false)
                    if (attempt === 1) {
                        // A late startup scan must not bypass the runner's exit proof.
                        const startup = engine as unknown as {
                            restoreColdSessions(id: string, generation: string, recheck: boolean): Promise<void>
                        }
                        await startup.restoreColdSessions(machineId, '1:1', false)
                        expect(rpcCalls.some(call => call.method.endsWith(':' + RPC_METHODS.SpawnHappySession))).toBe(false)
                        engine.handleMachineAlive({ machineId, time: Date.now() })
                    }
                }
                if (outcome === 'replacement already connected') {
                    updateCliMetadata('running')
                    engine.handleSessionAlive({ sid: stale.id, time: Date.now(), thinking: false })
                } else if (outcome === 'parked while waiting') {
                    await engine.parkSession(stale.id)
                }
                engine.handleMachineAlive({ machineId, time: Date.now() })
                await Bun.sleep(0)
                if (outcome === 'replacement already connected' || outcome === 'parked while waiting') {
                    const parked = outcome === 'parked while waiting'
                    expect(stopAttempts).toBe(parked ? 3 : 2) // park itself confirms the stop
                    expect(engine.getSession(stale.id)?.metadata?.lifecycleState).toBe(parked ? 'parked' : 'running')
                    expect(engine.getSession(stale.id)?.active).toBe(!parked)
                    expect(rpcCalls.some(call => call.method.endsWith(':' + RPC_METHODS.SpawnHappySession))).toBe(false)
                    return
                }
            }
            await Promise.race([upgradeAttempted, Bun.sleep(1_000).then(() => { throw new Error('Expected a CLI upgrade attempt') })])
            await Bun.sleep(0)
            expect(rpcCalls.filter(call => call.method.endsWith(':' + RPC_METHODS.KillSession))).toEqual([
                { method: `${stale.id}:${RPC_METHODS.KillSession}`, params: { upgrade: true } },
            ])
            expect(engine.getSession(current.id)?.active).toBe(true)
            expect((await readWorkspace()).group).toEqual(group)
            expect(store.sessions.getSession(stale.id)?.metadata).toMatchObject({
                lifecycleState: 'running',
                restoreOnRestart: true,
            })
            if (outcome === 'cleanup unconfirmed') {
                expect(engine.getSession(stale.id)?.active).toBe(true)
                expect(rpcCalls.some(call => call.method.endsWith(':' + RPC_METHODS.SpawnHappySession))).toBe(false)
                return
            }

            expect(rpcCalls.at(-1)).toMatchObject({
                method: `${machineId}:${RPC_METHODS.SpawnHappySession}`,
                params: {
                    existingSessionId: stale.id,
                    resumeSessionId: 'stale-thread',
                    serviceTier: 'fast',
                    model: 'gpt-6.2-sol',
                    modelReasoningEffort: 'medium',
                    freshGeneration: true,
                },
            })
            if (delayedExit) {
                expect(stopAttempts).toBe(3)
                expect(rpcCalls.filter(call => call.method.endsWith(':' + RPC_METHODS.SpawnHappySession))).toHaveLength(1)
            }
            expect(engine.getSession(stale.id)?.active).toBe(outcome === 'success' || outcome === 'defer once' || delayedExit)
            expect(workspaceBeforeSpawn?.group).toEqual(group)
            const sessionBeforeSpawn = workspaceBeforeSpawn?.sessions.find(session => session.id === stale.id)
            expect(sessionBeforeSpawn?.active).toBe(false)
            expect(sessionBeforeSpawn?.metadata?.lifecycleState).toBe('running')

            if (outcome === 'spawn failed') return
            const archived = await app.request(`/sessions/${stale.id}/archive`, { method: 'POST' })
            expect(archived.status).toBe(200)
            expect(engine.getSession(stale.id)?.metadata?.lifecycleState).toBe('archived')
            expect((await readWorkspace()).group.members).toEqual([
                { sessionId: current.id, pinned: true },
                { sessionId: other.id, pinned: false },
            ])
        } finally {
            engine.stop()
            store.close()
        }
    })
})
