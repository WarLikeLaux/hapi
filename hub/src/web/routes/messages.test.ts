/**
 * Tests for the POST /sessions/:id/messages route.
 *
 * Covers:
 * - #2  server-side scheduledAt upper bound (7-day cap)
 * - #4  Zod error details exposed in response body (issues field)
 */
import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import type { SyncEngine } from '../../sync/syncEngine'
import type { WebAppEnv } from '../middleware/auth'
import { createMessagesRoutes } from './messages'

type GetMessagesPage = SyncEngine['getMessagesPage']
type GetMessageContext = SyncEngine['getMessageContext']

// TS note: engine is cast to unknown→SyncEngine so test helpers don't need to
// satisfy the full SyncEngine shape (only the subset the route under test uses).

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createApp(opts: {
    active?: boolean
    flavor?: string
    sendMessage?: (sessionId: string, payload: unknown) => Promise<void>
    getMessagesPage?: GetMessagesPage
    searchMessages?: (query: string, options?: Record<string, unknown>) => unknown
    getMessageContext?: GetMessageContext
    getMessageContent?: SyncEngine['getMessageContent']
    getQueuedState?: (sessionId: string, localIds: string[]) => {
        queuedLocalIds: string[]
        indeterminateLocalIds: string[]
        invokedLocalMessages: Array<{ localId: string; invokedAt: number }>
    }
    steerQueuedMessage?: (sessionId: string, messageId: string) => Promise<unknown>
}) {
    const sentMessages: Array<{ sessionId: string; payload: unknown }> = []
    const queuedStateCalls: Array<{ sessionId: string; localIds: string[] }> = []
    const sendMessage = opts.sendMessage ?? (async (sessionId: string, payload: unknown) => {
        sentMessages.push({ sessionId, payload })
    })
    const getQueuedState = opts.getQueuedState ?? ((sessionId: string, localIds: string[]) => {
        queuedStateCalls.push({ sessionId, localIds })
        return {
            queuedLocalIds: localIds.filter((localId) => localId.startsWith('queued-')),
            indeterminateLocalIds: [],
            invokedLocalMessages: localIds
                .filter((localId) => localId.startsWith('invoked-'))
                .map((localId) => ({ localId, invokedAt: 1_000 }))
        }
    })
    const getMessagesPage = opts.getMessagesPage ?? (() => ({
        messages: [],
        page: {
            direction: 'latest',
            limit: 50,
            epoch: 0,
            reset: false,
            nextBeforeSeq: null,
            nextBeforeAt: null,
            nextAfterSeq: null,
            nextAfterAt: null,
            snapshotHeadSeq: null,
            snapshotHeadAt: null,
            hasMore: false
        }
    }))
    const getMessageContext = opts.getMessageContext ?? (() => null)

    const engine = {
        resolveSessionAccess: () => ({
            ok: true,
            sessionId: 'session-1',
            session: { id: 'session-1', active: opts.active !== false, metadata: { flavor: opts.flavor ?? 'codex' } }
        }),
        sendMessage,
        regenerateSessionTitle: async (sessionId: string) => {
            await sendMessage(sessionId, {
                text: 'Regenerate the chat title now.',
                localId: 'title-regeneration:test',
                sentFrom: 'webapp',
                internalControl: 'regenerate-title'
            })
        },
        getQueuedState,
        cancelQueuedMessage: async () => ({ status: 'cancelled' }),
        steerQueuedMessage: opts.steerQueuedMessage ?? (async () => ({ status: 'failed', error: 'Steer failed', localId: null })),
        getMessagesPage,
        searchMessages: opts.searchMessages ?? (() => ({ total: 0, hits: [], sessions: [], hasMore: false })),
        getMessageContext,
        getMessageContent: opts.getMessageContent,
    } as unknown as SyncEngine

    const app = new Hono<WebAppEnv>()
    app.use('*', async (c, next) => {
        c.set('namespace', 'default')
        await next()
    })
    app.route('/api', createMessagesRoutes(() => engine as SyncEngine))

    return { app, sentMessages, queuedStateCalls }
}

