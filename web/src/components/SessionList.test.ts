import { describe, expect, it } from 'vitest'
import { getNativeSessionIdField, toSessionSummary, toSessionSummaryMetadata, type Session } from '@hapi/protocol'
import type { SessionSummary } from '@/types/api'
import { isNewEmptySession } from '@/lib/freshSidebarChats'
import {
    chooseBlockedJumpTarget,
    collectOffscreenBlockers,
    computeEffectiveViewportTop,
    computeOpenSessionTickRatio,
    deduplicateSessionsByAgentId,
    isSessionRowFullyVisible,
    isSessionRowInsideCollapsedPanel,
    expandSelectedSessionCollapseOverrides,
    groupSessionsByDirectory,
    filterActiveSessionsOnly,
    UNKNOWN_MACHINE_ID,
    getSessionTimeRange,
    getNextSessionVisibleCount,
    getPullRefreshIndicatorRotation,
    getPreviousSessionVisibleCount,
    getPullToRefreshState,
    getSessionDedupKey,
    getSessionUserActivityAt,
    getWorktreeSessionLabel,
    getVisibleSessionPreview,
    getExpandedSessionPreviewLimit,
    getCollapsedSessionPreviewLimit,
    isSidebarEmptySessionStub,
    normalizeSearch,
    prepareSidebarSessions,
    sessionMatchesQuery,
    sessionMatchesTimeRange,
    shouldShowOpenSessionTick,
    shouldShowPinnedDivider,
    shouldShowSessionInSidebar,
    sortActiveSessions,
    sortSessionsByNewestAgentActivity,
    sortSessionsByNewestUserActivity,
    sortSessionsByUserActivity
} from './SessionList'

function makeSession(overrides: Partial<SessionSummary> & { id: string }): SessionSummary {
    return {
        active: false,
        thinking: false,
        activeAt: 0,
        updatedAt: 0,
        metadata: null,
        metadataVersion: 0,
        agentStateVersion: 0,
        todosUpdatedAt: 0,
        todoProgress: null,
        attachedJob: null,
        attachedJobUpdatedAt: 0,
        pendingRequestsCount: 0,
        pendingRequestKinds: [],
        pendingRequests: [],
        backgroundTaskCount: 0,
        futureScheduledMessageCount: 0,
        nextScheduledAt: null,
        model: null,
        effort: null,
        ...overrides
    }
}

/** Summary metadata as the hub builds it from a row holding `nativeId` in its flavor's field (Codex's when it has no flavor). */
function summaryMetadata(fields: { path: string; machineId?: string; flavor?: string; nativeId: string }): SessionSummary['metadata'] {
    const { nativeId, ...rest } = fields
    const field = getNativeSessionIdField(fields.flavor) ?? 'codexSessionId'
    return toSessionSummaryMetadata({ host: 'localhost', ...rest, [field]: nativeId })
}

describe('getWorktreeSessionLabel', () => {
    it('returns the worktree name for sessions grouped under a shared repository', () => {
        const session = makeSession({
            id: 'worktree-session',
            metadata: {
                path: '/work/hapi-worktrees/fix-resume',
                worktree: {
                    basePath: '/work/hapi',
                    branch: 'fix/resume',
                    name: 'fix-resume',
                    worktreePath: '/work/hapi-worktrees/fix-resume'
                }
            }
        })

        expect(getWorktreeSessionLabel(session)).toBe('fix-resume')
    })

    it('does not add a subtitle to ordinary sessions', () => {
        const session = makeSession({
            id: 'ordinary-session',
            metadata: { path: '/work/hapi' }
        })

        expect(getWorktreeSessionLabel(session)).toBeNull()
    })

    it('falls back to the worktree directory name when metadata name is blank', () => {
        const session = makeSession({
            id: 'windows-worktree-session',
            metadata: {
                path: 'C:\\work\\hapi-worktrees\\fix-resume',
                worktree: {
                    basePath: 'C:\\work\\hapi',
                    branch: 'fix/resume',
                    name: '   ',
                    worktreePath: 'C:\\work\\hapi-worktrees\\fix-resume\\'
                }
            }
        })

        expect(getWorktreeSessionLabel(session)).toBe('fix-resume')
    })
})

describe('shouldShowPinnedDivider', () => {
    it('shows one divider at the visible pinned-to-unpinned boundary', () => {
        const sessions = [
            makeSession({ id: 'pinned-a', pinned: true }),
            makeSession({ id: 'pinned-b', pinned: true }),
            makeSession({ id: 'regular-a' }),
            makeSession({ id: 'regular-b' })
        ]

        expect(sessions.map((_, index) => shouldShowPinnedDivider(sessions, index)))
            .toEqual([false, false, true, false])
    })

    it('does not show a divider when all visible sessions have the same pin state', () => {
        expect(shouldShowPinnedDivider([
            makeSession({ id: 'a' }),
            makeSession({ id: 'b' })
        ], 1)).toBe(false)
    })
})

