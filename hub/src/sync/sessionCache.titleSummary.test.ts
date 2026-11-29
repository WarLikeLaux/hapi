import { describe, expect, it } from 'bun:test'
import type { SyncEvent } from '@hapi/protocol/types'
import { Store } from '../store'
import type { EventPublisher } from './eventPublisher'
import { SessionCache } from './sessionCache'

function createPublisher(events: SyncEvent[]): EventPublisher {
    return {
        emit: (event: SyncEvent) => events.push(event)
    } as unknown as EventPublisher
}

describe('SessionCache.updateSessionSummary', () => {
    it('preserves metadata.name while stamping the generated summary timestamp', async () => {
        const store = new Store(':memory:')
        const cache = new SessionCache(store, createPublisher([]))
        const created = cache.getOrCreateSession(
            'summary-session',
            { path: '/tmp', host: 'localhost', name: 'Manual name' },
            null,
            'default'
        )

        await cache.updateSessionSummary(created.id, 'Generated title')

        const updated = cache.getSession(created.id)
        expect(updated?.metadata?.name).toBe('Manual name')
        expect(updated?.metadata?.summary?.text).toBe('Generated title')
        expect(updated?.metadata?.summary?.updatedAt).toBeGreaterThan(0)

        const stored = store.sessions.getSession(created.id)
        expect(stored?.metadata).toMatchObject({
            name: 'Manual name',
            summary: { text: 'Generated title' }
        })
    })
})

describe('protected titles across session continuation', () => {
    it('retains the original protected session if transferring its metadata fails', async () => {
        const store = new Store(':memory:')
        const cache = new SessionCache(store, createPublisher([]))
        const original = cache.getOrCreateSession('original', { path: '/tmp', host: 'localhost' }, null, 'default')
        await cache.renameSession(original.id, 'Координатор')
        const resumed = cache.getOrCreateSession('resumed', { path: '/tmp', host: 'localhost', name: 'Automatic' }, null, 'default')
        // The real store reports write failures instead of throwing (for example,
        // after a SQLite write error). The merge must not delete the only title copy.
        store.sessions.updateSessionMetadata = () => ({ result: 'error' })
        await expect(cache.mergeSessions(original.id, resumed.id, 'default')).rejects.toThrow()
        expect(store.sessions.getSession(original.id)?.metadata).toMatchObject({ name: 'Координатор', nameLock: 'user' })
        store.close()
    })

    for (const [oldLock, newLock, expectedName, expectedLock] of [
        ['user', undefined, 'Original', 'user'],
        ['agent', undefined, 'Original', 'agent'],
        ['user', 'agent', 'Original', 'user'],
        ['agent', 'user', 'Resumed', 'user'],
        ['user', 'user', 'Resumed', 'user'],
    ] as const) {
        it(`keeps title ownership when merging ${oldLock} into ${newLock ?? 'automatic'}`, async () => {
            const store = new Store(':memory:')
            const cache = new SessionCache(store, createPublisher([]))
            const oldSession = cache.getOrCreateSession('old', { path: '/tmp', host: 'localhost', name: 'Original' }, null, 'default')
            const resumed = cache.getOrCreateSession('resumed', { path: '/tmp', host: 'localhost', name: 'Resumed' }, null, 'default')
            for (const [session, name, lock] of [
                [oldSession, 'Original', oldLock], [resumed, 'Resumed', newLock]
            ] as const) {
                if (lock === 'user') {
                    await cache.renameSession(session.id, name)
                } else if (lock === 'agent') {
                    const current = store.sessions.getSession(session.id)!
                    const result = store.sessions.updateSessionMetadata(
                        session.id, { ...current.metadata!, name }, current.metadataVersion, 'default',
                        { titleOperation: 'pin' }
                    )
                    expect(result.result).toBe('success')
                    cache.refreshSession(session.id)
                }
            }
            await cache.mergeSessions(oldSession.id, resumed.id, 'default')
            const current = store.sessions.getSession(resumed.id)!
            expect(current.metadata).toMatchObject({ name: expectedName, nameLock: expectedLock })
            const update = store.sessions.updateSessionMetadata(resumed.id, { name: 'Later automatic title' }, current.metadataVersion, 'default')
            expect(update).toMatchObject({ result: 'success', value: { name: expectedName, nameLock: expectedLock } })
            store.close()
        })
    }
})

describe('unlocking a title', () => {
    it('requires the current name and owner, preserves the name, and permits later automatic updates', async () => {
        const store = new Store(':memory:')
        const cache = new SessionCache(store, createPublisher([]))
        const session = cache.getOrCreateSession('unlock', { path: '/tmp', host: 'localhost' }, null, 'default')
        await cache.renameSession(session.id, 'Protected')
        await expect(cache.unlockSessionTitle(session.id, 'Old', 'user')).rejects.toThrow('concurrently')
        await expect(cache.unlockSessionTitle(session.id, 'Protected', 'agent')).rejects.toThrow('concurrently')
        expect(store.sessions.getSession(session.id)?.metadata).toMatchObject({ name: 'Protected', nameLock: 'user' })
        await cache.unlockSessionTitle(session.id, 'Protected', 'user')
        const current = store.sessions.getSession(session.id)!
        expect(current.metadata).toMatchObject({ name: 'Protected' })
        expect((current.metadata as { nameLock?: string }).nameLock).toBeUndefined()
        const updated = store.sessions.updateSessionMetadata(session.id, { name: 'Automatic' }, current.metadataVersion, 'default')
        expect(updated).toMatchObject({ result: 'success', value: { name: 'Automatic' } })
        store.close()
    })
})

describe('session mute', () => {
    it('persists both states and publishes updates while preserving other metadata', async () => {
        const store = new Store(':memory:')
        const events: SyncEvent[] = []
        const cache = new SessionCache(store, createPublisher(events))
        const session = cache.getOrCreateSession('mute-session', { path: '/tmp', host: 'localhost', name: 'Chat' }, null, 'default')
        for (const muted of [true, false]) {
            await cache.setSessionMuted(session.id, muted)
            expect(store.sessions.getSession(session.id)?.metadata).toMatchObject({ name: 'Chat', muted })
            expect(cache.getSession(session.id)?.metadata?.muted).toBe(muted)
            expect(events.at(-1)).toMatchObject({ type: 'session-updated', sessionId: session.id, data: { metadata: { muted } } })
        }
        store.close()
    })
})

describe('SessionCache.setSessionTranslateInput', () => {
    it('turns the toggle on and off, keeping other metadata and publishing updates', async () => {
        const store = new Store(':memory:')
        const events: SyncEvent[] = []
        const cache = new SessionCache(store, createPublisher(events))
        const created = cache.getOrCreateSession(
            'translate-session',
            { path: '/tmp', host: 'localhost', name: 'Manual name' },
            null,
            'default'
        )

        await cache.setSessionTranslateInput(created.id, true)
        expect(cache.getSession(created.id)?.metadata).toMatchObject({ name: 'Manual name', translateInput: true })

        // `false` is stored explicitly so carry-forward cannot resurrect `true`.
        await cache.setSessionTranslateInput(created.id, false)
        expect(store.sessions.getSession(created.id)?.metadata).toMatchObject({ translateInput: false })
        expect(events.some((event) => event.type === 'session-updated')).toBe(true)
    })
})
