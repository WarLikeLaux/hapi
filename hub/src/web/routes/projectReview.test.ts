import { afterEach, describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import { Server } from 'socket.io'
import { CURRENT_MACHINE_CAPABILITIES, type ProjectReview, type ProjectReviewResult } from '@hapi/protocol'
import { Store } from '../../store'
import { RpcRegistry } from '../../socket/rpcRegistry'
import { SyncEngine } from '../../sync/syncEngine'
import { RpcGateway } from '../../sync/rpcGateway'
import type { WebAppEnv } from '../middleware/auth'
import { createProjectReviewRoutes } from './projectReview'

const cleanup: Array<() => void> = []
afterEach(() => { for (const close of cleanup.splice(0)) close() })

function setup(fail: string[] = [], capabilities: string[] = [...CURRENT_MACHINE_CAPABILITIES]) {
    const store = new Store(':memory:')
    store.modelPreferences.save('owner', { agent: 'codex', modelId: 'judge-model', pinned: true, alias: null })
    const engine = new SyncEngine(store, new Server(), new RpcRegistry(), { broadcast() {} } as never)
    cleanup.push(() => { engine.stop(); store.close() })
    engine.getOrCreateMachine('machine', { platform: 'linux', host: 'local', happyCliVersion: '1', capabilities }, null, 'owner')
    engine.handleMachineAlive({ machineId: 'machine', time: Date.now() })
    const metadata = { machineId: 'machine', host: 'local', path: '/workspace/other-project' }
    const source = engine.getOrCreateSession('source', metadata, null, 'owner')
    const agents = ['codex', 'claude', 'opencode'] as const
    engine.getAgentAvailability = async () => ({ agents: agents.map(agent => ({ agent, available: true })) })
    const calls: Array<{ agent: string; model?: string; modelReasoningEffort?: string; serviceTier?: string; directory: string; disablePeerTools?: boolean }> = []
    const gateway = (engine as unknown as { rpcGateway: RpcGateway }).rpcGateway
    Object.assign(gateway, {
        machineRpc: async (_machine: string, _method: string, input: typeof calls[number] & { reservedSessionId: string }) => {
            calls.push(input)
            if (fail.includes(input.agent)) return { type: 'error', errorMessage: 'Failed', childStarted: false }
            const id = input.reservedSessionId
            engine.adoptPreallocatedSession(id, 'test-' + id, { ...metadata, flavor: input.agent }, null, 'owner')
            return { type: 'success', sessionId: id }
        },
    })
    const app = new Hono<WebAppEnv>()
    app.use('*', async (c, next) => { c.set('namespace', c.req.header('x-namespace') ?? 'owner'); await next() })
    app.route('/api', createProjectReviewRoutes(() => engine, store))
    const input: ProjectReview = {
        requestId: crypto.randomUUID(), scope: 'task',
        prompt: 'Сверь время ответа', language: 'ru', judge: { agent: 'codex', model: 'judge-model', modelReasoningEffort: 'high', serviceTier: 'fast' },
        reviewers: [{ agent: 'claude' }, { agent: 'opencode', model: 'provider/model' }, { agent: 'codex' }],
    }
    const request = (settings: unknown = input, namespace = 'owner') => app.request('/api/sessions/' + source.id + '/project-review', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-namespace': namespace }, body: JSON.stringify(settings),
    })
    const run = async (settings?: unknown) => {
        const response = await request(settings)
        const result = await response.json() as ProjectReviewResult
        expect(response.status, JSON.stringify(result)).toBe(200)
        return result
    }
    return { app, engine, store, source, calls, request, input, run }
}

