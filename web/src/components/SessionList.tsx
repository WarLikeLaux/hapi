import { isMachineScopedNativeIdField, BLOCKED_NOTIFY_STALE_MS } from '@hapi/protocol'
import { hasRunningAttachedJob } from '@/lib/sessionInProgress'
import { isMentionableSession, SESSION_MENTION_DRAG_MIME } from '@/lib/sessionReference'
import { getSessionBlockedState } from '@/lib/sessionAttention'
import { usePlatform } from '@/hooks/usePlatform'
import { useSessionActions, usePendingSessionArchives, usePendingSessionParks } from '@/hooks/mutations/useSessionActions'
import { UnblockReasonDialog } from '@/components/UnblockReasonDialog'
import {
    BLOCKED_ALERT_PULSE_MS,
    useBlockedAlertMode,
    type BlockedAlertMode
} from '@/hooks/useBlockedAlertMode'
import { playBlockedAlertSound, unlockBlockedAlertAudioContext } from '@/lib/blockedAlertSound'
import { safeCopyToClipboard } from '@/lib/clipboard'
import { ProjectAppearance } from '@/components/ProjectAppearance'
import { useProjectPreferences } from '@/hooks/useProjectPreferences'
import { SessionListItemActions } from '@/components/SessionItemActions'
import { SESSION_LIST_ITEM_CLASS, SessionWorkingIcon } from '@/components/SessionRowLayout'
import type { SessionGroup as ChatGroup } from '@hapi/protocol'
import { SessionGroupRows } from '@/components/SessionGroups'
import { presentSessionGroup, type GroupSection } from '@/lib/sessionGroups'
import { createContext, useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { SessionListScrollAnchor } from './SessionListScrollAnchor'
import type { SessionSummary } from '@/types/api'
import { SESSION_LIFECYCLE_PARKED } from '@hapi/protocol'
import type { ApiClient, ProjectPreference } from '@/api/client'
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
    if (section === 'working-section') return <SessionWorkingIcon />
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
import { useOnlineMachinesOnly } from '@/hooks/useOnlineMachinesOnly'
import type { MachineListState } from '@/hooks/queries/useMachines'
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
import { defaultProjectPreference, disambiguateProjectGroupTitles, projectName, type ProjectGroupTitleInput } from '@/lib/sessionProjectLabel'
import { retargetSharePendingTransfer } from '@/lib/sharePendingState'
import type { Machine } from '@/types/api'
import { getMachinePlatform, presentMachineHealth } from '@/lib/machineHealth'
import { MachineFilterBar } from '@/components/MachineFilterBar'
import { useSessionListMachineFilter } from '@/hooks/useSessionListMachineFilter'
import { sortMachinesByOrder } from '@/lib/machine-order'
import { useTransientScrollbar } from '@/hooks/useTransientScrollbar'
import { SessionRowSummary, type SessionActivityTimeBasis } from '@/components/SessionRowSummary'
import { Spinner } from '@/components/Spinner'
import { basename } from '@/utils/path'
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
    machineId: string | null
    directory: string
    sessions: SessionSummary[]
    anchorPoint: { x: number; y: number }
}

function getSessionProjectDirectory(session: SessionSummary): string {
    return session.metadata?.worktree?.basePath ?? session.metadata?.path ?? 'Other'
}

function getProjectKey(machineId: string | null | undefined, directory: string): string {
    return `${machineId ?? UNKNOWN_MACHINE_ID}::${directory}`
}

function getSessionProjectKey(session: SessionSummary): string {
    return getProjectKey(session.metadata?.machineId, getSessionProjectDirectory(session))
}

function isParkedSession(session: SessionSummary): boolean {
    return session.metadata?.lifecycleState === SESSION_LIFECYCLE_PARKED
}

function useBlockedArrivalAlert(
    blockedIds: string[],
    mode: BlockedAlertMode,
    ready: boolean
): boolean {
    const [alertUntil, setAlertUntil] = useState(0)
    const [now, setNow] = useState(0)
    const seenRef = useRef<Set<string> | null>(null)

    // A `sound` preference already saved from a previous visit has no
    // enabling click to unlock Web Audio from — the reload itself is not a
    // user gesture. Unlocks from whatever the operator does first instead,
    // then gets out of the way (#1717 cold-review round 35).
    //
    // `pointerdown` alone misses two first-interaction shapes: some
    // browsers only grant the autoplay-unlock gesture on touch RELEASE,
    // not press, and a keyboard-only operator never fires a pointer event
    // at all (#1717 cold-review round 36). `keyup` covers the keyboard
    // case; `pointerup` covers the touch-release case.
    //
    // A touch fires `pointerdown` before `pointerup`. Stopping on the
    // FIRST event regardless of outcome removed every listener — including
    // `pointerup` — on a `pointerdown` whose `resume()` attempt did not
    // actually take, so the release that would have genuinely unlocked it
    // was never heard (#1717 cold-review round 36). Only stop once the
    // context is confirmed running.
    useEffect(() => {
        if (mode !== 'sound') return
        const events = ['pointerdown', 'pointerup', 'keyup'] as const
        const unlockOnce = () => {
            void unlockBlockedAlertAudioContext().then((unlocked) => {
                if (!unlocked) return
                events.forEach((event) => document.removeEventListener(event, unlockOnce))
            })
        }
        events.forEach((event) => document.addEventListener(event, unlockOnce))
        return () => events.forEach((event) => document.removeEventListener(event, unlockOnce))
    }, [mode])

    const key = blockedIds.join(',')
    useEffect(() => {
        if (!ready) return
        const current = new Set(blockedIds)
        const seen = seenRef.current
        seenRef.current = current

        if (seen === null) return
        const arrived = blockedIds.some(id => !seen.has(id))
        if (!arrived || mode === 'count') return

        setAlertUntil(Date.now() + BLOCKED_ALERT_PULSE_MS)
        if (mode === 'sound') playBlockedAlertSound()
    }, [key, mode, ready]) // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (alertUntil === 0) return
        const remaining = alertUntil - Date.now()
        if (remaining <= 0) {
            setAlertUntil(0)
            return
        }
        const timer = setTimeout(() => {
            setAlertUntil(0)
            setNow(value => value + 1)
        }, remaining)
        return () => clearTimeout(timer)
    }, [alertUntil])

    void now
    return alertUntil > 0
}

export type BlockedJumpDirection = 'none' | 'up' | 'down' | 'both'

const BLOCKED_DIRECTION_GLYPH: Record<BlockedJumpDirection, string | null> = {
    none: null,
    up: '\u2191',
    down: '\u2193',
    both: '\u2195'
}

function BlockedFilterIcon(props: { className?: string }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={props.className} aria-hidden="true">
            <path d="M3 5h18l-7 8v6l-4 2v-8Z" />
        </svg>
    )
}

function BlockedFlagIcon(props: { className?: string }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={props.className} aria-hidden="true">
            <path d="M4 21V4h13l-2 4 2 4H4" />
        </svg>
    )
}

/**
 * Jump to blockers outside the visible section or behind filters.
 *
 * Deliberately a plain action button, not a toggle: the blocked-only lens is
 * its own sibling control below, so keyboard and assistive activation reach
 * both behaviours natively rather than depending on a long-press gesture.
 */
function BlockedJumpPill(props: {
    count: number
    direction: BlockedJumpDirection
    /** Briefly true after a NEW blocker arrives — see `useBlockedArrivalAlert`. */
    alerting: boolean
    onJump: (viaKeyboard: boolean) => void
}) {
    const { t } = useTranslation()
    const glyph = BLOCKED_DIRECTION_GLYPH[props.direction]
    const label = t('sessions.blocked.jump', { count: props.count })

    return (
        <button
            type="button"
            onClick={(event) => props.onJump(event.detail === 0)}
            data-testid="blocked-jump-pill"
            title={label}
            aria-label={label}
            className={cn(
                'flex h-9 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)]',
                'text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)]',
                // Pulse only on arrival, never continuously: a permanent pulse
                // at fleet scale is wallpaper within a day, and this needs to
                // still mean something on day 200.
                props.alerting ? 'animate-blocked-alert' : ''
            )}
        >
            <BlockedFlagIcon className="h-3.5 w-3.5" />
            <span>{props.count}</span>
            {glyph ? <span aria-hidden="true">{glyph}</span> : null}
        </button>
    )
}

/** Blocked-only lens, mirroring the existing unread-only header toggle. */
function BlockedLensToggle(props: {
    active: boolean
    count: number
    onToggle: () => void
}) {
    const { t } = useTranslation()
    const label = props.active
        ? t('sessions.blockedFilter.showingOnly', { count: props.count })
        : t('sessions.blockedFilter.hint')

    return (
        <button
            type="button"
            onClick={props.onToggle}
            data-testid="blocked-lens-toggle"
            aria-pressed={props.active}
            title={label}
            aria-label={label}
            className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)]',
                props.active
                    ? 'bg-[var(--app-secondary-bg)] text-[var(--app-link)]'
                    : 'text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)]'
            )}
        >
            <BlockedFilterIcon className="h-4 w-4" />
        </button>
    )
}

export type UnblockDialogTarget = {
    sessionId: string
    title: string
    at: number
    key: string
    note: string | null
}
const UnblockDialogRequestContext = createContext<((target: UnblockDialogTarget) => void) | null>(null)
function UnblockDialogHost(props: {
    target: UnblockDialogTarget
    api: ApiClient | null
    scrollContainer: React.RefObject<HTMLDivElement | null>
    onClose: (token: UnblockDialogTarget) => void
}) {
    const { target } = props
    const { acknowledgeBlocked, isPending } = useSessionActions(props.api, target.sessionId)
    return (
        <UnblockReasonDialog
            isOpen
            sessionTitle={target.title}
            blockedNote={target.note}
            isPending={isPending}
            // Resolved at restore time rather than captured: the row this was
            // opened from may have moved, or be gone from the DOM entirely.
            // The element carrying `data-session-id` IS the row button, so a
            // descendant selector found nothing. And the jump pill is not a
            // safe fallback: dismissing the LAST blocker unmounts it, which
            // left focus on the document body. The header row is always
            // mounted and carries `tabIndex={-1}` for exactly this.
            returnFocusTo={() => props.scrollContainer.current
                ?.querySelector<HTMLElement>(
                    `[data-session-id="${CSS.escape(target.sessionId)}"]`
                )
                ?? document.querySelector<HTMLElement>('[data-testid="blocked-jump-pill"]')
                ?? document.querySelector<HTMLElement>('[data-testid="session-list-header-row"]')}
            onClose={() => props.onClose(props.target)}
            onConfirm={async (reason) => {
                await acknowledgeBlocked({
                    reason,
                    observed: { at: target.at, key: target.key }
                })
            }}
        />
    )
}

