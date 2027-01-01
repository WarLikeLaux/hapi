import { Flavors, reviewInstructions, type ProjectReview, type ProjectReviewResult, type ReviewSeat } from '@hapi/protocol'
import type { ReviewReportStore } from '../store/reviewReports'
import type { SyncEngine } from './syncEngine'

function reviewPrompt(input: ProjectReview, sourceId: string, reviewers: string[], missing: number): string {
    const { judge, first, verify, challenge } = reviewInstructions(input, sourceId, reviewers, missing)
    const ru = input.language === 'ru'
    return [
        judge,
        ru ? 'Шаблон первого задания' : 'Initial assignment template',
        first,
        ru ? 'Шаблон слепой проверки' : 'Blind verification template',
        verify,
        ru ? 'Шаблон разбора спора' : 'Dispute resolution template',
        challenge,
    ].join('\n\n')
}

type Source = { id: string; directory: string; machineId: string; namespace: string }

export async function launchProjectReview(engine: SyncEngine, reports: ReviewReportStore, source: Source, input: ProjectReview): Promise<ProjectReviewResult> {
    const { directory, machineId, namespace } = source
    const ru = input.language === 'ru'
    const project = directory.split(/[\\/]/).filter(Boolean).at(-1) || directory
    const key = `review:${input.requestId}`
    const group = engine.groups.create(namespace, `${ru ? 'Ревью' : 'Review'} · ${project}`.slice(0, 120), key)
    if (!group || group.closed || group.parked) throw new Error('Review group is unavailable')
    engine.publishGroupsChanged(namespace)
    const result: ProjectReviewResult = { groupId: group.id, failures: [], started: false }

    // Allocate empty sessions. Only the judge receives the source reference and initiates conversations.
    // Bind all settings to the first durable receipt before allocating any reviewer.
    const launchSeat = async (seat: ReviewSeat, index: number) => {
        const label = index ? `${ru ? 'Эксперт' : 'Reviewer'} ${index}` : ru ? 'Судья' : 'Judge'
        const title = `${label} · ${seat.model ?? Flavors[seat.agent].label}`.slice(0, 100)
        const launch = await engine.launchSession(machineId, namespace, {
            ...seat, directory, requestId: `${key}:${index}`, groupId: group.id,
            muted: index > 0, startingMode: 'remote',
        }, {
            role: index ? 'reviewer' : 'judge', title,
            settings: index ? undefined : JSON.stringify([source.id, input]),
        })
        if (launch.state === 'succeeded' && launch.sessionId) return launch.sessionId
        result.failures.push(`${title} — ${launch.message || launch.state}`)
        return undefined
    }

    const judge = await launchSeat(input.judge, 0)
    if (!judge) return result
    result.judgeId = judge
    const localId = `${key}:brief`
    const launched = await Promise.all(input.reviewers.map((seat, index) => launchSeat(seat, index + 1)))
    const reviewers = launched.filter((id): id is string => Boolean(id))
    reports.create({
        judgeId: judge, groupId: group.id, sourceId: source.id, reviewers, project,
        language: input.language, prompt: input.prompt, missing: result.failures.length,
    })
    if (reviewers.length < 2) return result
    if (!engine.sessionHasMessage(judge, localId)) {
        // The user may have closed the group, moved a tab or removed a session while a runner was starting.
        const current = engine.groups.get(namespace, group.id)
        const members = new Set(current?.members.map(member => member.sessionId))
        const ids = [judge, ...reviewers]
        if (!current || current.closed || current.parked || new Set(ids).size !== ids.length
            || ids.some((id, i) => !members.has(id)
                || engine.getSessionByNamespace(id, namespace)?.metadata?.reviewRole !== (i ? 'reviewer' : 'judge'))) {
            throw new Error('Review participants changed during launch')
        }
        await engine.sendMessage(judge, {
            localId, text: reviewPrompt(input, source.id, reviewers, result.failures.length)
        })
    }
    result.started = true
    return result
}
