import { useSessionInputTranslation } from '@/hooks/useSessionInputTranslation'
import { useSelectedSessionSeen } from '@/hooks/useSelectedSessionSeen'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ThreadPrimitive, unstable_useThreadMessageIds, useAuiState } from '@assistant-ui/react'
import type { ComponentProps } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import type { HappyRuntimeExtras } from '@/lib/assistant-runtime'
import type { Session, SessionMetadataSummary } from '@/types/api'
import type { ConversationOutlineItem } from '@/chat/outline'
import { findConversationMessageAnchor, getConversationMessageAnchorId } from '@/chat/outline'
import { formatMessageTimestampTitle, formatOutlineTimestamp } from '@/chat/presentation'
import {
    HappyChatProvider,
    type HappyChatContextValue,
    type OlderHistoryLoadResult
} from '@/components/AssistantChat/context'
import { HappyAssistantMessage } from '@/components/AssistantChat/messages/AssistantMessage'
import { HappyUserMessage } from '@/components/AssistantChat/messages/UserMessage'
import { HappySystemMessage } from '@/components/AssistantChat/messages/SystemMessage'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/Spinner'
import { getToolCardDisplayPresentation, useToolCardDisplayMode } from '@/hooks/useToolCardDisplayMode'
import { useTranslation } from '@/lib/use-translation'
import { CloseIcon } from '@/components/icons'
import { ShareTurnDialog } from '@/components/AssistantChat/ShareTurnDialog'
import { useSessionModelLabel } from '@/hooks/useSessionModelLabel'
import type { SessionCodexModelOption } from '@/lib/sessionModelLabel'
import { getSessionTitle } from '@/lib/sessionTitle'
import { ResponseSelectionAction } from '@/components/AssistantChat/ResponseSelectionAction'
import { getSessionSpeedLabel } from '@/lib/sessionFastMode'
import type { OlderLoadOutcome } from '@/lib/message-window-store'
import { useSessionHeaderMetadata } from '@/hooks/useSessionHeaderMetadata'
import { useMachines } from '@/hooks/queries/useMachines'
import { useMachineLabels } from '@/hooks/useMachineLabels'
import { resolveSessionHeaderMachineLabel } from '@/components/SessionHeader'
import { useProjectPreferences } from '@/hooks/useProjectPreferences'
import { getSessionProjectLabel, getSessionProjectPath } from '@/lib/sessionProjectLabel'
import { formatAbsoluteDateTime, formatRelativeTime } from '@/lib/relativeTime'
import { formatSessionHeaderTimestamp } from '@/lib/sessionHeaderTimestamp'
import { consumeCodeWrapScroll } from '@/lib/code-wrap-scroll'
import { getShareTurnReasoningLabel, selectShareTurnMetadata } from '@/lib/shareTurnMetadata'
import { useMinuteTick } from '@/hooks/useMinuteTick'
import { useTransientScrollbar } from '@/hooks/useTransientScrollbar'
import { queryKeys } from '@/lib/query-keys'
import { getAttentionRequests, isObject, matchesSearchQuery } from '@hapi/protocol'
import { isRequestUserInputToolName } from '@/components/ToolCard/requestUserInput'
import { isAskUserQuestionToolName } from '@/components/ToolCard/askUserQuestion'

type ScrollAnchor = {
    id: string
    topOffset: number
    fallbacks?: { id: string; topOffset: number }[]
}

type PendingScrollRestore = {
    runId: number
    anchor: ScrollAnchor | null
    scrollTop: number
    scrollHeight: number
    targetHistoryVersion: number | null
}

/** Who asked for an older page: an explicit upward gesture ('user'),
 *  a consumer feature locating an out-of-window target ('consumer'), or
 *  the viewport reaching the top of the loaded history on its own
 *  ('coverage'). The store still owns the initial cold-window backfill;
 *  'coverage' only kicks in once the user has already opened the thread
 *  and is browsing through the rendered window. */
type HistoryLoadSource = 'user' | 'consumer' | 'coverage'
type PullToLoadState = 'idle' | 'pulling' | 'ready'

/** Minimum user messages the outline should show after it opens; each click on
 *  "Load earlier" appends another batch on top. The chat keeps its own unit
 *  budget (INITIAL_USER_UNITS/INITIAL_AGENT_UNITS) — this knob only governs
 *  how aggressively the outline backfills beyond what the chat already has. */
const OUTLINE_USER_BATCH = 10

type HistoryLoaderState = {
    runId: number
    phase: 'idle' | 'loading' | 'backoff' | 'awaiting-render'
    source: HistoryLoadSource | null
    failureCount: number
    autoPaused: boolean
}

type ShareTurnState = {
    id: number
    snapshots: ShareTurnSnapshot[]
    sourceContentWidth: number | null
} | null

type ShareTurnSnapshot = {
    html: string
    text: string
    role?: 'user' | 'assistant'
}

type ChatCallback = (...args: never[]) => unknown

type StableChatCallbacks<T extends Record<string, ChatCallback | undefined>> = {
    [K in keyof T]: NonNullable<T[K]>
}

/** Keep wrapper identity stable and forward each call to the latest handler. */
export function useStableChatCallbacks<T extends Record<string, ChatCallback | undefined>>(
    callbacks: T
): StableChatCallbacks<T> {
    const latestRef = useRef(callbacks)
    latestRef.current = callbacks
    const wrappersRef = useRef<StableChatCallbacks<T> | null>(null)
    if (!wrappersRef.current) {
        const wrappers: Record<string, ChatCallback> = {}
        for (const key of Object.keys(callbacks)) {
            wrappers[key] = (...args: never[]) => {
                const handler = latestRef.current[key] as ChatCallback | undefined
                return handler ? handler(...args) : undefined
            }
        }
        wrappersRef.current = wrappers as StableChatCallbacks<T>
    }
    return wrappersRef.current
}

export function isNestedScrollEvent(event: Event): boolean {
    const target = event.target
    const element = typeof Element !== 'undefined' && target instanceof Element
        ? target
        : typeof Node !== 'undefined' && target instanceof Node
            ? target.parentElement
            : null
    return element?.closest('[data-hapi-nested-scroll="true"]') != null
}

function findNearestMessageElement(content: HTMLElement, clientY?: number): HTMLElement | null {
    const messages = Array.from(content.querySelectorAll('.happy-thread-messages > [id]'))
        .filter((element): element is HTMLElement => element instanceof HTMLElement)
    if (messages.length === 0) return null
    if (typeof clientY !== 'number' || !Number.isFinite(clientY)) {
        return messages[messages.length - 1] ?? null
    }

    let best: HTMLElement | null = null
    let bestDistance = Number.POSITIVE_INFINITY
    for (const message of messages) {
        const rect = message.getBoundingClientRect()
        const distance = clientY < rect.top
            ? rect.top - clientY
            : clientY > rect.bottom
                ? clientY - rect.bottom
                : 0
        if (distance < bestDistance) {
            best = message
            bestDistance = distance
        }
    }
    return best
}

export function prependMissingUserSnapshot(
    snapshots: ShareTurnSnapshot[],
    fallbackSnapshot?: ShareTurnSnapshot
): ShareTurnSnapshot[] {
    const hasUser = snapshots.some((snapshot) =>
        snapshot.role === 'user' || snapshot.html.includes('data-hapi-message-role="user"')
    )
    if (hasUser || fallbackSnapshot?.role !== 'user' || fallbackSnapshot.text.trim().length === 0) {
        return snapshots
    }
    return [fallbackSnapshot, ...snapshots]
}

const MESSAGE_ANCHOR_SELECTOR = '.happy-thread-messages > [id]'
// Resume tail-following only once the user has actually reached the bottom.
// A wider proximity threshold makes a downward-reading user enter tail mode
// early; the next content/layout update then snaps the viewport to the end.
const AUTO_SCROLL_RESUME_THRESHOLD_PX = 1
const MANUAL_SCROLL_EPSILON_PX = 1
const INITIAL_SCROLL_SETTLE_MS = 1800
const INITIAL_SCROLL_SETTLE_DELAYS_MS = [0, 16, 50, 120, 250, 500, 900, 1400, 1800] as const
const HISTORY_PRELOAD_MARGIN_PX = 200
// One gesture can cross several batches folded into the same response.
// Bound automatic work even if successive pages add no visible rows.
const MAX_VIEWPORT_LOADS_PER_GESTURE = 12
// Bounded backoff for the same logical history load. A failed page leaves the
// viewport geometry unchanged, so no new scroll/resize signal is guaranteed.
const COVERAGE_FAILURE_RETRY_DELAY_MS = 1000
const MAX_COVERAGE_LOAD_RETRIES = 3
// Show feedback early, but require a deliberate pull before release loads.
const TOP_PULL_FEEDBACK_PX = 16
const TOP_PULL_TRIGGER_PX = 64
// Silence between wheel events that marks the end of one upward gesture.
// Trackpads emit a burst per swipe; one signal is enough to restart a paused
// run after its bounded retry budget is exhausted.
const WHEEL_GESTURE_GAP_MS = 250
const POINTER_CANCEL_INTENT_WINDOW_MS = 750
const UPWARD_SCROLL_KEYS = new Set(['ArrowUp', 'PageUp', 'Home'])

export function getPullToLoadState(distancePx: number): PullToLoadState {
    if (distancePx >= TOP_PULL_TRIGGER_PX) {
        return 'ready'
    }
    if (distancePx >= TOP_PULL_FEEDBACK_PX) {
        return 'pulling'
    }
    return 'idle'
}

type ScrollIntent = {
    distanceFromBottom: number
    isNearBottom: boolean
    isScrollingUp: boolean
    isScrollingDown: boolean
}

type LocateOutlineTargetOptions = {
    targetMessageId: string
    findTarget: (anchorId: string) => HTMLElement | null
    hasMoreMessages: () => boolean
    loadOlderPreservingScroll: () => Promise<boolean>
}

export function getScrollIntent(params: {
    scrollTop: number
    scrollHeight: number
    clientHeight: number
    previousScrollTop: number
    thresholdPx?: number
}): ScrollIntent {
    const thresholdPx = params.thresholdPx ?? AUTO_SCROLL_RESUME_THRESHOLD_PX
    const distanceFromBottom = params.scrollHeight - params.scrollTop - params.clientHeight
    return {
        distanceFromBottom,
        isNearBottom: distanceFromBottom <= thresholdPx,
        isScrollingUp: params.scrollTop < params.previousScrollTop - MANUAL_SCROLL_EPSILON_PX,
        isScrollingDown: params.scrollTop > params.previousScrollTop + MANUAL_SCROLL_EPSILON_PX
    }
}

export function shouldShowScrollToBottomButton(intent: ScrollIntent): boolean {
    return intent.isScrollingDown && !intent.isNearBottom
}

export function getScrollToBottomButtonVisibility(
    wasVisible: boolean,
    intent: ScrollIntent
): boolean {
    if (intent.isNearBottom || intent.isScrollingUp) {
        return false
    }
    if (intent.isScrollingDown) {
        return true
    }
    return wasVisible
}

export function shouldRenderScrollToBottomButton(
    isVisible: boolean,
    unseenCount: number
): boolean {
    return isVisible && unseenCount === 0
}

export function shouldCancelInitialScrollSettling(
    intent: ScrollIntent,
    hasExplicitUpwardIntent: boolean
): boolean {
    return hasExplicitUpwardIntent
        && intent.isScrollingUp
        && intent.distanceFromBottom > MANUAL_SCROLL_EPSILON_PX
}

