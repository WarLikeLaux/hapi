import { useScratchlistSessionIds } from '@/hooks/queries/useScratchlistSessionIds'
import { safeCopyToClipboard } from '@/lib/clipboard'
import { useProjectPreferences } from '@/hooks/useProjectPreferences'
import { SessionItemActions } from '@/components/SessionItemActions'
import { SESSION_LIST_ITEM_CLASS } from '@/components/SessionRowLayout'
import type { SessionGroup as ChatGroup } from '@hapi/protocol'
import { SessionGroupRows } from '@/components/SessionGroups'
import { presentSessionGroup, type GroupSection } from '@/lib/sessionGroups'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { SessionListScrollAnchor } from './SessionListScrollAnchor'
import type { SessionSummary } from '@/types/api'
import { SESSION_LIFECYCLE_PARKED } from '@hapi/protocol'
import type { ApiClient } from '@/api/client'
import {
    buildSessionSearchScoreIndex,
    sessionMatchesQuery,
    sortSessionsBySearchRelevance,
} from '@/lib/sessionListSearch'
import type { SessionSearchScoreIndex } from '@/lib/sessionListSearch'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { CopyIcon, CheckIcon, MarkAllReadIcon } from '@/components/icons'
import { useNavigate, useParams } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import type { ExternalConversation } from '@hapi/protocol/messengers'
import { queryKeys } from '@/lib/query-keys'
import { useMinuteTick } from '@/hooks/useMinuteTick'
import { useFreshChatsWindow, getFreshChatsWindowMs } from '@/hooks/useFreshChatsWindow'
import {
    isNewEmptySession,
    getActiveSessionSortAt,
    mergeSidebarChatRows,
    selectFreshSidebarConversations,
    type SidebarChatRow,
} from '@/lib/freshSidebarChats'
import { formatRelativeTime } from '@/lib/relativeTime'
import { ExternalDeliveryStatus } from '@/components/ExternalDeliveryStatus'
import { ConversationAvatar } from '@/components/ConversationAvatar'

const EMPTY_FRESH_CHATS: ExternalConversation[] = []

function PinnedSectionIcon(props: { className?: string }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className={props.className} aria-hidden="true">
            <path d="M12 17v5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
            <path d="M5 17h14" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
            <path d="M7 4V2h10v2l-2 5v4l2 2H7l2-2V9Z" />
        </svg>
    )
}

function SectionActivityIcon({ section }: { section: string }) {
    if (section === 'working-section') return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5 shrink-0 text-[var(--app-badge-success-text)]" aria-hidden="true"><path d="M12 2v4m0 12v4M4.93 4.93l2.83 2.83m8.48 8.48 2.83 2.83M2 12h4m12 0h4M4.93 19.07l2.83-2.83m8.48-8.48 2.83-2.83" /></svg>
    if (section === 'active-section') return <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 shrink-0 text-[var(--app-link)]" aria-hidden="true"><circle cx="12" cy="12" r="6" /></svg>
    return null
}

function MoreHorizontalIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
            aria-hidden="true"
        >
            <circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none" />
            <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
            <circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none" />
        </svg>
    )
}

/** Narrow-header overflow for shed secondary actions (tiann/hapi#2039). */
function SessionListHeaderOverflow(props: { children: ReactNode }) {
    const { t } = useTranslation()
    return (
        <Popover.Root>
            <Popover.Trigger asChild>
                <button
                    type="button"
                    data-testid="session-list-header-overflow"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--app-hint)] transition-colors hover:bg-[var(--app-subtle-bg)] hover:text-[var(--app-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)]"
                    title={t('sessions.toolbar.more')}
                    aria-label={t('sessions.toolbar.more')}
                >
                    <MoreHorizontalIcon className="h-5 w-5" />
                </button>
            </Popover.Trigger>
            <Popover.Portal>
                <Popover.Content
                    align="end"
                    sideOffset={6}
                    className="z-50 flex max-w-[min(100vw-1rem,20rem)] flex-wrap items-center justify-end gap-1 rounded-xl border border-[var(--app-border)] bg-[var(--app-bg)] p-1.5 shadow-xl"
                >
                    {props.children}
                </Popover.Content>
            </Popover.Portal>
        </Popover.Root>
    )
}
import { cn } from '@/lib/utils'
import { isWorkingSession } from '@/lib/navigationBadges'
import { useTranslation } from '@/lib/use-translation'
import { SessionContextPicker } from '@/components/SessionContextPicker'
import {
    type SessionContextId,
} from '@/lib/sessionContexts'
import { DEFAULT_SESSION_PREVIEW_LIMIT, useSessionPreviewLimit } from '@/hooks/useSessionPreviewLimit'
import { useSessionListStatusMode } from '@/hooks/useSessionListStatusMode'
import { useShowActiveSessionsOnly } from '@/hooks/useShowActiveSessionsOnly'
import { usePinInProgressSessions } from '@/hooks/usePinInProgressSessions'
import { useShowProjectGroups } from '@/hooks/useShowProjectGroups'
import { classifyVisibleSessionAttention, getSessionUnreadActivityAt } from '@/lib/sessionAttention'
import {
    getSessionLastSeenAt,
    getSessionLastSeenSnapshot,
    getSessionManualUnreadAt,
    getUnreadSessionCount,
    markAllSessionsSeen,
    useSessionLastSeenVersion
} from '@/lib/sessionLastSeen'
import { useSessionRowTooltipIds } from '@/components/HoverTooltip'
import { getSessionTitle, hasSessionTitleSignal } from '@/lib/sessionTitle'
import { getWorktreeSessionLabel } from '@/lib/sessionWorktreeLabel'
import { formatReopenError } from '@/lib/reopenError'
import { resolveCursorReopenGate } from '@/lib/sessionResume'
import { getSessionProjectLabel, getSessionProjectPath } from '@/lib/sessionProjectLabel'
import { retargetSharePendingTransfer } from '@/lib/sharePendingState'
import type { Machine } from '@/types/api'
import { getMachinePlatform, presentMachineHealth } from '@/lib/machineHealth'
import { MachineFilterBar, MachineFilterMenu } from '@/components/MachineFilterBar'
import { useSessionListMachineFilter } from '@/hooks/useSessionListMachineFilter'
import { useTransientScrollbar } from '@/hooks/useTransientScrollbar'
import { SessionRowSummary, type SessionActivityTimeBasis } from '@/components/SessionRowSummary'
import { Spinner } from '@/components/Spinner'
import { getPathDisplayName, getPathDisplayNames } from '@/utils/path'
import { useAnchoredMenu } from '@/hooks/useAnchoredMenu'
import { useSessionGitBranch } from '@/hooks/queries/useSessionGitBranch'
import { MessageSearchResults } from '@/components/MessageSearchResults'
import { useMessageSearch } from '@/hooks/queries/useMessageSearch'
import { transferComposerDraftThenNavigate } from '@/lib/composer-draft-transfer'
import { useToast } from '@/lib/toast-context'
import {
    shedToolbarSlots,
    toolbarActionBudget,
    TOOLBAR_GAP_PX,
    TOOLBAR_ICON_PX,
    TOOLBAR_MORE_PX,
    type ToolbarShedSlot
} from '@/components/sessionToolbarShed'

/** Hit targets that must stay visible when collapsed: search and clear. */
function measureSearchChrome(search: HTMLElement): number {
    const parts = [...search.querySelectorAll<HTMLElement>('[data-toolbar-chrome]')]
    if (parts.length === 0) return search.offsetWidth
    const gap = Number.parseFloat(getComputedStyle(search).columnGap) || 0
    const trigger = search.querySelector('button')
    const triggerStyle = trigger ? getComputedStyle(trigger) : null
    const triggerPad = triggerStyle
        ? (Number.parseFloat(triggerStyle.paddingLeft) || 0) + (Number.parseFloat(triggerStyle.paddingRight) || 0)
        : 0
    return parts.reduce((sum, el) => sum + el.offsetWidth, 0) + triggerPad + gap * Math.max(0, parts.length - 1)
}

export type SessionToolbarExtra = {
    id: string
    /** Higher sheds into More first. See sessionToolbarShed.ts. */
    keep: number
    node: ReactNode
    widthPx?: number
}

export { getWorktreeSessionLabel } from '@/lib/sessionWorktreeLabel'

type SessionGroup = {
    key: string
    directory: string
    displayName: string
    machineId: string | null
    sessions: SessionSummary[]
    latestUserMessageAt: number
    latestUpdatedAt: number
    hasActiveSession: boolean
    hasPinnedSession: boolean
}

type ProjectMenuState = {
    key: string
    title: string
    directory: string
    sessions: SessionSummary[]
    anchorPoint: { x: number; y: number }
}

function getSessionProjectDirectory(session: SessionSummary): string {
    return session.metadata?.worktree?.basePath ?? session.metadata?.path ?? 'Other'
}

function getSessionProjectKey(session: SessionSummary): string {
    return `${session.metadata?.machineId ?? UNKNOWN_MACHINE_ID}::${getSessionProjectDirectory(session)}`
}

/**
 * Sessions that warrant the optional pinned top sections.
 * Any connected session floats — a session that just finished executing stays
 * visible at the top (Active tier) because the operator usually continues the
 * conversation; only disconnected sessions fall into directory groups.
 */
function isPinnedInProgressSession(session: SessionSummary): boolean {
    if (session.active) return true
    // Parked sessions float in the top Idle section, mirroring keepalive-idle.
    return session.metadata?.lifecycleState === SESSION_LIFECYCLE_PARKED
}

export type SessionTimeRange = {
    start: number | null
    end: number | null
}

function parseLocalDate(value: string): Date | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (!match) return null
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const date = new Date(year, month - 1, day)
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
    return date
}

export function getSessionTimeRange(start: string, end: string): SessionTimeRange | null {
    const startDate = parseLocalDate(start)
    const endDate = parseLocalDate(end)
    if (!startDate || !endDate) return null
    if (endDate) endDate.setDate(endDate.getDate() + 1)
    return { start: startDate.getTime(), end: endDate.getTime() }
}

export function sessionMatchesTimeRange(session: SessionSummary, range: SessionTimeRange | null): boolean {
    if (!range) return true
    if (range.start !== null && session.updatedAt < range.start) return false
    if (range.end !== null && session.updatedAt >= range.end) return false
    return true
}

function SessionsEmptyState(props: {
    onNewSession: () => void
    onBrowse?: () => void
}) {
    const { t } = useTranslation()
    return (
        <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
            <svg
                xmlns="http://www.w3.org/2000/svg"
                width="44"
                height="44"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-[var(--app-hint)] opacity-60"
            >
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M3 9h18" />
                <path d="M8 14h8" />
                <path d="M8 17h5" />
            </svg>
            <div className="text-base font-medium text-[var(--app-fg)]">
                {t('sessions.empty.title')}
            </div>
            <div className="max-w-sm text-sm text-[var(--app-hint)]">
                {t('sessions.empty.hint')}
            </div>
            <div className="flex items-center gap-2 mt-2">
                <button
                    type="button"
                    onClick={props.onNewSession}
                    className="px-4 py-1.5 text-sm rounded-lg bg-[var(--app-button)] text-[var(--app-button-text)] font-medium hover:opacity-90 transition-opacity"
                >
                    {t('sessions.empty.startSession')}
                </button>
                {props.onBrowse && (
                    <button
                        type="button"
                        onClick={props.onBrowse}
                        className="px-4 py-1.5 text-sm rounded-lg border border-[var(--app-border)] text-[var(--app-fg)] hover:bg-[var(--app-subtle-bg)] transition-colors"
                    >
                        {t('sessions.empty.browse')}
                    </button>
                )}
            </div>
        </div>
    )
}

type MachineGroup = {
    machineId: string | null
    label: string
    totalSessions: number
    latestUserMessageAt: number
}

export const UNKNOWN_MACHINE_ID = '__unknown__'
export const GROUP_SESSION_PREVIEW_LIMIT = DEFAULT_SESSION_PREVIEW_LIMIT
export const RECENT_SESSION_BATCH_SIZE = 5

export function getSessionUserActivityAt(session: SessionSummary): number {
    return session.lastUserMessageAt || session.createdAt || session.updatedAt
}

export function sortSessionsByUserActivity(sessions: SessionSummary[]): SessionSummary[] {
    return [...sessions].sort((a, b) => {
        const activityDelta = getSessionUserActivityAt(a) - getSessionUserActivityAt(b)
        return activityDelta || a.id.localeCompare(b.id)
    })
}

export function sortSessionsByNewestUserActivity(sessions: SessionSummary[]): SessionSummary[] {
    return [...sessions].sort((a, b) => {
        const activityDelta = getSessionUserActivityAt(b) - getSessionUserActivityAt(a)
        return activityDelta || a.id.localeCompare(b.id)
    })
}

export function sortSessionsByNewestAgentActivity(sessions: SessionSummary[]): SessionSummary[] {
    return [...sessions].sort((a, b) => (
        getSessionUnreadActivityAt(b) - getSessionUnreadActivityAt(a) || a.id.localeCompare(b.id)
    ))
}

export function getEmptySessionTime(session: SessionSummary): number {
    return session.createdAt || session.activeAt || session.updatedAt || 0
}

export function sortActiveSessions(sessions: SessionSummary[]): SessionSummary[] {
    return [...sessions].sort((a, b) => {
        const aEmpty = isNewEmptySession(a)
        const bEmpty = isNewEmptySession(b)
        if (aEmpty && !bEmpty) return -1
        if (!aEmpty && bEmpty) return 1
        if (aEmpty && bEmpty) {
            const timeA = getEmptySessionTime(a)
            const timeB = getEmptySessionTime(b)
            return timeB - timeA || a.id.localeCompare(b.id)
        }
        return getActiveSessionSortAt(b) - getActiveSessionSortAt(a) || a.id.localeCompare(b.id)
    })
}

export function getSessionDedupKey(session: SessionSummary): string | null {
    const agentId = session.metadata?.agentSessionId?.trim()
    if (!agentId) return null
    // Scope by flavor: agentSessionId is flattened from native ids and can retain a
    // stale cross-flavor value (codexSessionId ?? claudeSessionId ?? ...).
    return `${session.metadata?.flavor ?? 'unknown'}:${agentId}`
}

