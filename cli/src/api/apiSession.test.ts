import { sendAgyTranscriptEntry } from '../agy/legacyStreamJson/agyTranscript'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from './types'
import type { Metadata } from './types'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const socketHarness = vi.hoisted(() => ({
    sockets: [] as Array<{
        connected: boolean
        connectCalls: number
        dropVolatile?: boolean
        connectImmediately: boolean
        emitted: Array<{ event: string; args: unknown[] }>
        listeners: Map<string, Array<(...args: any[]) => void>>
        trigger: (event: string, ...args: any[]) => void
        triggerConnect: () => void
        triggerConnectError: () => void
        timeoutEmits: Array<{ event: string; ms: number }>
        emitWithAckImpl: (event: string, ...args: unknown[]) => Promise<unknown>
    }>
}))

const axiosHarness = vi.hoisted(() => ({
    get: vi.fn(),
    post: vi.fn()
}))

vi.mock('socket.io-client', () => ({
    io: () => {
        const state: (typeof socketHarness.sockets)[number] = {
            connected: false,
            connectCalls: 0,
            connectImmediately: true,
            emitted: [] as Array<{ event: string; args: unknown[] }>,
            listeners: new Map<string, Array<(...args: any[]) => void>>(),
            trigger: () => {},
            triggerConnect: () => {},
            triggerConnectError: () => {},
            timeoutEmits: [] as Array<{ event: string; ms: number }>,
            emitWithAckImpl: async () => ({})
        }
        state.trigger = (event: string, ...args: any[]) => {
            for (const listener of state.listeners.get(event) ?? []) {
                listener(...args)
            }
        }
        const triggerConnect = () => {
            state.connected = true
            state.trigger('connect')
        }
        state.triggerConnect = triggerConnect
        state.triggerConnectError = () => {
            state.trigger('connect_error', new Error('connect failed'))
        }
        const socket = {
            get connected() {
                return state.connected
            },
            on: (event: string, listener: (...args: any[]) => void) => {
                const listeners = state.listeners.get(event) ?? []
                listeners.push(listener)
                state.listeners.set(event, listeners)
                return socket
            },
            off: (event: string, listener: (...args: any[]) => void) => {
                const listeners = state.listeners.get(event) ?? []
                state.listeners.set(event, listeners.filter((candidate) => candidate !== listener))
                return socket
            },
            emit: (event: string, ...args: unknown[]) => {
                state.emitted.push({ event, args })
                return socket
            },
            emitWithAck: async (event: string, ...args: unknown[]) => state.emitWithAckImpl(event, ...args),
            timeout: (ms: number) => ({
                emitWithAck: async (event: string, ...args: unknown[]) => {
                    state.timeoutEmits.push({ event, ms })
                    let timer: ReturnType<typeof setTimeout> | undefined
                    try {
                        return await Promise.race([
                            state.emitWithAckImpl(event, ...args),
                            new Promise<never>((_, reject) => {
                                timer = setTimeout(() => reject(new Error('operation has timed out')), ms)
                            })
                        ])
                    } finally {
                        if (timer !== undefined) {
                            clearTimeout(timer)
                        }
                    }
                }
            }),
            connect: () => {
                state.connectCalls += 1
                if (state.connectImmediately) {
                    triggerConnect()
                }
                return socket
            },
            disconnect: () => {
                state.connected = false
                return socket
            }
        }
        Object.assign(socket, {
            volatile: {
                emit: (event: string, ...args: unknown[]) => {
                    if (!state.dropVolatile) state.emitted.push({ event, args })
                }
            },
            io: { opts: { reconnection: true } }
        })
        socketHarness.sockets.push(state)
        return socket
    }
}))

vi.mock('axios', () => ({
    default: {
        get: axiosHarness.get,
        post: axiosHarness.post,
        request: async (config: { method?: string; url: string; data?: unknown }) => {
            const method = (config.method ?? 'get').toLowerCase()
            if (method === 'post' || method === 'put' || method === 'patch') {
                return axiosHarness.post(config.url, config.data, config)
            }
            return axiosHarness.get(config.url, config)
        },
        isAxiosError: (error: unknown) => (
            typeof error === 'object'
            && error !== null
            && 'isAxiosError' in error
            && error.isAxiosError === true
        )
    }
}))

import { ApiSessionClient, isExternalUserMessage, IncomingMessageFilter } from './apiSession'

function createSession(overrides: Partial<Session> = {}): Session {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        namespace: 'pending',
        seq: 0,
        createdAt: 1,
        updatedAt: 1,
        active: false,
        activeAt: 1,
        metadata: null,
        metadataVersion: 0,
        agentState: { controlledByUser: false },
        agentStateVersion: 0,
        thinking: false,
        thinkingAt: 1,
        todos: [],
        model: null,
        modelReasoningEffort: null,
        effort: null,
        serviceTier: null,
        permissionMode: undefined,
        collaborationMode: undefined,
        ...overrides
    }
}

function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((promiseResolve, promiseReject) => {
        resolve = promiseResolve
        reject = promiseReject
    })
    return { promise, resolve, reject }
}

function triggerIncomingUserMessage(
    socket: (typeof socketHarness.sockets)[number],
    message: {
        id?: string
        seq: number
        text: string
        sentFrom: 'cli' | 'webapp' | 'telegram-bot'
        isMeta?: boolean
    }
): void {
    socket.trigger('update', {
        body: {
            t: 'new-message',
            message: {
                id: message.id,
                seq: message.seq,
                localId: null,
                content: {
                    role: 'user',
                    content: {
                        type: 'text',
                        text: message.text
                    },
                    meta: {
                        sentFrom: message.sentFrom,
                        isMeta: message.isMeta
                    }
                }
            }
        }
    })
}

describe('ApiSessionClient generated media upload', () => {
    it('sends binary content to the authenticated session endpoint and returns the hub id', async () => {
        axiosHarness.post.mockResolvedValueOnce({ data: { imageId: 'stored-image' } })
        const client = new ApiSessionClient('test-token:workspace', createSession({ id: 'session/id' }))
        const bytes = Buffer.from([1, 2, 3])
        try {
            await expect(client.uploadGeneratedMedia(bytes, 'Замер.png', 'image/png')).resolves.toBe('stored-image')
            expect(axiosHarness.post).toHaveBeenLastCalledWith(
                expect.stringMatching(/\/cli\/sessions\/session%2Fid\/generated-images$/),
                bytes,
                expect.objectContaining({ headers: expect.objectContaining({
                    Authorization: 'Bearer test-token:workspace',
                    'Content-Type': 'image/png',
                    'X-Hapi-Media-Filename': encodeURIComponent('Замер.png'),
                }) })
            )
        } finally {
            await client.close()
        }
    })
})

describe('ApiSessionClient input buffered during initialization', () => {
    function message(text: string, localId: string, seq: number) {
        return {
            id: `message-${seq}`, seq, localId,
            content: { role: 'user', content: { type: 'text', text }, meta: { sentFrom: 'webapp' } },
        }
    }

    it.each([false, true])('cancels buffered input before a user-message handler is ready (callback=%s)', async (withCallback) => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({ namespace: 'default' }))
        const socket = socketHarness.sockets[0]!
        const update = socket.listeners.get('update')![0]!
        const cancel = vi.fn(() => false)
        if (withCallback) client.onCancelQueuedMessage(cancel)
        await update({ body: { t: 'new-message', message: message('cancel me', 'local-1', 1) } })
        await update({ body: { t: 'new-message', message: message('keep me', 'local-2', 2) } })
        const ack = vi.fn()

        await update({ body: { t: 'cancel-queued-message', localId: 'local-1' } }, ack)
        expect(ack).toHaveBeenCalledWith({ removed: true, inFlight: false, indeterminate: false, consumed: false })
        expect(cancel).not.toHaveBeenCalled()
        const onMessage = vi.fn()
        client.onUserMessage(onMessage)
        expect(onMessage).toHaveBeenCalledTimes(1)
        expect(onMessage).toHaveBeenCalledWith(expect.objectContaining({ content: { type: 'text', text: 'keep me' } }), 'local-2')
        client.close()
    })

    it.each([false, true])('replaces buffered input on retry without flushing twice (callback=%s)', async (withCallback) => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({ namespace: 'default' }))
        const socket = socketHarness.sockets[0]!
        const update = socket.listeners.get('update')![0]!
        const cancel = vi.fn(() => 'consumed' as const)
        if (withCallback) client.onCancelQueuedMessage(cancel)
        await update({ body: { t: 'new-message', message: message('original', 'local-1', 1) } })
        const ack = vi.fn()
        await update({ body: { t: 'retry-queued-message', localId: 'local-1', message: message('replacement', 'local-1', 1) } }, ack)
        expect(ack).toHaveBeenCalledWith({ removed: false, accepted: true })
        expect(cancel).not.toHaveBeenCalled()
        const onMessage = vi.fn()
        client.onUserMessage(onMessage)
        expect(onMessage).toHaveBeenCalledTimes(1)
        expect(onMessage).toHaveBeenCalledWith(expect.objectContaining({ content: { type: 'text', text: 'replacement' } }), 'local-1')
        client.close()
    })

    it.each(['in-flight', 'consumed', 'indeterminate'] as const)('keeps %s cancellation semantics after input leaves the buffer', async (result) => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({ namespace: 'default' }))
        const update = socketHarness.sockets[0]!.listeners.get('update')![0]!
        const cancel = vi.fn(async () => result)
        client.onCancelQueuedMessage(cancel)
        const ack = vi.fn()
        await update({ body: { t: 'cancel-queued-message', localId: 'local-1' } }, ack)
        expect(cancel).toHaveBeenCalledWith('local-1')
        expect(ack).toHaveBeenCalledWith({
            removed: false, inFlight: result === 'in-flight', indeterminate: result === 'indeterminate', consumed: result === 'consumed',
        })
        client.close()
    })
})

