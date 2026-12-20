import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../store'
import { RpcRegistry } from '../socket/rpcRegistry'
import { SyncEngine } from './syncEngine'
import type { RpcGateway } from './rpcGateway'

const NAMESPACE = 'default'

function createEngine(store = new Store(':memory:'), autoRestoreDelayMs = 0): SyncEngine {
    return new SyncEngine(
        store,
        {} as never,
        new RpcRegistry(),
        { broadcast() {} } as never,
        { autoRestoreSessions: true, autoRestoreDelayMs },
    )
}

function addMachine(engine: SyncEngine, pid: number = 123, startedAt: number = 1_000): void {
    const runnerState = { status: 'running', pid, startedAt }
    const machine = engine.getMachine('machine-1')
    if (machine) {
        const store = (engine as unknown as { store: Store }).store
        const updated = store.machines.updateMachineRunnerState(machine.id, runnerState, machine.runnerStateVersion, NAMESPACE)
        expect(updated.result).toBe('success')
        engine.handleRealtimeEvent({ type: 'machine-updated', machineId: machine.id })
        return
    }

    engine.getOrCreateMachine(
        'machine-1',
        { host: 'localhost', platform: 'linux', happyCliVersion: '0.1.0' },
        runnerState,
        NAMESPACE,
    )
}

function addInactiveSession(
    engine: SyncEngine,
    tag: string,
    metadata: Record<string, unknown>,
): string {
    const id = addSession(engine, tag, metadata)
    engine.handleSessionEnd({ sid: id, time: Date.now() })
    return id
}

function addSession(engine: SyncEngine, tag: string, metadata: Record<string, unknown>): string {
    const session = engine.getOrCreateSession(
        tag,
        {
            path: '/tmp/project',
            host: 'localhost',
            machineId: 'machine-1',
            flavor: 'codex',
            codexSessionId: `${tag}-thread`,
            ...metadata,
        },
        { requests: {}, completedRequests: {} },
        NAMESPACE,
    )
    return session.id
}

function withClock<T>(now: number, run: () => T): T {
    const originalNow = Date.now
    Date.now = () => now
    try {
        return run()
    } finally {
        Date.now = originalNow
    }
}

function sweep(engine: SyncEngine, now: number): void {
    withClock(now, () => {
        (engine as unknown as { expireInactive(): void }).expireInactive()
    })
}

async function waitForCalls(calls: string[], expected: number): Promise<void> {
    const deadline = Date.now() + 500
    while (calls.length < expected && Date.now() < deadline) {
        await Bun.sleep(5)
    }
}