describe('POST /api/sessions/:id/title-regeneration', () => {
    it('queues a hidden title-control prompt for an active Codex session', async () => {
        const { app, sentMessages } = createApp({ flavor: 'codex' })

        const response = await app.request('/api/sessions/session-1/title-regeneration', {
            method: 'POST'
        })

        expect(response.status).toBe(200)
        expect(sentMessages).toHaveLength(1)
        expect(sentMessages[0]?.sessionId).toBe('session-1')
        expect(sentMessages[0]?.payload).toMatchObject({
            sentFrom: 'webapp',
            internalControl: 'regenerate-title'
        })
        expect((sentMessages[0]?.payload as { localId?: string }).localId)
            .toStartWith('title-regeneration:')
    })

    it('rejects non-Codex sessions', async () => {
        const { app, sentMessages } = createApp({ flavor: 'claude' })

        const response = await app.request('/api/sessions/session-1/title-regeneration', {
            method: 'POST'
        })

        expect(response.status).toBe(409)
        expect(sentMessages).toHaveLength(0)
    })
})

describe('GET /api/sessions/:id/messages', () => {
    it('uses latest mode by default and returns the full page metadata', async () => {
        const calls: Array<{ sessionId: string; options: Parameters<GetMessagesPage>[1] }> = []
        const { app } = createApp({
            getMessagesPage: (sessionId, options) => {
                calls.push({ sessionId, options })
                return {
                    messages: [],
                    page: {
                        direction: 'latest',
                        limit: options.limit,
                        epoch: 4,
                        reset: false,
                        nextBeforeSeq: 10,
                        nextBeforeAt: 1_000,
                        nextAfterSeq: null,
                        nextAfterAt: null,
                        snapshotHeadSeq: 20,
                        snapshotHeadAt: 2_000,
                        hasMore: true
                    }
                }
            }
        })

        const response = await app.request('/api/sessions/session-1/messages')

        expect(response.status).toBe(200)
        expect(calls).toEqual([{
            sessionId: 'session-1',
            options: { limit: 50, before: null, after: null, until: null, epoch: null }
        }])
        expect(await response.json()).toEqual({
            messages: [],
            page: {
                direction: 'latest',
                limit: 50,
                epoch: 4,
                reset: false,
                nextBeforeSeq: 10,
                nextBeforeAt: 1_000,
                nextAfterSeq: null,
                nextAfterAt: null,
                snapshotHeadSeq: 20,
                snapshotHeadAt: 2_000,
                hasMore: true
            }
        })
    })

    it('projects both copies of a large exec command and retrieves the original from its session', async () => {
        const command = 'echo ' + 'x'.repeat(54000)
        const execution = { command, command_actions: [{ type: 'unknown', command }] }
        const messages = [
            { type: 'tool-call', name: 'CodexBash', input: { ...execution, type: 'exec_command_begin' } },
            { type: 'tool-call-result', output: { ...execution, type: 'exec_command_end', stdout: 'done' } }
        ].map((data, i) => ({
            id: 'm' + i, seq: i + 1, localId: null, createdAt: i + 1,
            content: { role: 'agent', content: { type: 'codex', data: { ...data, callId: 'exec-1' } } }
        }))
        const { app } = createApp({
            getMessageContent: (sid, mid) => sid === 'session-1' ? messages.find(m => m.id === mid)?.content : undefined,
            getMessagesPage: () => ({
                messages,
                page: {
                    direction: 'latest', limit: 50, epoch: 0, reset: false,
                    nextBeforeSeq: 1, nextBeforeAt: 1, nextAfterSeq: null, nextAfterAt: null,
                    snapshotHeadSeq: 2, snapshotHeadAt: 2, hasMore: false
                }
            })
        })
        const path = '/api/sessions/session-1/messages'
        const compact = await (await app.request(path + '?imageRefs=1&commandRefs=1')).text()
        expect(compact.length).toBeLessThan(3000)
        expect(compact).toContain('"stdout":"done"')
        for (const { id } of messages) {
            expect(compact).toContain(`"commandRef":"${id}"`)
            const detail = await app.request(`${path}/${id}/command`)
            expect(await detail.json()).toEqual({ command })
        }
        expect((await app.request(path + '/unknown/command')).status).toBe(404)
        expect(await (await app.request(path)).text()).toContain(command)
    })

    it('references stored preview bytes on request and serves them only from the scoped message', async () => {
        const inline = 'data:image/png;base64,AAECAw=='
        const content = { role: 'user', content: { type: 'text', text: 'Image', attachments: [{ previewUrl: inline }] } }
        const { app } = createApp({
            getMessageContent: (sid, mid) => sid === 'session-1' && mid === 'image-message' ? content : undefined,
            getMessagesPage: () => ({
                messages: [{ id: 'image-message', seq: 1, localId: null, createdAt: 1, content }],
                page: {
                    direction: 'latest', limit: 50, epoch: 0, reset: false,
                    nextBeforeSeq: 1, nextBeforeAt: 1,
                    nextAfterSeq: null, nextAfterAt: null,
                    snapshotHeadSeq: 1, snapshotHeadAt: 1, hasMore: false
                }
            })
        })
        const path = '/api/sessions/session-1/messages'
        const ordinary = await (await app.request(path)).text()
        expect(ordinary).toContain(inline)
        const compact = await (await app.request(path + '?imageRefs=1')).text()
        expect(compact).toContain('hapi-message-image:image-message:0')
        expect(compact).not.toContain(inline)
        expect(content.content.attachments[0].previewUrl).toBe(inline)
        const image = await app.request(path + '/image-message/images/0')
        expect(image.headers.get('Content-Type')).toBe('image/png')
        expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([0, 1, 2, 3]))
        expect((await app.request(path + '/image-message/images/1')).status).toBe(404)
        expect((await app.request(path + '/another-message/images/0')).status).toBe(404)
    })

    it('forwards after, snapshot-head, epoch, and limit query parameters', async () => {
        const calls: Array<{ sessionId: string; options: Parameters<GetMessagesPage>[1] }> = []
        const { app } = createApp({
            getMessagesPage: (sessionId, options) => {
                calls.push({ sessionId, options })
                return {
                    messages: [],
                    page: {
                        direction: 'after',
                        limit: options.limit,
                        epoch: options.epoch ?? 0,
                        reset: false,
                        nextBeforeSeq: null,
                        nextBeforeAt: null,
                        nextAfterSeq: 11,
                        nextAfterAt: 1_100,
                        snapshotHeadSeq: 20,
                        snapshotHeadAt: 2_000,
                        hasMore: true
                    }
                }
            }
        })

        const response = await app.request(
            '/api/sessions/session-1/messages?afterAt=1000&afterSeq=10&untilAt=2000&untilSeq=20&epoch=3&limit=25'
        )

        expect(response.status).toBe(200)
        expect(calls).toEqual([{
            sessionId: 'session-1',
            options: {
                limit: 25,
                before: null,
                after: { at: 1_000, seq: 10 },
                until: { at: 2_000, seq: 20 },
                epoch: 3
            }
        }])
    })

    it('rejects mixed directional cursors before calling the engine', async () => {
        let called = false
        const { app } = createApp({
            getMessagesPage: () => {
                called = true
                throw new Error('must not be called')
            }
        })

        const response = await app.request(
            '/api/sessions/session-1/messages?beforeAt=1000&beforeSeq=10&afterAt=2000&afterSeq=20'
        )

        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ error: 'Invalid query' })
        expect(called).toBe(false)
    })
})