/**
 * Which blocked row the jump pill should travel to (#1717).
 *
 * The pill draws an arrow from measured off-screen counts, but the target was
 * chosen by a cursor cycling through every blocker in update order — so with a
 * newer blocker already visible and an older one below the fold, the arrow
 * pointed down and the first click selected the row already on screen. The
 * operator had to click twice to go where the arrow said.
 *
 * A single direction is honoured by travelling to the nearest off-screen row
 * that way. With blockers both above and below, the arrow is not promising one
 * direction, so the fallback order keeps cycling and repeated clicks still
 * reach everything.
 *
 * `visited` breaks a second failure (cold-review round 21): a one-way arrow
 * always re-selects the nearest off-screen row in that direction, so with a
 * blocker pinned on screen, a second below the fold, and a third hidden by a
 * machine filter (never present in `above`/`below` at all), a down arrow
 * alternates between the first two forever and the third — which the pill's
 * own count promises exists — is never reached. Skipping an already-visited
 * directional candidate drops through to `fallbackOrder`, which the caller
 * builds from every counted blocker, filtered ones included.
 */
export function chooseBlockedJumpTarget(options: {
    direction: BlockedJumpDirection
    above: string[]
    below: string[]
    visited: ReadonlySet<string>
    fallbackOrder: string[]
}): string {
    const { direction, above, below, visited, fallbackOrder } = options
    // `above` is in document order, so the LAST entry is nearest the viewport.
    // `both` tries the SAME measured, guaranteed-off-screen candidates as
    // the single-direction cases — nearest `above` first, then `below` —
    // before ever reaching `fallbackOrder` below. Skipping straight to
    // `fallbackOrder` for `both` used to let an already-ON-SCREEN row
    // (not scoped to off-screen at all) win over a genuinely off-screen
    // blocker the arrow was already promising existed (#1717 cold-review
    // round 36).
    if (direction === 'up' || direction === 'both') {
        for (let i = above.length - 1; i >= 0; i -= 1) {
            if (!visited.has(above[i]!)) return above[i]!
        }
    }
    if (direction === 'down' || direction === 'both') {
        for (const id of below) {
            if (!visited.has(id)) return id
        }
    }
    for (const id of fallbackOrder) {
        if (!visited.has(id)) return id
    }
    // Every counted blocker was visited this cycle. The caller clears
    // `visited` before the lap that would hit this, so it is only reachable
    // from a stale snapshot mid-render — keep moving rather than return
    // nothing.
    return fallbackOrder[0] ?? above[above.length - 1] ?? below[0] ?? ''
}

/**
 * Off-screen blocked rows, above and below, as IDENTITIES (#1717).
 *
 * One list feeding both the arrow and the jump target, because two
 * computations of "which blockers are off-screen" drifted apart twice: the
 * arrow counted collapsed rows via their section header while the click could
 * only see mounted rows, so an up arrow from a collapsed section was answered
 * by a click that landed on a visible row below it.
 *
 * A collapsed section's rows leave the DOM once its transition settles, so
 * they are taken from state and positioned at the section header — which is
 * both where the arrow was computed from and where activating the pill lands.
 */
export function collectOffscreenBlockers(options: {
    bounds: { top: number; bottom: number }
    mounted: Array<{ id: string; top: number; bottom: number; height: number; collapsed: boolean }>
    collapsedSections: Array<{ ids: string[]; headerRect: { top: number; bottom: number } | null }>
}): { above: string[]; below: string[] } {
    // Collected into ONE position-ordered list before splitting into
    // above/below (#1717 cold-review round 30) — appending every collapsed
    // section's ids after all mounted ones (the previous two-pass shape)
    // put them last in `above` regardless of where their header actually
    // sits. A collapsed Pinned section above an expanded Blocked section
    // (both off-screen) made `chooseBlockedJumpTarget`'s "up" branch —
    // `above[above.length - 1]`, nearest the viewport — pick Pinned's id
    // over Blocked's, even though Blocked's mounted rows sit CLOSER to the
    // viewport than Pinned's collapsed header.
    const seen = new Set<string>()
    const positioned: Array<{ id: string; top: number; bottom: number }> = []
    for (const row of options.mounted) {
        if (row.collapsed) continue
        if (row.height <= 0) continue
        seen.add(row.id)
        positioned.push({ id: row.id, top: row.top, bottom: row.bottom })
    }
    for (const section of options.collapsedSections) {
        const rect = section.headerRect
        if (!rect) continue
        for (const id of section.ids) {
            if (seen.has(id)) continue
            seen.add(id)
            positioned.push({ id, top: rect.top, bottom: rect.bottom })
        }
    }
    positioned.sort((a, b) => a.top - b.top)
    const above: string[] = []
    const below: string[] = []
    for (const item of positioned) {
        if (item.bottom <= options.bounds.top) above.push(item.id)
        else if (item.top >= options.bounds.bottom) below.push(item.id)
    }
    return { above, below }
}
const FlashBlockedContext = createContext<string | null>(null)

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
    id: string
    machineId: string | null
    label: string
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
    // Collapse rows by the raw native id identity the hub resolved from full
    // metadata, compared exactly as the hub compares it: by field (not the
    // display flavor), raw value, and machine. DSH rows carry
    // no such identity: the hub merges confirmed DSH duplicates itself, and
    // the list shows both rows until it does.
    const identity = session.metadata?.nativeIdDedup
    if (!identity) return null
    // These native ids live in one machine's local store, and the hub keeps
    // sessions recorded on different machines apart: hiding one behind the
    // other would make an imported session look deleted.
    if (isMachineScopedNativeIdField(identity.field) && identity.machineId === null) return null
    // Serialized as a tuple: machine and native ids may contain any delimiter.
    return JSON.stringify([identity.field, identity.machineId, identity.value])
}

export function deduplicateSessionsByAgentId(sessions: SessionSummary[], selectedSessionId?: string | null): SessionSummary[] {
    const byAgentId = new Map<string, SessionSummary[]>()
    const result: SessionSummary[] = []

    for (const session of sessions) {
        const dedupKey = getSessionDedupKey(session)
        if (!dedupKey) {
            result.push(session)
            continue
        }
        const group = byAgentId.get(dedupKey)
        if (group) {
            group.push(session)
        } else {
            byAgentId.set(dedupKey, [session])
        }
    }

    for (const group of byAgentId.values()) {
        group.sort((a, b) => {
            // Active session always wins — it's the live connection
            if (a.active !== b.active) return a.active ? -1 : 1
            // Among inactive duplicates, keep the selected one visible
            if (a.id === selectedSessionId) return -1
            if (b.id === selectedSessionId) return 1
            // Preserve an explicit pin when otherwise choosing by recency
            if (Boolean(a.globalPinned) !== Boolean(b.globalPinned)) return a.globalPinned ? -1 : 1
            if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
            return b.updatedAt - a.updatedAt
        })
        // A preferred inactive row the sidebar would hide as an empty stub must
        // not hide a visible member of its group: the hub keeps both rows, and
        // the list would otherwise show neither.
        const winner = group.find(session => shouldShowSessionInSidebar(session, selectedSessionId)) ?? group[0]!
        result.push(winner)
        // The hub skips merge when two rows stay active, so no live member may
        // disappear behind its group's preferred row. Keep job-bearing losers
        // too: their outliving meter must remain reachable.
        for (const duplicate of group) {
            if (duplicate === winner) continue
            if (duplicate.active || hasRunningAttachedJob(duplicate) || getSessionBlockedState(duplicate, { now: Date.now() })) {
                result.push(duplicate)
            }
        }
    }

    return result
}

export function isSidebarEmptySessionStub(session: SessionSummary): boolean {
    if (session.active || session.hasConversationContent || session.lastNotify || hasRunningAttachedJob(session)) return false
    const meta = session.metadata
    if (!meta) return true
    if (meta.agentSessionId?.trim()) return false
    if (hasSessionTitleSignal(session)) return false
    return true
}

export function shouldShowSessionInSidebar(session: SessionSummary, selectedSessionId?: string | null): boolean {
    if (session.id === selectedSessionId) return true
    if (session.active || session.pinned || session.globalPinned || isParkedSession(session)) return true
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
        || isParkedSession(session)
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
            const displayName = displayNames?.get(key) ?? basename(group.directory)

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
                id: key,
                machineId,
                label: resolveMachineLabel(machineId),
                latestUserMessageAt: 0,
            }
            map.set(key, mg)
        }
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
    title: string
    appearance?: ReactNode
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
            className="fixed z-50 box-border w-80 max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-y-auto rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] p-1 shadow-lg animate-menu-pop"
            style={menuStyle}
        >
            <div className="max-w-64 truncate px-3 py-1.5 text-xs font-medium text-[var(--app-hint)]" title={target.directory}>
                {props.title}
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
                {props.appearance}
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
        isUnread?: (session: SessionSummary) => boolean
        /** Rows that stay visible past the limit for a reason of their own. */
        isRequired?: (session: SessionSummary) => boolean
    } = {}
): SessionSummary[] {
    const limit = options.limit ?? GROUP_SESSION_PREVIEW_LIMIT
    if (options.expanded || sessions.length <= limit) return sessions

    const requiredIds = new Set<string>()
    for (const session of sessions) {
        if (session.active && session.pendingRequestsCount > 0) requiredIds.add(session.id)
        else if (options.isRequired?.(session)) requiredIds.add(session.id)
        else if (options.isUnread?.(session)) requiredIds.add(session.id)
    }
    if (options.selectedSessionId && sessions.some(session => session.id === options.selectedSessionId)) {
        requiredIds.add(options.selectedSessionId)
    }

    return sessions.filter((session, index) => {
        return index >= sessions.length - limit || requiredIds.has(session.id)
    })
}

export function getExpandedSessionPreviewLimit(
    sessions: SessionSummary[],
    visibleSessions: SessionSummary[],
    currentLimit: number,
    step: number
): number {
    if (visibleSessions.length === sessions.length) return currentLimit
    const visibleIds = new Set(visibleSessions.map(session => session.id))
    let nextLimit = currentLimit
    let revealedCount = 0
    while (nextLimit < sessions.length && revealedCount < step) {
        if (!visibleIds.has(sessions[sessions.length - 1 - nextLimit]!.id)) revealedCount += 1
        nextLimit += 1
    }
    return nextLimit
}

