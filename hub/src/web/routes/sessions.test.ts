import { SessionStopUnconfirmedError } from '../../sync/syncEngine'
import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import type { Session, SyncEngine } from '../../sync/syncEngine'
import type { WebAppEnv } from '../middleware/auth'
import { createSessionsRoutes } from './sessions'
import { ArchiveCleanupError } from '../../sync/archiveCleanupError'
import { RpcTargetMissingError } from '../../sync/rpcGateway'
import { BlockedAckMissingKeyError } from '../../sync/sessionCache'

function createSession(overrides?: Partial<Session>): Session {
    const baseMetadata = {
        path: '/tmp/project',
        host: 'localhost',
        flavor: 'codex' as const
    }
    const base: Session = {
        id: 'session-1',
        namespace: 'default',
        seq: 1,
        createdAt: 1,
        updatedAt: 1,
        active: true,
        activeAt: 1,
        metadata: baseMetadata,
        metadataVersion: 1,
        agentState: {
            controlledByUser: false,
            requests: {},
            completedRequests: {}
        },
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: 1,
        model: 'gpt-5.4',
        modelReasoningEffort: null,
        effort: null,
        serviceTier: null,
        permissionMode: 'default',
        collaborationMode: 'default'
    }

    return {
        ...base,
        ...overrides,
        metadata: overrides?.metadata === undefined
            ? base.metadata
            : overrides.metadata === null
                ? null
                : {
                    ...baseMetadata,
                    ...overrides.metadata
                },
        agentState: overrides?.agentState === undefined ? base.agentState : overrides.agentState
    }
}

it('returns only badge totals for the authenticated namespace without loading full lists', async () => {
    const readState = { readRevision: 3, manualUnread: false, version: 1 }
    const agentState = { requests: { q: { tool: 'AskUserQuestion', arguments: {} } } }
    const sessions = [
        createSession({ agentState, contentRevision: 1 }),
        createSession({ thinking: true, agentState }),
        createSession({ active: false, contentRevision: 4, readState }),
        createSession({ readState: { ...readState, manualUnread: true } }),
        createSession({ active: false, agentState }),
        createSession({ contentRevision: 3, readState }),
        createSession({ thinking: true, contentRevision: 4 }),
        createSession({ backgroundTaskCount: 1, contentRevision: 4 }),
        createSession({ metadata: { path: '/', host: 'local', muted: true }, agentState })
    ]
    const engine = { getSessionsByNamespace: (namespace: string) => {
        expect(namespace).toBe('mine')
        return sessions
    } } as unknown as SyncEngine
    const app = new Hono<WebAppEnv>()
    app.use('*', async (c, next) => {
        c.set('namespace', 'mine')
        await next()
    })
    app.route('/api', createSessionsRoutes(() => engine, {
        countUnreadConversations: async namespace => {
            expect(namespace).toBe('mine')
            return 2
        }
    }))
    const result = await app.request('/api/attention-badge')
    expect(result.headers.get('Cache-Control')).toBe('no-store')
    expect(await result.json()).toEqual({ count: 6, waiting: true })
    sessions.splice(0, 4)
    expect(await (await app.request('/api/attention-badge')).json()).toEqual({ count: 2, waiting: false })
})

type ReopenResultMock =
    | { type: 'success'; sessionId: string; resumed: boolean; cursorSessionProtocol?: 'acp' | 'stream-json' }
    | { type: 'error'; message: string; code: string }
    | { type: 'incomplete'; message: string; missing: [string, ...string[]] }

function createApp(session: Session, opts?: {
    resumeSession?: (sessionId: string, namespace: string, resumeOpts?: { permissionMode?: string }) => Promise<{ type: string; sessionId?: string; message?: string; code?: string }>
    reopenSession?: (sessionId: string, namespace: string) => Promise<ReopenResultMock>
    listSlashCommands?: SyncEngine['listSlashCommands']
    getSessionExport?: (sessionId: string, session: Session, options?: { force?: boolean }) => unknown
    sessionExists?: boolean
    archiveSession?: (sessionId: string) => Promise<void>
    parkSession?: (sessionId: string) => Promise<void>
    markSessionExplicitlyStopped?: (sessionId: string) => void
    markSessionExplicitlyResumed?: (sessionId: string) => void
    acknowledgeModelError?: (sessionId: string, eventId: string) => Promise<void>
    getCursorChatStoreStatus?: SyncEngine['getCursorChatStoreStatus']
    setSessionExternalRefs?: SyncEngine['setSessionExternalRefs']
    mutateSessionExternalRefs?: SyncEngine['mutateSessionExternalRefs']
    githubPrAwarenessEnabled?: boolean
    listCodexModelsForSession?: SyncEngine['listCodexModelsForSession']
    listDshModelsForSession?: SyncEngine['listDshModelsForSession']
    listPiModelsForSession?: SyncEngine['listPiModelsForSession']
    forkConversation?: SyncEngine['forkConversation']
    forkPreview?: SyncEngine['forkPreview']
    clearConversation?: SyncEngine['clearConversation']
    implementCodexPlan?: SyncEngine['implementCodexPlan']
    answerCodexAsyncQuestion?: SyncEngine['answerCodexAsyncQuestion']
    dismissCodexAsyncQuestion?: SyncEngine['dismissCodexAsyncQuestion']
    rewindConversation?: SyncEngine['rewindConversation']
    suggestSessionTitle?: SyncEngine['suggestSessionTitle']
    unlockSessionTitle?: SyncEngine['unlockSessionTitle']
    renameSession?: SyncEngine['renameSession']
    updateSessionSummary?: SyncEngine['updateSessionSummary']
    getPrimaryAttachedJobsBySessionIds?: SyncEngine['getPrimaryAttachedJobsBySessionIds']
    allocateAttachedJobVersion?: SyncEngine['allocateAttachedJobVersion']
    setSessionPinned?: (sessionId: string, pinned: boolean) => void
    setSessionPinMode?: (sessionId: string, mode: 'none' | 'project' | 'global') => void
    acknowledgeSessionBlocked?: SyncEngine['acknowledgeSessionBlocked']
    namespace?: string
}) {
    const applySessionConfigCalls: Array<[string, Record<string, unknown>]> = []
    const applySessionConfig = async (sessionId: string, config: Record<string, unknown>) => {
        applySessionConfigCalls.push([sessionId, config])
    }
    const listOpencodeModelsForSession = async () => ({
        success: true,
        availableModels: [
            { modelId: 'ollama/exaone:4.5-33b-q8', name: 'Ollama (SER8)/EXAONE 4.5 33B Q8' },
            { modelId: 'mlx/qwen3:0.6b', name: 'MLX/Qwen3 0.6B' }
        ],
        currentModelId: 'ollama/exaone:4.5-33b-q8'
    })
    const listOpencodeReasoningEffortOptionsForSession = async () => ({
        success: true,
        options: [
            { value: 'low', name: 'Low' },
            { value: 'medium', name: 'Medium' }
        ],
        currentValue: 'low'
    })
    const listCursorModelsForSession = async () => ({
        success: true,
        availableModels: [
            { modelId: 'composer-2.5', name: 'Composer 2.5' },
            { modelId: 'gpt-5.5-high-fast', name: 'GPT-5.5 High Fast' }
        ],
        currentModelId: 'composer-2.5'
    })
    const listGrokModelsForSession = async () => ({
        success: true,
        availableModels: [
            {
                modelId: 'grok-4.5',
                name: 'Grok 4.5',
                reasoningEfforts: [{ value: 'low', name: 'Low' }]
            }
        ],
        currentModelId: 'grok-4.5'
    })
    const listGrokReasoningEffortOptionsForSession = async () => ({
        success: true,
        options: [{ value: 'low', name: 'Low' }],
        currentValue: 'low'
    })
    const listKimiModelsForSession = async () => ({
        success: true,
        availableModels: [
            {
                modelId: 'GLM-5.3-flash',
                name: 'thehive / GLM-5.3-flash',
                provider: 'thehive'
            }
        ],
        currentModelId: 'GLM-5.3-flash'
    })
    const resumeSession = opts?.resumeSession ?? (async (sessionId: string) => ({ type: 'success', sessionId }))
    const reopenSession = opts?.reopenSession ?? (async (sessionId: string) => ({
        type: 'success' as const,
        sessionId,
        resumed: true
    }))
    const sessionExists = opts?.sessionExists !== false
    const archiveSessionMock = opts?.archiveSession ?? (async () => {})
    const parkSessionMock = opts?.parkSession ?? (async () => {})
    const acknowledgeModelErrorMock = opts?.acknowledgeModelError ?? (async () => {})
    const engine = {
        resolveSessionAccess: () => sessionExists
            ? { ok: true, sessionId: session.id, session }
            : { ok: false, reason: 'not-found' },
        applySessionConfig,
        listCursorModelsForSession,
        listCodexModelsForSession: opts?.listCodexModelsForSession ?? (async () => ({
            success: true,
            models: []
        })),
        listDshModelsForSession: opts?.listDshModelsForSession ?? (async () => ({
            success: true,
            models: []
        })),
        listPiModelsForSession: opts?.listPiModelsForSession ?? (async () => ({
            success: true,
            availableModels: [],
            currentModelId: null
        })),
        listOpencodeModelsForSession,
        listOpencodeReasoningEffortOptionsForSession,
        listGrokModelsForSession,
        listGrokReasoningEffortOptionsForSession,
        listKimiModelsForSession,
        resumeSession,
        reopenSession,
        getCursorChatStoreStatus: opts?.getCursorChatStoreStatus ?? (async () => ({
            type: 'success' as const,
            status: { onDisk: true, store: 'acp' as const }
        })),
        archiveSession: archiveSessionMock,
        markSessionRead: () => {},
        parkSession: parkSessionMock,
        markSessionExplicitlyStopped: opts?.markSessionExplicitlyStopped ?? (() => {}),
        markSessionExplicitlyResumed: opts?.markSessionExplicitlyResumed ?? (() => {}),
        setSessionExternalRefs: opts?.setSessionExternalRefs ?? (async () => {}),
        mutateSessionExternalRefs: opts?.mutateSessionExternalRefs ?? (async (_sessionId, mutate) => mutate([])),
        setSessionPinned: opts?.setSessionPinned ?? (() => {}),
        setSessionPinMode: opts?.setSessionPinMode ?? (() => {}),
        acknowledgeModelError: acknowledgeModelErrorMock,
        getSessionExport: opts?.getSessionExport ?? (() => ({
            type: 'success',
            payload: {
                schemaVersion: 2,
                exportedAt: 1_762_000_000_000,
                session,
                messages: [],
                scratchlist: []
            }
        })),
        listSlashCommands: opts?.listSlashCommands ?? (async () => ({
            success: true,
            commands: []
        })),
        forkConversation: opts?.forkConversation ?? (async () => ({ type: 'success', sessionId: 'child-1' })),
        forkPreview: opts?.forkPreview ?? (async () => ({
            type: 'success' as const,
            preview: {
                mode: 'current' as const,
                boundary: { v: 1 as const, mode: 'current' as const, epoch: 3, tailSeq: 7 },
                keptTail: [],
                excluded: [],
                counts: { kept: 0, excluded: 0 }
            }
        })),
        clearConversation: opts?.clearConversation,
        implementCodexPlan: opts?.implementCodexPlan,
        answerCodexAsyncQuestion: opts?.answerCodexAsyncQuestion,
        dismissCodexAsyncQuestion: opts?.dismissCodexAsyncQuestion,
        rewindConversation: opts?.rewindConversation ?? (async () => ({ type: 'success' })),
        suggestSessionTitle: opts?.suggestSessionTitle ?? (async () => 'Generated title'),
        unlockSessionTitle: opts?.unlockSessionTitle ?? (async () => {}),
        renameSession: opts?.renameSession ?? (async () => {}),
        updateSessionSummary: opts?.updateSessionSummary ?? (async () => {}),
        getPrimaryAttachedJobsBySessionIds: opts?.getPrimaryAttachedJobsBySessionIds ?? (() => new Map()),
        allocateAttachedJobVersion: opts?.allocateAttachedJobVersion ?? (() => Date.now()),
        acknowledgeSessionBlocked: opts?.acknowledgeSessionBlocked ?? (() => ({ at: Date.now(), reason: 'handled' }))
    } as Partial<SyncEngine>

    const app = new Hono<WebAppEnv>()
    app.use('*', async (c, next) => {
        c.set('namespace', opts?.namespace ?? 'default')
        await next()
    })
    app.route('/api', createSessionsRoutes(() => engine as SyncEngine, {
        isGithubPrAwarenessEnabled: () => opts?.githubPrAwarenessEnabled ?? true
    }))

    return { app, applySessionConfigCalls }
}

