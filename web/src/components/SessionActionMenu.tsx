import { useCallback } from 'react'
import { getSessionManualUnreadAt, markListedSessionSeen, markSessionUnread, sessionNeedsReadAction, useSessionLastSeenVersion } from '@/lib/sessionLastSeen'
import type { SessionSummary } from '@hapi/protocol'
import { ACTION_MENU_CLASS, ACTION_MENU_HEADING_CLASS, ACTION_MENU_ITEM_CLASS, EditIcon, StopIcon, ReopenIcon } from '@/components/ActionMenuPrimitives'
import { isLiveLifecycleState, isParkedLifecycleState } from '@hapi/protocol'
import {
    useEffect,
    useId,
    useLayoutEffect,
    useRef,
    useState,
    type CSSProperties,
    type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { useTranslation } from '@/lib/use-translation'
import { HoverTooltip } from '@/components/HoverTooltip'
import { safeCopyToClipboard } from '@/lib/clipboard'
import { buildSessionReferenceText } from '@/lib/sessionReference'
import { usePlatform } from '@/hooks/usePlatform'
import { useAnchoredMenu } from '@/hooks/useAnchoredMenu'
import { CodeIcon, CopyIcon, ForkIcon, ReviewIcon } from '@/components/icons'
import { SESSION_CONTEXTS, type SessionContextId } from '@/lib/sessionContexts'
import { buildSessionWindowPath } from '@/lib/sessionNavigation'

type ReadTarget = Pick<SessionSummary, 'id' | 'contentRevision' | 'readState'>

function TranslateIcon(props: { className?: string }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" className={props.className}>
            <path d="m5 8 6 6" />
            <path d="m4 14 6-6 2-3" />
            <path d="M2 5h12" />
            <path d="M7 2h1" />
            <path d="m22 22-5-10-5 10" />
            <path d="M14 18h6" />
        </svg>
    )
}

function ReadAction({ session, className, onClose }: { session: ReadTarget; className: string; onClose: () => void }) {
    const { t } = useTranslation()
    useSessionLastSeenVersion()
    const unread = sessionNeedsReadAction(session)
    const manual = getSessionManualUnreadAt(session.id, session.readState) !== null
    const actions = useRef(new Set<HTMLButtonElement>())
    const restoreFocus = useRef(false)
    const actionRef = useCallback((button: HTMLButtonElement | null) => {
        if (!button) return
        actions.current.add(button)
        return () => {
            if (document.activeElement === button) restoreFocus.current = true
            actions.current.delete(button)
        }
    }, [])
    useLayoutEffect(() => {
        if (restoreFocus.current && document.activeElement === document.body) {
            actions.current.values().next().value?.focus()
        }
        restoreFocus.current = false
    }, [unread, manual])
    const markUnread = () => { onClose(); markSessionUnread(session.id, session.readState) }
    const markRead = () => { onClose(); markListedSessionSeen(session) }
    return (
        <>
            {unread && <button ref={actionRef} type="button" role="menuitem" className={className} onClick={markRead}>
                <CheckIcon className="h-[18px] w-[18px] text-[var(--app-hint)]" />
                {t('session.action.markRead')}
            </button>}
            {!manual && <button ref={actionRef} type="button" role="menuitem" className={className} onClick={markUnread}>
                <UnreadIcon className="text-[var(--app-hint)]" />
                {t('session.action.markUnread')}
            </button>}
        </>
    )
}

export type SessionActionMenuLinkedPr = {
    /** Chip glyph (emoji / `PR` / `?`) — leading the status explanation. */
    glyph: string
    /** Status line without glyph: `owner/repo#N · status · …` */
    detail: string
    href: string
}

