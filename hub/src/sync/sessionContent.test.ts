import { describe, expect, it } from 'bun:test'
import { toSessionSummary, type SyncEvent } from '@hapi/protocol'
import { SessionSchema } from '@hapi/protocol/schemas'
import { Store } from '../store'
import { RpcRegistry } from '../socket/rpcRegistry'
import { SyncEngine } from './syncEngine'

function createEngine(store: Store, events: SyncEvent[]) {
    const io = { of: () => ({ adapter: { rooms: new Map() }, to: () => ({ emit() {} }) }) }
    return new SyncEngine(store, io as never, new RpcRegistry(), {
        broadcast: (event: SyncEvent) => events.push(event)
    } as never)
}

describe('session conversation content', () => {
    it('clears the durable import label after admitting new input', async () => {
        const store = new Store(':memory:')
        const engine = createEngine(store, [])
        let reloaded: SyncEngine | undefined
        try {
            const session = engine.getOrCreateSession('imported', {
                path: '/work', host: 'test', flavor: 'codex', codexImportedAt: 123
            }, null, 'default')
            await engine.sendMessage(session.id, { text: 'Continue', localId: 'continue' })
            expect(engine.getSession(session.id)?.metadata?.codexImportedAt).toBeNull()
            reloaded = createEngine(store, [])
            expect(reloaded.getSession(session.id)?.metadata?.codexImportedAt).toBeNull()
        } finally {
            reloaded?.stop()
            engine.stop()
            store.close()
        }
    })

    it('derives content from stored transcripts on reload, independently of titles', () => {
        const store = new Store(':memory:')
        const empty = store.sessions.getOrCreateSession('empty', { path: '/work', host: 'test', name: 'Named stub' }, null, 'default')
        const nonempty = store.sessions.getOrCreateSession('nonempty', { path: '/work', host: 'test', lifecycleState: 'archived' }, null, 'default')
        const lifecycle = { role: 'agent', content: { type: 'event', data: { type: 'message', message: 'Session started' } } }
        store.messages.addMessage(empty.id, lifecycle)
        // Exceed the usual page size; don't mistake a page of lifecycle events for an empty transcript.
        for (let i = 0; i < 205; i += 1) store.messages.addMessage(nonempty.id, lifecycle)
        store.messages.addImportedMessage(nonempty.id, {
            role: 'agent', content: { type: 'codex', data: { type: 'message', message: 'Answer '.repeat(100) } }
        }, 'imported-answer', Date.now())
        const engine = createEngine(store, [])
        try {
            expect(engine.getSession(empty.id)?.hasConversationContent).toBe(false)
            const session = engine.getSession(nonempty.id)!
            expect(session.hasConversationContent).toBe(true)
            expect(session.lastMessageAt).toBeGreaterThan(0)
            expect(session.lastAgentMessageAt).toBe(session.lastMessageAt)
            expect(toSessionSummary(SessionSchema.parse(session)).hasConversationContent).toBe(true)
        } finally {
            engine.stop()
            store.close()
        }
    })

    it('uses the latest creation time when imported messages arrive out of order', () => {
        const store = new Store(':memory:')
        const session = store.sessions.getOrCreateSession('imports', { path: '/work', host: 'test' }, null, 'default')
        const imported = (id: string, createdAt: number, content: unknown) =>
            store.messages.addImportedMessage(session.id, content, id, createdAt)
        imported('agent-new', 700, { role: 'agent', content: { type: 'codex', data: { type: 'message', message: 'Answer' } } })
        imported('user-new', 800, { role: 'user', content: { type: 'text', text: 'Question' } })
        imported('agent-old', 300, { role: 'agent', content: { type: 'codex', data: { type: 'message', message: 'Earlier answer' } } })
        imported('status', 900, { role: 'agent', content: { type: 'event', data: { type: 'message', message: 'Session started' } } })
        const engine = createEngine(store, [])
        try {
            expect(engine.getSession(session.id)).toMatchObject({
                hasConversationContent: true,
                lastMessageAt: 800,
                lastAgentMessageAt: 700,
            })
        } finally {
            engine.stop()
            store.close()
        }
    })

    it('recomputes activity for both sessions when old history is moved', () => {
        const store = new Store(':memory:')
        try {
            const source = store.sessions.getOrCreateSession('source', { path: '/work', host: 'test' }, null, 'default')
            const target = store.sessions.getOrCreateSession('target', { path: '/work', host: 'test' }, null, 'default')
            store.messages.addImportedMessage(source.id, {
                role: 'agent', content: { type: 'codex', data: { type: 'message', message: 'Answer' } }
            }, 'answer', 700)
            expect(store.messages.getConversationActivity(source.id).lastAgentMessageAt).toBe(700)
            expect(store.messages.getConversationActivity(target.id).hasContent).toBe(false)

            store.messages.mergeSessionMessages(source.id, target.id)

            expect(store.messages.getConversationActivity(source.id).hasContent).toBe(false)
            expect(store.messages.getConversationActivity(target.id)).toMatchObject({
                hasContent: true,
                lastMessageAt: 700,
                lastAgentMessageAt: 700
            })
        } finally {
            store.close()
        }
    })

    it('publishes eligibility changes for first sends, cancellations and CLI messages', async () => {
        const store = new Store(':memory:')
        const events: SyncEvent[] = []
        const engine = createEngine(store, events)
        try {
            const session = engine.getOrCreateSession('live', { path: '/work', host: 'test' }, null, 'default')
            await engine.sendMessage(session.id, { text: 'Hello', localId: 'first' })
            expect(engine.getSession(session.id)?.hasConversationContent).toBe(true)
            expect(engine.getSession(session.id)?.lastMessageAt).toBeGreaterThan(0)
            expect(engine.getSession(session.id)?.lastAgentMessageAt).toBe(0)
            expect(events.some(event => event.type === 'session-updated'
                && event.data && 'id' in event.data && event.data.hasConversationContent === true)).toBe(true)

            const first = store.messages.getMessages(session.id)[0]
            await engine.cancelQueuedMessage(session.id, first.id)
            expect(engine.getSession(session.id)?.hasConversationContent).toBe(false)
            expect(events.some(event => event.type === 'session-updated'
                && event.data && 'id' in event.data && event.data.hasConversationContent === false)).toBe(true)

            const message = store.messages.addMessage(session.id, {
                role: 'user', content: { type: 'text', text: '', attachments: [{ id: 'image' }] }
            }, 'attachment')
            engine.handleRealtimeEvent({ type: 'message-received', sessionId: session.id, message })
            expect(engine.getSession(session.id)?.hasConversationContent).toBe(true)
            events.length = 0
            engine.handleRealtimeEvent({ type: 'message-received', sessionId: session.id, message })
            expect(events.filter(event => event.type === 'session-updated')).toHaveLength(0)

            store.messages.truncateMessagesFromLocalId(session.id, 'attachment', [])
            engine.handleRealtimeEvent({ type: 'messages-invalidated', sessionId: session.id, reason: 'rewind' })
            expect(engine.getSession(session.id)?.hasConversationContent).toBe(false)
        } finally {
            engine.stop()
            store.close()
        }
    })
})