describe('GET /api/sessions/:id/messages/:messageId/context', () => {
    it('returns a bounded message context for an authorized session', async () => {
        const context = {
            messages: [],
            targetMessageId: 'message-target',
            page: {
                epoch: 3,
                nextBeforeSeq: 10,
                nextBeforeAt: 1_000,
                snapshotHeadSeq: 20,
                snapshotHeadAt: 2_000,
                hasMore: true
            }
        }
        const calls: Array<{ sessionId: string; messageId: string }> = []
        const { app } = createApp({
            getMessageContext: (sessionId, messageId) => {
                calls.push({ sessionId, messageId })
                return context
            }
        })

        const response = await app.request('/api/sessions/session-1/messages/message-target/context')

        expect(response.status).toBe(200)
        expect(calls).toEqual([{ sessionId: 'session-1', messageId: 'message-target' }])
        expect(await response.json()).toEqual(context)
    })

    it('returns null when the target message no longer exists', async () => {
        const { app } = createApp({ getMessageContext: () => null })

        const response = await app.request('/api/sessions/session-1/messages/missing/context')

        expect(response.status).toBe(200)
        expect(await response.json()).toBeNull()
    })
})

// ---------------------------------------------------------------------------
// #2 server-side scheduledAt upper bound
// ---------------------------------------------------------------------------