describe('cold session auto-restore', () => {
    it('backs off missing Codex history across starts, but retries transient errors and updated sessions', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'hapi-restore-test-'))
        const path = join(dir, 'hub.db')
        let store = new Store(path)
        let engine = createEngine(store, 60_000)
        const calls: string[] = []
        const restore = async () => {
            engine.handleMachineAlive({ machineId: 'machine-1', time: Date.now() })
            return (engine as unknown as {
                restoreColdSessions(id: string, generation: string, recheck: boolean): Promise<void>
            }).restoreColdSessions('machine-1', '123:1000', false)
        }
        try {
            addMachine(engine)
            const intent = { lifecycleState: 'running', startedBy: 'runner', restoreOnRestart: true }
            const missing = addInactiveSession(engine, 'lost', intent)
            const unknown = addInactiveSession(engine, 'unknown', { ...intent, codexSessionId: undefined })
            const offline = addInactiveSession(engine, 'offline', intent)
            store.messages.addMessage(unknown, { role: 'user', content: { type: 'text', text: 'past' } })
            const resume = engine.resumeSession.bind(engine)
            engine.resumeSession = async (id, ns) => {
                if (id === unknown) return resume(id, ns)
                return { type: 'error', code: 'resume_failed', message: id === missing
                    ? 'Error: no archived rollout found for thread id lost-thread' : 'Socket timed out' }
            }
            await restore()
            expect(store.sessions.autoRestoreDeferred(missing, Date.now())).toBe(true)
            expect(store.sessions.autoRestoreDeferred(unknown, Date.now())).toBe(true)
            expect(store.sessions.autoRestoreDeferred(offline, Date.now())).toBe(false)
            expect(store.sessions.autoRestoreDeferred(missing, Date.now() + 6 * 60 * 60_000)).toBe(false)
            expect(await resume(unknown, NAMESPACE)).toMatchObject({
                type: 'error', code: 'resume_unavailable', message: expect.stringContaining('Resume session ID unavailable')
            })
            engine.stop()
            store.close()
            store = new Store(path)
            engine = createEngine(store, 60_000)
            addMachine(engine)
            engine.resumeSession = async id => { calls.push(id); return { type: 'success', sessionId: id } }
            await restore()
            expect(calls).toEqual([offline])
            expect(engine.getSession(missing)?.metadata?.restoreOnRestart).toBe(true)
            store.messages.addMessage(unknown, { role: 'user', content: { type: 'text', text: 'next' } })
            expect(store.sessions.autoRestoreDeferred(unknown, Date.now())).toBe(false)
            const row = store.sessions.getSession(missing)!
            store.sessions.updateSessionMetadata(missing, {
                ...row.metadata as object, codexSessionId: 'new-thread'
            }, row.metadataVersion, NAMESPACE)
            expect(store.sessions.autoRestoreDeferred(missing, Date.now())).toBe(false)
        } finally {
            engine.stop()
            store.close()
            rmSync(dir, { recursive: true, force: true })
        }
    })

    it('skips sessions that have no native resume identity while restoring other sessions', async () => {
        const engine = createEngine()
        try {
            addMachine(engine)
            const unresumable = addInactiveSession(engine, 'unresumable', { flavor: 'agy', codexSessionId: undefined, lifecycleState: 'running', startedBy: 'runner' })
            const store = (engine as unknown as { store: Store }).store
            store.messages.addMessage(unresumable, { role: 'user', content: { type: 'text', text: 'old prompt' } })
            const neverStarted = addInactiveSession(engine, 'never-started', { flavor: 'agy', codexSessionId: undefined, lifecycleState: 'running', startedBy: 'runner' })
            const resumable = addInactiveSession(engine, 'resumable', { lifecycleState: 'running', startedBy: 'runner' })
            const calls: string[] = []
            ;(engine as unknown as { resumeSession: (id: string) => Promise<unknown> }).resumeSession = async id => {
                calls.push(id)
                return { type: 'success', sessionId: id }
            }
            engine.handleMachineAlive({ machineId: 'machine-1', time: Date.now() })
            await waitForCalls(calls, 2)
            await Bun.sleep(20)
            expect(new Set(calls)).toEqual(new Set([resumable, neverStarted]))
        } finally {
            engine.stop()
        }
    })

    it('restores only inactive runner sessions that were left running', async () => {
        const engine = createEngine()
        try {
            addMachine(engine)
            const resumableId = addInactiveSession(engine, 'resumable', {
                lifecycleState: 'running',
                startedBy: 'runner',
                startedFromRunner: true,
            })
            const gracefulShutdownId = addInactiveSession(engine, 'graceful-shutdown', {
                lifecycleState: 'archived',
                lifecycleStateSince: 900,
                archivedBy: 'cli',
                archiveReason: 'Hub restart',
                startedBy: 'runner',
                startedFromRunner: true,
            })
            addInactiveSession(engine, 'manually-archived', {
                lifecycleState: 'archived',
                lifecycleStateSince: 900,
                archivedBy: 'cli',
                archiveReason: 'User terminated',
                startedBy: 'runner',
                startedFromRunner: true,
            })
            addInactiveSession(engine, 'explicitly-stopped-stale-row', {
                lifecycleState: 'running',
                startedBy: 'runner',
                restoreOnRestart: false,
            })
            addInactiveSession(engine, 'terminal-started', {
                lifecycleState: 'running',
                startedBy: 'terminal',
            })
            const activeSession = engine.getOrCreateSession(
                'still-active',
                {
                    path: '/tmp/project',
                    host: 'localhost',
                    machineId: 'machine-1',
                    flavor: 'codex',
                    codexSessionId: 'active-thread',
                    lifecycleState: 'running',
                    startedBy: 'runner',
                },
                null,
                NAMESPACE,
            )
            engine.handleSessionAlive({ sid: activeSession.id, time: Date.now() })

            const calls: string[] = []
            const reopenCalls: string[] = []
            const options: unknown[] = []
            ;(engine as unknown as { resumeSession: (...args: unknown[]) => Promise<unknown> }).resumeSession = async (
                sessionId: unknown,
                _namespace: unknown,
                opts: unknown,
            ) => {
                calls.push(String(sessionId))
                options.push(opts)
                return { type: 'success', sessionId }
            }
            ;(engine as unknown as { reopenSession: (...args: unknown[]) => Promise<unknown> }).reopenSession = async (
                sessionId: unknown,
            ) => {
                calls.push(String(sessionId))
                reopenCalls.push(String(sessionId))
                return { type: 'success', sessionId, resumed: true }
            }

            engine.handleMachineAlive({ machineId: 'machine-1', time: Date.now() })
            await waitForCalls(calls, 2)
            await Bun.sleep(20)

            expect(new Set(calls)).toEqual(new Set([resumableId, gracefulShutdownId]))
            expect(reopenCalls).toEqual([gracefulShutdownId])
            expect(options).toEqual([{ freshGeneration: true }])

            engine.handleMachineAlive({ machineId: 'machine-1', time: Date.now() })
            await Bun.sleep(20)
            expect(calls).toHaveLength(2)
        } finally {
            engine.stop()
        }
    })

    it('restores an idle runner session when the user intent still allows it', async () => {
        const engine = createEngine()
        try {
            addMachine(engine)
            const sessionId = addInactiveSession(engine, 'idle-but-not-stopped', {
                lifecycleState: 'idle',
                startedBy: 'runner',
                restoreOnRestart: true,
            })

            const calls: string[] = []
            ;(engine as unknown as { resumeSession: (...args: unknown[]) => Promise<unknown> }).resumeSession = async (
                restoredId: unknown,
            ) => {
                calls.push(String(restoredId))
                return { type: 'success', sessionId: restoredId }
            }

            engine.handleMachineAlive({ machineId: 'machine-1', time: Date.now() })
            await waitForCalls(calls, 1)

            expect(calls).toEqual([sessionId])
        } finally {
            engine.stop()
        }
    })

    it('continues restoring other sessions when one restore fails', async () => {
        const engine = createEngine()
        try {
            addMachine(engine)
            addInactiveSession(engine, 'first', {
                lifecycleState: 'running',
                startedBy: 'runner',
            })
            addInactiveSession(engine, 'second', {
                lifecycleState: 'running',
                startedBy: 'runner',
            })

            const calls: string[] = []
            ;(engine as unknown as { resumeSession: (...args: unknown[]) => Promise<unknown> }).resumeSession = async (
                sessionId: unknown,
            ) => {
                calls.push(String(sessionId))
                if (calls.length === 1) throw new Error('simulated failure')
                return { type: 'success', sessionId }
            }

            engine.handleMachineAlive({ machineId: 'machine-1', time: Date.now() })
            await waitForCalls(calls, 2)

            expect(calls).toHaveLength(2)
        } finally {
            engine.stop()
        }
    })

    it('does not repeat cold restoration for a later runner generation', async () => {
        const engine = createEngine()
        try {
            addMachine(engine)
            addInactiveSession(engine, 'cold-session', {
                lifecycleState: 'running',
                startedBy: 'runner',
            })

            const calls: string[] = []
            ;(engine as unknown as { resumeSession: (...args: unknown[]) => Promise<unknown> }).resumeSession = async (
                sessionId: unknown,
            ) => {
                calls.push(String(sessionId))
                return { type: 'success', sessionId }
            }

            engine.handleMachineAlive({ machineId: 'machine-1', time: Date.now() })
            await waitForCalls(calls, 1)

            addMachine(engine, 456, 2_000)
            expect(engine.getMachine('machine-1')?.runnerState?.pid).toBe(456)
            engine.handleMachineAlive({ machineId: 'machine-1', time: Date.now() })
            await Bun.sleep(20)

            expect(calls).toHaveLength(1)
        } finally {
            engine.stop()
        }
    })

    it('restores recently lost sessions when the runner returns and leaves other chats alone', async () => {
        const engine = createEngine()
        try {
            addMachine(engine)
            const intent = { lifecycleState: 'running', startedBy: 'runner', restoreOnRestart: true }
            const base = Date.now()
            const old = withClock(base - 120_000, () => addInactiveSession(engine, 'old', intent))
            const calls: string[] = []
            engine.resumeSession = async sessionId => {
                calls.push(sessionId)
                return { type: 'success', sessionId }
            }
            engine.handleMachineAlive({ machineId: 'machine-1', time: base })
            await waitForCalls(calls, 1)
            expect(calls).toEqual([old])

            const [lost, survived, working, stopped, parked] = withClock(base, () => {
                const lost = addSession(engine, 'lost', intent)
                const survived = addSession(engine, 'survived', intent)
                const working = addSession(engine, 'working', intent)
                const stopped = addSession(engine, 'stopped-during-outage', intent)
                const parked = addInactiveSession(engine, 'parked', { ...intent, lifecycleState: 'parked' })
                addInactiveSession(engine, 'ended-while-runner-was-online', intent)
                for (const sid of [lost, survived, working, stopped]) {
                    engine.handleSessionAlive({ sid, time: base, thinking: sid === working })
                }
                return [lost, survived, working, stopped, parked]
            })
            sweep(engine, base + 31_000)
            expect(engine.getMachine('machine-1')?.active).toBe(true)
            expect(engine.getSession(lost)?.active).toBe(false)
            sweep(engine, base + 46_000)
            expect(engine.getMachine('machine-1')?.active).toBe(false)
            engine.markSessionExplicitlyStopped(stopped)

            const reconnectedAt = base + 120_000
            withClock(reconnectedAt, () => {
                // In production the runner state update can set active=true before its heartbeat.
                addMachine(engine, 456, reconnectedAt)
                engine.handleSessionAlive({ sid: survived, time: reconnectedAt })
                engine.handleMachineAlive({ machineId: 'machine-1', time: reconnectedAt })
            })
            sweep(engine, reconnectedAt)
            await waitForCalls(calls, 2)
            expect(calls).toEqual([old, lost])
            expect(engine.getSession(working)?.active).toBe(true)
            await Bun.sleep(0)

            const graceExpiredAt = base + 301_000
            withClock(graceExpiredAt, () => {
                engine.handleSessionAlive({ sid: survived, time: graceExpiredAt })
                engine.handleMachineAlive({ machineId: 'machine-1', time: graceExpiredAt })
            })
            sweep(engine, graceExpiredAt)
            await waitForCalls(calls, 3)
            await Bun.sleep(20)
            expect(calls).toEqual([old, lost, working])
            expect(engine.getSession(survived)?.active).toBe(true)
            expect(engine.getSession(parked)?.metadata?.lifecycleState).toBe('parked')
        } finally {
            engine.stop()
        }
    })

    it('resumes the same chat through the runner RPC across successive outages', async () => {
        const engine = createEngine()
        try {
            addMachine(engine)
            const base = Date.now()
            const old = addInactiveSession(engine, 'startup-only', { lifecycleState: 'running', startedBy: 'runner' })
            const calls: string[] = []
            let reconnectedAt = base
            const runner = (engine as unknown as { rpcGateway: Pick<RpcGateway, 'spawnSession'> }).rpcGateway
            runner.spawnSession = async (...args) => {
                const [machineId, , , , , , , , nativeId, , , , sessionId] = args
                if (!sessionId) throw new Error('Expected the existing HAPI session ID')
                expect(machineId).toBe('machine-1')
                expect(nativeId).toBe(engine.getSession(sessionId)?.metadata?.codexSessionId)
                calls.push(sessionId)
                withClock(reconnectedAt, () => {
                    engine.handleSessionAlive({ sid: sessionId, time: reconnectedAt })
                    engine.handleSessionReady({ sid: sessionId, time: reconnectedAt })
                })
                return { type: 'success', sessionId }
            }
            engine.handleMachineAlive({ machineId: 'machine-1', time: base })
            await waitForCalls(calls, 1)
            const session = addSession(engine, 'successive-outages', { lifecycleState: 'running', startedBy: 'runner' })

            for (const onlineAt of [base + 60_000, base + 120_000]) {
                withClock(onlineAt, () => {
                    engine.handleMachineAlive({ machineId: 'machine-1', time: onlineAt })
                    engine.handleSessionAlive({ sid: session, time: onlineAt })
                })
                sweep(engine, onlineAt + 46_000)
                expect(engine.getSession(session)?.active).toBe(false)
                reconnectedAt = onlineAt + 50_000
                withClock(reconnectedAt, () => {
                    engine.handleMachineAlive({ machineId: 'machine-1', time: reconnectedAt })
                })
                const expectedCalls = calls.length + 1
                sweep(engine, reconnectedAt)
                await waitForCalls(calls, expectedCalls)
                expect(engine.getSession(session)?.active).toBe(true)
                expect(engine.getSession(session)?.metadata?.lifecycleState).toBe('running')
            }
            expect(calls).toEqual([old, session, session])
        } finally {
            engine.stop()
        }
    })
})