export function deduplicateSessionsByAgentId(sessions: SessionSummary[], selectedSessionId?: string | null): SessionSummary[] {
    const byAgentId = new Map<string, SessionSummary>()
    const result: SessionSummary[] = []
    const compare = (a: SessionSummary, b: SessionSummary): number => {
        // Active session always wins — it's the live connection
        if (a.active !== b.active) return a.active ? -1 : 1
        // Among inactive duplicates, keep the selected one visible
        if (a.id === selectedSessionId) return -1
        if (b.id === selectedSessionId) return 1
        // Preserve an explicit pin when otherwise choosing by recency
        if (Boolean(a.globalPinned) !== Boolean(b.globalPinned)) return a.globalPinned ? -1 : 1
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
        return b.updatedAt - a.updatedAt
    }

    for (const session of sessions) {
        const dedupKey = getSessionDedupKey(session)
        if (!dedupKey) {
            result.push(session)
            continue
        }
        const current = byAgentId.get(dedupKey)
        if (!current) {
            byAgentId.set(dedupKey, session)
            continue
        }
        if (compare(session, current) < 0) byAgentId.set(dedupKey, session)
    }

    for (const session of byAgentId.values()) result.push(session)
    return result
}

export function isSidebarEmptySessionStub(session: SessionSummary): boolean {
    if (session.active || session.hasConversationContent) return false
    const meta = session.metadata
    if (!meta) return true
    if (meta.agentSessionId?.trim()) return false
    if (hasSessionTitleSignal(session)) return false
    return true
}

export function shouldShowSessionInSidebar(session: SessionSummary, selectedSessionId?: string | null): boolean {
    if (session.id === selectedSessionId) return true
    if (session.active || session.pinned || session.globalPinned) return true
    return !isSidebarEmptySessionStub(session)
}

export function prepareSidebarSessions(sessions: SessionSummary[], selectedSessionId?: string | null): SessionSummary[] {
    return deduplicateSessionsByAgentId(sessions, selectedSessionId)
        .filter(session => shouldShowSessionInSidebar(session, selectedSessionId))
}

// "Active sessions only" view: hide inactive sessions, but never hide the one the
// operator currently has open — otherwise toggling the filter would yank the
// selected session out from under them. Parked sessions stay too: the process
// is stopped but the row is resumable via reopen, not a dead row.
export function filterActiveSessionsOnly(sessions: SessionSummary[], selectedSessionId?: string | null): SessionSummary[] {
    return sessions.filter(session => (
        session.active
        || session.pinned
        || session.globalPinned
        || session.id === selectedSessionId
        || session.metadata?.lifecycleState === SESSION_LIFECYCLE_PARKED
    ))
}

// Paginated session previews move one batch at a time in either direction.
// Counts always stay within the configured preview floor and the group total.
export function getNextSessionVisibleCount(current: number, step: number, total: number): number {
    return Math.min(current + Math.max(1, step), total)
}

export function getPreviousSessionVisibleCount(current: number, step: number): number {
    const normalizedStep = Math.max(1, step)
    return Math.max(normalizedStep, current - normalizedStep)
}

export function groupSessionsByDirectory(
    sessions: SessionSummary[],
    displayNames?: ReadonlyMap<string, string>
): SessionGroup[] {
    const groups = new Map<string, { directory: string; machineId: string | null; sessions: SessionSummary[] }>()

    sessions.forEach(session => {
        const path = getSessionProjectDirectory(session)
        const machineId = session.metadata?.machineId ?? null
        const key = getSessionProjectKey(session)
        if (!groups.has(key)) {
            groups.set(key, {
                directory: path,
                machineId,
                sessions: []
            })
        }
        groups.get(key)!.sessions.push(session)
    })

    return Array.from(groups.entries())
        .map(([key, group]) => {
            const sortedSessions = sortSessionsByUserActivity(group.sessions)
            const latestUserMessageAt = group.sessions.reduce(
                (max, s) => Math.max(max, getSessionUserActivityAt(s)),
                -Infinity
            )
            const latestUpdatedAt = group.sessions.reduce(
                (max, s) => Math.max(max, s.updatedAt),
                -Infinity
            )
            const displayName = displayNames?.get(group.directory) ?? getPathDisplayName(group.directory)

            return {
                key,
                directory: group.directory,
                displayName,
                machineId: group.machineId,
                sessions: sortedSessions,
                latestUserMessageAt,
                latestUpdatedAt,
                hasActiveSession: group.sessions.some((session) => session.active),
                hasPinnedSession: group.sessions.some((session) => session.pinned),
            }
        })
        .sort((a, b) => {
            const activityDelta = a.latestUserMessageAt - b.latestUserMessageAt
            return activityDelta || a.key.localeCompare(b.key)
        })
}

/**
 * Apply upstream relevance without replacing the fork's activity ordering when
 * scores tie. Project pins remain one contiguous block so the divider cannot
 * jump back and forth through a search result.
 */
function sortSessionsBySearchRelevancePreservingForkOrder(
    sessions: readonly SessionSummary[],
    index: SessionSearchScoreIndex,
    preserveProjectPins = false
): SessionSummary[] {
    const rankBucket = (bucket: readonly SessionSummary[]) => bucket
        .map((session, originalIndex) => ({ session, originalIndex }))
        .sort((a, b) => (
            (index.scores.get(b.session.id) ?? 0) - (index.scores.get(a.session.id) ?? 0)
            || a.originalIndex - b.originalIndex
        ))
        .map(({ session }) => session)

    if (!preserveProjectPins) return rankBucket(sessions)
    return [
        ...rankBucket(sessions.filter((session) => session.pinned)),
        ...rankBucket(sessions.filter((session) => !session.pinned)),
    ]
}

function rankSessionGroupsBySearchRelevancePreservingForkOrder(
    groups: readonly SessionGroup[],
    index: SessionSearchScoreIndex
): SessionGroup[] {
    return groups
        .map((group, originalIndex) => ({
            group: {
                ...group,
                sessions: sortSessionsBySearchRelevancePreservingForkOrder(group.sessions, index, true),
            },
            originalIndex,
            score: Math.max(...group.sessions.map((session) => index.scores.get(session.id) ?? 0)),
        }))
        .sort((a, b) => b.score - a.score || a.originalIndex - b.originalIndex)
        .map(({ group }) => group)
}


export function expandSelectedSessionCollapseOverrides(
    overrides: Map<string, boolean>,
    group: { key: string }
): Map<string, boolean> {
    // Keep auto-expanded paths open after selection moves so content above the
    // clicked row does not collapse and displace the sidebar viewport.
    if (overrides.get(group.key) === false) {
        return overrides
    }

    const next = new Map(overrides)
    next.set(group.key, false)
    return next
}

function groupByMachine(
    sessions: readonly SessionSummary[],
    resolveMachineLabel: (id: string | null) => string
): MachineGroup[] {
    const map = new Map<string, MachineGroup>()
    for (const session of sessions) {
        const machineId = session.metadata?.machineId ?? null
        const key = machineId ?? UNKNOWN_MACHINE_ID
        let mg = map.get(key)
        if (!mg) {
            mg = {
                machineId,
                label: resolveMachineLabel(machineId),
                totalSessions: 0,
                latestUserMessageAt: 0,
            }
            map.set(key, mg)
        }
        mg.totalSessions += 1
        mg.latestUserMessageAt = Math.max(mg.latestUserMessageAt, getSessionUserActivityAt(session))
    }
    return [...map.values()].sort((a, b) => {
        const activityDelta = a.latestUserMessageAt - b.latestUserMessageAt
        return activityDelta || a.label.localeCompare(b.label)
    })
}

function CopyPathButton({ path, className }: { path: string; className?: string }) {
    const [copied, setCopied] = useState(false)
    const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

    const handleClick = async (event: React.MouseEvent) => {
        event.stopPropagation()
        try {
            await safeCopyToClipboard(path)
            setCopied(true)
            clearTimeout(timerRef.current)
            timerRef.current = setTimeout(() => setCopied(false), 1500)
        } catch {
            setCopied(false)
        }
    }

    useEffect(() => () => clearTimeout(timerRef.current), [])

    return (
        <button
            type="button"
            className={`shrink-0 p-0.5 rounded transition-colors ${copied ? 'text-[var(--app-badge-success-text)]' : 'text-[var(--app-hint)] hover:text-[var(--app-fg)]'} ${className ?? ''}`}
            title={copied ? 'Copied!' : `Copy: ${path}`}
            onClick={handleClick}
        >
            {copied
                ? <CheckIcon className="h-3.5 w-3.5" />
                : <CopyIcon className="h-3.5 w-3.5" />
            }
        </button>
    )
}


function SearchIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
        </svg>
    )
}

function XIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
        </svg>
    )
}

function PlusIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
    )
}

function ChevronIcon(props: { className?: string; collapsed?: boolean }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`${props.className ?? ''} transition-transform duration-200 ${props.collapsed ? '' : 'rotate-90'}`}
        >
            <polyline points="9 18 15 12 9 6" />
        </svg>
    )
}

function ProjectTrashIcon(props: { className?: string }) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={props.className} aria-hidden="true">
            <path d="M3 6h18" />
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
            <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
        </svg>
    )
}

function ProjectActionMenu(props: {
    state: ProjectMenuState | null
    onClose: () => void
    onDelete: (target: ProjectMenuState) => void
    currentContext?: SessionContextId
    onSetContext?: (context: SessionContextId | null) => void
}) {
    const { t } = useTranslation()
    const anchorPoint = props.state?.anchorPoint ?? { x: 0, y: 0 }
    const { menuRef, menuStyle } = useAnchoredMenu({
        isOpen: props.state !== null,
        onClose: props.onClose,
        anchorPoint,
        align: 'start',
    })

    if (!props.state) return null
    const target = props.state

    return (
        <div
            ref={menuRef}
            className="fixed z-50 box-border w-max max-w-[calc(100vw-16px)] rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] p-1 shadow-lg animate-menu-pop"
            style={menuStyle}
        >
            <div className="max-w-64 truncate px-3 py-1.5 text-xs font-medium text-[var(--app-hint)]" title={target.title}>
                {target.title}
            </div>
            {props.onSetContext ? (
                <div className="border-b border-[var(--app-border)] pb-1 mb-1">
                    <div className="px-3 py-1 text-[11px] font-semibold text-[var(--app-hint)] uppercase tracking-wider">
                        {t('sessions.context.setLabel')}
                    </div>
                    <SessionContextPicker
                        currentContext={props.currentContext}
                        onClose={props.onClose}
                        onSelect={(ctx) => props.onSetContext?.(ctx)}
                    />
                </div>
            ) : null}
            <div role="menu">
                <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-3 rounded-md py-2 pl-3 pr-6 text-left text-base text-red-500 transition-colors hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                    onClick={() => {
                        props.onClose()
                        props.onDelete(target)
                    }}
                >
                    <ProjectTrashIcon className="h-[18px] w-[18px] shrink-0" />
                    {t('sessions.project.deleteAll')}
                </button>
            </div>
        </div>
    )
}

function SessionPreviewArrowIcon(props: { direction: 'up' | 'down'; className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
            aria-hidden="true"
        >
            {props.direction === 'up' ? (
                <path d="M12 19V5m-6 6 6-6 6 6" />
            ) : (
                <path d="M12 5v14m6-6-6 6-6-6" />
            )}
        </svg>
    )
}

export { getSessionTitle } from '@/lib/sessionTitle'
export { sessionMatchesQuery } from '@/lib/sessionListSearch'

export function normalizeSearch(value: string | null | undefined): string {
    return (value ?? '').trim().toLowerCase()
}


export function getVisibleSessionPreview(
    sessions: SessionSummary[],
    options: {
        expanded?: boolean
        selectedSessionId?: string | null
        limit?: number
    } = {}
): SessionSummary[] {
    const limit = options.limit ?? GROUP_SESSION_PREVIEW_LIMIT
    if (options.expanded || sessions.length <= limit) return sessions

    const requiredIds = new Set<string>()
    for (const session of sessions) {
        if (session.active && session.pendingRequestsCount > 0) requiredIds.add(session.id)
    }
    if (options.selectedSessionId && sessions.some(session => session.id === options.selectedSessionId)) {
        requiredIds.add(options.selectedSessionId)
    }

    const firstRecentIndex = Math.max(0, sessions.length - limit)
    const visible: SessionSummary[] = sessions.filter((session, index) => {
        return index >= firstRecentIndex || requiredIds.has(session.id)
    })

    for (let index = 0; visible.length > limit && index < visible.length;) {
        const session = visible[index]
        if (!session || requiredIds.has(session.id)) {
            index += 1
            continue
        }
        visible.splice(index, 1)
    }

    return visible
}

export function shouldShowPinnedDivider(sessions: SessionSummary[], index: number): boolean {
    if (index <= 0 || index >= sessions.length) return false
    return Boolean(sessions[index - 1]?.pinned) && !sessions[index]?.pinned
}

function CalendarIcon(props: { className?: string }) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={props.className}>
            <rect x="3" y="5" width="18" height="16" rx="2" />
            <path d="M16 3v4M8 3v4M3 10h18" />
        </svg>
    )
}

function formatDateValue(date: Date): string {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
}