describe('ApiSessionClient lazy materialization', () => {
    it('emits a reliable busy boundary on work start and reconnects as thinking', () => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({ namespace: 'default' }))
        const socket = socketHarness.sockets[0]!

        try {
            socket.emitted.length = 0
            client.keepAlive(true, 'remote')
            client.keepAlive(true, 'remote')

            expect(socket.emitted.filter((entry) => entry.event === 'session-busy')).toHaveLength(1)

            socket.emitted.length = 0
            socket.connected = false
            socket.triggerConnect()

            expect(socket.emitted[0]).toMatchObject({
                event: 'session-busy',
                args: [{ sid: client.sessionId }]
            })
            expect(socket.emitted[1]).toMatchObject({
                event: 'session-alive',
                args: [{ sid: client.sessionId, thinking: true }]
            })
        } finally {
            client.close()
        }
    })

    it('emits session-busy when state becomes active if thinking began before active', () => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({ namespace: 'default' }), {
            materialize: async () => createSession()
        })
        const socket = socketHarness.sockets[0]!

        try {
            socket.emitted.length = 0
            client.keepAlive(true, 'remote')
            expect(socket.emitted.filter((entry) => entry.event === 'session-busy')).toHaveLength(0)

            ;(client as unknown as { state: string }).state = 'active'
            socket.connected = true
            client.keepAlive(true, 'remote')
            expect(socket.emitted.filter((entry) => entry.event === 'session-busy')).toHaveLength(1)

            client.keepAlive(true, 'remote')
            expect(socket.emitted.filter((entry) => entry.event === 'session-busy')).toHaveLength(1)

            client.keepAlive(false, 'remote')
            client.keepAlive(true, 'remote')
            expect(socket.emitted.filter((entry) => entry.event === 'session-busy')).toHaveLength(2)
        } finally {
            client.close()
        }
    })

    it('paces buffered transcript delivery after reconnect', async () => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({ namespace: 'default' }))
        const socket = socketHarness.sockets[0]!

        try {
            socket.emitted.length = 0
            socket.connected = false
            for (let index = 0; index < 100; index += 1) {
                client.sendAgentMessage({ type: 'message', message: `history-${index}` }, `history-${index}`)
            }

            expect(socket.emitted).toHaveLength(0)
            socket.triggerConnect()

            expect(socket.emitted.filter((entry) => entry.event === 'message')).toHaveLength(1)
            await vi.waitFor(() => {
                expect(socket.emitted.filter((entry) => entry.event === 'message')).toHaveLength(100)
            })
        } finally {
            client.close()
        }
    })

    it('emits workspace changes immediately before the ready event', async () => {
        socketHarness.sockets.length = 0
        const directory = mkdtempSync(join(tmpdir(), 'hapi-api-session-changes-'))
        execFileSync('git', ['init', '-q'], { cwd: directory })
        execFileSync('git', ['config', 'user.name', 'HAPI Test'], { cwd: directory })
        execFileSync('git', ['config', 'user.email', 'hapi@example.test'], { cwd: directory })
        writeFileSync(join(directory, 'file.txt'), 'before\n')
        execFileSync('git', ['add', 'file.txt'], { cwd: directory })
        execFileSync('git', ['commit', '-qm', 'Initial'], { cwd: directory })

        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: { path: directory, host: 'localhost' },
            metadataVersion: 1,
        }))

        try {
            client.emitMessagesConsumed(['old'], { fromHistory: true })
            expect(socketHarness.sockets[0]?.emitted).toContainEqual(expect.objectContaining({
                event: 'messages-consumed', args: [expect.objectContaining({ localIds: ['old'] })]
            }))
            writeFileSync(join(directory, 'pre-existing.txt'), 'before the live turn\n')
            client.emitMessagesConsumed(['turn-1'])
            writeFileSync(join(directory, 'file.txt'), 'after\n')
            client.sendAgentMessage({ type: 'message', message: 'done' })
            client.sendSessionEvent({ type: 'ready' })

            await vi.waitFor(() => {
                expect(socketHarness.sockets[0]?.emitted.filter((entry) => entry.event === 'message')).toHaveLength(3)
            })

            const sentMessages = socketHarness.sockets[0]?.emitted
                .filter((entry) => entry.event === 'message')
                .map((entry) => (entry.args[0] as {
                    message: { content: { data: Record<string, unknown> } }
                }).message.content.data)

            expect(sentMessages?.map((message) => message.type)).toEqual([
                'message',
                'workspace-changes',
                'ready',
            ])
            expect(sentMessages?.[1]).toMatchObject({
                type: 'workspace-changes',
                changes: { filesChanged: 1, additions: 1, deletions: 1 },
            })
            expect((sentMessages?.[1]?.changes as { diff?: string }).diff).toContain('+after')
        } finally {
            client.close()
            rmSync(directory, { recursive: true, force: true })
        }
    })

    it('emits periodic pending workspace stats during a turn and stops at ready', async () => {
        socketHarness.sockets.length = 0
        const directory = mkdtempSync(join(tmpdir(), 'hapi-api-session-polling-'))
        execFileSync('git', ['init', '-q'], { cwd: directory })
        execFileSync('git', ['config', 'user.name', 'HAPI Test'], { cwd: directory })
        execFileSync('git', ['config', 'user.email', 'hapi@example.test'], { cwd: directory })
        writeFileSync(join(directory, 'file.txt'), 'before\n')
        execFileSync('git', ['add', 'file.txt'], { cwd: directory })
        execFileSync('git', ['commit', '-qm', 'Initial'], { cwd: directory })

        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: { path: directory, host: 'localhost' },
            metadataVersion: 1,
        }), { workspaceChangesPollIntervalMs: 25 })
        const socket = socketHarness.sockets[0]!

        const sentEvents = () => socket.emitted
            .filter((entry) => entry.event === 'message')
            .map((entry) => (entry.args[0] as {
                message: { content: { data: Record<string, unknown> } }
            }).message.content.data)

        try {
            client.emitMessagesConsumed(['turn-1'])
            writeFileSync(join(directory, 'file.txt'), 'after\n')

            await vi.waitFor(() => {
                expect(sentEvents().some((event) =>
                    event.type === 'workspace-changes'
                    && (event.changes as { pending?: boolean }).pending === true
                )).toBe(true)
            })

            const pendingEvent = sentEvents().find((event) =>
                event.type === 'workspace-changes'
                && (event.changes as { pending?: boolean }).pending === true
            )
            expect(pendingEvent?.changes).toMatchObject({ filesChanged: 1, additions: 1, deletions: 1 })
            expect((pendingEvent?.changes as { diff?: string | null }).diff).toBeNull()

            // The final ready event carries the full diff (no pending flag)
            // and lands after every periodic stats event.
            client.sendSessionEvent({ type: 'ready' })

            // Outbound events drain one per macrotask; wait for ready itself
            // before asserting on the emitted order.
            await vi.waitFor(() => {
                expect(sentEvents().some((event) => event.type === 'ready')).toBe(true)
            })

            const eventTypes = sentEvents().map((event) => event.type)
            const finalEvent = sentEvents()[eventTypes.lastIndexOf('workspace-changes')]
            expect(finalEvent.changes).toMatchObject({ filesChanged: 1, additions: 1, deletions: 1 })
            expect((finalEvent.changes as { diff?: string }).diff).toContain('+after')
            expect((finalEvent.changes as { pending?: boolean }).pending).toBeUndefined()
            expect(eventTypes[eventTypes.indexOf('ready') - 1]).toBe('workspace-changes')

            // The poll stopped: no further events fire while the timer window passes.
            const messageCountAtReady = socket.emitted.filter((entry) => entry.event === 'message').length
            await new Promise((resolve) => setTimeout(resolve, 100))
            expect(socket.emitted.filter((entry) => entry.event === 'message')).toHaveLength(messageCountAtReady)
        } finally {
            client.close()
            rmSync(directory, { recursive: true, force: true })
        }
    })

    it('does not connect or materialize without a real user message', async () => {
        socketHarness.sockets.length = 0
        const materialize = vi.fn(async () => createSession())
        const client = new ApiSessionClient('token', createSession(), { materialize })

        client.updateMetadata(() => ({ path: '/tmp/project', host: 'localhost', codexSessionId: 'codex-thread' }))
        client.sendSessionEvent({ type: 'ready' })
        client.keepAlive(false, 'local')
        await client.flush({ timeoutMs: 100 })

        expect(client.getState()).toBe('pending')
        expect(materialize).not.toHaveBeenCalled()
        expect(socketHarness.sockets[0]?.connectCalls).toBe(0)
        expect(socketHarness.sockets[0]?.emitted).toEqual([])
        client.close()
    })

    it('materializes on the first user message and replays queued events', async () => {
        socketHarness.sockets.length = 0
        const materialize = vi.fn(async (snapshot) => createSession({
            namespace: 'default',
            metadata: snapshot.metadata,
            metadataVersion: 1,
            agentState: snapshot.agentState,
            agentStateVersion: 1
        }))
        const client = new ApiSessionClient('token', createSession(), { materialize })
        client.updateMetadata(() => ({ path: '/tmp/project', host: 'localhost', codexSessionId: 'codex-thread' }))
        client.sendSessionEvent({ type: 'ready' })

        client.sendUserMessage('hello')
        expect(await client.materialize()).toBe(true)

        expect(materialize).toHaveBeenCalledWith({
            metadata: { path: '/tmp/project', host: 'localhost', codexSessionId: 'codex-thread' },
            agentState: { controlledByUser: false }
        }, expect.any(AbortSignal))
        expect(client.getState()).toBe('active')
        expect(socketHarness.sockets[0]?.connectCalls).toBe(1)
        expect(socketHarness.sockets[0]?.emitted.map((entry) => entry.event)).toEqual([
            'message',
            'message',
            'session-alive'
        ])
        client.close()
    })

    it('materializes on non-text user activity and preserves following agent events', async () => {
        socketHarness.sockets.length = 0
        const pendingMaterialization = deferred<Session>()
        const materialize = vi.fn(async () => await pendingMaterialization.promise)
        const client = new ApiSessionClient('token', createSession(), { materialize })

        client.notifyUserActivity()
        client.sendAgentMessage({ type: 'message', message: 'image response' })
        expect(client.getState()).toBe('materializing')

        pendingMaterialization.resolve(createSession({ namespace: 'default' }))
        expect(await client.materialize()).toBe(true)

        expect(materialize).toHaveBeenCalledTimes(1)
        const messages = socketHarness.sockets[0]?.emitted.filter((entry) => entry.event === 'message')
        expect(messages).toHaveLength(1)
        client.close()
    })

    it('preserves all replayed transcript messages while materialization is in flight', async () => {
        socketHarness.sockets.length = 0
        const pendingMaterialization = deferred<Session>()
        const client = new ApiSessionClient('token', createSession(), {
            materialize: async () => await pendingMaterialization.promise
        })
        const expectedMessages: string[] = []

        for (let index = 0; index < 150; index += 1) {
            const userMessage = `user-${index}`
            const agentMessage = `agent-${index}`
            expectedMessages.push(userMessage, agentMessage)
            client.sendUserMessage(userMessage)
            client.sendAgentMessage({ type: 'message', message: agentMessage })
        }

        pendingMaterialization.resolve(createSession({ namespace: 'default' }))
        expect(await client.materialize()).toBe(true)

        const emittedMessages = socketHarness.sockets[0]?.emitted
            .filter((entry) => entry.event === 'message')
            .map((entry) => {
                const payload = entry.args[0] as {
                    message: {
                        role: 'user' | 'agent'
                        content: { text?: string; data?: { message?: string } }
                    }
                }
                return payload.message.role === 'user'
                    ? payload.message.content.text
                    : payload.message.content.data?.message
            })

        expect(emittedMessages).toEqual(expectedMessages)
        client.close()
    })

    it('keeps an error event when the pending droppable queue overflows during materialization', async () => {
        socketHarness.sockets.length = 0
        const pendingMaterialization = deferred<Session>()
        const client = new ApiSessionClient('token', createSession(), {
            materialize: async () => await pendingMaterialization.promise
        })

        client.notifyUserActivity()
        client.sendSessionEvent({ type: 'error', message: 'Antigravity quota reached' })
        for (let index = 0; index < 300; index += 1) {
            client.sendSessionEvent({ type: 'ready' })
        }

        pendingMaterialization.resolve(createSession({ namespace: 'default' }))
        expect(await client.materialize()).toBe(true)

        const events = socketHarness.sockets[0]?.emitted
            .filter((entry) => entry.event === 'message')
            .map((entry) => (entry.args[0] as { message: { content: { data: { type: string; message?: string } } } }).message.content.data)
        expect(events).toContainEqual({ type: 'error', message: 'Antigravity quota reached' })
        client.close()
    })

    it('drains in-flight materialization and initial socket delivery before closing', async () => {
        socketHarness.sockets.length = 0
        const pendingMaterialization = deferred<Session>()
        const client = new ApiSessionClient('token', createSession(), {
            materialize: async () => await pendingMaterialization.promise
        })
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')
        socket.connectImmediately = false

        client.sendUserMessage('persist me')
        client.sendAgentMessage({ type: 'message', message: 'persist response' })
        client.sendSessionDeath('completed')

        let flushed = false
        const flushTask = client.flush({ timeoutMs: 1_000 }).then(() => {
            flushed = true
        })
        await Promise.resolve()
        expect(flushed).toBe(false)

        pendingMaterialization.resolve(createSession({ namespace: 'default' }))
        await vi.waitFor(() => expect(socket.connectCalls).toBe(1))
        expect(flushed).toBe(false)

        socket.triggerConnectError()
        await Promise.resolve()
        expect(flushed).toBe(false)

        socket.triggerConnect()
        await flushTask

        // The connect that flushes the queue must not follow session-end
        // with a session-alive, which would mark the ended session active.
        expect(socket.emitted.map((entry) => entry.event)).toEqual([
            'message',
            'message',
            'session-end'
        ])
        client.close()
    })

    it('skips materialization backoff and performs one final attempt during shutdown drain', async () => {
        socketHarness.sockets.length = 0
        const materialize = vi.fn(async () => {
            if (materialize.mock.calls.length === 1) {
                throw Object.assign(new Error('hub unavailable'), { isAxiosError: true })
            }
            return createSession({ namespace: 'default' })
        })
        const client = new ApiSessionClient('token', createSession(), { materialize })

        client.sendUserMessage('hello')
        await vi.waitFor(() => expect(materialize).toHaveBeenCalledTimes(1))
        await Promise.resolve()

        await client.flush({ timeoutMs: 500 })

        expect(materialize).toHaveBeenCalledTimes(2)
        expect(client.getState()).toBe('active')
        expect(socketHarness.sockets[0]?.emitted.some((entry) => entry.event === 'message')).toBe(true)
        client.close()
    })

    it('aborts in-flight materialization when closed', async () => {
        socketHarness.sockets.length = 0
        const observedSignals: AbortSignal[] = []
        const materialize = vi.fn(async (_snapshot, signal: AbortSignal) => {
            observedSignals.push(signal)
            return await new Promise<Session>((_resolve, reject) => {
                signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
            })
        })
        const client = new ApiSessionClient('token', createSession(), { materialize })

        const task = client.materialize()
        await Promise.resolve()
        client.close()

        expect(await task).toBe(false)
        expect(observedSignals[0]?.aborted).toBe(true)
        expect(client.getState()).toBe('closed')
    })

    it('reconnects a disconnected active session during final flush', async () => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({ namespace: 'default' }))
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')
        socket.connected = false
        socket.connectImmediately = false
        client.sendSessionDeath('completed')

        let flushed = false
        const flushTask = client.flush({ timeoutMs: 500 }).then(() => {
            flushed = true
        })
        await vi.waitFor(() => expect(socket.connectCalls).toBe(2))
        expect(flushed).toBe(false)

        socket.triggerConnect()
        await flushTask

        expect(socket.emitted.some((entry) => entry.event === 'session-end')).toBe(true)
        client.close()
    })

    it('reports an unconfirmed final flush when the socket cannot reconnect before the deadline', async () => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({ namespace: 'default' }))
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')
        socket.connected = false
        socket.connectImmediately = false
        client.sendSessionDeath('cleared')

        await expect(client.flush({ timeoutMs: 20 })).resolves.toBe(false)

        expect(socket.connectCalls).toBeGreaterThan(0)
        client.close()
    })

    it('emits hub-archived from update-session metadata (#1910)', async () => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockResolvedValue({ data: { messages: [] } })
        const session = createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'h', flavor: 'claude' },
            metadataVersion: 1
        })
        const client = new ApiSessionClient('token', session)
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')

        let archived = false
        client.on('hub-archived', () => { archived = true })

        socket.trigger('update', {
            body: {
                t: 'update-session',
                sid: session.id,
                metadata: {
                    version: 2,
                    value: {
                        path: '/tmp',
                        host: 'h',
                        flavor: 'claude',
                        lifecycleState: 'archived',
                        archivedBy: 'hub',
                        archiveReason: 'Archived from hub (CLI unreachable)'
                    }
                },
                agentState: null
            }
        })

        expect(archived).toBe(true)
        expect(client.getMetadata()?.lifecycleState).toBe('archived')
        client.close()
    })

    it('sends an explicit pin intent and keeps hub title ownership across the metadata acknowledgement', async () => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockResolvedValue({ data: { messages: [] } })
        const client = new ApiSessionClient('token', createSession({ metadataVersion: 1, metadata: { path: '/repo', host: 'test' } }))
        const socket = socketHarness.sockets[0]!
        const requests: unknown[] = []
        socket.emitWithAckImpl = async (event, data) => {
            if (event !== 'update-metadata') return {}
            requests.push(data)
            return { result: 'success', version: 2, metadata: { path: '/repo', host: 'test', name: 'Координатор', nameLock: 'agent' } }
        }
        client.updateMetadata(metadata => ({ ...metadata, name: 'Координатор' }), { pinTitle: true })
        expect(await client.flushMetadata()).toBe(true)
        expect(requests).toEqual([{ sid: client.sessionId, expectedVersion: 1, metadata: { path: '/repo', host: 'test', name: 'Координатор' }, pinTitle: true }])
        expect(client.getMetadata()).toMatchObject({ name: 'Координатор', nameLock: 'agent' })
        client.close()
    })

    it('stops metadata CAS when hub returns archived on version-mismatch (#1911 M1)', async () => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockResolvedValue({ data: { messages: [] } })
        const session = createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'h', flavor: 'claude', lifecycleState: 'running' },
            metadataVersion: 1
        })
        const client = new ApiSessionClient('token', session)
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')

        let ackCalls = 0
        let archived = false
        client.on('hub-archived', () => { archived = true })
        socket.emitWithAckImpl = async (event) => {
            if (event !== 'update-metadata') return {}
            ackCalls += 1
            return {
                result: 'version-mismatch',
                version: 2,
                metadata: {
                    path: '/tmp',
                    host: 'h',
                    flavor: 'claude',
                    lifecycleState: 'archived',
                    archivedBy: 'hub',
                    archiveReason: 'Archived from hub'
                }
            }
        }

        client.updateMetadata((meta) => ({ ...meta, lifecycleState: 'running', hostPid: 42 }))

        await vi.waitFor(() => {
            expect(client.getMetadata()?.lifecycleState).toBe('archived')
            expect(archived).toBe(true)
        })
        await new Promise((r) => setTimeout(r, 50))
        expect(ackCalls).toBe(1)
        client.close()
    })

    it('exits via hub-archived on success+merge-preserve ack (#1911 criterion 6)', async () => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockResolvedValue({ data: { messages: [] } })
        const session = createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'h', flavor: 'claude', lifecycleState: 'running' },
            metadataVersion: 1
        })
        const client = new ApiSessionClient('token', session)
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')

        let ackCalls = 0
        let archived = false
        client.on('hub-archived', () => { archived = true })
        socket.emitWithAckImpl = async (event) => {
            if (event !== 'update-metadata') return {}
            ackCalls += 1
            // Hub merge-preserved archive fields and returned success.
            return {
                result: 'success',
                version: 2,
                metadata: {
                    path: '/tmp',
                    host: 'h',
                    flavor: 'claude',
                    lifecycleState: 'archived',
                    archivedBy: 'hub',
                    archiveReason: 'Archived from hub',
                    hostPid: 42
                }
            }
        }

        client.updateMetadata((meta) => ({ ...meta, lifecycleState: 'running', hostPid: 42 }))

        await vi.waitFor(() => {
            expect(archived).toBe(true)
            expect(client.getMetadata()?.lifecycleState).toBe('archived')
        })
        await new Promise((r) => setTimeout(r, 50))
        expect(ackCalls).toBe(1)
        client.close()
    })

    it('reconciles hub-archived metadata on reconnect (#1910)', async () => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockResolvedValue({
            data: {
                session: {
                    metadataVersion: 1,
                    metadata: { path: '/tmp', host: 'h', flavor: 'claude' }
                },
                messages: []
            }
        })

        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'h', flavor: 'claude' },
            metadataVersion: 1
        }))
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')

        let archived = false
        client.on('hub-archived', () => { archived = true })

        // Establish first connection so hasConnectedOnce is true.
        socket.triggerConnect()
        await vi.waitFor(() => expect(axiosHarness.get).toHaveBeenCalled())

        axiosHarness.get.mockImplementation(async (url: string) => {
            if (String(url).includes('/messages')) {
                return { data: { messages: [] } }
            }
            return {
                data: {
                    session: {
                        metadataVersion: 5,
                        metadata: {
                            path: '/tmp',
                            host: 'h',
                            flavor: 'claude',
                            lifecycleState: 'archived',
                            archivedBy: 'hub',
                            archiveReason: 'Archived from hub (CLI unreachable)'
                        }
                    }
                }
            }
        })
        socket.connected = false
        socket.trigger('disconnect', 'transport close')
        socket.triggerConnect()

        await vi.waitFor(() => expect(archived).toBe(true))
        expect(client.getMetadata()?.archivedBy).toBe('hub')
        client.close()
    })
})