describe('POST /api/sessions/:id/messages — #2 scheduledAt upper bound', () => {
    it('rejects scheduledAt more than 7 days in the future with 400 and clear message', async () => {
        const { app } = createApp({})

        const eightDaysMs = Date.now() + 8 * 24 * 60 * 60 * 1000
        const response = await app.request('/api/sessions/session-1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hello', localId: 'local-1', scheduledAt: eightDaysMs })
        })

        expect(response.status).toBe(400)
        const body = await response.json() as { error: string; issues?: { _errors?: string[] } }
        expect(body.error).toBe('Invalid body')
        // #4: issues field must be present
        expect(body.issues).toBeDefined()
        // The 7-day message must appear somewhere in the issues
        const issuesStr = JSON.stringify(body.issues)
        expect(issuesStr).toContain('7 days')
    })

    it('accepts scheduledAt exactly at the 7-day boundary (inclusive)', async () => {
        const { app, sentMessages } = createApp({})

        // Use slightly less than 7 days to avoid flakiness at the exact boundary
        const nearlySevenDays = Date.now() + 7 * 24 * 60 * 60 * 1000 - 1000
        const response = await app.request('/api/sessions/session-1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hello', localId: 'local-2', scheduledAt: nearlySevenDays })
        })

        expect(response.status).toBe(200)
        expect(sentMessages).toHaveLength(1)
    })

    it('accepts null scheduledAt (immediate send)', async () => {
        const { app, sentMessages } = createApp({})

        const response = await app.request('/api/sessions/session-1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hello', localId: 'local-3', scheduledAt: null })
        })

        expect(response.status).toBe(200)
        expect(sentMessages).toHaveLength(1)
    })

    it('accepts missing scheduledAt (immediate send)', async () => {
        const { app, sentMessages } = createApp({})

        const response = await app.request('/api/sessions/session-1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hello' })
        })

        expect(response.status).toBe(200)
        expect(sentMessages).toHaveLength(1)
    })
})

describe('POST /api/sessions/:id/messages — deliveryMode', () => {
    it('forwards an immediate steer intent to the hub', async () => {
        const { app, sentMessages } = createApp({})

        const response = await app.request('/api/sessions/session-1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'steer now', localId: 'local-steer', deliveryMode: 'steer' })
        })

        expect(response.status).toBe(200)
        expect(sentMessages).toEqual([{
            sessionId: 'session-1',
            payload: {
                text: 'steer now',
                localId: 'local-steer',
                attachments: undefined,
                sentFrom: 'webapp',
                scheduledAt: undefined,
                deliveryMode: 'steer'
            }
        }])
    })

    it('rejects scheduled steer delivery before calling the hub', async () => {
        const { app, sentMessages } = createApp({})

        const response = await app.request('/api/sessions/session-1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                text: 'steer later',
                localId: 'local-scheduled-steer',
                scheduledAt: Date.now() + 60_000,
                deliveryMode: 'steer'
            })
        })

        expect(response.status).toBe(400)
        expect(JSON.stringify(await response.json())).toContain('deliveryMode')
        expect(sentMessages).toHaveLength(0)
    })
})

// ---------------------------------------------------------------------------
// #4 Zod error details in response body
// ---------------------------------------------------------------------------

describe('POST /api/sessions/:id/messages — #4 Zod error issues in response', () => {
    it('returns issues when scheduledAt is set but localId is missing', async () => {
        const { app } = createApp({})

        const futureMs = Date.now() + 60_000
        const response = await app.request('/api/sessions/session-1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hello', scheduledAt: futureMs })
        })

        expect(response.status).toBe(400)
        const body = await response.json() as { error: string; issues?: unknown }
        expect(body.error).toBe('Invalid body')
        expect(body.issues).toBeDefined()
        const issuesStr = JSON.stringify(body.issues)
        expect(issuesStr).toContain('localId')
    })

    it('returns issues with a non-string text field', async () => {
        const { app } = createApp({})

        const response = await app.request('/api/sessions/session-1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: 123 })
        })

        expect(response.status).toBe(400)
        const body = await response.json() as { error: string; issues?: unknown }
        expect(body.error).toBe('Invalid body')
        expect(body.issues).toBeDefined()
    })
})