function SessionDateRangePicker(props: {
    start: string
    end: string
    sessionActivityDates: ReadonlySet<string>
    onChange: (start: string, end: string) => void
    onClear: () => void
    onClose: () => void
    align: 'left' | 'right'
}) {
    const { t } = useTranslation()
    const initialDate = parseLocalDate(props.start) ?? new Date()
    const [visibleMonth, setVisibleMonth] = useState(() => new Date(initialDate.getFullYear(), initialDate.getMonth(), 1))
    const today = formatDateValue(new Date())
    const firstWeekday = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1).getDay()
    const daysInMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0).getDate()
    const weekdays = Array.from({ length: 7 }, (_, day) => (
        new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }).format(new Date(2026, 5, 7 + day))
    ))

    const selectDate = (value: string) => {
        if (!props.start || props.end) {
            props.onChange(value, '')
            return
        }
        props.onChange(value < props.start ? value : props.start, value < props.start ? props.start : value)
        props.onClose()
    }

    return (
        <div className={cn(
            'absolute top-full z-30 mt-2 w-72 rounded-xl border border-[var(--app-border)] bg-[var(--app-bg)] p-3 shadow-xl',
            props.align === 'left' ? 'left-0' : 'right-0'
        )}>
            <div className="mb-2 flex items-center justify-between">
                <button
                    type="button"
                    onClick={() => setVisibleMonth(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() - 1, 1))}
                    className="rounded-lg p-1.5 text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)] hover:text-[var(--app-fg)]"
                    aria-label={t('sessions.timeFilter.previousMonth')}
                >
                    <span aria-hidden="true">‹</span>
                </button>
                <div className="text-sm font-medium">
                    {visibleMonth.toLocaleDateString(undefined, { year: 'numeric', month: 'long' })}
                </div>
                <button
                    type="button"
                    onClick={() => setVisibleMonth(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1))}
                    className="rounded-lg p-1.5 text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)] hover:text-[var(--app-fg)]"
                    aria-label={t('sessions.timeFilter.nextMonth')}
                >
                    <span aria-hidden="true">›</span>
                </button>
            </div>
            <div className="mb-1 grid grid-cols-7 text-center text-[10px] text-[var(--app-hint)]">
                {weekdays.map((weekday, index) => <div key={`${weekday}-${index}`} className="py-1">{weekday}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-0.5">
                {Array.from({ length: firstWeekday }, (_, index) => <div key={`blank-${index}`} />)}
                {Array.from({ length: daysInMonth }, (_, index) => {
                    const date = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), index + 1)
                    const value = formatDateValue(date)
                    const isToday = value === today
                    const isEndpoint = value === props.start || value === props.end
                    const isInRange = Boolean(props.start && props.end && value > props.start && value < props.end)
                    const hasSessionActivity = props.sessionActivityDates.has(value)
                    const dateLabel = date.toLocaleDateString()
                    const activityLabel = hasSessionActivity
                        ? t('sessions.timeFilter.dayWithActivity', { date: dateLabel })
                        : dateLabel
                    return (
                        <button
                            key={value}
                            type="button"
                            onClick={() => selectDate(value)}
                            aria-label={activityLabel}
                            aria-current={isToday ? 'date' : undefined}
                            title={hasSessionActivity ? activityLabel : undefined}
                            className={cn(
                                'h-8 rounded-lg text-xs transition-colors',
                                isEndpoint && 'bg-[var(--app-button)] text-[var(--app-button-text)]',
                                isInRange && 'bg-[var(--app-link)]/15 text-[var(--app-link)]',
                                !isEndpoint && !isInRange && isToday && 'bg-[var(--app-subtle-bg)]',
                                !isEndpoint && !isInRange && hasSessionActivity && 'text-[var(--app-fg)] hover:bg-[var(--app-subtle-bg)]',
                                !isEndpoint && !isInRange && !hasSessionActivity && 'text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)]'
                            )}
                        >
                            {index + 1}
                        </button>
                    )
                })}
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-[var(--app-divider)] pt-2 text-xs">
                <span className="text-[var(--app-hint)]">
                    {!props.start
                        ? t('sessions.timeFilter.pickStart')
                        : !props.end
                            ? t('sessions.timeFilter.pickEnd')
                            : `${props.start} – ${props.end}`}
                </span>
                {props.start ? (
                    <button type="button" onClick={props.onClear} className="text-[var(--app-link)]">
                        {t('sessions.timeFilter.clear')}
                    </button>
                ) : null}
            </div>
        </div>
    )
}

export function SessionListSearch(props: {
    value: string
    excludeMatches?: boolean
    onExcludeMatchesChange?: (exclude: boolean) => void
    onChange: (value: string) => void
    customStart?: string
    customEnd?: string
    sessionActivityDates?: ReadonlySet<string>
    onDateRangeChange?: (start: string, end: string) => void
    onOpenDatePicker?: () => void
    expanded: boolean
    onExpandedChange: (expanded: boolean) => void
    /** Minimum width of search + clear. Query text may shrink; these may not. */
    chromeMinPx?: number
    /**
     * Caps the collapsed query group so machine menu + More stay in the row.
     * The 9rem chip is a ceiling, not a reservation (#2040).
     */
    maxWidthPx?: number
}) {
    const { t } = useTranslation()
    const [datePickerOpen, setDatePickerOpen] = useState(false)
    const inputRef = useRef<HTMLInputElement>(null)
    const collapsedButtonRef = useRef<HTMLButtonElement>(null)
    const dateButtonRef = useRef<HTMLButtonElement>(null)
    const hasDateRange = Boolean(props.customStart && props.customEnd)

    useEffect(() => {
        if (props.expanded) {
            inputRef.current?.focus()
        } else {
            setDatePickerOpen(false)
        }
    }, [props.expanded])

    const returnDateFocus = () => {
        if (props.expanded) {
            inputRef.current?.focus()
            return
        }
        dateButtonRef.current?.focus()
    }

    // Layout A (#2019 / Quest): calendar sits INSIDE the expanded field,
    // immediately left of the furthest-right 48px clear end-cap. Both hit
    // targets are min 48x48 so the clear is no longer a ~14px absolute X.
    // Date button only — picker mounts on the search-group container so
    // left-0 / right-0 stay viewport-safe (not a 48px button containing block).
    const renderDateButton = () => props.onDateRangeChange ? (
        <div className="flex shrink-0 items-stretch">
            <button
                ref={dateButtonRef}
                type="button"
                data-testid="session-list-search-date-embedded"
                data-toolbar-chrome=""
                onClick={() => {
                    if (!datePickerOpen) props.onOpenDatePicker?.()
                    setDatePickerOpen(!datePickerOpen)
                }}
                className={cn(
                    'relative flex shrink-0 items-center justify-center transition-colors',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)] focus-visible:ring-inset',
                    'session-list-search-date-embedded min-h-[48px] min-w-[48px] border-l border-[var(--app-border)] hover:bg-[var(--app-subtle-bg)]',
                    hasDateRange ? 'text-[var(--app-link)]' : 'text-[var(--app-hint)] hover:text-[var(--app-fg)]'
                )}
                title={hasDateRange
                    ? `${props.customStart} - ${props.customEnd}`
                    : t('sessions.timeFilter.label')}
                aria-label={hasDateRange
                    ? `${t('sessions.timeFilter.label')}: ${props.customStart} - ${props.customEnd}`
                    : t('sessions.timeFilter.label')}
                aria-expanded={datePickerOpen}
            >
                <CalendarIcon className="h-5 w-5 shrink-0" />
                {hasDateRange ? (
                    <span
                        className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--app-link)]"
                        aria-hidden="true"
                    />
                ) : null}
            </button>
        </div>
    ) : null

    const datePicker = datePickerOpen && props.onDateRangeChange && props.sessionActivityDates ? (
        <>
            <button
                type="button"
                aria-label={t('sessions.timeFilter.close')}
                className="fixed inset-0 z-20 cursor-default"
                onClick={() => {
                    setDatePickerOpen(false)
                    returnDateFocus()
                }}
            />
            <SessionDateRangePicker
                start={props.customStart ?? ''}
                end={props.customEnd ?? ''}
                sessionActivityDates={props.sessionActivityDates}
                onChange={props.onDateRangeChange}
                onClear={() => {
                    props.onDateRangeChange?.('', '')
                    // The footer Clear button unmounts once the range is
                    // empty; return focus so it does not drop to <body>.
                    returnDateFocus()
                }}
                onClose={() => {
                    setDatePickerOpen(false)
                    returnDateFocus()
                }}
                align={props.expanded ? 'right' : 'left'}
            />
        </>
    ) : null

    const searchLabel = t('sessions.search.open')

    if (!props.expanded) {
        const hasTextQuery = props.value.length > 0
        const collapsedLabel = hasTextQuery ? `${searchLabel}: ${props.value}` : searchLabel
        // Idle: shrink-0 so the icon does not crush under neighbors (#2039).
        // Active query: maxWidth reserves machine menu + More before the 9rem
        // chip can take ~240px and shove More off a 320px / 130% row (#2040).
        const chromeFloor = hasTextQuery && props.chromeMinPx && props.chromeMinPx > 0
            ? props.chromeMinPx
            : 0
        const reservedCap = hasTextQuery && props.maxWidthPx && props.maxWidthPx > 0
            ? Math.max(props.maxWidthPx, chromeFloor)
            : 0
        return (
            <div
                data-testid="session-list-search"
                data-expanded="false"
                style={chromeFloor > 0 || reservedCap > 0
                    ? {
                        ...(chromeFloor > 0 ? { minWidth: chromeFloor } : {}),
                        ...(reservedCap > 0 ? { maxWidth: reservedCap } : {}),
                    }
                    : undefined}
                className={cn(
                    'relative flex max-w-full flex-nowrap items-center gap-1',
                    // Query text shrinks. minWidth is the icon/clear/calendar floor
                    // so a flex-1 actions box cannot crush those hit targets.
                    hasTextQuery ? 'min-w-0 max-w-full shrink' : 'shrink-0'
                )}
            >
                <div className={cn(
                    'relative flex min-w-0 items-center rounded-full transition-colors',
                    hasTextQuery
                        // Keep the query and its clear action inside the same compact chip.
                        // Cap stays modest so [chip][⋯] fits a 320px phone (#2039 Major).
                        ? 'max-w-[9rem] bg-[var(--app-chat-user-chip-bg)] text-[var(--app-chat-user-chip-fg)]'
                        : 'shrink-0'
                )}>
                    <button
                        ref={collapsedButtonRef}
                        type="button"
                        onClick={() => props.onExpandedChange(true)}
                        className={cn(
                            'relative flex min-h-[40px] items-center gap-1 transition-colors',
                            hasTextQuery
                                ? 'min-w-0 flex-1 rounded-l-full bg-[var(--app-chat-user-chip-bg)] px-2 py-1 text-[var(--app-chat-user-chip-fg)] hover:opacity-90'
                                : 'min-w-[40px] shrink-0 rounded-full p-2 text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)] hover:text-[var(--app-fg)]'
                        )}
                        title={collapsedLabel}
                        aria-label={collapsedLabel}
                    >
                        <span data-toolbar-chrome="" className="inline-flex shrink-0">
                            <SearchIcon className="h-5 w-5 shrink-0" />
                        </span>
                        {hasTextQuery ? (
                            <span className="min-w-0 truncate text-xs font-medium">{props.value}</span>
                        ) : null}
                    </button>
                    {hasTextQuery ? (
                        <button
                            type="button"
                            onClick={() => {
                                props.onChange('')
                                // The clear button unmounts with the query; keep focus on
                                // the collapsed search trigger instead of dropping to body.
                                collapsedButtonRef.current?.focus()
                            }}
                            data-toolbar-chrome=""
                            className="flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-r-full bg-[var(--app-chat-user-chip-action-bg)] text-[var(--app-chat-user-chip-action-fg)] transition-colors hover:text-[var(--app-chat-user-chip-action-hover-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)] focus-visible:ring-inset"
                            title={t('sessions.search.clear')}
                            aria-label={t('sessions.search.clear')}
                        >
                            <XIcon className="h-4 w-4" />
                        </button>
                    ) : null}
                </div>
            </div>
        )
    }

    return (
        <div
            data-testid="session-list-search"
            data-expanded="true"
            className="relative min-w-0 flex-1"
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    props.onExpandedChange(false)
                }
            }}
        >
            <div className="relative flex min-h-12 min-w-0 items-stretch rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] transition-colors focus-within:border-[var(--app-link)]">
                <div className="pointer-events-none flex shrink-0 items-center pl-2.5 text-[var(--app-hint)]">
                    <SearchIcon className="h-3.5 w-3.5" />
                </div>
                <input
                    ref={inputRef}
                    type="search"
                    value={props.value}
                    onChange={(event) => props.onChange(event.target.value)}
                    placeholder={t('sessions.search.placeholder')}
                    aria-label={searchLabel}
                    title={searchLabel}
                    className="min-w-0 flex-1 appearance-none bg-transparent px-2 py-1.5 text-sm text-[var(--app-fg)] outline-none placeholder:text-[var(--app-hint)] [text-overflow:ellipsis] [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
                />
                {props.onExcludeMatchesChange ? (
                    <button
                        type="button"
                        aria-pressed={props.excludeMatches}
                        onClick={() => {
                            props.onExcludeMatchesChange?.(!props.excludeMatches)
                            inputRef.current?.focus()
                        }}
                        className={cn(
                            'min-h-12 shrink-0 border-l border-[var(--app-border)] px-2 text-xs',
                            props.excludeMatches ? 'text-[var(--app-link)]' : 'text-[var(--app-hint)]'
                        )}
                    >
                        {t('sessions.search.scope.exclude')}
                    </button>
                ) : null}
                {renderDateButton()}
                {props.value ? (
                    <button
                        type="button"
                        onClick={() => {
                            props.onChange('')
                            // The clear button unmounts with the query; keep focus off <body>
                            // so a later outside click still routes blur through the wrapper.
                            inputRef.current?.focus()
                        }}
                        className="session-list-search-clear-endcap flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center border-l border-[var(--app-border)] bg-[var(--app-subtle-bg)] text-[var(--app-hint)] transition-colors hover:bg-[var(--app-secondary-bg)] hover:text-[var(--app-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)] focus-visible:ring-inset"
                        title={t('sessions.search.clear')}
                        aria-label={t('sessions.search.clear')}
                    >
                        <XIcon className="h-5 w-5" />
                    </button>
                ) : null}
            </div>
            {datePicker}
        </div>
    )
}

// A row with an open menu or dialog holds its collapsed panel mounted.
const CollapsiblePanelHoldContext = createContext<((held: boolean) => void) | null>(null)

// Collapsed rows unmount after the close transition; mounted-but-hidden rows
// would otherwise re-render on every session or machine update.
function CollapsiblePanel(props: { open: boolean; children: ReactNode }) {
    const [settled, setSettled] = useState(!props.open)
    const [holds, setHolds] = useState(0)
    const hold = useCallback((held: boolean) => setHolds((count) => count + (held ? 1 : -1)), [])
    if (props.open && settled) {
        setSettled(false)
    }
    return (
        <div
            className="collapsible-panel"
            data-open={props.open || undefined}
            onTransitionEnd={(event) => {
                if (!props.open && event.target === event.currentTarget) {
                    setSettled(true)
                }
            }}
        >
            <div className="collapsible-inner">
                <CollapsiblePanelHoldContext.Provider value={hold}>
                    {!settled || holds > 0 ? props.children : null}
                </CollapsiblePanelHoldContext.Provider>
            </div>
        </div>
    )
}

// A fresh messenger chat rendered as a peer row inside the session list.
function FreshChatItem({ conversation, api }: { conversation: ExternalConversation; api: ApiClient | null }) {
    const { t } = useTranslation()
    const navigate = useNavigate()
    const params = useParams({ strict: false })
    const selected = params.conversationId === conversation.id
    const title = conversation.customTitle?.trim() || conversation.sourceTitle?.trim() || conversation.title
    const unread = conversation.unreadCount > 0
    return (
        <button
            type="button"
            onClick={() => navigate({ to: '/sessions/chats/$conversationId', params: { conversationId: conversation.id } })}
            aria-current={selected ? 'page' : undefined}
            className={`session-list-item group/session-row flex w-full select-none items-center gap-2.5 rounded-lg py-2 pl-0 pr-2 text-left transition-colors hover:bg-[var(--app-secondary-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)] ${selected ? 'bg-[var(--app-secondary-bg)]' : ''}`}
        >
            <ConversationAvatar api={api} conversation={conversation} className="h-9 w-9 text-[11px]" />
            <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
                    {unread ? (
                        <span
                            className="min-w-4 shrink-0 rounded-full bg-[var(--app-button)] px-1.5 py-0.5 text-center text-[10px] font-semibold leading-none text-[var(--app-button-text)]"
                            title={t('nav.chats')}
                        >
                            {conversation.unreadCount > 99 ? '99+' : String(conversation.unreadCount)}
                        </span>
                    ) : null}
                    {conversation.lastMessageDirection === 'outgoing' && conversation.lastMessageDeliveryStatus
                        ? <ExternalDeliveryStatus status={conversation.lastMessageDeliveryStatus} className="self-center" />
                        : null}
                    {conversation.lastMessageAt ? (
                        <span className="shrink-0 text-[11px] tabular-nums text-[var(--app-hint)]">
                            {formatRelativeTime(conversation.lastMessageAt, t)}
                        </span>
                    ) : null}
                </span>
                <span className="mt-0.5 block truncate text-xs text-[var(--app-hint)]">
                    {conversation.lastMessagePreview ?? t('chats.noMessages')}
                </span>
            </span>
        </button>
    )
}

