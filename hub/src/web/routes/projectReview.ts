import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { acceptedForRepair, reviewMarkdown, ReviewDecisionSchema, ReviewUpdateSchema } from '@hapi/protocol'
import type { Store } from '../../store'
import { isModelShortcut, MACHINE_CAPABILITIES, ProjectReviewSchema } from '@hapi/protocol'
import { launchProjectReview } from '../../sync/projectReview'
import type { SyncEngine } from '../../sync/syncEngine'
import type { WebAppEnv } from '../middleware/auth'
import { requireMachine, requireSessionFromParam, requireSyncEngine } from './guards'

export function createProjectReviewRoutes(getSyncEngine: () => SyncEngine | null, store: Store): Hono<WebAppEnv> {
    const app = new Hono<WebAppEnv>()
    app.post('/sessions/:id/project-review', async c => {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) return engine
        const source = requireSessionFromParam(c, engine)
        if (source instanceof Response) return source
        const parsed = ProjectReviewSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid project review settings' }, 400)
        const { path: directory, machineId } = source.session.metadata ?? {}
        if (!directory || !machineId) return c.json({ error: 'Missing project directory or runner' }, 409)
        const machine = requireMachine(c, engine, machineId)
        if (machine instanceof Response) return machine
        if (!machine.active || !machine.metadata?.capabilities?.includes(MACHINE_CAPABILITIES.ProjectReview)) {
            return c.json({ error: 'Project review requires an online, updated runner with peer tools enabled' }, 409)
        }
        try {
            const input = parsed.data
            const { judge } = input
            const shortcuts = store.modelPreferences.list(c.get('namespace'))
            if (!shortcuts.some(row => row.agent === judge.agent && row.modelId === (judge.model ?? 'auto') && isModelShortcut(row))) {
                return c.json({ error: input.language === 'ru'
                    ? 'Выбери для судьи быструю модель из New Session.'
                    : 'Choose a New Session shortcut for the judge.' }, 409)
            }
            const { agents } = await engine.getAgentAvailability(machineId)
            for (const seat of [input.judge, ...input.reviewers]) {
                if (!agents.some(entry => entry.agent === seat.agent && entry.available)) {
                    return c.json({ error: `Agent unavailable: ${seat.agent}` }, 409)
                }
            }
            return c.json(await launchProjectReview(engine, store.reviewReports, {
                id: source.sessionId, directory, machineId, namespace: c.get('namespace'),
            }, input))
        } catch (error) {
            return c.json({ error: error instanceof Error ? error.message : 'Project review failed' }, 409)
        }
    })
    const reports = store.reviewReports
    const path = '/sessions/:id/review-report'
    const sending = new Set<string>()
    function read(c: Context<WebAppEnv>) {
        const engine = requireSyncEngine(c, getSyncEngine)
        if (engine instanceof Response) return engine
        const judge = requireSessionFromParam(c, engine)
        if (judge instanceof Response) return judge
        const report = judge.session.metadata?.reviewRole === 'judge' && reports.get(judge.sessionId)
        if (!report) return c.json({ error: 'Review report not found' }, 404)
        return { engine, judge: judge.session, report }
    }

    app.get(path, c => {
        const result = read(c)
        return result instanceof Response ? result : c.json(result.report)
    })

    app.post(path + '/:action', async c => {
        const body = await c.req.json().catch(() => null)
        const result = read(c)
        if (result instanceof Response) return result
        const { engine, judge, report } = result
        const id = report.judgeId
        if (sending.has(id)) return c.json({ error: 'Delivery in progress' }, 409)
        const action = c.req.param('action')
        try {
            if (action === 'publish') return c.json(reports.publish(id, ReviewUpdateSchema.parse(body)))
            if (action === 'decision') {
                const input = ReviewDecisionSchema.parse(body)
                if (input.decision !== 'recheck') return c.json(reports.decide(id, input))
                if (!judge.active) return c.json({ error: 'Reopen the judge session to request a recheck.' }, 409)
                const next = reports.decide(id, input)
                const item = next.findings.find(row => row.id === input.id)!
                const key = item.id + '@' + item.round
                const text = report.language === 'ru'
                    ? 'Перепроверь ' + key + '. Прочитай review_report({}), передай нейтральное задание минимум двум экспертам через ping_peer с replyVia="hub". Используй новый ключ для HAPI_VOTE и обнови отчёт. Комментарий пользователя'
                    : 'Recheck ' + key + '. Read review_report({}), send a neutral question to at least two reviewers via ping_peer with replyVia="hub". Use the new HAPI_VOTE key and update the report. User note'
                sending.add(id)
                try {
                    const localId = 'review-recheck:' + key
                    await engine.sendMessage(id, { text: text + '\n' + (input.note || '—'), localId, deliveryMode: 'queue' })
                } catch (error) {
                    reports.rollbackRecheck(report, next.version)
                    throw error
                }
                return c.json(next)
            }
            if (action !== 'handoff') return c.json({ error: 'Unknown action' }, 404)
            const { version } = z.object({ version: z.number().int() }).strict().parse(body)
            const accepted = acceptedForRepair(report)
            if (version !== report.version || !accepted.length) return c.json({ error: 'Refresh and preview again.' }, 409)
            const source = engine.getSessionByNamespace(report.sourceId, c.get('namespace'))
            if (!source?.active || source.metadata?.path !== judge.metadata?.path
                || source.metadata?.machineId !== judge.metadata?.machineId) {
                return c.json({ error: 'Reopen the original chat in the same project or copy the instructions.' }, 409)
            }
            sending.add(id)
            const localId = 'review-fixes:' + id + ':' + version
            await engine.sendMessage(source.id, { text: reviewMarkdown(report, true), localId, deliveryMode: 'queue' })
            return c.json(reports.markSent(id, accepted.map(item => item.id)))
        } catch (error) {
            if (error instanceof z.ZodError) return c.json({ error: error.message }, 400)
            return c.json({ error: error instanceof Error ? error.message : 'Review update failed' }, 409)
        } finally {
            sending.delete(id)
        }
    })
    return app
}