describe('sessions routes', () => {
    it('validates title unlocks and reports conflicting title state', async () => {
        const calls: unknown[] = []
        const { app } = createApp(createSession(), { unlockSessionTitle: async (...args) => {
            calls.push(args)
            if (args[1] === 'old') throw new Error('Title changed concurrently')
        } })
        const post = (body: unknown) => app.request('/api/sessions/session-1/unlock-title', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        })
        expect((await post({ expectedName: 'Title', expectedLock: 'invalid' })).status).toBe(400)
        expect((await post({ expectedName: 'old', expectedLock: 'agent' })).status).toBe(409)
        expect((await post({ expectedName: 'Title', expectedLock: 'user' })).status).toBe(200)
        expect(calls).toEqual([['session-1', 'old', 'agent'], ['session-1', 'Title', 'user']])
    })

    it('validates async question answers and scopes delivery to the authenticated session', async () => {
        const request = { questionId: 'question', answers: { '0': { answers: ['Chat'] } } }
        const calls: unknown[] = []
        const session = createSession({ metadata: { path: '/tmp', host: 'test', flavor: 'codex', capabilities: { concurrentClients: true } } })
        const { app } = createApp(session, { answerCodexAsyncQuestion: async (...args) => { calls.push(args) } })
        const post = (body: unknown) => app.request('/api/sessions/session-1/codex/async-question/answer', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        })
        expect((await post({ questionId: 'question', answers: { '0': { answers: 'Chat' } } })).status).toBe(400)
        expect(calls).toHaveLength(0)
        expect((await post(request)).status).toBe(200)
        expect(calls).toEqual([['session-1', 'default', request]])
        session.active = false
        expect((await post(request)).status).toBe(409)
        expect(calls).toHaveLength(1)
    })

    it('validates async question dismissals and scopes delivery to the authenticated session', async () => {
        const calls: unknown[] = []
        const session = createSession({ metadata: { path: '/tmp', host: 'test', flavor: 'codex', capabilities: { concurrentClients: true } } })
        const { app } = createApp(session, { dismissCodexAsyncQuestion: async (...args) => { calls.push(args) } })
        const post = (body: unknown) => app.request('/api/sessions/session-1/codex/async-question/dismiss', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        })
        expect((await post({})).status).toBe(400)
        expect(calls).toHaveLength(0)
        expect((await post({ questionId: 'question' })).status).toBe(200)
        expect(calls).toEqual([['session-1', 'default', 'question']])
        session.active = false
        expect((await post({ questionId: 'question' })).status).toBe(409)
        expect(calls).toHaveLength(1)
    })

    it('returns structured externalRefs for a session', async () => {
        const externalRefs = [{
            kind: 'github_pr' as const,
            repo: 'tiann/hapi',
            number: 1160,
            url: 'https://github.com/tiann/hapi/pull/1160',
            role: 'primary' as const
        }]
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'cursor',
                externalRefs
            }
        })
        const { app } = createApp(session)

        const response = await app.request('/api/sessions/session-1/external-refs')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ externalRefs })
    })

    it('returns an empty externalRefs array when metadata has none', async () => {
        const { app } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/external-refs')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ externalRefs: [] })
    })

    it('rejects PUT external-refs when github PR awareness is disabled', async () => {
        const { app } = createApp(createSession(), { githubPrAwarenessEnabled: false })
        const response = await app.request('/api/sessions/session-1/external-refs', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                externalRefs: [{
                    kind: 'github_pr',
                    repo: 'tiann/hapi',
                    number: 1162,
                    url: 'https://github.com/tiann/hapi/pull/1162',
                    role: 'primary'
                }]
            })
        })
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({ code: 'github_pr_awareness_disabled' })
    })

    it('puts external-refs when awareness is enabled', async () => {
        const calls: unknown[] = []
        const externalRefs = [{
            kind: 'github_pr' as const,
            repo: 'tiann/hapi',
            number: 1162,
            url: 'https://github.com/tiann/hapi/pull/1162',
            role: 'primary' as const,
            source: 'user' as const,
            linkedAt: 1_700_000_000_000
        }]
        const { app } = createApp(createSession(), {
            githubPrAwarenessEnabled: true,
            setSessionExternalRefs: async (_sessionId, refs) => {
                calls.push(refs)
            }
        })

        const response = await app.request('/api/sessions/session-1/external-refs', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ externalRefs })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true, externalRefs })
        expect(calls).toEqual([externalRefs])
    })

    it('rejects PUT external-refs with two primary GitHub PRs', async () => {
        const { app } = createApp(createSession(), {
            githubPrAwarenessEnabled: true
        })

        const response = await app.request('/api/sessions/session-1/external-refs', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                externalRefs: [
                    {
                        kind: 'github_pr',
                        repo: 'tiann/hapi',
                        number: 1,
                        url: 'https://github.com/tiann/hapi/pull/1',
                        role: 'primary'
                    },
                    {
                        kind: 'github_pr',
                        repo: 'tiann/hapi',
                        number: 2,
                        url: 'https://github.com/tiann/hapi/pull/2',
                        role: 'primary'
                    }
                ]
            })
        })

        expect(response.status).toBe(400)
    })

    it('returns 400 when upsert exceeds MAX_EXTERNAL_REFS', async () => {
        const { InvalidExternalRefsError } = await import('../../sync/externalRefErrors')
        const { app } = createApp(createSession(), {
            mutateSessionExternalRefs: async () => {
                throw new InvalidExternalRefsError('at most 32 external refs are allowed')
            }
        })

        const response = await app.request('/api/sessions/session-1/external-refs/upsert', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                ref: {
                    kind: 'github_pr',
                    repo: 'tiann/hapi',
                    number: 99,
                    url: 'https://github.com/tiann/hapi/pull/99',
                    role: 'secondary'
                }
            })
        })

        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ error: 'at most 32 external refs are allowed' })
    })

    it('allows PUT empty externalRefs to unlink', async () => {
        const calls: unknown[] = []
        const { app } = createApp(createSession(), {
            setSessionExternalRefs: async (_sessionId, refs) => {
                calls.push(refs)
            }
        })

        const response = await app.request('/api/sessions/session-1/external-refs', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ externalRefs: [] })
        })

        expect(response.status).toBe(200)
        expect(calls).toEqual([[]])
    })

    it('dispatches plan implementation using the authenticated namespace and returns stale/unknown outcomes', async () => {
        const session = createSession({ metadata: { path: '/tmp', host: 'test', flavor: 'codex', capabilities: { concurrentClients: true } } })
        const calls: unknown[] = []
        let result: Awaited<ReturnType<SyncEngine['implementCodexPlan']>> = { ok: true }
        const { app } = createApp(session, { implementCodexPlan: async (...args) => { calls.push(args); return result } })
        const post = () => app.request('/api/sessions/session-1/codex/plan/implement', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ planId: 'plan' })
        })
        expect((await post()).status).toBe(200)
        expect(calls).toEqual([['session-1', 'default', 'plan']])
        result = { ok: false, code: 'stale_plan', error: 'Old plan' }
        expect((await post()).status).toBe(409)
        result = { ok: false, code: 'failed', error: 'Try again' }
        expect((await post()).status).toBe(500)
        result = { ok: false, code: 'indeterminate', error: 'Unknown result' }
        expect((await post()).status).toBe(503)
    })

    it('does not dispatch plan actions with an invalid body, inactive session or unsupported runtime', async () => {
        for (const [active, shared, body, expected] of [
            [true, true, {}, 400], [false, true, { planId: 'plan' }, 409], [true, false, { planId: 'plan' }, 409]
        ] as const) {
            let called = false
            const { app } = createApp(createSession({ active, metadata: { path: '/tmp', host: 'test', flavor: 'codex', capabilities: { concurrentClients: shared } } }), {
                implementCodexPlan: async () => { called = true; return { ok: true } }
            })
            const response = await app.request('/api/sessions/session-1/codex/plan/implement', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
            })
            expect(response.status).toBe(expected)
            expect(called).toBe(false)
        }
    })

    it('reports a lost plan RPC reply as indeterminate', async () => {
        const { app } = createApp(createSession({ metadata: { path: '/tmp', host: 'test', flavor: 'codex', capabilities: { concurrentClients: true } } }), {
            implementCodexPlan: async () => { throw new Error('timeout') }
        })
        const response = await app.request('/api/sessions/session-1/codex/plan/implement', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ planId: 'plan' })
        })
        expect(response.status).toBe(503)
        expect(await response.json()).toMatchObject({ ok: false, code: 'indeterminate' })
    })

    it.each([true, false])('clears shared sessions after resuming only when inactive (active: %s)', async active => {
        const calls: string[] = []
        const { app } = createApp(createSession({ active, permissionMode: 'read-only', metadata: {
            path: '/tmp/project', host: 'localhost', flavor: 'codex', capabilities: { concurrentClients: true }
        } }), {
            resumeSession: async (id, namespace, opts) => {
                calls.push('resume')
                expect([id, namespace, opts]).toEqual(['session-1', 'default', { permissionMode: 'read-only' }])
                return { type: 'success', sessionId: 'resumed-session' }
            },
            clearConversation: async (id, namespace) => {
                calls.push('clear')
                expect([id, namespace]).toEqual([active ? 'session-1' : 'resumed-session', 'default'])
                return { sessionId: 'new-root' }
            }
        })
        const response = await app.request('/api/sessions/session-1/clear', { method: 'POST' })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ sessionId: 'new-root' })
        expect(calls).toEqual(active ? ['clear'] : ['resume', 'clear'])
    })

    it('does not clear or retry when resume fails', async () => {
        let clears = 0
        const { app } = createApp(createSession({ active: false, metadata: {
            path: '/tmp/project', host: 'localhost', flavor: 'codex', capabilities: { concurrentClients: true }
        } }), {
            resumeSession: async () => ({ type: 'error', code: 'no_machine_online', message: 'No Runner online' }),
            clearConversation: async () => { clears++; return { sessionId: 'unexpected' } }
        })
        const response = await app.request('/api/sessions/session-1/clear', { method: 'POST' })
        expect(response.status).toBe(503)
        expect(await response.json()).toEqual({ error: 'No Runner online', code: 'no_machine_online' })
        expect(clears).toBe(0)
    })
    it('generates a title suggestion without changing session metadata', async () => {
        const suggest = async (sessionId: string) => {
            expect(sessionId).toBe('session-1')
            return 'Generated title'
        }
        const { app } = createApp(createSession(), { suggestSessionTitle: suggest })

        const response = await app.request('/api/sessions/session-1/title-suggestion', { method: 'POST' })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ title: 'Generated title' })
    })

    it('writes generated titles through the summary metadata endpoint', async () => {
        const updates: Array<[string, string]> = []
        const { app } = createApp(createSession(), {
            updateSessionSummary: async (sessionId, text) => {
                updates.push([sessionId, text])
            }
        })

        const response = await app.request('/api/sessions/session-1/summary', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: '  Generated title  ' })
        })

        expect(response.status).toBe(200)
        expect(updates).toEqual([['session-1', 'Generated title']])
    })

    it('rejects an empty summary', async () => {
        const { app } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/summary', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: '   ' })
        })

        expect(response.status).toBe(400)
    })
    it('updates the persisted pin mode', async () => {
        const calls: Array<[string, 'none' | 'project' | 'global']> = []
        const { app } = createApp(createSession(), {
            setSessionPinMode: (sessionId, mode) => calls.push([sessionId, mode])
        })

        const response = await app.request('/api/sessions/session-1/pin', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'global' })
        })

        expect(response.status).toBe(200)
        expect(calls).toEqual([['session-1', 'global']])
    })

    it('rejects an invalid pin body', async () => {
        const { app } = createApp(createSession())
        const response = await app.request('/api/sessions/session-1/pin', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'yes' })
        })

        expect(response.status).toBe(400)
    })

    it('rejects a reason-only blocked-ack once the session already has a keyed dismissal (#1717 cold-review round 37)', async () => {
        // There is no honest way to resolve this at the route: reusing the
        // stale key set would report success while dismissing nothing new.
        const { app } = createApp(createSession(), {
            acknowledgeSessionBlocked: () => { throw new BlockedAckMissingKeyError('session-1') }
        })

        const response = await app.request('/api/sessions/session-1/blocked-ack', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason: 'second, no key' })
        })

        expect(response.status).toBe(400)
    })

    it('accepts a blocked-ack that supplies a key', async () => {
        const calls: Array<[string, string, number | undefined, string | undefined]> = []
        const { app } = createApp(createSession(), {
            acknowledgeSessionBlocked: (sessionId, reason, observedAt, observedKey) => {
                calls.push([sessionId, reason, observedAt, observedKey])
                return { at: Date.now(), reason }
            }
        })

        const response = await app.request('/api/sessions/session-1/blocked-ack', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason: 'handled', observedKey: 'request:r0' })
        })

        expect(response.status).toBe(200)
        expect(calls).toEqual([['session-1', 'handled', undefined, 'request:r0']])
    })

    it('uses session-scoped Codex model discovery for the fallback endpoint', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'codex',
                machineId: 'machine-1'
            }
        })
        const captured: string[] = []
        const { app } = createApp(session, {
            listCodexModelsForSession: async (sessionId) => {
                captured.push(sessionId)
                return {
                    success: true,
                    models: [{ id: 'gpt-5.5', displayName: 'GPT-5.5', isDefault: true }]
                }
            }
        })

        const response = await app.request('/api/sessions/session-1/codex-models')

        expect(response.status).toBe(200)
        expect(captured).toEqual(['session-1'])
        expect(await response.json()).toEqual({
            success: true,
            models: [{ id: 'gpt-5.5', displayName: 'GPT-5.5', isDefault: true }]
        })
    })

    it('returns a stable code when the Codex session model RPC target is absent', async () => {
        const session = createSession()
        const { app } = createApp(session, {
            listCodexModelsForSession: async () => {
                throw new RpcTargetMissingError('session-1:listCodexModels', 'handler-not-registered')
            }
        })

        const response = await app.request('/api/sessions/session-1/codex-models')

        expect(response.status).toBe(503)
        expect(await response.json()).toEqual({
            success: false,
            error: 'RPC handler not registered: session-1:listCodexModels',
            code: 'rpc_target_missing'
        })
    })

    it('returns a stable code when the DSH session model RPC target is absent', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'dsh' }
        })
        const { app } = createApp(session, {
            listDshModelsForSession: async () => {
                throw new RpcTargetMissingError('session-1:listDshModels', 'handler-not-registered')
            }
        })

        const response = await app.request('/api/sessions/session-1/dsh-models')

        expect(response.status).toBe(503)
        expect(await response.json()).toEqual({
            success: false,
            error: 'RPC handler not registered: session-1:listDshModels',
            code: 'rpc_target_missing'
        })
    })

    it('serves Pi session model lists through the engine cache wrapper', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'pi' }
        })
        const captured: string[] = []
        const { app } = createApp(session, {
            listPiModelsForSession: async (sessionId) => {
                captured.push(sessionId)
                return {
                    success: true,
                    availableModels: [{ provider: 'openai-codex', modelId: 'gpt-5.6-sol' }],
                    currentModelId: 'gpt-5.6-sol'
                }
            }
        })

        const response = await app.request('/api/sessions/session-1/pi-models')

        expect(response.status).toBe(200)
        expect(captured).toEqual(['session-1'])
        expect(await response.json()).toEqual({
            success: true,
            availableModels: [{ provider: 'openai-codex', modelId: 'gpt-5.6-sol' }],
            currentModelId: 'gpt-5.6-sol'
        })
    })

    it('returns the machine-scoped Cursor chat store status', async () => {
        const session = createSession({
            active: false,
            metadata: {
                path: '/tmp/project',
                host: 'cursor-host',
                flavor: 'cursor',
                cursorSessionId: 'cursor-thread-1'
            }
        })
        const { app } = createApp(session, {
            getCursorChatStoreStatus: async () => ({
                type: 'success',
                status: { onDisk: false, store: null }
            })
        })

        const response = await app.request('/api/sessions/session-1/cursor-chat-store')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ onDisk: false, store: null })
    })

    it('exports an empty session conversation payload', async () => {
        const session = createSession()
        const { app } = createApp(session)

        const response = await app.request('/api/sessions/session-1/export')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            schemaVersion: 2,
            exportedAt: 1_762_000_000_000,
            session,
            messages: [],
            scratchlist: []
        })
    })

    it('exports visible messages in chronological order', async () => {
        const session = createSession()
        const messages = [
            {
                id: 'msg-1',
                seq: 1,
                localId: null,
                content: { role: 'user', content: 'Hello' },
                createdAt: 1000,
                invokedAt: 1001,
                scheduledAt: null
            },
            {
                id: 'msg-2',
                seq: 2,
                localId: null,
                content: { role: 'agent', content: 'Hi there' },
                createdAt: 1002,
                invokedAt: 1002,
                scheduledAt: null
            }
        ]
        const { app } = createApp(session, {
            getSessionExport: () => ({
                type: 'success',
                payload: {
                    schemaVersion: 2,
                    exportedAt: 1_762_000_000_000,
                    session,
                    messages,
                    scratchlist: []
                }
            })
        })

        const response = await app.request('/api/sessions/session-1/export')

        expect(response.status).toBe(200)
        const body = await response.json() as { messages: Array<{ id: string }> }
        expect(body.messages.map((message) => message.id)).toEqual(['msg-1', 'msg-2'])
    })

    it('returns a structured warning instead of rejecting an export above the message threshold', async () => {
        const session = createSession()
        const warning = {
            type: 'warning' as const,
            count: 20_001,
            limit: 20_000,
            estimatedBytes: 12_345_678
        }
        const { app } = createApp(session, {
            getSessionExport: () => warning
        })

        const response = await app.request('/api/sessions/session-1/export')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(warning)
    })

    it('passes an explicit force confirmation through for the complete export', async () => {
        const session = createSession()
        let receivedOptions: { force?: boolean } | undefined
        const payload = {
            schemaVersion: 2 as const,
            exportedAt: 1_762_000_000_000,
            session,
            messages: [],
            scratchlist: []
        }
        const { app } = createApp(session, {
            getSessionExport: (_sessionId, _session, options) => {
                receivedOptions = options
                return { type: 'success', payload }
            }
        })

        const response = await app.request('/api/sessions/session-1/export?force=true')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(payload)
        expect(receivedOptions).toEqual({ force: true })
    })

    it('returns structured 413 details for exports over the resource limit', async () => {
        const session = createSession()
        const { app } = createApp(session, {
            getSessionExport: () => ({
                type: 'too-large',
                count: 20_001,
                estimatedBytes: 104_857_601,
                maxBytes: 104_857_600
            })
        })

        const response = await app.request('/api/sessions/session-1/export?force=true')

        expect(response.status).toBe(413)
        expect(await response.json()).toEqual({
            type: 'too-large',
            error: 'Session export exceeds the resource limit',
            code: 'session_export_too_large',
            count: 20_001,
            estimatedBytes: 104_857_601,
            maxBytes: 104_857_600
        })
    })

    it('rejects collaboration mode changes for local Codex sessions', async () => {
        const session = createSession({
            agentState: {
                controlledByUser: true,
                requests: {},
                completedRequests: {}
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/collaboration-mode', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode: 'plan' })
        })

        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'Collaboration mode can only be changed for remote Codex sessions'
        })
        expect(applySessionConfigCalls).toEqual([])
    })

    it('rejects collaboration mode changes for non-Codex sessions', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'claude'
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/collaboration-mode', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode: 'plan' })
        })

        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({
            error: 'Collaboration mode is only supported for Codex sessions'
        })
        expect(applySessionConfigCalls).toEqual([])
    })

    it('applies collaboration mode changes for remote Codex sessions', async () => {
        const { app, applySessionConfigCalls } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/collaboration-mode', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode: 'plan' })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true })
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { collaborationMode: 'plan' }]
        ])
    })

    it('rejects model reasoning effort changes for unsupported sessions', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'claude'
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model-reasoning-effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ modelReasoningEffort: 'high' })
        })

        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({
            error: 'Model reasoning effort is only supported for Codex, OpenCode, and DSH sessions'
        })
        expect(applySessionConfigCalls).toEqual([])
    })

    it('applies model reasoning effort changes for remote DSH sessions', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'dsh'
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model-reasoning-effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ modelReasoningEffort: 'max' })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true })
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { modelReasoningEffort: 'max' }]
        ])
    })

    it('rejects model reasoning effort changes for local Codex sessions', async () => {
        const session = createSession({
            agentState: {
                controlledByUser: true,
                requests: {},
                completedRequests: {}
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model-reasoning-effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ modelReasoningEffort: 'high' })
        })

        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'Model reasoning effort can only be changed for remote sessions'
        })
        expect(applySessionConfigCalls).toEqual([])
    })

    it('applies model reasoning effort changes for remote Codex sessions', async () => {
        const { app, applySessionConfigCalls } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/model-reasoning-effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ modelReasoningEffort: 'xhigh' })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true })
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { modelReasoningEffort: 'xhigh' }]
        ])
    })



    it('applies model reasoning effort changes for remote OpenCode sessions', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'opencode'
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model-reasoning-effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ modelReasoningEffort: 'high' })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true })
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { modelReasoningEffort: 'high' }]
        ])
    })

    it('applies fast service tier changes for remote Codex sessions', async () => {
        const { app, applySessionConfigCalls } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/service-tier', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ serviceTier: 'fast' })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true })
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { serviceTier: 'fast' }]
        ])
    })

    it('persists an explicit Standard service tier (distinct from untouched)', async () => {
        const { app, applySessionConfigCalls } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/service-tier', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ serviceTier: 'standard' })
        })

        expect(response.status).toBe(200)
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { serviceTier: 'standard' }]
        ])
    })

    it('rejects unsupported service tier values', async () => {
        const { app, applySessionConfigCalls } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/service-tier', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ serviceTier: 'turbo' })
        })

        expect(response.status).toBe(400)
        expect(applySessionConfigCalls).toEqual([])
    })

    it('rejects service tier changes for local Codex sessions', async () => {
        const { app, applySessionConfigCalls } = createApp(
            createSession({
                agentState: {
                    controlledByUser: true,
                    requests: {},
                    completedRequests: {}
                }
            })
        )

        const response = await app.request('/api/sessions/session-1/service-tier', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ serviceTier: 'fast' })
        })

        expect(response.status).toBe(409)
        expect(applySessionConfigCalls).toEqual([])
    })

    it('applies model changes for remote Codex sessions', async () => {
        const { app, applySessionConfigCalls } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'gpt-5.5' })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true })
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { model: 'gpt-5.5' }]
        ])
    })

    it('applies a Claude model and the effort it keeps in one session config change', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'claude' }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'haiku', effort: null })
        })

        expect(response.status).toBe(200)
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { model: 'haiku', effort: null }]
        ])
    })

    it.each(['high', null])('applies an Antigravity model and effort %s atomically', async (effort) => {
        const { app, applySessionConfigCalls } = createApp(createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'agy' }
        }))

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'gemini-4-argon', effort })
        })

        expect(response.status).toBe(200)
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { model: 'gemini-4-argon', effort }]
        ])
    })

    it('rejects an effort sent with a model change for Pi, which applies the two separately', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'pi' }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'gpt-5.6-sol', effort: null })
        })

        expect(response.status).toBe(400)
        expect(applySessionConfigCalls).toEqual([])
    })

    it('rejects an effort sent with a model change for a flavor without effort', async () => {
        const { app, applySessionConfigCalls } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'gpt-5.5', effort: 'high' })
        })

        expect(response.status).toBe(400)
        expect(applySessionConfigCalls).toEqual([])
    })

    it('rejects model changes for local Codex sessions', async () => {
        const session = createSession({
            agentState: {
                controlledByUser: true,
                requests: {},
                completedRequests: {}
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'gpt-5.5' })
        })

        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'Model selection can only be changed for remote Codex sessions'
        })
        expect(applySessionConfigCalls).toEqual([])
    })

    // The existing local-mode gate runs before the combined payload check, so a
    // locally driven Codex session keeps its 409 even when effort is included.
    it.each([null, 'high'])('rejects a model change with effort %s for a locally driven Codex session', async (effort) => {
        const session = createSession({
            agentState: {
                controlledByUser: true,
                requests: {},
                completedRequests: {}
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'gpt-5.5', effort })
        })

        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'Model selection can only be changed for remote Codex sessions'
        })
        expect(applySessionConfigCalls).toEqual([])
    })

    // Claude allows effort with the model, so the local-mode gate is reached
    // after the combined payload check and still returns the Claude 409.
    it('rejects a model change with effort for a locally driven Claude session', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'claude' },
            agentState: {
                controlledByUser: true,
                requests: {},
                completedRequests: {}
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'haiku', effort: null })
        })

        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'Model selection can only be changed for remote Claude sessions'
        })
        expect(applySessionConfigCalls).toEqual([])
    })

    it('applies model changes for OpenCode sessions', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'opencode'
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'ollama/exaone:4.5-33b-q8' })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true })
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { model: 'ollama/exaone:4.5-33b-q8' }]
        ])
    })

    it('applies model changes for Gemini sessions (regression: opencode addition does not break Gemini)', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'gemini'
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'gemini-2.5-pro' })
        })

        expect(response.status).toBe(200)
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { model: 'gemini-2.5-pro' }]
        ])
    })

    it('applies model changes for Cursor sessions', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'cursor'
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'sonnet' })
        })

        expect(response.status).toBe(200)
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { model: 'sonnet' }]
        ])
    })

    it('rejects model changes for local Cursor sessions', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'cursor'
            },
            agentState: {
                controlledByUser: true,
                requests: {},
                completedRequests: {}
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'composer-2.5[fast=true]' })
        })

        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'Model selection can only be changed for remote Cursor sessions'
        })
        expect(applySessionConfigCalls).toEqual([])
    })

    it('applies model changes for remote Grok sessions', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'grok' }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'grok-4.5' })
        })

        expect(response.status).toBe(200)
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { model: 'grok-4.5' }]
        ])
    })

    it('rejects model changes for local Grok sessions', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'grok' },
            agentState: { controlledByUser: true, requests: {}, completedRequests: {} }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'grok-4.5' })
        })

        expect(response.status).toBe(409)
        expect(applySessionConfigCalls).toEqual([])
    })

    // A locally driven session's launcher only receives the model at spawn, so a
    // later web switch is rejected before it is forwarded. concurrentClients (or
    // a session that is not locally controlled) keeps the switch valid.
    it.each([
        ['claude', 'haiku', 'Model selection can only be changed for remote Claude sessions'],
        ['kimi', 'kimi-k2', 'Model selection can only be changed for remote Kimi sessions'],
        ['opencode', 'ollama/exaone:4.5-33b-q8', 'Model selection can only be changed for remote OpenCode sessions'],
        ['copilot', 'gpt-5.5', 'Model selection can only be changed for remote Copilot sessions'],
    ] as const)('rejects local model changes for %s sessions and allows shared or remote switches', async (flavor, model, message) => {
        const metadata = { path: '/tmp/project', host: 'localhost', flavor }
        const local = createSession({
            metadata,
            agentState: { controlledByUser: true, requests: {}, completedRequests: {} }
        })
        const localApp = createApp(local)
        const localResponse = await localApp.app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model })
        })
        expect(localResponse.status).toBe(409)
        expect(await localResponse.json()).toEqual({ error: message })
        expect(localApp.applySessionConfigCalls).toEqual([])

        const shared = createSession({
            metadata: { ...metadata, capabilities: { concurrentClients: true } },
            agentState: { controlledByUser: true, requests: {}, completedRequests: {} }
        })
        const sharedApp = createApp(shared)
        const sharedResponse = await sharedApp.app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model })
        })
        expect(sharedResponse.status).toBe(200)
        expect(sharedApp.applySessionConfigCalls).toEqual([['session-1', { model }]])

        const remoteApp = createApp(createSession({ metadata }))
        const remoteResponse = await remoteApp.app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model })
        })
        expect(remoteResponse.status).toBe(200)
        expect(remoteApp.applySessionConfigCalls).toEqual([['session-1', { model }]])
    })

    // The effort flavor restriction is a payload check, so it is reported before
    // the local-mode gate. An invalid combination keeps the 400 from a remote
    // session, while a valid model-only switch still reaches the 409.
    it.each([
        ['kimi', 'kimi-k2', 'Model selection can only be changed for remote Kimi sessions'],
        ['opencode', 'ollama/exaone:4.5-33b-q8', 'Model selection can only be changed for remote OpenCode sessions'],
        ['copilot', 'gpt-5.5', 'Model selection can only be changed for remote Copilot sessions'],
    ] as const)('validates the model payload before the local-mode gate for %s', async (flavor, model, message) => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor },
            agentState: { controlledByUser: true, requests: {}, completedRequests: {} }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        for (const effort of [null, 'high']) {
            const invalid = await app.request('/api/sessions/session-1/model', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ model, effort })
            })
            expect(invalid.status).toBe(400)
            expect(await invalid.json()).toEqual({
                error: 'Effort can only be sent with a model change for Claude and Antigravity sessions'
            })
        }

        const valid = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model })
        })
        expect(valid.status).toBe(409)
        expect(await valid.json()).toEqual({ error: message })
        expect(applySessionConfigCalls).toEqual([])
    })

    it('rejects local model changes when the session has no flavor (treated as Claude)', async () => {
        const local = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: undefined },
            agentState: { controlledByUser: true, requests: {}, completedRequests: {} }
        })
        const { app, applySessionConfigCalls } = createApp(local)

        const response = await app.request('/api/sessions/session-1/model', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'haiku' })
        })

        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({ error: 'Model selection can only be changed for remote Claude sessions' })
        expect(applySessionConfigCalls).toEqual([])
    })

    it('rejects effort changes for non-Claude sessions', async () => {
        const { app, applySessionConfigCalls } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ effort: 'high' })
        })

        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({
            error: 'Effort selection is not supported for this session type'
        })
        expect(applySessionConfigCalls).toEqual([])
    })

    it('applies effort changes for Antigravity sessions', async () => {
        const { app, applySessionConfigCalls } = createApp(createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'agy' }
        }))
        const response = await app.request('/api/sessions/session-1/effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ effort: 'high' })
        })

        expect(response.status).toBe(200)
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { effort: 'high' }]
        ])
    })

    it('applies effort changes for Claude sessions', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'claude'
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ effort: 'max' })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true })
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { effort: 'max' }]
        ])
    })

    it('applies effort changes for remote Grok sessions and rejects local control', async () => {
        const remote = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'grok' }
        })
        const remoteApp = createApp(remote)
        const remoteResponse = await remoteApp.app.request('/api/sessions/session-1/effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ effort: 'low' })
        })
        expect(remoteResponse.status).toBe(200)
        expect(remoteApp.applySessionConfigCalls).toEqual([
            ['session-1', { effort: 'low' }]
        ])

        const local = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'grok' },
            agentState: { controlledByUser: true, requests: {}, completedRequests: {} }
        })
        const localApp = createApp(local)
        const localResponse = await localApp.app.request('/api/sessions/session-1/effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ effort: 'low' })
        })
        expect(localResponse.status).toBe(409)
        expect(localApp.applySessionConfigCalls).toEqual([])
    })

    // Effort mirrors model: a locally driven launcher never receives a later
    // effort change, while shared or remote sessions keep applying it.
    it.each([
        ['claude', 'max', 'Effort can only be changed for remote Claude sessions'],
        ['kimi', 'high', 'Effort can only be changed for remote Kimi sessions'],
        ['copilot', 'low', 'Effort can only be changed for remote Copilot sessions'],
    ] as const)('rejects local effort changes for %s sessions and allows shared or remote changes', async (flavor, effort, message) => {
        const metadata = { path: '/tmp/project', host: 'localhost', flavor }
        const local = createSession({
            metadata,
            agentState: { controlledByUser: true, requests: {}, completedRequests: {} }
        })
        const localApp = createApp(local)
        const localResponse = await localApp.app.request('/api/sessions/session-1/effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ effort })
        })
        expect(localResponse.status).toBe(409)
        expect(await localResponse.json()).toEqual({ error: message })
        expect(localApp.applySessionConfigCalls).toEqual([])

        const shared = createSession({
            metadata: { ...metadata, capabilities: { concurrentClients: true } },
            agentState: { controlledByUser: true, requests: {}, completedRequests: {} }
        })
        const sharedApp = createApp(shared)
        const sharedResponse = await sharedApp.app.request('/api/sessions/session-1/effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ effort })
        })
        expect(sharedResponse.status).toBe(200)
        expect(sharedApp.applySessionConfigCalls).toEqual([['session-1', { effort }]])

        const remoteApp = createApp(createSession({ metadata }))
        const remoteResponse = await remoteApp.app.request('/api/sessions/session-1/effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ effort })
        })
        expect(remoteResponse.status).toBe(200)
        expect(remoteApp.applySessionConfigCalls).toEqual([['session-1', { effort }]])
    })

    it('rejects local effort changes when the session has no flavor (treated as Claude)', async () => {
        const local = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: undefined },
            agentState: { controlledByUser: true, requests: {}, completedRequests: {} }
        })
        const { app, applySessionConfigCalls } = createApp(local)

        const response = await app.request('/api/sessions/session-1/effort', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ effort: 'high' })
        })

        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({ error: 'Effort can only be changed for remote Claude sessions' })
        expect(applySessionConfigCalls).toEqual([])
    })

    it('returns OpenCode reasoning effort options for active OpenCode sessions', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'opencode' }
        })
        const { app } = createApp(session)

        const response = await app.request('/api/sessions/session-1/opencode-reasoning-effort-options')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            success: true,
            options: [
                { value: 'low', name: 'Low' },
                { value: 'medium', name: 'Medium' }
            ],
            currentValue: 'low'
        })
    })

    it('returns Grok model and effort catalogs for active Grok sessions', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'grok' }
        })
        const { app } = createApp(session)

        const modelsResponse = await app.request('/api/sessions/session-1/grok-models')
        expect(modelsResponse.status).toBe(200)
        expect(await modelsResponse.json()).toMatchObject({
            success: true,
            currentModelId: 'grok-4.5'
        })

        const effortResponse = await app.request('/api/sessions/session-1/grok-reasoning-effort-options')
        expect(effortResponse.status).toBe(200)
        expect(await effortResponse.json()).toEqual({
            success: true,
            options: [{ value: 'low', name: 'Low' }],
            currentValue: 'low'
        })
    })

    it('returns the Kimi catalog for an active Kimi session over its own connection', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'kimi' }
        })
        const { app } = createApp(session)

        const response = await app.request('/api/sessions/session-1/kimi-models')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            success: true,
            availableModels: [
                {
                    modelId: 'GLM-5.3-flash',
                    name: 'thehive / GLM-5.3-flash',
                    provider: 'thehive'
                }
            ],
            currentModelId: 'GLM-5.3-flash'
        })
    })

    it('rejects kimi-models for non-Kimi sessions', async () => {
        const { app } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/kimi-models')

        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({
            success: false,
            error: 'Kimi models are only available for Kimi sessions'
        })
    })

    it('rejects opencode-reasoning-effort-options for non-OpenCode sessions', async () => {
        const { app } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/opencode-reasoning-effort-options')

        expect(response.status).toBe(400)
    })

    it('returns OpenCode models for active OpenCode sessions', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'opencode' }
        })
        const { app } = createApp(session)

        const response = await app.request('/api/sessions/session-1/opencode-models')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            success: true,
            availableModels: [
                { modelId: 'ollama/exaone:4.5-33b-q8', name: 'Ollama (SER8)/EXAONE 4.5 33B Q8' },
                { modelId: 'mlx/qwen3:0.6b', name: 'MLX/Qwen3 0.6B' }
            ],
            currentModelId: 'ollama/exaone:4.5-33b-q8'
        })
    })

    it('returns Cursor models for active Cursor sessions', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'cursor' }
        })
        const { app } = createApp(session)

        const response = await app.request('/api/sessions/session-1/cursor-models')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            success: true,
            availableModels: [
                { modelId: 'composer-2.5', name: 'Composer 2.5' },
                { modelId: 'gpt-5.5-high-fast', name: 'GPT-5.5 High Fast' }
            ],
            currentModelId: 'composer-2.5'
        })
    })

    it('rejects cursor-models for non-Cursor sessions', async () => {
        const { app } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/cursor-models')

        expect(response.status).toBe(400)
    })

    it('rejects opencode-models for non-OpenCode sessions', async () => {
        const { app } = createApp(createSession())

        const response = await app.request('/api/sessions/session-1/opencode-models')

        expect(response.status).toBe(400)
    })

    it('rejects OpenCode plan mode changes for local sessions', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'opencode' },
            agentState: {
                controlledByUser: true,
                requests: {},
                completedRequests: {}
            }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/permission-mode', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode: 'plan' })
        })

        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'OpenCode plan mode is only supported for remote sessions'
        })
        expect(applySessionConfigCalls).toEqual([])
    })

    it('applies OpenCode plan mode changes for remote sessions', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'opencode' }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/permission-mode', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode: 'plan' })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true })
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { permissionMode: 'plan' }]
        ])
    })

    it('rejects Safe Yolo for Codex', async () => {
        const session = createSession({
            active: false,
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'codex' }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/permission-mode', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode: 'safe-yolo' })
        })

        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({ error: 'Invalid permission mode for session flavor' })
        expect(applySessionConfigCalls).toEqual([])
    })

    it('applies permission mode changes for inactive sessions', async () => {
        const session = createSession({
            active: false,
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'claude' }
        })
        const { app, applySessionConfigCalls } = createApp(session)

        const response = await app.request('/api/sessions/session-1/permission-mode', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode: 'bypassPermissions' })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true })
        expect(applySessionConfigCalls).toEqual([
            ['session-1', { permissionMode: 'bypassPermissions' }]
        ])
    })

    it('rejects unsupported permission mode for flavor via resume body', async () => {
        const session = createSession({
            active: false,
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'codex' }
        })
        const { app } = createApp(session)

        const response = await app.request('/api/sessions/session-1/resume', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ permissionMode: 'bypassPermissions' })
        })

        expect(response.status).toBe(400)
    })

    it('passes permissionMode from resume body to resumeSession', async () => {
        const session = createSession({
            active: false,
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'claude' }
        })
        let capturedResumeOpts: { permissionMode?: string } | undefined
        const resumedIntentCalls: string[] = []
        const { app } = createApp(session, {
            markSessionExplicitlyResumed: (sessionId) => { resumedIntentCalls.push(sessionId) },
            resumeSession: async (sessionId, _namespace, resumeOpts) => {
                capturedResumeOpts = resumeOpts
                return { type: 'success', sessionId }
            }
        })

        const response = await app.request('/api/sessions/session-1/resume', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ permissionMode: 'bypassPermissions' })
        })

        expect(response.status).toBe(200)
        expect(capturedResumeOpts).toEqual({ permissionMode: 'bypassPermissions' })
        expect(resumedIntentCalls).toEqual(['session-1'])
    })

    it('rejects a malformed resume body instead of resuming with defaults', async () => {
        const session = createSession({
            active: false,
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'claude' }
        })
        let resumed = false
        const { app } = createApp(session, {
            resumeSession: async (sessionId) => {
                resumed = true
                return { type: 'success', sessionId }
            }
        })

        const response = await app.request('/api/sessions/session-1/resume', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{"permissionMode":"plan"'
        })

        expect(response.status).toBe(400)
        expect(resumed).toBe(false)
    })

    it('returns 409 when resume token is unavailable', async () => {
        const session = createSession({
            active: false,
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'cursor' }
        })
        const { app } = createApp(session, {
            resumeSession: async () => ({
                type: 'error',
                message: 'Resume session ID unavailable. Start a new session in this directory, or retry after the agent has initialized.',
                code: 'resume_unavailable'
            })
        })

        const response = await app.request('/api/sessions/session-1/resume', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({})
        })

        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'Resume session ID unavailable. Start a new session in this directory, or retry after the agent has initialized.',
            code: 'resume_unavailable'
        })
    })

    it('falls back to metadata slash commands when RPC listing fails', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'claude',
                slashCommands: ['help', 'memory', 'status']
            }
        })
        const { app } = createApp(session, {
            listSlashCommands: async () => {
                throw new Error('RPC unavailable')
            }
        })

        const response = await app.request('/api/sessions/session-1/slash-commands')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            success: true,
            commands: [
                { name: 'help', source: 'builtin' },
                { name: 'memory', source: 'builtin' },
                { name: 'status', source: 'builtin' }
            ]
        })
    })

    it('reopens an archived session and reports resumed=true', async () => {
        const session = createSession({
            active: false,
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'cursor',
                cursorSessionId: 'cursor-thread-1',
                cursorSessionProtocol: 'acp',
                lifecycleState: 'archived',
                archivedBy: 'cli',
                archiveReason: 'User terminated'
            }
        })
        const reopenCalls: Array<[string, string]> = []
        const { app } = createApp(session, {
            reopenSession: async (sessionId, namespace) => {
                reopenCalls.push([sessionId, namespace])
                return { type: 'success', sessionId, resumed: true, cursorSessionProtocol: 'acp' }
            }
        })

        const response = await app.request('/api/sessions/session-1/reopen', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({})
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            ok: true,
            sessionId: 'session-1',
            resumed: true,
            cursorSessionProtocol: 'acp'
        })
        expect(reopenCalls).toEqual([['session-1', 'default']])
    })

    it('reopens a running session as an idempotent no-op (resumed=false)', async () => {
        const session = createSession({ active: true })
        const { app } = createApp(session, {
            reopenSession: async (sessionId) => ({ type: 'success', sessionId, resumed: false })
        })

        const response = await app.request('/api/sessions/session-1/reopen', { method: 'POST' })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            ok: true,
            sessionId: 'session-1',
            resumed: false
        })
    })

    it('returns 422 when a cursor archive is missing cursorSessionId', async () => {
        const session = createSession({
            active: false,
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'cursor',
                lifecycleState: 'archived'
            }
        })
        const { app } = createApp(session, {
            reopenSession: async () => ({
                type: 'incomplete',
                message: 'Cursor session id is missing from metadata; reopen requires the original cursor chat id',
                missing: ['cursorSessionId']
            })
        })

        const response = await app.request('/api/sessions/session-1/reopen', { method: 'POST' })

        expect(response.status).toBe(422)
        expect(await response.json()).toEqual({
            error: 'Cursor session id is missing from metadata; reopen requires the original cursor chat id',
            missing: ['cursorSessionId']
        })
    })

    it('returns 404 when reopening a non-existent session', async () => {
        const session = createSession()
        const { app } = createApp(session, { sessionExists: false })

        const response = await app.request('/api/sessions/missing-id/reopen', { method: 'POST' })

        expect(response.status).toBe(404)
        expect(await response.json()).toEqual({ error: 'Session not found' })
    })

    it('maps engine resume_unavailable into a 409', async () => {
        const session = createSession({ active: false })
        const { app } = createApp(session, {
            reopenSession: async () => ({
                type: 'error',
                message: 'Resume session ID unavailable',
                code: 'resume_unavailable'
            })
        })

        const response = await app.request('/api/sessions/session-1/reopen', { method: 'POST' })

        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'Resume session ID unavailable',
            code: 'resume_unavailable'
        })
    })

    it('maps engine no_machine_online into a 503', async () => {
        const session = createSession({ active: false })
        const { app } = createApp(session, {
            reopenSession: async () => ({
                type: 'error',
                message: 'No machine online',
                code: 'no_machine_online'
            })
        })

        const response = await app.request('/api/sessions/session-1/reopen', { method: 'POST' })

        expect(response.status).toBe(503)
        expect((await response.json() as { code: string }).code).toBe('no_machine_online')
    })

    it('merges RPC and metadata slash commands without hiding built-ins', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'claude',
                slashCommands: ['help', 'memory']
            }
        })
        const { app } = createApp(session, {
            listSlashCommands: async () => ({
                success: true,
                commands: [
                    { name: 'clear', source: 'builtin' },
                    { name: 'project-only', source: 'project', content: 'Project prompt' }
                ]
            })
        })

        const response = await app.request('/api/sessions/session-1/slash-commands')

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            success: true,
            commands: [
                { name: 'help', source: 'builtin' },
                { name: 'memory', source: 'builtin' },
                { name: 'clear', source: 'builtin' },
                { name: 'project-only', source: 'project', content: 'Project prompt' }
            ]
        })
    })

    // tiann/hapi#916: archive endpoint must be idempotent for already-archived
    // rows and for split-brain rows whose CLI is gone but the in-memory `active`
    // flag has not been reconciled to false yet.
    describe('POST /sessions/:id/archive (tiann/hapi#916)', () => {
        it.each(['timeout', 'unavailable', 'unconfirmed'] as const)('returns a structured cleanup %s without claiming archive success', async (reason) => {
            const error = new ArchiveCleanupError(reason)
            const { app } = createApp(createSession({ active: true }), {
                archiveSession: async () => { throw error },
            })
            const response = await app.request('/api/sessions/session-1/archive', { method: 'POST' })
            expect(response.status).toBe(error.status)
            expect(await response.json()).toEqual({ error: error.message, code: error.code })
        })

        it('rechecks Runner cleanup for an already inactive archived row on retry', async () => {
            let calls = 0
            const session = createSession({ active: false, metadata: {
                path: '/tmp/project', host: 'localhost', flavor: 'codex', machineId: 'machine-1',
                lifecycleState: 'archived', startedBy: 'runner',
            } })
            const { app } = createApp(session, { archiveSession: async () => { calls++ } })
            const response = await app.request('/api/sessions/session-1/archive', { method: 'POST' })
            expect(response.status).toBe(200)
            expect(calls).toBe(1)
        })
        it('returns 2xx and calls archiveSession for an active session', async () => {
            const calls: string[] = []
            const session = createSession({ active: true })
            const { app } = createApp(session, {
                archiveSession: async (sessionId: string) => { calls.push(sessionId) }
            })

            const response = await app.request('/api/sessions/session-1/archive', { method: 'POST' })

            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ ok: true })
            expect(calls).toEqual(['session-1'])
        })

        it('archives an active session with stale archived lifecycle metadata', async () => {
            const calls: string[] = []
            const session = createSession({
                active: true,
                metadata: {
                    path: '/tmp/project',
                    host: 'localhost',
                    flavor: 'codex',
                    lifecycleState: 'archived'
                }
            })
            const { app } = createApp(session, {
                archiveSession: async (sessionId: string) => { calls.push(sessionId) }
            })

            const response = await app.request('/api/sessions/session-1/archive', { method: 'POST' })

            expect(response.status).toBe(200)
            expect(calls).toEqual(['session-1'])
            expect(await response.json()).toEqual({ ok: true })
        })

        // tiann/hapi#1820: 'idle' is a live lifecycle. Once a keepalive-only
        // session finally loses its socket it must stay archivable, exactly
        // like a stale 'running' row — comparing against the 'running'
        // literal here would strand it behind a 409.
        it.each(['idle', 'parked'])('archives an inactive %s session from Idle', async (lifecycleState) => {
            const calls: string[] = []
            const session = createSession({
                active: false,
                metadata: {
                    path: '/tmp/project',
                    host: 'localhost',
                    flavor: 'cursor',
                    lifecycleState
                }
            })
            const { app } = createApp(session, {
                archiveSession: async (sessionId: string) => { calls.push(sessionId) }
            })

            const response = await app.request('/api/sessions/session-1/archive', { method: 'POST' })

            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ ok: true })
            expect(calls).toEqual(['session-1'])
        })

        it('returns 2xx and skips archiveSession when the row is already archived (idempotent)', async () => {
            let called = false
            const stoppedCalls: string[] = []
            const session = createSession({
                active: false,
                metadata: {
                    path: '/tmp/project',
                    host: 'localhost',
                    flavor: 'codex',
                    lifecycleState: 'archived',
                    archivedBy: 'cli',
                    archiveReason: 'User terminated'
                }
            })
            const { app } = createApp(session, {
                archiveSession: async () => { called = true },
                markSessionExplicitlyStopped: (sessionId) => { stoppedCalls.push(sessionId) }
            })

            const response = await app.request('/api/sessions/session-1/archive', { method: 'POST' })

            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ ok: true, alreadyArchived: true })
            expect(called).toBe(false)
            expect(stoppedCalls).toEqual(['session-1'])
        })

        it('returns 2xx when the active session\'s CLI is gone — engine.archiveSession swallows the missing-RPC error', async () => {
            // Pre-fix this returned 500 because rpcGateway.killSession threw
            // 'RPC handler not registered'. Post-fix the engine narrows on
            // RpcTargetMissingError and still flips lifecycle to archived.
            const session = createSession({ active: true })
            const { app } = createApp(session, {
                archiveSession: async () => {
                    // Simulates the post-fix behavior: engine catches the
                    // RpcTargetMissingError, calls markSessionArchivedFromHub,
                    // and returns normally.
                }
            })

            const response = await app.request('/api/sessions/session-1/archive', { method: 'POST' })

            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ ok: true })
        })

        it('still surfaces a 5xx for non-RPC errors (e.g. DB write failure)', async () => {
            const session = createSession({ active: true })
            const { app } = createApp(session, {
                archiveSession: async () => {
                    throw new Error('DB write failed')
                }
            })

            const response = await app.request('/api/sessions/session-1/archive', { method: 'POST' })
            expect(response.status).toBe(500)
        })

        it('returns a recoverable error when process termination cannot be confirmed', async () => {
            const { app } = createApp(createSession({ active: true }), {
                archiveSession: async () => { throw new SessionStopUnconfirmedError('Reconnect the runner and retry.') }
            })
            const response = await app.request('/api/sessions/session-1/archive', { method: 'POST' })
            expect(response.status).toBe(409)
            expect(await response.json()).toEqual({ error: 'Reconnect the runner and retry.', code: 'stop_unconfirmed' })
        })

        it('returns 404 when the session id is unknown', async () => {
            const session = createSession()
            const { app } = createApp(session, { sessionExists: false })

            const response = await app.request('/api/sessions/missing-id/archive', { method: 'POST' })

            expect(response.status).toBe(404)
            expect(await response.json()).toEqual({ error: 'Session not found' })
        })

        it('returns 409 for an inactive non-archived row whose lifecycle is not running', async () => {
            let called = false
            const session = createSession({ active: false })
            const { app } = createApp(session, {
                archiveSession: async () => { called = true }
            })

            const response = await app.request('/api/sessions/session-1/archive', { method: 'POST' })

            expect(response.status).toBe(409)
            expect(await response.json()).toEqual({ error: 'Session is inactive' })
            expect(called).toBe(false)
        })

        it('returns 2xx for an inactive split-brain row still marked lifecycleState=running', async () => {
            const calls: string[] = []
            const session = createSession({
                active: false,
                metadata: {
                    path: '/tmp/project',
                    host: 'localhost',
                    flavor: 'codex',
                    lifecycleState: 'running'
                }
            })
            const { app } = createApp(session, {
                archiveSession: async (sessionId: string) => { calls.push(sessionId) }
            })

            const response = await app.request('/api/sessions/session-1/archive', { method: 'POST' })

            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ ok: true })
            expect(calls).toEqual(['session-1'])
        })
    })

    describe('POST /sessions/:id/park', () => {
        it('parks an active session via engine.parkSession', async () => {
            const calls: string[] = []
            const session = createSession({ active: true })
            const { app } = createApp(session, {
                parkSession: async (sessionId: string) => { calls.push(sessionId) }
            })

            const response = await app.request('/api/sessions/session-1/park', { method: 'POST' })

            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ ok: true })
            expect(calls).toEqual(['session-1'])
        })

        it.each([
            { thinking: true },
            { backgroundTaskCount: 1 },
            { agentState: { requests: { q: { tool: 'AskUserQuestion', arguments: {}, createdAt: 1 } } } },
            { agentState: { codexAsyncQuestions: { q: { tool: 'request_user_input_async', arguments: {}, createdAt: 1 } } } },
        ])('rejects busy sessions without calling park: %j', async patch => {
            let called = false
            const { app } = createApp(createSession(patch), { parkSession: async () => { called = true } })
            const response = await app.request('/api/sessions/session-1/park', { method: 'POST' })
            expect(response.status).toBe(409)
            expect(await response.json()).toMatchObject({ code: 'session_busy' })
            expect(called).toBe(false)
        })

        it('returns 409 for an inactive session', async () => {
            let called = false
            const session = createSession({ active: false })
            const { app } = createApp(session, {
                parkSession: async () => { called = true }
            })

            const response = await app.request('/api/sessions/session-1/park', { method: 'POST' })

            expect(response.status).toBe(409)
            expect(called).toBe(false)
        })
    })

    it('dispatches an archived source fork to the engine without requiring an active CLI', async () => {
        const source = createSession({ active: false, metadata: { path: '/work', host: 'test', flavor: 'codex', lifecycleState: 'archived' } })
        const calls: unknown[][] = []
        const { app } = createApp(source, { forkConversation: async (...args) => {
            calls.push(args)
            return { type: 'success', sessionId: 'new-child' }
        } })
        const response = await app.request('/api/sessions/session-1/fork', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messageLocalId: 'boundary' })
        })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ sessionId: 'new-child' })
        expect(calls[0]?.[0]).toBe('session-1')
        expect(calls[0]?.[2]).toBe('boundary')
    })

    it('forks via POST /sessions/:id/fork and returns the child session id', async () => {
        const calls: Array<{ sessionId: string; namespace: string; messageLocalId?: string }> = []
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'codex',
                capabilities: { conversationHistory: { forkCurrent: true } }
            }
        })
        const { app } = createApp(session, {
            forkConversation: async (sessionId, namespace, messageLocalId) => {
                calls.push({ sessionId, namespace, messageLocalId })
                return { type: 'success', sessionId: 'forked-child' }
            }
        })

        const response = await app.request('/api/sessions/session-1/fork', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({})
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ sessionId: 'forked-child' })
        expect(calls).toEqual([{ sessionId: 'session-1', namespace: 'default', messageLocalId: undefined }])
    })

    it('answers fork previews via POST /sessions/:id/fork-preview', async () => {
        const calls: Array<{ sessionId: string; namespace: string; intent: string; messageLocalId?: string }> = []
        const session = createSession({
            metadata: {
                path: '/tmp/project', host: 'localhost', flavor: 'codex',
                capabilities: { conversationHistory: { forkCurrent: true } }
            }
        })
        const preview = {
            mode: 'current' as const,
            boundary: { v: 1 as const, mode: 'current' as const, epoch: 3, tailSeq: 7 },
            keptTail: [{ id: 'm1', seq: 7, localId: 'u2', content: {}, createdAt: 1, invokedAt: 1 }],
            excluded: [],
            counts: { kept: 1, excluded: 0 }
        }
        const { app } = createApp(session, {
            forkPreview: async (sessionId, namespace, intent, messageLocalId) => {
                calls.push({ sessionId, namespace, intent, messageLocalId })
                return { type: 'success', preview }
            }
        })

        const response = await app.request('/api/sessions/session-1/fork-preview', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ intent: 'current' })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(preview)
        expect(calls).toEqual([{ sessionId: 'session-1', namespace: 'default', intent: 'current', messageLocalId: undefined }])
    })

    it('returns 409 with the guard message when the preview is refused', async () => {
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'codex', capabilities: {} }
        })
        const { app } = createApp(session, {
            forkPreview: async () => ({ type: 'error', message: 'Session is busy' })
        })
        const response = await app.request('/api/sessions/session-1/fork-preview', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ intent: 'current' })
        })
        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({ error: 'Session is busy' })
    })

    it('rejects fork previews with an invalid body', async () => {
        const { app } = createApp(createSession())
        const response = await app.request('/api/sessions/session-1/fork-preview', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ intent: 'message' })
        })
        expect(response.status).toBe(400)
    })

    it('passes the confirm boundary to the engine and returns boundary_moved as a coded 409', async () => {
        const calls: unknown[][] = []
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'codex', capabilities: { conversationHistory: { forkCurrent: true } } }
        })
        const boundary = { v: 1, mode: 'current', epoch: 3, tailSeq: 7 }
        const { app } = createApp(session, {
            forkConversation: async (...args) => {
                calls.push(args)
                return { type: 'error', message: 'New conversation rows appeared since the preview', code: 'boundary_moved' }
            }
        })
        const response = await app.request('/api/sessions/session-1/fork', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ boundary })
        })
        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'New conversation rows appeared since the preview',
            code: 'boundary_moved'
        })
        expect(calls[0]?.[4]).toEqual(boundary)
    })

    it('passes the rewind boundary to the engine and returns boundary_moved as a coded 409', async () => {
        const calls: unknown[][] = []
        const session = createSession({
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'codex', capabilities: { conversationHistory: { rewindToMessage: true } } }
        })
        const boundary = { v: 1, mode: 'rewind', messageLocalId: 'u2', epoch: 3, tailSeq: 7, sourceActive: true }
        const { app } = createApp(session, {
            rewindConversation: async (...args) => {
                calls.push(args)
                return { type: 'error', message: 'New conversation rows appeared since the preview', code: 'boundary_moved' }
            }
        })
        const response = await app.request('/api/sessions/session-1/rewind', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ messageLocalId: 'u2', boundary })
        })
        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'New conversation rows appeared since the preview',
            code: 'boundary_moved',
            hydrateFailed: false
        })
        expect(calls[0]?.[3]).toEqual(boundary)
    })

    it('lets a rewind confirm with a boundary token reach the engine on an inactive source', async () => {
        const calls: unknown[][] = []
        const session = createSession({
            active: false,
            metadata: { path: '/tmp/project', host: 'localhost', flavor: 'codex', capabilities: { conversationHistory: { rewindToMessage: true } } }
        })
        const boundary = { v: 1, mode: 'rewind', messageLocalId: 'u2', epoch: 3, tailSeq: 7, sourceActive: true }
        const { app } = createApp(session, {
            rewindConversation: async (...args) => {
                calls.push(args)
                return { type: 'error', message: 'The source session stopped running since the preview', code: 'boundary_moved' }
            }
        })
        const response = await app.request('/api/sessions/session-1/rewind', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ messageLocalId: 'u2', boundary })
        })
        // Every rewind token is minted on an active source, so an inactive
        // confirm is a moved boundary: the engine must re-check it instead of
        // the route short-circuiting with session_inactive.
        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'The source session stopped running since the preview',
            code: 'boundary_moved',
            hydrateFailed: false
        })
        expect(calls[0]?.[3]).toEqual(boundary)
    })

    it('keeps the session_inactive 409 for a legacy rewind without a boundary token', async () => {
        const calls: unknown[][] = []
        const session = createSession({ active: false })
        const { app } = createApp(session, {
            rewindConversation: async (...args) => {
                calls.push(args)
                return { type: 'success' }
            }
        })
        const response = await app.request('/api/sessions/session-1/rewind', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ messageLocalId: 'u2' })
        })
        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({ error: 'Session is inactive', code: 'session_inactive' })
        expect(calls).toEqual([])
    })

    it('rewinds via POST /sessions/:id/rewind', async () => {
        const calls: Array<{ sessionId: string; messageLocalId: string }> = []
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'codex',
                capabilities: { conversationHistory: { rewindToMessage: true } }
            }
        })
        const { app } = createApp(session, {
            rewindConversation: async (sessionId, _namespace, messageLocalId) => {
                calls.push({ sessionId, messageLocalId })
                return { type: 'success' }
            }
        })

        const response = await app.request('/api/sessions/session-1/rewind', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ messageLocalId: 'local-2' })
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ success: true })
        expect(calls).toEqual([{ sessionId: 'session-1', messageLocalId: 'local-2' }])
    })

    it('returns a structured ambiguous-boundary code for deterministic rewind rejection', async () => {
        const session = createSession({
            metadata: {
                path: '/tmp/project',
                host: 'localhost',
                flavor: 'codex',
                capabilities: { conversationHistory: { rewindToMessage: true } }
            }
        })
        const { app } = createApp(session, {
            rewindConversation: async () => ({
                type: 'error',
                message: 'Rewind is unavailable for this Codex history',
                code: 'ambiguous_native_boundary_fork_safe'
            })
        })

        const response = await app.request('/api/sessions/session-1/rewind', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ messageLocalId: 'local-2' })
        })

        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({
            error: 'Rewind is unavailable for this Codex history',
            code: 'ambiguous_native_boundary_fork_safe',
            hydrateFailed: false
        })
    })

    it('rejects rewind without messageLocalId', async () => {
        const { app } = createApp(createSession())
        const response = await app.request('/api/sessions/session-1/rewind', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({})
        })
        expect(response.status).toBe(400)
    })

    it('honors optional limit on GET /sessions after sort', async () => {
        const sessions = [
            createSession({ id: 'older-active', active: true, updatedAt: 99, lastUserMessageAt: 10 }),
            createSession({ id: 'newer-active', active: true, updatedAt: 20, lastUserMessageAt: 20 }),
            createSession({ id: 'inactive', active: false, updatedAt: 30, lastUserMessageAt: 30 })
        ]
        const scheduledIds: string[][] = []
        const engine = {
            getSessionsByNamespace: () => sessions,
            getFutureScheduledMessageCounts: (ids: string[]) => {
                scheduledIds.push(ids)
                return new Map(ids.map((id) => [id, 0]))
            },
            getNextScheduledAtBySessionIds: (_ids: string[]) => new Map<string, number>(),
            getPrimaryAttachedJobsBySessionIds: () => new Map(),
            allocateAttachedJobVersion: () => Date.now(),
            resolveSessionAccess: () => ({ ok: false, reason: 'not-found' as const })
        } as unknown as Partial<SyncEngine>

        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/api', createSessionsRoutes(() => engine as SyncEngine))

        const limited = await app.request('/api/sessions?limit=2')
        expect(limited.status).toBe(200)
        const limitedBody = await limited.json() as { sessions: Array<{ id: string }> }
        expect(limitedBody.sessions.map((s) => s.id)).toEqual(['inactive', 'newer-active'])
        expect(scheduledIds.at(-1)).toEqual(['inactive', 'newer-active'])

        const unlimited = await app.request('/api/sessions')
        expect(unlimited.status).toBe(200)
        const unlimitedBody = await unlimited.json() as { sessions: Array<{ id: string }> }
        expect(unlimitedBody.sessions).toHaveLength(3)
    })

    it('carries the engine\'s hubGeneration on GET /sessions (#1717 cold-review round 29)', async () => {
        const engine = {
            getSessionsByNamespace: () => [],
            getFutureScheduledMessageCounts: () => new Map(),
            getNextScheduledAtBySessionIds: () => new Map<string, number>(),
            getPrimaryAttachedJobsBySessionIds: () => new Map(),
            allocateAttachedJobVersion: () => Date.now(),
            resolveSessionAccess: () => ({ ok: false, reason: 'not-found' as const }),
            hubGeneration: 'generation-under-test'
        } as unknown as Partial<SyncEngine>

        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/api', createSessionsRoutes(() => engine as SyncEngine))

        const response = await app.request('/api/sessions')
        expect(response.status).toBe(200)
        const body = await response.json() as { hubGeneration?: string }
        expect(body.hubGeneration).toBe('generation-under-test')
    })

    it('order=updatedAt truncates newest-first including inactive peers', async () => {
        const sessions = [
            createSession({ id: 'old-active', active: true, updatedAt: 10 }),
            createSession({ id: 'new-inactive', active: false, updatedAt: 50 }),
            createSession({ id: 'mid-active', active: true, updatedAt: 20 })
        ]
        const engine = {
            getSessionsByNamespace: () => sessions,
            getFutureScheduledMessageCounts: (ids: string[]) => new Map(ids.map((id) => [id, 0])),
            getNextScheduledAtBySessionIds: (_ids: string[]) => new Map<string, number>(),
            getPrimaryAttachedJobsBySessionIds: () => new Map(),
            allocateAttachedJobVersion: () => Date.now(),
            resolveSessionAccess: () => ({ ok: false, reason: 'not-found' as const })
        } as unknown as Partial<SyncEngine>

        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/api', createSessionsRoutes(() => engine as SyncEngine))

        const response = await app.request('/api/sessions?limit=1&order=updatedAt')
        expect(response.status).toBe(200)
        const body = await response.json() as { sessions: Array<{ id: string }> }
        expect(body.sessions.map((s) => s.id)).toEqual(['new-inactive'])
    })

    describe('POST /sessions/:id/model-error/acknowledge', () => {
        it('forwards eventId to the engine when body is valid', async () => {
            const calls: Array<[string, string]> = []
            const { app } = createApp(createSession(), {
                acknowledgeModelError: async (sessionId, eventId) => {
                    calls.push([sessionId, eventId])
                }
            })

            const response = await app.request('/api/sessions/session-1/model-error/acknowledge', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ eventId: 'evt-ack-1' })
            })

            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ ok: true })
            expect(calls).toEqual([['session-1', 'evt-ack-1']])
        })

        it('returns 400 when eventId is missing', async () => {
            let called = false
            const { app } = createApp(createSession(), {
                acknowledgeModelError: async () => { called = true }
            })

            const response = await app.request('/api/sessions/session-1/model-error/acknowledge', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({})
            })

            expect(response.status).toBe(400)
            expect(called).toBe(false)
        })

        it('returns 409 when the displayed error no longer matches', async () => {
            const { app } = createApp(createSession(), {
                acknowledgeModelError: async () => {
                    throw new Error('Model error changed; refresh before acknowledging.')
                }
            })

            const response = await app.request('/api/sessions/session-1/model-error/acknowledge', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ eventId: 'evt-stale' })
            })

            expect(response.status).toBe(409)
            expect(await response.json()).toEqual({
                error: 'Model error changed; refresh before acknowledging.'
            })
        })
    })

    describe('POST /sessions/:id/model-error/bridge', () => {
        it('returns 409 session_inactive when the session is not active', async () => {
            const { app } = createApp(createSession({
                active: false,
                metadata: { path: '/tmp/project', host: 'localhost', flavor: 'cursor' }
            }))

            const response = await app.request('/api/sessions/session-1/model-error/bridge', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ eventId: 'evt-1' })
            })

            expect(response.status).toBe(409)
            expect(await response.json()).toEqual({
                error: 'Session is inactive',
                code: 'session_inactive'
            })
        })

        it('returns 400 when eventId is missing', async () => {
            const { app } = createApp(createSession({
                metadata: { path: '/tmp/project', host: 'localhost', flavor: 'cursor' }
            }))

            const response = await app.request('/api/sessions/session-1/model-error/bridge', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({})
            })

            expect(response.status).toBe(400)
        })
    })

    describe('POST /sessions/:id/model-error/auto-bridge-setting', () => {
        it('rejects non-default namespaces with 403 and does not apply config', async () => {
            const { app, applySessionConfigCalls } = createApp(createSession({
                metadata: { path: '/tmp/project', host: 'localhost', flavor: 'cursor' }
            }), { namespace: 'tenant-a' })

            const response = await app.request('/api/sessions/session-1/model-error/auto-bridge-setting', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ enabled: true })
            })

            expect(response.status).toBe(403)
            expect(await response.json()).toEqual({
                error: 'Model error auto-bridge is only available to the hub owner'
            })
            expect(applySessionConfigCalls).toEqual([])
        })

        it('applies the setting for the default namespace', async () => {
            const { app, applySessionConfigCalls } = createApp(createSession({
                metadata: { path: '/tmp/project', host: 'localhost', flavor: 'cursor' }
            }))

            const response = await app.request('/api/sessions/session-1/model-error/auto-bridge-setting', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ enabled: true })
            })

            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ ok: true })
            expect(applySessionConfigCalls).toEqual([
                ['session-1', { autoBridgeTransientModelErrors: true }]
            ])
        })
    })

    it('active=true filters inactive sessions before limit truncation', async () => {
        const sessions = [
            createSession({ id: 'old-active', active: true, updatedAt: 10 }),
            createSession({ id: 'new-inactive', active: false, updatedAt: 50 }),
            createSession({ id: 'mid-active', active: true, updatedAt: 20 })
        ]
        const engine = {
            getSessionsByNamespace: () => sessions,
            getFutureScheduledMessageCounts: (ids: string[]) => new Map(ids.map((id) => [id, 0])),
            getNextScheduledAtBySessionIds: (_ids: string[]) => new Map<string, number>(),
            getPrimaryAttachedJobsBySessionIds: () => new Map(),
            allocateAttachedJobVersion: () => Date.now(),
            resolveSessionAccess: () => ({ ok: false, reason: 'not-found' as const })
        } as unknown as Partial<SyncEngine>

        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/api', createSessionsRoutes(() => engine as SyncEngine))

        const response = await app.request('/api/sessions?limit=1&order=updatedAt&active=true')
        expect(response.status).toBe(200)
        const body = await response.json() as { sessions: Array<{ id: string }> }
        expect(body.sessions.map((s) => s.id)).toEqual(['mid-active'])
    })

    it('only defers standalone history without activity in the initial view', async () => {
        const sessions = [
            createSession({ id: 'archived', active: false }),
            createSession({ id: 'live' }),
            createSession({ id: 'pinned', active: false, globalPinned: true }),
            createSession({ id: 'grouped', active: false }),
            createSession({ id: 'unread', active: false, contentRevision: 3 }),
            createSession({ id: 'scheduled', active: false }),
            createSession({ id: 'parked', active: false, metadata: { path: '/work', host: 'test', lifecycleState: 'parked' } }),
        ]
        const engine = {
            groups: { list: () => [{ members: [{ sessionId: 'grouped' }] }] },
            getSessionsByNamespace: () => sessions,
            getFutureScheduledMessageCounts: () => new Map([['scheduled', 1]]),
            getNextScheduledAtBySessionIds: () => new Map(),
            getPrimaryAttachedJobsBySessionIds: () => new Map(),
            allocateAttachedJobVersion: () => 1,
        } as unknown as SyncEngine
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => { c.set('namespace', 'default'); await next() })
        app.route('/api', createSessionsRoutes(() => engine))

        const initial = await (await app.request('/api/sessions?view=initial')).json() as { sessions: Session[]; historyDeferred?: boolean }
        expect(initial.historyDeferred).toBe(true)
        expect(initial.sessions.map(session => session.id).sort()).toEqual(['grouped', 'live', 'parked', 'pinned', 'scheduled', 'unread'])
        const full = await (await app.request('/api/sessions')).json() as typeof initial
        expect(full.historyDeferred).toBeUndefined()
        expect(full.sessions.map(session => session.id)).toContain('archived')
    })

    it('defers read history on multiple machines and keeps a history-only machine selectable', async () => {
        const main = { path: '/work', host: 'main', machineId: 'main' }
        const remote = { path: '/work', host: 'remote', machineId: 'remote', lifecycleState: 'archived' as const }
        const sessions = [
            createSession({ id: 'working', active: true, thinking: true, metadata: main }),
            createSession({ id: 'active', active: true, metadata: main }),
            createSession({ id: 'main-history', active: false, hasConversationContent: true, metadata: main }),
            createSession({ id: 'remote-new', active: false, updatedAt: 20, lastUserMessageAt: 20, hasConversationContent: true, metadata: remote }),
            createSession({ id: 'remote-old', active: false, updatedAt: 10, lastUserMessageAt: 10, hasConversationContent: true, metadata: remote }),
        ]
        const engine = {
            groups: { list: () => [] },
            getSessionsByNamespace: () => sessions,
            getFutureScheduledMessageCounts: () => new Map(),
            getNextScheduledAtBySessionIds: () => new Map(),
            getPrimaryAttachedJobsBySessionIds: () => new Map(),
            allocateAttachedJobVersion: () => 1,
        } as unknown as SyncEngine
        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => { c.set('namespace', 'default'); await next() })
        app.route('/api', createSessionsRoutes(() => engine))

        const initial = await (await app.request('/api/sessions?view=initial')).json() as { sessions: Session[]; historyDeferred?: boolean }
        expect(initial.historyDeferred).toBe(true)
        expect(initial.sessions.map(session => session.id).sort()).toEqual(['active', 'remote-new', 'working'])
        const full = await (await app.request('/api/sessions')).json() as typeof initial
        expect(full.historyDeferred).toBeUndefined()
        expect(full.sessions).toHaveLength(5)
    })

    it('allocates attachedJob watermark before reading jobs (SSE race)', async () => {
        const session = createSession({ id: 'session-watermark' })
        const callOrder: string[] = []
        let watermark = 0
        const runningJob = {
            key: 'beets',
            label: 'beets',
            status: 'running' as const,
            remaining: 3,
            heartbeatAt: 1,
            startedAt: 1,
            updatedAt: 1
        }
        let primary: typeof runningJob | null = runningJob
        const engine = {
            getSessionsByNamespace: () => [session],
            getFutureScheduledMessageCounts: (ids: string[]) => new Map(ids.map((id) => [id, 0])),
            getNextScheduledAtBySessionIds: (_ids: string[]) => new Map<string, number>(),
            allocateAttachedJobVersion: (id: string) => {
                expect(id).toBe(session.id)
                callOrder.push('allocate')
                watermark += 1
                return watermark
            },
            getPrimaryAttachedJobsBySessionIds: (ids: string[]) => {
                callOrder.push('read')
                // Concurrent terminal mutation in the old read→allocate gap:
                // SSE would allocate the next watermark with the cleared job.
                primary = null
                watermark += 1
                return new Map(ids.map((id) => [id, primary]))
            },
            resolveSessionAccess: () => ({ ok: true as const, sessionId: session.id, session })
        } as unknown as Partial<SyncEngine>

        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/api', createSessionsRoutes(() => engine as SyncEngine))

        const response = await app.request('/api/sessions')
        expect(response.status).toBe(200)
        expect(callOrder).toEqual(['allocate', 'read'])
        const body = await response.json() as {
            sessions: Array<{ id: string; attachedJob: unknown; attachedJobUpdatedAt: number }>
        }
        const row = body.sessions.find((s) => s.id === session.id)
        expect(row?.attachedJobUpdatedAt).toBe(1)
        // Snapshot watermark must stay behind the concurrent SSE emit so useSSE applies it.
        expect(row?.attachedJobUpdatedAt).toBeLessThan(watermark)
    })

    const postSessionSearch = (
        app: Hono<WebAppEnv>,
        body: Record<string, unknown>
    ) => app.request('/api/sessions/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    })

    it('POST /sessions/search ranks exact session id above a title that mentions it', async () => {
        const targetId = '08461427-9b0e-48c2-82cc-cbb5fad1c148'
        const sessions = [
            createSession({
                id: 'mention-peer',
                active: true,
                updatedAt: 1000,
                metadata: {
                    name: `Ping ${targetId} next`,
                    path: '/tmp/mention',
                    host: 'localhost',
                    flavor: 'claude',
                    claudeSessionId: 'claude-mention'
                }
            }),
            createSession({
                id: targetId,
                active: false,
                updatedAt: 10,
                metadata: {
                    name: 'quiet target',
                    path: '/tmp/target',
                    host: 'localhost',
                    flavor: 'codex',
                    codexSessionId: 'cx-target'
                }
            })
        ]
        const engine = {
            getSessionsByNamespace: () => sessions,
            getFutureScheduledMessageCounts: (ids: string[]) => new Map(ids.map((id) => [id, 0])),
            getNextScheduledAtBySessionIds: (_ids: string[]) => new Map<string, number>(),
            resolveSessionAccess: () => ({ ok: false, reason: 'not-found' as const })
        } as unknown as Partial<SyncEngine>

        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/api', createSessionsRoutes(() => engine as SyncEngine))

        const response = await postSessionSearch(app, { q: targetId, limit: 1 })
        expect(response.status).toBe(200)
        const body = await response.json() as { sessions: Array<{ id: string }> }
        expect(body.sessions.map((s) => s.id)).toEqual([targetId])
    })

    it('POST /sessions/search matches name/path/agentSessionId beyond recency order', async () => {
        const sessions = [
            createSession({
                id: 'hot-unrelated',
                active: true,
                updatedAt: 1000,
                metadata: { name: 'busy peer', path: '/tmp/a', host: 'localhost', flavor: 'codex', codexSessionId: 'cx-hot' }
            }),
            createSession({
                id: 'quiet-hetzner',
                active: false,
                updatedAt: 10,
                metadata: {
                    name: 'Arthur Scout deploy (hetzner)',
                    path: '/tmp/old',
                    host: 'localhost',
                    flavor: 'cursor',
                    cursorSessionId: 'cur-quiet'
                }
            }),
            createSession({
                id: 'path-hit',
                active: false,
                updatedAt: 20,
                metadata: {
                    name: 'other',
                    path: '/work/coding/hetzner-box',
                    host: 'localhost',
                    flavor: 'cursor',
                    cursorSessionId: 'cur-path'
                }
            })
        ]
        const engine = {
            getSessionsByNamespace: () => sessions,
            getFutureScheduledMessageCounts: (ids: string[]) => new Map(ids.map((id) => [id, 0])),
            getNextScheduledAtBySessionIds: (_ids: string[]) => new Map<string, number>(),
            resolveSessionAccess: () => ({ ok: false, reason: 'not-found' as const })
        } as unknown as Partial<SyncEngine>

        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/api', createSessionsRoutes(() => engine as SyncEngine))

        const missing = await postSessionSearch(app, {})
        expect(missing.status).toBe(400)

        const response = await postSessionSearch(app, { q: 'hetzner', limit: 10 })
        expect(response.status).toBe(200)
        const body = await response.json() as { sessions: Array<{ id: string }>; q: string }
        expect(body.q).toBe('hetzner')
        // Name match ranks above path; quiet session still found despite low updatedAt.
        expect(body.sessions.map((s) => s.id)).toEqual(['quiet-hetzner', 'path-hit'])
        expect(body.sessions.map((s) => s.id)).not.toContain('hot-unrelated')
    })

    it('POST /sessions/search matches summary.text when name is unset', async () => {
        const sessions = [
            createSession({
                id: 'summary-title-only',
                active: false,
                updatedAt: 5,
                metadata: {
                    path: '/tmp/quiet-project',
                    host: 'localhost',
                    flavor: 'claude',
                    claudeSessionId: 'claude-quiet',
                    summary: { text: 'Arthur Scout deploy (hetzner)', updatedAt: 5 }
                }
            })
        ]
        const engine = {
            getSessionsByNamespace: () => sessions,
            getFutureScheduledMessageCounts: (ids: string[]) => new Map(ids.map((id) => [id, 0])),
            getNextScheduledAtBySessionIds: (_ids: string[]) => new Map<string, number>(),
            resolveSessionAccess: () => ({ ok: false, reason: 'not-found' as const })
        } as unknown as Partial<SyncEngine>

        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/api', createSessionsRoutes(() => engine as SyncEngine))

        const response = await postSessionSearch(app, { q: 'hetzner' })
        expect(response.status).toBe(200)
        const body = await response.json() as { sessions: Array<{ id: string }> }
        expect(body.sessions.map((s) => s.id)).toEqual(['summary-title-only'])
    })

    it('POST /sessions/search matches promptTitle when name and summary are unset', async () => {
        const sessions = [
            createSession({
                id: 'prompt-title-only',
                active: false,
                updatedAt: 5,
                metadata: {
                    path: '/tmp/quiet-project',
                    host: 'localhost',
                    flavor: 'claude',
                    claudeSessionId: 'claude-prompt',
                    promptTitle: 'Arthur Scout deploy (hetzner)'
                }
            })
        ]
        const engine = {
            getSessionsByNamespace: () => sessions,
            getFutureScheduledMessageCounts: (ids: string[]) => new Map(ids.map((id) => [id, 0])),
            getNextScheduledAtBySessionIds: (_ids: string[]) => new Map<string, number>(),
            resolveSessionAccess: () => ({ ok: false, reason: 'not-found' as const })
        } as unknown as Partial<SyncEngine>

        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/api', createSessionsRoutes(() => engine as SyncEngine))

        const response = await postSessionSearch(app, { q: 'hetzner' })
        expect(response.status).toBe(200)
        const body = await response.json() as { sessions: Array<{ id: string }> }
        expect(body.sessions.map((s) => s.id)).toEqual(['prompt-title-only'])
    })

    it('POST /sessions/search honors peerListFetchLimit padding above MCP page size 100', async () => {
        const sessions = Array.from({ length: 105 }, (_, i) => createSession({
            id: `match-${String(i).padStart(3, '0')}`,
            active: false,
            updatedAt: 1000 - i,
            metadata: {
                name: `hetzner peer ${i}`,
                path: `/tmp/p${i}`,
                host: 'localhost',
                flavor: 'codex',
                codexSessionId: `cx-${i}`
            }
        }))
        const engine = {
            getSessionsByNamespace: () => sessions,
            getFutureScheduledMessageCounts: (ids: string[]) => new Map(ids.map((id) => [id, 0])),
            getNextScheduledAtBySessionIds: (_ids: string[]) => new Map<string, number>(),
            resolveSessionAccess: () => ({ ok: false, reason: 'not-found' as const })
        } as unknown as Partial<SyncEngine>

        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/api', createSessionsRoutes(() => engine as SyncEngine))

        // peerListFetchLimit(100, { excludeCaller: true }) === 102
        const response = await postSessionSearch(app, { q: 'hetzner', limit: 102 })
        expect(response.status).toBe(200)
        const body = await response.json() as { sessions: Array<{ id: string }> }
        expect(body.sessions).toHaveLength(102)
        // Still clamps to hub max 500 (not the old MCP page cap of 100).
        const capped = await postSessionSearch(app, { q: 'hetzner', limit: 1000 })
        const cappedBody = await capped.json() as { sessions: Array<{ id: string }> }
        expect(cappedBody.sessions).toHaveLength(105)
    })

    it('POST /sessions/search is not captured by /sessions/:id', async () => {
        const engine = {
            getSessionsByNamespace: () => [],
            getFutureScheduledMessageCounts: () => new Map(),
            getNextScheduledAtBySessionIds: () => new Map(),
            resolveSessionAccess: () => ({ ok: false, reason: 'not-found' as const })
        } as unknown as Partial<SyncEngine>

        const app = new Hono<WebAppEnv>()
        app.use('*', async (c, next) => {
            c.set('namespace', 'default')
            await next()
        })
        app.route('/api', createSessionsRoutes(() => engine as SyncEngine))

        const response = await postSessionSearch(app, { q: 'anything' })
        expect(response.status).toBe(200)
        const body = await response.json() as { sessions: unknown[] }
        expect(body.sessions).toEqual([])
    })

})