export function getCollapsedSessionPreviewLimit(
    sessions: SessionSummary[],
    requiredSessions: SessionSummary[],
    currentLimit: number,
    step: number
): number {
    const floor = Math.max(1, step)
    const requiredIds = new Set(requiredSessions.map(session => session.id))
    let previousLimit = Math.min(currentLimit, sessions.length)
    let hiddenCount = 0
    while (previousLimit > floor && hiddenCount < floor) {
        previousLimit -= 1
        if (!requiredIds.has(sessions[sessions.length - 1 - previousLimit]!.id)) hiddenCount += 1
    }
    return previousLimit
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

/** Upper bound on how often the open-session tick re-measures during list churn. */
const TICK_RECOMPUTE_THROTTLE_MS = 100

/**
 * Browsers clamp how small a scrollbar thumb can shrink to (commonly ~20px)
 * so it stays grabbable on very long lists. We can't read the real native
 * value from JS, so this is an approximation of that floor, used only to
 * project the mark onto a plausible thumb geometry — not a claim that it
 * matches any particular browser's thumb exactly.
 */
const ASSUMED_MIN_THUMB_PX = 20

/**
 * Map the open session row's centered scroll position onto a 0..1 position on
 * the session-list scrollbar rail, projected through an assumed thumb size so
 * the mark lines up with where a thumb's CENTER would sit, not the full rail.
 *
 * `scrollRatio` is where the row's centered scroll offset falls across the
 * thumb's travel range (`scrollTop = 0` to `scrollTop = scrollHeight -
 * clientHeight`) — not the full `scrollHeight`, which conflates "where the
 * row sits in the document" with "where the thumb sits on the rail".
 *
 * That ratio alone still isn't a rail position: a thumb has height, so its
 * center only travels `clientHeight - thumbHeight`, inset by `thumbHeight / 2`
 * from each end. Skipping that inset places the mark where a thumb with zero
 * height would center — off from the real thumb by up to half its height.
 *
 * Returns null when a mark would lie: nothing overflows (no scrollbar), or
 * the row has no laid-out height yet.
 */
export function computeOpenSessionTickRatio(input: {
    scrollHeight: number
    clientHeight: number
    contentOffsetTop: number
    targetHeight: number
}): number | null {
    const { scrollHeight, clientHeight, contentOffsetTop, targetHeight } = input
    if (!(scrollHeight > 0) || !(clientHeight > 0)) return null
    const scrollRange = scrollHeight - clientHeight
    if (scrollRange <= 0) return null
    if (!(targetHeight > 0)) return null
    const centeredScrollTop = contentOffsetTop + targetHeight / 2 - clientHeight / 2
    const scrollRatio = Math.min(1, Math.max(0, centeredScrollTop / scrollRange))
    if (!Number.isFinite(scrollRatio)) return null

    const proportionalThumbHeight = (clientHeight * clientHeight) / scrollHeight
    const thumbHeight = Math.min(clientHeight, Math.max(ASSUMED_MIN_THUMB_PX, proportionalThumbHeight))
    const thumbTravel = clientHeight - thumbHeight
    if (thumbTravel <= 0) return 0.5
    const thumbCenterPx = thumbHeight / 2 + scrollRatio * thumbTravel
    const railRatio = thumbCenterPx / clientHeight
    if (!Number.isFinite(railRatio)) return null
    return Math.min(1, Math.max(0, railRatio))
}

export function shouldShowOpenSessionTick(input: {
    selectedSessionId: string | null | undefined
    rowFound: boolean
    insideCollapsedPanel: boolean
    rowFullyVisible: boolean
    tickRatio: number | null
}): boolean {
    if (!input.selectedSessionId) return false
    if (!input.rowFound) return false
    if (input.insideCollapsedPanel) return false
    // The row's own highlight already marks it as current while it's on
    // screen; the mark exists for the case the highlight can't cover, which
    // is the row being OFF screen. Showing both risks the exact ambiguity
    // #2639 reported (the mark can sit a few rows off from an already-visible
    // selection) for no benefit, since the highlight is already unambiguous.
    if (input.rowFullyVisible) return false
    return input.tickRatio != null
}

/** True when the row's full height sits within the scroll container's visible viewport. */
export function isSessionRowFullyVisible(
    containerRect: { top: number; bottom: number },
    rowRect: { top: number; bottom: number }
): boolean {
    return rowRect.top >= containerRect.top && rowRect.bottom <= containerRect.bottom
}

/**
 * Project group headers are `sticky top-0`: once scrolled to, they pin at the
 * container's own top edge and visually cover whatever scrolls underneath,
 * even though that content's `getBoundingClientRect()` still reports it as
 * sitting inside the container's geometric bounds. A header only occludes
 * while it is actually pinned there (`rect.top <= containerTop`) — one still
 * in normal flow further down the list doesn't count. Returns the lowest
 * point still covered, so the effective visible area starts below it.
 */
export function computeEffectiveViewportTop(
    containerTop: number,
    stickyHeaderRects: Array<{ top: number; bottom: number }>
): number {
    let effectiveTop = containerTop
    for (const rect of stickyHeaderRects) {
        if (rect.top <= containerTop && rect.bottom > effectiveTop) {
            effectiveTop = rect.bottom
        }
    }
    return effectiveTop
}

/** True when the row sits inside any closed `.collapsible-panel` ancestor (group collapsed). */
export function isSessionRowInsideCollapsedPanel(row: Element): boolean {
    return row.closest('.collapsible-panel:not([data-open])') != null
}

export function measureOpenSessionTickContentOffset(
    container: HTMLElement,
    row: HTMLElement
): { contentOffsetTop: number; targetHeight: number } {
    const containerRect = container.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    return {
        contentOffsetTop: rowRect.top - containerRect.top + container.scrollTop,
        targetHeight: rowRect.height,
    }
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
                if (event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-search-focus-boundary]')) return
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

// A count alone cannot identify an actionable prompt. Keep partial rows in
// their normal section until the hub supplies a request or a notify footer.
function sidebarBlocker(session: SessionSummary, now: number) {
    if (session.metadata?.muted) return null
    if (!session.lastNotify && !session.pendingRequests?.length && !session.pendingRequestRefs?.length) return null
    return getSessionBlockedState(session, { now })
}

function SessionItem(props: {
    isArchiving: boolean
    isParking: boolean
    session: SessionSummary
    onSelect: (sessionId: string) => void
    showPath?: boolean
    api: ApiClient | null
    titleSuggestionAvailable?: boolean
    selected?: boolean
    showDetailedStatus?: boolean
    inRunningSection?: boolean
    projectLabel?: string
    project?: ProjectPreference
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
    const { isTouch } = usePlatform()
    const requestUnblock = useContext(UnblockDialogRequestContext)
    const flash = useContext(FlashBlockedContext) === s.id
    const [staleTick, setStaleTick] = useState(0)
    const blocked = useMemo(
        () => sidebarBlocker(s, Date.now()),
        [s, staleTick]  // eslint-disable-line react-hooks/exhaustive-deps
    )
    const blockedAt = blocked?.at ?? null
    const blockedStale = blocked?.stale ?? false
    useEffect(() => {
        if (blockedAt === null || blockedStale) return
        const due = blockedAt + BLOCKED_NOTIFY_STALE_MS - Date.now()
        if (due <= 0) {
            setStaleTick((tick) => tick + 1)
            return
        }
        const timer = setTimeout(() => setStaleTick((tick) => tick + 1), due + 1)
        return () => clearTimeout(timer)
    }, [blockedAt, blockedStale])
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
    return <SessionListItemActions isArchiving={props.isArchiving} isParking={props.isParking} session={s} api={api} onSelect={onSelect}
        onMarkUnblocked={blocked && requestUnblock ? () => requestUnblock({
            sessionId: s.id, title: getSessionTitle(s), at: blocked.at, key: blocked.key,
            note: blocked.note
        }) : undefined}
        onOpenOverlayChange={holdPanel ?? undefined}
        titleSuggestionAvailable={titleSuggestionAvailable} currentContext={props.currentContext} onSetContext={props.onSetContext}>
        {(handlers, isParking) => (
            <button
                type="button"
                {...handlers}
                draggable={!isTouch && isMentionableSession(s)}
                onDragStart={event => {
                    handlers.onMouseLeave(event)
                    event.dataTransfer.setData(SESSION_MENTION_DRAG_MIME, JSON.stringify({ id: s.id, title: getSessionTitle(s) }))
                }}
                data-session-scroll-anchor
                data-session-id={s.id}
                data-session-blocked={blocked ? (blocked.stale ? 'stale' : 'active') : undefined}
                className={cn(SESSION_LIST_ITEM_CLASS, selected && 'bg-[var(--app-secondary-bg)]',
                    flash && 'ring-2 ring-[var(--app-link)]')}
                style={{ WebkitTouchCallout: 'none' }}
                aria-current={selected ? 'page' : undefined}
                aria-describedby={describedBy}
            >
                <SessionRowSummary
                    session={s}
                    blocked={Boolean(blocked)}
                    isParking={isParking}
                    showPath={showPath}
                    showDetailedStatus={showDetailedStatus}
                    selected={selected}
                    nestedTooltips
                    attentionTooltipId={attentionId}
                    lastSeenVersion={lastSeenVersion}
                    scheduleTooltipId={scheduleId}
                    inRunningSection={inRunningSection}
                    project={props.project}
                    projectLabel={projectLabel}
                    projectPath={projectLabel ? getSessionProjectDirectory(s) : undefined}
                    machineLabel={machineLabel}
                    branchLabel={gitBranch}
                    activityTimeBasis={activityTimeBasis}
                />
            </button>
        )}
    </SessionListItemActions>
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
    machineListState?: MachineListState
    onRetryMachines?: () => Promise<unknown>
    searchRequest?: number
    machinesById?: Record<string, Machine>
    machineOrder?: readonly string[]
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
    const { showActiveSessionsOnly } = useShowActiveSessionsOnly()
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
    // Blocked lens + travel state (#1717). Transient for the same reason.
    const [showBlockedOnly, setShowBlockedOnly] = useState(false)
    const [blockedSectionCollapsed, setBlockedSectionCollapsed] = useState(false)
    const [pendingBlockedScrollId, setPendingBlockedScrollId] = useState<string | null>(null)
    /** One row exempted from the saved status / machine / date filters so the
     *  jump can reach it without rewriting the operator's preferences. */
    const [revealBlockedSessionId, setRevealBlockedSessionId] = useState<string | null>(null)
    /** Set while a row's dismissal dialog is open, so the exemption above is
     *  not withdrawn mid-entry and take the dialog and its draft with it. */
    const [blockedDialogSessionId, setBlockedDialogSessionId] = useState<string | null>(null)
    // The dismissal dialog's target lives here, not on the row: a reply from
    // another client can move the row to a different section mid-typing, and
    // React would unmount the row — and the half-written reason with it.
    const [unblockTarget, setUnblockTarget] = useState<UnblockDialogTarget | null>(null)
    const requestUnblockDialog = useCallback((target: UnblockDialogTarget) => {
        setUnblockTarget(target)
        setBlockedDialogSessionId(target.sessionId)
    }, [])
    // Compared by identity so a LATE success from a dialog the operator has
    // already dismissed cannot close the one they opened next (#1717). The
    // first request's handler still holds this callback after its host
    // unmounted, and without the token it cleared the new target and
    // discarded a second half-written reason.
    const unblockTargetRef = useRef<UnblockDialogTarget | null>(null)
    unblockTargetRef.current = unblockTarget
    const closeUnblockDialog = useCallback((token?: UnblockDialogTarget) => {
        if (token !== undefined && unblockTargetRef.current !== token) return
        setUnblockTarget(null)
        setBlockedDialogSessionId(null)
    }, [])

    const [flashBlockedSessionId, setFlashBlockedSessionId] = useState<string | null>(null)
    // Non-null for the window between the flash ending and focus actually
    // leaving the revealed row (#1717 cold-review round 27) — driven by its
    // OWN effect below, independent of `flashBlockedSessionId`'s lifecycle,
    // so tearing down THAT effect (triggered by the very transition that
    // starts this hold) does not also tear down the listener that is
    // supposed to outlive it.
    const [focusHoldSessionId, setFocusHoldSessionId] = useState<string | null>(null)
    // Read synchronously by the effect that releases the exemption on OTHER
    // triggers (dialog close, etc.) — state alone cannot do this because
    // `setFocusHoldSessionId` and `setFlashBlockedSessionId` land on the
    // SAME render, and that effect must see the hold already in place.
    const focusHeldAfterFlashRef = useRef(false)
    const [blockedOffscreen, setBlockedOffscreen] = useState<{ above: number; below: number }>(
        { above: 0, below: 0 }
    )
    const blockedJumpCursorRef = useRef(0)
    // Targets already visited in the current jump cycle (#1717 cold-review
    // round 21): a one-way arrow otherwise re-picks the same off-screen row
    // forever, so a blocker hidden behind a filter — never in `above`/`below`
    // — is never reached.
    const blockedJumpVisitedRef = useRef<Set<string>>(new Set())
    // Whether the jump currently in flight was activated by keyboard
    // (#1717 cold-review round 26) — read once the target row mounts, so
    // the scroll effect below knows whether to also move focus there. A
    // mouse click already leaves focus exactly where the operator put it
    // (the pill); only a keyboard activation needs the destination row to
    // become the new focus, or Tab continues from the pill through
    // intervening toolbar and list controls instead of landing on the
    // blocker just jumped to.
    const blockedJumpViaKeyboardRef = useRef(false)
    useEffect(() => {
        if (blockedDialogSessionId !== null) return
        if (revealBlockedSessionId === null) return
        if (pendingBlockedScrollId !== null) return
        if (flashBlockedSessionId !== null) return
        // A keyboard-focused control can still be inside the row the flash
        // just stopped highlighting (#1717 cold-review round 27) — the
        // focus-hold effect below owns releasing the exemption once focus
        // actually leaves it; releasing here too would unmount the row
        // regardless of where focus still is.
        if (focusHeldAfterFlashRef.current) return
        setRevealBlockedSessionId(null)
    }, [blockedDialogSessionId, revealBlockedSessionId, flashBlockedSessionId, pendingBlockedScrollId])
    const { blockedAlertMode } = useBlockedAlertMode()
    const [searchExpanded, setSearchExpanded] = useState(false)
    useEffect(() => {
        if (props.searchRequest) setSearchExpanded(true)
    }, [props.searchRequest])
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
    const actionsObserverRef = useRef<ResizeObserver | null>(null)
    const [headerRowWidth, setHeaderRowWidth] = useState(0)
    const [toolbarSlotWidths, setToolbarSlotWidths] = useState<Record<string, number>>({})
    const [toolbarChrome, setToolbarChrome] = useState({ morePx: TOOLBAR_MORE_PX, gapPx: TOOLBAR_GAP_PX })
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
    const needsHistory = !recentSectionCollapsed || isFiltering || showProjectGroups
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
        point: { x: number; y: number }
    ) => {
        setProjectMenu({
            key: group.key,
            machineId: group.machineId,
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

    const { onlineMachinesOnly } = useOnlineMachinesOnly()
    const matchesOnlineFilter = useCallback((session: SessionSummary) => {
        const id = session.metadata?.machineId
        return !onlineMachinesOnly || Boolean(id && props.machinesById?.[id]?.active)
    }, [onlineMachinesOnly, props.machinesById])
    const sidebarSessions = useMemo(
        () => prepareSidebarSessions(props.sessions.filter(matchesOnlineFilter), selectedSessionId),
        [props.sessions, selectedSessionId, matchesOnlineFilter]
    )
    const projectPreferences = useProjectPreferences(api)
    const { projectFor, aliasFor } = projectPreferences
    const sessionProject = (session: SessionSummary) => projectFor(session.metadata?.machineId, getSessionProjectDirectory(session))
    const projectDisplayNames = useMemo(() => {
        const projectsByKey = new Map<string, ProjectGroupTitleInput>()
        for (const session of sidebarSessions) {
            const key = getSessionProjectKey(session)
            projectsByKey.set(key, {
                key,
                machineId: session.metadata?.machineId ?? null,
                directory: getSessionProjectDirectory(session),
            })
        }

        const names = disambiguateProjectGroupTitles([...projectsByKey.values()])
        for (const { key, machineId, directory } of projectsByKey.values()) {
            names.set(key, projectName({ path: directory, alias: aliasFor(machineId, directory) }, names.get(key)))
        }
        return names
    }, [sidebarSessions, aliasFor])
    const getProjectDisplayName = (session: SessionSummary): string =>
        projectDisplayNames.get(getSessionProjectKey(session)) ?? basename(getSessionProjectDirectory(session))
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

    const blockers = useMemo(() => {
        const now = Date.now()
        return sortSessionsByNewestUserActivity([...prepareSidebarSessions(props.sessions, selectedSessionId), ...(props.groupedSessions ?? [])]
            .filter(session => sidebarBlocker(session, now)))
    }, [props.sessions, selectedSessionId, props.groupedSessions])
    const blockedIds = useMemo(() => new Set(blockers.map(session => session.id)), [blockers])
    const alertIds = useMemo(() => [...blockedIds], [blockedIds])
    const blockedAlerting = useBlockedArrivalAlert(alertIds, blockedAlertMode, !props.isLoading && readableSessions.length > 0)
    const contextFilteredSessions = useMemo(() => sidebarSessions.filter(session =>
        !blockedIds.has(session.id) || session.globalPinned
    ), [sidebarSessions, blockedIds])

    const allSessions = useMemo(
        () => showActiveSessionsOnly
            ? filterActiveSessionsOnly(contextFilteredSessions, selectedSessionId)
            : contextFilteredSessions,
        [contextFilteredSessions, selectedSessionId, showActiveSessionsOnly]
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
    const messageSearch = useMessageSearch(api, excluding ? '' : normalizedQuery)
    const messageSearchState = useMemo(() => {
        const { response } = messageSearch
        if (!onlineMachinesOnly || !response) return messageSearch
        const ids = new Set(readableSessions.filter(matchesOnlineFilter).map(session => session.id))
        const sessions = response.sessions.filter(hit => ids.has(hit.sessionId))
        const hits = response.hits.filter(hit => ids.has(hit.sessionId))
        return { ...messageSearch, response: { ...response, sessions, hits, total: sessions.reduce((sum, s) => sum + s.count, 0) } }
    }, [messageSearch, onlineMachinesOnly, matchesOnlineFilter, readableSessions])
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
            ? contextFilteredSessions
            : contextFilteredSessions.filter(session => sessionMatchesTimeRange(session, timeRange)),
        [contextFilteredSessions, timeRange?.start, timeRange?.end] // eslint-disable-line react-hooks/exhaustive-deps
    )
    const searchScoreIndex = useMemo(
        () => hasTextQuery && !excluding
            ? buildSessionSearchScoreIndex(projectTimeScopedSessions, normalizedQuery, resolveMachineLabel, aliasFor)
            : null,
        [hasTextQuery, excluding, projectTimeScopedSessions, normalizedQuery, machineLabelsById, aliasFor] // eslint-disable-line react-hooks/exhaustive-deps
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
                        resolveMachineLabel(session.metadata?.machineId ?? null), aliasFor
                    ) !== excluding
                ))
            if (hasTextQuery && searchScoreIndex) {
                return sortSessionsBySearchRelevance(matched, searchScoreIndex)
            }
            return matched
        },
        [allSessions, excluding, hasTextQuery, isFiltering, normalizedQuery, searchScoreIndex, timeScopedSessions, machineLabelsById, aliasFor] // eslint-disable-line react-hooks/exhaustive-deps
    )
    const allGroups = useMemo(
        () => showProjectGroups ? groupSessionsByDirectory(contextFilteredSessions, projectDisplayNames) : [],
        [showProjectGroups, projectDisplayNames, contextFilteredSessions]
    )
    const presentedChatGroups = useMemo(() => {
        const byId = new Map((props.groupedSessions ?? []).filter(matchesOnlineFilter).map(session => [session.id, session]))
        return (props.sessionGroups ?? []).map(group => ({
            group,
            state: presentSessionGroup(group, byId, getSessionLastSeenAt, getSessionManualUnreadAt),
        })).filter(({ state }) => !onlineMachinesOnly || state.chats.length > 0)
            .sort((a, b) => b.state.activityAt - a.state.activityAt)
    }, [props.sessionGroups, props.groupedSessions, lastSeenVersion, onlineMachinesOnly, matchesOnlineFilter])
    const machineFilters = useMemo(() => {
        const sessions = [...sidebarSessions, ...presentedChatGroups.flatMap(({ state }) => state.chats)]
        return sortMachinesByOrder(groupByMachine(sessions, resolveMachineLabel), props.machineOrder ?? [], machine => machine.id)
    }, [sidebarSessions, presentedChatGroups, props.machineOrder, machineLabelsById]) // eslint-disable-line react-hooks/exhaustive-deps
    const showMachineFilterBar = machineFilters.length >= 2
    // A persisted filter whose machine no longer has sessions falls back to
    // "All"; with at most one machine the bar is hidden and never filters.
    const activeMachineFilter = showMachineFilterBar && machineFilter !== null
        && machineFilters.some(mg => mg.id === machineFilter)
        ? machineFilter
        : null
    const showSessionMachineLabels = activeMachineFilter === null
        && machineFilters.filter(machine => machine.machineId !== null).length > 1
    const getSessionMachineLabel = (session: SessionSummary): string | undefined => {
        const machineId = session.metadata?.machineId
        return showSessionMachineLabels && machineId ? resolveMachineLabel(machineId) : undefined
    }
    const matchesMachineFilter = useCallback((session: SessionSummary) => (
        activeMachineFilter === null || (session.metadata?.machineId ?? UNKNOWN_MACHINE_ID) === activeMachineFilter
    ), [activeMachineFilter])
    const machineFilteredSessions = useMemo(
        () => activeMachineFilter === null ? visibleSessions : visibleSessions.filter(matchesMachineFilter),
        [visibleSessions, activeMachineFilter, matchesMachineFilter]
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
                    session, normalizedQuery, resolveMachineLabel(session.metadata?.machineId ?? null), aliasFor
                ))
            : contextFilteredSessions
        return activeMachineFilter === null
            ? searched
            : searched.filter((session) => (
                (session.metadata?.machineId ?? UNKNOWN_MACHINE_ID) === activeMachineFilter
            ))
    }, [
        activeMachineFilter,
        contextFilteredSessions,
        excluding,
        hasTextQuery,
        isFiltering,
        machineLabelsById,
        normalizedQuery,
        aliasFor,
        projectTimeScopedSessions,
        searchScoreIndex,
        timeRange?.end,
        timeRange?.start,
    ]) // eslint-disable-line react-hooks/exhaustive-deps
    const blockedSessions = blockers
    const blockedCount = blockedSessions.length
    const blockedSectionSessions = useMemo(() => blockedSessions.filter(session => {
        if (session.id === revealBlockedSessionId) return true
        if (!matchesOnlineFilter(session) || !matchesMachineFilter(session)) return false
        if (session.globalPinned && !isFiltering && !showBlockedOnly) return false
        if (timeRange && !sessionMatchesTimeRange(session, timeRange)) return false
        return !hasTextQuery || sessionMatchesQuery(session, normalizedQuery, resolveMachineLabel(session.metadata?.machineId ?? null), aliasFor) !== excluding
    }), [blockedSessions, matchesOnlineFilter, matchesMachineFilter, revealBlockedSessionId, showBlockedOnly, isFiltering, timeRange, hasTextQuery, normalizedQuery, excluding, machineLabelsById, aliasFor])
    const pinnedBlockedIds = useMemo(() => blockedSessions.filter(session => session.globalPinned).map(session => session.id), [blockedSessions])
    const globalPinnedSessions = useMemo(() => {
        const pinned = sortSessionsByUserActivity(
            machineFilteredSessions.filter((session) => session.globalPinned && !isParkedSession(session) && !(isFiltering && blockedIds.has(session.id)))
        )
        return hasTextQuery && searchScoreIndex
            ? sortSessionsBySearchRelevancePreservingForkOrder(pinned, searchScoreIndex)
            : pinned
    }, [hasTextQuery, machineFilteredSessions, searchScoreIndex, blockedIds, isFiltering])
    const sessionActivitySections = useMemo(() => {
        const working: SessionSummary[] = []
        const active: SessionSummary[] = []
        if (useActivitySections) {
            for (const session of visibleSessions) {
                if (!session.active || session.globalPinned || isParkedSession(session)) continue
                const section = isWorkingSession(session) ? working : active
                section.push(session)
            }
        }
        return { working, active }
    }, [useActivitySections, visibleSessions])
    const workingSessions = useMemo(() => {
        const working = sortSessionsByNewestUserActivity(
            sessionActivitySections.working.filter(matchesMachineFilter)
        )
        return hasTextQuery && searchScoreIndex
            ? sortSessionsBySearchRelevancePreservingForkOrder(working, searchScoreIndex)
            : working
    }, [hasTextQuery, matchesMachineFilter, sessionActivitySections, searchScoreIndex])
    const activeSessions = useMemo(() => {
        const active = sortActiveSessions(sessionActivitySections.active.filter(matchesMachineFilter))
        return hasTextQuery && searchScoreIndex
            ? sortSessionsBySearchRelevancePreservingForkOrder(active, searchScoreIndex)
            : active
    }, [hasTextQuery, matchesMachineFilter, sessionActivitySections, searchScoreIndex])
    // Keep new empty sessions on top, then interleave fresh chats by recency;
    // null keeps the section on its pure-session rendering path.
    const activeRows = useMemo(
        () => freshChats.length > 0 ? mergeSidebarChatRows(activeSessions, freshChats) : null,
        [activeSessions, freshChats]
    )
    const idleSessions = useMemo(() => {
        const candidates = isFiltering && !showProjectGroups ? projectHeaderSessions : machineFilteredSessions
        const idle = sortSessionsByNewestAgentActivity(candidates.filter(isParkedSession))
        return hasTextQuery && searchScoreIndex
            ? sortSessionsBySearchRelevancePreservingForkOrder(idle, searchScoreIndex)
            : idle
    }, [hasTextQuery, machineFilteredSessions, projectHeaderSessions, isFiltering, showProjectGroups, searchScoreIndex])
    const recentSessions = useMemo(() => {
        const candidates = projectHeaderSessions.filter((session) => (
            !session.active
            && !session.globalPinned
            && !isParkedSession(session)
        ))
        if ((isFiltering && hasTextQuery && !showProjectGroups) || (recentSectionCollapsed && !isFiltering)) return candidates
        return sortSessionsByNewestAgentActivity(candidates)
    }, [projectHeaderSessions, isFiltering, hasTextQuery, showProjectGroups, recentSectionCollapsed])
    const allDirectoryGroups = useMemo(
        () => showProjectGroups ? groupSessionsByDirectory(
            projectHeaderSessions.filter((session) => !session.globalPinned),
            projectDisplayNames
        ) : [],
        [showProjectGroups, projectDisplayNames, projectHeaderSessions]
    )
    const groups = useMemo(() => {
        const grouped = allDirectoryGroups.flatMap((group) => {
            const sessions = group.sessions.filter(session => !isParkedSession(session) && (!useActivitySections || !session.active))
            return sessions.length > 0 ? [{ ...group, sessions }] : []
        })
        return hasTextQuery && searchScoreIndex
            ? rankSessionGroupsBySearchRelevancePreservingForkOrder(grouped, searchScoreIndex)
            : grouped
    }, [allDirectoryGroups, hasTextQuery, useActivitySections, searchScoreIndex])
    const matchedChatGroups = useMemo(() => presentedChatGroups.filter(({ group, state }) => {
        const matches = group.name.toLocaleLowerCase().includes(normalizedQuery)
            || group.closedChats?.some(chat => chat.title.toLocaleLowerCase().includes(normalizedQuery))
            || state.chats.some(session => sessionMatchesQuery(session, normalizedQuery, resolveMachineLabel(session.metadata?.machineId ?? null)))
        if (normalizedQuery && matches === excluding) return false
        return !timeRange || state.chats.some(session => sessionMatchesTimeRange(session, timeRange))
    }), [presentedChatGroups, excluding, normalizedQuery, timeRange?.start, timeRange?.end, machineLabelsById])
    const chatGroupSections = useMemo(() => {
        const sections: Record<GroupSection | 'pinned', ChatGroup[]> = { pinned: [], active: [], working: [], idle: [], recent: [] }
        for (const { group, state } of matchedChatGroups) {
            if (activeMachineFilter !== null && !state.chats.some(matchesMachineFilter)) continue
            sections[group.pinned ? 'pinned' : state.section].push(group)
        }
        return sections
    }, [matchedChatGroups, activeMachineFilter, matchesMachineFilter])
    const showActivityChatGroups = useActivitySections && !isFiltering
    const machineFilterItems = useMemo(() => {
        const activityCounts = new Map<string, number>()
        const increment = (id: string) => activityCounts.set(id, (activityCounts.get(id) ?? 0) + 1)
        for (const session of [...sessionActivitySections.working, ...sessionActivitySections.active]) {
            increment(session.metadata?.machineId ?? UNKNOWN_MACHINE_ID)
        }
        if (showActivityChatGroups) {
            for (const { group, state } of matchedChatGroups) {
                if (group.pinned || (state.section !== 'working' && state.section !== 'active')) continue
                // A group occupies one row in the section of each machine it matches.
                const machineIds = new Set(state.chats.map(session => session.metadata?.machineId ?? UNKNOWN_MACHINE_ID))
                for (const id of machineIds) increment(id)
            }
        }
        return machineFilters.map(({ id, machineId, label }) => {
            const machine = machineId ? machinesById[machineId] : undefined
            return {
                id,
                label,
                activityCount: activityCounts.get(id) ?? 0,
                healthPresentation: presentMachineHealth(machine?.health, getMachinePlatform(machine))
            }
        })
    }, [machineFilters, machinesById, matchedChatGroups, sessionActivitySections, showActivityChatGroups])
    const matchingChatGroupCount = Object.values(chatGroupSections).reduce((count, groups) => count + groups.length, 0)
    const chatsHaveNoMatches = normalizedQuery.length >= 2 && searchScoreIndex?.matchedIds.size === 0 && matchingChatGroupCount === 0
    const searchResultTabOrder: ('chats' | 'messages')[] = chatsHaveNoMatches
        ? ['messages', 'chats']
        : ['chats', 'messages']
    const searchResultTab = excluding ? 'chats' : searchResultSelection ?? (chatsHaveNoMatches ? 'messages' : 'chats')
    const showSessionSections = !showBlockedOnly && (!hasTextQuery || searchResultTab === 'chats')
    const renderChatGroups = (chatGroups: ChatGroup[]) => <SessionGroupRows key={chatGroups[0]?.id} groups={chatGroups} sessions={props.groupedSessions ?? []}
        projectForSession={sessionProject} selectedGroupId={props.selectedGroupId} search="" onOpen={group => props.onSelectGroup?.(group)}
        api={props.api} onNew={props.onNewGroupChat} onHidden={props.onGroupHidden}
        onActionError={(group, message) => setGroupActionError(`${group.name}\n${message}`)} />

    const [collapseOverrides, setCollapseOverrides] = useState<Map<string, boolean>>(
        () => new Map()
    )
    const [filterCollapseOverrides, setFilterCollapseOverrides] = useState<Map<string, boolean>>(() => new Map())
    const [pinnedSectionCollapsed, setPinnedSectionCollapsed] = useState(false)
    // Search and machine filters may reveal both individual chats and pinned
    // groups. Remember a manual fold separately from the unfiltered list.
    const pinnedFiltering = isFiltering || activeMachineFilter !== null
    const [foldedPinnedIds, setFoldedPinnedIds] = useState<ReadonlySet<string> | null>(null)
    const pinnedSectionOpen = pinnedFiltering ? foldedPinnedIds === null : !pinnedSectionCollapsed
    const togglePinnedSection = () => {
        if (pinnedFiltering) {
            setFoldedPinnedIds(ids => ids ? null : new Set([
                ...globalPinnedSessions.map(session => session.id),
                ...chatGroupSections.pinned.map(group => 'group:' + group.id)
            ]))
        } else {
            setPinnedSectionCollapsed(value => !value)
        }
    }
    useEffect(() => {
        setFoldedPinnedIds(null)
    }, [pinnedFiltering, activeMachineFilter, showActiveSessionsOnly, timeRange?.start, timeRange?.end])
    const resetPinnedForSearch = useEffectEvent(() => {
        if (!foldedPinnedIds) return
        // Clearing the text under another filter can leave exactly the same pins.
        if (normalizedQuery || globalPinnedSessions.some(session => !foldedPinnedIds.has(session.id))
            || chatGroupSections.pinned.some(group => !foldedPinnedIds.has('group:' + group.id))) {
            setFoldedPinnedIds(null)
        }
    })
    useEffect(() => { resetPinnedForSearch() }, [normalizedQuery, excluding])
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
            next.set(group.key, getExpandedSessionPreviewLimit(
                group.sessions, getVisibleGroupSessions(group), currentLimit, sessionPreviewLimit
            ))
            return next
        })
    }

    const showFewerSessions = (group: SessionGroup) => {
        setSessionVisibleCounts(prev => {
            const next = new Map(prev)
            const previous = getCollapsedSessionPreviewLimit(
                group.sessions, getVisibleSessionPreview(group.sessions, { selectedSessionId, limit: 0 }),
                prev.get(group.key) ?? sessionPreviewLimit, sessionPreviewLimit
            )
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

    const projectTitle = (target: Pick<ProjectMenuState, 'key' | 'machineId' | 'directory'> | null) => {
        if (!target) return ''
        const label = projectDisplayNames.get(target.key) ?? basename(target.directory)
        return showMachineFilterBar && activeMachineFilter === null
            ? `${label} · ${resolveMachineLabel(target.machineId)}`
            : label
    }
    const menuProject = projectMenu?.machineId && projectMenu.directory !== 'Other' && api
        && !projectPreferences.loading && !projectPreferences.error
        ? projectFor(projectMenu.machineId, projectMenu.directory)
            ?? defaultProjectPreference(projectMenu.machineId, projectMenu.directory)
        : null

    const archivingIds = usePendingSessionArchives()
    const parkingIds = usePendingSessionParks()
    const renderSessionRow = (s: SessionSummary, key?: string, timeBasis: SessionActivityTimeBasis = 'agent') => (
        <SessionItem
            isArchiving={archivingIds.has(s.id)}
            isParking={parkingIds.has(s.id)}
            key={key ?? s.id}
            session={s}
            onSelect={props.onSelect}
            showPath={false}
            api={api}
            titleSuggestionAvailable={titleSuggestionAvailable}
            selected={s.id === selectedSessionId}
            showDetailedStatus={showDetailedStatus}
            inRunningSection
            project={sessionProject(s)}
            projectLabel={getProjectDisplayName(s)}
            machineLabel={getSessionMachineLabel(s)}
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
        const byId = new Map((props.groupedSessions ?? []).filter(matchesOnlineFilter).map(session => [session.id, session]))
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
        const currentLimit = Math.min(getGroupVisibleCount(group), group.sessions.length)
        const previousLimit = getCollapsedSessionPreviewLimit(group.sessions,
            getVisibleSessionPreview(group.sessions, { selectedSessionId, limit: 0 }), currentLimit, sessionPreviewLimit)
        const previousGroupSessions = getVisibleSessionPreview(group.sessions, {
            selectedSessionId,
            limit: previousLimit
        })
        const collapseCount = visibleGroupSessions.length - previousGroupSessions.length
        const canShowFewerSessions = previousLimit < currentLimit && collapseCount > 0
        const expandCount = Math.min(sessionPreviewLimit, hiddenSessionCount)
        const canStartInGroupDirectory = group.directory !== 'Other'
        const groupTitle = projectTitle(group)
        return (
            <div key={group.key} data-session-scroll-anchor>
                <div
                    className="group/project sticky top-0 z-10 flex items-center gap-2 bg-[var(--app-bg)] py-1.5 pl-2 pr-2 text-left rounded-lg transition-colors hover:bg-[var(--app-secondary-bg)] cursor-pointer min-w-0 w-full select-none"
                    onClick={() => toggleGroup(group.key, isCollapsed)}
                    onContextMenu={(event) => {
                        event.preventDefault()
                        openProjectMenu(group, {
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
                                    isArchiving={archivingIds.has(s.id)}
                                    isParking={parkingIds.has(s.id)}
                                    project={sessionProject(s)}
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
        setToolbarChrome((previous) => (
            previous.morePx === morePx && previous.gapPx === gapPx
                ? previous
                : { morePx, gapPx }
        ))
        // Search may use a 9rem chip. Reserve padding, gap and More so the
        // chip cannot eat the trailing controls (#2040).
        const row = headerRowRef.current
        const rowBox = row && row.clientWidth > 0 ? row.clientWidth : toolbarRowBoxPx
        const rowStyle = row ? getComputedStyle(row) : null
        const rowPad = rowStyle
            ? (Number.parseFloat(rowStyle.paddingLeft) || 0) + (Number.parseFloat(rowStyle.paddingRight) || 0)
            : 0
        const trailing = gapPx + morePx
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

    // Visual-only tick on the session-list scroll rail showing where the open
    // session sits in the whole list. `pointer-events: none` so it never
    // intercepts a click or drag meant for the native scrollbar beneath it —
    // deliberately non-interactive, with no hover explanation, after an
    // explanatory hover target kept surfacing new edge cases (scrollbar
    // click-through, overlay scrollbars, font-scale sizing, wheel-scroll
    // propagation) disproportionate to its value; the mark's position and
    // the existing row highlight carry the feature on their own. Hidden when
    // the row is filtered out or collapsed away so it never points somewhere
    // wrong.
    const [openSessionTickRatio, setOpenSessionTickRatio] = useState<number | null>(null)
    useEffect(() => {
        const container = scrollContainerRef.current
        if (!container || (!selectedSessionId && !props.selectedGroupId)) {
            setOpenSessionTickRatio(null)
            return
        }

        let frame = 0
        let throttle: ReturnType<typeof setTimeout> | undefined
        let measuredAt = 0

        const measureTick = () => {
            cancelAnimationFrame(frame)
            frame = requestAnimationFrame(() => {
                measuredAt = Date.now()
                // `aria-current="page"` marks the open row; measure the whole
                // list item it belongs to, not just whichever node carries it.
                const marked = container.querySelector<HTMLElement>('[aria-current="page"]')
                const row = marked?.closest<HTMLElement>('.session-list-item') ?? marked
                const insideCollapsedPanel = row ? isSessionRowInsideCollapsedPanel(row) : false
                const rowFullyVisible = row
                    ? (() => {
                        const containerRect = container.getBoundingClientRect()
                        // `.sticky` only matches the pinned project-group headers in
                        // this container (see computeEffectiveViewportTop).
                        const stickyHeaderRects = Array.from(
                            container.querySelectorAll<HTMLElement>('.sticky')
                        ).map((el) => el.getBoundingClientRect())
                        const effectiveTop = computeEffectiveViewportTop(containerRect.top, stickyHeaderRects)
                        // The row element includes its own padding; a clipped
                        // pixel of padding at the viewport edge is invisible
                        // to the user but would still fail a whole-row check.
                        // The title is what the user actually reads, so that's
                        // what decides readability — the row's own bounds are
                        // still used below for the rail position.
                        const title = row.querySelector<HTMLElement>('[data-testid="session-row-title"]') ?? row
                        return isSessionRowFullyVisible(
                            { top: effectiveTop, bottom: containerRect.bottom },
                            title.getBoundingClientRect()
                        )
                    })()
                    : false
                const tickRatio = row && !insideCollapsedPanel
                    ? computeOpenSessionTickRatio({
                        scrollHeight: container.scrollHeight,
                        clientHeight: container.clientHeight,
                        ...measureOpenSessionTickContentOffset(container, row),
                    })
                    : null
                const visible = shouldShowOpenSessionTick({
                    selectedSessionId: selectedSessionId ?? props.selectedGroupId,
                    rowFound: Boolean(row),
                    insideCollapsedPanel,
                    rowFullyVisible,
                    tickRatio,
                })
                setOpenSessionTickRatio(visible ? tickRatio : null)
            })
        }

        // Sidebar churn is chatty — rows reorder as sessions update, badges and
        // spinners mount — and each measurement reads layout. The mark only has
        // to look right, not be frame-exact, so coalesce bursts to ~10/s. The
        // first measurement and the transition handler still run promptly.
        const updateTick = () => {
            if (throttle !== undefined) return
            throttle = setTimeout(() => {
                throttle = undefined
                measureTick()
            }, Math.max(0, TICK_RECOMPUTE_THROTTLE_MS - (Date.now() - measuredAt)))
        }

        measureTick()

        // Sections animate `grid-template-rows` for 250ms (see `.collapsible-panel`),
        // so the scroll container's own box never changes while a group above the
        // open row collapses — only the scrolled content grows or shrinks. Observe
        // the content element as well, and recompute once the transition lands, so
        // the tick settles on the final layout instead of an intermediate frame.
        // Observing the container also covers viewport resizes: the sidebar is
        // flex-sized, so a window resize changes its box (or rewraps the content).
        const content = container.firstElementChild
        const resizeObserver = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(updateTick)
            : null
        resizeObserver?.observe(container)
        if (content instanceof HTMLElement) {
            resizeObserver?.observe(content)
        }
        const mutationObserver = typeof MutationObserver !== 'undefined'
            ? new MutationObserver(updateTick)
            : null
        mutationObserver?.observe(container, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['data-open', 'aria-current'],
        })
        const handleTransitionEnd = (event: TransitionEvent) => {
            if (event.propertyName === 'grid-template-rows') measureTick()
        }
        container.addEventListener('transitionend', handleTransitionEnd)
        // Content-relative position doesn't change on scroll, but visibility
        // does — scrolling the open row into or out of view must re-run the
        // fully-visible check even when nothing else about the layout moved.
        container.addEventListener('scroll', updateTick, { passive: true })
        return () => {
            cancelAnimationFrame(frame)
            clearTimeout(throttle)
            resizeObserver?.disconnect()
            mutationObserver?.disconnect()
            container.removeEventListener('transitionend', handleTransitionEnd)
            container.removeEventListener('scroll', updateTick)
        }
    }, [selectedSessionId, props.selectedGroupId])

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

    const jumpToNextBlocked = (viaKeyboard: boolean) => {
        if (blockedSessions.length === 0) return
        blockedJumpViaKeyboardRef.current = viaKeyboard
        const renderedIds = new Set(machineFilteredSessions.map((session) => session.id))
        // Pick the target BEFORE deciding to clear anything. Testing "is any
        // blocker hidden" threw away the operator's saved status/unread
        // preferences even when the row we are about to travel to is already
        // on screen — a filter they set is not ours to discard speculatively.
        const cursor = blockedJumpCursorRef.current % blockedSessions.length
        blockedJumpCursorRef.current = cursor + 1
        const blockedIds = blockedSessions.map((session) => session.id)
        const blockedIdSet = new Set(blockedIds)
        const visited = blockedJumpVisitedRef.current
        // Drop visited ids that stopped being blocked, so a cleared blocker
        // does not permanently shrink the pool later jumps can still reach.
        for (const id of visited) {
            if (!blockedIdSet.has(id)) visited.delete(id)
        }
        // A full lap: every counted blocker has already been visited this
        // cycle. Start a fresh one instead of starving the directional and
        // fallback picks of anything unvisited to choose.
        if (visited.size >= blockedIds.length) {
            visited.clear()
        }
        // The same snapshot the arrow is drawn from, so the click cannot
        // disagree with it — including blockers whose section has collapsed
        // and whose rows have left the DOM entirely.
        const { above, below } = measureOffscreenBlockers()
        // Cursor order, rotated to start where the last fallback left off, so
        // a direction-exhausted or filter-hidden blocker is still reached by
        // repeated clicks rather than being skipped forever.
        const fallbackOrder = [...blockedIds.slice(cursor), ...blockedIds.slice(0, cursor)]
        const targetId = chooseBlockedJumpTarget({
            direction: blockedDirection,
            above,
            below,
            visited,
            fallbackOrder
        })
        const target = blockedSessions.find((session) => session.id === targetId)
            ?? blockedSessions[cursor]!
        visited.add(target.id)
        if (!renderedIds.has(target.id) && !blockedSectionSessions.some(session => session.id === target.id)) {
            // Reveal the target through transient state only. Writing
            // `listView` / `machineFilter` persists to local storage, so a
            // navigation action silently destroyed preferences the operator
            // had set — the pill's job is to take them to the row, not to
            // reset their list. Only the ephemeral lenses and the live search
            // box are dropped, and `revealBlockedSessionId` exempts this one
            // row from the rest.
            setSearchQuery('')
            setCustomStart('')
            setCustomEnd('')
            setRevealBlockedSessionId(target.id)
        }
        setBlockedSectionCollapsed(false)
        // Search results and explicitly revealed blockers live in Blocked.
        if (!showBlockedOnly && target.globalPinned && !isFiltering && renderedIds.has(target.id)) {
            if (pinnedFiltering) setFoldedPinnedIds(null)
            else setPinnedSectionCollapsed(false)
        }
        setPendingBlockedScrollId(target.id)
    }

    useEffect(() => {
        if (!pendingBlockedScrollId) return
        const container = scrollContainerRef.current
        const row = container?.querySelector<HTMLElement>(
            `[data-session-id="${CSS.escape(pendingBlockedScrollId)}"]`
        )
        if (!row) {
            // Usually "not mounted yet": clearing a filter or expanding the
            // section re-renders and this effect runs again with the row in
            // place. If the session stopped being blocked meanwhile, drop the
            // request so it cannot wedge later jumps.
            if (!blockedSessions.some((session) => session.id === pendingBlockedScrollId)) {
                setPendingBlockedScrollId(null)
            }
            return
        }
        row.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
        if (blockedJumpViaKeyboardRef.current) {
            row.focus({ preventScroll: true })
            blockedJumpViaKeyboardRef.current = false
        }
        setFlashBlockedSessionId(pendingBlockedScrollId)
        setPendingBlockedScrollId(null)
        // The exemption is NOT dropped here. Releasing it the moment the
        // smooth scroll starts unmounts the row mid-travel, so the operator
        // arrives at nothing. It is released when the flash ends, which is
        // long enough to see and act on the row.
    }, [pendingBlockedScrollId, blockedSessions, blockedSectionSessions, blockedSectionCollapsed, machineFilteredSessions])

    useEffect(() => {
        if (!flashBlockedSessionId) return
        const timer = setTimeout(() => {
            // Releasing the exemption while a keyboard-focused control is
            // still inside the revealed row unmounts it out from under the
            // operator's next keystroke (#1717 cold-review round 27) — hand
            // off to the dedicated focus-hold effect below instead of
            // releasing directly. That effect runs on its OWN dependency
            // (`focusHoldSessionId`), not on `flashBlockedSessionId` — doing
            // the handoff here, in THIS effect, and tearing the listener
            // down again the moment `flashBlockedSessionId` clears (which
            // this very callback is about to do) would undo the handoff on
            // the same render it happened.
            // Not `row?.contains(document.activeElement)`: the row's action
            // menu renders as a SIBLING of the row button, not a descendant
            // (it needs `position: fixed` to escape the row's own overflow
            // clipping), so opening it moves focus to an element the row
            // never contained in the first place. Matching on the shared
            // `data-session-id` from the focused element UPWARD catches
            // both the row and its own open menu, whichever one focus is
            // actually in (#1717 cold-review round 36).
            const activeSessionId = document.activeElement instanceof Element
                ? document.activeElement.closest('[data-session-id]')?.getAttribute('data-session-id')
                : null
            if (activeSessionId === flashBlockedSessionId) {
                focusHeldAfterFlashRef.current = true
                setFocusHoldSessionId(flashBlockedSessionId)
                setFlashBlockedSessionId(null)
                return
            }
            setFlashBlockedSessionId(null)
            // Only drop the exemption if no dialog is open against that row.
            // Expiring it underneath an open Mark-unblocked dialog unmounted
            // the row mid-entry and took the dialog with it. The effect above
            // releases it once that dialog closes.
            if (blockedDialogSessionId === null) {
                setRevealBlockedSessionId(null)
            }
        }, 2000)
        return () => clearTimeout(timer)
    }, [flashBlockedSessionId, blockedDialogSessionId])

    useEffect(() => {
        if (!focusHoldSessionId) return
        const container = scrollContainerRef.current
        const row = container?.querySelector<HTMLElement>(
            `[data-session-id="${CSS.escape(focusHoldSessionId)}"]`
        )
        if (!row) {
            focusHeldAfterFlashRef.current = false
            setFocusHoldSessionId(null)
            return
        }
        const release = () => {
            focusHeldAfterFlashRef.current = false
            setFocusHoldSessionId(null)
            if (blockedDialogSessionId === null) {
                setRevealBlockedSessionId(null)
            }
        }
        // Listening on `row` itself would miss every focus change inside
        // the row's own action menu: the menu is a SIBLING of the row
        // button in the DOM, not a descendant, so a `focusout` originating
        // inside it never bubbles through `row` at all — it never reaches
        // a listener attached there, regardless of containment logic
        // (#1717 cold-review round 36). Listening on the scroll container
        // sees every focus change in the list; matching the new target's
        // own `data-session-id` is what scopes the check back down to
        // this one row and its own menu, whichever one focus is moving
        // into or out of.
        const handleFocusOut = (event: FocusEvent) => {
            const nextSessionId = event.relatedTarget instanceof Element
                ? event.relatedTarget.closest('[data-session-id]')?.getAttribute('data-session-id')
                : null
            if (nextSessionId === focusHoldSessionId) return
            release()
        }
        container?.addEventListener('focusout', handleFocusOut)
        return () => container?.removeEventListener('focusout', handleFocusOut)
    }, [focusHoldSessionId, blockedDialogSessionId])

    // Direction hint for the pill: which way the operator would have to scroll
    // to reach blocked rows that are not currently on screen.
    // Built once, from state plus live rects, so the arrow and the jump target
    // can never disagree about which blockers are off-screen (#1717).
    const measureOffscreenBlockers = useCallback(() => {
        const container = scrollContainerRef.current
        if (!container) return { above: [] as string[], below: [] as string[] }
        const bounds = container.getBoundingClientRect()
        const mounted = Array.from(
            container.querySelectorAll<HTMLElement>('[data-session-blocked]')
        ).flatMap((row) => {
            const id = row.getAttribute('data-session-id')
            if (!id) return []
            const rect = row.getBoundingClientRect()
            const panel = row.closest('.collapsible-panel')
            return [{
                id,
                top: rect.top,
                bottom: rect.bottom,
                height: rect.height,
                // A collapse is a transition: during it the rows are still
                // mounted at full size, so a height check would read them as
                // visible. Afterwards they are gone entirely, which is why the
                // section lists below exist.
                collapsed: panel !== null && !panel.hasAttribute('data-open')
            }]
        })
        const headerRect = (testid: string) => container
            .querySelector<HTMLElement>(`[data-testid="${testid}"]`)
            ?.getBoundingClientRect() ?? null
        return collectOffscreenBlockers({
            bounds,
            mounted,
            collapsedSections: [
                {
                    ids: blockedSectionCollapsed
                        ? blockedSectionSessions.map((session) => session.id)
                        : [],
                    headerRect: headerRect('blocked-section')
                },
                {
                    ids: pinnedSectionOpen || !showSessionSections || isFiltering ? [] : pinnedBlockedIds,
                    headerRect: headerRect('pinned-section')
                }
            ]
        })
    }, [blockedSectionCollapsed, blockedSectionSessions, pinnedSectionOpen, pinnedBlockedIds, isFiltering, showSessionSections])
    useEffect(() => {
        const container = scrollContainerRef.current
        if (!container || blockedCount === 0) {
            // Functional + bail-out. A fresh `{above:0,below:0}` here would be a
            // new identity every run, and this effect's deps churn on each
            // render (the `machineLabelsById = {}` prop default cascades
            // through the filter memos) — so an unconditional set becomes an
            // infinite render loop.
            setBlockedOffscreen((previous) => (
                previous.above === 0 && previous.below === 0
                    ? previous
                    : { above: 0, below: 0 }
            ))
            return
        }
        let frame = 0
        const measure = () => {
            frame = 0
            const { above, below } = measureOffscreenBlockers()
            // Bail when nothing moved: this runs every scroll frame, and a
            // fresh object each time would re-render every row in the list.
            setBlockedOffscreen((previous) => (
                previous.above === above.length && previous.below === below.length
                    ? previous
                    : { above: above.length, below: below.length }
            ))
        }
        const schedule = () => {
            if (!frame) frame = requestAnimationFrame(measure)
        }
        schedule()
        container.addEventListener('scroll', schedule, { passive: true })
        window.addEventListener('resize', schedule)
        // Collapsing a section with the viewport stationary fires neither
        // event, and the measurement taken on the click still sees the rows
        // mounted — `CollapsiblePanel` removes them only after its 250ms
        // transition. The arrow could therefore keep pointing at rows that no
        // longer exist until some unrelated update happened to remeasure.
        // Observing the content box catches the transition settling, whatever
        // its duration, and covers Pinned and Blocked alike.
        const observer = typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(schedule)
        if (observer) {
            observer.observe(container)
            for (const child of Array.from(container.children)) observer.observe(child)
        }
        return () => {
            if (frame) cancelAnimationFrame(frame)
            observer?.disconnect()
            container.removeEventListener('scroll', schedule)
            window.removeEventListener('resize', schedule)
        }
    }, [measureOffscreenBlockers, machineFilteredSessions])

    const blockedDirection: BlockedJumpDirection = blockedOffscreen.above > 0 && blockedOffscreen.below > 0
        ? 'both'
        : blockedOffscreen.above > 0
            ? 'up'
            : blockedOffscreen.below > 0
                ? 'down'
                : 'none'

    // The section already shows the count. Keep navigation available when
    // searching or when a blocker is outside the visible part of the list.
    const showBlockedControls = showBlockedOnly || (blockedCount > 0 && (
        searchExpanded || isFiltering || blockedDirection !== 'none' || blockedSectionSessions.length < blockedCount
    ))

    return (
        <div className="flex min-h-0 w-full flex-1 flex-col">
            <div className="session-list-scrollbar-offset mx-auto w-full max-w-content shrink-0">
            {onlineMachinesOnly && (props.machineListState === 'error' || props.machineListState === 'stale') ? (
                <div role="status" className="px-3 py-2 text-sm text-[var(--app-hint)]">
                    {t(props.machineListState === 'error' ? 'sessions.filter.machinesError' : 'sessions.filter.machinesStale')}
                    <button type="button" className="ml-2 text-[var(--app-link)]" onClick={() => void props.onRetryMachines?.()}>
                        {t('button.retry')}
                    </button>
                </div>
            ) : null}
            {showHeaderRow ? (
                // One toolbar row always. Never flex-wrap: wrapping burned a whole
                // line on Quest when the icon slab did not fit beside search
                // (tiann/hapi#2039). Secondary chrome sheds via container query
                // instead of taking a second row.
                <div
                    ref={headerRowRef}
                    data-testid="session-list-header-row"
                    tabIndex={-1}
                    onBlur={event => {
                        const related = event.relatedTarget
                        if (!event.currentTarget.contains(related) && !related?.closest('[data-fue-callout]')) setSearchExpanded(false)
                    }}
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
                    {showBlockedControls ? (
                        <div className="flex shrink-0 items-center" data-search-focus-boundary=""
                            data-testid={searchExpanded ? 'blocked-search-controls' : 'blocked-toolbar-controls'}>
                            {blockedCount > 0 ? <BlockedJumpPill count={blockedCount} direction={blockedDirection}
                                alerting={blockedAlerting} onJump={jumpToNextBlocked} /> : null}
                            <BlockedLensToggle active={showBlockedOnly} count={blockedCount} onToggle={() => setShowBlockedOnly(value => !value)} />
                        </div>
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
                                // Prefer the flex allocation. It tracks the row, not the
                                // icons already on it. If they all fit, More is empty.
                                const allocated = headerActionsRef.current?.clientWidth ?? 0
                                const gutter = allocated > 0
                                    ? allocated
                                    : headerRowWidth > 0
                                        ? headerRowWidth
                                        : 0
                                const budget = gutter > 0
                                    ? gutter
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

            {showMachineFilterBar ? (
                <MachineFilterBar
                    machines={machineFilterItems}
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
            <UnblockDialogRequestContext.Provider value={requestUnblockDialog}>
            <FlashBlockedContext.Provider value={flashBlockedSessionId}>
            <SessionListScrollAnchor sessions={props.sessions} className="mx-auto flex w-full max-w-content flex-col gap-1 pl-1.5 pr-2 pb-2">
                {props.groupsStatus}
                {!showBlockedOnly && (!useActivitySections || isFiltering) ? renderChatGroups([
                    ...chatGroupSections.working,
                    ...chatGroupSections.active,
                    ...(isFiltering ? chatGroupSections.idle : []),
                    ...chatGroupSections.recent,
                ]) : null}
                {props.sessions.length === 0 && !props.isLoading && !props.hasGroupRows && !historyDeferred ? (
                    <SessionsEmptyState
                        onNewSession={props.onNewSession}
                        onBrowse={props.onBrowse}
                    />
                ) : null}

                {!showBlockedOnly && hasTextQuery && !excluding ? (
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
                {showSessionSections && !historyDeferred && props.sessions.length > 0 && (isFiltering || activeMachineFilter !== null) && groups.length === 0 && workingSessions.length === 0 && activeSessions.length === 0 && idleSessions.length === 0 && recentSessions.length === 0 && globalPinnedSessions.length === 0 && blockedSectionSessions.length === 0 ? (
                    <div className="px-4 py-8 text-center text-sm text-[var(--app-hint)]">
                        {t('sessions.search.noResults')}
                    </div>
                ) : null}

                {showSessionSections && (globalPinnedSessions.length > 0 || chatGroupSections.pinned.length > 0) ? (
                    <div key="pinned-section" data-testid="pinned-section">
                        <div
                            className="group/pinned flex min-w-0 w-full select-none cursor-pointer items-center gap-2 rounded-lg py-1.5 pl-2 pr-2 transition-colors hover:bg-[var(--app-secondary-bg)]"
                            role="button"
                            tabIndex={0}
                            aria-expanded={pinnedSectionOpen}
                            onClick={togglePinnedSection}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault()
                                    togglePinnedSection()
                                }
                            }}
                            title={t('sessions.pinnedSection')}
                        >
                            <ChevronIcon className="h-3.5 w-3.5 text-[var(--app-hint)] shrink-0" collapsed={!pinnedSectionOpen} />
                            <PinnedSectionIcon className="h-3.5 w-3.5 shrink-0 text-[var(--app-hint)]" />
                            <span className="min-w-0 truncate text-sm font-medium">{t('sessions.pinnedSection')}</span>
                            <span className="min-w-0 flex-1" aria-hidden="true" />
                            <span className="shrink-0 text-[11px] tabular-nums text-[var(--app-hint)]">
                                ({globalPinnedSessions.length + chatGroupSections.pinned.length})
                            </span>
                        </div>
                        <CollapsiblePanel open={pinnedSectionOpen}>
                                <div inert={!pinnedSectionOpen} className="flex flex-col gap-0.5 ml-2 py-1">
                                    {renderChatGroups(chatGroupSections.pinned)}
                                    {globalPinnedSessions.map((s) => (
                                        <SessionItem
                                            isArchiving={archivingIds.has(s.id)}
                                            isParking={parkingIds.has(s.id)}
                                            key={s.id}
                                            session={s}
                                            onSelect={props.onSelect}
                                            showPath={false}
                                            api={api}
                                            titleSuggestionAvailable={titleSuggestionAvailable}
                                            selected={s.id === selectedSessionId}
                                            showDetailedStatus={showDetailedStatus}
                                            inRunningSection
                                            project={sessionProject(s)}
                                            projectLabel={getProjectDisplayName(s)}
                                            machineLabel={getSessionMachineLabel(s)}
                                            activityTimeBasis="user"
                                            lastSeenVersion={lastSeenVersion}
                                        />
                                    ))}
                                </div>
                        </CollapsiblePanel>
                    </div>
                ) : null}

                {blockedSectionSessions.length > 0 ? (
                    <section data-testid="blocked-section" aria-label={t('sessions.blockedSection')}>
                        <button type="button" role="button" title={t('sessions.blockedSection')}
                            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[var(--app-secondary-bg)]"
                            aria-expanded={!blockedSectionCollapsed} onClick={() => setBlockedSectionCollapsed(value => !value)}>
                            <ChevronIcon className="h-3.5 w-3.5 shrink-0 text-[var(--app-hint)]" collapsed={blockedSectionCollapsed} />
                            <BlockedFlagIcon className="h-3.5 w-3.5 shrink-0 text-[var(--app-hint)]" />
                            <span className="min-w-0 flex-1 truncate text-sm font-medium">{t('sessions.blockedSection')}</span>
                            <span data-testid="blocked-section-count" className={cn(
                                'shrink-0 text-[11px] tabular-nums text-[var(--app-hint)]',
                                blockedAlerting && 'animate-blocked-alert'
                            )}>
                                ({blockedSectionSessions.length})
                            </span>
                        </button>
                        <CollapsiblePanel open={!blockedSectionCollapsed}>
                            <div className="ml-2 flex flex-col gap-0.5 py-1">
                                {blockedSectionSessions.map(session => renderSessionRow(session, session.id, 'user'))}
                            </div>
                        </CollapsiblePanel>
                    </section>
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
                    chatGroups: showActivityChatGroups ? chatGroupSections.working : [],
                }) : null}
                {showSessionSections ? renderSessionSection({
                    sectionKey: 'active-section', titleKey: 'sessions.activeSection', collapsed: false,
                    sessions: activeSessions, activityTimeBasis: 'agent', collapsible: false, mergedRows: activeRows,
                    chatGroups: showActivityChatGroups ? chatGroupSections.active : [],
                }) : null}
                {showSessionSections ? renderSessionSection({
                    sectionKey: 'idle-section', titleKey: 'session.item.idle', collapsed: parkedSectionCollapsed,
                    onToggle: () => setParkedSectionCollapsed(value => !value),
                    sessions: idleSessions, activityTimeBasis: 'agent', collapsible: true,
                    chatGroups: !isFiltering ? chatGroupSections.idle : [],
                }) : null}
                {showSessionSections ? renderRecentSessions() : null}
                {showSessionSections ? groups.map(renderDirectoryGroup) : null}
            </SessionListScrollAnchor>
            </FlashBlockedContext.Provider>
            </UnblockDialogRequestContext.Provider>
            {unblockTarget ? <UnblockDialogHost target={unblockTarget} api={api} scrollContainer={scrollContainerRef} onClose={closeUnblockDialog} /> : null}
            </div>
            {openSessionTickRatio != null ? (
                <span
                    className="session-list-open-tick"
                    style={{ top: `${openSessionTickRatio * 100}%` }}
                    aria-hidden="true"
                />
            ) : null}
            </div>
            {groupActionError ? <ConfirmDialog isOpen onClose={() => setGroupActionError(null)} title={t('groups.actionError')}
                description={groupActionError} confirmLabel={t('dialog.reopen.dismiss')} confirmingLabel={t('dialog.reopen.dismiss')}
                onConfirm={async () => setGroupActionError(null)} isPending={false} centerTitle /> : null}
            <ProjectActionMenu
                state={projectMenu}
                title={projectTitle(projectMenu)}
                appearance={menuProject && <ProjectAppearance inMenu project={menuProject} label={projectName(menuProject)}
                    onChange={async patch => {
                        const projects = projectPreferences.projects
                        const next = { ...menuProject, ...patch }
                        await projectPreferences.save(projects.includes(menuProject)
                            ? projects.map(project => project === menuProject ? next : project)
                            : [...projects, next])
                        return true
                    }} />}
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
                    name: projectTitle(projectDeleteTarget),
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