describe('ApiSessionClient agy transcript messages', () => {
    it('renders only the USER_REQUEST body, not the sections agy appends', () => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({ namespace: 'default' }))
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')

        // The shape agy actually writes for every terminal-typed message.
        sendAgyTranscriptEntry(client, {
            step_index: 0,
            source: 'USER_EXPLICIT',
            type: 'USER_INPUT',
            status: 'DONE',
            created_at: '2026-08-04T00:00:00Z',
            content: [
                '<USER_REQUEST>',
                'hi',
                '</USER_REQUEST>',
                '<ADDITIONAL_METADATA>',
                'The current local time is: 2026-08-04T09:00:00+09:00.',
                '</ADDITIONAL_METADATA>',
                '<USER_SETTINGS_CHANGE>',
                'The user changed setting `Model Selection` from None to Gemini 3.6 Flash (Low).',
                '</USER_SETTINGS_CHANGE>',
            ].join('\n'),
        } as never)

        const emitted = socket.emitted.find((entry) => entry.event === 'message')
        expect(emitted).toBeDefined()
        expect((emitted!.args[0] as any).message.content.text).toBe('hi')
        client.close()
    })
})

describe('ApiSessionClient incoming user messages', () => {
    it('gives every agent flavor a fallback title from the first real prompt', () => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'test', flavor: 'dsh' }
        }))
        const socket = socketHarness.sockets[0]
        const updateMetadata = vi.spyOn(client, 'updateMetadata').mockImplementation(() => {})
        client.onUserMessage(vi.fn())

        triggerIncomingUserMessage(socket, {
            seq: 10,
            text: '  Investigate\n\nthis   failure  ',
            sentFrom: 'webapp'
        })
        expect(updateMetadata).toHaveBeenCalledTimes(1)
        const firstUpdate = updateMetadata.mock.calls[0]![0]
        const titled = firstUpdate(client.getMetadata()!)
        expect(titled.summary?.text).toBe('Investigate this failure')

        triggerIncomingUserMessage(socket, {
            seq: 11,
            text: 'A later objective',
            sentFrom: 'webapp'
        })
        const secondUpdate = updateMetadata.mock.calls[1]![0]
        expect(secondUpdate(titled)).toBe(titled)
        client.close()
    })

    it('does not title a session from an internal control prompt', () => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'test', flavor: 'codex' }
        }))
        const socket = socketHarness.sockets[0]
        const updateMetadata = vi.spyOn(client, 'updateMetadata').mockImplementation(() => {})
        client.onUserMessage(vi.fn())

        triggerIncomingUserMessage(socket, {
            seq: 10,
            text: 'Regenerate the chat title now.',
            sentFrom: 'webapp',
            isMeta: true
        })
        expect(updateMetadata).not.toHaveBeenCalled()
        client.close()
    })

    it.each([true, false])('replays explicitly marked native queue input only for shared sessions (%s)', shared => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({
            metadata: { path: '/tmp', host: 'test', capabilities: { concurrentClients: shared } }
        }))
        const socket = socketHarness.sockets[0]
        const received = vi.fn()
        client.onUserMessage(received)
        const message = { id: 'native-queued', seq: 10, localId: 'native-client-id', content: {
            role: 'user', content: { type: 'text', text: 'queued before exit' },
            meta: { sentFrom: 'cli', isNativeQueuedMessage: true }
        } }
        socket.trigger('update', { body: { t: 'new-message', message } })
        socket.trigger('update', { body: { t: 'new-message', message } })
        expect(received).toHaveBeenCalledTimes(shared ? 1 : 0)
        if (shared) expect(received).toHaveBeenCalledWith(expect.objectContaining({
            content: { type: 'text', text: 'queued before exit' }
        }), 'native-client-id')
        client.close()
    })
    it('ignores CLI-originated transcript messages while advancing the incoming cursor', () => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({ namespace: 'default' }))
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')
        const onUserMessage = vi.fn()
        client.onUserMessage(onUserMessage)

        triggerIncomingUserMessage(socket, {
            id: 'historical-cli-message',
            seq: 10,
            text: 'historical prompt from the local transcript',
            sentFrom: 'cli'
        })
        triggerIncomingUserMessage(socket, {
            seq: 10,
            text: 'legacy duplicate at the filtered cursor',
            sentFrom: 'webapp'
        })
        triggerIncomingUserMessage(socket, {
            id: 'live-web-message',
            seq: 11,
            text: 'new prompt from the phone',
            sentFrom: 'webapp'
        })

        expect(onUserMessage).toHaveBeenCalledTimes(1)
        expect(onUserMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                content: expect.objectContaining({ text: 'new prompt from the phone' })
            }),
            undefined
        )
        client.close()
    })

    it('delivers only remote prompts from a mixed reconnect backfill', async () => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockReset()
        axiosHarness.get.mockResolvedValue({
            data: {
                messages: [
                    {
                        id: 'backfilled-cli-message',
                        seq: 2,
                        createdAt: 2,
                        localId: null,
                        content: {
                            role: 'user',
                            content: { type: 'text', text: 'historical local prompt' },
                            meta: { sentFrom: 'cli' }
                        }
                    },
                    {
                        id: 'backfilled-web-message',
                        seq: 3,
                        createdAt: 3,
                        localId: null,
                        content: {
                            role: 'user',
                            content: { type: 'text', text: 'remote prompt after reconnect' },
                            meta: { sentFrom: 'webapp' }
                        }
                    }
                ]
            }
        })
        const client = new ApiSessionClient('token', createSession({ namespace: 'default' }))
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')
        const receivedTexts: string[] = []
        client.onUserMessage((message) => {
            receivedTexts.push(message.content.text)
        })
        triggerIncomingUserMessage(socket, {
            id: 'initial-web-message',
            seq: 1,
            text: 'initial remote prompt',
            sentFrom: 'webapp'
        })

        socket.connected = false
        socket.trigger('disconnect', 'transport close')
        socket.triggerConnect()

        await vi.waitFor(() => expect(axiosHarness.get).toHaveBeenCalledOnce())
        await vi.waitFor(() => expect(receivedTexts).toEqual([
            'initial remote prompt',
            'remote prompt after reconnect'
        ]))
        expect(axiosHarness.get).toHaveBeenCalledWith(
            expect.stringContaining('/cli/sessions/'),
            expect.objectContaining({
                params: { afterSeq: 1, limit: 200 }
            })
        )
        client.close()
    })

    it.each(['webapp', 'telegram-bot'] as const)(
        'delivers %s-originated user messages',
        (sentFrom) => {
            socketHarness.sockets.length = 0
            const client = new ApiSessionClient('token', createSession({ namespace: 'default' }))
            const socket = socketHarness.sockets[0]
            if (!socket) throw new Error('expected socket')
            const onUserMessage = vi.fn()
            client.onUserMessage(onUserMessage)

            triggerIncomingUserMessage(socket, {
                id: `${sentFrom}-message`,
                seq: 1,
                text: `prompt from ${sentFrom}`,
                sentFrom
            })

            expect(onUserMessage).toHaveBeenCalledOnce()
            expect(onUserMessage).toHaveBeenCalledWith(
                expect.objectContaining({
                    meta: { sentFrom }
                }),
                undefined
            )
            client.close()
        }
    )
})