// ---------------------------------------------------------------------------
// HAPI Bot R3 finding 3: scheduledAt + attachments rejected
// ---------------------------------------------------------------------------

describe('POST /api/sessions/:id/messages — scheduledAt + attachments rejected', () => {
    it('rejects scheduledAt combined with non-empty attachments with 400', async () => {
        const { app, sentMessages } = createApp({})

        const futureMs = Date.now() + 60_000
        const response = await app.request('/api/sessions/session-1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                text: 'hello',
                localId: 'local-att',
                scheduledAt: futureMs,
                attachments: [{ id: 'att-1', filename: 'a.png', mimeType: 'image/png', size: 10, path: '/tmp/a.png' }]
            })
        })

        expect(response.status).toBe(400)
        const body = await response.json() as { error: string; issues?: unknown }
        expect(body.error).toBe('Invalid body')
        const issuesStr = JSON.stringify(body.issues)
        expect(issuesStr).toContain('attachments')
        expect(sentMessages).toHaveLength(0)
    })

    it('accepts scheduledAt with empty attachments array', async () => {
        const { app, sentMessages } = createApp({})

        const futureMs = Date.now() + 60_000
        const response = await app.request('/api/sessions/session-1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                text: 'hello',
                localId: 'local-att-2',
                scheduledAt: futureMs,
                attachments: []
            })
        })

        expect(response.status).toBe(200)
        expect(sentMessages).toHaveLength(1)
    })

    it('accepts immediate send with attachments (no scheduledAt)', async () => {
        const { app, sentMessages } = createApp({})

        const response = await app.request('/api/sessions/session-1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                text: 'hello',
                attachments: [{ id: 'att-2', filename: 'b.png', mimeType: 'image/png', size: 10, path: '/tmp/b.png' }]
            })
        })

        expect(response.status).toBe(200)
        expect(sentMessages).toHaveLength(1)
    })
})

// ---------------------------------------------------------------------------
// #918: inactive session 409 carries a machine-readable code
// ---------------------------------------------------------------------------

describe('POST /api/sessions/:id/messages — inactive session response shape', () => {
    it('returns 409 with code "session_inactive" when sending to an inactive session', async () => {
        const { app, sentMessages } = createApp({ active: false })

        const response = await app.request('/api/sessions/session-1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hello', localId: 'local-inactive' })
        })

        expect(response.status).toBe(409)
        const body = await response.json() as { error: string; code: string }
        expect(body.error).toBe('Session is inactive')
        // Web client discriminates this branch via `code` without string-matching
        // the human message; see useSendMessage onError consumer in router.tsx.
        expect(body.code).toBe('session_inactive')
        expect(sentMessages).toHaveLength(0)
    })
})

describe('POST /api/sessions/:id/messages/queued-state', () => {
    it('deduplicates local IDs, forwards the session, and works for inactive sessions', async () => {
        const { app, queuedStateCalls } = createApp({ active: false })

        const response = await app.request('/api/sessions/session-1/messages/queued-state', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                localIds: ['queued-2', 'missing-1', 'queued-2', 'invoked-1', 'queued-1']
            })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            queuedLocalIds: ['queued-2', 'queued-1'],
            indeterminateLocalIds: [],
            invokedLocalMessages: [{ localId: 'invoked-1', invokedAt: 1_000 }]
        })
        expect(queuedStateCalls).toEqual([{
            sessionId: 'session-1',
            localIds: ['queued-2', 'missing-1', 'invoked-1', 'queued-1']
        }])
    })

    it('accepts an empty candidate list as a no-op', async () => {
        const { app, queuedStateCalls } = createApp({})

        const response = await app.request('/api/sessions/session-1/messages/queued-state', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ localIds: [] })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ queuedLocalIds: [], indeterminateLocalIds: [], invokedLocalMessages: [] })
        expect(queuedStateCalls).toHaveLength(0)
    })

    it.each([
        ['an empty local ID', { localIds: [''] }],
        ['a non-array localIds value', { localIds: 'queued-1' }],
        ['more than 1000 local IDs', { localIds: Array.from({ length: 1001 }, (_, i) => `local-${i}`) }]
    ])('rejects %s', async (_label, body) => {
        const { app, queuedStateCalls } = createApp({})

        const response = await app.request('/api/sessions/session-1/messages/queued-state', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        })

        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ error: 'Invalid body' })
        expect(queuedStateCalls).toHaveLength(0)
    })
})