function SessionItem(props: {
    session: SessionSummary
    onSelect: (sessionId: string) => void
    showPath?: boolean
    api: ApiClient | null
    titleSuggestionAvailable?: boolean
    selected?: boolean
    showDetailedStatus?: boolean
    inRunningSection?: boolean
    projectLabel?: string
    machineLabel?: string
    activityTimeBasis?: SessionActivityTimeBasis
    lastSeenVersion: number
    currentContext?: SessionContextId
    onSetContext?: (context: SessionContextId | null) => void
}) {
    const {
        session: s,
        onSelect,
        showPath = true,
        api,
        titleSuggestionAvailable = false,
        selected = false,
        showDetailedStatus = false,
        inRunningSection = false,
        projectLabel,
        machineLabel,
        activityTimeBasis,
        lastSeenVersion
    } = props
    const holdPanel = useContext(CollapsiblePanelHoldContext)
    const gitBranchScope = `${s.metadata?.machineId ?? s.id}:${s.metadata?.path ?? s.id}`
    const liveGitBranch = useSessionGitBranch(api, s.id, s.active, inRunningSection, gitBranchScope)
    const gitBranch = inRunningSection
        ? liveGitBranch ?? s.metadata?.worktree?.branch?.trim() ?? undefined
        : undefined

    const attention = useMemo(
        () => classifyVisibleSessionAttention(s, {
            selected,
            lastSeenAt: getSessionLastSeenAt(s.id),
            manualUnreadAt: getSessionManualUnreadAt(s.id, s.readState),
            detailed: showDetailedStatus,
        }),
        [s, selected, showDetailedStatus, lastSeenVersion]
    )
    const hasScheduleTooltip = showDetailedStatus && s.futureScheduledMessageCount > 0
    const { attentionId, scheduleId, describedBy } = useSessionRowTooltipIds(
        Boolean(attention),
        hasScheduleTooltip
    )
    return <SessionItemActions session={s} api={api} onSelect={onSelect}
        onOpenOverlayChange={holdPanel ?? undefined}
        titleSuggestionAvailable={titleSuggestionAvailable} currentContext={props.currentContext} onSetContext={props.onSetContext}>
        {handlers => (
            <button
                type="button"
                {...handlers}
                data-session-scroll-anchor
                className={`${SESSION_LIST_ITEM_CLASS} ${selected ? 'bg-[var(--app-secondary-bg)]' : ''}`}
                style={{ WebkitTouchCallout: 'none' }}
                aria-current={selected ? 'page' : undefined}
                aria-describedby={describedBy}
            >
                <SessionRowSummary
                    session={s}
                    showPath={showPath}
                    showDetailedStatus={showDetailedStatus}
                    selected={selected}
                    nestedTooltips
                    attentionTooltipId={attentionId}
                    lastSeenVersion={lastSeenVersion}
                    scheduleTooltipId={scheduleId}
                    inRunningSection={inRunningSection}
                    projectLabel={projectLabel}
                    projectPath={projectLabel ? getSessionProjectDirectory(s) : undefined}
                    machineLabel={inRunningSection ? undefined : machineLabel}
                    branchLabel={gitBranch}
                    activityTimeBasis={activityTimeBasis}
                />
            </button>
        )}
    </SessionItemActions>
}

type PullToRefreshState = 'idle' | 'pulling' | 'ready'

const PULL_REFRESH_FEEDBACK_PX = 16
const PULL_REFRESH_TRIGGER_PX = 64

export function getPullToRefreshState(distancePx: number): PullToRefreshState {
    if (distancePx >= PULL_REFRESH_TRIGGER_PX) {
        return 'ready'
    }
    if (distancePx >= PULL_REFRESH_FEEDBACK_PX) {
        return 'pulling'
    }
    return 'idle'
}

export function getPullRefreshIndicatorRotation(state: PullToRefreshState): number {
    return state === 'ready' ? 180 : 0
}