describe('ApiSessionClient HAPI title reminder injection', () => {
    function captureDeliveredText(sentFrom: string, text: string, options: {
        titleToolAvailable?: boolean
        isMeta?: boolean
        existingSummary?: string
    } = {}) {
        socketHarness.sockets.length = 0
        const metadata: Metadata = {
            path: '/tmp',
            host: 'test'
        }
        if (options.existingSummary) {
            metadata.summary = { text: options.existingSummary, updatedAt: 1 }
        }
        const client = new ApiSessionClient('token', createSession({ namespace: 'default', metadata }))
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')
        client.setHapiTitleToolAvailable(options.titleToolAvailable ?? true)
        const delivered: string[] = []
        client.onUserMessage((message) => { delivered.push(message.content.text) })
        triggerIncomingUserMessage(socket, {
            seq: 1,
            text,
            sentFrom: sentFrom as 'cli' | 'webapp' | 'telegram-bot',
            ...(options.isMeta ? { isMeta: true } : {})
        })
        client.close()
        return delivered
    }

    it('prepends a hidden title-check block to webapp prompts when change_title is available', () => {
        const [delivered] = captureDeliveredText('webapp', 'Взять слот')
        expect(delivered).toBeDefined()
        expect(delivered!.startsWith('<<<HAPI_TITLE_CHECK>>>')).toBe(true)
        expect(delivered!.endsWith('Взять слот')).toBe(true)
        expect(delivered!).toContain('change_title')
        expect(delivered!).toContain('<<<END_HAPI_TITLE_CHECK>>>')
        // The marker block must be wrapped — raw reminder must not be
        // concatenated with the user text without the closing marker.
        expect(delivered!).not.toContain('<<<HAPI_TITLE_CHECK>>>Взять слот')
    })

    it('prepends the reminder to telegram-originated prompts too', () => {
        const [delivered] = captureDeliveredText('telegram', 'продолжай')
        expect(delivered!.startsWith('<<<HAPI_TITLE_CHECK>>>')).toBe(true)
        expect(delivered!.endsWith('продолжай')).toBe(true)
    })

    it('skips injection when the flavor does not expose change_title', () => {
        const [delivered] = captureDeliveredText('webapp', 'Взять слот', { titleToolAvailable: false })
        expect(delivered).toBe('Взять слот')
    })

    it('skips injection for synthetic meta prompts (e.g. title regeneration)', () => {
        const [delivered] = captureDeliveredText('webapp', 'Regenerate the chat title now.', { isMeta: true })
        expect(delivered).toBe('Regenerate the chat title now.')
    })

    it('uses force mode for regenerate-title internal control prompts', () => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'test' }
        }))
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')
        client.setHapiTitleToolAvailable(true)
        const delivered: string[] = []
        client.onUserMessage((message) => { delivered.push(message.content.text) })
        socket.trigger('update', {
            body: {
                t: 'new-message',
                message: {
                    id: 'regenerate',
                    seq: 1,
                    localId: null,
                    content: {
                        role: 'user',
                        content: { type: 'text', text: 'Regenerate the chat title now.' },
                        meta: { sentFrom: 'webapp', internalControl: 'regenerate-title' }
                    }
                }
            }
        })
        client.close()
        expect(delivered[0]).toContain('explicitly requests regeneration')
        expect(delivered[0]).toContain('Do not send any user-facing text')
    })

    it('does not inject for cli-originated native-queued prompts (concurrent replay)', () => {
        // Native-queued cli messages bypass the cli-echo filter and reach
        // enqueueUserMessage; ensure the title-check block is not prepended
        // for them.
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: {
                path: '/tmp',
                host: 'test',
                capabilities: { concurrentClients: true }
            }
        }))
        const socket = socketHarness.sockets[0]
        if (!socket) throw new Error('expected socket')
        client.setHapiTitleToolAvailable(true)
        const delivered: string[] = []
        client.onUserMessage((message) => { delivered.push(message.content.text) })
        socket.trigger('update', {
            body: {
                t: 'new-message',
                message: {
                    id: 'native-cli-message',
                    seq: 1,
                    localId: 'native-cli-local',
                    content: {
                        role: 'user',
                        content: { type: 'text', text: 'native cli prompt' },
                        meta: { sentFrom: 'cli', isNativeQueuedMessage: true }
                    }
                }
            }
        })
        client.close()
        expect(delivered[0]).toBe('native cli prompt')
    })
})