type SessionActionMenuProps = {
    isOpen: boolean
    onClose: () => void
    sessionId: string
    sessionTitle: string
    sessionActive: boolean
    sessionLifecycleState?: string
    onRename: () => void
    onLinkPr?: () => void
    /** When linked, shown at the top of the long-press / more menu. */
    linkedPr?: SessionActionMenuLinkedPr | null
    sessionPinned?: boolean
    sessionGroupPinned?: boolean
    onToggleGroupPin?: () => void
    sessionGlobalPinned?: boolean
    onSetPinMode?: (mode: 'none' | 'project' | 'global') => void
    currentContext?: SessionContextId
    onSetContext?: (context: SessionContextId | null) => void
    onExport?: () => void
    sessionMuted?: boolean
    onSetMuted?: (muted: boolean) => void
    agentCloseProtected?: boolean
    onSetAgentCloseProtected?: (protectedFromAgent: boolean) => void
    onMarkUnread?: () => void
    readTarget?: ReadTarget
    onToggleTranslateInput?: () => void
    translateInputEnabled?: boolean
    onProjectReview?: () => void
    onForkSession?: () => void
    forkDisabledReason?: string
    /** #1717: present only when the session currently reads as blocked. */
    onMarkUnblocked?: () => void
    onSyncCodex?: () => void
    onSyncPi?: () => void
    externalReviewUrl?: string | null
    codeOpenUrl?: string | null
    hideCodeOnDesktop?: boolean
    createExternalReviewUrl?: string | null
    onContinueInFolder?: () => void
    onRestart?: () => void
    onPark?: () => void
    parkDisabledReason?: string
    onArchive: () => void
    onReopen?: () => void
    reopenDisabledReason?: string
    /** Soft-fail tip when reopen is allowed but chat-store probe could not verify. */
    reopenHint?: string
    onDelete: () => void
    anchorPoint: { x: number; y: number }
    menuId?: string
}

function UnreadIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            className={props.className}
        >
            <circle cx="12" cy="12" r="4" fill="currentColor" />
        </svg>
    )
}

function PinIcon(props: { className?: string; filled?: boolean }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
            fill={props.filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" className={props.className}>
            <path d="M12 17v5" />
            <path d="M5 17h14" />
            <path d="M7 4V2h10v2l-2 5v4l2 2H7l2-2V9Z" />
        </svg>
    )
}

function ContinueInFolderIcon(props: { className?: string }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
            className={props.className}>
            <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
            <path d="m9 13 2 2 4-4" />
        </svg>
    )
}

function SyncIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
            <path d="M21 3v5h-5" />
            <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
            <path d="M3 21v-5h5" />
        </svg>
    )
}

function TrashIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <path d="M3 6h18" />
            <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
            <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
            <line x1="10" x2="10" y1="11" y2="17" />
            <line x1="14" x2="14" y1="11" y2="17" />
        </svg>
    )
}

function TagIcon(props: { className?: string }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" className={props.className}>
            <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />
            <circle cx="7.5" cy="7.5" r=".5" fill="currentColor" />
        </svg>
    )
}

function ChevronRightIcon(props: { className?: string }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" className={props.className}>
            <path d="m9 18 6-6-6-6" />
        </svg>
    )
}

function CheckIcon(props: { className?: string }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" className={props.className}>
            <path d="M20 6 9 17l-5-5" />
        </svg>
    )
}

function NoContextIcon(props: { className?: string }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" className={props.className}>
            <circle cx="12" cy="12" r="10" />
            <path d="m4.9 4.9 14.2 14.2" />
        </svg>
    )
}

function OpenWindowIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <rect x="3" y="7" width="13" height="13" rx="2" />
            <rect x="8" y="3" width="13" height="13" rx="2" fill="var(--app-bg)" />
        </svg>
    )
}

