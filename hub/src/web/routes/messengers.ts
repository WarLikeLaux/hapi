import {
    ConfigureTelegramRequestSchema,
    ConfigureYandexRequestSchema,
    ConfigureMaxRequestSchema,
    isMessengerProviderEnabled,
    EditExternalMessageRequestSchema,
    PressExternalMessageButtonRequestSchema,
    SelectMessengerConversationsRequestSchema,
    SendExternalMessageRequestSchema,
    SendExternalStickerRequestSchema,
    SetExternalReactionsRequestSchema,
    SubmitMessengerAuthRequestSchema,
    UpdateExternalAliasRequestSchema
} from '@hapi/protocol'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { MessengerManager } from '../../messengers/manager'
import type { WebAppEnv } from '../middleware/auth'
import { getYandexStickerPack } from '../../messengers/yandex/stickers'

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Messenger operation failed'
}

const MAX_MESSENGER_MEDIA_BYTES = 50 * 1024 * 1024
const inlineAvatar = /^data:(image\/(?:png|jpeg|gif|webp|avif));base64,/i

function avatarVersion(dataUrl: string): string {
    return createHash('sha256').update(dataUrl).digest('hex').slice(0, 24)
}

function inlineContentDisposition(fileName: string): string {
    const sanitized = fileName.replace(/[\r\n\0"\\]/g, '_')
    const asciiFallback = sanitized.replace(/[^\x20-\x7E]/g, '_')
    const encoded = encodeURIComponent(sanitized).replace(/['()*]/g, (character) =>
        `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    )
    return `inline; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`
}

export function createMessengerRoutes(manager: MessengerManager): Hono<WebAppEnv> {
    const app = new Hono<WebAppEnv>()

    app.use('/messengers/:provider/*', async (c, next) => {
        if (!isMessengerProviderEnabled(c.req.param('provider') ?? '')) {
            return c.json({ error: 'Messenger provider is disabled' }, 404)
        }
        return next()
    })

    app.get('/messengers/yandex/stickers', async (c) => {
        try {
            return c.json({ pack: await getYandexStickerPack() })
        } catch (error) {
            return c.json({ error: errorMessage(error) }, 502)
        }
    })

    app.get('/messengers/connections', async (c) => {
        const connections = await manager.getConnections(c.get('namespace'))
        return c.json({ connections })
    })

    app.post('/messengers/telegram/configure', async (c) => {
        const parsed = ConfigureTelegramRequestSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid Telegram configuration' }, 400)
        try {
            const connection = await manager.configureTelegram(c.get('namespace'), parsed.data)
            return c.json({ connection })
        } catch (error) {
            return c.json({ error: errorMessage(error) }, 502)
        }
    })

    app.post('/messengers/yandex/configure', async (c) => {
        const parsed = ConfigureYandexRequestSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid Yandex configuration' }, 400)
        try {
            const connection = await manager.configureYandex(c.get('namespace'), parsed.data)
            return c.json({ connection })
        } catch (error) {
            return c.json({ error: errorMessage(error) }, 502)
        }
    })

    app.post('/messengers/:provider/auth', async (c) => {
        const parsed = SubmitMessengerAuthRequestSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid authentication response' }, 400)
        try {
            const connection = await manager.submitAuth(c.get('namespace'), c.req.param('provider'), parsed.data)
            return c.json({ connection })
        } catch (error) {
            return c.json({ error: errorMessage(error) }, 502)
        }
    })

    app.post('/messengers/max/configure', async (c) => {
        const parsed = ConfigureMaxRequestSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Enter a MAX token and a valid device ID' }, 400)
        try {
            const connection = await manager.configureMax(c.get('namespace'), parsed.data)
            return c.json({ connection })
        } catch (error) {
            return c.json({ error: errorMessage(error) }, 502)
        }
    })

    app.get('/messengers/:provider/candidates', async (c) => {
        try {
            const conversations = await manager.listCandidates(
                c.get('namespace'),
                c.req.param('provider'),
                c.req.query('refresh') === 'true'
            )
            return c.json({ conversations })
        } catch (error) {
            return c.json({ error: errorMessage(error) }, 502)
        }
    })

    app.put('/messengers/:provider/selection', async (c) => {
        const parsed = SelectMessengerConversationsRequestSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid conversation selection' }, 400)
        try {
            const conversations = await manager.selectConversations(
                c.get('namespace'),
                c.req.param('provider'),
                parsed.data.remoteIds
            )
            return c.json({ conversations })
        } catch (error) {
            return c.json({ error: errorMessage(error) }, 502)
        }
    })

    app.get('/conversations', async (c) => {
        const namespace = c.get('namespace')
        // This endpoint is also queried by the global Agents/Chats navigation.
        // Starting configured connectors here keeps incoming messages live even
        // when the user has not opened the Chats route since the hub restarted.
        void manager.getConnections(namespace).catch(error => {
            console.error('[Messengers] Failed to start connectors:', error)
        })
        const conversations = manager.listConversations(namespace)
        if (c.req.query('avatars') !== 'separate') return c.json({ conversations })
        return c.json({ conversations: conversations.map((conversation) => {
            const source = conversation.avatarDataUrl
            return source && inlineAvatar.test(source)
                ? { ...conversation, avatarDataUrl: null, avatarVersion: avatarVersion(source) }
                : conversation
        }) })
    })

    app.get('/conversations/:id/avatar', (c) => {
        const source = manager.getSelectedConversationAvatar(c.get('namespace'), c.req.param('id'))
        const match = source?.match(inlineAvatar)
        if (!source || !match || c.req.query('v') !== avatarVersion(source)) {
            return c.json({ error: 'Avatar not found' }, 404)
        }
        const bytes = Buffer.from(source.slice(match[0].length), 'base64')
        if (!bytes.length) return c.json({ error: 'Avatar not found' }, 404)
        return c.body(bytes, 200, {
            'Content-Type': match[1].toLowerCase(),
            'Cache-Control': 'private, max-age=86400',
            'Vary': 'Authorization',
            'X-Content-Type-Options': 'nosniff'
        })
    })

    app.get('/conversations/:id/messages', async (c) => {
        try {
            const namespace = c.get('namespace')
            const conversationId = c.req.param('id')
            const limit = Number(c.req.query('limit') ?? 10)
            const before = c.req.query('before')
            if (!Number.isInteger(limit) || limit < 1 || limit > 100 || before === '') {
                return c.json({ error: 'Invalid message page' }, 400)
            }
            const page = await manager.listMessages(namespace, conversationId, {
                limit: limit + 1,
                before,
                markRead: c.req.query('markRead') !== 'false',
                refresh: c.req.query('refresh') !== 'false'
            })
            const messages = page.slice(-limit)
            const senders = [...new Set(messages.flatMap(message => message.senderId ? [message.senderId] : []))]
            const participants = manager.listParticipants(namespace, conversationId, senders)
            return c.json({ messages, participants, hasOlder: page.length > limit })
        } catch (error) {
            const message = errorMessage(error)
            return c.json({ error: message }, message === 'Conversation not found' ? 404 : 502)
        }
    })

    app.post('/conversations/:id/messages/:messageId/voice-listened', async (c) => {
        try {
            await manager.markVoiceListened(c.get('namespace'), c.req.param('id'), c.req.param('messageId'))
            return c.json({ ok: true })
        } catch (error) {
            const message = errorMessage(error)
            const status = message === 'Conversation not found' || message === 'Message not found' ? 404
                : message === 'Message is not an incoming Telegram voice' ? 400 : 502
            return c.json({ error: message }, status)
        }
    })

    app.get('/conversations/:id/participants', (c) => {
        try {
            return c.json({ participants: manager.listParticipants(c.get('namespace'), c.req.param('id')) })
        } catch (error) {
            return c.json({ error: errorMessage(error) }, 502)
        }
    })

    app.post('/conversations/:id/active', async (c) => {
        // Tells the hub that the operator currently has this chat open in the
        // web UI. Drives real-time SeenMarker pushes on new incoming messages
        // and keeps the peer ✓✓ cursor fresh on every connector sync event.
        const parsed = z.object({ active: z.boolean() }).safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid active state' }, 400)
        try {
            await manager.setConversationOpen(
                c.get('namespace'),
                c.req.param('id'),
                parsed.data.active
            )
            return c.json({ ok: true })
        } catch (error) {
            return c.json({ error: errorMessage(error) }, 502)
        }
    })

    app.patch('/conversations/:id/alias', async (c) => {
        const parsed = UpdateExternalAliasRequestSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid conversation name' }, 400)
        try {
            const conversation = manager.setConversationAlias(
                c.get('namespace'),
                c.req.param('id'),
                parsed.data.name
            )
            return c.json({ conversation })
        } catch (error) {
            const message = errorMessage(error)
            return c.json({ error: message }, message === 'Conversation not found' ? 404 : 502)
        }
    })

    app.patch('/conversations/:id/participants/:participantId/alias', async (c) => {
        const parsed = UpdateExternalAliasRequestSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid participant name' }, 400)
        try {
            const participant = manager.setParticipantAlias(
                c.get('namespace'),
                c.req.param('id'),
                c.req.param('participantId'),
                parsed.data.name
            )
            return c.json({ participant })
        } catch (error) {
            const message = errorMessage(error)
            return c.json({ error: message }, message.includes('not found') ? 404 : 502)
        }
    })

    app.post('/conversations/:id/messages', async (c) => {
        const parsed = SendExternalMessageRequestSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid message' }, 400)
        try {
            await manager.sendText(
                c.get('namespace'),
                c.req.param('id'),
                parsed.data.text,
                parsed.data.clientId,
                parsed.data.replyToProviderMessageId
            )
            return c.json({ ok: true })
        } catch (error) {
            const message = errorMessage(error)
            return c.json({ error: message }, message === 'Conversation not found' ? 404 : 502)
        }
    })

    app.patch('/conversations/:id/messages/:messageId', async (c) => {
        const parsed = EditExternalMessageRequestSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid message' }, 400)
        try {
            await manager.editMessage(c.get('namespace'), c.req.param('id'), c.req.param('messageId'), parsed.data.text)
            return c.json({ ok: true })
        } catch (error) {
            const message = errorMessage(error)
            return c.json({ error: message }, message.includes('not found') ? 404
                : message === 'Only your own messages can be changed' ? 403 : 502)
        }
    })

    app.delete('/conversations/:id/messages/:messageId', async (c) => {
        try {
            await manager.deleteMessage(c.get('namespace'), c.req.param('id'), c.req.param('messageId'))
            return c.json({ ok: true })
        } catch (error) {
            const message = errorMessage(error)
            return c.json({ error: message }, message.includes('not found') ? 404
                : message === 'Only your own messages can be changed' ? 403 : 502)
        }
    })

    app.post('/conversations/:id/stickers', async (c) => {
        const parsed = SendExternalStickerRequestSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid sticker' }, 400)
        try {
            await manager.sendSticker(c.get('namespace'), c.req.param('id'), parsed.data)
            return c.json({ ok: true })
        } catch (error) {
            const message = errorMessage(error)
            return c.json({ error: message }, message === 'Conversation not found' ? 404 : 502)
        }
    })

    app.put('/conversations/:id/messages/:messageId/reactions', async (c) => {
        const parsed = SetExternalReactionsRequestSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid reactions' }, 400)
        try {
            await manager.setReactions(
                c.get('namespace'),
                c.req.param('id'),
                c.req.param('messageId'),
                parsed.data.reactions
            )
            return c.json({ ok: true })
        } catch (error) {
            const message = errorMessage(error)
            return c.json({ error: message }, message.includes('not found') ? 404 : 502)
        }
    })

    app.post('/conversations/:id/messages/:messageId/buttons', async (c) => {
        const parsed = PressExternalMessageButtonRequestSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid button press' }, 400)
        try {
            const result = await manager.pressMessageButton(
                c.get('namespace'),
                c.req.param('id'),
                c.req.param('messageId'),
                parsed.data.buttonId
            )
            return c.json(result)
        } catch (error) {
            const message = errorMessage(error)
            return c.json({ error: message }, message.includes('not found') ? 404 : 502)
        }
    })

    app.get('/conversations/:id/messages/:messageId/media/:mediaIndex', async (c) => {
        const mediaIndex = Number(c.req.param('mediaIndex'))
        if (!Number.isInteger(mediaIndex) || mediaIndex < 0) return c.json({ error: 'Invalid media index' }, 400)
        try {
            const media = await manager.downloadMedia(
                c.get('namespace'),
                c.req.param('id'),
                c.req.param('messageId'),
                mediaIndex
            )
            return new Response(Bun.file(media.path), {
                headers: {
                    'content-type': media.mimeType || 'application/octet-stream',
                    'content-length': String(media.size),
                    'content-disposition': inlineContentDisposition(media.fileName),
                    'cache-control': 'private, max-age=86400'
                }
            })
        } catch (error) {
            const message = errorMessage(error)
            return c.json({ error: message }, message.includes('not found') ? 404 : 502)
        }
    })

    app.get('/conversations/:id/custom-emoji/:documentId', async (c) => {
        const documentId = Number(c.req.param('documentId'))
        if (!Number.isInteger(documentId) || documentId <= 0) return c.json({ error: 'Invalid custom emoji id' }, 400)
        try {
            const media = await manager.downloadCustomEmoji(
                c.get('namespace'),
                c.req.param('id'),
                documentId
            )
            return new Response(Bun.file(media.path), {
                headers: {
                    'content-type': media.mimeType || 'image/jpeg',
                    'content-length': String(media.size),
                    'content-disposition': inlineContentDisposition(media.fileName),
                    'cache-control': 'private, max-age=86400'
                }
            })
        } catch (error) {
            const message = errorMessage(error)
            return c.json({ error: message }, message.includes('not found') || message.includes('not supported') ? 404 : 502)
        }
    })
    app.post('/conversations/:id/media', bodyLimit({
        maxSize: MAX_MESSENGER_MEDIA_BYTES + 1024 * 1024,
        onError: (c) => c.json({ error: 'Media file is too large' }, 413)
    }), async (c) => {
        const form = await c.req.formData().catch(() => null)
        const file = form?.get('file')
        const captionValue = form?.get('caption')
        const clientIdValue = form?.get('clientId')
        const replyToValue = form?.get('replyToProviderMessageId')
        if (!(file instanceof File) || file.size < 1 || file.size > MAX_MESSENGER_MEDIA_BYTES) {
            return c.json({ error: 'Media file must be between 1 byte and 50 MB' }, 400)
        }
        const caption = typeof captionValue === 'string' ? captionValue.trim() : ''
        if (caption.length > 4096) return c.json({ error: 'Caption is too long' }, 400)
        const clientId = typeof clientIdValue === 'string' && clientIdValue.length <= 128 ? clientIdValue : undefined
        const replyToProviderMessageId = typeof replyToValue === 'string' && replyToValue.length >= 1 && replyToValue.length <= 64
            ? replyToValue
            : undefined
        try {
            await manager.sendMedia(c.get('namespace'), c.req.param('id'), {
                bytes: new Uint8Array(await file.arrayBuffer()),
                fileName: file.name || 'attachment',
                mimeType: file.type || 'application/octet-stream',
                caption,
                clientId,
                replyToProviderMessageId
            })
            return c.json({ ok: true })
        } catch (error) {
            const message = errorMessage(error)
            return c.json({ error: message }, message === 'Conversation not found' ? 404 : 502)
        }
    })

    return app
}