describe('isExternalUserMessage', () => {
    const baseUserMsg = {
        type: 'user' as const,
        uuid: 'test-uuid',
        userType: 'external' as const,
        isSidechain: false,
        message: { role: 'user', content: 'hello' },
    }

    it('returns true for a real user text message', () => {
        expect(isExternalUserMessage(baseUserMsg)).toBe(true)
    })

    it('returns false when isMeta is true (skill injections)', () => {
        expect(isExternalUserMessage({ ...baseUserMsg, isMeta: true })).toBe(false)
    })

    it('returns false when isSidechain is true', () => {
        expect(isExternalUserMessage({ ...baseUserMsg, isSidechain: true })).toBe(false)
    })

    it('returns true when content is an array of text blocks', () => {
        expect(
            isExternalUserMessage({
                ...baseUserMsg,
                message: { role: 'user', content: [{ type: 'text', text: 'hello array' }] },
            } as never)
        ).toBe(true)
    })

    it('returns false when content is a non-text array (tool results)', () => {
        expect(
            isExternalUserMessage({
                ...baseUserMsg,
                message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'y' }] },
            } as never)
        ).toBe(false)
    })

    it('returns false for assistant messages', () => {
        expect(
            isExternalUserMessage({
                type: 'assistant',
                uuid: 'test-uuid',
                message: { role: 'assistant', content: 'hi' },
            } as never)
        ).toBe(false)
    })

    // System-injected content detection
    it('returns false for <task-notification> messages', () => {
        expect(
            isExternalUserMessage({
                ...baseUserMsg,
                message: { role: 'user', content: '<task-notification>\n<task-id>abc123</task-id>\n</task-notification>' },
            })
        ).toBe(false)
    })

    it('returns false for <command-name> messages', () => {
        expect(
            isExternalUserMessage({
                ...baseUserMsg,
                message: { role: 'user', content: '<command-name>/clear</command-name>' },
            })
        ).toBe(false)
    })

    it('returns false for <local-command-caveat> messages', () => {
        expect(
            isExternalUserMessage({
                ...baseUserMsg,
                message: { role: 'user', content: '<local-command-caveat>Caveat: ...</local-command-caveat>' },
            })
        ).toBe(false)
    })

    it('returns false for <system-reminder> messages', () => {
        expect(
            isExternalUserMessage({
                ...baseUserMsg,
                message: { role: 'user', content: '<system-reminder>\nToday is 2026.\n</system-reminder>' },
            })
        ).toBe(false)
    })

    it('returns true for user text that mentions XML-like strings but is not injected', () => {
        expect(
            isExternalUserMessage({
                ...baseUserMsg,
                message: { role: 'user', content: 'How do I use the <task-notification> tag?' },
            })
        ).toBe(true)
    })

    it('returns false for <task-notification> with leading whitespace', () => {
        expect(
            isExternalUserMessage({
                ...baseUserMsg,
                message: { role: 'user', content: '  \n<task-notification>\n<task-id>x</task-id>\n</task-notification>' },
            })
        ).toBe(false)
    })
})

describe('IncomingMessageFilter (HAPI Bot R3 finding #1)', () => {
    it('accepts a mature scheduled message whose seq is below the latest cursor', () => {
        // schedule seq=10, immediate seq=11 acks first → cursor=11.
        // seq=10 matures: seq-only dedup would drop it; id-based dedup must accept.
        const filter = new IncomingMessageFilter()
        expect(filter.accept({ id: 'msg-imm', seq: 11 })).toBe(true)
        expect(filter.accept({ id: 'msg-sched', seq: 10 })).toBe(true)
    })

    it('rejects an exact id duplicate (re-emit on the next mature tick)', () => {
        const filter = new IncomingMessageFilter()
        expect(filter.accept({ id: 'msg-1', seq: 1 })).toBe(true)
        expect(filter.accept({ id: 'msg-1', seq: 1 })).toBe(false)
    })

    it('falls back to seq-only dedup for messages without an id', () => {
        const filter = new IncomingMessageFilter()
        expect(filter.accept({ seq: 5 })).toBe(true)
        // seq <= cursor and no id → drop (legacy behaviour preserved).
        expect(filter.accept({ seq: 4 })).toBe(false)
        expect(filter.accept({ seq: 5 })).toBe(false)
    })

    it('advances cursorSeq monotonically regardless of arrival order', () => {
        const filter = new IncomingMessageFilter()
        filter.accept({ id: 'a', seq: 11 })
        filter.accept({ id: 'b', seq: 10 })
        expect(filter.cursorSeq()).toBe(11)
    })

    it('bounds the seen-id set to the configured capacity (LRU eviction)', () => {
        const filter = new IncomingMessageFilter(3)
        filter.accept({ id: 'a', seq: 1 })
        filter.accept({ id: 'b', seq: 2 })
        filter.accept({ id: 'c', seq: 3 })
        filter.accept({ id: 'd', seq: 4 })
        // 'a' should have been evicted — re-presenting it is treated as new.
        expect(filter.accept({ id: 'a', seq: 5 })).toBe(true)
        // 'd' is still in the set.
        expect(filter.accept({ id: 'd', seq: 6 })).toBe(false)
    })

    it('refreshes recency on dedup hit so re-emits survive bursts of unrelated ids', () => {
        // Models the documented contract: the hub re-emits the same id every 5 s
        // until the CLI acks.  If the dedup were FIFO (insert-order only), a
        // burst of capacity-many unrelated ids between re-emits would evict the
        // pending id and the next re-emit would double-deliver.
        const filter = new IncomingMessageFilter(3)
        // Pre-fill so 'pending' is not at the head.
        filter.accept({ id: 'a', seq: 1 })
        filter.accept({ id: 'pending', seq: 2 })
        filter.accept({ id: 'b', seq: 3 })
        // Re-emit pending → recency refresh moves it to the tail.
        expect(filter.accept({ id: 'pending', seq: 4 })).toBe(false)
        // Burst that evicts oldest entries.  Without the refresh 'pending' would
        // be at insert position 2 and would be evicted; with the refresh it is
        // now the newest entry and survives.
        filter.accept({ id: 'c', seq: 5 })
        filter.accept({ id: 'd', seq: 6 })
        // 'a' (oldest) and then 'b' should have been evicted; 'pending' must
        // still dedup.
        expect(filter.accept({ id: 'pending', seq: 7 })).toBe(false)
        expect(filter.accept({ id: 'a', seq: 8 })).toBe(true)
        expect(filter.accept({ id: 'b', seq: 9 })).toBe(true)
    })
})


