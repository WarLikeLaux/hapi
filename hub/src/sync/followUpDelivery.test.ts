import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../store'
import { RpcRegistry } from '../socket/rpcRegistry'
import { SyncEngine } from './syncEngine'
import { RpcGateway } from './rpcGateway'

const io = { of: () => ({ to: () => ({ emit: () => {} }) }) }
let engine: SyncEngine
let store: Store
let steer: ReturnType<typeof spyOn<RpcGateway, 'steerQueuedMessage'>>

type SessionOptions = {
    thinking?: boolean
    active?: boolean
    steeringActive?: boolean
    followUpDefault?: 'queue' | 'steer'
    flavor?: string
    agentProtocol?: { agyProtocol?: 'acp' | 'stream-json'; cursorSessionProtocol?: 'acp' | 'stream-json' }
    requests?: Record<string, unknown>
    automaticSteer?: boolean
}

async function createSession(options: SessionOptions = {}) {
    store = new Store(':memory:')
    engine = new SyncEngine(store, io as never, new RpcRegistry(), { broadcast() {} } as never)
    const dataDir = await mkdtemp(join(tmpdir(), 'hapi-follow-up-'))
    if (options.followUpDefault) {
        await writeFile(join(dataDir, 'settings.json'), JSON.stringify({ followUpDefault: options.followUpDefault }))
    }
    engine.setSettingsDataDirForTests(dataDir)
    steer = spyOn(RpcGateway.prototype, 'steerQueuedMessage').mockResolvedValue({ steered: true })
    const session = engine.getOrCreateSession(
        'follow-up',
        { path: '/tmp/project', host: 'localhost', flavor: options.flavor ?? 'claude',
            ...options.agentProtocol, capabilities: { automaticSteer: options.automaticSteer ?? true } },
        { requests: options.requests ?? {}, completedRequests: {}, steeringActive: options.steeringActive ?? true },
        'default'
    )
    engine.handleSessionAlive({ sid: session.id, time: Date.now(), thinking: options.thinking ?? true })
    if (options.active === false) engine.handleSessionEnd({ sid: session.id, time: Date.now() })
    return session.id
}