describe('per-flavor model and effort config gates', () => {
    type ConfigOp = 'model' | 'modelReasoningEffort' | 'effort'
    type SessionState = 'remote' | 'local' | 'local-shared' | 'shared' | 'inactive'
    type Expected = { status: number; error?: string }

    const ROUTES: Record<ConfigOp, string> = {
        model: '/model',
        modelReasoningEffort: '/model-reasoning-effort',
        effort: '/effort'
    }
    const BODIES: Record<ConfigOp, Record<string, unknown>> = {
        model: { model: 'test-model' },
        modelReasoningEffort: { modelReasoningEffort: 'high' },
        effort: { effort: 'high' }
    }
    const FLAVORS = [
        'agy', 'claude', 'codex', 'dsh', 'copilot', 'cursor',
        'gemini', 'grok', 'kimi', 'opencode', 'pi', 'unknown', null
    ] as const
    const MODEL_CHANGE = new Set<string | null>([
        'agy', 'claude', 'codex', 'dsh', 'copilot', 'cursor', 'gemini', 'grok', 'kimi', 'opencode', 'pi', null
    ])
    const EFFORT = new Set<string | null>([
        'agy', 'claude', 'copilot', 'grok', 'kimi', 'pi', null
    ])
    const MRE = new Set<string | null>(['codex', 'opencode', 'dsh'])
    const MODEL_LOCAL_MESSAGES: Record<string, string> = {
        codex: 'Model selection can only be changed for remote Codex sessions',
        cursor: 'Model selection can only be changed for remote Cursor sessions',
        grok: 'Model selection can only be changed for remote Grok sessions',
        claude: 'Model selection can only be changed for remote Claude sessions',
        kimi: 'Model selection can only be changed for remote Kimi sessions',
        opencode: 'Model selection can only be changed for remote OpenCode sessions',
        copilot: 'Model selection can only be changed for remote Copilot sessions'
    }
    const EFFORT_LOCAL_MESSAGES: Record<string, string> = {
        claude: 'Effort can only be changed for remote Claude sessions',
        kimi: 'Effort can only be changed for remote Kimi sessions',
        copilot: 'Effort can only be changed for remote Copilot sessions',
        grok: 'Effort can only be changed for remote Grok sessions'
    }

    function expected(flavor: string | null, op: ConfigOp, state: SessionState): Expected {
        if (state === 'inactive') return { status: 409, error: 'Session is inactive' }
        const local = state === 'local'
        if (op === 'model') {
            if (!MODEL_CHANGE.has(flavor)) return { status: 400, error: 'Model selection is not supported for this session' }
            // A session without a flavor is treated as Claude, so the Claude gate applies.
            const message = local ? MODEL_LOCAL_MESSAGES[flavor ?? 'claude'] : undefined
            return message ? { status: 409, error: message } : { status: 200 }
        }
        if (op === 'modelReasoningEffort') {
            if (!MRE.has(flavor)) return { status: 400, error: 'Model reasoning effort is only supported for Codex, OpenCode, and DSH sessions' }
            return local
                ? { status: 409, error: 'Model reasoning effort can only be changed for remote sessions' }
                : { status: 200 }
        }
        if (!EFFORT.has(flavor)) return { status: 400, error: 'Effort selection is not supported for this session type' }
        const effortMessage = local ? EFFORT_LOCAL_MESSAGES[flavor ?? 'claude'] : undefined
        return effortMessage ? { status: 409, error: effortMessage } : { status: 200 }
    }

    function makeSession(flavor: string | null, state: SessionState): Session {
        const controlledByUser = state === 'local' || state === 'local-shared'
        const concurrentClients = state === 'local-shared' || state === 'shared'
        return createSession({
            active: state !== 'inactive',
            metadata: { path: '/tmp/project', host: 'localhost', flavor },
            agentState: { controlledByUser, requests: {}, completedRequests: {} },
            ...(concurrentClients ? { metadata: { path: '/tmp/project', host: 'localhost', flavor, capabilities: { concurrentClients: true } } } : {})
        })
    }

    for (const op of ['model', 'modelReasoningEffort', 'effort'] as const) {
        for (const state of ['remote', 'local', 'local-shared', 'shared', 'inactive'] as const) {
            it(`${op} / ${state}: pins status, message and apply call for every flavor`, async () => {
                for (const flavor of FLAVORS) {
                    const { app, applySessionConfigCalls } = createApp(makeSession(flavor, state))
                    const response = await app.request(`/api/sessions/session-1${ROUTES[op]}`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify(BODIES[op])
                    })
                    const want = expected(flavor, op, state)
                    expect(response.status, `${op} flavor=${flavor} state=${state}`).toBe(want.status)
                    const body = await response.json() as { error?: string; code?: string }
                    if (want.error) expect(body.error, `${op} flavor=${flavor} state=${state}`).toBe(want.error)
                    expect(applySessionConfigCalls, `${op} flavor=${flavor} state=${state}`).toEqual(
                        want.status === 200 ? [['session-1', BODIES[op]]] : []
                    )
                }
            })
        }
    }
})