describe('ApiSessionClient self close', () => {
    async function fixture(agentCloseProtected = false) {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockReset()
        axiosHarness.get.mockImplementation(async (url: string) => {
            if (url.endsWith('/agent-close') && agentCloseProtected) {
                return { status: 403, data: { error: 'The user has disabled agent closing for this session.' } }
            }
            return { status: 200, data: { ok: true, messages: [] } }
        })
        axiosHarness.post.mockReset()
        axiosHarness.post.mockImplementation(async (url: string) => ({
            status: 200,
            data: url.endsWith('/api/auth') ? { token: 'session-jwt' } : { ok: true }
        }))
        const client = new ApiSessionClient('session-token:namespace', createSession({ namespace: 'default' }))
        const socket = socketHarness.sockets[0]!
        client.keepAlive(true, 'remote')
        if (!agentCloseProtected) await client.requestCloseAfterTurn()
        return { client, socket, archiveCalls: () => axiosHarness.post.mock.calls.filter(([url]) => url.endsWith('/archive')) }
    }

    it('waits for idle and final-message acknowledgement, and archives only its own session once', async () => {
        vi.useFakeTimers()
        const { client, socket, archiveCalls } = await fixture()
        try {
            await client.requestCloseAfterTurn()
            await vi.advanceTimersByTimeAsync(5_000)
            expect(archiveCalls()).toHaveLength(0)
            const flushed = deferred<unknown>()
            socket.emitWithAckImpl = () => flushed.promise
            client.sendAgentMessage({ type: 'message', message: 'Task committed and ready' })
            client.keepAlive(false, 'remote')
            await vi.advanceTimersByTimeAsync(500)
            client.keepAlive(true, 'remote')
            await vi.advanceTimersByTimeAsync(1_000)
            expect(archiveCalls()).toHaveLength(0)
            client.keepAlive(false, 'remote')
            await vi.advanceTimersByTimeAsync(1_000)
            expect(archiveCalls()).toHaveLength(0)
            flushed.resolve({})
            await vi.advanceTimersByTimeAsync(0)
            expect(archiveCalls()).toEqual([[
                expect.stringContaining(`/api/sessions/${client.sessionId}/archive`), { markRead: true, source: 'agent' },
                expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer session-jwt' }) })
            ]])
            expect(axiosHarness.post).toHaveBeenCalledWith(expect.stringContaining('/api/auth'),
                { accessToken: 'session-token:namespace' }, expect.anything())
            client.keepAlive(false, 'remote')
            await vi.advanceTimersByTimeAsync(5_000)
            expect(archiveCalls()).toHaveLength(1)
        } finally {
            client.close()
            vi.useRealTimers()
        }
    })

    it('reports the user restriction before arming any close', async () => {
        vi.useFakeTimers()
        const { client, archiveCalls } = await fixture(true)
        try {
            await expect(client.requestCloseAfterTurn()).rejects.toThrow('The user has disabled agent closing')
            client.keepAlive(false, 'remote')
            await vi.advanceTimersByTimeAsync(5_000)
            expect(archiveCalls()).toHaveLength(0)
        } finally {
            client.close()
            vi.useRealTimers()
        }
    })

    it.each(['remote', 'native'] as const)('cancels close on new %s input while final messages are flushing', async (source) => {
        vi.useFakeTimers()
        const { client, socket, archiveCalls } = await fixture()
        try {
            const flushed = deferred<unknown>()
            socket.emitWithAckImpl = () => flushed.promise
            client.keepAlive(false, 'remote')
            await vi.advanceTimersByTimeAsync(1_000)
            if (source === 'remote') triggerIncomingUserMessage(socket, { seq: 1, text: 'One more change', sentFrom: 'webapp' })
            else client.sendUserMessage('One more change')
            flushed.resolve({})
            await vi.advanceTimersByTimeAsync(5_000)
            client.keepAlive(false, 'remote')
            await vi.advanceTimersByTimeAsync(5_000)
            expect(archiveCalls()).toHaveLength(0)
        } finally {
            client.close()
            vi.useRealTimers()
        }
    })

    it.each(['flush', 'archive'] as const)('reports a failed %s and keeps the session open', async (failure) => {
        vi.useFakeTimers()
        const { client, socket, archiveCalls } = await fixture()
        try {
            if (failure === 'flush') socket.emitWithAckImpl = async () => { throw new Error('hub unavailable') }
            else axiosHarness.post.mockRejectedValueOnce(new Error('hub archive unavailable'))
            client.keepAlive(false, 'remote')
            await vi.advanceTimersByTimeAsync(1_000)
            expect(archiveCalls()).toHaveLength(failure === 'archive' ? 1 : 0)
            expect(socket.connected).toBe(true)
            expect(socket.emitted).toContainEqual(expect.objectContaining({
                event: 'message', args: [expect.objectContaining({
                    message: expect.objectContaining({ content: expect.objectContaining({
                        type: 'event', data: expect.objectContaining({
                            type: 'error', message: expect.stringContaining(failure === 'flush' ? 'Final messages could not be confirmed' : 'hub archive unavailable')
                        })
                    }) })
                })]
            }))
        } finally {
            client.close()
            vi.useRealTimers()
        }
    })
})

describe('explicit title action metadata refresh', () => {
    it('observes user lock changes without rolling back a newer socket metadata version', async () => {
        const client = new ApiSessionClient('test-token', createSession({
            metadataVersion: 10, metadata: { path: '/tmp', host: 'test', name: 'Pinned', nameLock: 'user' }
        }))
        try {
            axiosHarness.get.mockResolvedValue({ data: { session: {
                metadataVersion: 11, metadata: { path: '/tmp', host: 'test', name: 'Pinned', nameLock: undefined }
            } } })
            expect(await client.refreshMetadata()).toBe(true)
            expect(client.getMetadata()?.nameLock).toBeUndefined()
            axiosHarness.get.mockResolvedValue({ data: { session: {
                metadataVersion: 9, metadata: { path: '/tmp', host: 'test', name: 'Old', nameLock: 'user' }
            } } })
            expect(await client.refreshMetadata()).toBe(true)
            expect(client.getMetadata()).toMatchObject({ name: 'Pinned', nameLock: undefined })
        } finally { client.close() }
    })

    it('reports an unavailable or malformed Hub response instead of trusting cached lock state', async () => {
        const client = new ApiSessionClient('test-token', createSession())
        try {
            axiosHarness.get.mockRejectedValue(new Error('Offline'))
            expect(await client.refreshMetadata()).toBe(false)
            axiosHarness.get.mockResolvedValue({ data: { session: { metadataVersion: 99, metadata: { nameLock: 'user' } } } })
            expect(await client.refreshMetadata()).toBe(false)
        } finally { client.close() }
    })
})

describe('ApiSessionClient runtime heartbeat', () => {
    it('replays the latest runtime when the socket connects (#2053)', () => {
        const client = new ApiSessionClient('token', createSession())
        const socket = socketHarness.sockets.at(-1)!
        socket.connected = false
        socket.emitted.length = 0

        client.keepAlive(true, 'remote', { permissionMode: 'bypassPermissions' })
        expect(socket.emitted).toEqual([])

        socket.triggerConnect()
        expect(socket.emitted.filter((entry) => entry.event === 'session-alive').map((entry) => entry.args[0])).toEqual([
            { sid: client.sessionId, time: expect.any(Number), thinking: true, mode: 'remote', permissionMode: 'bypassPermissions' }
        ])
        client.close()
    })

    it('delivers state changes when the transport is busy, and only lets repeated heartbeats drop', () => {
        const client = new ApiSessionClient('token', createSession())
        const socket = socketHarness.sockets.at(-1)!
        socket.connected = true
        socket.dropVolatile = true
        socket.emitted.length = 0

        client.keepAlive(false, 'remote')
        client.keepAlive(true, 'remote')
        client.keepAlive(true, 'remote')
        client.keepAlive(false, 'remote')
        // A turn that starts offline is replayed on connect; its end must still arrive.
        socket.connected = false
        client.keepAlive(true, 'remote')
        socket.triggerConnect()
        client.keepAlive(false, 'remote')

        expect(socket.emitted
            .filter((entry) => entry.event === 'session-alive')
            .map((entry) => (entry.args[0] as { thinking: boolean }).thinking)).toEqual([false, true, false, true, false])
        client.close()
    })

    it('releases queued messages, latestKeepAlive, and terminal replay buffer on close()', () => {
        const client = new ApiSessionClient('token', createSession())
        client.emitAgentTerminalOutput('x'.repeat(4096))
        client.keepAlive(true, 'remote', { model: 'gpt-5' })
        const internals = client as unknown as {
            pendingMessages: unknown[]
            pendingHubPromptEchoes: unknown[]
            agentTerminalLocalBuffer: string
            latestKeepAlive: unknown
        }
        internals.pendingMessages.push({ message: { role: 'user', content: { type: 'text', text: 'queued' } } })
        internals.pendingHubPromptEchoes.push({ text: 'echo', localIds: ['loc-1'] })

        client.close()

        expect(internals.agentTerminalLocalBuffer).toBe('')
        expect(internals.pendingMessages).toEqual([])
        expect(internals.pendingHubPromptEchoes).toEqual([])
        expect(internals.latestKeepAlive).toBeNull()
    })
})