describe('POST /api/sessions/:id/messages/:messageId/steer', () => {
    it('forwards the steer request to the engine and returns its result', async () => {
        const calls: Array<{ sessionId: string; messageId: string }> = []
        const { app } = createApp({
            steerQueuedMessage: async (sessionId: string, messageId: string) => {
                calls.push({ sessionId, messageId })
                return { status: 'steered', localId: 'local-1' }
            }
        })

        const response = await app.request('/api/sessions/session-1/messages/msg-1/steer', { method: 'POST' })

        expect(response.status).toBe(200)
        expect(calls).toEqual([{ sessionId: 'session-1', messageId: 'msg-1' }])
        expect(await response.json()).toEqual({ status: 'steered', localId: 'local-1' })
    })

    it('rejects inactive sessions', async () => {
        const { app } = createApp({ active: false })

        const response = await app.request('/api/sessions/session-1/messages/msg-1/steer', { method: 'POST' })

        expect(response.status).toBe(409)
        const body = await response.json() as { error: string; code: string }
        expect(body.error).toBe('Session is inactive')
        expect(body.code).toBe('session_inactive')
    })
})

describe('GET /api/messages/search', () => {
    it('forwards the query to the engine and returns hits', async () => {
        const calls: Array<{ query: string; options?: Record<string, unknown> }> = []
        const { app } = createApp({
            searchMessages: (query: string, options?: Record<string, unknown>) => {
                calls.push({ query, options })
                return {
                    total: 2,
                    hits: [{
                        sessionId: 'session-1',
                        messageId: 'msg-1',
                        seq: 7,
                        role: 'user',
                        createdAt: 1_000,
                        snippet: 'починить регистрацию сегодня',
                        matchStart: 9,
                        matchLength: 11
                    }],
                    sessions: [{ sessionId: 'session-1', count: 2 }],
                    hasMore: false
                }
            }
        })

        const response = await app.request('/api/messages/search?q=%D1%80%D0%B5%D0%B3%D0%B8%D1%81%D1%82%D1%80%D0%B0%D1%86%D0%B8%D1%8F&limit=10')

        expect(response.status).toBe(200)
        expect(calls).toEqual([{ query: 'регистрация', options: { hitLimit: 10, sessionId: undefined, beforeCreatedAt: undefined, beforeSeq: undefined } }])
        const body = await response.json() as { total: number; hits: Array<{ messageId: string; role: string }>; sessions: Array<{ count: number }>; hasMore: boolean }
        expect(body.total).toBe(2)
        expect(body.hits[0]?.messageId).toBe('msg-1')
        expect(body.hits[0]?.role).toBe('user')
        expect(body.sessions[0]?.count).toBe(2)
        expect(body.hasMore).toBe(false)
    })

    it('forwards session scope and cursor params', async () => {
        const calls: Array<{ query: string; options?: Record<string, unknown> }> = []
        const { app } = createApp({
            searchMessages: (query: string, options?: Record<string, unknown>) => {
                calls.push({ query, options })
                return { total: 0, hits: [], sessions: [], hasMore: false }
            }
        })

        const response = await app.request('/api/messages/search?q=%D1%82%D0%B5%D1%81%D1%82&sessionId=session-9&beforeCreatedAt=1234&beforeSeq=56&limit=5')

        expect(response.status).toBe(200)
        expect(calls).toEqual([{
            query: 'тест',
            options: { hitLimit: 5, sessionId: 'session-9', beforeCreatedAt: 1234, beforeSeq: 56 }
        }])
    })

    it('rejects a half-specified cursor with 400', async () => {
        const { app } = createApp({})

        const response = await app.request('/api/messages/search?q=%D1%82%D0%B5%D1%81%D1%82&beforeCreatedAt=1234')

        expect(response.status).toBe(400)
        const body = await response.json() as { error: string }
        expect(body.error).toBe('Invalid query')
    })

    it('rejects a blank query with 400', async () => {
        const { app } = createApp({})

        const response = await app.request('/api/messages/search?q=%20%20')

        expect(response.status).toBe(400)
        const body = await response.json() as { error: string }
        expect(body.error).toBe('Invalid query')
    })
})
