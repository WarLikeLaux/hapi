import { expect, it } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SCHEMA_VERSION, Store } from './index'

it('upgrades a fork v55 database with blocker and delivery columns', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hapi-blocked-columns-v55-upgrade-'))
    try {
        const path = join(dir, 'hub.db')
        const seed = new Store(path)
        const existing = seed.sessions.getOrCreateSession('existing', { path: '/work' }, null, 'default')
        const activity = existing.createdAt + 5000
        seed.sessions.recordSessionUserActivity(existing.id, activity, 'default')
        const conversationId = 'telegram:user:1'
        seed.messengers.upsertConversation('default', {
            id: conversationId, provider: 'telegram', remoteId: 'user:1', title: 'Friend',
            kind: 'direct', selected: true, lastMessageAt: null, lastMessagePreview: null, unreadCount: 0
        })
        seed.messengers.upsertMessage('default', {
            id: 'telegram:user:1:1', conversationId, providerMessageId: '1',
            senderId: 'user:1', senderName: 'Friend', direction: 'incoming',
            text: 'Before upgrade', createdAt: activity, editedAt: null
        })
        seed.close()
        const legacy = new Database(path)
        legacy.exec(`
            ALTER TABLE sessions DROP COLUMN last_notify_status;
            ALTER TABLE sessions DROP COLUMN last_notify_at;
            ALTER TABLE sessions DROP COLUMN last_notify_note;
            ALTER TABLE sessions DROP COLUMN blocked_ack_at;
            ALTER TABLE sessions DROP COLUMN blocked_ack_reason;
            ALTER TABLE sessions DROP COLUMN last_notify_cleared_at;
            ALTER TABLE sessions DROP COLUMN last_notify_updated_at;
            ALTER TABLE sessions DROP COLUMN last_notify_received_at;
            ALTER TABLE sessions DROP COLUMN last_notify_cleared_author_at;
            ALTER TABLE sessions DROP COLUMN blocked_ack_key;
            ALTER TABLE messages DROP COLUMN swept_at;
            ALTER TABLE messages DROP COLUMN received_at;
            ALTER TABLE messages DROP COLUMN agent_delivered;
            PRAGMA user_version = 55;
        `)
        legacy.close()

        const migrated = new Store(path)
        try {
            expect(migrated.sessions.getSessionByNamespace(existing.id, 'default')?.lastUserMessageAt).toBe(activity)
            expect(migrated.messengers.listMessages('default', conversationId)[0]?.text).toBe('Before upgrade')
            expect(migrated.messengers.listMessages('other', conversationId)).toEqual([])
            const internalDb = (migrated as unknown as { db: Database }).db
            expect((internalDb.prepare('PRAGMA user_version').get() as { user_version: number }).user_version)
                .toBe(SCHEMA_VERSION)
            const messageColumns = internalDb.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>
            expect(messageColumns.map(row => row.name)).toEqual(expect.arrayContaining(['swept_at', 'received_at', 'agent_delivered']))
            const columns = new Set(
                (internalDb.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>)
                    .map((row) => row.name)
            )
            for (const column of [
                'last_notify_status', 'last_notify_at', 'last_notify_note',
                'blocked_ack_at', 'blocked_ack_reason',
                'last_notify_cleared_at', 'last_notify_updated_at',
                'last_notify_received_at', 'last_notify_cleared_author_at', 'blocked_ack_key'
            ]) {
                expect(columns.has(column), column).toBe(true)
            }

            // The actual regression: a footer write must not throw.
            const session = migrated.sessions.getOrCreateSession('upgraded', { path: '/tmp' }, null, 'default')
            expect(() => migrated.sessions.setSessionBlockedAck(
                session.id, { at: Date.now(), reason: 'handled', keys: [] }, 'default'
            )).not.toThrow()
        } finally {
            migrated.close()
        }
    } finally {
        Bun.gc(true)
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
})