function PullRefreshIcon(props: { rotation: number }) {
    return (
        <svg
            aria-hidden="true"
            className="h-4 w-4 shrink-0 transition-transform duration-200"
            viewBox="0 0 24 24"
            fill="none"
            style={{ transform: `rotate(${props.rotation}deg)` }}
        >
            <path d="M12 5v14M6 13l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    )
}

export function SessionList(props: {
    groupedSessions?: SessionSummary[]
    sessionGroups?: ChatGroup[]
    selectedGroupId?: string
    onSelectGroup?: (group: ChatGroup) => void
    onNewGroupChat?: (group: ChatGroup) => void
    onGroupHidden?: (group: ChatGroup) => void
    groupsStatus?: React.ReactNode
    hasGroupRows?: boolean
    sessions: SessionSummary[]
    historyDeferred?: boolean
    historyLoading?: boolean
    historyError?: string | null
    onLoadHistory?: () => Promise<unknown>
    onSelect: (sessionId: string) => void
    onNewSession: () => void
    onNewSessionInDirectory?: (args: { machineId: string | null; directory: string }) => void
    onBrowse?: () => void
    onRefresh: () => Promise<unknown> | void
    isLoading: boolean
    renderHeader?: boolean
    /** @deprecated Prefer `toolbarExtras` so each control has its own keep rank. */
    headerActions?: React.ReactNode
    toolbarExtras?: SessionToolbarExtra[]
    api: ApiClient | null
    titleSuggestionAvailable?: boolean
    machineLabelsById?: Record<string, string>
    machinesById?: Record<string, Machine>
    selectedSessionId?: string | null
}) {
    const { t } = useTranslation()
    const {
        renderHeader = true,
        api,
        titleSuggestionAvailable = false,
        selectedSessionId,
        machineLabelsById = {},
        machinesById = {},
        onNewSessionInDirectory
    } = props
    const { sessionPreviewLimit } = useSessionPreviewLimit()
    const { sessionListStatusMode } = useSessionListStatusMode()
    const { showActiveSessionsOnly, setShowActiveSessionsOnly } = useShowActiveSessionsOnly()
    const [workingOnly, setWorkingOnly] = useState(false)
    const [draftsOnly, setDraftsOnly] = useState(false)
    const draftFilter = useScratchlistSessionIds(api, draftsOnly)
    const lastSeenVersion = useSessionLastSeenVersion()
    // (The fork removed the header "unread only" filter; unread state still
    // drives dots and mark-all-read below.)
    const { pinInProgressSessions } = usePinInProgressSessions()
    const { showProjectGroups } = useShowProjectGroups()
    const useActivitySections = pinInProgressSessions || !showProjectGroups
    const [recentSectionCollapsed, setRecentSectionCollapsed] = useState(true)
    const [parkedSectionCollapsed, setParkedSectionCollapsed] = useState(false)
    const [recentVisibleCount, setRecentVisibleCount] = useState(RECENT_SESSION_BATCH_SIZE)
    const { machineFilter, setMachineFilter } = useSessionListMachineFilter()
    const showDetailedStatus = sessionListStatusMode === 'detailed'
    const [searchQuery, setSearchQuery] = useState('')
    const [searchExpanded, setSearchExpanded] = useState(false)
    const [customStart, setCustomStart] = useState('')
    const [customEnd, setCustomEnd] = useState('')
    const [markAllReadOpen, setMarkAllReadOpen] = useState(false)
    const [projectMenu, setProjectMenu] = useState<ProjectMenuState | null>(null)
    const [projectDeleteTarget, setProjectDeleteTarget] = useState<ProjectMenuState | null>(null)
    const [projectDeletePending, setProjectDeletePending] = useState(false)
    // Actions-box width is the real icon budget (#2039). Measuring the full
    // row and subtracting a guessed search reserve left empty space after More.
    const headerRowRef = useRef<HTMLDivElement>(null)
    const headerActionsRef = useRef<HTMLDivElement>(null)
    const toolbarMeasureRef = useRef<HTMLDivElement>(null)
    const machineMenuRef = useRef<HTMLDivElement>(null)
    const actionsObserverRef = useRef<ResizeObserver | null>(null)
    const [headerRowWidth, setHeaderRowWidth] = useState(0)
    const [toolbarSlotWidths, setToolbarSlotWidths] = useState<Record<string, number>>({})
    const [toolbarChrome, setToolbarChrome] = useState({ morePx: TOOLBAR_MORE_PX, gapPx: TOOLBAR_GAP_PX, machinePx: 0 })
    const [searchChromePx, setSearchChromePx] = useState(0)
    const [searchMaxPx, setSearchMaxPx] = useState(0)
    // jsdom reports clientWidth 0; the row observer publishes the stubbed width.
    const [toolbarRowBoxPx, setToolbarRowBoxPx] = useState(0)
    // Search expand unmounts the actions box. A callback ref re-observes the
    // new node when search collapses; an effect keyed only on showHeaderRow does not.
    const setHeaderActionsNode = useCallback((node: HTMLDivElement | null) => {
        headerActionsRef.current = node
        actionsObserverRef.current?.disconnect()
        actionsObserverRef.current = null
        // Search expand unmounts this node — keep the last positive width so
        // we do not fall back to a permissive unmeasured budget mid-cycle.
        if (!node || typeof ResizeObserver === 'undefined') return
        const publishActions = (reported = 0) => {
            // flex-1 allocation, not the icon cluster's intrinsic width and not
            // the previous expanded-search layout (#2040).
            const allocated = node.clientWidth
            const width = allocated > 0 ? allocated : reported
            if (width > 0) setHeaderRowWidth(width)
        }
        const ro = new ResizeObserver((entries) => {
            let actionsWidth = 0
            let sawActions = false
            for (const entry of entries) {
                const target = entry.target
                const reported = entry.contentRect.width ?? 0
                const client = target instanceof HTMLElement ? target.clientWidth : 0
                const width = client > 0 ? client : reported
                if (target === headerRowRef.current && target !== node && width > 0) {
                    setToolbarRowBoxPx((previous) => previous === width ? previous : width)
                }
                if (target === node) {
                    sawActions = true
                    actionsWidth = width
                }
            }
            if (sawActions) publishActions(actionsWidth)
        })
        ro.observe(node)
        const row = headerRowRef.current
        if (row && row !== node) ro.observe(row)
        actionsObserverRef.current = ro
        publishActions(node.clientWidth || node.getBoundingClientRect().width)
    }, [])
    const [excludeMatches, setExcludeMatches] = useState(false)
    const normalizedQuery = normalizeSearch(searchQuery)
    const excluding = excludeMatches && normalizedQuery.length > 0
    const timeRange = getSessionTimeRange(customStart, customEnd)
    const isFiltering = normalizedQuery.length > 0 || timeRange !== null
    const { historyDeferred, historyLoading, historyError, onLoadHistory } = props
    const needsHistory = !recentSectionCollapsed || isFiltering || showProjectGroups || machineFilter !== null
    useEffect(() => {
        if (historyDeferred && needsHistory) void onLoadHistory?.().catch(() => {})
    }, [historyDeferred, needsHistory, onLoadHistory])

    const renderHistoryStatus = () => historyError ? (
        <button type="button" onClick={() => void onLoadHistory?.().catch(() => {})}
            className="self-start rounded-md px-2 py-1.5 text-sm text-[var(--app-link)] hover:bg-[var(--app-subtle-bg)]">
            {t('button.retry')}
        </button>
    ) : (
        <div role="status" className="px-2 py-1.5 text-sm text-[var(--app-hint)]">{t('misc.loading')}</div>
    )

    const openProjectMenu = (
        group: SessionGroup,
        title: string,
        point: { x: number; y: number }
    ) => {
        setProjectMenu({
            key: group.key,
            title,
            directory: group.directory,
            sessions: props.sessions.filter((session) => getSessionProjectKey(session) === group.key),
            anchorPoint: point,
        })
    }

    const deleteProjectSessions = async () => {
        if (!api || !projectDeleteTarget) {
            throw new Error(t('dialog.error.default'))
        }
        setProjectDeletePending(true)
        try {
            const activeSessions = projectDeleteTarget.sessions.filter((session) => session.active)
            await Promise.all(activeSessions.map((session) => api.archiveSession(session.id)))
            await Promise.all(projectDeleteTarget.sessions.map((session) => api.deleteSession(session.id)))
            await props.onRefresh()
        } finally {
            setProjectDeletePending(false)
        }
    }

    const resolveMachineLabel = (machineId: string | null): string => {
        if (machineId && machineLabelsById[machineId]) {
            return machineLabelsById[machineId]
        }
        if (machineId) {
            return machineId.slice(0, 8)
        }
        return t('machine.unknown')
    }

    const sidebarSessions = useMemo(
        () => prepareSidebarSessions(props.sessions, selectedSessionId),
        [props.sessions, selectedSessionId]
    )
    const projectPreferences = useProjectPreferences(api)
    const projectDisplayNames = useMemo(() => {
        const names = getPathDisplayNames(sidebarSessions.map(getSessionProjectDirectory))
        for (const project of projectPreferences.projects) if (project.alias) names.set(project.path, project.alias)
        return names
    }, [sidebarSessions, projectPreferences.projects])
    const getProjectDisplayName = (session: SessionSummary): string => {
        const path = getSessionProjectDirectory(session)
        return projectDisplayNames.get(path) ?? getPathDisplayName(path)
    }
    // Every session visible in the sidebar counts, active (working) ones
    // included: "mark all as read" must clear every unread dot on the list,
    // and the button must never disappear while any unread session exists.
    const readableSessions = useMemo(
        () => [...props.sessions.filter(session => shouldShowSessionInSidebar(session, selectedSessionId)), ...(props.groupedSessions ?? [])],
        [props.sessions, props.groupedSessions, selectedSessionId]
    )

    const messageSearchSessionTitles = useMemo(() => {
        const titles = new Map<string, string>()
        for (const session of [...props.sessions, ...(props.groupedSessions ?? [])]) {
            titles.set(session.id, getSessionTitle(session))
        }
        return titles
    }, [props.sessions, props.groupedSessions])

    const contextFilteredSessions = sidebarSessions

    const statusFilteredSessions = useMemo(() => {
        if (!workingOnly && !draftsOnly) return contextFilteredSessions
        return contextFilteredSessions.filter((session) => session.id === selectedSessionId
            || ((!workingOnly || isWorkingSession(session))
                && (!draftsOnly || draftFilter.sessionIds.has(session.id))))
    }, [contextFilteredSessions, selectedSessionId, workingOnly, draftsOnly, draftFilter.sessionIds])
    const allSessions = useMemo(
        () => showActiveSessionsOnly
            ? filterActiveSessionsOnly(statusFilteredSessions, selectedSessionId)
            : statusFilteredSessions,
        [statusFilteredSessions, selectedSessionId, showActiveSessionsOnly]
    )
    const unreadSessionCount = useMemo(
        () => getUnreadSessionCount(readableSessions),
        [lastSeenVersion, readableSessions]
    )
    // Working sessions churn out activity while they run, matching the tabs and
    // agents nav: they alone must not summon the bulk action. The action itself
    // still clears them — it keeps marking every readable session below.
    const actionableUnreadSessionCount = useMemo(
        () => getUnreadSessionCount(readableSessions.filter((session) => !isWorkingSession(session))),
        [lastSeenVersion, readableSessions]
    )
    const sessionActivityDates = useMemo(
        () => new Set(sidebarSessions.map(session => formatDateValue(new Date(session.updatedAt)))),
        [sidebarSessions]
    )
    const hasTextQuery = normalizedQuery.length > 0
    const [searchResultSelection, setSearchResultSelection] = useState<'chats' | 'messages' | null>(null)
    // Lifted here so the messages tab badge shows the match count while the
    // chats tab is the active one.
    const messageSearchState = useMessageSearch(api, excluding ? '' : normalizedQuery)
    // Fresh messenger chats interleaved between the active sessions. The window
    // is per-device (localStorage); unread chats always stay visible and only
    // already-read chats age out after the grace window.
    const { freshChatsWindow } = useFreshChatsWindow()
    const freshChatsWindowMs = getFreshChatsWindowMs(freshChatsWindow)
    const freshChatsEnabled = freshChatsWindowMs !== null
    const freshChatsTick = useMinuteTick(freshChatsEnabled)
    const externalConversations = useQuery({
        queryKey: queryKeys.externalConversations,
        queryFn: async () => (await api!.getExternalConversations()).conversations,
        enabled: Boolean(api) && freshChatsEnabled
    })
    const freshChats = useMemo(() => {
        if (!freshChatsEnabled || !externalConversations.data) {
            return EMPTY_FRESH_CHATS
        }
        // Messenger chats do not participate in session searches or date filters.
        if (hasTextQuery || isFiltering) {
            return EMPTY_FRESH_CHATS
        }
        // freshChatsTick re-evaluates the window every minute so read chats age out.
        void freshChatsTick
        return selectFreshSidebarConversations(externalConversations.data, freshChatsWindowMs!, Date.now())
    }, [externalConversations.data, freshChatsEnabled, freshChatsWindowMs, freshChatsTick, hasTextQuery, isFiltering])
    const timeScopedSessions = useMemo(
        () => timeRange === null
            ? allSessions
            : allSessions.filter(session => sessionMatchesTimeRange(session, timeRange)),
        [allSessions, timeRange?.start, timeRange?.end] // eslint-disable-line react-hooks/exhaustive-deps
    )
    const projectTimeScopedSessions = useMemo(
        () => timeRange === null
            ? statusFilteredSessions
            : statusFilteredSessions.filter(session => sessionMatchesTimeRange(session, timeRange)),
        [statusFilteredSessions, timeRange?.start, timeRange?.end] // eslint-disable-line react-hooks/exhaustive-deps
    )
    const searchScoreIndex = useMemo(
        () => hasTextQuery && !excluding
            ? buildSessionSearchScoreIndex(projectTimeScopedSessions, normalizedQuery, resolveMachineLabel)
            : null,
        [hasTextQuery, excluding, projectTimeScopedSessions, normalizedQuery, machineLabelsById] // eslint-disable-line react-hooks/exhaustive-deps
    )
    const visibleSessions = useMemo(
        () => {
            if (!isFiltering) return allSessions
            const matched = hasTextQuery && searchScoreIndex
                ? timeScopedSessions.filter(session => searchScoreIndex.matchedIds.has(session.id))
                : timeScopedSessions.filter(session => (
                    sessionMatchesQuery(
                        session,
                        normalizedQuery,
                        resolveMachineLabel(session.metadata?.machineId ?? null)
                    ) !== excluding
                ))
            if (hasTextQuery && searchScoreIndex) {
                return sortSessionsBySearchRelevance(matched, searchScoreIndex)
            }
            return matched
        },
        [allSessions, excluding, hasTextQuery, isFiltering, normalizedQuery, searchScoreIndex, timeScopedSessions, machineLabelsById] // eslint-disable-line react-hooks/exhaustive-deps
    )
    const allGroups = useMemo(
        () => showProjectGroups ? groupSessionsByDirectory(contextFilteredSessions, projectDisplayNames) : [],
        [showProjectGroups, projectDisplayNames, contextFilteredSessions]
    )
    const machineFilters = useMemo(
        () => groupByMachine(contextFilteredSessions, resolveMachineLabel),
        [contextFilteredSessions, machineLabelsById] // eslint-disable-line react-hooks/exhaustive-deps
    )
    const machineFilterItems = useMemo(
        () => machineFilters.map((mg) => {
            const machine = mg.machineId ? machinesById[mg.machineId] : undefined
            return {
                id: mg.machineId ?? UNKNOWN_MACHINE_ID,
                label: mg.label,
                sessionCount: mg.totalSessions,
                healthPresentation: presentMachineHealth(
                    machine?.health,
                    getMachinePlatform(machine)
                )
            }
        }),
        [machineFilters, machinesById]
    )
    const showMachineFilterBar = machineFilters.length >= 2
    // A persisted filter whose machine no longer has sessions falls back to
    // "All"; with at most one machine the bar is hidden and never filters.
    const activeMachineFilter = showMachineFilterBar && machineFilter !== null
        && machineFilters.some(mg => (mg.machineId ?? UNKNOWN_MACHINE_ID) === machineFilter)
        ? machineFilter
        : null
    const machineFilteredSessions = useMemo(
        () => activeMachineFilter === null
            ? visibleSessions
            : visibleSessions.filter(session =>
                (session.metadata?.machineId ?? UNKNOWN_MACHINE_ID) === activeMachineFilter
            ),
        [visibleSessions, activeMachineFilter]
    )
    // Project launch points stay visible when inactive session rows are hidden.
    // Search/date/machine lenses still scope them consistently with the
    // visible list; only the active-only preference is deliberately ignored.
    const projectHeaderSessions = useMemo(() => {
        const searched = isFiltering
            ? hasTextQuery && searchScoreIndex
                ? sortSessionsBySearchRelevance(
                    projectTimeScopedSessions.filter((session) => searchScoreIndex.matchedIds.has(session.id)),
                    searchScoreIndex
                )
                : projectTimeScopedSessions.filter(session => !excluding || !sessionMatchesQuery(
                    session, normalizedQuery, resolveMachineLabel(session.metadata?.machineId ?? null)
                ))
            : statusFilteredSessions
        return activeMachineFilter === null
            ? searched
            : searched.filter((session) => (
                (session.metadata?.machineId ?? UNKNOWN_MACHINE_ID) === activeMachineFilter
            ))
    }, [
        activeMachineFilter,
        statusFilteredSessions,
        excluding,
        hasTextQuery,
        isFiltering,
        machineLabelsById,
        normalizedQuery,
        projectTimeScopedSessions,
        searchScoreIndex,
        timeRange?.end,
        timeRange?.start,
    ]) // eslint-disable-line react-hooks/exhaustive-deps
    const globalPinnedSessions = useMemo(() => {
        const pinned = sortSessionsByUserActivity(
            machineFilteredSessions.filter((session) => Boolean(session.globalPinned))
        )
        return hasTextQuery && searchScoreIndex
            ? sortSessionsBySearchRelevancePreservingForkOrder(pinned, searchScoreIndex)
            : pinned
    }, [hasTextQuery, machineFilteredSessions, searchScoreIndex])
    const workingSessions = useMemo(() => {
        if (!useActivitySections) {
            return []
        }
        const working = sortSessionsByNewestUserActivity(
            machineFilteredSessions.filter((session) => (
                !session.globalPinned && isWorkingSession(session)
            ))
        )
        return hasTextQuery && searchScoreIndex
            ? sortSessionsBySearchRelevancePreservingForkOrder(working, searchScoreIndex)
            : working
    }, [hasTextQuery, machineFilteredSessions, useActivitySections, searchScoreIndex])
    const activeSessions = useMemo(() => {
        if (!useActivitySections) {
            return []
        }
        const active = sortActiveSessions(
            machineFilteredSessions.filter((session) => (
                session.active
                && !session.globalPinned
                && !isWorkingSession(session)
            ))
        )
        return hasTextQuery && searchScoreIndex
            ? sortSessionsBySearchRelevancePreservingForkOrder(active, searchScoreIndex)
            : active
    }, [hasTextQuery, machineFilteredSessions, useActivitySections, searchScoreIndex])
    // Keep new empty sessions on top, then interleave fresh chats by recency;
    // null keeps the section on its pure-session rendering path.
    const activeRows = useMemo(
        () => freshChats.length > 0 ? mergeSidebarChatRows(activeSessions, freshChats) : null,
        [activeSessions, freshChats]
    )
    const idleSessions = useMemo(() => {
        if (!useActivitySections) {
            return []
        }
        const idle = sortSessionsByNewestAgentActivity(
            (isFiltering && !showProjectGroups ? projectHeaderSessions : machineFilteredSessions).filter((session) => (
                !session.globalPinned
                && !isWorkingSession(session)
                && session.metadata?.lifecycleState === SESSION_LIFECYCLE_PARKED
            ))
        )
        return hasTextQuery && searchScoreIndex
            ? sortSessionsBySearchRelevancePreservingForkOrder(idle, searchScoreIndex)
            : idle
    }, [hasTextQuery, machineFilteredSessions, projectHeaderSessions, isFiltering, showProjectGroups, useActivitySections, searchScoreIndex])
    const recentSessions = useMemo(() => {
        const candidates = projectHeaderSessions.filter((session) => (
            !session.active
            && !session.globalPinned
            // Parked rows live in the Idle section while it renders. When
            // pin-in-progress is off the Idle section is empty, so keep them
            // in Recent instead of orphaning them into collapsed groups.
            && (session.metadata?.lifecycleState !== SESSION_LIFECYCLE_PARKED || !useActivitySections)
        ))
        if ((isFiltering && hasTextQuery && !showProjectGroups) || (recentSectionCollapsed && !isFiltering)) return candidates
        return sortSessionsByNewestAgentActivity(candidates)
    }, [projectHeaderSessions, machineFilteredSessions, useActivitySections, isFiltering, hasTextQuery, showProjectGroups, recentSectionCollapsed])
    const allDirectoryGroups = useMemo(
        () => showProjectGroups ? groupSessionsByDirectory(
            projectHeaderSessions.filter((session) => !session.globalPinned),
            projectDisplayNames
        ) : [],
        [showProjectGroups, projectDisplayNames, projectHeaderSessions]
    )
    const groups = useMemo(() => {
        const grouped = allDirectoryGroups.flatMap((group) => {
            const sessions = useActivitySections
                ? group.sessions.filter((session) => !isPinnedInProgressSession(session))
                : group.sessions
            return sessions.length > 0 ? [{ ...group, sessions }] : []
        })
        return hasTextQuery && searchScoreIndex
            ? rankSessionGroupsBySearchRelevancePreservingForkOrder(grouped, searchScoreIndex)
            : grouped
    }, [allDirectoryGroups, hasTextQuery, useActivitySections, searchScoreIndex])
    const chatGroupSections = useMemo(() => {
        const sections: Record<GroupSection | 'pinned', ChatGroup[]> = { pinned: [], active: [], working: [], idle: [], recent: [] }
        const byId = new Map((props.groupedSessions ?? []).map(session => [session.id, session]))
        const presented = (props.sessionGroups ?? []).map(group => ({ group, state: presentSessionGroup(group, byId, getSessionLastSeenAt, getSessionManualUnreadAt) }))
            .sort((a, b) => b.state.activityAt - a.state.activityAt)
        for (const { group, state } of presented) {
            const matches = group.name.toLocaleLowerCase().includes(normalizedQuery)
                || state.chats.some(session => sessionMatchesQuery(session, normalizedQuery, resolveMachineLabel(session.metadata?.machineId ?? null)))
            if (normalizedQuery && matches === excluding) continue
            if (timeRange && !state.chats.some(session => sessionMatchesTimeRange(session, timeRange))) continue
            if (activeMachineFilter !== null && !state.chats.some(session => session.metadata?.machineId === activeMachineFilter)) continue
            sections[group.pinned ? 'pinned' : state.section].push(group)
        }
        return sections
    }, [props.sessionGroups, props.groupedSessions, lastSeenVersion, excluding, normalizedQuery, timeRange?.start, timeRange?.end, activeMachineFilter, machineLabelsById])
    const matchingChatGroupCount = Object.values(chatGroupSections).reduce((count, groups) => count + groups.length, 0)
    const chatsHaveNoMatches = normalizedQuery.length >= 2 && searchScoreIndex?.matchedIds.size === 0 && matchingChatGroupCount === 0
    const searchResultTabOrder: ('chats' | 'messages')[] = chatsHaveNoMatches
        ? ['messages', 'chats']
        : ['chats', 'messages']
    const searchResultTab = excluding ? 'chats' : searchResultSelection ?? (chatsHaveNoMatches ? 'messages' : 'chats')
    const showSessionSections = !hasTextQuery || searchResultTab === 'chats'
    const renderChatGroups = (chatGroups: ChatGroup[]) => <SessionGroupRows key={chatGroups[0]?.id} groups={chatGroups} sessions={props.groupedSessions ?? []}
        selectedGroupId={props.selectedGroupId} search="" onOpen={group => props.onSelectGroup?.(group)}
        api={props.api} onNew={props.onNewGroupChat} onHidden={props.onGroupHidden}
        onActionError={(group, message) => setGroupActionError(`${group.name}\n${message}`)} />

    const [collapseOverrides, setCollapseOverrides] = useState<Map<string, boolean>>(
        () => new Map()
    )
    const [filterCollapseOverrides, setFilterCollapseOverrides] = useState<Map<string, boolean>>(() => new Map())
    const [pinnedSectionCollapsed, setPinnedSectionCollapsed] = useState(false)
    const [groupActionError, setGroupActionError] = useState<string | null>(null)
    const autoExpandedSelectedSessionKeyRef = useRef<string | null>(null)
    const isGroupCollapsed = (group: SessionGroup): boolean => {
        const override = isFiltering
            ? filterCollapseOverrides.get(group.key)
            : collapseOverrides.get(group.key)
        if (override !== undefined) return override
        // Keep matching groups open by default while filtering. Explicit
        // header clicks use a temporary override for the active filter.
        if (isFiltering) return false
        const hasSelectedSession = selectedSessionId
            ? group.sessions.some(session => session.id === selectedSessionId)
            : false
        return !hasSelectedSession
    }

    const toggleGroup = (groupKey: string, isCollapsed: boolean) => {
        const setOverrides = isFiltering ? setFilterCollapseOverrides : setCollapseOverrides
        setOverrides(prev => {
            const next = new Map(prev)
            next.set(groupKey, !isCollapsed)
            return next
        })
    }

    useEffect(() => {
        if (isFiltering) return
        setFilterCollapseOverrides(prev => prev.size === 0 ? prev : new Map())
    }, [isFiltering])

    // Per-group reveal cap for paginated session previews. Absent = the configured
    // preview limit; expand/collapse controls move the cap by one preview-sized batch.
    const [sessionVisibleCounts, setSessionVisibleCounts] = useState<Map<string, number>>(
        () => new Map()
    )

    const getGroupVisibleCount = (group: SessionGroup): number => {
        return sessionVisibleCounts.get(group.key) ?? sessionPreviewLimit
    }

    const showMoreSessions = (group: SessionGroup) => {
        setSessionVisibleCounts(prev => {
            const next = new Map(prev)
            const currentLimit = Math.min(
                prev.get(group.key) ?? sessionPreviewLimit,
                group.sessions.length
            )
            const currentVisibleCount = getVisibleSessionPreview(group.sessions, {
                selectedSessionId,
                limit: currentLimit
            }).length
            next.set(group.key, getNextSessionVisibleCount(
                Math.max(currentLimit, currentVisibleCount),
                sessionPreviewLimit,
                group.sessions.length
            ))
            return next
        })
    }

    const showFewerSessions = (group: SessionGroup) => {
        setSessionVisibleCounts(prev => {
            const next = new Map(prev)
            const current = Math.min(
                Math.max(prev.get(group.key) ?? sessionPreviewLimit, getVisibleGroupSessions(group).length),
                group.sessions.length
            )
            const previous = getPreviousSessionVisibleCount(current, sessionPreviewLimit)
            if (previous <= sessionPreviewLimit) {
                next.delete(group.key)
            } else {
                next.set(group.key, previous)
            }
            return next
        })
    }

    const getVisibleGroupSessions = (group: SessionGroup): SessionSummary[] => {
        return getVisibleSessionPreview(
            group.sessions,
            {
                selectedSessionId,
                limit: getGroupVisibleCount(group)
            }
        )
    }

    const renderSessionRow = (s: SessionSummary, key?: string, timeBasis: SessionActivityTimeBasis = 'agent') => (
        <SessionItem
            key={key ?? s.id}
            session={s}
            onSelect={props.onSelect}
            showPath={false}
            api={api}
            titleSuggestionAvailable={titleSuggestionAvailable}
            selected={s.id === selectedSessionId}
            showDetailedStatus={showDetailedStatus}
            inRunningSection
            projectLabel={getProjectDisplayName(s)}
            machineLabel={resolveMachineLabel(s.metadata?.machineId ?? null)}
            activityTimeBasis={timeBasis}
            lastSeenVersion={lastSeenVersion}
        />
    )

    const mergeChatGroupRows = (
        sessions: SessionSummary[],
        chatGroups: ChatGroup[],
        timeBasis: SessionActivityTimeBasis,
        mergedRows?: SidebarChatRow[] | null,
        prioritizeEmpty = false,
    ) => {
        type Row = SidebarChatRow | { kind: 'group'; key: string; group: ChatGroup; sortAt: number }
        const rows: Row[] = mergedRows ?? sessions.map(session => ({
            kind: 'session', key: `session:${session.id}`, session,
            sortAt: timeBasis === 'user' ? getSessionUserActivityAt(session) : prioritizeEmpty ? getActiveSessionSortAt(session) : getSessionUnreadActivityAt(session),
        }))
        const byId = new Map((props.groupedSessions ?? []).map(session => [session.id, session]))
        const groupRows = chatGroups.map<Row>(group => ({
            kind: 'group', key: `group:${group.id}`, group,
            sortAt: presentSessionGroup(group, byId, getSessionLastSeenAt, getSessionManualUnreadAt).activityAt,
        })).sort((a, b) => b.sortAt - a.sortAt || a.key.localeCompare(b.key))
        // Merge rather than re-sort: preserve existing session priorities and
        // search order, with groups taking their place on the same activity clock.
        const result: Row[] = []
        let index = 0
        for (const row of rows) {
            const keepFirst = prioritizeEmpty && row.kind === 'session' && isNewEmptySession(row.session)
            while (!keepFirst && index < groupRows.length && groupRows[index].sortAt > row.sortAt) {
                result.push(groupRows[index++])
            }
            result.push(row)
        }
        return [...result, ...groupRows.slice(index)]
    }
    const renderMixedRow = (row: ReturnType<typeof mergeChatGroupRows>[number], timeBasis: SessionActivityTimeBasis) => (
        row.kind === 'group' ? renderChatGroups([row.group])
            : row.kind === 'session' ? renderSessionRow(row.session, row.key, timeBasis)
                : <FreshChatItem key={row.key} conversation={row.conversation} api={api} />
    )

    const renderFiveStepControls = (total: number, limit: number, setLimit: (update: (count: number) => number) => void) => {
        const visible = Math.min(total, limit)
        const hidden = total - visible
        if (hidden === 0 && visible <= RECENT_SESSION_BATCH_SIZE) return null
        const buttonClass = 'flex min-w-0 flex-1 items-center justify-center gap-1 rounded-md border border-dashed border-[var(--app-border)] px-2 py-1 text-center text-xs text-[var(--app-hint)] transition-colors hover:bg-[var(--app-subtle-bg)] hover:text-[var(--app-fg)]'
        return <div className="ml-2.5 mr-2 my-1 flex gap-1.5">
            {visible > RECENT_SESSION_BATCH_SIZE ? <button type="button" className={buttonClass}
                onClick={() => setLimit(() => Math.max(RECENT_SESSION_BATCH_SIZE, visible - RECENT_SESSION_BATCH_SIZE))}>
                <SessionPreviewArrowIcon direction="up" className="h-3 w-3 shrink-0" />
                {t('sessions.group.collapse', { n: Math.min(RECENT_SESSION_BATCH_SIZE, visible - RECENT_SESSION_BATCH_SIZE) })}
            </button> : null}
            {hidden > 0 ? <button type="button" className={buttonClass}
                onClick={() => setLimit(() => Math.min(total, visible + RECENT_SESSION_BATCH_SIZE))}>
                <SessionPreviewArrowIcon direction="down" className="h-3 w-3 shrink-0" />
                {t('sessions.group.expand', { n: Math.min(RECENT_SESSION_BATCH_SIZE, hidden) })}
            </button> : null}
        </div>
    }

    const renderSessionSection = ({
        sectionKey,
        titleKey,
        collapsed,
        onToggle,
        sessions,
        activityTimeBasis,
        collapsible = true,
        mergedRows = null,
        chatGroups = [],
    }: {
        sectionKey: string
        titleKey: string
        collapsed: boolean
        onToggle?: () => void
        sessions: SessionSummary[]
        activityTimeBasis: SessionActivityTimeBasis
        collapsible?: boolean
        mergedRows?: SidebarChatRow[] | null
        chatGroups?: ChatGroup[]
    }) => {
        if (sessions.length === 0 && chatGroups.length === 0 && !(mergedRows ?? []).some((row) => row.kind === 'chat')) {
            return null
        }
        const rows = mergeChatGroupRows(sessions, chatGroups, activityTimeBasis, mergedRows, sectionKey === 'active-section')
        const parked = sectionKey === 'idle-section'
        return (
            <section key={sectionKey} aria-label={t(titleKey)}>
                <div
                    className={cn(
                        'group/running flex min-w-0 w-full select-none items-center gap-2 rounded-lg py-1.5 pl-2 pr-2 transition-colors',
                        collapsible && 'cursor-pointer hover:bg-[var(--app-secondary-bg)]'
                    )}
                    role={collapsible ? 'button' : undefined}
                    tabIndex={collapsible ? 0 : undefined}
                    aria-expanded={collapsible ? (!collapsed || isFiltering) : undefined}
                    onClick={collapsible ? onToggle : undefined}
                    onKeyDown={collapsible ? (event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            onToggle?.()
                        }
                    } : undefined}
                    title={t(titleKey)}
                >
                    {collapsible ? (
                        <ChevronIcon className="h-3.5 w-3.5 text-[var(--app-hint)] shrink-0" collapsed={collapsed && !isFiltering} />
                    ) : (
                        <ChevronIcon className="h-3.5 w-3.5 text-[var(--app-hint)] shrink-0" collapsed={false} />
                    )}
                    <SectionActivityIcon section={sectionKey} />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{t(titleKey)}</span>
                    {!parked ? <span className="shrink-0 text-[11px] tabular-nums text-[var(--app-hint)]">
                        ({sessions.length + chatGroups.length})
                    </span> : null}
                </div>
                <CollapsiblePanel open={!collapsible || !collapsed || isFiltering}>
                    <div className="flex flex-col gap-0.5 ml-2 py-1">
                        {rows.map(row => renderMixedRow(row, activityTimeBasis))}
                    </div>
                </CollapsiblePanel>
            </section>
        )
    }

    const renderRecentSessions = () => {
        // In the project view filtered results already appear in project groups.
        if ((!historyDeferred && recentSessions.length === 0 && (useActivitySections && !isFiltering ? chatGroupSections.recent.length : 0) === 0) || (isFiltering && showProjectGroups)) return null
        const recentOpen = !recentSectionCollapsed || isFiltering
        const recentRows = recentOpen ? mergeChatGroupRows(recentSessions, useActivitySections && !isFiltering ? chatGroupSections.recent : [], 'agent') : []
        const visibleRecentRows = recentRows.slice(0, recentVisibleCount)

        return (
            <div key="recent-section">
                <div
                    className="group/recent flex min-w-0 w-full select-none cursor-pointer items-center gap-2 rounded-lg py-1.5 pl-2 pr-2 transition-colors hover:bg-[var(--app-secondary-bg)]"
                    role="button"
                    tabIndex={0}
                    aria-expanded={!recentSectionCollapsed || isFiltering}
                    aria-label={t('sessions.recentToggle')}
                    onClick={() => setRecentSectionCollapsed((value) => !value)}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            setRecentSectionCollapsed((value) => !value)
                        }
                    }}
                    title={t('sessions.recentSection')}
                >
                    <ChevronIcon className="h-3.5 w-3.5 text-[var(--app-hint)] shrink-0" collapsed={recentSectionCollapsed && !isFiltering} />
                    <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center" aria-hidden="true">
                        <span
                            data-testid="recent-session-indicator"
                            className="h-1.5 w-1.5 rounded-full bg-[var(--app-badge-warning-text)]"
                        />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {t('sessions.recentSection')}
                    </span>
                </div>
                <div className="collapsible-panel" data-open={(!recentSectionCollapsed || isFiltering) || undefined}>
                    <div className="collapsible-inner">
                    {!recentSectionCollapsed || isFiltering ? (
                        <div className="flex flex-col gap-0.5 ml-2 py-1">
                            {visibleRecentRows.map(row => renderMixedRow(row, 'agent'))}
                            {historyDeferred && !isFiltering
                                ? renderHistoryStatus()
                                : renderFiveStepControls(recentRows.length, recentVisibleCount, setRecentVisibleCount)}
                        </div>
                    ) : null}
                    </div>
                </div>
            </div>
        )
    }

    const renderDirectoryGroup = (group: SessionGroup) => {
        const isCollapsed = isGroupCollapsed(group)
        const visibleGroupSessions = getVisibleGroupSessions(group)
        const hiddenSessionCount = group.sessions.length - visibleGroupSessions.length
        const currentLimit = Math.min(
            Math.max(getGroupVisibleCount(group), visibleGroupSessions.length),
            group.sessions.length
        )
        const previousLimit = getPreviousSessionVisibleCount(currentLimit, sessionPreviewLimit)
        const previousGroupSessions = getVisibleSessionPreview(group.sessions, {
            selectedSessionId,
            limit: previousLimit
        })
        const collapseCount = visibleGroupSessions.length - previousGroupSessions.length
        const canShowFewerSessions = previousLimit < currentLimit && collapseCount > 0
        const expandCount = Math.min(sessionPreviewLimit, hiddenSessionCount)
        const canStartInGroupDirectory = group.directory !== 'Other'
        // With multiple machines in the unfiltered view, disambiguate
        // same-named directories by suffixing the machine label.
        const groupTitle = showMachineFilterBar && activeMachineFilter === null
            ? `${group.displayName} · ${resolveMachineLabel(group.machineId)}`
            : group.displayName
        return (
            <div key={group.key} data-session-scroll-anchor>
                <div
                    className="group/project sticky top-0 z-10 flex items-center gap-2 bg-[var(--app-bg)] py-1.5 pl-2 pr-2 text-left rounded-lg transition-colors hover:bg-[var(--app-secondary-bg)] cursor-pointer min-w-0 w-full select-none"
                    onClick={() => toggleGroup(group.key, isCollapsed)}
                    onContextMenu={(event) => {
                        event.preventDefault()
                        openProjectMenu(group, groupTitle, {
                            x: event.clientX,
                            y: event.clientY,
                        })
                    }}
                    title={group.directory}
                >
                    <ChevronIcon className="h-3.5 w-3.5 text-[var(--app-hint)] shrink-0" collapsed={isCollapsed} />
                    <span className="font-medium text-sm truncate flex-1">
                        {groupTitle}
                    </span>
                    <CopyPathButton path={group.directory} className="opacity-0 group-hover/project:opacity-100 transition-opacity duration-150" />
                    {onNewSessionInDirectory && canStartInGroupDirectory ? (
                        <button
                            type="button"
                            onClick={(event) => {
                                event.stopPropagation()
                                onNewSessionInDirectory({
                                    machineId: group.machineId,
                                    directory: group.directory
                                })
                            }}
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--app-hint)] opacity-70 transition-colors hover:bg-[var(--app-secondary-bg)] hover:text-[var(--app-link)] hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)]"
                            title={t('sessions.group.new')}
                            aria-label={t('sessions.group.new')}
                        >
                            <PlusIcon className="h-3.5 w-3.5" />
                        </button>
                    ) : null}
                    <span className="text-[11px] tabular-nums text-[var(--app-hint)] shrink-0">
                        ({group.sessions.length})
                    </span>
                </div>

                {/* Sessions */}
                <CollapsiblePanel open={!isCollapsed}>
                    <div className="flex flex-col gap-0.5 ml-2 py-1">
                        {visibleGroupSessions.map((s, index) => (
                            <div key={s.id} className="contents">
                                {shouldShowPinnedDivider(visibleGroupSessions, index) ? (
                                    <div
                                        data-testid="session-pin-divider"
                                        className="ml-2.5 mr-2 my-1 border-t border-[var(--app-border)]"
                                        aria-hidden="true"
                                    />
                                ) : null}
                                <SessionItem
                                    session={s}
                                    onSelect={props.onSelect}
                                    showPath={false}
                                    api={api}
                                    titleSuggestionAvailable={titleSuggestionAvailable}
                                    selected={s.id === selectedSessionId}
                                    showDetailedStatus={showDetailedStatus}
                                    activityTimeBasis="user"
                                    lastSeenVersion={lastSeenVersion}
                                />
                            </div>
                        ))}
                        {group.sessions.length > sessionPreviewLimit && (hiddenSessionCount > 0 || canShowFewerSessions) ? (
                            <div className="ml-2.5 mr-2 my-1 flex gap-1.5">
                                {canShowFewerSessions ? (
                                    <button
                                        type="button"
                                        onClick={() => showFewerSessions(group)}
                                        className="flex min-w-0 flex-1 items-center justify-center gap-1 rounded-md border border-dashed border-[var(--app-border)] px-2 py-1 text-center text-xs text-[var(--app-hint)] transition-colors hover:bg-[var(--app-subtle-bg)] hover:text-[var(--app-fg)]"
                                    >
                                        <SessionPreviewArrowIcon direction="up" className="h-3 w-3 shrink-0" />
                                        {t('sessions.group.collapse', { n: collapseCount })}
                                    </button>
                                ) : null}
                                {hiddenSessionCount > 0 ? (
                                    <button
                                        type="button"
                                        onClick={() => showMoreSessions(group)}
                                        className="flex min-w-0 flex-1 items-center justify-center gap-1 rounded-md border border-dashed border-[var(--app-border)] px-2 py-1 text-center text-xs text-[var(--app-hint)] transition-colors hover:bg-[var(--app-subtle-bg)] hover:text-[var(--app-fg)]"
                                    >
                                        <SessionPreviewArrowIcon direction="down" className="h-3 w-3 shrink-0" />
                                        {t('sessions.group.expand', { n: expandCount })}
                                    </button>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                </CollapsiblePanel>
            </div>
        )
    }

    // Auto-expand group containing the selected session only when
    // the selected-session/group pair changes. Without this guard, every live
    // session-list refresh (for example tool-call updates from a running selected
    // session) reopens a path the user just collapsed.
    useEffect(() => {
        if (!selectedSessionId) {
            autoExpandedSelectedSessionKeyRef.current = null
            return
        }

        // Pinned "in progress" sessions are not rendered inside directory
        // groups, so only auto-expand when the selected session actually lives
        // in a visible group. Using `allGroups` here would expand the group
        // below whenever a running session is opened.
        const group = groups.find(g =>
            g.sessions.some(s => s.id === selectedSessionId)
        )
        if (!group) {
            // The selected session is not rendered inside any directory group
            // (e.g. it moved to the pinned "in progress" section). Drop the
            // guard so it auto-expands again when it transitions back into a
            // group later.
            if (!isFiltering) {
                autoExpandedSelectedSessionKeyRef.current = null
            }
            return
        }

        const autoExpandKey = `${selectedSessionId}::${group.key}`
        if (autoExpandedSelectedSessionKeyRef.current === autoExpandKey) return
        autoExpandedSelectedSessionKeyRef.current = autoExpandKey

        const setOverrides = isFiltering ? setFilterCollapseOverrides : setCollapseOverrides
        setOverrides(prev => expandSelectedSessionCollapseOverrides(prev, group))
    }, [selectedSessionId, groups, isFiltering])

    // Clean up stale collapse overrides
    useEffect(() => {
        setCollapseOverrides(prev => {
            if (prev.size === 0) return prev
            const next = new Map(prev)
            const knownKeys = new Set<string>()
            for (const g of allGroups) {
                knownKeys.add(g.key)
                knownKeys.add(`sessions::${g.key}`)
            }
            let changed = false
            for (const key of next.keys()) {
                if (!knownKeys.has(key)) {
                    next.delete(key)
                    changed = true
                }
            }
            return changed ? next : prev
        })
    }, [allGroups])

    // Clean up reveal caps for groups that no longer exist.
    useEffect(() => {
        setSessionVisibleCounts(prev => {
            if (prev.size === 0) return prev
            const knownKeys = new Set(allGroups.map(g => g.key))
            const next = new Map(prev)
            let changed = false
            for (const key of next.keys()) {
                if (!knownKeys.has(key)) {
                    next.delete(key)
                    changed = true
                }
            }
            return changed ? next : prev
        })
    }, [allGroups])

    // The search control unmounts when the list empties; reset the expansion so
    // it cannot suppress header actions (or re-expand on its own when sessions
    // return) while no search control is rendered.
    const showSearch = props.sessions.length > 0 || historyDeferred || Boolean(props.hasGroupRows) || (props.groupedSessions?.length ?? 0) > 0
    useEffect(() => {
        if (!showSearch) setSearchExpanded(false)
    }, [showSearch])

    const showHeaderRow = showSearch || renderHeader || Boolean(props.headerActions) || Boolean(props.toolbarExtras?.length)

    useEffect(() => () => {
        actionsObserverRef.current?.disconnect()
    }, [])
    useLayoutEffect(() => {
        const search = headerRowRef.current?.querySelector<HTMLElement>('[data-testid="session-list-search"]')
        const nextChrome = search && search.dataset.expanded !== 'true'
            ? measureSearchChrome(search)
            : 0
        setSearchChromePx((previous) => previous === nextChrome ? previous : nextChrome)
        const root = toolbarMeasureRef.current
        if (!root) return
        const next: Record<string, number> = {}
        for (const node of root.querySelectorAll<HTMLElement>('[data-measure-id]')) {
            const id = node.dataset.measureId
            if (!id || id === '__more') continue
            const width = node.offsetWidth
            if (width > 0) next[id] = width
        }
        setToolbarSlotWidths((previous) => {
            const previousKeys = Object.keys(previous)
            const nextKeys = Object.keys(next)
            if (previousKeys.length === nextKeys.length && nextKeys.every((key) => previous[key] === next[key])) {
                return previous
            }
            return next
        })
        const moreNode = root.querySelector<HTMLElement>('[data-measure-id="__more"]')
        const parsedGap = Number.parseFloat(getComputedStyle(root).columnGap)
        const morePx = moreNode && moreNode.offsetWidth > 0 ? moreNode.offsetWidth : TOOLBAR_MORE_PX
        const gapPx = Number.isFinite(parsedGap) && parsedGap > 0 ? parsedGap : TOOLBAR_GAP_PX
        const machinePx = machineMenuRef.current?.offsetWidth ?? 0
        setToolbarChrome((previous) => (
            previous.morePx === morePx && previous.gapPx === gapPx && previous.machinePx === machinePx
                ? previous
                : { morePx, gapPx, machinePx }
        ))
        // Search may use a 9rem chip. Reserve padding + gap + visible machine
        // menu + More so that chip cannot eat the trailing controls (#2040).
        const row = headerRowRef.current
        const rowBox = row && row.clientWidth > 0 ? row.clientWidth : toolbarRowBoxPx
        const rowStyle = row ? getComputedStyle(row) : null
        const rowPad = rowStyle
            ? (Number.parseFloat(rowStyle.paddingLeft) || 0) + (Number.parseFloat(rowStyle.paddingRight) || 0)
            : 0
        const trailing = gapPx
            + (machinePx > 0 ? machinePx + gapPx : 0)
            + morePx
        const nextSearchMax = rowBox > 0 ? Math.max(0, rowBox - rowPad - trailing) : 0
        setSearchMaxPx((previous) => previous === nextSearchMax ? previous : nextSearchMax)
    })

    // Pull-to-refresh on the scrollable list. Touch-only gesture mirroring the
    // pull-to-load-older pattern in HappyThread; desktop has no overscroll
    // bounce to make a wheel pull feel right, so it stays on live updates.
    const scrollContainerRef = useRef<HTMLDivElement>(null)
    useTransientScrollbar(scrollContainerRef, 'left')
    const [pullState, setPullState] = useState<PullToRefreshState>('idle')
    const pullStateRef = useRef<PullToRefreshState>('idle')
    const [isRefreshing, setIsRefreshing] = useState(false)
    const isRefreshingRef = useRef(false)
    const onRefreshRef = useRef(props.onRefresh)
    useEffect(() => {
        onRefreshRef.current = props.onRefresh
    }, [props.onRefresh])

    useEffect(() => {
        const container = scrollContainerRef.current
        if (!container) return

        let pullStartY: number | null = null

        const updatePullState = (state: PullToRefreshState) => {
            if (pullStateRef.current === state) {
                return
            }
            pullStateRef.current = state
            setPullState(state)
        }

        const triggerRefresh = () => {
            if (isRefreshingRef.current) {
                return
            }
            isRefreshingRef.current = true
            setIsRefreshing(true)
            void Promise.resolve(onRefreshRef.current()).finally(() => {
                isRefreshingRef.current = false
                setIsRefreshing(false)
            })
        }

        const handleTouchStart = (event: TouchEvent) => {
            updatePullState('idle')
            pullStartY = container.scrollTop <= 0 && !isRefreshingRef.current
                ? event.touches[0]?.clientY ?? null
                : null
        }

        const handleTouchMove = (event: TouchEvent) => {
            if (pullStartY === null) {
                return
            }
            if (container.scrollTop > 0) {
                pullStartY = null
                updatePullState('idle')
                return
            }
            const currentY = event.touches[0]?.clientY
            if (currentY !== undefined) {
                updatePullState(getPullToRefreshState(currentY - pullStartY))
            }
        }

        const handleTouchEnd = () => {
            const shouldRefresh = pullStartY !== null
                && pullStateRef.current === 'ready'
                && container.scrollTop <= 0
            pullStartY = null
            updatePullState('idle')
            if (shouldRefresh) {
                triggerRefresh()
            }
        }

        const handleTouchCancel = () => {
            pullStartY = null
            updatePullState('idle')
        }

        container.addEventListener('touchstart', handleTouchStart, { passive: true })
        container.addEventListener('touchmove', handleTouchMove, { passive: true })
        container.addEventListener('touchend', handleTouchEnd, { passive: true })
        container.addEventListener('touchcancel', handleTouchCancel, { passive: true })
        return () => {
            container.removeEventListener('touchstart', handleTouchStart)
            container.removeEventListener('touchmove', handleTouchMove)
            container.removeEventListener('touchend', handleTouchEnd)
            container.removeEventListener('touchcancel', handleTouchCancel)
        }
    }, [])

    return (
        <div className="flex min-h-0 w-full flex-1 flex-col">
            <div className="session-list-scrollbar-offset mx-auto w-full max-w-content shrink-0">
            {showHeaderRow ? (
                // One toolbar row always. Never flex-wrap: wrapping burned a whole
                // line on Quest when the icon slab did not fit beside search
                // (tiann/hapi#2039). Secondary chrome sheds via container query
                // instead of taking a second row.
                <div
                    ref={headerRowRef}
                    data-testid="session-list-header-row"
                    className="@container flex min-w-0 w-full flex-nowrap items-center gap-1 px-2 py-1"
                >
                    {showSearch ? (
                        <SessionListSearch
                            value={searchQuery}
                            excludeMatches={excludeMatches}
                            onExcludeMatchesChange={(exclude) => {
                                setExcludeMatches(exclude)
                                setSearchResultSelection(null)
                            }}
                            onChange={(value) => {
                                setSearchQuery(value)
                                setSearchResultSelection(null)
                            }}
                            customStart={customStart}
                            customEnd={customEnd}
                            sessionActivityDates={sessionActivityDates}
                            onOpenDatePicker={() => {
                                if (historyDeferred) void onLoadHistory?.().catch(() => {})
                            }}
                            onDateRangeChange={(start, end) => {
                                setCustomStart(start)
                                setCustomEnd(end)
                            }}
                            expanded={searchExpanded}
                            onExpandedChange={setSearchExpanded}
                            chromeMinPx={searchQuery.length > 0 ? searchChromePx : 0}
                            maxWidthPx={searchQuery.length > 0 ? searchMaxPx : 0}
                        />
                    ) : null}
                    {!(showSearch && searchExpanded) ? (
                        <div
                            ref={setHeaderActionsNode}
                            data-testid="session-list-header-actions"
                            // flex-1 min-w-0: the box is the row's leftover after search
                            // chrome, not the width of whatever icons are already
                            // showing. shrink-0 made that leftover follow the
                            // cluster and search overlapped (#2040).
                            className="relative flex min-w-0 flex-1 flex-nowrap items-center justify-end gap-1"
                        >
                            {(() => {
                                // Shed one control at a time, highest keep first.
                                // Keep actions at the right edge without folding the
                                // whole row at a single width gate (#2039).
                                const machineAndGap = toolbarChrome.machinePx > 0
                                    ? toolbarChrome.machinePx + toolbarChrome.gapPx
                                    : 0
                                // Prefer the flex allocation. It tracks the row, not the
                                // icons already on it. If they all fit, More is empty.
                                const allocated = headerActionsRef.current?.clientWidth ?? 0
                                const gutter = allocated > 0
                                    ? allocated
                                    : headerRowWidth > 0
                                        ? headerRowWidth
                                        : 0
                                const budget = gutter > 0
                                    ? Math.max(0, gutter - machineAndGap)
                                    : toolbarActionBudget(0, searchQuery.length > 0)
                                const slotWidth = (id: string, fallback: number) => {
                                    const measured = toolbarSlotWidths[id] ?? 0
                                    return measured > 0 ? measured : fallback
                                }
                                const definedSlots: Array<ToolbarShedSlot & { node: ReactNode }> = []
                                if (actionableUnreadSessionCount > 0) {
                                    definedSlots.push({
                                        id: 'mark-all',
                                        keep: 7,
                                        widthPx: slotWidth('mark-all', TOOLBAR_ICON_PX),
                                        node: (
                                            <button
                                                type="button"
                                                onClick={() => setMarkAllReadOpen(true)}
                                                title={t('sessions.markAllRead.button', { count: unreadSessionCount })}
                                                aria-label={t('sessions.markAllRead.button', { count: unreadSessionCount })}
                                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--app-hint)] transition-colors hover:bg-[var(--app-subtle-bg)] hover:text-[var(--app-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)]"
                                            >
                                                <MarkAllReadIcon className="h-5 w-5" />
                                            </button>
                                        )
                                    })
                                }
                                for (const extra of props.toolbarExtras ?? []) {
                                    definedSlots.push({
                                        id: extra.id,
                                        keep: extra.keep,
                                        widthPx: slotWidth(extra.id, extra.widthPx ?? TOOLBAR_ICON_PX),
                                        node: extra.node
                                    })
                                }
                                if (props.headerActions) {
                                    definedSlots.push({
                                        id: 'header-actions',
                                        keep: 6,
                                        widthPx: slotWidth('header-actions', TOOLBAR_ICON_PX),
                                        node: props.headerActions
                                    })
                                }
                                if (renderHeader) {
                                    definedSlots.push({
                                        id: 'new',
                                        keep: 4,
                                        widthPx: slotWidth('new', TOOLBAR_ICON_PX),
                                        node: (
                                            <button
                                                type="button"
                                                onClick={props.onNewSession}
                                                className="session-list-new-button flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--app-link)] transition-colors"
                                                title={t('sessions.new')}
                                            >
                                                <PlusIcon className="h-5 w-5" />
                                            </button>
                                        )
                                    })
                                }
                                const { visibleIds, overflowIds } = shedToolbarSlots(definedSlots, budget, {
                                    morePx: toolbarChrome.morePx,
                                    gapPx: toolbarChrome.gapPx
                                })
                                const byId = new Map(definedSlots.map((slot) => [slot.id, slot]))
                                const visible = visibleIds.map((id) => byId.get(id)).filter((slot) => slot != null)
                                const overflow = overflowIds.map((id) => byId.get(id)).filter((slot) => slot != null)
                                return (
                                    <>
                                        <div
                                            ref={toolbarMeasureRef}
                                            aria-hidden
                                            inert
                                            className="pointer-events-none absolute left-0 top-0 -z-10 flex h-0 w-max gap-1 overflow-hidden opacity-0"
                                        >
                                            {definedSlots.map((slot) => (
                                                <span key={slot.id} data-measure-id={slot.id} className="inline-flex shrink-0">
                                                    {slot.node}
                                                </span>
                                            ))}
                                            <span data-measure-id="__more" className="inline-flex h-9 w-9 shrink-0" />
                                        </div>
                                        {showMachineFilterBar ? (
                                            <div
                                                ref={machineMenuRef}
                                                data-testid="session-list-header-machine-menu"
                                                className="inline-flex shrink-0"
                                            >
                                                <MachineFilterMenu
                                                    machines={machineFilterItems}
                                                    totalCount={contextFilteredSessions.length}
                                                    value={activeMachineFilter}
                                                    onChange={setMachineFilter}
                                                />
                                            </div>
                                        ) : null}
                                        {visible.map((slot) => (
                                            <span key={slot.id} data-testid={`session-toolbar-slot-${slot.id}`} className="contents">
                                                {slot.node}
                                            </span>
                                        ))}
                                        {overflow.length > 0 ? (
                                            <SessionListHeaderOverflow>
                                                {overflow.map((slot) => (
                                                    <span key={slot.id} data-testid={`session-toolbar-slot-${slot.id}`} className="contents">
                                                        {slot.node}
                                                    </span>
                                                ))}
                                            </SessionListHeaderOverflow>
                                        ) : null}
                                    </>
                                )
                            })()}
                        </div>
                    ) : null}
                </div>
            ) : null}

            {renderHeader ? (
                <div className="flex flex-wrap gap-1 px-2 pb-1">
                    {[
                        { label: t('sessions.view.status.active'), active: showActiveSessionsOnly, update: setShowActiveSessionsOnly },
                        { label: t('sessions.view.working'), active: workingOnly, update: setWorkingOnly },
                        ...(api ? [{ label: t('sessions.filter.scratchlist'), active: draftsOnly, update: setDraftsOnly }] : []),
                    ].map(({ label, active, update }) => (
                        <button
                            key={label}
                            type="button"
                            aria-pressed={active}
                            onClick={() => update(!active)}
                            className={cn(
                                'min-h-8 rounded-full border border-[var(--app-border)] px-2.5 text-xs',
                                active ? 'bg-[var(--app-secondary-bg)] text-[var(--app-fg)]' : 'text-[var(--app-hint)]'
                            )}
                        >
                            {label}
                        </button>
                    ))}
                    {draftFilter.isLoading ? <span role="status">{t('sessions.filter.loading')}</span> : null}
                    {draftFilter.error ? <button type="button" onClick={() => void draftFilter.refetch()}>{t('sessions.filter.error')}</button> : null}
                </div>
            ) : null}
            {showMachineFilterBar ? (
                <MachineFilterBar
                    machines={machineFilterItems}
                    totalCount={contextFilteredSessions.length}
                    value={activeMachineFilter}
                    onChange={setMachineFilter}
                />
            ) : null}
            </div>

            <div className="relative flex min-h-0 flex-1 flex-col">
            {isRefreshing || pullState !== 'idle' || props.isLoading ? (
                <div
                    role="status"
                    aria-live="polite"
                    className="pointer-events-none absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-[var(--app-border)] bg-[var(--app-bg)]/90 px-2.5 py-1 text-xs text-[var(--app-hint)] shadow-sm backdrop-blur"
                >
                    {isRefreshing || props.isLoading
                        ? <Spinner size="sm" label={null} className="text-current" />
                        : <PullRefreshIcon rotation={getPullRefreshIndicatorRotation(pullState)} />}
                    <span>
                        {isRefreshing
                            ? t('sessions.refresh.refreshing')
                            : props.isLoading
                                ? t('misc.loading')
                                : pullState === 'ready'
                                    ? t('sessions.refresh.release')
                                    : t('sessions.refresh.pull')}
                    </span>
                </div>
            ) : null}
            <div ref={scrollContainerRef} className="app-scroll-y session-list-scrollbar-left scrollbar-auto-hide min-h-0 flex-1">
            <SessionListScrollAnchor sessions={props.sessions} className="mx-auto flex w-full max-w-content flex-col gap-1 pl-1.5 pr-2 pb-2">
                {props.groupsStatus}
                {!useActivitySections || isFiltering ? renderChatGroups([...chatGroupSections.working, ...chatGroupSections.active, ...chatGroupSections.idle, ...chatGroupSections.recent]) : null}
                {props.sessions.length === 0 && !props.isLoading && !props.hasGroupRows && !historyDeferred ? (
                    <SessionsEmptyState
                        onNewSession={props.onNewSession}
                        onBrowse={props.onBrowse}
                    />
                ) : null}

                {hasTextQuery && !excluding ? (
                    <div
                        className="mx-3 mb-1 flex items-center gap-1 rounded-lg bg-[var(--app-secondary-bg)] p-0.5"
                        role="tablist"
                        aria-label={t('sessions.messageSearch.title')}
                        data-testid="search-results-tabs"
                    >
                        {searchResultTabOrder.map((tab) => (
                            <button
                                key={tab}
                                type="button"
                                role="tab"
                                aria-selected={searchResultTab === tab}
                                onClick={() => setSearchResultSelection(tab)}
                                className={cn(
                                    'flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)]',
                                    searchResultTab === tab
                                        ? 'bg-[var(--app-bg)] font-medium text-[var(--app-fg)]'
                                        : 'text-[var(--app-hint)] hover:text-[var(--app-fg)]'
                                )}
                            >
                                <span className="min-w-0 truncate">
                                    {t(tab === 'chats' ? 'sessions.search.tabChats' : 'sessions.search.tabMessages')}
                                </span>
                                {tab === 'chats' && searchScoreIndex && !historyDeferred ? (
                                    <span className="shrink-0 text-[11px] tabular-nums opacity-70">
                                        ({searchScoreIndex.matchedIds.size + matchingChatGroupCount})
                                    </span>
                                ) : tab === 'messages' && messageSearchState.response ? (
                                    <span className="shrink-0 text-[11px] tabular-nums opacity-70">
                                        ({messageSearchState.response.total})
                                    </span>
                                ) : null}
                            </button>
                        ))}
                    </div>
                ) : null}

                {showSessionSections && historyDeferred && (isFiltering || showProjectGroups || activeMachineFilter !== null)
                    && (historyLoading || historyError) ? renderHistoryStatus() : null}
                {showSessionSections && !historyDeferred && props.sessions.length > 0 && (isFiltering || activeMachineFilter !== null) && groups.length === 0 && workingSessions.length === 0 && activeSessions.length === 0 && idleSessions.length === 0 && recentSessions.length === 0 && globalPinnedSessions.length === 0 ? (
                    <div className="px-4 py-8 text-center text-sm text-[var(--app-hint)]">
                        {t('sessions.search.noResults')}
                    </div>
                ) : null}

                {showSessionSections && (globalPinnedSessions.length > 0 || chatGroupSections.pinned.length > 0) ? (
                    <div key="pinned-section">
                        <div
                            className="group/pinned flex min-w-0 w-full select-none cursor-pointer items-center gap-2 rounded-lg py-1.5 pl-2 pr-2 transition-colors hover:bg-[var(--app-secondary-bg)]"
                            role="button"
                            tabIndex={0}
                            aria-expanded={!pinnedSectionCollapsed || isFiltering}
                            onClick={() => setPinnedSectionCollapsed((value) => !value)}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault()
                                    setPinnedSectionCollapsed((value) => !value)
                                }
                            }}
                            title={t('sessions.pinnedSection')}
                        >
                            <ChevronIcon className="h-3.5 w-3.5 text-[var(--app-hint)] shrink-0" collapsed={pinnedSectionCollapsed && !isFiltering} />
                            <PinnedSectionIcon className="h-3.5 w-3.5 shrink-0 text-[var(--app-hint)]" />
                            <span className="min-w-0 truncate text-sm font-medium">{t('sessions.pinnedSection')}</span>
                            <span className="min-w-0 flex-1" aria-hidden="true" />
                            <span className="shrink-0 text-[11px] tabular-nums text-[var(--app-hint)]">
                                ({globalPinnedSessions.length + chatGroupSections.pinned.length})
                            </span>
                        </div>
                        <CollapsiblePanel open={!pinnedSectionCollapsed || isFiltering}>
                                <div className="flex flex-col gap-0.5 ml-2 py-1">
                                    {renderChatGroups(chatGroupSections.pinned)}
                                    {globalPinnedSessions.map((s) => (
                                        <SessionItem
                                            key={s.id}
                                            session={s}
                                            onSelect={props.onSelect}
                                            showPath={false}
                                            api={api}
                                            titleSuggestionAvailable={titleSuggestionAvailable}
                                            selected={s.id === selectedSessionId}
                                            showDetailedStatus={showDetailedStatus}
                                            inRunningSection
                                            projectLabel={getProjectDisplayName(s)}
                                            machineLabel={resolveMachineLabel(s.metadata?.machineId ?? null)}
                                            activityTimeBasis="user"
                                            lastSeenVersion={lastSeenVersion}
                                        />
                                    ))}
                                </div>
                        </CollapsiblePanel>
                    </div>
                ) : null}

                {hasTextQuery && searchResultTab === 'messages' ? (
                    <MessageSearchResults
                        api={api}
                        query={normalizedQuery}
                        state={messageSearchState}
                        onSelect={props.onSelect}
                        sessionTitles={messageSearchSessionTitles}
                    />
                ) : null}

                {showSessionSections ? renderSessionSection({
                    sectionKey: 'working-section', titleKey: 'sessions.runningSection', collapsed: false,
                    sessions: workingSessions, activityTimeBasis: 'user', collapsible: false,
                    chatGroups: useActivitySections && !isFiltering ? chatGroupSections.working : [],
                }) : null}
                {showSessionSections ? renderSessionSection({
                    sectionKey: 'active-section', titleKey: 'sessions.activeSection', collapsed: false,
                    sessions: activeSessions, activityTimeBasis: 'agent', collapsible: false, mergedRows: activeRows,
                    chatGroups: useActivitySections && !isFiltering ? chatGroupSections.active : [],
                }) : null}
                {showSessionSections ? renderSessionSection({
                    sectionKey: 'idle-section', titleKey: 'session.item.idle', collapsed: parkedSectionCollapsed,
                    onToggle: () => setParkedSectionCollapsed(value => !value),
                    sessions: idleSessions, activityTimeBasis: 'agent', collapsible: true,
                    chatGroups: useActivitySections && !isFiltering ? chatGroupSections.idle : [],
                }) : null}
                {showSessionSections ? renderRecentSessions() : null}
                {showSessionSections ? groups.map(renderDirectoryGroup) : null}
            </SessionListScrollAnchor>
            </div>
            </div>
            {groupActionError ? <ConfirmDialog isOpen onClose={() => setGroupActionError(null)} title={t('groups.actionError')}
                description={groupActionError} confirmLabel={t('dialog.reopen.dismiss')} confirmingLabel={t('dialog.reopen.dismiss')}
                onConfirm={async () => setGroupActionError(null)} isPending={false} centerTitle /> : null}
            <ProjectActionMenu
                state={projectMenu}
                onClose={() => setProjectMenu(null)}
                onDelete={setProjectDeleteTarget}
            />
            <ConfirmDialog
                isOpen={projectDeleteTarget !== null}
                onClose={() => {
                    if (!projectDeletePending) setProjectDeleteTarget(null)
                }}
                title={t('sessions.project.deleteTitle')}
                description={t('sessions.project.deleteDescription', {
                    count: projectDeleteTarget?.sessions.length ?? 0,
                    name: projectDeleteTarget?.title ?? '',
                })}
                confirmLabel={t('sessions.project.deleteConfirm')}
                confirmingLabel={t('sessions.project.deleting')}
                onConfirm={deleteProjectSessions}
                isPending={projectDeletePending}
                centerTitle
                destructive
            />
            <ConfirmDialog
                isOpen={markAllReadOpen}
                onClose={() => setMarkAllReadOpen(false)}
                title={t('sessions.markAllRead.title')}
                description={t('sessions.markAllRead.description', { count: unreadSessionCount })}
                confirmLabel={t('sessions.markAllRead.confirm')}
                confirmingLabel={t('sessions.markAllRead.confirming')}
                onConfirm={async () => {
                    markAllSessionsSeen(readableSessions)
                }}
                isPending={false}
                centerTitle
                destructive
            />
        </div>
    )
}