describe('deduplicateSessionsByAgentId', () => {
    it('deduplicates sessions with the same agentSessionId', () => {
        const sessions = [
            makeSession({ id: 'a', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 100 }),
            makeSession({ id: 'b', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 200 })
        ]
        const result = deduplicateSessionsByAgentId(sessions)
        expect(result).toHaveLength(1)
        expect(result[0].id).toBe('b') // more recent wins
    })

    it('keeps machine-local agent ids recorded on different machines apart', () => {
        for (const flavor of ['codex']) {
            const sessions = [
                makeSession({ id: `${flavor}-a`, metadata: summaryMetadata({ path: '/p', nativeId: 'native-1', flavor, machineId: 'machine-a' }), updatedAt: 100 }),
                makeSession({ id: `${flavor}-b`, metadata: summaryMetadata({ path: '/p', nativeId: 'native-1', flavor, machineId: 'machine-b' }), updatedAt: 200 }),
                makeSession({ id: `${flavor}-b2`, metadata: summaryMetadata({ path: '/p', nativeId: 'native-1', flavor, machineId: 'machine-b' }), updatedAt: 300 })
            ]
            expect(deduplicateSessionsByAgentId(sessions).map((session) => session.id).sort())
                .toEqual([`${flavor}-a`, `${flavor}-b2`])
        }
    })

    it('keeps machine-scoped rows without a machine id separate', () => {
        const sessions = [
            makeSession({ id: 'a', metadata: summaryMetadata({ path: '/p', nativeId: 'native-1', flavor: 'codex' }), updatedAt: 100 }),
            makeSession({ id: 'b', metadata: summaryMetadata({ path: '/p', nativeId: 'native-1', flavor: 'codex' }), updatedAt: 200 })
        ]
        expect(deduplicateSessionsByAgentId(sessions).map((session) => session.id).sort()).toEqual(['a', 'b'])
    })

    it('keeps DSH summaries with the same resume id visible until the hub deduplicates them', () => {
        const metadata = summaryMetadata({ path: '/p', flavor: 'dsh', machineId: 'm1', nativeId: 'native-dsh' })
        const sessions = [
            makeSession({ id: 'dsh-a', metadata, updatedAt: 100 }),
            makeSession({ id: 'dsh-b', metadata, updatedAt: 200 })
        ]

        expect(deduplicateSessionsByAgentId(sessions).map((session) => session.id)).toEqual(['dsh-a', 'dsh-b'])
    })

    it('keeps Kimi summaries with the same resume id visible because the hub never merges them', () => {
        const metadata = summaryMetadata({ path: '/p', flavor: 'kimi', machineId: 'm1', nativeId: 'native-kimi' })
        const sessions = [
            makeSession({ id: 'kimi-a', metadata, updatedAt: 100 }),
            makeSession({ id: 'kimi-b', metadata, updatedAt: 200 })
        ]

        expect(deduplicateSessionsByAgentId(sessions).map((session) => session.id)).toEqual(['kimi-a', 'kimi-b'])
    })

    it('keeps flavorless rows with only the same Kimi or DSH id visible because the hub never merges them', () => {
        const summary = (id: string, metadata: Session['metadata'], updatedAt: number): SessionSummary => toSessionSummary({
            id,
            namespace: 'default',
            seq: 1,
            createdAt: 0,
            active: false,
            activeAt: 0,
            updatedAt,
            metadata,
            metadataVersion: 1,
            agentState: null,
            agentStateVersion: 0,
            thinking: false,
            thinkingAt: 0,
            model: null,
            modelReasoningEffort: null,
            effort: null,
            serviceTier: null
        })
        for (const [label, nativeId] of [['kimi', { kimiSessionId: 'kimi-shared' }], ['dsh', { dshSessionId: 'dsh-shared' }]] as const) {
            const metadata = { path: '/p', host: 'localhost', machineId: 'm1', ...nativeId }
            const sessions = [summary(`${label}-a`, metadata, 100), summary(`${label}-b`, metadata, 200)]

            // The summary still shows and resumes the id; only dedup ignores it.
            expect(sessions[0].metadata?.agentSessionId).toBe(`${label}-shared`)
            expect(deduplicateSessionsByAgentId(sessions).map(session => session.id).sort())
                .toEqual([`${label}-a`, `${label}-b`])
            expect(prepareSidebarSessions(sessions).map(session => session.id).sort())
                .toEqual([`${label}-a`, `${label}-b`])
        }
    })

    it('shows both flavorless rows with the same claudeSessionId and no machine id', () => {
        const summary = (id: string, updatedAt: number): SessionSummary => toSessionSummary({
            id,
            namespace: 'default',
            seq: 1,
            createdAt: 0,
            active: false,
            activeAt: 0,
            updatedAt,
            metadata: { path: '/p', host: 'localhost', claudeSessionId: 'claude-shared' },
            metadataVersion: 1,
            agentState: null,
            agentStateVersion: 0,
            thinking: false,
            thinkingAt: 0,
            model: null,
            modelReasoningEffort: null,
            effort: null,
            serviceTier: null
        })
        const sessions = [summary('flavorless-a', 100), summary('flavorless-b', 200)]

        expect(deduplicateSessionsByAgentId(sessions).map(session => session.id).sort())
            .toEqual(['flavorless-a', 'flavorless-b'])
        expect(prepareSidebarSessions(sessions).map(session => session.id).sort())
            .toEqual(['flavorless-a', 'flavorless-b'])
    })

    it('keeps active session over inactive duplicate', () => {
        const sessions = [
            makeSession({ id: 'a', active: true, metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 100 }),
            makeSession({ id: 'b', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 200 })
        ]
        const result = deduplicateSessionsByAgentId(sessions)
        expect(result).toHaveLength(1)
        expect(result[0].id).toBe('a') // active wins despite older updatedAt
    })

    it('keeps a job-bearing duplicate when the winner has no attached job', () => {
        const sessions = [
            makeSession({
                id: 'winner-active',
                active: true,
                metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1', flavor: 'codex' }),
                updatedAt: 300,
            }),
            makeSession({
                id: 'job-loser',
                active: false,
                metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1', flavor: 'codex' }),
                updatedAt: 100,
                attachedJob: {
                    key: 'beets',
                    label: 'beets',
                    status: 'running',
                    heartbeatAt: 1,
                    startedAt: 1,
                    updatedAt: 1,
                },
            }),
        ]
        const result = deduplicateSessionsByAgentId(sessions)
        expect(result.map((s) => s.id).sort()).toEqual(['job-loser', 'winner-active'])
    })

    it('keeps every live Claude duplicate visible (hub does not merge two live rows)', () => {
        const sessions = [
            makeSession({ id: 'runner', active: true, metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'claude-1', flavor: 'claude' }), updatedAt: 100 }),
            makeSession({ id: 'terminal', active: true, metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'claude-1', flavor: 'claude' }), updatedAt: 200 }),
            makeSession({ id: 'old', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'claude-1', flavor: 'claude' }), updatedAt: 300 })
        ]
        const result = deduplicateSessionsByAgentId(sessions)
        expect(result.map((s) => s.id)).toEqual(['terminal', 'runner'])
    })

    it('keeps a live flavorless Claude row visible beside a live labeled duplicate', () => {
        const flavorless = toSessionSummaryMetadata({ host: 'localhost', path: '/p', machineId: 'm1', claudeSessionId: 'claude-1' })
        const sessions = [
            makeSession({ id: 'legacy', active: true, metadata: flavorless, updatedAt: 100 }),
            makeSession({ id: 'labeled', active: true, metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'claude-1', flavor: 'claude' }), updatedAt: 200 })
        ]
        expect(getSessionDedupKey(sessions[0]!)).toBe(getSessionDedupKey(sessions[1]!))
        expect(deduplicateSessionsByAgentId(sessions).map((s) => s.id)).toEqual(['labeled', 'legacy'])
    })

    it('keeps a live flavorless Codex row visible beside a live labeled duplicate', () => {
        const flavorless = toSessionSummaryMetadata({ host: 'localhost', path: '/p', machineId: 'm1', codexSessionId: 'thread-1' })
        const sessions = [
            makeSession({ id: 'legacy', active: true, metadata: flavorless, updatedAt: 100 }),
            makeSession({ id: 'labeled', active: true, metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1', flavor: 'codex' }), updatedAt: 200 })
        ]
        expect(getSessionDedupKey(sessions[0]!)).toBe(getSessionDedupKey(sessions[1]!))
        expect(deduplicateSessionsByAgentId(sessions).map((s) => s.id)).toEqual(['labeled', 'legacy'])
    })

    it('keeps every active flavorless Pi row visible in a legacy-only group', () => {
        const metadata = toSessionSummaryMetadata({
            host: 'localhost',
            path: '/p',
            machineId: 'm1',
            piSessionId: 'pi-1'
        })
        const sessions = [
            makeSession({ id: 'pi-a', active: true, metadata, updatedAt: 100 }),
            makeSession({ id: 'pi-b', active: true, metadata, updatedAt: 200 })
        ]

        expect(getSessionDedupKey(sessions[0]!)).toBe(getSessionDedupKey(sessions[1]!))
        expect(deduplicateSessionsByAgentId(sessions).map((session) => session.id)).toEqual(['pi-b', 'pi-a'])
        expect(prepareSidebarSessions(sessions).map((session) => session.id)).toEqual(['pi-b', 'pi-a'])
    })

    it('keeps every live Codex duplicate visible', () => {
        const sessions = [
            makeSession({ id: 'a', active: true, metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1', flavor: 'codex' }), updatedAt: 100 }),
            makeSession({ id: 'b', active: true, metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1', flavor: 'codex' }), updatedAt: 200 })
        ]
        expect(deduplicateSessionsByAgentId(sessions).map((s) => s.id)).toEqual(['b', 'a'])
    })

    it('prefers selected session among inactive duplicates', () => {
        const sessions = [
            makeSession({ id: 'a', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 100 }),
            makeSession({ id: 'b', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 200 })
        ]
        const result = deduplicateSessionsByAgentId(sessions, 'a')
        expect(result).toHaveLength(1)
        expect(result[0].id).toBe('a') // selected wins despite older updatedAt
    })

    it('preserves a pinned session when deduplicating by recency', () => {
        const sessions = [
            makeSession({ id: 'pinned', pinned: true, metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 100 }),
            makeSession({ id: 'recent', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 200 })
        ]
        const result = deduplicateSessionsByAgentId(sessions)
        expect(result).toHaveLength(1)
        expect(result[0].id).toBe('pinned')
    })

    it('keeps the selected inactive session ahead of a pinned duplicate', () => {
        const sessions = [
            makeSession({ id: 'selected', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 100 }),
            makeSession({ id: 'pinned', pinned: true, metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 200 })
        ]
        const result = deduplicateSessionsByAgentId(sessions, 'selected')
        expect(result).toHaveLength(1)
        expect(result[0].id).toBe('selected')
    })

    it('active always wins over selected inactive', () => {
        const sessions = [
            makeSession({ id: 'a', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 200 }),
            makeSession({ id: 'b', active: true, metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 100 })
        ]
        const result = deduplicateSessionsByAgentId(sessions, 'a')
        expect(result).toHaveLength(1)
        expect(result[0].id).toBe('b') // active wins over selected
    })

    it('passes through sessions without agentSessionId', () => {
        const sessions = [
            makeSession({ id: 'a', metadata: { path: '/p' } }),
            makeSession({ id: 'b', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }) }),
            makeSession({ id: 'c', metadata: null })
        ]
        const result = deduplicateSessionsByAgentId(sessions)
        expect(result).toHaveLength(3)
    })

    it('deduplicates cursor sessions by summary agentSessionId', () => {
        const sessions = [
            makeSession({
                id: 'a',
                active: true,
                metadata: summaryMetadata({ path: '/p', machineId: 'm1', flavor: 'cursor', nativeId: 'acp-thread-1' }),
                updatedAt: 100
            }),
            makeSession({
                id: 'b',
                metadata: summaryMetadata({ path: '/p', machineId: 'm1', flavor: 'cursor', nativeId: 'acp-thread-1' }),
                updatedAt: 200
            })
        ]
        const result = deduplicateSessionsByAgentId(sessions)
        expect(result).toHaveLength(1)
        expect(result[0].id).toBe('a')
    })

    it('deduplicates independently across different agentSessionIds', () => {
        const sessions = [
            makeSession({ id: 'a', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 100 }),
            makeSession({ id: 'b', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' }), updatedAt: 200 }),
            makeSession({ id: 'c', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-2' }), updatedAt: 100 }),
            makeSession({ id: 'd', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-2' }), updatedAt: 200 })
        ]
        const result = deduplicateSessionsByAgentId(sessions)
        expect(result).toHaveLength(2)
        expect(result.map(s => s.id).sort()).toEqual(['b', 'd'])
    })

    it('keeps priority and stable group order when several duplicates compete', () => {
        const metadata = summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-1' })
        const sessions = [
            makeSession({ id: 'first', metadata, updatedAt: 100 }),
            makeSession({ id: 'plain', metadata: null }),
            makeSession({ id: 'other', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'thread-2' }) }),
            makeSession({ id: 'pinned', metadata, globalPinned: true, updatedAt: 200 }),
            makeSession({ id: 'active', metadata, active: true, updatedAt: 50 }),
            makeSession({ id: 'same-priority', metadata, active: true, updatedAt: 50 }),
        ]
        expect(deduplicateSessionsByAgentId(sessions).map(session => session.id))
            .toEqual(['plain', 'active', 'same-priority', 'other'])
    })

    it('does not dedupe across flavors sharing the same flattened agentSessionId', () => {
        const sessions = [
            makeSession({
                id: 'codex',
                metadata: summaryMetadata({ path: '/p', machineId: 'm1', flavor: 'codex', nativeId: 'stale-shared-id' }),
                updatedAt: 100
            }),
            makeSession({
                id: 'cursor',
                metadata: summaryMetadata({ path: '/p', machineId: 'm1', flavor: 'cursor', nativeId: 'stale-shared-id' }),
                updatedAt: 200
            })
        ]

        expect(deduplicateSessionsByAgentId(sessions).map(session => session.id).sort()).toEqual(['codex', 'cursor'])
        expect(prepareSidebarSessions(sessions).map(session => session.id).sort()).toEqual(['codex', 'cursor'])
    })

    it('keeps rows apart when a delimiter in the machine or native id would join their keys', () => {
        const sessions = [
            makeSession({ id: 'west', metadata: summaryMetadata({ path: '/p', flavor: 'cursor', machineId: 'runner:west', nativeId: 'thread' }), updatedAt: 100 }),
            makeSession({ id: 'runner', metadata: summaryMetadata({ path: '/p', flavor: 'cursor', machineId: 'runner', nativeId: 'west:thread' }), updatedAt: 200 })
        ]

        expect(deduplicateSessionsByAgentId(sessions).map((session) => session.id).sort()).toEqual(['runner', 'west'])
        expect(prepareSidebarSessions(sessions).map((session) => session.id).sort()).toEqual(['runner', 'west'])
    })


    it('keys rows by the dedup field, not the display flavor, as the hub does', () => {
        const row = (id: string, metadata: Record<string, string>, updatedAt: number) => makeSession({
            id,
            metadata: toSessionSummaryMetadata({ path: '/p', host: 'localhost', machineId: 'm1', ...metadata }),
            updatedAt
        })

        // Same value in different fields is a different conversation.
        expect(deduplicateSessionsByAgentId([
            row('codex-field', { codexSessionId: 'shared' }, 100),
            row('claude-field', { claudeSessionId: 'shared' }, 200)
        ]).map((session) => session.id).sort()).toEqual(['claude-field', 'codex-field'])

        // A row without a flavor and a Codex row with the same Codex id are one.
        expect(deduplicateSessionsByAgentId([
            row('legacy', { codexSessionId: 'thread-1' }, 100),
            row('codex', { flavor: 'codex', codexSessionId: 'thread-1' }, 200)
        ]).map((session) => session.id)).toEqual(['codex'])
    })

    it('compares raw native ids without trimming them', () => {
        const metadata = (codexSessionId: string) => toSessionSummaryMetadata({
            path: '/p', host: 'localhost', machineId: 'm1', flavor: 'codex', codexSessionId
        })
        const sessions = [
            makeSession({ id: 'padded', metadata: metadata(' shared '), updatedAt: 100 }),
            makeSession({ id: 'plain', metadata: metadata('shared'), updatedAt: 200 })
        ]

        expect(deduplicateSessionsByAgentId(sessions).map((session) => session.id).sort()).toEqual(['padded', 'plain'])
    })

    it('does not collapse a machine-scoped row without a machine id into a scoped row', () => {
        const sessions = [
            makeSession({ id: 'scoped', metadata: summaryMetadata({ path: '/p', machineId: 'm1', nativeId: 'native-1', flavor: 'codex' }), updatedAt: 100 }),
            makeSession({ id: 'unscoped', metadata: summaryMetadata({ path: '/p', nativeId: 'native-1', flavor: 'codex' }), updatedAt: 200 })
        ]
        expect(deduplicateSessionsByAgentId(sessions).map((session) => session.id).sort()).toEqual(['scoped', 'unscoped'])
    })
})


describe('isSidebarEmptySessionStub', () => {
    it('treats inactive sessions without agent id or title as stubs', () => {
        expect(isSidebarEmptySessionStub(makeSession({
            id: 'stub',
            metadata: { path: '/work/hapi' }
        }))).toBe(true)
    })

    it('does not treat active sessions as stubs', () => {
        expect(isSidebarEmptySessionStub(makeSession({
            id: 'live',
            active: true,
            metadata: { path: '/work/hapi' }
        }))).toBe(false)
    })

    it('does not treat sessions with agentSessionId as stubs', () => {
        expect(isSidebarEmptySessionStub(makeSession({
            id: 'resume',
            metadata: { path: '/work/hapi', agentSessionId: 'thread-1' }
        }))).toBe(false)
    })

    it('does not treat sessions with summary text as stubs', () => {
        expect(isSidebarEmptySessionStub(makeSession({
            id: 'titled',
            metadata: { path: '/work/hapi', summary: { text: 'Fix sidebar' } }
        }))).toBe(false)
    })
})

describe('prepareSidebarSessions', () => {
    it('hides inactive empty stubs but keeps real sessions', () => {
        const sessions = [
            makeSession({ id: 'stub', metadata: { path: '/work/hapi' } }),
            makeSession({
                id: 'real',
                metadata: { path: '/work/hapi', agentSessionId: 'thread-1', summary: { text: 'Real chat' } }
            })
        ]

        const result = prepareSidebarSessions(sessions)
        expect(result.map(session => session.id)).toEqual(['real'])
    })

    it('keeps an archived Pi session with a native session id and no title', () => {
        const piSession: Session = {
            id: 'archived-pi',
            namespace: 'default',
            seq: 1,
            createdAt: 50,
            active: false,
            activeAt: 0,
            updatedAt: 100,
            metadata: {
                path: '/work/hapi',
                host: 'local',
                flavor: 'pi',
                piSessionId: 'pi-session-1',
                lifecycleState: 'archived'
            },
            metadataVersion: 1,
            agentState: null,
            agentStateVersion: 0,
            thinking: false,
            thinkingAt: 0,
            model: null,
            modelReasoningEffort: null,
            effort: null,
            serviceTier: null
        }

        const summary = toSessionSummary(piSession)

        expect(summary.metadata?.agentSessionId).toBe('pi-session-1')
        expect(prepareSidebarSessions([summary]).map(session => session.id)).toEqual(['archived-pi'])
    })

    it('keeps the selected inactive stub visible', () => {
        const sessions = [
            makeSession({ id: 'stub', metadata: { path: '/work/hapi' } }),
            makeSession({
                id: 'real',
                metadata: { path: '/work/hapi', agentSessionId: 'thread-1' }
            })
        ]

        const result = prepareSidebarSessions(sessions, 'stub')
        expect(result.map(session => session.id).sort()).toEqual(['real', 'stub'])
    })

    it('keeps a pinned inactive stub visible', () => {
        const sessions = [
            makeSession({ id: 'pinned-stub', pinned: true, metadata: { path: '/work/hapi' } }),
            makeSession({ id: 'stub', metadata: { path: '/work/hapi' } })
        ]

        const result = prepareSidebarSessions(sessions)
        expect(result.map(session => session.id)).toEqual(['pinned-stub'])
    })

    it('deduplicates before filtering stubs', () => {
        const sessions = [
            makeSession({ id: 'stub', metadata: { path: '/work/hapi' } }),
            makeSession({
                id: 'older',
                metadata: summaryMetadata({ path: '/work/hapi', machineId: 'm1', nativeId: 'thread-1' }),
                updatedAt: 100
            }),
            makeSession({
                id: 'newer',
                metadata: summaryMetadata({ path: '/work/hapi', machineId: 'm1', nativeId: 'thread-1' }),
                updatedAt: 200
            })
        ]

        const result = prepareSidebarSessions(sessions)
        expect(result.map(session => session.id)).toEqual(['newer'])
    })

    it('keeps a visible Pi row when the newer duplicate is an empty stub', () => {
        const sessions = [
            makeSession({
                id: 'pi-history',
                hasConversationContent: true,
                metadata: toSessionSummaryMetadata({ host: 'localhost', path: '/work/hapi', machineId: 'm1', flavor: 'pi', piSessionId: 'pi-1' }),
                updatedAt: 100
            }),
            makeSession({
                id: 'flavorless-stub',
                metadata: toSessionSummaryMetadata({ host: 'localhost', path: '/work/hapi', machineId: 'm1', piSessionId: 'pi-1' }),
                updatedAt: 200
            })
        ]
        expect(getSessionDedupKey(sessions[0]!)).toBe(getSessionDedupKey(sessions[1]!))
        expect(isSidebarEmptySessionStub(sessions[1]!)).toBe(true)

        expect(prepareSidebarSessions(sessions).map(session => session.id)).toEqual(['pi-history'])
    })
})

describe('shouldShowSessionInSidebar', () => {
    it('always shows active, selected, and pinned sessions', () => {
        const stub = makeSession({ id: 'stub', metadata: { path: '/work/hapi' } })
        expect(shouldShowSessionInSidebar(stub)).toBe(false)
        expect(shouldShowSessionInSidebar(stub, 'stub')).toBe(true)
        expect(shouldShowSessionInSidebar({ ...stub, active: true })).toBe(true)
        expect(shouldShowSessionInSidebar({ ...stub, pinned: true })).toBe(true)
    })
})

describe('session list search helpers', () => {
    it('normalizes whitespace and case before filtering', () => {
        const session = makeSession({
            id: 'session-1',
            metadata: {
                path: '/work/hapi',
                name: 'Fix Bot Review',
                flavor: 'codex',
                machineId: 'machine-1'
            }
        })

        expect(normalizeSearch('  BOT  ')).toBe('bot')
        expect(sessionMatchesQuery(session, normalizeSearch('bot review'), 'desktop')).toBe(true)
        expect(sessionMatchesQuery(session, normalizeSearch('desktop'), 'desktop')).toBe(true)
        expect(sessionMatchesQuery(session, normalizeSearch('missing'), 'desktop')).toBe(false)
    })

    it('matches the displayed worktree label and worktree path', () => {
        const session = makeSession({
            id: 'worktree-session',
            metadata: {
                path: '/work/hapi',
                worktree: {
                    basePath: '/work/hapi',
                    branch: 'fix/sidebar-search',
                    name: 'sidebar-search',
                    worktreePath: '/work/hapi-worktrees/fix-sidebar-search'
                }
            }
        })

        expect(sessionMatchesQuery(session, normalizeSearch('sidebar-search'), 'desktop')).toBe(true)
        expect(sessionMatchesQuery(session, normalizeSearch('hapi-worktrees'), 'desktop')).toBe(true)
    })

    it('supports complete wildcard patterns without changing plain text matching', () => {
        const session = makeSession({
            id: 'session-123',
            metadata: {
                path: '/work/hapi',
                name: 'Fix Bot Review',
                flavor: 'codex'
            }
        })

        expect(sessionMatchesQuery(session, normalizeSearch('*bot*'), 'desktop')).toBe(true)
        expect(sessionMatchesQuery(session, normalizeSearch('Fix*Review'), 'desktop')).toBe(true)
        expect(sessionMatchesQuery(session, normalizeSearch('session-???'), 'desktop')).toBe(true)
        expect(sessionMatchesQuery(session, normalizeSearch('bot*review'), 'desktop')).toBe(false)
        expect(sessionMatchesQuery(session, normalizeSearch('bot review'), 'desktop')).toBe(true)
    })
})

describe('session list time filter helpers', () => {
    it('treats the selected end date as inclusive in local time', () => {
        const range = getSessionTimeRange('2026-07-01', '2026-07-18')
        expect(range).toEqual({
            start: new Date(2026, 6, 1).getTime(),
            end: new Date(2026, 6, 19).getTime()
        })
        expect(sessionMatchesTimeRange(makeSession({ id: 'inside', updatedAt: new Date(2026, 6, 18, 23, 59).getTime() }), range)).toBe(true)
        expect(sessionMatchesTimeRange(makeSession({ id: 'outside', updatedAt: new Date(2026, 6, 19).getTime() }), range)).toBe(false)
    })

    it('does not filter until both dates are selected', () => {
        expect(getSessionTimeRange('', '')).toBeNull()
        expect(getSessionTimeRange('2026-07-01', '')).toBeNull()
    })
})

describe('getVisibleSessionPreview', () => {
    it('keeps selected and pending sessions beyond the preview limit without promoting them', () => {
        const sessions = Array.from({ length: 6 }, (_, index) => makeSession({
            id: `s-${index + 1}`,
            active: index === 4,
            pendingRequestsCount: index === 4 ? 1 : 0,
            metadata: { path: '/work/hapi' },
            updatedAt: 100 - index
        }))

        const preview = getVisibleSessionPreview(sessions, {
            selectedSessionId: 's-6',
            limit: 3
        })

        expect(preview.map(session => session.id)).toEqual(['s-4', 's-5', 's-6'])
    })

    it('requires active pending rows while ignoring stale requests in archived sessions', () => {
        const sessions = Array.from({ length: 6 }, (_, index) => makeSession({
            id: `s-${index + 1}`,
            active: index < 3,
            pendingRequestsCount: index < 3 || index >= 4 ? 1 : 0,
            metadata: { path: '/work/hapi' },
            updatedAt: 100 - index
        }))

        const preview = getVisibleSessionPreview(sessions, { limit: 3 })

        expect(preview.map(session => session.id)).toEqual(['s-1', 's-2', 's-3', 's-4', 's-5', 's-6'])
    })

    it('does not exceed the limit just because many sessions are active', () => {
        const sessions = Array.from({ length: 6 }, (_, index) => makeSession({
            id: `s-${index + 1}`,
            active: true,
            metadata: { path: '/work/hapi' },
            updatedAt: 100 - index
        }))

        const preview = getVisibleSessionPreview(sessions, { limit: 4 })

        expect(preview.map(session => session.id)).toEqual(['s-3', 's-4', 's-5', 's-6'])
    })

    it('does not move an already-visible selected session to the top', () => {
        const sessions = Array.from({ length: 6 }, (_, index) => makeSession({
            id: `s-${index + 1}`,
            metadata: { path: '/work/hapi' },
            updatedAt: 100 - index
        }))

        const preview = getVisibleSessionPreview(sessions, {
            selectedSessionId: 's-3',
            limit: 4
        })

        expect(preview.map(session => session.id)).toEqual(['s-3', 's-4', 's-5', 's-6'])
    })

    it('returns all sessions when expanded', () => {
        const sessions = Array.from({ length: 4 }, (_, index) => makeSession({
            id: `s-${index + 1}`,
            metadata: { path: '/work/hapi' }
        }))

        expect(getVisibleSessionPreview(sessions, { expanded: true, limit: 2 })).toHaveLength(4)
    })
})


describe('filterActiveSessionsOnly', () => {
    it('keeps only active sessions when no selection', () => {
        const sessions = [
            makeSession({ id: 'live', active: true, metadata: { path: '/p' } }),
            makeSession({ id: 'dead', metadata: { path: '/p' } })
        ]
        expect(filterActiveSessionsOnly(sessions).map(s => s.id)).toEqual(['live'])
    })

    it('keeps the selected inactive session visible', () => {
        const sessions = [
            makeSession({ id: 'live', active: true, metadata: { path: '/p' } }),
            makeSession({ id: 'dead', metadata: { path: '/p' } }),
            makeSession({ id: 'selected-dead', metadata: { path: '/p' } })
        ]
        expect(filterActiveSessionsOnly(sessions, 'selected-dead').map(s => s.id).sort())
            .toEqual(['live', 'selected-dead'])
    })

    it('keeps pinned inactive sessions visible', () => {
        const sessions = [
            makeSession({ id: 'dead', metadata: { path: '/p' } }),
            makeSession({ id: 'project-pin', pinned: true, metadata: { path: '/p' } }),
            makeSession({ id: 'global-pin', globalPinned: true, metadata: { path: '/p' } }),
        ]
        expect(filterActiveSessionsOnly(sessions).map((session) => session.id))
            .toEqual(['project-pin', 'global-pin'])
    })

    it('preserves input order', () => {
        const sessions = [
            makeSession({ id: 'a', active: true, metadata: { path: '/p' } }),
            makeSession({ id: 'b', metadata: { path: '/p' } }),
            makeSession({ id: 'c', active: true, metadata: { path: '/p' } })
        ]
        expect(filterActiveSessionsOnly(sessions).map(s => s.id)).toEqual(['a', 'c'])
    })

    it('keeps parked sessions visible: they are resumable, not dead rows', () => {
        const sessions = [
            makeSession({ id: 'live', active: true, metadata: { path: '/p' } }),
            makeSession({ id: 'dead', metadata: { path: '/p', lifecycleState: 'archived' } }),
            makeSession({ id: 'parked', metadata: { path: '/p', lifecycleState: 'parked' } })
        ]
        expect(filterActiveSessionsOnly(sessions).map(s => s.id)).toEqual(['live', 'parked'])
    })
})

describe('user-authored session ordering', () => {
    it('sorts oldest to newest by last user message and ignores updatedAt churn', () => {
        const sessions = [
            makeSession({ id: 'newest', lastUserMessageAt: 300, updatedAt: 301 }),
            makeSession({ id: 'oldest', lastUserMessageAt: 100, updatedAt: 9999 }),
            makeSession({ id: 'middle', lastUserMessageAt: 200, updatedAt: 201 }),
        ]

        expect(sortSessionsByUserActivity(sessions).map((session) => session.id))
            .toEqual(['oldest', 'middle', 'newest'])
    })

    it('falls back to creation time and then updatedAt', () => {
        expect(getSessionUserActivityAt(makeSession({ id: 'created', createdAt: 10, updatedAt: 20 }))).toBe(10)
        expect(getSessionUserActivityAt(makeSession({ id: 'updated', updatedAt: 20 }))).toBe(20)
    })

    it('sorts Working sessions by newest user message first', () => {
        const sessions = [
            makeSession({ id: 'older', lastUserMessageAt: 100, updatedAt: 999 }),
            makeSession({ id: 'newer', lastUserMessageAt: 200, updatedAt: 201 }),
        ]

        expect(sortSessionsByNewestUserActivity(sessions).map((session) => session.id))
            .toEqual(['newer', 'older'])
    })

    it('sorts Active sessions by newest agent activity first', () => {
        const sessions = [
            makeSession({ id: 'older-agent', lastUserMessageAt: 500, updatedAt: 600 }),
            makeSession({ id: 'newer-agent', lastUserMessageAt: 100, updatedAt: 900 }),
        ]

        expect(sortSessionsByNewestAgentActivity(sessions).map((session) => session.id))
            .toEqual(['newer-agent', 'older-agent'])
    })

    it('identifies new empty sessions correctly', () => {
        expect(isNewEmptySession(makeSession({ id: 'active-empty', active: true, hasConversationContent: false }))).toBe(true)
        expect(isNewEmptySession(makeSession({ id: 'inactive-empty', active: false, hasConversationContent: false }))).toBe(false)
        expect(isNewEmptySession(makeSession({ id: 'active-with-content', active: true, hasConversationContent: true }))).toBe(false)
        expect(isNewEmptySession(makeSession({ id: 'active-with-lastMessage', active: true, lastMessageAt: 100 }))).toBe(false)
        expect(isNewEmptySession(makeSession({ id: 'active-with-agentMessage', active: true, lastAgentMessageAt: 100 }))).toBe(false)
    })

    it('keeps a new chat above older chats when the agent emits startup output before the first user message', () => {
        const fresh = makeSession({ id: 'fresh', active: true, createdAt: 200, lastUserMessageAt: 200,
            lastMessageAt: 210, lastAgentMessageAt: 210, hasConversationContent: true })
        const older = makeSession({ id: 'older', active: true, createdAt: 100, lastUserMessageAt: 150,
            lastMessageAt: 300, lastAgentMessageAt: 300, hasConversationContent: true })
        expect(sortActiveSessions([older, fresh]).map(session => session.id)).toEqual(['fresh', 'older'])
    })

    it('places a new prompted chat above older chats before the first agent reply', () => {
        const older = makeSession({ id: 'older', active: true, createdAt: 100, lastAgentMessageAt: 150, hasConversationContent: true })
        const prompted = makeSession({ id: 'prompted', active: true, createdAt: 200, lastUserMessageAt: 210, lastMessageAt: 210, lastAgentMessageAt: 0, hasConversationContent: true })
        const empty = makeSession({ id: 'empty', active: true, createdAt: 220, lastUserMessageAt: 220, lastAgentMessageAt: 0 })

        expect(sortActiveSessions([older, prompted, empty]).map(session => session.id))
            .toEqual(['empty', 'prompted', 'older'])
    })

    it('sorts newly opened sessions without messages to the top of Active sessions', () => {
        const sessions = [
            makeSession({
                id: 'active-older-agent',
                active: true,
                lastAgentMessageAt: 5000,
                hasConversationContent: true,
            }),
            makeSession({
                id: 'active-recent-agent',
                active: true,
                lastAgentMessageAt: 8000,
                hasConversationContent: true,
            }),
            makeSession({
                id: 'brand-new-session',
                active: true,
                createdAt: 1000,
                hasConversationContent: false,
            }),
        ]

        expect(sortActiveSessions(sessions).map((s) => s.id))
            .toEqual(['brand-new-session', 'active-recent-agent', 'active-older-agent'])
    })

    it('sorts multiple newly opened sessions by newest creation time first at the top', () => {
        const sessions = [
            makeSession({
                id: 'active-chatting',
                active: true,
                lastAgentMessageAt: 9000,
                hasConversationContent: true,
            }),
            makeSession({
                id: 'first-new-session',
                active: true,
                createdAt: 1000,
                hasConversationContent: false,
            }),
            makeSession({
                id: 'second-new-session',
                active: true,
                createdAt: 2000,
                hasConversationContent: false,
            }),
        ]

        expect(sortActiveSessions(sessions).map((s) => s.id))
            .toEqual(['second-new-session', 'first-new-session', 'active-chatting'])
    })
})

describe('getNextSessionVisibleCount', () => {
    it('reveals one batch of step size per call', () => {
        expect(getNextSessionVisibleCount(8, 8, 20)).toBe(16)
        expect(getNextSessionVisibleCount(16, 8, 20)).toBe(20)
    })

    it('never exceeds the total session count', () => {
        expect(getNextSessionVisibleCount(18, 8, 20)).toBe(20)
        expect(getNextSessionVisibleCount(20, 8, 20)).toBe(20)
    })

    it('always advances by at least one even with a zero step', () => {
        expect(getNextSessionVisibleCount(5, 0, 20)).toBe(6)
    })
})

describe('getExpandedSessionPreviewLimit', () => {
    it.each(['unread', 'required', 'pending'] as const)('reveals a full batch when older %s rows already exceed the limit', kind => {
        const sessions = Array.from({ length: 56 }, (_, index) => {
            const required = (index >= 8 && index < 16) || (index >= 40 && index < 48)
            return makeSession({
                id: `s-${index}`,
                active: kind === 'pending' && required,
                pendingRequestsCount: kind === 'pending' && required ? 1 : 0
            })
        })
        const requiredIds = new Set([...sessions.slice(8, 16), ...sessions.slice(40, 48)].map(session => session.id))
        const isRequired = (session: SessionSummary) => requiredIds.has(session.id)
        const options = {
            isUnread: kind === 'unread' ? isRequired : undefined,
            isRequired: kind === 'required' ? isRequired : undefined
        }
        let currentLimit = 8
        let visible = getVisibleSessionPreview(sessions, { ...options, limit: currentLimit })
        expect(visible).toHaveLength(24)

        for (const expectedLimit of [24, 32, 40, 56]) {
            const nextLimit = getExpandedSessionPreviewLimit(sessions, visible, currentLimit, 8)
            const nextVisible = getVisibleSessionPreview(sessions, { ...options, limit: nextLimit })
            expect(nextLimit).toBe(expectedLimit)
            expect(nextVisible.length - visible.length).toBe(Math.min(8, sessions.length - visible.length))
            expect(visible.every(session => nextVisible.includes(session))).toBe(true)
            currentLimit = nextLimit
            visible = nextVisible
        }
        expect(visible).toEqual(sessions)
    })

    it('reveals the final partial batch through already-visible trailing rows', () => {
        const sessions = Array.from({ length: 16 }, (_, index) => makeSession({ id: `s-${index}` }))
        const options = { isRequired: (session: SessionSummary) => sessions.indexOf(session) < 6 }
        const visible = getVisibleSessionPreview(sessions, { ...options, limit: 8 })

        const nextLimit = getExpandedSessionPreviewLimit(sessions, visible, 8, 8)
        const nextVisible = getVisibleSessionPreview(sessions, { ...options, limit: nextLimit })

        expect(nextLimit).toBe(sessions.length)
        expect(nextVisible.length - visible.length).toBe(Math.min(8, sessions.length - visible.length))
        expect(nextVisible).toEqual(sessions)
    })

    it('leaves the limit unchanged when required rows already reveal every session', () => {
        const sessions = Array.from({ length: 16 }, (_, index) => makeSession({ id: `s-${index}` }))
        const visible = getVisibleSessionPreview(sessions, { limit: 8, isRequired: () => true })

        expect(visible).toEqual(sessions)
        expect(getExpandedSessionPreviewLimit(sessions, visible, 8, 8)).toBe(8)
    })
})

describe('getCollapsedSessionPreviewLimit', () => {
    it('skips a required tail to restore the initial preview', () => {
        const sessions = Array.from({ length: 17 }, (_, index) => makeSession({ id: `s-${index}` }))
        expect(getCollapsedSessionPreviewLimit(sessions, sessions.slice(0, 8), 17, 8)).toBe(8)
    })

    it('hides a batch of ordinary rows while retaining required rows', () => {
        const sessions = Array.from({ length: 32 }, (_, index) => makeSession({ id: `s-${index}` }))
        expect(getCollapsedSessionPreviewLimit(sessions, sessions.slice(8, 16), 32, 8)).toBe(24)
        expect(getCollapsedSessionPreviewLimit(sessions, sessions.slice(8, 16), 24, 8)).toBe(8)
        expect(getCollapsedSessionPreviewLimit(sessions, [], 8, 8)).toBe(8)
    })
})

describe('getPreviousSessionVisibleCount', () => {
    it('collapses one batch of step size per call', () => {
        expect(getPreviousSessionVisibleCount(20, 8)).toBe(12)
        expect(getPreviousSessionVisibleCount(12, 8)).toBe(8)
    })

    it('never goes below the preview limit', () => {
        expect(getPreviousSessionVisibleCount(10, 8)).toBe(8)
        expect(getPreviousSessionVisibleCount(8, 8)).toBe(8)
    })

    it('uses a minimum batch size of one', () => {
        expect(getPreviousSessionVisibleCount(5, 0)).toBe(4)
    })
})

describe('expandSelectedSessionCollapseOverrides', () => {
    it('expands the collapsed project group, but preserves session preview folding', () => {
        const overrides = new Map<string, boolean>([
            ['machine-1::/work/hapi', true],
            ['sessions::machine-1::/work/hapi', true]
        ])

        const result = expandSelectedSessionCollapseOverrides(overrides, {
            key: 'machine-1::/work/hapi'
        })

        expect(result.get('machine-1::/work/hapi')).toBe(false)
        expect(result.get('sessions::machine-1::/work/hapi')).toBe(true)
    })

    it('leaves missing session preview override unset', () => {
        const overrides = new Map<string, boolean>()

        const result = expandSelectedSessionCollapseOverrides(overrides, {
            key: 'machine-1::/work/hapi'
        })

        expect(result.has('sessions::machine-1::/work/hapi')).toBe(false)
    })
})

describe('getPullToRefreshState', () => {
    it('requires a deliberate pull past the trigger distance', () => {
        expect(getPullToRefreshState(15)).toBe('idle')
        expect(getPullToRefreshState(16)).toBe('pulling')
        expect(getPullToRefreshState(63)).toBe('pulling')
        expect(getPullToRefreshState(64)).toBe('ready')
    })
})

describe('getPullRefreshIndicatorRotation', () => {
    it('turns the pull indicator upward once refresh is ready', () => {
        expect(getPullRefreshIndicatorRotation('pulling')).toBe(0)
        expect(getPullRefreshIndicatorRotation('ready')).toBe(180)
    })
})
describe('chooseBlockedJumpTarget (#1717 jump follows its own arrow)', () => {
    const noneVisited: ReadonlySet<string> = new Set()

    it('travels down to the off-screen row when the arrow points down', () => {
        // The bug: with a newer blocker already visible and an older one below
        // the fold, the arrow pointed down but the cursor selected the visible
        // row, so the first click appeared to do nothing and the operator had
        // to click again to go where the arrow said.
        expect(chooseBlockedJumpTarget({
            direction: 'down',
            above: [],
            below: ['older-below'],
            visited: noneVisited,
            fallbackOrder: ['newer-visible', 'older-below']
        })).toBe('older-below')
    })

    it('travels to the NEAREST row above when the arrow points up', () => {
        // `above` is in document order, so the last entry is the closest one.
        expect(chooseBlockedJumpTarget({
            direction: 'up',
            above: ['far-above', 'near-above'],
            below: [],
            visited: noneVisited,
            fallbackOrder: ['visible', 'far-above', 'near-above']
        })).toBe('near-above')
    })

    it('prefers a measured off-screen row over the fallback order when blockers lie both ways (#1717 cold-review round 36)', () => {
        // `both` used to skip the measured, guaranteed-off-screen `above`/
        // `below` candidates entirely and jump straight to `fallbackOrder`
        // — which is not scoped to off-screen at all — so clicking the
        // bidirectional arrow could center a row already on screen while
        // leaving both real off-screen blockers unvisited.
        expect(chooseBlockedJumpTarget({
            direction: 'both',
            above: ['a'],
            below: ['b'],
            visited: noneVisited,
            fallbackOrder: ['cursor-pick', 'a', 'b']
        })).toBe('a')
    })

    it('keeps cycling through both measured sides, then the fallback, once blockers lie both ways', () => {
        // Repeated clicks must still reach everything: `above` first, then
        // `below`, and only once both are visited does the fallback order
        // (filter-hidden blockers included) take over.
        const visitedA = new Set(['a'])
        expect(chooseBlockedJumpTarget({
            direction: 'both',
            above: ['a'],
            below: ['b'],
            visited: visitedA,
            fallbackOrder: ['cursor-pick', 'a', 'b']
        })).toBe('b')

        const visitedBoth = new Set(['a', 'b'])
        expect(chooseBlockedJumpTarget({
            direction: 'both',
            above: ['a'],
            below: ['b'],
            visited: visitedBoth,
            fallbackOrder: ['cursor-pick', 'a', 'b']
        })).toBe('cursor-pick')
    })

    it('falls back when the arrow points somewhere with nothing measurable', () => {
        // Filter-hidden blockers are not in the DOM, so a direction can be
        // drawn with no row to travel to; the fallback order still has to work.
        expect(chooseBlockedJumpTarget({
            direction: 'down',
            above: [],
            below: [],
            visited: noneVisited,
            fallbackOrder: ['cursor-pick']
        })).toBe('cursor-pick')
    })

    it('falls back when there is no direction at all', () => {
        expect(chooseBlockedJumpTarget({
            direction: 'none',
            above: ['a'],
            below: ['b'],
            visited: noneVisited,
            fallbackOrder: ['cursor-pick', 'a', 'b']
        })).toBe('cursor-pick')
    })

    // Cold-review round 21: a one-way arrow always re-selects the nearest
    // off-screen row in that direction, so a blocker hidden entirely by a
    // filter (never present in `above`/`below`) could never be reached —
    // repeated clicks alternated between the two directionally-visible rows
    // forever. Without `visited`, this would return 'below-one' again.
    it('skips an already-visited directional target and reaches a filtered blocker instead', () => {
        // 'pinned-visible' and 'below-one' were already visited earlier in
        // this cycle (the pinned row is on screen; the arrow already sent a
        // click to the one below the fold) — only 'filtered-out' is new.
        const visited = new Set(['pinned-visible', 'below-one'])
        expect(chooseBlockedJumpTarget({
            direction: 'down',
            above: [],
            below: ['below-one'],
            visited,
            fallbackOrder: ['pinned-visible', 'below-one', 'filtered-out']
        })).toBe('filtered-out')
    })

    it('prefers an unvisited directional candidate over the fallback order', () => {
        const visited = new Set(['near-above'])
        expect(chooseBlockedJumpTarget({
            direction: 'up',
            above: ['far-above', 'near-above'],
            below: [],
            visited,
            fallbackOrder: ['far-above', 'near-above']
        })).toBe('far-above')
    })

    it('still returns a target when every candidate has already been visited', () => {
        // Defensive only: the caller clears `visited` before this can happen
        // in practice, but the picker must not return an empty id.
        const visited = new Set(['only-one'])
        expect(chooseBlockedJumpTarget({
            direction: 'down',
            above: [],
            below: ['only-one'],
            visited,
            fallbackOrder: ['only-one']
        })).toBe('only-one')
    })
})

describe('computeOpenSessionTickRatio', () => {
    it('maps the centered scroll offset into the thumb travel range, then projects onto the thumb center', () => {
        expect(computeOpenSessionTickRatio({
            scrollHeight: 1000,
            clientHeight: 400,
            contentOffsetTop: 200,
            targetHeight: 40,
        })).toBeCloseTo(0.22)
    })

    it("projects onto the thumb's physical center travel, not the full rail", () => {
        // A 400px viewport in 800px of content gives a proportionally-sized
        // 200px thumb. A row centered at content offset 560 requires
        // scrollTop 360 (560 - clientHeight/2), which is 90% of the 400px
        // scroll range — but the thumb's CENTER only travels across
        // (clientHeight - thumbHeight) = 200px, inset by half its own height
        // from each end. Placing the mark at 90% of the full rail (360px)
        // would put it well past where the thumb's center can ever reach
        // (280px, i.e. 70% of the rail).
        expect(computeOpenSessionTickRatio({
            scrollHeight: 800,
            clientHeight: 400,
            contentOffsetTop: 540,
            targetHeight: 40,
        })).toBeCloseTo(0.7)
    })

    it('insets from the rail edges by half the thumb height, even at the scroll extremes', () => {
        // The thumb's center never reaches the literal rail edges: at
        // scrollTop 0 its center sits at `thumbHeight / 2`, and symmetrically
        // at the bottom. Scroll-ratio clamping still happens underneath this
        // (both of these call with out-of-range contentOffsetTop), but the
        // observable rail position is the inset center, not 0%/100%.
        expect(computeOpenSessionTickRatio({
            scrollHeight: 1000,
            clientHeight: 400,
            contentOffsetTop: -10,
            targetHeight: 20,
        })).toBeCloseTo(0.2)
        expect(computeOpenSessionTickRatio({
            scrollHeight: 1000,
            clientHeight: 400,
            contentOffsetTop: 990,
            targetHeight: 40,
        })).toBeCloseTo(0.8)
    })

    it('hides when the list does not overflow (no scrollbar)', () => {
        expect(computeOpenSessionTickRatio({
            scrollHeight: 300,
            clientHeight: 400,
            contentOffsetTop: 40,
            targetHeight: 40,
        })).toBeNull()
    })

    it('hides when the row has no laid-out height', () => {
        expect(computeOpenSessionTickRatio({
            scrollHeight: 1000,
            clientHeight: 400,
            contentOffsetTop: 200,
            targetHeight: 0,
        })).toBeNull()
    })
})

describe('isSessionRowInsideCollapsedPanel', () => {
    it('finds a collapsed ancestor even when a closer panel is open', () => {
        // Nested groups: an inner member-session panel can stay open while
        // its outer project panel closes. `closest()` on `.collapsible-panel`
        // alone would stop at the nearer, open panel and miss the outer one.
        document.body.innerHTML = `
            <div class="collapsible-panel">
                <div class="collapsible-panel" data-open="">
                    <div id="row"></div>
                </div>
            </div>
        `
        const row = document.getElementById('row')!
        expect(isSessionRowInsideCollapsedPanel(row)).toBe(true)
    })

    it('returns false when every ancestor panel is open', () => {
        document.body.innerHTML = `
            <div class="collapsible-panel" data-open="">
                <div class="collapsible-panel" data-open="">
                    <div id="row"></div>
                </div>
            </div>
        `
        const row = document.getElementById('row')!
        expect(isSessionRowInsideCollapsedPanel(row)).toBe(false)
    })

    it('returns false when there is no panel ancestor at all', () => {
        document.body.innerHTML = '<div id="row"></div>'
        const row = document.getElementById('row')!
        expect(isSessionRowInsideCollapsedPanel(row)).toBe(false)
    })
})

describe('shouldShowOpenSessionTick', () => {
    it('shows only when the open session row is present, not collapsed away, and off screen', () => {
        expect(shouldShowOpenSessionTick({
            selectedSessionId: 's-1',
            rowFound: true,
            insideCollapsedPanel: false,
            rowFullyVisible: false,
            tickRatio: 0.4,
        })).toBe(true)
    })

    it('hides when nothing is open, the row is missing, collapsed, visible, or the ratio is null', () => {
        expect(shouldShowOpenSessionTick({
            selectedSessionId: null,
            rowFound: true,
            insideCollapsedPanel: false,
            rowFullyVisible: false,
            tickRatio: 0.4,
        })).toBe(false)
        expect(shouldShowOpenSessionTick({
            selectedSessionId: 's-1',
            rowFound: false,
            insideCollapsedPanel: false,
            rowFullyVisible: false,
            tickRatio: 0.4,
        })).toBe(false)
        expect(shouldShowOpenSessionTick({
            selectedSessionId: 's-1',
            rowFound: true,
            insideCollapsedPanel: true,
            rowFullyVisible: false,
            tickRatio: 0.4,
        })).toBe(false)
        expect(shouldShowOpenSessionTick({
            selectedSessionId: 's-1',
            rowFound: true,
            insideCollapsedPanel: false,
            rowFullyVisible: false,
            tickRatio: null,
        })).toBe(false)
        // The row's own highlight already marks it while visible — the mark
        // hides rather than risk sitting beside a different row (#2639).
        expect(shouldShowOpenSessionTick({
            selectedSessionId: 's-1',
            rowFound: true,
            insideCollapsedPanel: false,
            rowFullyVisible: true,
            tickRatio: 0.4,
        })).toBe(false)
    })
})

describe('isSessionRowFullyVisible', () => {
    it('is true only when the row sits entirely within the container viewport', () => {
        const container = { top: 0, bottom: 400 }
        expect(isSessionRowFullyVisible(container, { top: 50, bottom: 90 })).toBe(true)
        expect(isSessionRowFullyVisible(container, { top: 0, bottom: 400 })).toBe(true)
    })

    it('is false when the row extends above, below, or entirely outside the viewport', () => {
        const container = { top: 0, bottom: 400 }
        expect(isSessionRowFullyVisible(container, { top: -10, bottom: 30 })).toBe(false)
        expect(isSessionRowFullyVisible(container, { top: 380, bottom: 420 })).toBe(false)
        expect(isSessionRowFullyVisible(container, { top: 500, bottom: 540 })).toBe(false)
    })
})

describe('computeEffectiveViewportTop', () => {
    it('extends past a sticky header currently pinned at the container top', () => {
        // Header is pinned exactly at the container's top edge and extends
        // 40px down — anything above 40px is covered, not visible.
        expect(computeEffectiveViewportTop(0, [{ top: 0, bottom: 40 }])).toBe(40)
    })

    it('ignores a sticky header that is not currently pinned (still in normal flow, scrolled past)', () => {
        // The header's natural position is below the container top, so it
        // isn't stuck there yet and covers nothing.
        expect(computeEffectiveViewportTop(0, [{ top: 120, bottom: 160 }])).toBe(0)
    })

    it('takes the lowest covered point across multiple pinned headers', () => {
        expect(computeEffectiveViewportTop(0, [{ top: 0, bottom: 40 }, { top: -5, bottom: 75 }])).toBe(75)
    })

    it('is a no-op with no sticky headers', () => {
        expect(computeEffectiveViewportTop(10, [])).toBe(10)
    })
})