/** Lets the detached steer attempt settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

afterEach(() => {
    steer.mockRestore()
    engine.stop()
})

describe('follow-up delivery', () => {
    const image = { id: 'img', filename: 'clipboard.png', mimeType: 'image/png', size: 123, path: '/tmp/clipboard.png' }
    const file = { id: 'a', filename: 'a.txt', mimeType: 'text/plain', size: 1, path: '/tmp/a.txt' }

    const steerableSessions: Array<[string, SessionOptions]> = [
        ['Claude', { flavor: 'claude' }],
        ['Codex', { flavor: 'codex' }],
        ['Pi', { flavor: 'pi', steeringActive: false }],
        ['OpenCode', { flavor: 'opencode' }],
        ['MiniMax', { flavor: 'minimax' }],
        ['Antigravity ACP', { flavor: 'agy', agentProtocol: { agyProtocol: 'acp' } }],
        ['Cursor ACP', { flavor: 'cursor', agentProtocol: { cursorSessionProtocol: 'acp' } }],
    ]

    it.each(steerableSessions)('steers a default send into the running %s turn', async (_name, options) => {
        const sessionId = await createSession(options)
        await engine.sendMessage(sessionId, { text: 'also check the tests', localId: 'm1', deliveryMode: 'default' })
        await settle()

        expect(steer).toHaveBeenCalledWith(sessionId, 'm1', { automatic: true })
        expect(store.messages.getUninvokedLocalMessages(sessionId).map((m) => m.localId)).toEqual(['m1'])
    })

    it.each([
        { name: 'a screenshot without text', text: '', attachments: [image], deliveryMode: 'default' as const },
        { name: 'a file with text', text: 'review', attachments: [file], deliveryMode: 'default' as const },
        { name: 'mixed attachments over a Queue default', text: 'compare', attachments: [image, file], deliveryMode: 'steer' as const },
    ])('steers $name into the active Codex turn', async ({ text, attachments, deliveryMode }) => {
        const sessionId = await createSession({ flavor: 'codex', followUpDefault: deliveryMode === 'steer' ? 'queue' : undefined })
        await engine.sendMessage(sessionId, { text, attachments: [...attachments], deliveryMode, localId: 'm1' })
        await settle()

        expect(steer).toHaveBeenCalledWith(sessionId, 'm1', { automatic: true })
        expect(store.messages.getUninvokedLocalMessages(sessionId)).toMatchObject([
            { localId: 'm1', content: { content: { text, attachments } } }
        ])
    })

    it('leaves the message queued when the steer is refused', async () => {
        const sessionId = await createSession()
        steer.mockResolvedValue({ steered: false, error: 'No active turn' })
        await engine.sendMessage(sessionId, { text: 'later', localId: 'm1', deliveryMode: 'default' })
        await settle()

        expect(store.messages.lookupQueuedMessage(sessionId, 'm1').status).toBe('queued')
    })

    it('tries once more when the runner had not admitted the message yet', async () => {
        const sessionId = await createSession()
        steer.mockResolvedValueOnce({ steered: false, error: 'Message not queued' })
        await engine.sendMessage(sessionId, { text: 'hi', localId: 'm1', deliveryMode: 'default' })
        await new Promise((resolve) => setTimeout(resolve, 1_100))

        // An earlier test's retry can land here too; count only this session.
        expect(steer.mock.calls.filter(([id]) => id === sessionId)).toHaveLength(2)
    })

    it.each([
        ['the hub default is Queue', { followUpDefault: 'queue' as const }, { text: 'hi', deliveryMode: 'default' as const }],
        ['the send asks for Queue', {}, { text: 'hi', deliveryMode: 'queue' as const }],
        ['the mode is omitted (older clients, peers)', {}, { text: 'hi' }],
        ['no turn is running', { thinking: false }, { text: 'hi', deliveryMode: 'default' as const }],
        ['the session is inactive', { active: false }, { text: 'hi', deliveryMode: 'default' as const }],
        ['MiniMax is still preparing its turn', { flavor: 'minimax', steeringActive: false }, { text: 'hi', deliveryMode: 'default' as const }],
        ['the agent cannot steer', { flavor: 'gemini' }, { text: 'hi', deliveryMode: 'default' as const }],
        ['Antigravity uses the legacy transport', { flavor: 'agy', agentProtocol: { agyProtocol: 'stream-json' as const } }, { text: 'hi', deliveryMode: 'default' as const }],
        ['Cursor uses the legacy transport', { flavor: 'cursor', agentProtocol: { cursorSessionProtocol: 'stream-json' as const } }, { text: 'hi', deliveryMode: 'default' as const }],
        ['the Claude runner predates the automatic-steer guard', { automaticSteer: false }, { text: 'hi', deliveryMode: 'default' as const }],
        ['an approval or question is waiting', { requests: { r1: { tool: 'Bash', arguments: {}, createdAt: 1 } } }, { text: 'hi', deliveryMode: 'default' as const }],
        ['the text is a slash command', {}, { text: '/compact', deliveryMode: 'default' as const }],
        ['Claude has an attachment', {}, { text: 'hi', deliveryMode: 'default' as const, attachments: [file] }],
        ['OpenCode has an image', { flavor: 'opencode' }, { text: 'hi', deliveryMode: 'default' as const, attachments: [image] }],
        ['Codex explicitly queues an image', { flavor: 'codex' }, { text: '', deliveryMode: 'queue' as const, attachments: [image] }],
        ['Codex follows Queue for a file', { flavor: 'codex', followUpDefault: 'queue' as const }, { text: 'hi', deliveryMode: 'default' as const, attachments: [file] }],
    ])('only queues when %s', async (_name, sessionOptions, payload) => {
        const sessionId = await createSession(sessionOptions)
        await engine.sendMessage(sessionId, { localId: 'm1', ...payload })
        await settle()

        expect(steer).not.toHaveBeenCalled()
        expect(store.messages.lookupQueuedMessage(sessionId, 'm1').status).toBe('queued')
    })

    it('steers an explicit Steer even when the hub default is Queue', async () => {
        const sessionId = await createSession({ followUpDefault: 'queue' })
        await engine.sendMessage(sessionId, { text: 'now', localId: 'm1', deliveryMode: 'steer' })
        await settle()

        expect(steer).toHaveBeenCalledWith(sessionId, 'm1', { automatic: true })
    })

    it('does not steer again when a lost-response send is replayed', async () => {
        const sessionId = await createSession()
        steer.mockImplementation(async (id, localId) => {
            // The runner dispatched the row but its acknowledgement was lost.
            store.messages.setMessagesDeliveryState(id, [localId], 'indeterminate')
            return { steered: false, error: 'Steer state is indeterminate' }
        })
        await engine.sendMessage(sessionId, { text: 'once', localId: 'm1', deliveryMode: 'default' })
        await settle()
        steer.mockClear()

        await engine.sendMessage(sessionId, { text: 'once', localId: 'm1', deliveryMode: 'default' })
        // The replay queues behind the first send's one-second retry.
        await new Promise((resolve) => setTimeout(resolve, 1_100))

        expect(steer.mock.calls.filter(([id]) => id === sessionId)).toHaveLength(0)
    })

    it('is not held back by an unacknowledged OpenCode event row', async () => {
        const sessionId = await createSession({ flavor: 'opencode' })
        store.messages.addMessage(sessionId,
            { role: 'agent', content: { id: 'e1', type: 'event', data: { type: 'message', message: 'Compaction started' } } },
            'opencode:ses_x:compaction:msg_1:started')
        await engine.sendMessage(sessionId, { text: 'next', localId: 'm1', deliveryMode: 'default' })
        await settle()

        expect(steer).toHaveBeenCalledWith(sessionId, 'm1', { automatic: true })
    })

    it('keeps a later message behind one that is still queued', async () => {
        const sessionId = await createSession()
        await engine.sendMessage(sessionId, { text: 'first', localId: 'm1', deliveryMode: 'queue' })
        await engine.sendMessage(sessionId, { text: 'second', localId: 'm2', deliveryMode: 'default' })
        await settle()

        expect(steer).not.toHaveBeenCalled()
    })

    it('admits a default send before a concurrent explicit Queue send', async () => {
        const sessionId = await createSession({ followUpDefault: 'queue' })
        await Promise.all([
            engine.sendMessage(sessionId, { text: 'first', localId: 'm1', deliveryMode: 'default' }),
            engine.sendMessage(sessionId, { text: 'second', localId: 'm2', deliveryMode: 'queue' }),
        ])

        expect(store.messages.getUninvokedLocalMessages(sessionId).map((message) => message.localId)).toEqual(['m1', 'm2'])
    })
})