export function SessionActionMenu(props: SessionActionMenuProps) {
    const { t } = useTranslation()
    const { haptic, isTelegram } = usePlatform()
    const {
        isOpen,
        onClose,
        sessionId,
        sessionTitle,
        sessionActive,
        sessionLifecycleState,
        onRename,
        sessionGroupPinned = false,
        onToggleGroupPin,
        onLinkPr,
        linkedPr,
        sessionPinned = false,
        sessionGlobalPinned = false,
        onSetPinMode,
        currentContext,
        onSetContext,
        sessionMuted = false,
        onSetMuted,
        agentCloseProtected = false,
        onSetAgentCloseProtected,
        onMarkUnread,
        readTarget,
        onToggleTranslateInput,
        translateInputEnabled,
        onForkSession,
        forkDisabledReason,
        onMarkUnblocked,
        onSyncCodex,
        onSyncPi,
        externalReviewUrl,
        codeOpenUrl,
        hideCodeOnDesktop = false,
        createExternalReviewUrl,
        onContinueInFolder,
        onRestart,
        onPark,
        parkDisabledReason,
        onArchive,
        onReopen,
        reopenDisabledReason,
        reopenHint,
        onDelete,
        anchorPoint,
        menuId
    } = props
    const { menuRef, menuStyle } = useAnchoredMenu({ isOpen, onClose, anchorPoint })
    const internalId = useId()
    const resolvedMenuId = menuId ?? `session-action-menu-${internalId}`
    const headingId = `${resolvedMenuId}-heading`

    // Context flyout: opens on hover or click next to the Context item.
    const [contextOpen, setContextOpen] = useState(false)
    const [contextSubmenuStyle, setContextSubmenuStyle] = useState<CSSProperties>({})
    const contextCloseTimer = useRef<number | null>(null)
    const contextItemRef = useRef<HTMLButtonElement | null>(null)
    const contextSubmenuRef = useRef<HTMLDivElement | null>(null)

    useEffect(() => {
        if (isOpen) return
        setContextOpen(false)
        if (contextCloseTimer.current !== null) {
            window.clearTimeout(contextCloseTimer.current)
            contextCloseTimer.current = null
        }
    }, [isOpen])

    // Keep the flyout inside the viewport: prefer the menu's outer right
    // edge, fall back to the left side of the menu, and on narrow screens
    // clamp it back inside so it stays visible even if it overlaps the menu.
    useLayoutEffect(() => {
        if (!contextOpen) return
        const item = contextItemRef.current
        const submenu = contextSubmenuRef.current
        if (!item || !submenu) return
        const itemRect = item.getBoundingClientRect()
        const submenuRect = submenu.getBoundingClientRect()
        const padding = 8
        // The wrapper ends inside the menu's border (1px) and padding (4px),
        // so a 4px gap would leave the flyout overlapping the menu edge; 5px
        // puts it flush with the menu's outer right border.
        const submenuGap = 5

        let viewportLeft = itemRect.right + submenuGap
        if (viewportLeft + submenuRect.width > window.innerWidth - padding) {
            viewportLeft = itemRect.left - submenuGap - submenuRect.width
        }
        viewportLeft = Math.max(viewportLeft, padding)

        let top = itemRect.top
        if (top + submenuRect.height > window.innerHeight - padding) {
            top = window.innerHeight - padding - submenuRect.height
        }

        setContextSubmenuStyle({
            left: `${viewportLeft - itemRect.left}px`,
            right: 'auto',
            top: `${Math.max(top, padding) - itemRect.top}px`,
        })
    }, [contextOpen])

    const clearContextCloseTimer = () => {
        if (contextCloseTimer.current !== null) {
            window.clearTimeout(contextCloseTimer.current)
            contextCloseTimer.current = null
        }
    }

    const openContextSubmenu = () => {
        clearContextCloseTimer()
        setContextOpen(true)
    }

    const scheduleContextSubmenuClose = () => {
        clearContextCloseTimer()
        contextCloseTimer.current = window.setTimeout(() => setContextOpen(false), 150)
    }

    const closeContextSubmenu = (refocusTrigger: boolean) => {
        clearContextCloseTimer()
        setContextOpen(false)
        if (refocusTrigger) contextItemRef.current?.focus()
    }

    const handleContextSelect = (context: SessionContextId | null) => {
        onClose()
        onSetContext?.(context)
    }

    const handleContextOptionKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
        if (event.key === 'Escape' || event.key === 'ArrowLeft') {
            event.preventDefault()
            event.stopPropagation()
            closeContextSubmenu(true)
        }
    }

    const handleRename = () => {
        onClose()
        onRename()
    }

    const handleLinkPr = () => {
        onClose()
        onLinkPr?.()
    }

    const handleCopyReference = async () => {
        onClose()
        try {
            await safeCopyToClipboard(buildSessionReferenceText(sessionTitle, sessionId))
            haptic.notification('success')
        } catch {
            haptic.notification('error')
        }
    }

    const handleSetPinMode = (mode: 'none' | 'project' | 'global') => {
        onClose()
        onSetPinMode?.(mode)
    }

    const handleArchive = () => {
        onClose()
        onArchive()
    }

    const handlePark = () => {
        onClose()
        onPark?.()
    }

    const handleRestart = () => {
        onClose()
        onRestart?.()
    }

    const handleReopen = () => {
        onClose()
        onReopen?.()
    }

    const handleMarkUnread = () => {
        onClose()
        onMarkUnread?.()
    }

    const handleForkSession = () => {
        onClose()
        onForkSession?.()
    }

    const handleMarkUnblocked = () => {
        onClose()
        onMarkUnblocked?.()
    }

    const handleSyncCodex = () => {
        onClose()
        onSyncCodex?.()
    }

    const handleSyncPi = () => {
        onClose()
        onSyncPi?.()
    }

    const handleContinueInFolder = () => {
        onClose()
        onContinueInFolder?.()
    }

    const handleDelete = () => {
        onClose()
        onDelete()
    }

    if (!isOpen) return null

    // The left text inset includes the icon and gap; mirror it on the right so
    // the text-to-border distance is symmetric without counting the icon twice.
    const baseItemClassName = ACTION_MENU_ITEM_CLASS

    // The Context trigger hugs its current value and chevron to the right
    // edge, so it uses a tight pr-2 instead of the mirrored text inset.
    const contextTriggerClassName =
        'flex w-full items-center gap-3 rounded-md py-2 pl-3 pr-2 text-left text-base transition-colors hover:bg-[var(--app-subtle-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)]'

    const linkedPrHeadingId = `${resolvedMenuId}-linked-pr`

    return (
        <div
            ref={menuRef}
            className={ACTION_MENU_CLASS}
            data-session-id={sessionId}
            style={menuStyle}
            onKeyDown={event => {
                if ((event.target as HTMLElement).getAttribute('role') === 'menuitemradio') return
                if (event.key === 'Tab') { onClose(); return }
                const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(':is([role="menuitem"], [role="menuitemcheckbox"]):not([disabled]):not([aria-disabled="true"])') ?? [])
                const current = items.indexOf(document.activeElement as HTMLElement)
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
                    : event.key === 'ArrowDown' ? (current + 1) % items.length
                    : event.key === 'ArrowUp' ? (current + items.length - 1) % items.length : -1
                if (next >= 0) {
                    event.preventDefault()
                    event.stopPropagation()
                    items[next]?.focus()
                    items[next]?.scrollIntoView({ block: 'nearest' })
                }
            }}
        >
            {linkedPr ? (
                <div
                    id={linkedPrHeadingId}
                    className="border-b border-[var(--app-border)] px-3 py-2"
                    data-testid="session-action-menu-linked-pr"
                >
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--app-hint)]">
                        {t('session.menu.linkedPr')}
                    </div>
                    <a
                        href={linkedPr.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 flex items-start gap-2 whitespace-normal text-sm font-medium leading-snug text-[var(--app-link)] hover:underline"
                        onClick={onClose}
                    >
                        <span className="shrink-0 text-base leading-snug" aria-hidden="true">
                            {linkedPr.glyph}
                        </span>
                        <span className="min-w-0">{linkedPr.detail}</span>
                    </a>
                </div>
            ) : null}
            <div
                id={headingId}
                className={ACTION_MENU_HEADING_CLASS}
            >
                {t('session.more')}
            </div>
            {onSetContext ? (
                <div
                    className="relative"
                    onPointerEnter={(event) => {
                        // Touch taps synthesize a mouse enter right before the
                        // click, which would instantly re-close the flyout;
                        // only react to real hovering pointers.
                        if (event.pointerType === 'mouse' || event.pointerType === 'pen') {
                            openContextSubmenu()
                        }
                    }}
                    onPointerLeave={(event) => {
                        if (event.pointerType === 'mouse' || event.pointerType === 'pen') {
                            scheduleContextSubmenuClose()
                        }
                    }}
                >
                    <button
                        ref={contextItemRef}
                        type="button"
                        role="menuitem"
                        aria-haspopup="menu"
                        aria-expanded={contextOpen}
                        className={contextTriggerClassName}
                        onClick={() => {
                            if (contextOpen) {
                                closeContextSubmenu(false)
                            } else {
                                openContextSubmenu()
                            }
                        }}
                        onKeyDown={(event) => {
                            if (event.key === 'ArrowRight' && !contextOpen) {
                                event.preventDefault()
                                openContextSubmenu()
                                const firstOption = contextSubmenuRef.current?.querySelector<HTMLElement>(
                                    '[role="menuitemradio"]'
                                )
                                firstOption?.focus()
                            }
                        }}
                    >
                        <TagIcon className="text-[var(--app-hint)]" />
                        {t('sessions.context.setLabel')}
                        <span className="ml-auto flex items-center gap-1.5 text-[var(--app-hint)]">
                            {currentContext && currentContext !== 'all' ? (
                                <>
                                    <span aria-hidden="true">
                                        {SESSION_CONTEXTS.find((ctx) => ctx.id === currentContext)?.icon}
                                    </span>
                                    {t(`sessions.context.${currentContext}`)}
                                </>
                            ) : (
                                t('sessions.context.none')
                            )}
                            <ChevronRightIcon />
                        </span>
                    </button>
                    {contextOpen ? (
                        <div
                            ref={contextSubmenuRef}
                            role="menu"
                            aria-label={t('sessions.context.setLabel')}
                            className="absolute left-full top-0 z-50 w-max min-w-40 app-select-menu animate-menu-pop"
                            style={contextSubmenuStyle}
                        >
                            <button
                                type="button"
                                role="menuitemradio"
                                aria-checked={!currentContext || currentContext === 'all'}
                                className="app-select-item"
                                onClick={() => handleContextSelect(null)}
                                onKeyDown={handleContextOptionKeyDown}
                            >
                                <NoContextIcon className="text-[var(--app-hint)]" />
                                {t('sessions.context.none')}
                                {!currentContext || currentContext === 'all' ? (
                                    <CheckIcon className="ml-auto text-[var(--app-link)]" />
                                ) : null}
                            </button>
                            {SESSION_CONTEXTS.filter((ctx) => ctx.id !== 'all').map((ctx) => {
                                const isCurrent = currentContext === ctx.id
                                return (
                                    <button
                                        key={ctx.id}
                                        type="button"
                                        role="menuitemradio"
                                        aria-checked={isCurrent}
                                        className="app-select-item"
                                        onClick={() => handleContextSelect(ctx.id)}
                                        onKeyDown={handleContextOptionKeyDown}
                                    >
                                        <span
                                            aria-hidden="true"
                                            className="flex w-[18px] justify-center text-base leading-none"
                                        >
                                            {ctx.icon}
                                        </span>
                                        {t(ctx.labelKey)}
                                        {isCurrent ? <CheckIcon className="ml-auto text-[var(--app-link)]" /> : null}
                                    </button>
                                )
                            })}
                        </div>
                    ) : null}
                </div>
            ) : null}
            <div
                id={resolvedMenuId}
                role="menu"
                aria-labelledby={headingId}
                className="flex max-h-[calc(100dvh-8rem)] flex-col gap-1 overflow-y-auto overscroll-contain"
            >
                {codeOpenUrl ? (
                    <a
                        href={codeOpenUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        role="menuitem"
                        className={`${baseItemClassName} ${hideCodeOnDesktop ? 'sm:hidden' : ''} hover:bg-[var(--app-subtle-bg)]`}
                        onClick={onClose}
                    >
                        <CodeIcon className="h-[18px] w-[18px] text-[var(--app-hint)]" />
                        {t('session.action.openCode')}
                    </a>
                ) : null}

                {externalReviewUrl ? (
                    <a
                        href={externalReviewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        role="menuitem"
                        className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                        onClick={onClose}
                    >
                        <ReviewIcon url={externalReviewUrl} className="h-[18px] w-[18px] text-[var(--app-hint)]" />
                        {t('session.action.openExternalReview')}
                    </a>
                ) : createExternalReviewUrl ? (
                    <a
                        href={createExternalReviewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        role="menuitem"
                        className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                        onClick={onClose}
                    >
                        <ReviewIcon url={createExternalReviewUrl} className="h-[18px] w-[18px] text-[var(--app-hint)]" />
                        {t('session.action.createExternalReview')}
                    </a>
                ) : null}

                <button
                    type="button"
                    role="menuitem"
                    className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                    onClick={handleRename}
                >
                    <EditIcon className="text-[var(--app-hint)]" />
                    {t('session.action.rename')}
                </button>

                {onLinkPr ? (
                    <button
                        type="button"
                        role="menuitem"
                        className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                        onClick={handleLinkPr}
                    >
                        <EditIcon className="text-[var(--app-hint)]" />
                        {t('session.menu.linkPr')}
                    </button>
                ) : null}

                <button
                    type="button"
                    role="menuitem"
                    className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                    onClick={() => void handleCopyReference()}
                >
                    <CopyIcon className="h-[18px] w-[18px] text-[var(--app-hint)]" />
                    {t('session.action.copyReference')}
                </button>

                {props.onProjectReview ? (
                    <button
                        type="button"
                        role="menuitem"
                        className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                        onClick={() => { onClose(); props.onProjectReview?.() }}
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                            strokeLinecap="round" strokeLinejoin="round" className="size-[18px] text-[var(--app-hint)]">
                            <circle cx="12" cy="5" r="3" />
                            <path d="M12 8v4M5 16v-4h14v4M12 12v4" />
                            {[5, 12, 19].map(x => <circle key={x} cx={x} cy="18.5" r="2.5" />)}
                        </svg>
                        {t('review.title')}
                    </button>
                ) : null}

                {onContinueInFolder ? (
                    <button
                        type="button"
                        role="menuitem"
                        className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                        onClick={handleContinueInFolder}
                    >
                        <ContinueInFolderIcon className="text-[var(--app-hint)]" />
                        {t('session.action.continueInFolder')}
                    </button>
                ) : null}

                {onForkSession || forkDisabledReason ? (
                    <HoverTooltip
                        id={`${resolvedMenuId}-fork-tooltip`}
                        className="w-full [&>span:first-child]:w-full"
                        align="start"
                        revealOnParentFocusClass="group-focus-within:opacity-100 group-focus-within:visible"
                        target={(
                            <button
                                type="button"
                                role="menuitem"
                                aria-disabled={forkDisabledReason ? true : undefined}
                                aria-describedby={forkDisabledReason ? `${resolvedMenuId}-fork-tooltip` : undefined}
                                className={`${baseItemClassName} ${forkDisabledReason
                                    ? 'cursor-not-allowed opacity-50'
                                    : 'hover:bg-[var(--app-subtle-bg)]'}`}
                                onClick={forkDisabledReason ? undefined : handleForkSession}
                            >
                                <ForkIcon className="h-[18px] w-[18px] text-[var(--app-hint)]" />
                                {t('session.action.fork')}
                            </button>
                        )}
                    >
                        {forkDisabledReason ?? t('session.action.fork')}
                    </HoverTooltip>
                ) : null}

                {!isTelegram ? (
                    <a
                        href={buildSessionWindowPath(sessionId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        role="menuitem"
                        className={`${baseItemClassName} hidden split:flex hover:bg-[var(--app-subtle-bg)]`}
                        onClick={onClose}
                    >
                        <OpenWindowIcon className="text-[var(--app-hint)]" />
                        {t('session.action.openSeparateWindow')}
                    </a>
                ) : null}

                {onMarkUnblocked ? (
                    <button
                        type="button"
                        role="menuitem"
                        data-testid="session-action-mark-unblocked"
                        className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                        onClick={handleMarkUnblocked}
                    >
                        <span
                            aria-hidden="true"
                            className="inline-flex h-[18px] w-[18px] items-center justify-center text-[var(--app-badge-warning-text)]"
                        >
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5">
                                <path d="M4 21V4h13l-2 4 2 4H4" />
                            </svg>
                        </span>
                        {t('session.action.markUnblocked')}
                    </button>
                ) : null}

                {onSetMuted ? (
                    <button type="button" role="menuitem" className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                        onClick={() => { onSetMuted(!sessionMuted); onClose() }}>
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[var(--app-hint)]" aria-hidden="true">
                            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
                            {sessionMuted ? <path d="M3 3l18 18" /> : null}
                        </svg>
                        {t(sessionMuted ? 'session.action.unmute' : 'session.action.mute')}
                    </button>
                ) : null}

                {onSetAgentCloseProtected ? (
                    <button type="button" role="menuitemcheckbox" aria-checked={agentCloseProtected}
                        className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                        onClick={() => { onClose(); onSetAgentCloseProtected(!agentCloseProtected) }}>
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                            className={agentCloseProtected ? 'text-[var(--app-link)]' : 'text-[var(--app-hint)]'} aria-hidden="true">
                            <rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0" />
                            {agentCloseProtected ? <path d="m9 15 2 2 4-4M16 7v3" /> : null}
                        </svg>
                        {t('session.action.agentCloseProtection')}
                    </button>
                ) : null}

                {!sessionMuted && readTarget ? <ReadAction session={readTarget} className={ACTION_MENU_ITEM_CLASS} onClose={onClose} /> : null}
                {onToggleTranslateInput ? (
                    <button type="button" role="menuitem" className={ACTION_MENU_ITEM_CLASS} onClick={() => { onClose(); onToggleTranslateInput() }}>
                        <TranslateIcon className="text-[var(--app-hint)]" />
                        {t(translateInputEnabled ? 'session.action.translateInputOff' : 'session.action.translateInputOn')}
                    </button>
                ) : null}
                {!readTarget && !sessionActive && !sessionMuted && onMarkUnread ? (
                    <button
                        type="button"
                        role="menuitem"
                        className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                        onClick={handleMarkUnread}
                    >
                        <UnreadIcon className="text-[var(--app-hint)]" />
                        {t('session.action.markUnread')}
                    </button>
                ) : null}

                {onToggleGroupPin ? <button type="button" role="menuitem"
                    className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                    onClick={() => { onClose(); onToggleGroupPin() }}>
                    <PinIcon filled={sessionGroupPinned} className="text-[var(--app-hint)]" />
                    {t(sessionGroupPinned ? 'session.action.unpinGroup' : 'session.action.pinGroup')}
                </button> : null}

                {onSetPinMode ? (
                    <>
                        <button
                            type="button"
                            role="menuitem"
                            className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                            onClick={() => handleSetPinMode(sessionGlobalPinned ? 'none' : 'global')}
                        >
                            <PinIcon filled={sessionGlobalPinned} className="text-[var(--app-hint)]" />
                            {t(sessionGlobalPinned ? 'session.action.unpinGlobal' : 'session.action.pinGlobal')}
                        </button>
                    </>
                ) : null}

                {onSyncCodex ? (
                    <button
                        type="button"
                        role="menuitem"
                        className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                        onClick={handleSyncCodex}
                    >
                        <SyncIcon className="text-[var(--app-hint)]" />
                        {t('session.action.syncCodex')}
                    </button>
                ) : null}

                {onSyncPi ? (
                    <button
                        type="button"
                        role="menuitem"
                        className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                        onClick={handleSyncPi}
                    >
                        <SyncIcon className="text-[var(--app-hint)]" />
                        {t('session.action.syncPi')}
                    </button>
                ) : null}

                {sessionActive ? (
                    <>
                        {onRestart ? (
                            <button
                                type="button"
                                role="menuitem"
                                className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)]`}
                                onClick={handleRestart}
                            >
                                <ReopenIcon className="text-[var(--app-hint)]" />
                                {t('session.action.restart')}
                            </button>
                        ) : null}
                        {onPark ? (
                            <button
                                type="button"
                                role="menuitem"
                                disabled={Boolean(parkDisabledReason)}
                                title={parkDisabledReason}
                                className={`${baseItemClassName} hover:bg-[var(--app-subtle-bg)] disabled:opacity-50`}
                                onClick={handlePark}
                            >
                                <StopIcon className="shrink-0 text-[var(--app-hint)]" />
                                <span>{t('session.action.park')}{parkDisabledReason ? <span className="mt-0.5 block max-w-64 whitespace-normal text-xs font-normal text-[var(--app-hint)]">{parkDisabledReason}</span> : null}</span>
                            </button>
                        ) : null}
                    </>
                ) : (
                    <>
                        {onReopen || reopenDisabledReason || reopenHint ? (
                            <>
                                <button
                                    type="button"
                                    role="menuitem"
                                    aria-disabled={reopenDisabledReason ? true : undefined}
                                    aria-describedby={reopenDisabledReason || reopenHint ? `${resolvedMenuId}-reopen-hint` : undefined}
                                    className={`${baseItemClassName} ${reopenDisabledReason
                                        ? 'cursor-not-allowed opacity-50'
                                        : 'hover:bg-[var(--app-subtle-bg)]'}`}
                                    onClick={reopenDisabledReason ? undefined : handleReopen}
                                >
                                    <ReopenIcon className="text-[var(--app-hint)]" />
                                    {t('session.action.reopen')}
                                </button>
                                {reopenDisabledReason || reopenHint ? (
                                    <p id={`${resolvedMenuId}-reopen-hint`} className="max-w-72 px-3 pb-2 text-sm leading-snug text-[var(--app-hint)]">
                                        {reopenDisabledReason ?? reopenHint}
                                    </p>
                                ) : null}
                            </>
                        ) : null}
                    </>
                )}
                {sessionActive || isLiveLifecycleState(sessionLifecycleState) || isParkedLifecycleState(sessionLifecycleState) ? (
                    <button
                        type="button"
                        role="menuitem"
                        className={`${baseItemClassName} text-red-500 hover:bg-red-500/10`}
                        onClick={handleArchive}
                    >
                        <StopIcon className="text-red-500" />
                        {t('session.action.archive')}
                    </button>
                ) : null}
                <button
                    type="button"
                    role="menuitem"
                    className={`${baseItemClassName} text-red-500 hover:bg-red-500/10`}
                    onClick={handleDelete}
                >
                    <TrashIcon className="text-red-500" />
                    {t('session.action.delete')}
                </button>
            </div>
        </div>
    )
}
