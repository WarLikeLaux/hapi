import { Hono } from 'hono'
import { MessageSearchQuerySchema, MessagesQuerySchema, readMessageCommand, referenceMessageCommand, QueuedStateRequestSchema, SendMessageRequestSchema } from '@hapi/protocol'
import { MessageSearchUnavailable } from '../../store/messageSearchQueue'
import type { SyncEngine } from '../../sync/syncEngine'
import type { WebAppEnv } from '../middleware/auth'
import { requireSessionFromParam, requireSyncEngine } from './guards'
import { readMessageImage, referenceMessageImages } from './messageImages'

export function createMessagesRoutes(getSyncEngine: () => SyncEngine | null): Hono<WebAppEnv> {
    const app = new Hono<WebAppEnv>()

    app.get('/messages/search', async (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) {
            return engine
        }

        const parsed = MessageSearchQuerySchema.safeParse(c.req.query())
        if (!parsed.success) {
            return c.json({ error: 'Invalid query', issues: parsed.error.flatten() }, 400)
        }

        try {
            const response = await engine.searchMessages(parsed.data.q, {
                hitLimit: parsed.data.limit,
                sessionId: parsed.data.sessionId,
                beforeCreatedAt: parsed.data.beforeCreatedAt,
                beforeSeq: parsed.data.beforeSeq
            }, c.req.raw.signal)
            return c.json(response)
        } catch (error) {
            if (error instanceof MessageSearchUnavailable) {
                return c.json({ error: error.message }, 503)
            }
            throw error
        }
    })

    app.get('/sessions/:id/messages', async (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) {
            return engine
        }

        const sessionResult = requireSessionFromParam(c, engine)
        if (sessionResult instanceof Response) {
            return sessionResult
        }
        const sessionId = sessionResult.sessionId

        const parsed = MessagesQuerySchema.safeParse(c.req.query())
        if (!parsed.success) {
            return c.json({ error: 'Invalid query', issues: parsed.error.flatten() }, 400)
        }

        const limit = parsed.data.limit ?? 50
        const before = parsed.data.beforeAt !== undefined && parsed.data.beforeSeq !== undefined
            ? { at: parsed.data.beforeAt, seq: parsed.data.beforeSeq }
            : null
        const after = parsed.data.afterAt !== undefined && parsed.data.afterSeq !== undefined
            ? { at: parsed.data.afterAt, seq: parsed.data.afterSeq }
            : null
        const until = parsed.data.untilAt !== undefined && parsed.data.untilSeq !== undefined
            ? { at: parsed.data.untilAt, seq: parsed.data.untilSeq }
            : null
        const response = engine.getMessagesPage(sessionId, {
            limit,
            before,
            after,
            until,
            epoch: parsed.data.epoch ?? null
        })
        const imageRefs = c.req.query('imageRefs') === '1'
        const commandRefs = c.req.query('commandRefs') === '1'
        if (!imageRefs && !commandRefs) return c.json(response)
        return c.json({
            ...response,
            messages: response.messages.map(message => {
                const row = commandRefs ? referenceMessageCommand(message) : message
                return imageRefs ? referenceMessageImages(row) : row
            })
        })
    })

    app.get('/sessions/:id/messages/:messageId/command', (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) return engine
        const sessionResult = requireSessionFromParam(c, engine)
        if (sessionResult instanceof Response) return sessionResult

        const content = engine.getMessageContent(sessionResult.sessionId, c.req.param('messageId'))
        const command = readMessageCommand(content)
        if (command === undefined) return c.json({ error: 'Command not found' }, 404)
        c.header('Cache-Control', 'private, no-store')
        return c.json({ command })
    })

    app.get('/sessions/:id/messages/:messageId/images/:index', (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) return engine
        const sessionResult = requireSessionFromParam(c, engine)
        if (sessionResult instanceof Response) return sessionResult

        const index = Number(c.req.param('index'))
        if (!Number.isSafeInteger(index) || index < 0) return c.json({ error: 'Invalid image index' }, 400)
        const content = engine.getMessageContent(sessionResult.sessionId, c.req.param('messageId'))
        const image = readMessageImage(content, index)
        if (!image) return c.json({ error: 'Image not found' }, 404)

        return new Response(new Uint8Array(Buffer.from(image.data, 'base64')), {
            headers: {
                'Content-Type': image.mimeType,
                'Cache-Control': 'private, no-store',
                'Content-Security-Policy': "sandbox; default-src 'none'",
                'X-Content-Type-Options': 'nosniff'
            }
        })
    })

    app.get('/sessions/:id/messages/:messageId/context', async (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) {
            return engine
        }

        const sessionResult = requireSessionFromParam(c, engine)
        if (sessionResult instanceof Response) {
            return sessionResult
        }

        const response = engine.getMessageContext(sessionResult.sessionId, c.req.param('messageId'))
        return c.json(response && c.req.query('imageRefs') === '1'
            ? { ...response, messages: response.messages.map(referenceMessageImages) }
            : response)
    })

    app.delete('/sessions/:id/messages/:messageId', async (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) {
            return engine
        }

        const sessionResult = requireSessionFromParam(c, engine)
        if (sessionResult instanceof Response) {
            return sessionResult
        }
        const sessionId = sessionResult.sessionId
        const messageId = c.req.param('messageId')

        const result = await engine.cancelQueuedMessage(sessionId, messageId)
        return c.json(result)
    })

    app.post('/sessions/:id/messages/:messageId/steer', async (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) {
            return engine
        }

        const sessionResult = requireSessionFromParam(c, engine, { requireActive: true })
        if (sessionResult instanceof Response) {
            return sessionResult
        }
        const sessionId = sessionResult.sessionId
        const messageId = c.req.param('messageId')

        const result = await engine.steerQueuedMessage(sessionId, messageId)
        return c.json(result)
    })

    app.post('/sessions/:id/messages/:messageId/start', async (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) return engine
        const sessionResult = requireSessionFromParam(c, engine, { requireActive: true })
        if (sessionResult instanceof Response) return sessionResult
        try {
            await engine.startCodexQueuedMessage(sessionResult.sessionId, c.req.param('messageId'))
            return c.json({ ok: true })
        } catch (error) {
            return c.json({ error: error instanceof Error ? error.message : 'Queue start failed' }, 409)
        }
    })

    app.post('/sessions/:id/messages/:messageId/interrupt', async (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) return engine
        const sessionResult = requireSessionFromParam(c, engine, { requireActive: true })
        if (sessionResult instanceof Response) return sessionResult
        return c.json(await engine.interruptQueuedMessage(sessionResult.sessionId, c.req.param('messageId')))
    })

    app.post('/sessions/:id/messages/:messageId/retry', async (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) {
            return engine
        }

        const sessionResult = requireSessionFromParam(c, engine)
        if (sessionResult instanceof Response) {
            return sessionResult
        }
        return c.json(await engine.retryIndeterminateMessage(
            sessionResult.sessionId,
            c.req.param('messageId')
        ))
    })

    app.post('/sessions/:id/messages/queued-state', async (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) {
            return engine
        }

        const sessionResult = requireSessionFromParam(c, engine)
        if (sessionResult instanceof Response) {
            return sessionResult
        }
        const sessionId = sessionResult.sessionId

        const body = await c.req.json().catch(() => null)
        const parsed = QueuedStateRequestSchema.safeParse(body)
        if (!parsed.success) {
            return c.json({ error: 'Invalid body', issues: parsed.error.flatten() }, 400)
        }

        const localIds = [...new Set(parsed.data.localIds)]
        if (localIds.length === 0) {
            return c.json({ queuedLocalIds: [], indeterminateLocalIds: [], invokedLocalMessages: [] })
        }
        return c.json(engine.getQueuedState(sessionId, localIds))
    })

    app.post('/sessions/:id/messages', async (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) {
            return engine
        }

        const sessionResult = requireSessionFromParam(c, engine, { requireActive: true })
        if (sessionResult instanceof Response) {
            return sessionResult
        }
        const sessionId = sessionResult.sessionId

        const body = await c.req.json().catch(() => null)
        const parsed = SendMessageRequestSchema.safeParse(body)
        if (!parsed.success) {
            return c.json({ error: 'Invalid body', issues: parsed.error.flatten() }, 400)
        }

        // Require text or attachments
        if (!parsed.data.text && (!parsed.data.attachments || parsed.data.attachments.length === 0)) {
            return c.json({ error: 'Message requires text or attachments' }, 400)
        }

        await engine.sendMessage(sessionId, {
            text: parsed.data.text,
            localId: parsed.data.localId,
            attachments: parsed.data.attachments,
            sentFrom: 'webapp',
            scheduledAt: parsed.data.scheduledAt,
            deliveryMode: parsed.data.deliveryMode
        })
        return c.json({ ok: true })
    })

    app.post('/sessions/:id/title-regeneration', async (c) => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) {
            return engine
        }

        const sessionResult = requireSessionFromParam(c, engine, { requireActive: true })
        if (sessionResult instanceof Response) {
            return sessionResult
        }
        if (sessionResult.session.metadata?.flavor !== 'codex') {
            return c.json({ error: 'Title regeneration is only available for Codex sessions' }, 409)
        }

        await engine.regenerateSessionTitle(sessionResult.sessionId)
        return c.json({ ok: true })
    })

    return app
}