describe('ApiSessionClient durable status identity', () => {
    it('preserves an explicit Hub localId independently of the inner event ID', () => {
        socketHarness.sockets.length = 0;
        const client = new ApiSessionClient('token', createSession({ namespace: 'default' }));
        client.sendSessionEvent({ type: 'message', message: 'Compaction started' }, 'event-id', { localId: 'native-apply:started' });
        const sent = socketHarness.sockets[0]!.emitted.find(entry => entry.event === 'message');
        expect(sent?.args[0]).toMatchObject({ localId: 'native-apply:started', message: { content: { id: 'event-id', type: 'event', data: { type: 'message', message: 'Compaction started' } } } });
        client.close();
    });
});

describe('ApiSessionClient metadata cancellation and reconnect ordering', () => {
    it('skips an opted-in no-op without emitting a metadata update', async () => {
        const client = new ApiSessionClient('token', createSession({
            namespace: 'default', metadata: { path: '/tmp', host: 'fixture' }
        }))
        const socket = socketHarness.sockets.at(-1)!
        try {
            client.updateMetadata(current => current, { skipUnchanged: true })
            expect(await client.flushMetadata()).toBe(true)
            expect(socket.timeoutEmits.some(({ event }) => event === 'update-metadata')).toBe(false)
        } finally {
            client.close()
        }
    })

    it('abandons a retrying updateMetadata write without sending when signal aborts', async () => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockResolvedValue({ data: { messages: [] } })
        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'h', flavor: 'claude' },
            metadataVersion: 1
        }))
        const socket = socketHarness.sockets[0]!
        let attempts = 0
        const abortController = new AbortController()
        socket.emitWithAckImpl = async (event) => {
            if (event !== 'update-metadata') return {}
            attempts += 1
            abortController.abort()
            throw new Error('transient failure')
        }

        client.updateMetadata((meta) => ({ ...meta, name: 'pending' }), { signal: abortController.signal })
        await vi.waitFor(() => expect(attempts).toBe(1))

        expect(await client.flushMetadata(5_000)).toBe(true)
        expect(attempts).toBe(1)
        expect(client.getMetadata()?.name).toBeUndefined()
        client.close()
    })

    it('does not emit update-metadata while disconnected and skips if aborted before reconnect', async () => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockResolvedValue({ data: { messages: [] } })
        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'h', flavor: 'claude' },
            metadataVersion: 1
        }))
        const socket = socketHarness.sockets[0]!
        socket.connected = false
        let emitCalls = 0
        const abortController = new AbortController()
        socket.emitWithAckImpl = async (event) => {
            if (event === 'update-metadata') emitCalls += 1
            return { result: 'success', version: 2, metadata: { path: '/tmp', host: 'h', flavor: 'claude' } }
        }

        client.updateMetadata((meta) => ({ ...meta, name: 'pending' }), { signal: abortController.signal })
        await new Promise((r) => setTimeout(r, 50))
        expect(emitCalls).toBe(0)

        abortController.abort()
        socket.triggerConnect()
        expect(await client.flushMetadata(5_000)).toBe(true)
        expect(emitCalls).toBe(0)
        client.close()
    })

    it('invokes onReconnect after refreshMetadata completes on reconnect', async () => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockClear()
        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'h', flavor: 'claude' },
            metadataVersion: 1
        }))
        const socket = socketHarness.sockets[0]!

        const refreshDeferred = deferred<{ data: { session: { metadataVersion: number; metadata: Record<string, unknown> } } }>()
        axiosHarness.get.mockImplementation(async (url: string) => {
            if (String(url).includes('/messages')) return { data: { messages: [] } }
            return await refreshDeferred.promise
        })

        let observedName: unknown = 'not-called'
        client.onReconnect(() => {
            observedName = client.getMetadata()?.name ?? null
        })

        socket.connected = false
        socket.trigger('disconnect', 'transport close')
        socket.triggerConnect()

        await new Promise((r) => setTimeout(r, 20))
        expect(observedName).toBe('not-called')

        refreshDeferred.resolve({
            data: {
                session: {
                    metadataVersion: 2,
                    metadata: { path: '/tmp', host: 'h', flavor: 'claude', name: 'Refreshed' }
                }
            }
        })

        await vi.waitFor(() => expect(observedName).toBe('Refreshed'))
        client.close()
    })

    it('does not apply a delayed ack locally after AbortSignal aborts (item 2)', async () => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockResolvedValue({ data: { messages: [] } })
        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'h', flavor: 'claude' },
            metadataVersion: 1
        }))
        const socket = socketHarness.sockets[0]!
        const ackDeferred = deferred<Record<string, unknown>>()
        let emitCalls = 0
        socket.emitWithAckImpl = async (event, payload) => {
            if (event !== 'update-metadata') return {}
            emitCalls += 1
            if (emitCalls === 1) {
                return await ackDeferred.promise
            }
            const req = payload as { expectedVersion: number }
            // Hub already cleared claudeRewind at version 3 via rejected RPC.
            if (req.expectedVersion < 3) {
                return {
                    result: 'version-mismatch',
                    version: 3,
                    metadata: { path: '/tmp', host: 'h', flavor: 'claude' }
                }
            }
            return {
                result: 'success',
                version: 4,
                metadata: { ...(payload as { metadata: Record<string, unknown> }).metadata }
            }
        }

        const abortController = new AbortController()
        client.updateMetadata(
            (meta) => ({
                ...meta,
                claudeRewind: {
                    targetLocalId: 'm1',
                    truncateFromLocalId: 'm1',
                    keepBoundary: 'uuid-0',
                    droppedPrompts: ['uuid-1']
                }
            }),
            { signal: abortController.signal }
        )

        await vi.waitFor(() => expect(emitCalls).toBe(1))
        abortController.abort()
        // The delayed ack for the aborted write arrives after abort.
        ackDeferred.resolve({
            result: 'success',
            version: 2,
            metadata: {
                path: '/tmp',
                host: 'h',
                flavor: 'claude',
                claudeRewind: {
                    targetLocalId: 'm1',
                    truncateFromLocalId: 'm1',
                    keepBoundary: 'uuid-0',
                    droppedPrompts: ['uuid-1']
                }
            }
        })

        expect(await client.flushMetadata(5_000)).toBe(true)
        // Must NOT regain claudeRewind locally after abort.
        expect(client.getMetadata()?.claudeRewind).toBeUndefined()

        // Subsequent write recovers via version-mismatch without resurrecting claudeRewind.
        client.updateMetadata((meta) => ({ ...meta, name: 'AfterClear' }))
        expect(await client.flushMetadata(5_000)).toBe(true)
        expect(client.getMetadata()?.claudeRewind).toBeUndefined()
        expect(client.getMetadata()?.name).toBe('AfterClear')
        client.close()
    })

    it('passes metadataRefreshed flag to onReconnect handler on success vs failure (item 3a)', async () => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockClear()
        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'h', flavor: 'claude' },
            metadataVersion: 1
        }))
        const socket = socketHarness.sockets[0]!
        const seenFlags: Array<boolean | undefined> = []
        client.onReconnect((refreshed?: boolean) => {
            seenFlags.push(refreshed)
        })

        axiosHarness.get.mockImplementation(async (url: string) => {
            if (String(url).includes('/messages')) return { data: { messages: [] } }
            return { data: { session: { metadataVersion: 2, metadata: { path: '/tmp', host: 'h', flavor: 'claude' } } } }
        })
        socket.connected = false
        socket.trigger('disconnect', 'transport close')
        socket.triggerConnect()
        await vi.waitFor(() => expect(seenFlags).toEqual([true]))

        axiosHarness.get.mockImplementation(async (url: string) => {
            if (String(url).includes('/messages')) return { data: { messages: [] } }
            throw new Error('network down')
        })
        socket.connected = false
        socket.trigger('disconnect', 'transport close')
        socket.triggerConnect()
        await vi.waitFor(() => expect(seenFlags).toEqual([true, false]))
        client.close()
    })

    it('stops retrying updateMetadata when close() transitions state to closed (item 4)', async () => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockResolvedValue({ data: { messages: [] } })
        const client = new ApiSessionClient('token', createSession({
            namespace: 'default',
            metadata: { path: '/tmp', host: 'h', flavor: 'claude' },
            metadataVersion: 1
        }))
        const socket = socketHarness.sockets[0]!
        socket.connected = false
        let handlerCalls = 0
        client.updateMetadata((meta) => {
            handlerCalls += 1
            return { ...meta, name: 'pending' }
        })

        await vi.waitFor(() => expect(handlerCalls).toBeGreaterThanOrEqual(1))
        client.close()
        const callsAtClose = handlerCalls

        // Without stopping on closed state, backoff keeps retrying every 250-1000ms forever.
        await new Promise((r) => setTimeout(r, 1_100))
        expect(handlerCalls).toBe(callsAtClose)
    })

    it('refreshes PR awareness from the socket and forgets it on disconnect', () => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession())
        const socket = socketHarness.sockets[0]!
        const changed = vi.fn()
        client.on('github-pr-awareness', changed)
        socket.trigger('github-pr-awareness', true)
        expect(client.githubPrAwareness).toBe(true)
        expect(changed).toHaveBeenCalledWith(true)
        socket.trigger('disconnect', 'transport close')
        expect(client.githubPrAwareness).toBeUndefined()
        socket.trigger('github-pr-awareness', false)
        expect(client.githubPrAwareness).toBe(false)
        client.close()
    })

    it('retries a lost agent state ACK and releases the lock for subsequent updates', async () => {
        vi.useFakeTimers()
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession())
        try {
            const socket = socketHarness.sockets[0]!
            const values: boolean[] = []
            socket.emitWithAckImpl = async (event, payload) => {
                if (event !== 'update-state') return {}
                const request = payload as { expectedVersion: number; agentState: { controlledByUser: boolean } }
                values.push(request.agentState.controlledByUser)
                if (values.length === 1) return new Promise<never>(() => {})
                return { result: 'success', version: request.expectedVersion + 1, agentState: request.agentState }
            }
            client.updateAgentState(state => ({ ...state, controlledByUser: true }))
            client.updateAgentState(state => ({ ...state, controlledByUser: false }))
            await vi.advanceTimersByTimeAsync(6_500)
            expect(values).toEqual([true, true, false])
        } finally {
            client.close()
            vi.useRealTimers()
        }
    })

    it('retries timed-out updateMetadata ack, releases metadataLock, and allows subsequent writes', async () => {
        vi.useFakeTimers()
        try {
            socketHarness.sockets.length = 0
            axiosHarness.get.mockResolvedValue({ data: { messages: [] } })
            const client = new ApiSessionClient('token', createSession({
                namespace: 'default',
                metadata: { path: '/tmp', host: 'h', flavor: 'claude' },
                metadataVersion: 1
            }))
            const socket = socketHarness.sockets[0]!
            const firstEmitStarted = deferred<void>()
            let secondEmitAcked = false
            let thirdEmitAcked = false
            const seenNames: Array<unknown> = []

            let emitCalls = 0
            socket.emitWithAckImpl = async (event, payload) => {
                if (event !== 'update-metadata') return {}
                emitCalls += 1
                const req = payload as { expectedVersion: number; metadata: Record<string, unknown> }
                seenNames.push(req.metadata.name)
                if (emitCalls === 1) {
                    firstEmitStarted.resolve()
                    return await new Promise<never>(() => {})
                }
                if (emitCalls === 2) {
                    secondEmitAcked = true
                    return {
                        result: 'success',
                        version: req.expectedVersion + 1,
                        metadata: req.metadata
                    }
                }
                thirdEmitAcked = true
                return {
                    result: 'success',
                    version: req.expectedVersion + 1,
                    metadata: req.metadata
                }
            }

            client.updateMetadata((meta) => ({ ...meta, name: 'first' }))
            client.updateMetadata((meta) => ({ ...meta, name: 'second' }))

            await firstEmitStarted.promise
            // Before the fix, update-metadata uses untimed emitWithAck, so advancing past 5s + backoff never retries.
            await vi.advanceTimersByTimeAsync(5_000)
            await vi.advanceTimersByTimeAsync(1_100)
            await vi.advanceTimersByTimeAsync(10)

            expect(socket.timeoutEmits.filter((entry) => entry.event === 'update-metadata')).toEqual([
                { event: 'update-metadata', ms: 5_000 },
                { event: 'update-metadata', ms: 5_000 },
                { event: 'update-metadata', ms: 5_000 }
            ])
            expect(secondEmitAcked).toBe(true)
            expect(thirdEmitAcked).toBe(true)
            expect(seenNames).toEqual(['first', 'first', 'second'])
            expect(client.getMetadata()?.name).toBe('second')
            client.close()
        } finally {
            vi.useRealTimers()
        }
    })

    it('stops retrying an aborted updateMetadata write after ack timeout and releases metadataLock', async () => {
        vi.useFakeTimers()
        try {
            socketHarness.sockets.length = 0
            axiosHarness.get.mockResolvedValue({ data: { messages: [] } })
            const client = new ApiSessionClient('token', createSession({
                namespace: 'default',
                metadata: { path: '/tmp', host: 'h', flavor: 'claude' },
                metadataVersion: 1
            }))
            const socket = socketHarness.sockets[0]!
            const firstEmitStarted = deferred<void>()
            let subsequentAcked = false
            const emittedNames: Array<unknown> = []

            let emitCalls = 0
            socket.emitWithAckImpl = async (event, payload) => {
                if (event !== 'update-metadata') return {}
                emitCalls += 1
                const req = payload as { expectedVersion: number; metadata: Record<string, unknown> }
                emittedNames.push(req.metadata.name)
                if (emitCalls === 1) {
                    firstEmitStarted.resolve()
                    return await new Promise<never>(() => {})
                }
                subsequentAcked = true
                return {
                    result: 'success',
                    version: req.expectedVersion + 1,
                    metadata: req.metadata
                }
            }

            const abortController = new AbortController()
            client.updateMetadata(
                (meta) => ({ ...meta, name: 'aborted-intent' }),
                { signal: abortController.signal }
            )

            await firstEmitStarted.promise
            abortController.abort()
            client.updateMetadata((meta) => ({ ...meta, name: 'after-abort' }))

            await vi.advanceTimersByTimeAsync(5_000)
            await vi.advanceTimersByTimeAsync(1_100)
            await vi.advanceTimersByTimeAsync(10)

            expect(subsequentAcked).toBe(true)
            expect(socket.timeoutEmits.filter((entry) => entry.event === 'update-metadata')).toEqual([
                { event: 'update-metadata', ms: 5_000 },
                { event: 'update-metadata', ms: 5_000 }
            ])
            expect(emittedNames).toEqual(['aborted-intent', 'after-abort'])
            expect(client.getMetadata()?.name).toBe('after-abort')
            client.close()
        } finally {
            vi.useRealTimers()
        }
    })
})

