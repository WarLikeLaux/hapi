import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessengerManager } from '../../messengers/manager'
import { Store } from '../../store'
import type { SSEManager } from '../../sse/sseManager'
import type { ExternalConversation, ExternalMessage, ExternalMessagesResponse, ExternalConversationsResponse } from '@hapi/protocol'
import type { WebAppEnv } from '../middleware/auth'
import { createMessengerRoutes } from './messengers'
import type { MessengerConnectorFactory } from '../../messengers/types'

describe('messenger routes', () => {
    it('returns a versioned avatar reference and serves bytes only for the selected chat in the namespace', async () => {
        const store = new Store(':memory:')
        const dataDir = await mkdtemp(join(tmpdir(), 'hapi-preview-avatar-'))
        const manager = new MessengerManager({ dataDir, store, sseManager: { broadcast() {} } as unknown as SSEManager })
        const avatar = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aM6YAAAAASUVORK5CYII='
        const conversation: ExternalConversation = {
            id: 'telegram:avatar-test', provider: 'telegram', remoteId: 'avatar-test', title: 'Chat', kind: 'direct',
            selected: true, lastMessageAt: 1, lastMessagePreview: null, unreadCount: 0,
            avatarDataUrl: 'data:image/png;base64,' + avatar,
        }
        store.messengers.upsertConversation('owner', conversation)
        store.messengers.upsertConversation('elsewhere', { ...conversation, selected: false })
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => { c.set('namespace', c.req.header('x-test-namespace') ?? 'owner'); await next() })
        app.route('/', createMessengerRoutes(manager))
        try {
            const list = await (await app.request('/conversations?avatars=separate')).json() as { conversations: ExternalConversation[] }
            expect(list.conversations[0]?.avatarDataUrl).toBeNull()
            expect(list.conversations[0]?.avatarVersion).toBeTruthy()
            const url = `/conversations/${encodeURIComponent(conversation.id)}/avatar?v=${list.conversations[0]?.avatarVersion}`
            expect((await app.request(url, { headers: { 'x-test-namespace': 'elsewhere' } })).status).toBe(404)
            expect((await app.request(url, { headers: { 'x-test-namespace': 'missing' } })).status).toBe(404)
            const asset = await app.request(url)
            expect(asset.status).toBe(200)
            expect(asset.headers.get('cache-control')).toContain('private')
            expect(asset.headers.get('content-type')).toBe('image/png')
            expect(Buffer.from(await asset.arrayBuffer()).toString('base64')).toBe(avatar)
            store.messengers.upsertConversation('owner', { ...conversation, avatarDataUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' })
            expect((await app.request(url)).status).toBe(404)
        } finally {
            await manager.stop()
            store.close()
            await rm(dataDir, { recursive: true, force: true })
        }
    })

    it('addresses voice receipts only to a selected incoming Telegram voice in the authenticated account', async () => {
        const store = new Store(':memory:')
        const dataDir = await mkdtemp(join(tmpdir(), 'hapi-voice-receipts-'))
        const conversation: ExternalConversation = {
            id: 'telegram:user:42', provider: 'telegram', remoteId: 'user:42', title: 'Chat', kind: 'direct',
            selected: true, lastMessageAt: 1, lastMessagePreview: 'Voice', unreadCount: 0
        }
        const voice: ExternalMessage = {
            id: 'voice', conversationId: conversation.id, providerMessageId: '5', senderId: 'peer',
            senderName: 'Peer', direction: 'incoming', text: '', createdAt: 1, editedAt: null,
            media: [{ kind: 'voice', mimeType: 'audio/ogg', fileName: null, size: null, thumbnailDataUrl: null }]
        }
        const calls: unknown[][] = []
        const manager = new MessengerManager({ dataDir, store,
            sseManager: { broadcast: () => {} } as unknown as SSEManager })
        const factories = (manager as unknown as { factories: Map<string, MessengerConnectorFactory> }).factories
        factories.set('telegram', ({ namespace }) => ({
            provider: 'telegram', getConnection: () => ({ provider: 'telegram', state: 'ready', accountLabel: namespace, detail: null }),
            configure: async () => {}, submitAuth: async () => {}, listConversations: async () => [],
            loadMessages: async () => [], sendText: async () => {}, setReactions: async () => {},
            sendMedia: async () => {}, stop: async () => {}, downloadMedia: async () => { throw new Error('No media') },
            markRead: async () => { throw new Error('History receipts must not be used') },
            markVoiceListened: async (...args) => { calls.push([namespace, ...args]) }
        }))
        for (const namespace of ['owner', 'other-owner']) {
            store.messengers.upsertConversation(namespace, conversation)
            store.messengers.upsertMessage(namespace, voice)
        }
        store.messengers.upsertMessage('owner', { ...voice, id: 'outgoing', providerMessageId: '6', direction: 'outgoing' })
        store.messengers.upsertMessage('owner', { ...voice, id: 'music', providerMessageId: '7', media: [{ kind: 'audio', mimeType: 'audio/ogg', fileName: null, size: null, thumbnailDataUrl: null }] })
        store.messengers.upsertConversation('other-owner', { ...conversation, id: 'foreign', remoteId: 'user:43' })
        store.messengers.upsertMessage('other-owner', { ...voice, id: 'foreign', conversationId: 'foreign' })
        store.messengers.upsertConversation('owner', { ...conversation, id: 'hidden', remoteId: 'user:44', selected: false })
        store.messengers.upsertMessage('owner', { ...voice, id: 'hidden', conversationId: 'hidden' })
        store.messengers.upsertConversation('owner', { ...conversation, id: 'yandex', provider: 'yandex' })
        store.messengers.upsertMessage('owner', { ...voice, id: 'yandex', conversationId: 'yandex' })
        const appFor = (namespace: string) => {
            const app = new Hono<WebAppEnv>()
            app.use('*', async (c, next) => { c.set('namespace', namespace); await next() })
            app.route('/', createMessengerRoutes(manager))
            return app
        }
        const app = appFor('owner')
        const path = (chat: string, id = '5') => `/conversations/${encodeURIComponent(chat)}/messages/${id}/voice-listened`
        try {
            for (const [chat, id, status] of [
                [conversation.id, '6', 400], [conversation.id, '7', 400], [conversation.id, '99', 404],
                ['foreign', '5', 404], ['hidden', '5', 404], ['missing', '5', 404], ['yandex', '5', 400]
            ] as const) {
                expect((await app.request(path(chat, id), { method: 'POST' })).status).toBe(status)
            }
            expect(calls).toEqual([])
            expect((await app.request(path(conversation.id), { method: 'POST' })).status).toBe(200)
            expect(calls).toEqual([['owner', 'user:42', '5']])
            expect((await appFor('other-owner').request(path(conversation.id), { method: 'POST' })).status).toBe(200)
            expect(calls).toEqual([['owner', 'user:42', '5'], ['other-owner', 'user:42', '5']])
        } finally {
            await manager.stop()
            store.close()
            await rm(dataDir, { recursive: true, force: true })
        }
    })

    it('returns 404 for disabled MAX entry points before reading request bodies', async () => {
        const store = new Store(':memory:')
        const dataDir = await mkdtemp(join(tmpdir(), 'hapi-disabled-messenger-routes-'))
        const manager = new MessengerManager({ dataDir, store,
            sseManager: { broadcast: () => {} } as unknown as SSEManager })
        const app = createMessengerRoutes(manager)
        try {
            for (const [method, path] of [
                ['POST', '/messengers/max/configure'],
                ['POST', '/messengers/max/auth'],
                ['GET', '/messengers/max/candidates?refresh=1'],
                ['PUT', '/messengers/max/selection']
            ]) {
                const response = await app.request(path, { method })
                expect(response.status).toBe(404)
                expect(await response.json()).toEqual({ error: 'Messenger provider is disabled' })
            }
        } finally {
            await manager.stop()
            store.close()
            await rm(dataDir, { recursive: true, force: true })
        }
    })

    it('restricts changes to own messages in the authenticated namespace and publishes refreshed history', async () => {
        const store = new Store(':memory:')
        const dataDir = await mkdtemp(join(tmpdir(), 'hapi-own-message-'))
        const conversation: ExternalConversation = {
            id: 'chat', provider: 'test', remoteId: 'remote', title: 'Chat', kind: 'direct',
            selected: true, lastMessageAt: 1, lastMessagePreview: 'Original', unreadCount: 0
        }
        const own: ExternalMessage = {
            id: 'own', conversationId: 'chat', providerMessageId: '42', senderId: 'me',
            senderName: 'Me', direction: 'outgoing', text: 'Original', createdAt: 1, editedAt: null
        }
        const incoming = { ...own, id: 'incoming', providerMessageId: '43', direction: 'incoming' as const }
        let history = [own, incoming]
        const calls: unknown[][] = []
        const broadcasts: unknown[] = []
        const manager = new MessengerManager({ dataDir, store,
            sseManager: { broadcast: (event: unknown) => broadcasts.push(event) } as unknown as SSEManager })
        manager.registerConnectorFactory('test', () => ({
            provider: 'test', getConnection: () => ({ provider: 'test', state: 'ready', accountLabel: null, detail: null }),
            configure: async () => {}, submitAuth: async () => {}, listConversations: async () => [conversation],
            loadMessages: async () => history, sendText: async () => {}, setReactions: async () => {},
            sendMedia: async () => {}, stop: async () => {}, downloadMedia: async () => { throw new Error('No media') },
            editMessage: async (...args) => {
                calls.push(['edit', ...args])
                history = history.map(message => message.providerMessageId === args[1]
                    ? { ...message, text: args[2], editedAt: 2 } : message)
            },
            deleteMessage: async (...args) => {
                calls.push(['delete', ...args])
                history = history.filter(message => message.providerMessageId !== args[1])
            }
        }))
        store.messengers.upsertConversation('owner', conversation)
        for (const message of history) store.messengers.upsertMessage('owner', message)
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => { c.set('namespace', 'owner'); await next() })
        app.route('/', createMessengerRoutes(manager))
        const request = (path: string, method: string, text = 'Changed') => app.request(path, {
            method, headers: { 'content-type': 'application/json' }, body: method === 'PATCH' ? JSON.stringify({ text }) : undefined
        })
        try {
            for (const method of ['PATCH', 'DELETE']) {
                expect((await request('/conversations/chat/messages/43', method)).status).toBe(403)
                expect((await request('/conversations/chat/messages/missing', method)).status).toBe(404)
                expect((await request('/conversations/other/messages/42', method)).status).toBe(404)
            }
            store.messengers.upsertConversation('other-owner', { ...conversation, id: 'foreign' })
            store.messengers.upsertMessage('other-owner', { ...own, id: 'foreign-own', conversationId: 'foreign' })
            expect((await request('/conversations/foreign/messages/42', 'PATCH')).status).toBe(404)
            expect((await request('/conversations/foreign/messages/42', 'DELETE')).status).toBe(404)
            for (const text of ['', '   ', 'a'.repeat(4097)]) {
                expect((await request('/conversations/chat/messages/42', 'PATCH', text)).status).toBe(400)
            }
            expect(calls).toEqual([])
            expect((await request('/conversations/chat/messages/42', 'PATCH', ' Corrected ')).status).toBe(200)
            expect(store.messengers.listMessages('owner', 'chat').find(m => m.providerMessageId === '42'))
                .toMatchObject({ text: 'Corrected', editedAt: 2 })
            expect((await request('/conversations/chat/messages/42', 'DELETE')).status).toBe(200)
            expect(store.messengers.listMessages('owner', 'chat').map(m => m.providerMessageId)).toEqual(['43'])
            expect(calls).toEqual([['edit', 'remote', '42', 'Corrected'], ['delete', 'remote', '42']])
            expect(broadcasts).toContainEqual({ type: 'external-message-received', namespace: 'owner', conversationId: 'chat' })
        } finally {
            await manager.stop()
            store.close()
            await rm(dataDir, { recursive: true, force: true })
        }
    })

    it('only accepts stickers from the chosen pack and passes the namespace and retry id to the sender', async () => {
        const calls: unknown[][] = []
        const manager = {
            sendSticker: async (...args: unknown[]) => { calls.push(args) }
        } as unknown as MessengerManager
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'owner')
            await next()
        })
        app.route('/', createMessengerRoutes(manager))
        const payload = {
            stickerId: 'stickers/images/5047/50503.png', setId: '5047',
            clientId: 'retry-id', replyToProviderMessageId: '1750000000000000'
        }
        for (const invalid of [
            { ...payload, setId: '532' },
            { ...payload, stickerId: 'stickers/images/532/9610.png' },
            { ...payload, stickerId: 'stickers/images/5047/../50503.png' }
        ]) {
            const response = await app.request('/conversations/chat/stickers', {
                method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(invalid)
            })
            expect(response.status).toBe(400)
        }
        expect(calls).toHaveLength(0)
        const response = await app.request('/conversations/chat/stickers', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload)
        })
        expect(response.status).toBe(200)
        expect(calls).toEqual([['owner', 'chat', payload]])
    })

    it('sets the complete chosen reaction list for a message', async () => {
        const calls: unknown[][] = []
        const manager = {
            setReactions: async (...args: unknown[]) => { calls.push(args) }
        } as unknown as MessengerManager
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/', createMessengerRoutes(manager))

        const response = await app.request('/conversations/chat/messages/42/reactions', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ reactions: ['emoji:👍', 'custom:7'] })
        })

        expect(response.status).toBe(200)
        expect(calls).toEqual([['default', 'chat', '42', ['emoji:👍', 'custom:7']]])
    })

    it('serves premium custom-emoji previews by document id', async () => {
        const calls: unknown[][] = []
        const dataDir = await mkdtemp(join(tmpdir(), 'hapi-custom-emoji-'))
        const previewPath = join(dataDir, 'preview.jpg')
        await Bun.write(previewPath, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))
        const manager = {
            downloadCustomEmoji: async (...args: unknown[]) => {
                calls.push(args)
                return { path: previewPath, mimeType: 'image/jpeg', fileName: 'custom-emoji-7.jpg', size: 4 }
            }
        } as unknown as MessengerManager
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/', createMessengerRoutes(manager))
        try {
            expect((await app.request('/conversations/chat/custom-emoji/0')).status).toBe(400)
            expect((await app.request('/conversations/chat/custom-emoji/nope')).status).toBe(400)
            const response = await app.request('/conversations/chat/custom-emoji/7')
            expect(response.status).toBe(200)
            expect(response.headers.get('content-type')).toBe('image/jpeg')
            expect(await response.arrayBuffer().then((buffer) => buffer.byteLength)).toBe(4)
            expect(calls).toEqual([['default', 'chat', 7]])
        } finally {
            await rm(dataDir, { recursive: true, force: true })
        }
    })

    it('supports cached and forced candidate refreshes', async () => {
        const calls: unknown[][] = []
        const manager = {
            listCandidates: async (...args: unknown[]) => {
                calls.push(args)
                return []
            }
        } as unknown as MessengerManager
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/', createMessengerRoutes(manager))

        expect((await app.request('/messengers/telegram/candidates')).status).toBe(200)
        expect((await app.request('/messengers/telegram/candidates?refresh=true')).status).toBe(200)
        expect(calls).toEqual([
            ['default', 'telegram', false],
            ['default', 'telegram', true]
        ])
    })

    it('updates local aliases for chats and participants', async () => {
        const calls: unknown[][] = []
        const manager = {
            setConversationAlias: (...args: unknown[]) => {
                calls.push(args)
                return { id: 'chat', title: 'Family' }
            },
            setParticipantAlias: (...args: unknown[]) => {
                calls.push(args)
                return { id: 'user:1', name: 'Sis' }
            }
        } as unknown as MessengerManager
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/', createMessengerRoutes(manager))

        const chat = await app.request('/conversations/chat/alias', {
            method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Family' })
        })
        const person = await app.request('/conversations/chat/participants/user%3A1/alias', {
            method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Sis' })
        })

        expect(chat.status).toBe(200)
        expect(person.status).toBe(200)
        expect(calls).toEqual([
            ['default', 'chat', 'Family'],
            ['default', 'chat', 'user:1', 'Sis']
        ])
    })

    it('starts configured connectors when the global conversation list is requested', async () => {
        const calls: string[] = []
        const manager = {
            getConnections: async (namespace: string) => {
                calls.push(`connect:${namespace}`)
                return []
            },
            listConversations: (namespace: string) => {
                calls.push(`list:${namespace}`)
                return []
            },
        } as unknown as MessengerManager
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/', createMessengerRoutes(manager))

        const response = await app.request('/conversations')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ conversations: [] })
        expect(calls).toEqual(['connect:default', 'list:default'])
    })

    it.each(['telegram', 'yandex'])('serves light %s candidates and pages tied timestamps without read side effects', async provider => {
        const store = new Store(':memory:')
        const manager = new MessengerManager({ store, dataDir: tmpdir(), sseManager: { broadcast() {} } as unknown as SSEManager })
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => { c.set('namespace', 'owner'); await next() })
        app.route('/', createMessengerRoutes(manager))
        try {
            const chat = {
                id: 'chat', provider, remoteId: 'peer', title: 'Alice', username: 'alice42', kind: 'direct' as const,
                selected: true, lastMessageAt: 1, lastMessagePreview: 'hello', unreadCount: 3, avatarDataUrl: 'data:image/jpeg;base64,abc'
            }
            store.messengers.upsertConversation('owner', chat)
            store.messengers.upsertConversation('owner', { ...chat, id: 'other', remoteId: 'other', selected: false })
            store.messengers.upsertConversation('other', chat)
            for (let n = 1; n <= 14; n++) {
                store.messengers.upsertMessage('owner', {
                    id: String(n), conversationId: 'chat', providerMessageId: String(n), senderId: n < 5 ? 'first' : 'last',
                    senderName: 'Author', direction: 'incoming', text: String(n), createdAt: 1, editedAt: null, media: []
                })
            }
            const candidates = await (await app.request(`/messengers/${provider}/candidates`)).json() as ExternalConversationsResponse
            expect(candidates.conversations).toHaveLength(2)
            expect(candidates.conversations[0]).toMatchObject({ title: 'Alice', username: 'alice42', avatarDataUrl: null, lastMessagePreview: null })
            const path = '/conversations/chat/messages'
            const latest = await (await app.request(path + '?refresh=false&markRead=false')).json() as ExternalMessagesResponse
            expect(latest.messages.map(item => item.text)).toEqual(['5', '6', '7', '8', '9', '10', '11', '12', '13', '14'])
            expect(latest.hasOlder).toBe(true)
            expect(latest.participants.map(p => p.id)).toEqual(['last'])
            const older = await (await app.request(path + '?before=5&limit=30')).json() as ExternalMessagesResponse
            expect(older.messages.map(item => item.text)).toEqual(['1', '2', '3', '4'])
            expect(older.hasOlder).toBe(false)
            expect(store.messengers.getConversation('owner', 'chat')?.unreadCount).toBe(3)
            expect((await app.request(path + '?limit=101')).status).toBe(400)
            expect((await app.request('/conversations/other/messages?before=5')).status).toBe(404)
        } finally {
            await manager.stop()
            store.close()
        }
    })

    it('returns participant avatars separately from messages', async () => {
        const calls: unknown[][] = []
        const manager = {
            listMessages: async (...args: unknown[]) => {
                calls.push(args)
                return [{
                    id: 'message-1',
                    conversationId: 'telegram:group:1',
                    providerMessageId: '1',
                    senderId: 'user-1',
                    senderName: 'Alice',
                    direction: 'incoming',
                    text: 'Hello',
                    createdAt: 1,
                    editedAt: null,
                }]
            },
            listParticipants: () => [{
                id: 'user-1',
                name: 'Alice',
                avatarDataUrl: 'data:image/jpeg;base64,dGVzdA==',
            }],
        } as unknown as MessengerManager
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/', createMessengerRoutes(manager))

        const response = await app.request('/conversations/telegram%3Agroup%3A1/messages')

        expect(response.status).toBe(200)
        expect(calls).toEqual([[
            'default',
            'telegram:group:1',
            { markRead: true, refresh: true, limit: 11 }
        ]])
        expect(await response.json()).toEqual({
            hasOlder: false,
            messages: [{
                id: 'message-1',
                conversationId: 'telegram:group:1',
                providerMessageId: '1',
                senderId: 'user-1',
                senderName: 'Alice',
                direction: 'incoming',
                text: 'Hello',
                createdAt: 1,
                editedAt: null,
            }],
            participants: [{
                id: 'user-1',
                name: 'Alice',
                avatarDataUrl: 'data:image/jpeg;base64,dGVzdA==',
            }],
        })
    })

    it('can read only the local message snapshot without marking a chat as read', async () => {
        const calls: unknown[][] = []
        const manager = {
            listMessages: async (...args: unknown[]) => {
                calls.push(args)
                return []
            },
            listParticipants: () => [],
        } as unknown as MessengerManager
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/', createMessengerRoutes(manager))

        const response = await app.request('/conversations/chat/messages?markRead=false&refresh=false')

        expect(response.status).toBe(200)
        expect(calls).toEqual([['default', 'chat', { markRead: false, refresh: false, limit: 11 }]])
    })

    it('serves media whose Telegram filename contains non-ASCII characters', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'hapi-messenger-route-'))
        const path = join(directory, 'animation.mp4')
        await Bun.write(path, 'video-bytes')
        const manager = {
            downloadMedia: async () => ({
                path,
                mimeType: 'video/mp4',
                fileName: 'pig-свинья.mp4',
                size: 11,
            }),
        } as unknown as MessengerManager
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/', createMessengerRoutes(manager))

        try {
            const response = await app.request('/conversations/telegram%3Auser%3A1/messages/2/media/0')

            expect(response.status).toBe(200)
            expect(response.headers.get('content-type')).toBe('video/mp4')
            expect(response.headers.get('content-disposition')).toBe(
                'inline; filename="pig-______.mp4"; filename*=UTF-8\'\'pig-%D1%81%D0%B2%D0%B8%D0%BD%D1%8C%D1%8F.mp4'
            )
            expect(await response.text()).toBe('video-bytes')
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })
})
