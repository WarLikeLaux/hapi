import { describe, expect, it } from 'bun:test'
import type { SyncEvent } from '@hapi/protocol'
import type { SSEManager } from '../sse/sseManager'
import { Store } from '../store'
import { EventPublisher } from './eventPublisher'
import { SessionCache } from './sessionCache'

describe('refreshSession session-removed namespace', () => {
    it('publishes removal in the namespace of the deleted session', () => {
        const store = new Store(':memory:')
        const emitted: SyncEvent[] = []
        const sse = { broadcast: (event: SyncEvent) => { emitted.push(event) } }
        const publisher = new EventPublisher(sse as SSEManager, () => undefined)
        const cache = new SessionCache(store, publisher)

        try {
            const namespace = 'team'
            const session = cache.getOrCreateSession('tag', null, null, namespace)
            expect(store.sessions.deleteSession(session.id, namespace)).toBe(true)
            expect(cache.refreshSession(session.id)).toBeNull()
            expect(emitted.filter(event => event.type === 'session-removed')).toEqual([
                { type: 'session-removed', sessionId: session.id, namespace }
            ])
        } finally {
            store.close()
        }
    })
})