describe('ApiSessionClient after session-end', () => {
    const lifecycleEvents = (socket: (typeof socketHarness.sockets)[number]) =>
        socket.emitted.map((entry) => entry.event).filter((event) => event === 'session-end' || event === 'session-alive')

    beforeEach(() => {
        socketHarness.sockets.length = 0
        axiosHarness.get.mockReset()
        axiosHarness.get.mockImplementation(async (url: string) => (
            String(url).endsWith('/messages')
                ? { data: { messages: [] } }
                : { data: { session: { metadataVersion: 0, metadata: null } } }
        ))
    })

    it('requests a hold on the final session-end after a child exit', () => {
        const client = new ApiSessionClient('token', createSession())
        const socket = socketHarness.sockets[0]!
        try {
            client.holdUndeliveredOnEnd()
            client.sendSessionDeath('error')
            expect(socket.emitted.find(e => e.event === 'session-end')?.args[0])
                .toMatchObject({ reason: 'error', holdUndelivered: true })
        } finally {
            client.close()
        }
    })

    it('does not announce the session alive when it reconnects after session-end', () => {
        const client = new ApiSessionClient('token', createSession())
        const socket = socketHarness.sockets[0]!
        client.keepAlive(true, 'remote')

        // Transport drops; socket.io buffers session-end and flushes it before
        // the reconnect's 'connect' handler runs.
        socket.connected = false
        socket.trigger('disconnect', 'transport close')
        socket.emitted.length = 0
        client.sendSessionDeath('terminated')
        socket.triggerConnect()

        try {
            expect(lifecycleEvents(socket)).toEqual(['session-end'])
        } finally {
            client.close()
        }
    })

    it('drops a heartbeat sent after session-end', () => {
        const client = new ApiSessionClient('token', createSession())
        const socket = socketHarness.sockets[0]!
        client.keepAlive(true, 'remote')
        socket.emitted.length = 0

        client.sendSessionDeath('terminated')
        // A winding-down agent can still report thinking/mode changes.
        client.keepAlive(false, 'remote')

        try {
            expect(lifecycleEvents(socket)).toEqual(['session-end'])
        } finally {
            client.close()
        }
    })
})

describe('ApiSessionClient background task snapshot', () => {
    it('repeats the latest snapshot before the heartbeat when it reconnects', () => {
        socketHarness.sockets.length = 0
        const client = new ApiSessionClient('token', createSession())
        const socket = socketHarness.sockets[0]!
        client.keepAlive(false, 'remote')
        client.sendClaudeSessionMessage({
            type: 'system',
            subtype: 'background_tasks_changed',
            uuid: 'snapshot-1',
            tasks: [{ task_id: 'bg-1', task_type: 'shell', description: 'build' }]
        } as never)
        socket.connected = false
        socket.trigger('disconnect', 'transport close')
        socket.emitted.length = 0
        socket.triggerConnect()

        try {
            expect(socket.emitted.map((entry) => entry.event)
                .filter((event) => event === 'message' || event === 'session-alive')).toEqual(['message', 'session-alive'])
            expect(JSON.stringify(socket.emitted.find((entry) => entry.event === 'message'))).toContain('bg-1')
        } finally {
            client.close()
        }
    })
})

describe('ApiSessionClient peer reply waits', () => {
    it('counts overlapping waits, and one that fails', async () => {
        const client = new ApiSessionClient('token', createSession())
        const counts: Array<number | undefined> = []
        vi.spyOn(client, 'updateMetadata').mockImplementation((handler) => {
            counts.push(handler({ path: '/', host: 'h' } as never).peerReplyWaits)
        })
        try {
            let reply!: () => void
            const first = client.trackPeerReplyWait(new Promise<void>((resolve) => { reply = resolve }))
            await expect(client.trackPeerReplyWait(Promise.reject(new Error('gone')))).rejects.toThrow('gone')
            reply()
            await first
            expect(counts).toEqual([1, 2, 1, 0])
        } finally {
            client.close()
        }
    })
})