export function captureScrollAnchor(viewport: HTMLElement, preferredId?: string | null): ScrollAnchor | null {
    const viewportRect = viewport.getBoundingClientRect()
    const preferred = preferredId ? document.getElementById(preferredId) : null
    if (preferred && viewport.contains(preferred) && preferred.matches(MESSAGE_ANCHOR_SELECTOR)) {
        const rect = preferred.getBoundingClientRect()
        // Message roots are non-overlapping flex-column rows. A row spanning
        // the viewport's top edge is therefore still the first visible row.
        if (rect.top <= viewportRect.top && rect.bottom > viewportRect.top && rect.top < viewportRect.bottom) {
            return { id: preferred.id, topOffset: rect.top - viewportRect.top }
        }
    }
    const messages = Array.from(viewport.querySelectorAll<HTMLElement>(MESSAGE_ANCHOR_SELECTOR))
    for (const [index, message] of messages.entries()) {
        const rect = message.getBoundingClientRect()
        if (rect.bottom > viewportRect.top && rect.top < viewportRect.bottom) {
            const fallbacks = messages.slice(index + 1, index + 4).map(message => ({
                id: message.id,
                topOffset: message.getBoundingClientRect().top - viewportRect.top
            }))
            // A response may span several pages. Prepending its early records
            // changes the joined card's ID and height, but not the prose part
            // the user is reading. Anchor that part before falling back to rows.
            const part = Array.from(message.querySelectorAll<HTMLElement>('[data-hapi-scroll-anchor][id]'))
                .find(element => {
                    const partRect = element.getBoundingClientRect()
                    return partRect.bottom > viewportRect.top && partRect.top < viewportRect.bottom
                })
            if (part) {
                fallbacks.unshift({ id: message.id, topOffset: rect.top - viewportRect.top })
            }
            return {
                id: part?.id ?? message.id,
                topOffset: (part?.getBoundingClientRect().top ?? rect.top) - viewportRect.top,
                ...(fallbacks.length > 0 ? { fallbacks } : {})
            }
        }
    }
    return null
}

export function restoreScrollAnchor(viewport: HTMLElement, anchor: ScrollAnchor): boolean {
    // A partial assistant card can be regrouped during a prepend. Preserve a nearby surviving row instead of relying on total chat height, which can also change below the reader.
    for (const candidate of [anchor, ...(anchor.fallbacks ?? [])]) {
        const target = document.getElementById(candidate.id)
        if (!target || !viewport.contains(target)) continue
        const viewportRect = viewport.getBoundingClientRect()
        const targetRect = target.getBoundingClientRect()
        viewport.scrollTop += targetRect.top - viewportRect.top - candidate.topOffset
        return true
    }
    return false
}

export async function locateOutlineTargetMessage(options: LocateOutlineTargetOptions): Promise<HTMLElement | null> {
    const anchorId = getConversationMessageAnchorId(options.targetMessageId)
    let target = options.findTarget(anchorId)
    while (!target && options.hasMoreMessages()) {
        const loaded = await options.loadOlderPreservingScroll()
        if (!loaded) {
            break
        }
        target = options.findTarget(anchorId)
    }
    return target
}

export function shouldLoadOlderForViewport(params: {
    scrollHeight: number
    clientHeight: number
    viewportTop: number
    sentinelTop: number
    sentinelBottom: number
    preloadMarginPx?: number
}): boolean {
    const preloadMarginPx = params.preloadMarginPx ?? HISTORY_PRELOAD_MARGIN_PX
    if (params.scrollHeight <= params.clientHeight + 1) {
        return true
    }
    return params.sentinelBottom >= params.viewportTop - preloadMarginPx
        && params.sentinelTop <= params.viewportTop + preloadMarginPx
}

const SCROLL_TO_BOTTOM_BUTTON_CLASS = 'absolute bottom-0 right-2 z-10 h-6 w-6 rounded-full border-[var(--app-border)] bg-[var(--app-secondary-bg)] px-0 text-[var(--app-fg)] hover:bg-[var(--app-bg)]'

function ScrollToBottomButton(props: { onClick: () => void; count?: number; hasNewerMessages?: boolean }) {
    const { t } = useTranslation()
    const hasCount = typeof props.count === 'number'
    const label = hasCount
        ? `${t('misc.newMessage', { n: props.count!, s: props.count === 1 ? '' : 's' })} — ${t('misc.scrollToBottom')}`
        : t('misc.scrollToBottom')
    const buttonClass = hasCount || props.hasNewerMessages
        ? 'absolute bottom-0 right-2 z-10 h-6 w-6 rounded-full border-[var(--app-button)] bg-[var(--app-button)] px-0 text-[var(--app-button-text)] hover:opacity-90'
        : SCROLL_TO_BOTTOM_BUTTON_CLASS

    return (
        <Button
            variant="outline"
            type="button"
            onClick={props.onClick}
            aria-label={label}
            title={label}
            className={buttonClass}
        >
            {hasCount ? (
                <span className="translate-y-px text-[10px] font-semibold leading-none tabular-nums" aria-hidden="true">
                    {props.count! > 99 ? '99+' : props.count}
                </span>
            ) : (
                <svg
                    className="h-4 w-4 translate-y-px"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                >
                    <path d="m6 9 6 6 6-6" />
                </svg>
            )}
        </Button>
    )
}

function NewMessagesIndicator(props: { count: number; onClick: () => void }) {
    if (props.count === 0) {
        return null
    }
    return <ScrollToBottomButton count={props.count} onClick={props.onClick} />
}

function MessageSkeleton() {
    const { t } = useTranslation()
    const rows = [
        { align: 'end', width: 'w-2/3', height: 'h-10' },
        { align: 'start', width: 'w-3/4', height: 'h-12' },
        { align: 'end', width: 'w-1/2', height: 'h-9' },
        { align: 'start', width: 'w-5/6', height: 'h-14' }
    ]

    return (
        <div role="status" aria-live="polite">
            <span className="sr-only">{t('misc.loadingMessages')}</span>
            <div className="space-y-3 animate-pulse">
                {rows.map((row, index) => (
                    <div key={`skeleton-${index}`} className={row.align === 'end' ? 'flex justify-end' : 'flex justify-start'}>
                        <div className={`${row.height} ${row.width} rounded-xl bg-[var(--app-subtle-bg)]`} />
                    </div>
                ))}
            </div>
        </div>
    )
}

const THREAD_MESSAGE_COMPONENTS = {
    UserMessage: HappyUserMessage,
    AssistantMessage: HappyAssistantMessage,
    SystemMessage: HappySystemMessage
} as const

type ThreadMessageComponents = ComponentProps<typeof ThreadPrimitive.Unstable_MessageById>['components']

/**
 * Render messages by stable id instead of their current array index.
 *
 * Rewind can replace a non-empty transcript with an empty one in a single
 * external-runtime update. Index-based providers may then ask assistant-ui
 * for message 0 while its lookup table is already empty. Stable id providers
 * unmount removed rows without consulting a stale index.
 */
export function ThreadMessagesById({ components }: { components: ThreadMessageComponents }) {
    const messageIds = unstable_useThreadMessageIds()

    return (
        <>
            {messageIds.map((messageId) => (
                <ThreadPrimitive.Unstable_MessageById
                    key={messageId}
                    messageId={messageId}
                    components={components}
                />
            ))}
        </>
    )
}

export function ConversationOutlinePanel(props: {
    items: readonly ConversationOutlineItem[]
    hasMoreMessages: boolean
    isLoadingMoreMessages: boolean
    onLoadMore: () => void
    onSelect: (item: ConversationOutlineItem) => void
    onClose: () => void
}) {
    const { t, locale } = useTranslation()
    const [searchQuery, setSearchQuery] = useState('')
    const normalizedSearchQuery = searchQuery.trim()
    const filteredItems = useMemo(() => {
        if (normalizedSearchQuery.length === 0) {
            return props.items
        }
        return props.items.filter((item) => (
            matchesSearchQuery(item.label, normalizedSearchQuery)
        ))
    }, [normalizedSearchQuery, props.items])

    return (
        <aside
            className="absolute inset-y-0 right-0 z-30 flex w-full max-w-[24rem] flex-col bg-[var(--app-bg)] shadow-2xl sm:w-[24rem]"
            aria-label={t('session.outline.title')}
        >
            <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 -left-px w-px bg-[var(--app-border)]" />
            <div className="border-b border-[var(--app-border)] p-3">
                <div className="flex items-center gap-2">
                    <div className="relative min-w-0 flex-1">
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
                            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--app-hint)]"
                            aria-hidden="true"
                        >
                            <circle cx="11" cy="11" r="8" />
                            <path d="m21 21-4.3-4.3" />
                        </svg>
                        <input
                            type="search"
                            value={searchQuery}
                            onChange={(event) => setSearchQuery(event.target.value)}
                            placeholder={t('session.outline.searchPlaceholder')}
                            aria-label={t('session.outline.searchLabel')}
                            className="h-9 w-full rounded-md border border-[var(--app-border)] bg-[var(--app-bg)] py-2 pl-9 pr-3 text-sm text-[var(--app-fg)] outline-none placeholder:text-[var(--app-hint)] focus:border-[var(--app-link)] focus:ring-1 focus:ring-[var(--app-link)]"
                        />
                    </div>
                    {props.hasMoreMessages ? (
                        <Button
                            variant="outline"
                            onClick={props.onLoadMore}
                            disabled={props.isLoadingMoreMessages}
                            aria-busy={props.isLoadingMoreMessages}
                            aria-label={props.isLoadingMoreMessages ? t('misc.loading') : t('session.outline.loadOlder')}
                            title={props.isLoadingMoreMessages ? t('misc.loading') : t('session.outline.loadOlder')}
                            className="h-9 w-9 shrink-0 px-0"
                        >
                            {props.isLoadingMoreMessages ? (
                                <Spinner size="sm" label={null} className="text-current" />
                            ) : (
                                <span className="text-base leading-none" aria-hidden="true">↑</span>
                            )}
                        </Button>
                    ) : null}
                    <Button
                        variant="outline"
                        type="button"
                        onClick={props.onClose}
                        aria-label={t('button.close')}
                        title={t('button.close')}
                        className="h-9 w-9 shrink-0 px-0"
                    >
                        <CloseIcon className="h-4 w-4" />
                    </Button>
                </div>
                {normalizedSearchQuery.length > 0 ? (
                    <div className="mt-1.5 text-right text-xs text-[var(--app-hint)]" aria-live="polite">
                        {t('session.outline.searchResults', {
                            matched: filteredItems.length,
                            total: props.items.length
                        })}
                    </div>
                ) : null}
            </div>

            <div className="app-scroll-y min-h-0 flex-1 p-2">
                {props.items.length === 0 ? (
                    <div className="px-2 py-8 text-center text-sm text-[var(--app-hint)]">
                        {t('session.outline.empty')}
                    </div>
                ) : filteredItems.length === 0 ? (
                    <div className="px-2 py-8 text-center text-sm text-[var(--app-hint)]">
                        {t('session.outline.noSearchResults')}
                    </div>
                ) : (
                    <div className="space-y-1">
                        {filteredItems.map((item) => {
                            const createdAt = new Date(item.createdAt)
                            return (
                                <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => props.onSelect(item)}
                                    className="group block w-full min-w-0 rounded-md px-2 py-2 text-left transition-colors hover:bg-[var(--app-subtle-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)]"
                                >
                                    <span className="flex min-w-0 items-center gap-2 text-[11px] font-medium tabular-nums text-[var(--app-hint)]">
                                        <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--app-button)]" aria-hidden="true" />
                                        <time
                                            dateTime={createdAt.toISOString()}
                                            title={formatMessageTimestampTitle(createdAt)}
                                            className="truncate"
                                        >
                                            {formatOutlineTimestamp(createdAt, locale)}
                                        </time>
                                    </span>
                                    <span className="mt-0.5 line-clamp-2 pl-4 text-sm leading-snug text-[var(--app-fg)]">
                                        {item.label}
                                    </span>
                                </button>
                            )
                        })}
                    </div>
                )}
            </div>
        </aside>
    )
}