describe('project review', () => {
    it('creates one durable group, isolates reviewers and sends only the judge a task and roster', async () => {
        const { run, input, calls, source, store, request, engine } = setup()
        const [result, duplicate] = await Promise.all([run(), run()])
        expect(duplicate).toEqual(result)
        expect(await run()).toEqual(result)
        expect(result.started).toBe(true)
        expect(calls.map(call => call.disablePeerTools)).toEqual([undefined, true, true, true])
        expect(calls[0]).toMatchObject({ modelReasoningEffort: 'high', serviceTier: 'fast' })
        expect(calls.map(call => call.model)).toEqual(['judge-model', undefined, 'provider/model', undefined])
        expect(calls.every(call => call.directory === source.metadata?.path)).toBe(true)
        const members = engine.groups.get('owner', result.groupId)!.members
        expect(members).toHaveLength(4)
        expect(members[0].sessionId).toBe(result.judgeId!)
        const messages = store.messages.getAllMessages(result.judgeId!)
        expect(messages).toHaveLength(1)
        const brief = JSON.stringify(messages[0].content)
        for (const text of [input.prompt, source.id, 'Сохрани все вопросы',
            'ping_peer', 'replyVia', 'двух разных экспертов', 'нет голоса', 'Скрывай авторство']) expect(brief).toContain(text)
        for (const { sessionId } of members.slice(1)) {
            expect(brief).toContain(sessionId)
            expect(engine.getSession(sessionId)?.metadata).toMatchObject({ reviewRole: 'reviewer', muted: true, nameLock: 'agent' })
            expect(store.messages.getAllMessages(sessionId)).toHaveLength(0)
        }
        expect(store.messages.getAllMessages(source.id)).toHaveLength(0)
        expect((await request({ ...input, prompt: 'Changed' })).status).toBe(409)
        expect(calls).toHaveLength(4)
    })

    it('keeps the original group intact and creates an independent group for each new request', async () => {
        const { run, input, source, store } = setup()
        const original = store.groups.create('owner', 'Project')!
        store.groups.add('owner', original.id, source.id)
        const before = store.groups.get('owner', original.id)
        const first = await run()
        const second = await run({ ...input, requestId: crypto.randomUUID() })
        expect(new Set([original.id, first.groupId, second.groupId]).size).toBe(3)
        expect(store.groups.get('owner', original.id)).toEqual(before)
        const members = [first, second].flatMap(review => {
            const ids = store.groups.get('owner', review.groupId)!.members.map(member => member.sessionId)
            expect(ids[0]).toBe(review.judgeId!)
            expect(ids).not.toContain(source.id)
            return ids
        })
        expect(new Set(members).size).toBe(2 * (1 + input.reviewers.length))
    })

    it('sends language instructions for the judge and all expert assignments', async () => {
        for (const language of ['ru', 'en'] as const) {
            const { run, input, store } = setup()
            const result = await run({ ...input, language })
            const text = JSON.stringify(store.messages.getAllMessages(result.judgeId!)[0].content)
            expect(text).toContain(language === 'ru' ? 'итоговый отчёт по-русски' : 'final report in English')
            expect(text.split(language === 'ru' ? 'Отвечай по-русски' : 'Reply in English')).toHaveLength(4)
            expect(text).toContain(language === 'ru' ? 'Шаблон слепой проверки' : 'Blind verification template')
            expect(text).toContain(language === 'ru' ? 'Шаблон разбора спора' : 'Dispute resolution template')
            expect(text.split('HAPI_VOTE ')).toHaveLength(3)
        }
    })

    it('supports a custom-only project investigation without referencing the source chat', async () => {
        const { input, run, source, store } = setup()
        const result = await run({ ...input, scope: 'project' })
        const text = JSON.stringify(store.messages.getAllMessages(result.judgeId!)[0].content)
        expect(text).toContain(input.prompt)
        expect(text).not.toContain(source.id)
        expect(text).not.toContain('Новые баги')
    })

    it('refuses other namespaces, unavailable agents and insufficient or invalid requests before spawning', async () => {
        const { request, calls, input } = setup()
        expect((await request(input, 'other')).status).toBe(403)
        expect((await request({ ...input, reviewers: [{ agent: 'pi' }, { agent: 'codex' }] })).status).toBe(409)
        for (const bad of [{ scope: 'branch' }, { scope: 'branch', base: '--help' }, { reviewers: [input.judge] },
            { prompt: ' ' }, { focus: ['load'] }, { judge: { agent: 'opencode' } }, { judge: { agent: 'claude', serviceTier: 'fast' } }, { directory: '/another' }]) {
            expect((await request({ ...input, ...bad })).status).toBe(400)
        }
        expect(calls).toHaveLength(0)
    })

    it('requires a visible New Session shortcut only for the judge in this namespace', async () => {
        const { store, input, calls, request, run } = setup()
        const pref = { agent: 'codex', modelId: 'judge-model', pinned: true, alias: null }
        store.modelPreferences.save('other', pref)
        store.modelPreferences.save('owner', { ...pref, hidden: true })
        expect((await request()).status).toBe(409)
        expect((await request({ ...input, judge: { agent: 'codex' } })).status).toBe(409)
        expect(calls).toHaveLength(0)
        store.modelPreferences.save('owner', { ...pref, pinned: false, showInAll: true })
        expect((await run()).started).toBe(true)
    })

    it('refuses runners without reviewer isolation', async () => {
        const { request, calls } = setup([], ['agent-availability'])
        expect((await request()).status).toBe(409)
        expect(calls).toHaveLength(0)
    })

    it('binds votes to distinct reviewer receipts, keeps rounds separate and hands off only approved findings', async () => {
        const { app, engine, store, source, run, calls } = setup()
        const id = (await run()).judgeId!
        expect(calls[0]).toMatchObject({ reviewJudge: true })
        const path = '/api/sessions/' + id + '/review-report'
        const read = () => store.reviewReports.get(id)!
        const post = (action: string, data = {}) => app.request(path + '/' + action, {
            method: 'POST', body: JSON.stringify({ version: read().version, ...data }),
        })
        expect((await app.request(path)).status).toBe(200)
        expect((await app.request(path, { headers: { 'x-namespace': 'other' } })).status).toBe(403)
        expect((await app.request(path.replace(id, source.id))).status).toBe(404)
        const claim = { id: 'BUG-01', priority: 'P1', title: 'duplicate', location: 'a:3',
            impact: 'two records', reproduction: 'retry', cause: 'timeout' }
        expect((await post('publish', { findings: [{ ...claim, votes: [] }] })).status).toBe(400)
        expect((await post('publish', { findings: [claim, { ...claim, id: 'BUG-02', title: 'private' }] })).status).toBe(200)
        expect((await post('publish', { version: 1, summary: 'stale' })).status).toBe(409)
        expect((await post('publish', { phase: 'complete', summary: 'too early' })).status).toBe(409)
        let now = Date.now()
        const vote = (child: string, text: string) => {
            const receipt = store.sessionReceipts.insert({ parentSessionId: id, childSessionId: child,
                taskLocalId: crypto.randomUUID(), kind: 'turn_end', now: ++now })
            expect(store.sessionReceipts.recordOutcome(receipt.id, { type: 'replied', text })).toBe(true)
        }
        const [a, b, d] = read().reviewers
        const yes = 'HAPI_VOTE BUG-01@1 yes yes db.ts:14 | measured two rows | only duplicated on timeout'
        const accept = () => post('decision', { id: 'BUG-01', decision: 'accepted' })
        vote(a, 'HAPI_VOTE BUG-01@1 yes yes I agree with the first reviewer')
        vote(b, 'HAPI_VOTE BUG-01@1 yes yes db.ts:14 | measured two rows | ')
        expect(read().findings[0].votes).toHaveLength(0)
        vote(source.id, yes)
        vote(a, yes)
        vote(a, yes)
        vote(b, yes)
        expect(read().findings[0].votes).toHaveLength(1)
        expect((await accept()).status).toBe(409)
        vote(b, 'HAPI_VOTE BUG-01@1 yes unsure test-retry | two rows | timeout unknown')
        expect((await accept()).status).toBe(200)
        vote(d, 'HAPI_VOTE BUG-01@1 no unsure schema.sql:12 | unique constraint in db | missing trigger')
        expect(read().findings[0].decision).toBe('open')
        expect((await accept()).status).toBe(409)
        engine.handleSessionAlive({ sid: id, time: Date.now() })
        expect((await post('decision', { id: 'BUG-01', decision: 'recheck', note: 'check db' })).status).toBe(200)
        expect(JSON.stringify(store.messages.getAllMessages(id).at(-1)?.content)).toContain('BUG-01@2')
        vote(a, yes)
        expect(read().findings[0].votes).toHaveLength(0)
        expect(read().findings[0].previous[0].votes).toHaveLength(3)
        vote(a, yes.replace('@1', '@2'))
        vote(b, 'HAPI_VOTE BUG-01@2 yes unsure run-7 | two rows at 10ms | missing logs')
        expect((await accept()).status).toBe(200)
        expect(store.messages.getAllMessages(source.id)).toHaveLength(0)
        engine.handleSessionAlive({ sid: source.id, time: Date.now() })
        expect((await post('handoff', { version: 1 })).status).toBe(409)
        expect((await post('handoff')).status).toBe(200)
        expect((await post('handoff')).status).toBe(409)
        const messages = store.messages.getAllMessages(source.id)
        expect(messages).toHaveLength(1)
        const sent = JSON.stringify(messages[0].content)
        expect(sent).toContain('BUG-01')
        expect(sent).toContain('Причина · Проверяется')
        expect(sent).not.toContain('BUG-02')
        expect(sent).not.toContain('unique constraint')
    })

    it('discloses missing participants and will not start with one voter', async () => {
        const partial = setup(['opencode'])
        expect(await partial.run()).toMatchObject({ started: true, failures: [expect.stringContaining('provider/model')] })
        const { run, store } = setup(['opencode', 'claude'])
        const result = await run()
        expect(result.started).toBe(false)
        expect(store.reviewReports.get(result.judgeId!)?.phase).toBe('incomplete')
        expect(result.failures).toHaveLength(2)
        expect(store.messages.getAllMessages(result.judgeId!)).toHaveLength(0)
    })
})