export function HappyThread(props: {
    onCommentOnSelection?: (excerpt: string) => void
    api: ApiClient
    session: Session
    codexModelOption?: SessionCodexModelOption
    serviceTier?: string | null
    sessionId: string
    metadata: SessionMetadataSummary | null
    disabled: boolean
    allowInactiveFork?: boolean
    assistantForkPoints?: ReadonlyMap<string, string>
    onRefresh: () => void
    onContinuePlan?: () => void
    onRetryMessage?: (localId: string) => void
    historyActionPending?: boolean
    onForkConversation?: (messageLocalId?: string) => Promise<void>
    onRewindConversation?: (messageLocalId: string) => Promise<void>
    isLatestCompletedBoundary?: (messageId: string) => boolean
    onViewModeChange: (mode: 'tail' | 'history') => void
    readThroughRevision?: number
    isSyncingTail: boolean
    /** Cached re-entry: rendering the persisted window while the authoritative latest-page fetch is in flight. */
    isCatchingUpFromCache?: boolean
    /**
     * Cached re-entry of a hydrated tail window (viewMode 'tail', no
     * requiresLatestReset): the rendered rows are the best available tail and
     * the initial bottom scroll must not wait for the authoritative fetch.
     */
    cachedTailFirstFrame?: boolean
    messagesWarning: string | null
    hasMoreMessages: boolean
    messagesResourceBudgetReached?: boolean
    isLoadingMoreMessages: boolean
    onLoadMore: (onBeforeApply?: (historyVersion: number) => boolean) => Promise<OlderLoadOutcome>
    onCancelLoadMore: () => void
    unseenCount: number
    readingHistory?: boolean
    hasNewerMessages?: boolean
    rawMessagesCount: number
    normalizedMessagesCount: number
    messagesVersion: number
    historyVersion: number
    forceScrollToken: number
    outlineOpen: boolean
    outlineItems: readonly ConversationOutlineItem[]
    onOutlineOpenChange: (open: boolean) => void
    onOutlineItemClick?: (item: ConversationOutlineItem) => void
    initialTargetMessageId?: string
    initialTargetMessageQuery?: string
    searchRequestId?: number
    onInitialTargetConsumed?: () => void
    onSearchTargetDismissed?: () => void
}) {
    const { t, locale } = useTranslation()
    const { preferences: headerMetadata } = useSessionHeaderMetadata({ forSharing: true })
    const { machines } = useMachines(props.api, true)
    const machineLabelsById = useMachineLabels(machines)
    const [shareTurn, setShareTurn] = useState<ShareTurnState>(null)
    const shareDialogOpen = shareTurn !== null
    const getGeneratedMediaBlob = useCallback(
        (imageId: string) => props.api.getGeneratedImageBlob(props.sessionId, imageId),
        [props.api, props.sessionId]
    )
    const getMessageImageBlob = useCallback(
        (reference: string, signal: AbortSignal) => props.api.getMessageImageBlob(props.sessionId, reference, signal),
        [props.api, props.sessionId]
    )
    const shareTitle = shareTurn ? getSessionTitle(props.session) : ''
    const shareRelativeTimeTick = useMinuteTick(headerMetadata.lastActive && shareDialogOpen)
    const shareModelLabel = useSessionModelLabel({ session: props.session, api: props.api, codexModelOption: props.codexModelOption })
    const { aliasFor } = useProjectPreferences(props.api)
    const shareMetadataItems = useMemo(() => {
        const agentFlavor = props.session.metadata?.flavor ?? null
        const agentLabel = agentFlavor?.trim() || null
        const machineLabel = resolveSessionHeaderMachineLabel(props.session, machineLabelsById)
        const projectPath = getSessionProjectPath(props.session.metadata)
        const projectLabel = projectPath ? getSessionProjectLabel(projectPath, aliasFor(props.session.metadata?.machineId, projectPath)) : null
        const modelLabel = shareModelLabel
        const reasoningLabel = getShareTurnReasoningLabel(
            agentFlavor,
            props.session.modelReasoningEffort,
            props.session.effort,
            headerMetadata.showLabels
        )
        const lastActiveAt = props.session.activeAt || props.session.updatedAt || props.session.createdAt
        const lastActiveLabel = lastActiveAt > 0 ? formatRelativeTime(lastActiveAt, t) : null
        const lastActiveAbsolute = lastActiveLabel ? formatAbsoluteDateTime(lastActiveAt) : null
        const createdAtLabel = formatSessionHeaderTimestamp(props.session.createdAt, locale)
        const updatedAtLabel = formatSessionHeaderTimestamp(props.session.updatedAt, locale)
        const worktreeBranch = props.session.metadata?.worktree?.branch?.trim() || null
        const speedLabel = getSessionSpeedLabel(agentFlavor, props.serviceTier ?? props.session.serviceTier, props.session.model)

        return selectShareTurnMetadata(headerMetadata, {
            agent: agentLabel ? { text: agentLabel, flavor: agentFlavor } : undefined,
            project: projectPath && projectLabel ? {
                title: projectPath,
                text: `${headerMetadata.showLabels ? `${t('session.item.project')}: ` : ''}${projectLabel}`,
            } : undefined,
            machine: machineLabel ? {
                text: `${headerMetadata.showLabels ? `${t('session.item.machine')}: ` : ''}${machineLabel}`,
            } : undefined,
            lastActive: lastActiveLabel ? { text: lastActiveLabel, title: lastActiveAbsolute } : undefined,
            model: modelLabel ? {
                text: `${headerMetadata.showLabels ? `${t(modelLabel.key)}: ` : ''}${modelLabel.value}`,
            } : undefined,
            reasoning: reasoningLabel ? { text: reasoningLabel } : undefined,
            fastMode: speedLabel ? { text: speedLabel } : undefined,
            createdAt: createdAtLabel ? {
                text: `${headerMetadata.showLabels ? `${t('session.header.createdAt')}: ` : ''}${createdAtLabel}`,
            } : undefined,
            updatedAt: updatedAtLabel ? {
                text: `${headerMetadata.showLabels ? `${t('session.header.updatedAt')}: ` : ''}${updatedAtLabel}`,
            } : undefined,
            worktree: worktreeBranch ? {
                text: `${headerMetadata.showLabels ? `${t('session.item.worktree')}: ` : ''}${worktreeBranch}`,
            } : undefined,
        })
    }, [aliasFor, headerMetadata, locale, machineLabelsById, props.serviceTier, props.session, shareDialogOpen, shareRelativeTimeTick, shareModelLabel, t])
    const { toolCardDisplayMode } = useToolCardDisplayMode()
    const { terminalToolDisplayMode } = getToolCardDisplayPresentation(toolCardDisplayMode)
    const hubSettingsQuery = useQuery({
        queryKey: queryKeys.hubSettings,
        queryFn: async () => props.api.getHubSettings(),
        enabled: Boolean(props.api),
        staleTime: 30_000,
        refetchInterval: 30_000,
        retry: false,
    })
    const showSessionSummaryInChat = hubSettingsQuery.data?.sessionSummaryInChat === true
    const inputTranslation = useSessionInputTranslation(props.api, props.session)
    const runtimeExtras = useAuiState((s) => s.thread.extras) as HappyRuntimeExtras | undefined
    const appliedMessagesVersion = runtimeExtras?.messagesVersion ?? props.messagesVersion
    const appliedHistoryVersion = runtimeExtras?.historyVersion ?? props.historyVersion
    const viewportRef = useRef<HTMLDivElement | null>(null)
    useTransientScrollbar(viewportRef, 'right')
    const contentRef = useRef<HTMLDivElement | null>(null)
    const messagesRef = useRef<HTMLDivElement | null>(null)
    const [pullToLoadState, setPullToLoadState] = useState<PullToLoadState>('idle')
    const [showScrollToBottom, setShowScrollToBottom] = useState(false)
    const pullToLoadStateRef = useRef<PullToLoadState>('idle')
    const shareTurnIdRef = useRef(0)
    const topSentinelRef = useRef<HTMLDivElement | null>(null)
    const pendingScrollRef = useRef<PendingScrollRestore | null>(null)
    const restoredHistoryAnchorRef = useRef<ScrollAnchor | null>(null)
    const isLoadingMoreRef = useRef(props.isLoadingMoreMessages)
    const hasMoreMessagesRef = useRef(props.hasMoreMessages)
    const hasNewerMessagesRef = useRef(props.hasNewerMessages)
    const isSyncingTailRef = useRef(props.isSyncingTail)
    const upwardIntentDuringSyncRef = useRef(false)
    const onLoadMoreRef = useRef(props.onLoadMore)
    const onCancelLoadMoreRef = useRef(props.onCancelLoadMore)
    const outlineItemsRef = useRef<readonly ConversationOutlineItem[]>(props.outlineItems)
    const pendingLoadPromiseRef = useRef<Promise<OlderHistoryLoadResult> | null>(null)
    const pendingLoadResolveRef = useRef<((value: OlderHistoryLoadResult) => void) | null>(null)
    const failureRetryTimerRef = useRef<number | null>(null)
    const tailScrollInProgressRef = useRef(false)
    const historyLoaderRef = useRef<HistoryLoaderState>({
        runId: 0,
        phase: 'idle',
        source: null,
        failureCount: 0,
        autoPaused: false
    })

    useLayoutEffect(() => {
        const viewport = viewportRef.current
        if (!viewport) return

        const updateScrollbarGutter = () => {
            const supportsStableBothEdges = typeof CSS !== 'undefined'
                && typeof CSS.supports === 'function'
                && CSS.supports('scrollbar-gutter: stable both-edges')
            const gutter = supportsStableBothEdges
                ? Math.max(0, (viewport.offsetWidth - viewport.clientWidth) / 2)
                : 0
            viewport.style.setProperty('--chat-scroll-gutter-inline', `${gutter}px`)
        }

        updateScrollbarGutter()
        if (typeof ResizeObserver === 'undefined') return

        const observer = new ResizeObserver(updateScrollbarGutter)
        observer.observe(viewport)
        return () => observer.disconnect()
    }, [])
    const requestOlderRef = useRef<(source: HistoryLoadSource) => Promise<OlderHistoryLoadResult>>(
        () => Promise.resolve('transient-stop')
    )
    const startHistoryLoadAttemptRef = useRef<(runId: number) => void>(() => {})
    const needsViewportCoverageRef = useRef<(options?: { includePreloadMargin?: boolean }) => boolean>(() => false)
    const checkVisibleReceipt = useSelectedSessionSeen(props.sessionId,
        !props.isSyncingTail && !props.messagesWarning ? props.readThroughRevision : undefined,
        props.session.readState?.version, viewportRef, messagesRef)
    const atBottomRef = useRef(true)
    const onViewModeChangeRef = useRef(props.onViewModeChange)
    const forceScrollTokenRef = useRef(props.forceScrollToken)
    const lastScrollTopRef = useRef(0)
    const sessionIdRef = useRef(props.sessionId)
    const initialScrollSessionRef = useRef<string | null>(null)
    const initialScrollDeadlineRef = useRef(0)
    const initialScrollTimersRef = useRef<number[]>([])

    // Smart scroll state: enabled only while the user is intentionally at the bottom.
    const autoScrollEnabledRef = useRef(true)
    useEffect(() => {
        onViewModeChangeRef.current = props.onViewModeChange
    }, [props.onViewModeChange])
    useLayoutEffect(() => {
        hasMoreMessagesRef.current = props.hasMoreMessages
    }, [props.hasMoreMessages])
    useEffect(() => {
        outlineItemsRef.current = props.outlineItems
    }, [props.outlineItems])
    useLayoutEffect(() => {
        isSyncingTailRef.current = props.isSyncingTail
    }, [props.isSyncingTail])
    useLayoutEffect(() => {
        isLoadingMoreRef.current = props.isLoadingMoreMessages
    }, [props.isLoadingMoreMessages])
    useLayoutEffect(() => {
        hasNewerMessagesRef.current = props.hasNewerMessages
    }, [props.hasNewerMessages])
    useEffect(() => {
        onLoadMoreRef.current = props.onLoadMore
    }, [props.onLoadMore])
    useEffect(() => {
        onCancelLoadMoreRef.current = props.onCancelLoadMore
    }, [props.onCancelLoadMore])

    useEffect(() => {
        sessionIdRef.current = props.sessionId
    }, [props.sessionId])

    const isInitialScrollSettling = useCallback(() => {
        return initialScrollSessionRef.current === sessionIdRef.current && Date.now() < initialScrollDeadlineRef.current
    }, [])

    const clearInitialScrollTimers = useCallback(() => {
        for (const timer of initialScrollTimersRef.current) {
            window.clearTimeout(timer)
        }
        initialScrollTimersRef.current = []
    }, [])

    const clearFailureRetryTimer = useCallback(() => {
        if (failureRetryTimerRef.current !== null) {
            window.clearTimeout(failureRetryTimerRef.current)
            failureRetryTimerRef.current = null
        }
    }, [])

    const settlePendingLoad = useCallback((result: OlderHistoryLoadResult) => {
        const resolve = pendingLoadResolveRef.current
        pendingLoadResolveRef.current = null
        pendingLoadPromiseRef.current = null
        resolve?.(result)
    }, [])

    const cancelActiveHistoryLoad = useCallback(() => {
        const state = historyLoaderRef.current
        // `awaiting-render` is pre-armed by onBeforeApply and published with an
        // immediate store notification, so browser input cannot observe the
        // old DOM after trimming. Only network/backoff work is cancellable.
        if (
            state.source === 'consumer'
            || (state.phase !== 'loading' && state.phase !== 'backoff')
        ) {
            return
        }
        onCancelLoadMoreRef.current()
        isLoadingMoreRef.current = false
        pendingScrollRef.current = null
        clearFailureRetryTimer()
        historyLoaderRef.current = {
            ...state,
            runId: state.runId + 1,
            phase: 'idle',
            source: null,
            failureCount: 0,
            autoPaused: true
        }
        settlePendingLoad('transient-stop')
    }, [clearFailureRetryTimer, settlePendingLoad])

    // Track scroll position to toggle autoScroll (stable listener using refs)
    useEffect(() => {
        const viewport = viewportRef.current
        if (!viewport) return

        lastScrollTopRef.current = viewport.scrollTop

        const setAutoScrollMode = (enabled: boolean) => {
            if (autoScrollEnabledRef.current === enabled) {
                return
            }
            autoScrollEnabledRef.current = enabled
        }

        const setAtBottomMode = (atBottom: boolean) => {
            if (atBottom === atBottomRef.current) {
                return
            }
            atBottomRef.current = atBottom
            onViewModeChangeRef.current(atBottom ? 'tail' : 'history')
        }

        let pointerResumeActive = false
        let pointerResumeUntil = 0
        let pointerResumeLatched = false
        let keyboardResumeActive = false
        let lastWheelAt = 0
        let wheelIntentUntil = 0
        let wheelLatched = false

        const hasRecentScrollInput = () => (
            pointerResumeActive
            || pointerResumeUntil >= Date.now()
            || keyboardResumeActive
            || wheelIntentUntil >= Date.now()
        )
        const hasExplicitUpwardIntent = (intent: ScrollIntent): boolean => (
            intent.isScrollingUp && hasRecentScrollInput()
        )

        const consumeExplicitUpwardIntent = (intent: ScrollIntent): boolean => {
            if (!hasExplicitUpwardIntent(intent)) {
                return false
            }
            if ((pointerResumeActive || pointerResumeUntil >= Date.now()) && !pointerResumeLatched) {
                pointerResumeLatched = true
                return true
            }
            if (keyboardResumeActive) {
                keyboardResumeActive = false
                return true
            }
            if (wheelIntentUntil >= Date.now() && !wheelLatched) {
                wheelLatched = true
                return true
            }
            return false
        }

        const handleScroll = () => {
            // assistant-ui 0.15 may commit its external runtime one tick after
            // the message-window snapshot. Ignore scroll events against that
            // stale DOM; the layout effect below restores the captured anchor
            // once the matching historyVersion is rendered.
            if (historyLoaderRef.current.phase === 'awaiting-render') {
                return
            }
            if (restoredHistoryAnchorRef.current) {
                if (viewport.scrollTop === lastScrollTopRef.current) return
            }
            // Manual scrolling chooses a new reading anchor. Late sizing above
            // that row should preserve its screen position as well as a prepend.
            restoredHistoryAnchorRef.current = captureScrollAnchor(viewport)
            if (viewport.scrollTop > lastScrollTopRef.current) {
                keyboardResumeActive = false
            }
            const intent = getScrollIntent({
                scrollTop: viewport.scrollTop,
                scrollHeight: viewport.scrollHeight,
                clientHeight: viewport.clientHeight,
                previousScrollTop: lastScrollTopRef.current
            })
            // Keep the high-water mark across sub-epsilon (<=1px) upward steps so
            // gentle 120Hz trackpad or fractional Retina scrolls accumulate until
            // they exceed MANUAL_SCROLL_EPSILON_PX.
            if (viewport.scrollTop >= lastScrollTopRef.current || intent.isScrollingUp) {
                lastScrollTopRef.current = viewport.scrollTop
            }

            // A slow older-page request must not restore the position from
            // when it started after the user has already scrolled elsewhere.
            // Keep the pending baseline aligned with the latest visible row;
            // the eventual prepend will preserve that row instead.
            const pending = pendingScrollRef.current
            if (pending && historyLoaderRef.current.runId === pending.runId) {
                pending.anchor = captureScrollAnchor(viewport)
                pending.scrollTop = viewport.scrollTop
                pending.scrollHeight = viewport.scrollHeight
            }

            // A wrap anchor can reach the end of the viewport without the
            // reader choosing to resume following the latest messages.
            if (consumeCodeWrapScroll(viewport)) {
                return
            }

            const needsCoverage = needsViewportCoverageRef.current()
            if (!needsCoverage || intent.isNearBottom || intent.isScrollingDown) {
                // Older pages retain the oldest side of the bounded window.
                // Once the user reverses toward newer history, applying this
                // request could evict their new anchor. Invalidate it instead;
                // a later fresh approach can request the page again.
                cancelActiveHistoryLoad()
            }
            // Keep the keyboard/pointer intent armed while the user moves
            // through ordinary history. Consume it only when the viewport
            // actually reaches the preload area.
            const hadExplicitUpwardIntent = hasExplicitUpwardIntent(intent)
            const explicitUpwardIntent = needsCoverage && consumeExplicitUpwardIntent(intent)

            // Our tail threshold is just 1px. A fractional reversal can cross
            // it before the upward steps add up to an explicit gesture. Keep
            // accumulating only while there is real input, never for layout shifts.
            if (autoScrollEnabledRef.current && viewport.scrollTop < lastScrollTopRef.current && hasRecentScrollInput()) {
                return
            }

            // Geometry alone cannot transfer an opened thread from tail to
            // history. Runtime/media updates can move it all the way to the
            // preload area without reader input; loading older pages there
            // would disable tail following and preserve the accidental jump.
            if (
                !hadExplicitUpwardIntent
                && !intent.isNearBottom
                && autoScrollEnabledRef.current
                && atBottomRef.current
                && !pendingScrollRef.current
                && !tailScrollInProgressRef.current
            ) {
                viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'instant' })
                lastScrollTopRef.current = viewport.scrollTop
                restoredHistoryAnchorRef.current = null
                setShowScrollToBottom(false)
                return
            }

            if (isInitialScrollSettling()) {
                setShowScrollToBottom(false)
                if (shouldCancelInitialScrollSettling(intent, hadExplicitUpwardIntent)) {
                    initialScrollDeadlineRef.current = 0
                    clearInitialScrollTimers()
                    setAutoScrollMode(false)
                    setAtBottomMode(false)
                    if (explicitUpwardIntent) {
                        void requestOlderRef.current('user')
                    }
                }
                return
            }

            // Scroll position is the source of truth. An explicit upward
            // gesture starts an older-page request via the 'user' source
            // (which resets the backoff timer); merely reaching the top of
            // the loaded window uses 'coverage' so plain scrolling still
            // surfaces older pages without forcing the user to add a second
            // gesture. 'coverage' honours the auto-pause backoff so a flaky
            // network does not get hammered by idle browse-throughs.
            if (explicitUpwardIntent) {
                void requestOlderRef.current('user')
            } else if (needsCoverage && !intent.isNearBottom && !intent.isScrollingDown && !tailScrollInProgressRef.current) {
                void requestOlderRef.current('coverage')
            }

            // Content growth and viewport resizes (mobile keyboard) move the
            // tail without any user gesture. While tail-follow is active, treat
            // a non-upward scroll as layout churn and re-pin to the newest
            // message instead of silently dropping out of tail mode.
            if (
                autoScrollEnabledRef.current
                && !intent.isScrollingUp
                && viewport.scrollTop >= lastScrollTopRef.current
                && !tailScrollInProgressRef.current
                && !pendingScrollRef.current
            ) {
                setShowScrollToBottom(false)
                setAutoScrollMode(true)
                setAtBottomMode(true)
                if (!intent.isNearBottom) {
                    viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'instant' })
                    lastScrollTopRef.current = viewport.scrollTop
                }
                return
            }

            if (intent.isScrollingUp && intent.distanceFromBottom > MANUAL_SCROLL_EPSILON_PX) {
                tailScrollInProgressRef.current = false
                setShowScrollToBottom(false)
                setAutoScrollMode(false)
                setAtBottomMode(false)
                return
            }

            // A prepend can evict the newest records. The bottom of that
            // window isn't the live tail, even when the browser clamps the
            // scroll position after a card shrinks. Keep the reader here
            // until they explicitly jump to the latest messages.
            if (intent.isNearBottom && !hasNewerMessagesRef.current) {
                restoredHistoryAnchorRef.current = null
                tailScrollInProgressRef.current = false
                setShowScrollToBottom(false)
                setAutoScrollMode(true)
                setAtBottomMode(true)
                return
            }

            // An explicit jump-to-tail uses native smooth scrolling. Its
            // intermediate scroll events are still far from the bottom and
            // must not be mistaken for ordinary history browsing. Keep tail
            // mode armed until the animation arrives or the user reverses it.
            if (tailScrollInProgressRef.current) {
                setShowScrollToBottom(false)
                return
            }

            setShowScrollToBottom((wasVisible) => getScrollToBottomButtonVisibility(wasVisible, intent))
            setAutoScrollMode(false)
            setAtBottomMode(false)
        }

        // Gesture fallback: at scrollTop=0 no further scroll events fire. Give
        // touch users progressive feedback, then load only when they release
        // after crossing the threshold.
        let pullStartY: number | null = null

        const updatePullToLoadState = (state: PullToLoadState) => {
            if (pullToLoadStateRef.current === state) {
                return
            }
            pullToLoadStateRef.current = state
            setPullToLoadState(state)
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (isNestedScrollEvent(event)) return
            if (!UPWARD_SCROLL_KEYS.has(event.key)) {
                keyboardResumeActive = false
            }
            const target = event.target
            if (
                event.defaultPrevented
                || event.repeat
                || event.altKey
                || event.ctrlKey
                || event.metaKey
                || !UPWARD_SCROLL_KEYS.has(event.key)
                || target instanceof HTMLInputElement
                || target instanceof HTMLTextAreaElement
                || (target instanceof HTMLElement && target.isContentEditable)
            ) {
                return
            }
            // Native keyboard scrolling can outlive a fixed intent timeout.
            // Keep this gesture armed until consumed, completed, or cancelled.
            keyboardResumeActive = true
            if (needsViewportCoverageRef.current()) {
                keyboardResumeActive = false
                void requestOlderRef.current('user')
            }
        }

        const armPointerIntent = () => {
            keyboardResumeActive = false
            pointerResumeActive = true
            pointerResumeUntil = 0
            pointerResumeLatched = false
        }

        const handlePointerDown = (event: PointerEvent) => {
            if (isNestedScrollEvent(event) || event.button !== 0) {
                return
            }
            armPointerIntent()
        }

        const isInsideViewport = (clientX: number, clientY: number) => {
            const rect = viewport.getBoundingClientRect()
            return clientX >= rect.left
                && clientX <= rect.right
                && clientY >= rect.top
                && clientY <= rect.bottom
        }

        // Native scrollbar interaction may bypass the viewport's own event
        // listeners. Capture pointer and mouse input at the window boundary,
        // then scope it back to the chat viewport by coordinates.
        const handleWindowPointerDown = (event: PointerEvent) => {
            if (isNestedScrollEvent(event)) return
            if (event.button === 0 && isInsideViewport(event.clientX, event.clientY)) {
                armPointerIntent()
            }
        }

        const handleWindowMouseDown = (event: MouseEvent) => {
            if (isNestedScrollEvent(event)) return
            if (event.button === 0 && isInsideViewport(event.clientX, event.clientY)) {
                armPointerIntent()
            }
        }

        const clearPointerIntent = () => {
            pointerResumeActive = false
            pointerResumeUntil = 0
            pointerResumeLatched = false
        }

        const handlePointerCancel = (event: PointerEvent) => {
            if (isNestedScrollEvent(event)) return
            const hadActivePointer = pointerResumeActive
            pointerResumeActive = false
            if (hadActivePointer && (event.pointerType === 'touch' || event.pointerType === 'pen')) {
                // Native panning cancels the pointer before some mobile browsers
                // dispatch the resulting scroll event. Retain that explicit input
                // briefly so initial bottom-settling cannot reclaim the viewport.
                pointerResumeUntil = Date.now() + POINTER_CANCEL_INTENT_WINDOW_MS
                return
            }
            pointerResumeUntil = 0
            pointerResumeLatched = false
        }

        const handleWheel = (event: WheelEvent) => {
            const isNested = isNestedScrollEvent(event)
            if (event.deltaY >= 0) {
                if (!isNested) {
                    upwardIntentDuringSyncRef.current = false
                    keyboardResumeActive = false
                    wheelIntentUntil = 0
                }
                return
            }
            if (!isNested) {
                keyboardResumeActive = false
            }
            // One trigger per gesture: a trackpad swipe is a burst of wheel
            // events. Remember the gesture before the following scroll event
            // so an approach from outside the preload area is also classified
            // as explicit user intent.
            const now = Date.now()
            if (now - lastWheelAt > WHEEL_GESTURE_GAP_MS) {
                wheelLatched = false
            }
            lastWheelAt = now
            // An upward wheel over a nested scroll area is still an explicit
            // gesture: once the area tops out, native chaining moves the chat,
            // and without this arming the snap-back guard misreads that chained
            // motion as a layout glitch and yanks the viewport to the bottom.
            wheelIntentUntil = now + WHEEL_GESTURE_GAP_MS
            // Nested scrollers never demand older history directly; the scroll
            // handler re-arms demand when chained motion actually reaches the
            // top preload area.
            if (isNested) {
                return
            }
            if (!needsViewportCoverageRef.current() || wheelLatched) {
                return
            }
            wheelLatched = true
            void requestOlderRef.current('user')
        }

        const handleTouchStart = (event: TouchEvent) => {
            if (isNestedScrollEvent(event)) return
            keyboardResumeActive = false
            updatePullToLoadState('idle')
            pullStartY = (
                viewport.scrollTop <= 0
                && hasMoreMessagesRef.current
                && !isLoadingMoreRef.current
                && !pendingLoadPromiseRef.current
            )
                ? event.touches[0]?.clientY ?? null
                : null
        }

        const handleTouchMove = (event: TouchEvent) => {
            if (isNestedScrollEvent(event)) return
            if (pullStartY === null) {
                return
            }
            if (viewport.scrollTop > 0) {
                pullStartY = null
                updatePullToLoadState('idle')
                return
            }
            const currentY = event.touches[0]?.clientY
            if (currentY !== undefined) {
                updatePullToLoadState(getPullToLoadState(currentY - pullStartY))
            }
        }

        const handleTouchEnd = (event: TouchEvent) => {
            if (isNestedScrollEvent(event)) return
            const shouldLoad = pullStartY !== null
                && pullToLoadStateRef.current === 'ready'
                && viewport.scrollTop <= 0
            pullStartY = null
            updatePullToLoadState('idle')
            if (shouldLoad) {
                void requestOlderRef.current('user')
            }
        }

        const handleTouchCancel = (event: TouchEvent) => {
            if (isNestedScrollEvent(event)) return
            pullStartY = null
            updatePullToLoadState('idle')
        }

        const clearKeyboardIntent = () => {
            keyboardResumeActive = false
        }
        const handleScrollEnd = (event: Event) => {
            if (event.target !== viewport) return
            // Recheck the final geometry before retiring unconsumed demand.
            if (keyboardResumeActive && needsViewportCoverageRef.current()) {
                void requestOlderRef.current('user')
            }
            clearKeyboardIntent()
        }

        viewport.addEventListener('scroll', handleScroll, { passive: true })
        viewport.addEventListener('scrollend', handleScrollEnd)
        viewport.addEventListener('focusout', clearKeyboardIntent)
        viewport.addEventListener('keydown', handleKeyDown)
        viewport.addEventListener('pointerdown', handlePointerDown, { passive: true })
        viewport.addEventListener('wheel', handleWheel, { passive: true })
        viewport.addEventListener('touchstart', handleTouchStart, { passive: true })
        viewport.addEventListener('touchmove', handleTouchMove, { passive: true })
        viewport.addEventListener('touchend', handleTouchEnd, { passive: true })
        viewport.addEventListener('touchcancel', handleTouchCancel, { passive: true })
        window.addEventListener('pointerdown', handleWindowPointerDown, { capture: true, passive: true })
        window.addEventListener('mousedown', handleWindowMouseDown, { capture: true, passive: true })
        window.addEventListener('pointerup', clearPointerIntent, { passive: true })
        window.addEventListener('mouseup', clearPointerIntent, { passive: true })
        window.addEventListener('pointercancel', handlePointerCancel, { passive: true })
        window.addEventListener('blur', clearPointerIntent)
        window.addEventListener('blur', clearKeyboardIntent)
        return () => {
            viewport.removeEventListener('scroll', handleScroll)
            viewport.removeEventListener('scrollend', handleScrollEnd)
            viewport.removeEventListener('focusout', clearKeyboardIntent)
            viewport.removeEventListener('keydown', handleKeyDown)
            viewport.removeEventListener('pointerdown', handlePointerDown)
            viewport.removeEventListener('wheel', handleWheel)
            viewport.removeEventListener('touchstart', handleTouchStart)
            viewport.removeEventListener('touchmove', handleTouchMove)
            viewport.removeEventListener('touchend', handleTouchEnd)
            viewport.removeEventListener('touchcancel', handleTouchCancel)
            window.removeEventListener('pointerdown', handleWindowPointerDown, true)
            window.removeEventListener('mousedown', handleWindowMouseDown, true)
            window.removeEventListener('pointerup', clearPointerIntent)
            window.removeEventListener('mouseup', clearPointerIntent)
            window.removeEventListener('pointercancel', handlePointerCancel)
            window.removeEventListener('blur', clearPointerIntent)
            window.removeEventListener('blur', clearKeyboardIntent)
        }
    }, []) // Stable: no dependencies, reads from refs

    const scrollToBottomInstant = useCallback(() => {
        const viewport = viewportRef.current
        setShowScrollToBottom(false)
        if (viewport) {
            viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'instant' })
            lastScrollTopRef.current = viewport.scrollTop
            checkVisibleReceipt()
        }
    }, [checkVisibleReceipt])

    const scrollToBottomSmooth = useCallback(() => {
        const viewport = viewportRef.current
        const content = contentRef.current
        if (!viewport) {
            return
        }
        if (content && typeof content.scrollIntoView === 'function') {
            content.scrollIntoView({ block: 'end', behavior: 'smooth' })
        } else {
            viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'smooth' })
        }
    }, [])

    const isFollowingTail = useCallback(() => tailScrollInProgressRef.current
        || (autoScrollEnabledRef.current && atBottomRef.current), [])

    const codeWrapScroll = useMemo(() => ({
        isFollowingTail,
        onReflow: () => {
            const viewport = viewportRef.current
            if (!viewport) return
            // Wrapping below the button can change the distance to the tail
            // without moving scrollTop, so no scroll event will refresh this.
            setShowScrollToBottom(
                viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight > AUTO_SCROLL_RESUME_THRESHOLD_PX
            )
        }
    }), [isFollowingTail])

    const handleNestedScrollFollowChange = useCallback((followLatest: boolean) => {
        if (!followLatest) {
            clearInitialScrollTimers()
        }
        autoScrollEnabledRef.current = followLatest && atBottomRef.current
    }, [clearInitialScrollTimers])

    // Scroll to bottom handler for the indicator button
    const scrollToBottom = useCallback(() => {
        const viewport = viewportRef.current
        upwardIntentDuringSyncRef.current = false
        cancelActiveHistoryLoad()
        restoredHistoryAnchorRef.current = null
        setShowScrollToBottom(false)
        if (viewport) {
            tailScrollInProgressRef.current = true
            // Match outline navigation's native smooth-scroll path. Keep
            // instant tail-following disabled until the smooth animation
            // reaches the bottom, otherwise a resize/state update can snap
            // the viewport there before the animation is visible.
            autoScrollEnabledRef.current = false
            scrollToBottomSmooth()
            lastScrollTopRef.current = viewport.scrollTop
        }
        // The store can evict the tail even if the whole history page fits
        // in the viewport. In that case no native scroll event will fire.
        if (!atBottomRef.current || props.readingHistory) {
            atBottomRef.current = true
            onViewModeChangeRef.current('tail')
        }
    }, [cancelActiveHistoryLoad, props.readingHistory, scrollToBottomSmooth])

    // Reset state when session changes
    useLayoutEffect(() => {
        setShowScrollToBottom(false)
        autoScrollEnabledRef.current = true
        tailScrollInProgressRef.current = false
        lastScrollTopRef.current = viewportRef.current?.scrollTop ?? 0
        atBottomRef.current = true
        onViewModeChangeRef.current('tail')
        forceScrollTokenRef.current = props.forceScrollToken
        upwardIntentDuringSyncRef.current = false
        pendingScrollRef.current = null
        restoredHistoryAnchorRef.current = null
        pullToLoadStateRef.current = 'idle'
        setPullToLoadState('idle')
        historyLoaderRef.current = {
            runId: historyLoaderRef.current.runId + 1,
            phase: 'idle',
            source: null,
            failureCount: 0,
            autoPaused: false
        }
        initialScrollSessionRef.current = null
        initialScrollDeadlineRef.current = 0
        clearInitialScrollTimers()
        clearFailureRetryTimer()
        settlePendingLoad('transient-stop')
    }, [
        props.sessionId,
        clearInitialScrollTimers,
        clearFailureRetryTimer,
        settlePendingLoad
    ])

    useLayoutEffect(() => {
        // Cached re-entry fast path: a hydrated tail window (usable cursor
        // kept; not a retained history window — those carry
        // requiresLatestReset and keep the settle-first gate) already renders
        // the best available tail rows. Land the initial bottom scroll on the
        // first frame instead of waiting for the authoritative latest-page
        // fetch to settle (a 350-450ms network leg), which painted the top of
        // the window first and then jumped to the bottom. Search-target opens
        // and history/cold windows keep the original gate below.
        const cachedTailReady = props.cachedTailFirstFrame === true
        if (
            props.initialTargetMessageId?.trim()
            || initialScrollSessionRef.current === props.sessionId
            || (props.isSyncingTail && !cachedTailReady)
            || props.rawMessagesCount === 0
            || pendingScrollRef.current
        ) {
            return
        }

        // Mark the session as settled before any view-mode work. If the user
        // has already started scrolling (atBottomRef is false), skip the
        // tail-reclaiming scroll so we do not yank them back to the bottom.
        initialScrollSessionRef.current = props.sessionId
        if (!atBottomRef.current) {
            return
        }

        autoScrollEnabledRef.current = true
        atBottomRef.current = true
        onViewModeChangeRef.current('tail')
        scrollToBottomInstant()

        initialScrollDeadlineRef.current = Date.now() + INITIAL_SCROLL_SETTLE_MS
        clearInitialScrollTimers()
        initialScrollTimersRef.current = INITIAL_SCROLL_SETTLE_DELAYS_MS.map((delay) => window.setTimeout(() => {
            if (
                initialScrollSessionRef.current !== props.sessionId
                || !autoScrollEnabledRef.current
                || pendingScrollRef.current
            ) {
                return
            }
            scrollToBottomInstant()
        }, delay))
    }, [
        props.sessionId,
        props.isSyncingTail,
        props.cachedTailFirstFrame,
        props.rawMessagesCount,
        props.messagesVersion,
        scrollToBottomInstant,
        clearInitialScrollTimers
    ])

    useEffect(() => {
        return () => {
            historyLoaderRef.current.runId += 1
            clearInitialScrollTimers()
            clearFailureRetryTimer()
            settlePendingLoad('transient-stop')
        }
    }, [clearInitialScrollTimers, clearFailureRetryTimer, settlePendingLoad])

    useEffect(() => {
        if (forceScrollTokenRef.current === props.forceScrollToken) {
            return
        }
        forceScrollTokenRef.current = props.forceScrollToken
        scrollToBottom()
    }, [props.forceScrollToken, scrollToBottom])

    const needsViewportCoverage = useCallback((): boolean => {
        const viewport = viewportRef.current
        const sentinel = topSentinelRef.current
        if (!viewport || !sentinel) {
            return false
        }
        const viewportRect = viewport.getBoundingClientRect()
        const sentinelRect = sentinel.getBoundingClientRect()
        return shouldLoadOlderForViewport({
            scrollHeight: viewport.scrollHeight,
            clientHeight: viewport.clientHeight,
            viewportTop: viewportRect.top,
            sentinelTop: sentinelRect.top,
            sentinelBottom: sentinelRect.bottom
        })
    }, [])
    needsViewportCoverageRef.current = needsViewportCoverage

    const startHistoryLoadAttempt = useCallback((runId: number): void => {
        const state = historyLoaderRef.current
        if (state.runId !== runId || !pendingLoadPromiseRef.current) {
            return
        }
        const finishStoppedAttempt = (
            current: HistoryLoaderState,
            result: Exclude<OlderHistoryLoadResult, 'loaded'>,
            autoPaused = current.autoPaused
        ) => {
            clearFailureRetryTimer()
            pendingScrollRef.current = null
            historyLoaderRef.current = {
                ...current,
                phase: 'idle',
                source: null,
                failureCount: 0,
                autoPaused
            }
            settlePendingLoad(result)
        }

        if (state.source !== 'consumer' && !needsViewportCoverage()) {
            finishStoppedAttempt(state, 'transient-stop')
            return
        }
        if (isSyncingTailRef.current || isLoadingMoreRef.current) {
            finishStoppedAttempt(state, 'transient-stop')
            return
        }
        if (!hasMoreMessagesRef.current) {
            finishStoppedAttempt(state, 'terminal-stop', true)
            return
        }

        const viewport = viewportRef.current
        if (!viewport) {
            finishStoppedAttempt(state, 'transient-stop')
            return
        }

        clearFailureRetryTimer()
        pendingScrollRef.current = {
            runId,
            anchor: restoredHistoryAnchorRef.current ?? captureScrollAnchor(viewport),
            scrollTop: viewport.scrollTop,
            scrollHeight: viewport.scrollHeight,
            targetHistoryVersion: null
        }
        // pendingScrollRef already suspends following. A cancelled request
        // or a page adding no height must not permanently disable it.
        historyLoaderRef.current = { ...state, phase: 'loading' }

        void (async () => {
            let outcome: OlderLoadOutcome
            try {
                outcome = await onLoadMoreRef.current((historyVersion) => {
                    const current = historyLoaderRef.current
                    const pending = pendingScrollRef.current
                    if (
                        current.runId !== runId
                        || !pendingLoadPromiseRef.current
                        || !pending
                        || pending.runId !== runId
                    ) {
                        return false
                    }
                    if (current.source !== 'consumer' && !needsViewportCoverage()) {
                        return false
                    }
                    pending.targetHistoryVersion = historyVersion
                    historyLoaderRef.current = { ...current, phase: 'awaiting-render' }
                    return true
                })
            } catch (error) {
                outcome = {
                    kind: 'failed',
                    error: error instanceof Error
                        ? error
                        : new Error('Failed to load older messages')
                }
            }

            const current = historyLoaderRef.current
            if (current.runId !== runId || !pendingLoadPromiseRef.current) {
                return
            }

            if (outcome.kind === 'applied') {
                const pending = pendingScrollRef.current
                if (!pending || pending.runId !== runId) {
                    finishStoppedAttempt(current, 'transient-stop')
                    return
                }
                pending.targetHistoryVersion = outcome.historyVersion
                historyLoaderRef.current = { ...current, phase: 'awaiting-render' }
                return
            }

            pendingScrollRef.current = null
            if (outcome.kind === 'failed') {
                const failureCount = current.failureCount + 1
                console.error('Failed to load older messages:', outcome.error)
                if (failureCount <= MAX_COVERAGE_LOAD_RETRIES) {
                    historyLoaderRef.current = {
                        ...current,
                        phase: 'backoff',
                        failureCount
                    }
                    const delay = COVERAGE_FAILURE_RETRY_DELAY_MS * failureCount
                    failureRetryTimerRef.current = window.setTimeout(() => {
                        failureRetryTimerRef.current = null
                        const retryState = historyLoaderRef.current
                        if (retryState.runId !== runId || retryState.phase !== 'backoff') {
                            return
                        }
                        startHistoryLoadAttemptRef.current(runId)
                    }, delay)
                    return
                }
                finishStoppedAttempt(current, 'terminal-stop', true)
                return
            }

            const terminalStop = outcome.reason === 'epoch-reset'
                || outcome.reason === 'exhausted'
                || outcome.reason === 'unavailable'
            finishStoppedAttempt(
                current,
                terminalStop ? 'terminal-stop' : 'transient-stop',
                terminalStop ? true : current.autoPaused
            )
        })()
    }, [
        clearFailureRetryTimer,
        needsViewportCoverage,
        settlePendingLoad
    ])
    startHistoryLoadAttemptRef.current = startHistoryLoadAttempt

    const requestOlder = useCallback((source: HistoryLoadSource): Promise<OlderHistoryLoadResult> => {
        if (pendingLoadPromiseRef.current) {
            return pendingLoadPromiseRef.current
        }

        let state = historyLoaderRef.current
        // Explicit consumers must not be swallowed by the initial
        // scroll-to-bottom settling window.
        initialScrollDeadlineRef.current = 0
        clearInitialScrollTimers()
        if (source === 'user' && state.autoPaused) {
            state = { ...state, autoPaused: false }
            historyLoaderRef.current = state
        }

        if (
            state.phase !== 'idle'
            || isSyncingTailRef.current
            || isLoadingMoreRef.current
            || !viewportRef.current
        ) {
            return Promise.resolve('transient-stop')
        }
        if (!hasMoreMessagesRef.current) {
            return Promise.resolve('terminal-stop')
        }

        clearFailureRetryTimer()
        const runId = state.runId + 1
        historyLoaderRef.current = {
            runId,
            phase: 'loading',
            source,
            failureCount: 0,
            autoPaused: source === 'user' ? false : state.autoPaused
        }
        const loadPromise = new Promise<OlderHistoryLoadResult>((resolve) => {
            pendingLoadResolveRef.current = resolve
        })
        pendingLoadPromiseRef.current = loadPromise
        startHistoryLoadAttemptRef.current(runId)
        return loadPromise
    }, [
        clearFailureRetryTimer,
        clearInitialScrollTimers
    ])
    requestOlderRef.current = async (source) => {
        if (pendingLoadPromiseRef.current) return pendingLoadPromiseRef.current
        if (isSyncingTailRef.current && source === 'user') {
            upwardIntentDuringSyncRef.current = true
            return 'transient-stop'
        }
        let result = await requestOlder(source)
        // A short window has no native scroll event to ask for the next
        // page. Recheck after the matching render and anchor restoration,
        // including late card sizing. Stop as soon as the reader can move.
        for (let count = 1; count < MAX_VIEWPORT_LOADS_PER_GESTURE && result === 'loaded'; count++) {
            const runId = historyLoaderRef.current.runId
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
            const viewport = viewportRef.current
            if (!viewport || viewport.clientHeight <= 0 || viewport.scrollTop > MANUAL_SCROLL_EPSILON_PX
                || historyLoaderRef.current.runId !== runId || tailScrollInProgressRef.current
                || !hasMoreMessagesRef.current) break
            result = await requestOlder('coverage')
        }
        return result
    }

    useEffect(() => {
        if (props.isSyncingTail || !upwardIntentDuringSyncRef.current) return
        upwardIntentDuringSyncRef.current = false
        if (needsViewportCoverage()) void requestOlderRef.current('user')
    }, [props.isSyncingTail, needsViewportCoverage])

    const loadOlderFromConsumer = useCallback((): Promise<OlderHistoryLoadResult> => {
        return requestOlder('consumer')
    }, [requestOlder])

    const pendingQuestions = useMemo(() => Object.entries(getAttentionRequests(props.session.agentState))
        .filter(([, request]) => isRequestUserInputToolName(request.tool) || isAskUserQuestionToolName(request.tool))
        .sort((a, b) => (a[1].createdAt ?? 0) - (b[1].createdAt ?? 0)), [props.session.agentState])
    const pendingQuestionsRef = useRef(pendingQuestions)
    pendingQuestionsRef.current = pendingQuestions
    const [locatingQuestion, setLocatingQuestion] = useState(false)
    const [questionError, setQuestionError] = useState<string | null>(null)
    const firstQuestion = pendingQuestions[0]
    const questionArgs = firstQuestion?.[1].arguments
    const questionItems = isObject(questionArgs) && Array.isArray(questionArgs.questions) ? questionArgs.questions : []
    const questionPreview = isObject(questionItems[0]) && typeof questionItems[0].question === 'string'
        ? questionItems[0].question : null

    const focusPendingQuestion = async () => {
        if (!firstQuestion || locatingQuestion) return
        const [requestId, request] = firstQuestion
        const anchorId = `hapi-question:${request.toolCallId ?? requestId}`
        setLocatingQuestion(true)
        setQuestionError(null)
        restoredHistoryAnchorRef.current = null
        autoScrollEnabledRef.current = false
        try {
            let target = document.getElementById(anchorId)
            while (!target && hasMoreMessagesRef.current && pendingQuestionsRef.current.some(([id]) => id === requestId)) {
                const result = await loadOlderFromConsumer()
                if (result === 'transient-stop' || result === 'terminal-stop') break
                target = document.getElementById(anchorId)
            }
            if (target) {
                target.scrollIntoView({ block: 'center', behavior: 'instant' })
                target.focus({ preventScroll: true })
            } else if (pendingQuestionsRef.current.some(([id]) => id === requestId)) {
                setQuestionError(t('session.question.notFound'))
            }
        } catch {
            setQuestionError(t('session.question.notFound'))
        } finally {
            setLocatingQuestion(false)
        }
    }

    const [dismissingQuestion, setDismissingQuestion] = useState(false)
    const dismissPendingQuestion = async () => {
        if (!firstQuestion || dismissingQuestion) return
        const [requestId, request] = firstQuestion
        setDismissingQuestion(true)
        setQuestionError(null)
        try {
            await props.api.dismissCodexAsyncQuestion(props.sessionId, request.toolCallId ?? requestId)
        } catch {
            setQuestionError(t('session.question.dismissFailed'))
        } finally {
            setDismissingQuestion(false)
        }
    }

    const loadOlderForOutline = useCallback(async (): Promise<boolean> => {
        // Keep paging until the outline grows by at least one batch, or history
        // is exhausted. Single requestOlder() may grow the window by less than a
        // batch in a record-dense session where one agent turn packs hundreds
        // of stream rows into a single unit, so we loop.
        const baseline = outlineItemsRef.current.length
        const target = baseline + OUTLINE_USER_BATCH
        let grew = false
        // Bound the loop so a misbehaving store can't hang the UI.
        for (let attempt = 0; attempt < OUTLINE_USER_BATCH; attempt += 1) {
            const result = await loadOlderFromConsumer()
            if (result === 'transient-stop' || result === 'terminal-stop') {
                break
            }
            if (outlineItemsRef.current.length >= target) {
                grew = true
                break
            }
            if (!hasMoreMessagesRef.current) {
                break
            }
            grew = true
        }
        return grew
    }, [loadOlderFromConsumer])

    const targetCallbacksRef = useRef({
        consumed: props.onInitialTargetConsumed,
        dismissed: props.onSearchTargetDismissed,
    })
    targetCallbacksRef.current = {
        consumed: props.onInitialTargetConsumed,
        dismissed: props.onSearchTargetDismissed,
    }
    useEffect(() => {
        const id = props.initialTargetMessageId
        if (!id || props.isSyncingTail || props.rawMessagesCount === 0) return
        let cancelled = false
        const findInViewport = () => {
            const element = findConversationMessageAnchor(id, props.initialTargetMessageQuery)
            return element && viewportRef.current?.contains(element) ? element : null
        }
        void (async () => {
            let element = findInViewport()
            if (!element) {
                for (let attempt = 0; attempt < 20 && !cancelled && hasMoreMessagesRef.current; attempt++) {
                    if (!await loadOlderForOutline()) break
                    element = findInViewport()
                    if (element) break
                }
            }
            if (cancelled) return
            if (!element) {
                targetCallbacksRef.current.dismissed?.()
                return
            }
            initialScrollDeadlineRef.current = 0
            clearInitialScrollTimers()
            restoredHistoryAnchorRef.current = null
            tailScrollInProgressRef.current = false
            autoScrollEnabledRef.current = false
            atBottomRef.current = false
            onViewModeChangeRef.current('history')
            element.scrollIntoView({ block: 'center', behavior: 'instant' })
            if (typeof element.animate === 'function'
                && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                element.animate(
                    [{ backgroundColor: 'var(--app-subtle-bg)' }, { backgroundColor: 'transparent' }],
                    { duration: 1200 },
                )
            }
            targetCallbacksRef.current.consumed?.()
        })()
        return () => { cancelled = true }
    }, [
        props.initialTargetMessageId, props.initialTargetMessageQuery, props.searchRequestId,
        props.isSyncingTail, props.rawMessagesCount === 0, clearInitialScrollTimers, loadOlderForOutline,
    ])

    const handleOutlineSelect = useCallback(async (item: ConversationOutlineItem) => {
        restoredHistoryAnchorRef.current = null
        clearInitialScrollTimers()
        tailScrollInProgressRef.current = false
        autoScrollEnabledRef.current = false
        if (atBottomRef.current) {
            atBottomRef.current = false
            onViewModeChangeRef.current('history')
        }
        const target = await locateOutlineTargetMessage({
            targetMessageId: item.targetMessageId,
            findTarget: (anchorId) => document.getElementById(anchorId),
            hasMoreMessages: () => hasMoreMessagesRef.current,
            loadOlderPreservingScroll: loadOlderForOutline
        })
        props.onOutlineItemClick?.(item)
        props.onOutlineOpenChange(false)
        if (target) {
            // Closing the outline restores the mobile composer and resizes
            // the viewport. Wait for that layout before jumping; an instant
            // scroll prevents history anchoring from interrupting the jump.
            await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
            if (!viewportRef.current?.contains(target)) return
            autoScrollEnabledRef.current = false
            atBottomRef.current = false
            target.scrollIntoView({ block: 'start', behavior: 'instant' })
        }
    }, [clearInitialScrollTimers, loadOlderForOutline, props.onOutlineItemClick, props.onOutlineOpenChange])

    // When the outline opens, ensure it has at least OUTLINE_USER_BATCH user
    // messages visible — otherwise the user's first prompt (which may live
    // many pages back in record-dense sessions) silently stays out of reach.
    useEffect(() => {
        if (!props.outlineOpen) return
        if (props.outlineItems.length >= OUTLINE_USER_BATCH) return
        if (!props.hasMoreMessages) return
        void loadOlderForOutline()
        // We intentionally only react to the open transition; further growth is
        // driven by the user's explicit "Load earlier" clicks. outlineItems is
        // read here only to gate the initial trigger.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.outlineOpen, props.hasMoreMessages])

    useEffect(() => {
        const viewport = viewportRef.current
        const thread = contentRef.current?.querySelector<HTMLElement>('.happy-thread-messages')
        if (!viewport || !thread || typeof ResizeObserver === 'undefined') return

        let frame = 0
        const measure = () => {
            cancelAnimationFrame(frame)
            frame = requestAnimationFrame(() => {
                const children = Array.from(thread.children) as HTMLElement[]
                const tailBottom = thread.getBoundingClientRect().bottom
                const threshold = tailBottom - viewport.clientHeight
                for (const child of children) {
                    const role = child.dataset.hapiMessageRole
                    const inTail = (role === 'user' || role === 'assistant')
                        && child.getBoundingClientRect().bottom > threshold
                    child.toggleAttribute('data-hapi-actions-in-tail', inTail)
                }
            })
        }
        const resize = new ResizeObserver(measure)
        const observeChildren = () => {
            resize.disconnect()
            resize.observe(viewport)
            resize.observe(thread)
            for (const child of Array.from(thread.children)) resize.observe(child)
            measure()
        }
        const mutations = new MutationObserver(observeChildren)
        mutations.observe(thread, { childList: true })
        observeChildren()
        return () => {
            cancelAnimationFrame(frame)
            mutations.disconnect()
            resize.disconnect()
        }
    }, [])

    useEffect(() => {
        // Width changes (opening/resizing/closing the files panel, dragging the
        // sidebar, resizing the window) rewrap every message, so the same
        // scrollTop shows a different message. Row-level scroll anchoring is
        // disabled (see index.css), and the tail-follow observer below only
        // handles a viewport pinned to the bottom. Remember the first visible
        // message while the user reads, and put it back after a width reflow.
        const content = contentRef.current
        const viewport = viewportRef.current
        if (!content || !viewport || typeof ResizeObserver === 'undefined') {
            return
        }

        // While the tail is followed the other observer pins the bottom, so
        // skip the per-message scan.
        // Besides the pixel offset, keep how far into the anchored message the
        // viewport top sits: the message itself rewraps too, so a reader deep
        // inside a long reply must land at the same relative spot in it.
        const captureReadingAnchor = (preferredId?: string | null): (ScrollAnchor & { height: number }) | null => {
            if (isFollowingTail()) return null
            const captured = captureScrollAnchor(viewport, preferredId)
            const element = captured ? document.getElementById(captured.id) : null
            return captured && element ? { ...captured, height: element.getBoundingClientRect().height } : null
        }
        let anchor = captureReadingAnchor()
        let lastWidth = content.getBoundingClientRect().width
        let frame: number | null = null
        const handleScroll = () => {
            if (frame !== null) return
            frame = requestAnimationFrame(() => {
                frame = null
                // Mid-drag, the width may already have changed again: leave the
                // pre-reflow anchor for the observer to restore first.
                if (content.getBoundingClientRect().width !== lastWidth) return
                anchor = captureReadingAnchor(anchor?.id)
            })
        }
        viewport.addEventListener('scroll', handleScroll, { passive: true })

        const observer = new ResizeObserver(() => {
            const width = content.getBoundingClientRect().width
            const widthChanged = width !== lastWidth
            lastWidth = width
            // A settled search result keeps its history lock, and its row is
            // the visible anchor, so it stays in view through the reflow too.
            if (widthChanged && anchor && !isFollowingTail() && !pendingScrollRef.current) {
                const element = document.getElementById(anchor.id)
                const height = element?.getBoundingClientRect().height ?? 0
                const topOffset = anchor.topOffset < 0 && anchor.height > 0 && height > 0
                    ? anchor.topOffset * (height / anchor.height)
                    : anchor.topOffset
                restoreScrollAnchor(viewport, { id: anchor.id, topOffset })
            }
            anchor = captureReadingAnchor(anchor?.id)
        })
        observer.observe(content)
        return () => {
            observer.disconnect()
            viewport.removeEventListener('scroll', handleScroll)
            if (frame !== null) cancelAnimationFrame(frame)
        }
    }, [isFollowingTail])

    useEffect(() => {
        const content = contentRef.current
        if (!content || typeof ResizeObserver === 'undefined') {
            return
        }

        const observer = new ResizeObserver(() => {
            // Message DOM can grow after messagesVersion commits (assistant-ui
            // updates its external runtime in an effect, then markdown/tool
            // content may resize). Keep a smooth tail jump aligned with the
            // newest content until it reaches the bottom; otherwise the
            // browser's original smooth-scroll target can become stale.
            if (tailScrollInProgressRef.current && !pendingScrollRef.current) {
                scrollToBottomSmooth()
            } else if (
                autoScrollEnabledRef.current
                && atBottomRef.current
                && !pendingScrollRef.current
            ) {
                scrollToBottomInstant()
            } else if (!pendingScrollRef.current && restoredHistoryAnchorRef.current) {
                // Markdown and tool cards can finish sizing while the user reads history. Preserve the current reading anchor.
                const viewport = viewportRef.current
                if (viewport && restoreScrollAnchor(viewport, restoredHistoryAnchorRef.current)) {
                    lastScrollTopRef.current = viewport.scrollTop
                }
            }
        })
        observer.observe(content)
        return () => observer.disconnect()
    }, [scrollToBottomInstant, scrollToBottomSmooth])

    useLayoutEffect(() => {
        const pending = pendingScrollRef.current
        const viewport = viewportRef.current
        if (!viewport) {
            return
        }
        if (pending) {
            if (
                pending.targetHistoryVersion === null
                || appliedHistoryVersion < pending.targetHistoryVersion
            ) {
                return
            }
            const restoredByAnchor = pending.anchor ? restoreScrollAnchor(viewport, pending.anchor) : false
            if (!restoredByAnchor) {
                const delta = viewport.scrollHeight - pending.scrollHeight
                viewport.scrollTop = pending.scrollTop + delta
            }
            const loaderState = historyLoaderRef.current
            if (loaderState.runId !== pending.runId || loaderState.phase !== 'awaiting-render') {
                pendingScrollRef.current = null
                return
            }
            lastScrollTopRef.current = viewport.scrollTop
            restoredHistoryAnchorRef.current = restoredByAnchor && viewport.scrollTop > MANUAL_SCROLL_EPSILON_PX
                ? pending.anchor
                : captureScrollAnchor(viewport)
            if (props.readingHistory || viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop > AUTO_SCROLL_RESUME_THRESHOLD_PX) {
                autoScrollEnabledRef.current = false
                if (atBottomRef.current) {
                    atBottomRef.current = false
                    onViewModeChangeRef.current('history')
                }
            }
            pendingScrollRef.current = null
            clearFailureRetryTimer()
            historyLoaderRef.current = {
                ...loaderState,
                phase: 'idle',
                source: null,
                failureCount: 0,
                autoPaused: true
            }
            settlePendingLoad('loaded')
            return
        }
        if (atBottomRef.current && autoScrollEnabledRef.current) {
            scrollToBottomInstant()
        }
    }, [
        appliedMessagesVersion,
        appliedHistoryVersion,
        props.readingHistory,
        scrollToBottomInstant,
        settlePendingLoad,
        clearFailureRetryTimer
    ])

    const showSkeleton = props.isSyncingTail && props.rawMessagesCount === 0
    const handleShareTurn = useCallback((
        messageTarget: HTMLElement | string | null,
        clientY?: number,
        fallbackSnapshot?: ShareTurnSnapshot
    ) => {
        const content = contentRef.current
        if (!content) return
        const messageContainer = content.querySelector<HTMLElement>('.happy-thread-messages')
        const sourceContentWidth = messageContainer?.getBoundingClientRect().width
            ?? content.getBoundingClientRect().width

        let target: HTMLElement | null = typeof messageTarget === 'string'
            ? document.getElementById(messageTarget)
            : messageTarget
        if (!(target instanceof HTMLElement) || !content.contains(target)) {
            target = findNearestMessageElement(content, clientY)
        }
        if (!(target instanceof HTMLElement) || !content.contains(target)) {
            setShareTurn({
                id: ++shareTurnIdRef.current,
                snapshots: fallbackSnapshot ? [fallbackSnapshot] : [],
                sourceContentWidth: sourceContentWidth > 0 ? sourceContentWidth : null,
            })
            return
        }

        let start: Element | null = target
        while (start?.previousElementSibling && start.getAttribute('data-hapi-message-role') !== 'user') {
            start = start.previousElementSibling
        }
        if (!start || start.getAttribute('data-hapi-message-role') !== 'user') {
            start = target
        }

        const snapshots: ShareTurnSnapshot[] = []
        let current: Element | null = start
        while (current instanceof HTMLElement) {
            if (current !== start && current.getAttribute('data-hapi-message-role') === 'user') {
                break
            }
            const role = current.getAttribute('data-hapi-message-role')
            if (role === 'user' || role === 'assistant') {
                snapshots.push({
                    html: current.outerHTML,
                    text: (current.innerText || current.textContent || '').trim(),
                    role,
                })
            }
            current = current.nextElementSibling
        }

        if (snapshots.length === 0 && target instanceof HTMLElement) {
            snapshots.push({
                html: target.outerHTML,
                text: (target.innerText || target.textContent || '').trim()
            })
        }
        if (snapshots.length === 0 && fallbackSnapshot) {
            snapshots.push(fallbackSnapshot)
        }
        const completeSnapshots = prependMissingUserSnapshot(snapshots, fallbackSnapshot)

        setShareTurn({
            id: ++shareTurnIdRef.current,
            snapshots: completeSnapshots,
            sourceContentWidth: sourceContentWidth > 0 ? sourceContentWidth : null,
        })
    }, [props.session])

    const codexPlanProposalId = props.session.active && props.session.metadata?.capabilities?.concurrentClients
        ? props.session.agentState?.codexPlanProposalId : null
    const stableCallbacks = useStableChatCallbacks({
        onRefresh: props.onRefresh,
        onContinuePlan: props.onContinuePlan,
        onRetryMessage: props.onRetryMessage,
        onForkConversation: props.onForkConversation,
        onRewindConversation: props.onRewindConversation,
        onShareTurn: handleShareTurn,
        onNestedScrollFollowChange: handleNestedScrollFollowChange,
        loadOlderMessagesPreservingScroll: loadOlderFromConsumer
    })
    const chatContextValue = useMemo<HappyChatContextValue>(() => ({
        api: props.api,
        sessionId: props.sessionId,
        metadata: props.metadata,
        terminalToolDisplayMode,
        showSessionSummaryInChat,
        inputTranslationEnabled: inputTranslation.enabled,
        disabled: props.disabled,
        onRefresh: stableCallbacks.onRefresh,
        codexPlanProposalId,
        onContinuePlan: props.onContinuePlan ? stableCallbacks.onContinuePlan : undefined,
        onRetryMessage: props.onRetryMessage ? stableCallbacks.onRetryMessage : undefined,
        historyActionPending: props.historyActionPending,
        allowInactiveFork: props.allowInactiveFork,
        onForkConversation: props.onForkConversation ? stableCallbacks.onForkConversation : undefined,
        onRewindConversation: props.onRewindConversation ? stableCallbacks.onRewindConversation : undefined,
        isLatestCompletedBoundary: props.isLatestCompletedBoundary,
        assistantForkPoints: props.assistantForkPoints,
        onShareTurn: stableCallbacks.onShareTurn,
        hasMoreMessages: props.hasMoreMessages,
        messagesResourceBudgetReached: props.messagesResourceBudgetReached,
        readingHistory: props.readingHistory,
        isSyncingTail: props.isSyncingTail,
        isLoadingMoreMessages: props.isLoadingMoreMessages,
        onNestedScrollFollowChange: stableCallbacks.onNestedScrollFollowChange,
        loadOlderMessagesPreservingScroll: stableCallbacks.loadOlderMessagesPreservingScroll
    }), [
        props.api, props.sessionId, props.metadata, terminalToolDisplayMode, showSessionSummaryInChat,
        inputTranslation.enabled, props.disabled, stableCallbacks, codexPlanProposalId,
        Boolean(props.onContinuePlan), Boolean(props.onRetryMessage), props.historyActionPending,
        props.allowInactiveFork, Boolean(props.onForkConversation),
        Boolean(props.onRewindConversation), props.isLatestCompletedBoundary, props.assistantForkPoints,
        props.hasMoreMessages, props.messagesResourceBudgetReached, props.readingHistory, props.isSyncingTail, props.isLoadingMoreMessages
    ])

    return (
        <HappyChatProvider codeWrapScroll={codeWrapScroll} value={chatContextValue}>
            <ThreadPrimitive.Root className="flex min-h-0 flex-1 flex-col relative">
                {firstQuestion ? (
                    <div className="shrink-0 border-b border-[var(--app-border)] bg-[var(--app-badge-info-bg)] px-3 py-2 text-[var(--app-badge-info-text)]">
                        <div className="mx-auto flex w-full max-w-content items-center gap-3">
                            <div className="min-w-0 flex-1 text-sm">
                                <div className="font-medium" role="status">
                                    {pendingQuestions.length > 1
                                        ? t('session.question.count', { count: pendingQuestions.length })
                                        : t(firstQuestion[1].tool === 'request_user_input_async' ? 'session.item.hasQuestion' : 'session.item.needsInput')}
                                </div>
                                {questionPreview ? <div className="truncate text-xs" title={questionPreview}>{questionPreview}</div> : null}
                                {questionError ? <div role="alert" className="mt-1 text-xs">{questionError}</div> : null}
                            </div>
                            <Button size="sm" variant="outline" className="shrink-0" disabled={locatingQuestion || props.disabled} onClick={() => { void focusPendingQuestion() }}>
                                {locatingQuestion ? <Spinner size="sm" label={null} /> : null}
                                {t('session.question.answer')}
                            </Button>
                            {firstQuestion[1].tool === 'request_user_input_async' ? (
                                <Button size="sm" variant="outline" className="shrink-0" aria-label={t('session.question.dismiss')} title={t('session.question.dismiss')}
                                    disabled={dismissingQuestion || props.disabled} onClick={() => { void dismissPendingQuestion() }}>
                                    {dismissingQuestion ? <Spinner size="sm" label={null} /> : <CloseIcon className="h-4 w-4" />}
                                </Button>
                            ) : null}
                        </div>
                    </div>
                ) : null}
                {!props.isSyncingTail && (
                    props.isLoadingMoreMessages || pullToLoadState !== 'idle'
                ) ? (
                    <div
                        role="status"
                        aria-live="polite"
                        className="pointer-events-none absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-[var(--app-border)] bg-[var(--app-bg)]/90 px-2.5 py-1 text-xs text-[var(--app-hint)] shadow-sm backdrop-blur"
                    >
                        {props.isLoadingMoreMessages ? (
                            <Spinner size="sm" label={null} className="text-current" />
                        ) : null}
                        <span>
                            {props.isLoadingMoreMessages
                                ? t('misc.loading')
                                : pullToLoadState === 'ready'
                                    ? t('misc.releaseToLoadOlder')
                                    : t('misc.pullToLoadOlder')}
                        </span>
                    </div>
                ) : null}
                <ThreadPrimitive.Viewport
                    asChild
                    autoScroll={false}
                    scrollToBottomOnInitialize={false}
                    scrollToBottomOnRunStart={false}
                    scrollToBottomOnThreadSwitch={false}
                >
                    <div
                        ref={viewportRef}
                        className="chat-wallpaper app-scroll-y chat-scroll-y scrollbar-auto-hide min-h-0 flex-1 overflow-x-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--app-link)]"
                        tabIndex={0}
                        data-composer-typing-surface=""
                    >
                        <div ref={contentRef} className="chat-scroll-content mx-auto flex min-h-full w-full max-w-content min-w-0 flex-col justify-end p-3">
                            <div ref={topSentinelRef} className="h-px w-full" aria-hidden="true" />
                            {showSkeleton ? (
                                <MessageSkeleton />
                            ) : (
                                <>
                                    {props.messagesWarning ? (
                                        <div className="mb-3 rounded-md bg-amber-500/10 p-2 text-xs">
                                            {props.messagesWarning}
                                        </div>
                                    ) : null}

                                    {import.meta.env.DEV && props.normalizedMessagesCount === 0 && props.rawMessagesCount > 0 ? (
                                        <div className="mb-2 rounded-md bg-amber-500/10 p-2 text-xs">
                                            Message normalization returned 0 items for {props.rawMessagesCount} messages (see `web/src/chat/normalize.ts`).
                                        </div>
                                    ) : null}
                                </>
                            )}
                            <div ref={messagesRef} className="happy-thread-messages flex flex-col gap-3">
                                <ThreadMessagesById components={THREAD_MESSAGE_COMPONENTS} />
                            </div>
                        </div>
                    </div>
                </ThreadPrimitive.Viewport>
                {props.onCommentOnSelection && <ResponseSelectionAction
                    viewportRef={viewportRef}
                    onComment={props.onCommentOnSelection}
                />}
                <NewMessagesIndicator count={props.unseenCount} onClick={scrollToBottom} />
                {shouldRenderScrollToBottomButton(showScrollToBottom || !!props.hasNewerMessages, props.unseenCount) ? (
                    <ScrollToBottomButton onClick={scrollToBottom} hasNewerMessages={props.hasNewerMessages} />
                ) : null}
                {props.outlineOpen ? (
                    <>
                        <button
                            type="button"
                            className="absolute inset-0 z-20 bg-black/20"
                            aria-label={t('session.outline.close')}
                            onClick={() => props.onOutlineOpenChange(false)}
                        />
                        <ConversationOutlinePanel
                            items={props.outlineItems}
                            hasMoreMessages={props.hasMoreMessages}
                            isLoadingMoreMessages={props.isLoadingMoreMessages}
                            onLoadMore={() => {
                                void loadOlderFromConsumer()
                            }}
                            onSelect={handleOutlineSelect}
                            onClose={() => props.onOutlineOpenChange(false)}
                        />
                    </>
                ) : null}
                <ShareTurnDialog
                    key={shareTurn?.id ?? 'closed'}
                    isOpen={shareTurn !== null}
                    title={shareTitle}
                    metadataItems={shareMetadataItems}
                    sourceSnapshots={shareTurn?.snapshots ?? []}
                    sourceContentWidth={shareTurn?.sourceContentWidth ?? null}
                    getGeneratedMediaBlob={getGeneratedMediaBlob}
                    getMessageImageBlob={getMessageImageBlob}
                    onClose={() => setShareTurn(null)}
                />
            </ThreadPrimitive.Root>
        </HappyChatProvider>
    )
}
