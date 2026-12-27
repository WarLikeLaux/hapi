import { useChatShortcuts } from '@/hooks/useChatShortcuts'
import { isChatShortcutEvent, isGlobalChatShortcutInScope, matchesChatShortcut, matchesSessionSearchShortcut } from '@/lib/chatShortcuts'
import { getSessionShortcutTarget, type SessionShortcutTarget } from '@/lib/sessionShortcutNavigation'
import { useSessionGroups } from '@/hooks/queries/useSessionGroups'
import { SessionGroupWorkspace } from '@/components/SessionGroups'
import { CREATABLE_AGENT_FLAVORS, SESSION_LIFECYCLE_PARKED, toSessionSummary, type SessionGroup, type UpdateSessionGroup } from '@hapi/protocol'
import type { AgentType } from '@/components/NewSession/types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
    Outlet,
    createRootRoute,
    createRoute,
    createRouter,
    redirect,
    useLocation,
    useMatchRoute,
    useNavigate,
    useParams,
    useRouter,
    useSearch,
} from '@tanstack/react-router'
import { getScrollRestorationKey } from '@/lib/scrollRestorationKey'
import {
    getSessionListSelectionNavigation,
    isSessionSidebarHidden,
    PRESERVE_SESSION_SIDEBAR_SCROLL,
    shouldShowSessionSidebar,
} from '@/lib/sessionNavigation'
import { App } from '@/App'
import { SessionChat } from '@/components/SessionChat'
import { EmptyChat } from '@/components/EmptyChat'
import { useCloseChatOnEscape } from '@/hooks/useCloseChatOnEscape'
import { QuotaLimitsModal } from '@/components/QuotaLimitsModal'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SessionList } from '@/components/SessionList'
import { ManagerNavigation } from '@/components/NewSession/ManagerNavigation'
import { SessionComposer as NewSession } from '@/components/NewSession/SessionComposer'
import { SidebarShowButton } from '@/components/SidebarToggle'
import { WorkspaceBrowser } from '@/components/WorkspaceBrowser'
import { LoadingState } from '@/components/LoadingState'
import { useAppContext } from '@/lib/app-context'
import { useAppGoBack } from '@/hooks/useAppGoBack'
import { useNewSessionNavigation } from '@/hooks/useNewSessionNavigation'
import { isTelegramApp } from '@/hooks/useTelegram'
import { useSidebarResize } from '@/hooks/useSidebarResize'
import {
    SESSION_FILES_PANEL_QUERY,
    SESSION_FILES_PANEL_RESIZE,
    SessionFilesPanelProvider,
    useSessionFilesPanelAvailable,
} from '@/components/SessionFilesPanel'
import { useMessages } from '@/hooks/queries/useMessages'
import { useProjectPreferences } from '@/hooks/useProjectPreferences'
import { useMachines } from '@/hooks/queries/useMachines'
import { useMachineLabels } from '@/hooks/useMachineLabels'
import { useMentionInactiveCollapsed } from '@/hooks/useMentionInactiveCollapsed'
import { useSession } from '@/hooks/queries/useSession'
import { useCursorChatStoreStatus } from '@/hooks/queries/useCursorChatStoreStatus'
import { useSessions } from '@/hooks/queries/useSessions'
import { useSlashCommands } from '@/hooks/queries/useSlashCommands'
import { useSkills } from '@/hooks/queries/useSkills'
import { buildSessionMentionSuggestions } from '@/lib/sessionMentionSuggestions'
import { createDeferredSuggestions } from '@/lib/deferredSuggestions'
import type { Suggestion, SuggestionRequestContext } from '@/hooks/useActiveSuggestions'
import { useSendMessage, type SendErrorInfo } from '@/hooks/mutations/useSendMessage'
import type { ComposerSendError } from '@/components/AssistantChat/HappyComposer'
import { ApiError } from '@/api/client'
import type { MessageDeliveryMode } from '@hapi/protocol'
import { queryKeys } from '@/lib/query-keys'
import { useAddToast } from '@/lib/toast-context'
import { useTranslation } from '@/lib/use-translation'
import { seedMessageWindowFromSession, syncTailMessages } from '@/lib/message-window-store'
import { clearDraftsAfterSend } from '@/lib/clearDraftsAfterSend'
import { transferComposerDraftThenNavigate } from '@/lib/composer-draft-transfer'
import { getDraftAttachments } from '@/lib/composer-attachment-drafts'
import { refreshSessionDetailPreservingActive } from '@/lib/session-detail-optimistic'
import { inactiveSessionCanResume, resolveCursorReopenGate } from '@/lib/sessionResume'
import { isOnSessionPage, resolveVoiceSession } from '@/lib/dictationSend'
import { observeSessionReadStates } from '@/lib/sessionLastSeen'
import { useDocumentVisibility } from '@/hooks/useDocumentVisibility'
import { useGroupSessionCloseNavigation } from '@/hooks/useGroupSessionCloseNavigation'
import { usePendingSessionParks, usePendingSessionStops } from '@/hooks/mutations/useSessionActions'
import { getGroupEntrySession, rememberGroupSession } from '@/lib/sessionGroupSelection'
import { clearCodexImportedSession } from '@/lib/codexImportedSessions'
import { getMergedSessionRedirectId, getSupersedingSessionId, prepareFollowSupersedingSession, shouldFollowSupersedingSession } from '@/routes/sessions/followSupersedingSession'
import { migrateSuppressedSendError } from '@/lib/suppressed-send-error'
import { useConsumedMessageTarget } from '@/lib/useConsumedMessageTarget'
import { normalizeMessageSearchTarget } from '@/lib/messageSearchTarget'
import { buildFileMentionSearchQuery } from '@/lib/file-search-query'
import FilesPage from '@/routes/sessions/files'
import FilePage from '@/routes/sessions/file'
import TerminalPage from '@/routes/sessions/terminal'
import SettingsLayout from '@/routes/settings/layout'
import SettingsHubPage from '@/routes/settings'
import SettingsGeneralPage from '@/routes/settings/general'
import SettingsDisplayPage from '@/routes/settings/display'
import SettingsDebugPage from '@/routes/settings/debug'
import SettingsChatPage from '@/routes/settings/chat'
import SettingsShortcutsPage from '@/routes/settings/shortcuts'
import SettingsVoicePage from '@/routes/settings/voice'
import SettingsVoiceVoicesPage from '@/routes/settings/voice-voices'
import SettingsVoiceAdvancedPage from '@/routes/settings/voice-advanced'
import SettingsGithubPage from '@/routes/settings/github'
import SettingsMachinesPage from '@/routes/settings/machines'
import SettingsAboutPage, { prepareAbout, type UpdateResult } from '@/routes/settings/about'
import SettingsStoragePage from '@/routes/settings/storage'
import SettingsUsagePage from '@/routes/settings/usage'
import SettingsLimitsPage from '@/routes/settings/limits'
import SharePage from '@/routes/share'
import { ChatConversationPage, ChatsIndexPage, ChatsPage, SessionChatConversationPage } from '@/routes/chats'
import { PrimarySectionNav } from '@/components/PrimarySectionNav'
import { retargetSharePendingTransfer, setSharePendingTransfer } from '@/lib/sharePendingState'
import { deleteShareTransfer, parseShareSearch } from '@/lib/shareTransfer'


function BackIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <polyline points="15 18 9 12 15 6" />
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

function LimitsGaugeIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <path d="m12 14 4-4" />
            <path d="M3.34 19a10 10 0 1 1 17.32 0" />
        </svg>
    )
}


function AboutIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <circle cx="12" cy="12" r="10" />
            <path d="M12 11v5" />
            <path d="M12 8h.01" />
        </svg>
    )
}

function SettingsIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
    )
}

function SessionsPage() {
    const { api, baseUrl, titleSuggestionAvailable = false, isHubConnected = true } = useAppContext()
    const navigate = useNavigate()
    const router = useRouter()
    const pathname = useLocation({ select: location => location.pathname })
    const matchRoute = useMatchRoute()
    const { t } = useTranslation()
    const addToast = useAddToast()
    const { sessions: listSessions, isLoading, error, refetch, historyDeferred, historyLoading, loadHistory } = useSessions(api)
    const pendingStops = usePendingSessionStops()
    const pendingParks = usePendingSessionParks()
    const [initializedHub, setInitializedHub] = useState<string | null>(null)
    const [limitsOpen, setLimitsOpen] = useState(false)
    const [aboutOpen, setAboutOpen] = useState(false)
    const [aboutPreparing, setAboutPreparing] = useState(false)
    const [aboutResult, setAboutResult] = useState<UpdateResult>('unavailable')
    const aboutPreparation = useRef<{ promise: Promise<UpdateResult>, startedAt: number } | null>(null)
    const prepareAboutDialog = () => {
        const preparation = { promise: prepareAbout(), startedAt: Date.now() }
        aboutPreparation.current = preparation
        return preparation.promise
    }
    useEffect(() => { void prepareAboutDialog() }, [])
    const openAbout = async () => {
        if (aboutPreparing) return
        setAboutPreparing(true)
        const prepared = aboutPreparation.current
        const result = await (prepared && Date.now() - prepared.startedAt < 30_000 ? prepared.promise : prepareAboutDialog())
        setAboutResult(result)
        setAboutPreparing(false)
        setAboutOpen(true)
    }
    const changeAboutOpen = (open: boolean) => {
        setAboutOpen(open)
        if (!open) void prepareAboutDialog()
    }
    const groupState = useSessionGroups(api)
    const groupRoute = matchRoute({ to: '/sessions/groups/$groupId', fuzzy: true })
    const sessionSearch = useSearch({ strict: false })
    const sidebarIsHidden = isSessionSidebarHidden(sessionSearch)
    const creationGroupId = pathname === '/sessions/new' ? sessionSearch.groupId : undefined
    const sessionMatch = matchRoute({ to: '/sessions/$sessionId', fuzzy: true })
    const selectedSessionId = !groupRoute && sessionMatch && sessionMatch.sessionId !== 'new' ? sessionMatch.sessionId : null
    const selectedIsStopping = selectedSessionId !== null && pendingStops.has(selectedSessionId)
    const detailId = historyDeferred && !listSessions.some(session => session.id === selectedSessionId) ? selectedSessionId : null
    const { session: selectedDetail } = useSession(api, detailId)
    const sessions = useMemo(() => {
        const available = selectedDetail ? [...listSessions, toSessionSummary(selectedDetail)] : listSessions
        return pendingStops.size ? available.filter(session => !pendingStops.has(session.id)) : available
    }, [listSessions, selectedDetail, pendingStops])
    // Keep detail and SSE state authoritative while projecting the new sidebar placement.
    const sidebarSessions = useMemo(() => pendingParks.size ? sessions.map(session => pendingParks.has(session.id) ? {
        ...session,
        active: false,
        metadata: { ...session.metadata, path: session.metadata?.path ?? '', lifecycleState: SESSION_LIFECYCLE_PARKED },
    } : session) : sessions, [sessions, pendingParks])
    const groupedIds = useMemo(() => new Set(groupState.groups.flatMap(g => [
        ...g.members.map(m => m.sessionId), ...(g.closedChats ?? []).map(chat => chat.sessionId),
    ])), [groupState.groups])
    const groupedSessions = useMemo(() => sidebarSessions.filter(s => groupedIds.has(s.id)), [sidebarSessions, groupedIds])
    const standaloneSessions = useMemo(() => sidebarSessions.filter(s => !groupedIds.has(s.id)), [sidebarSessions, groupedIds])
    const updateGroup = async (group: SessionGroup, patch: UpdateSessionGroup) => {
        try {
            await groupState.mutation.mutateAsync({ id: group.id, patch })
            return true
        } catch { return false /* rendered in workspace */ }
    }
    const openGroup = (group: SessionGroup) => {
        navigate({ to: '/sessions/groups/$groupId', params: { groupId: group.id }, ...PRESERVE_SESSION_SIDEBAR_SCROLL })
    }
    const { machines, machineOrder, listState, refetch: refetchMachines } = useMachines(api, true)
    const handleRefresh = useCallback(() => {
        return (async () => {
            try {
                void refetchMachines()
                await refetch()
                await groupState.query.refetch()
            } catch (error) {
                addToast({
                    title: t('sessions.refresh.failed.title'),
                    body: error instanceof Error ? error.message : t('dialog.error.default'),
                    sessionId: '',
                    url: ''
                })
            }
        })()
    }, [addToast, refetch, refetchMachines, groupState.query.refetch, t])

    const machineLabelsById = useMachineLabels(machines)
    const machinesById = useMemo(() => {
        const byId: Record<string, typeof machines[number]> = {}
        for (const machine of machines) {
            byId[machine.id] = machine
        }
        return byId
    }, [machines])
    // Workspace browsing is opt-in per runner (`--workspace-root`); only show
    // browse affordances when at least one machine reported roots.
    const canBrowse = useMemo(
        () => machines.some(m => (m.metadata?.workspaceRoots?.length ?? 0) > 0),
        [machines]
    )
    const selectedGroup = groupState.groups.find(group => {
        if (groupRoute) return group.id === groupRoute.groupId
        if (creationGroupId) return group.id === creationGroupId
        return group.members.some(member => member.sessionId === selectedSessionId)
            || group.closedChats?.some(chat => chat.sessionId === selectedSessionId)
    })
    const selectedSession = useMemo(
        () => selectedSessionId ? sessions.find((session) => session.id === selectedSessionId) ?? null : null,
        [selectedSessionId, sessions]
    )
    const returnToGroup = useCallback((groupId: string) => {
        void navigate({ to: '/sessions/groups/$groupId', params: { groupId }, replace: true,
            ...PRESERVE_SESSION_SIDEBAR_SCROLL })
    }, [navigate])
    useEffect(() => {
        if (!selectedIsStopping) return
        const nextId = selectedGroup && !selectedGroup.closed
            ? getGroupEntrySession(baseUrl, selectedGroup, sessions)
            : null
        if (nextId) {
            void navigate({
                ...getSessionListSelectionNavigation(nextId, sidebarIsHidden ? { sidebar: 'hidden' } : undefined),
                replace: true,
            })
        } else {
            void navigate({ to: '/sessions', replace: true, ...PRESERVE_SESSION_SIDEBAR_SCROLL })
        }
    }, [baseUrl, selectedIsStopping, selectedGroup, sessions, sidebarIsHidden, navigate])
    useGroupSessionCloseNavigation({ scope: baseUrl, sessionId: selectedSessionId,
        session: selectedSession, groups: groupState.groups, onReturnToGroup: returnToGroup })
    useEffect(() => {
        if (isLoading || error) {
            return
        }
        observeSessionReadStates(sessions)
        setInitializedHub(baseUrl)
    }, [baseUrl, error, isLoading, sessions])
    const entryGroupId = groupRoute ? groupRoute.groupId : null
    useEffect(() => {
        if (!entryGroupId || !selectedGroup || initializedHub !== baseUrl || isLoading || error
            || groupState.query.isPending || groupState.query.isError) return
        const sessionId = getGroupEntrySession(baseUrl, selectedGroup, sessions)
        if (sessionId) void navigate({ ...getSessionListSelectionNavigation(sessionId), replace: true })
    }, [entryGroupId, selectedGroup, initializedHub, baseUrl, isLoading, error,
        groupState.query.isPending, groupState.query.isError, sessions, navigate])

    const isDocumentVisible = useDocumentVisibility()
    useEffect(() => {
        // Files, terminals and the new-chat form do not count as viewing a chat.
        if (!isDocumentVisible || !selectedGroup || !selectedSession
            || selectedSession.metadata?.lifecycleState === 'archived'
            || pathname !== `/sessions/${selectedSession.id}`) return
        rememberGroupSession(baseUrl, selectedGroup.id, selectedSession.id)
    }, [isDocumentVisible, selectedGroup, selectedSession, pathname, baseUrl])
    const isSessionsIndex = pathname === '/sessions' || pathname === '/sessions/'
    const closeChat = useCallback(() => { void navigate({ to: '/sessions', ...PRESERVE_SESSION_SIDEBAR_SCROLL }) }, [navigate])
    useCloseChatOnEscape(/^\/sessions\/(?:chats\/[^/]+|[^/]+)\/?$/.test(pathname) && pathname !== '/sessions/new', closeChat)
    const sidebarSearch = useLocation({ select: location => location.search })
    const [isSidebarVisible, setIsSidebarVisible] = useState(
        () => shouldShowSessionSidebar(pathname, sidebarSearch)
    )
    useEffect(() => {
        if (isSessionsIndex) {
            setIsSidebarVisible(true)
        } else if (!shouldShowSessionSidebar(pathname, sidebarSearch)) {
            setIsSidebarVisible(false)
        }
    }, [isSessionsIndex, pathname, sidebarSearch])
    const sidebarHidden = !isSidebarVisible
    const shouldShowSidebar = isSessionsIndex || isSidebarVisible
    useEffect(() => {
        // Child routes and in-session actions can navigate without carrying
        // the parent session search state. Keep the chat-focused URL explicit
        // while this layout remains hidden so reloads do not restore the rail.
        if (isSessionsIndex || !sidebarHidden) return
        const { pathname: currentPathname, search, hash, state } = router.history.location
        const searchParams = new URLSearchParams(search)
        if (searchParams.get('sidebar') === 'hidden') return
        searchParams.set('sidebar', 'hidden')
        router.history.replace(
            `${currentPathname}?${searchParams.toString()}${hash}`,
            state,
        )
    }, [isSessionsIndex, pathname, router, sidebarHidden, sidebarSearch])
    const sidebar = useSidebarResize()
    const handleSelectSession = useCallback((
        sessionId: string,
        targetMessageId?: string,
        targetMessageQuery?: string,
        pendingRequestId?: string
    ) => {
        if (pendingRequestId) {
            navigate({
                to: '/sessions/$sessionId',
                params: { sessionId },
                search: {
                    ...(isSessionSidebarHidden(sidebarSearch) ? { sidebar: 'hidden' as const } : {}),
                    pendingRequestId,
                },
                ...PRESERVE_SESSION_SIDEBAR_SCROLL,
            })
            return
        }

        // A content-search hit carries the message it matched, so the session
        // opens on that message rather than the tail.
        if (targetMessageId) {
            navigate({
                to: '/sessions/$sessionId',
                params: { sessionId },
                search: {
                    ...(isSessionSidebarHidden(sidebarSearch) ? { sidebar: 'hidden' as const } : {}),
                    messageId: targetMessageId,
                    ...(targetMessageQuery ? { messageQuery: targetMessageQuery } : {})
                },
                ...PRESERVE_SESSION_SIDEBAR_SCROLL,
            })
            return
        }
        navigate(getSessionListSelectionNavigation(
            sessionId,
            isSessionSidebarHidden(sidebarSearch) ? { sidebar: 'hidden' } : undefined,
        ))
    }, [navigate, sidebarSearch])
    const [searchRequest, setSearchRequest] = useState(0)
    const shortcuts = useChatShortcuts()
    const previousTarget = useRef<SessionShortcutTarget | null>(null)
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (!isChatShortcutEvent(event) || !isGlobalChatShortcutInScope(event)
                || document.querySelector('[role="dialog"], [role="menu"]')
                || (event.target instanceof Element && event.target.closest('.xterm'))) return
            if (matchesSessionSearchShortcut(event, shortcuts.sessionSearch)) {
                event.preventDefault()
                const list = document.querySelector<HTMLElement>('[data-testid="session-list-search"]')
                if (!list?.getClientRects().length) closeChat()
                list?.querySelector('input')?.focus()
                setSearchRequest(request => request + 1)
            } else if (matchesChatShortcut(event, shortcuts.nextUnreadSession)) {
                const target = getSessionShortcutTarget(sessions.filter(s => !s.metadata?.muted), selectedSessionId, previousTarget.current)
                if (!target) return
                event.preventDefault()
                previousTarget.current = target
                handleSelectSession(target.sessionId, undefined, undefined, target.questionId)
            }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [closeChat, handleSelectSession, selectedSessionId, sessions, shortcuts])
    const handleNewSessionInDirectory = useCallback((args: { machineId: string | null; directory: string }) => {
        navigate({
            to: '/sessions/new',
            search: args.machineId
                ? { directory: args.directory, machineId: args.machineId }
                : { directory: args.directory },
            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
        })
    }, [navigate])
    const showSidebar = useCallback(() => {
        if (!sidebarHidden) return
        setIsSidebarVisible(true)
        const { pathname: currentPathname, search, hash, state } = router.history.location
        const searchParams = new URLSearchParams(search)
        searchParams.delete('sidebar')
        const nextSearch = searchParams.toString()
        const nextHref = `${currentPathname}${nextSearch ? `?${nextSearch}` : ''}${hash}`
        router.history.replace(nextHref, state)
    }, [router, setIsSidebarVisible, sidebarHidden])

    return (
        <>
            <Dialog open={aboutOpen} onOpenChange={changeAboutOpen}>
                <DialogContent className="flex max-h-[calc(100dvh-24px)] flex-col overflow-hidden">
                    <DialogHeader>
                        <DialogTitle>{t('settings.about.title')}</DialogTitle>
                        <DialogDescription>{t('settings.about.description')}</DialogDescription>
                    </DialogHeader>
                    <div className="app-scroll-y min-h-0 overflow-y-auto">
                        <SettingsAboutPage initialUpdateResult={aboutResult} />
                    </div>
                </DialogContent>
            </Dialog>
            <QuotaLimitsModal isOpen={limitsOpen} onClose={() => setLimitsOpen(false)} />
            <div className="flex h-full min-h-0">
            <div
                // min-w-0: without it, shrink-0 toolbar icons inflate the flex
                // item's min-content past --sidebar-w and the shed never sees a
                // tight budget (#2039 desktop overflow past the split).
                className={`${shouldShowSidebar ? (isSessionsIndex ? 'flex' : 'hidden split:flex') : 'hidden'} min-w-0 w-full shrink-0 flex-col bg-[var(--app-bg)]`}
                style={{ '--sidebar-w': `${sidebar.width}px` } as React.CSSProperties}
            >
                <div className="flex min-h-0 flex-1 flex-col pt-[env(safe-area-inset-top)]">
                    {error && isHubConnected ? (
                        <div className="mx-auto w-full max-w-content px-3 py-2">
                            <div className="text-sm text-red-600">{error}</div>
                        </div>
                    ) : null}
                    <SessionList
                        key={initializedHub === baseUrl ? 'last-seen-ready' : 'last-seen-pending'}
                        sessions={groupState.query.isPending || groupState.query.isError ? [] : standaloneSessions}
                        groupedSessions={groupedSessions}
                        hasGroupRows={groupState.groups.length > 0 || groupState.query.isPending || groupState.query.isError}
                        sessionGroups={groupState.groups}
                        selectedGroupId={selectedGroup?.id}
                        onSelectGroup={openGroup}
                        onNewGroupChat={group => navigate({ to: '/sessions/new', search: { groupId: group.id } })}
                        onGroupHidden={group => { if (selectedGroup?.id === group.id) void navigate({ to: '/sessions' }) }}
                        selectedSessionId={selectedSessionId}
                        onSelect={handleSelectSession}
                        onNewSession={() => navigate({
                            to: '/sessions/new',
                            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
                        })}
                        onNewSessionInDirectory={handleNewSessionInDirectory}
                        onBrowse={canBrowse ? () => navigate({ to: '/browse' }) : undefined}
                        onRefresh={handleRefresh}
                        isLoading={isLoading}
                        historyDeferred={historyDeferred}
                        historyLoading={historyLoading}
                        historyError={historyDeferred ? error : null}
                        onLoadHistory={loadHistory}
                        // Keep ranks: new 4, settings 6,
                        // mark-all 7, about 8. Higher sheds into More first (#2039).
                        renderHeader
                        toolbarExtras={[
                            {
                                id: 'about',
                                keep: 8,
                                node: (
                                    <button
                                        type="button"
                                        onClick={() => void openAbout()}
                                        disabled={aboutPreparing}
                                        className="p-1.5 rounded-full text-[var(--app-hint)] hover:text-[var(--app-fg)] hover:bg-[var(--app-subtle-bg)] transition-colors"
                                        title={t('settings.about.title')}
                                    >
                                        <AboutIcon className="h-5 w-5" />
                                    </button>
                                )
                            },
                            {
                                id: 'limits',
                                keep: 7,
                                node: <button type="button" onClick={() => setLimitsOpen(true)} className="p-1.5 rounded-full text-[var(--app-hint)] hover:text-[var(--app-fg)] hover:bg-[var(--app-subtle-bg)]" title={t('settings.limits.title')}><LimitsGaugeIcon className="h-5 w-5" /></button>
                            },
                            {
                                id: 'settings',
                                keep: 6,
                                node: (
                                    <button
                                        type="button"
                                        onClick={() => navigate({ to: '/settings' })}
                                        className="p-1.5 rounded-full text-[var(--app-hint)] hover:text-[var(--app-fg)] hover:bg-[var(--app-subtle-bg)] transition-colors"
                                        title={t('settings.title')}
                                    >
                                        <SettingsIcon className="h-5 w-5" />
                                    </button>
                                )
                            }
                        ]}
                        api={api}
                        titleSuggestionAvailable={titleSuggestionAvailable}
                        machineLabelsById={machineLabelsById}
                        searchRequest={searchRequest}
                        machineListState={listState}
                        onRetryMachines={refetchMachines}
                        machinesById={machinesById}
                        machineOrder={machineOrder}
                    />
                </div>
                <PrimarySectionNav />
            </div>

            {shouldShowSidebar ? (
                <div
                    className="sidebar-resize-handle hidden split:block shrink-0"
                    data-dragging={sidebar.isDragging || undefined}
                    onPointerDown={sidebar.onPointerDown}
                />
            ) : null}

            <div className={`${isSessionsIndex ? 'hidden split:flex' : 'flex'} relative min-w-0 flex-1 flex-col bg-[var(--app-bg)]`}>
                {isSessionsIndex ? (
                    <div className="absolute right-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-10 hidden split:block">
                    </div>
                ) : null}
                {!shouldShowSidebar ? (
                    <SidebarShowButton
                        showLabel={t('session.sidebar.show')}
                        onShow={showSidebar}
                    />
                ) : null}
                {selectedGroup ? <SessionGroupWorkspace onOpenGroup={openGroup} api={api} titleSuggestionAvailable={titleSuggestionAvailable}
                    key={selectedGroup.id} group={selectedGroup} groups={groupState.groups} sessions={sessions} selectedSessionId={selectedSessionId}
                    onSelect={id => navigate(getSessionListSelectionNavigation(id))} onBack={() => navigate({ to: '/sessions' })}
                    onNew={() => navigate({ to: '/sessions/new', search: { groupId: selectedGroup.id } })}
                    onUpdate={updateGroup} pending={groupState.mutation.isPending} error={groupState.mutation.error?.message} /> : null}
                <div className="flex-1 min-h-0">
                    {selectedIsStopping ? null : <Outlet />}
                </div>
            </div>
            </div>
        </>
    )
}

function GroupIndexPage() {
    const { t } = useTranslation()
    return <p className="p-6 text-center text-sm text-[var(--app-hint)]">{t('groups.choose')}</p>
}

function SessionsIndexPage() {
    return <EmptyChat />
}

function classifySendError(
    error: unknown,
    t: (key: string) => string,
): { message: string | null; code: string | null } {
    if (error instanceof ApiError && error.status === 409 && error.code === 'session_inactive') {
        return { message: t('chat.sendError.sessionInactive'), code: 'session_inactive' }
    }
    // Keep the failed send available for draft recovery. Connection status
    // belongs to the app banner, and a gateway response may contain raw HTML.
    if ((error instanceof ApiError && !error.code && [502, 503, 504].includes(error.status))
        || error instanceof TypeError
        || (error instanceof DOMException && error.name === 'TimeoutError')) {
        return { message: null, code: null }
    }
    if (error instanceof Error && error.message) {
        return { message: error.message, code: null }
    }
    return { message: t('chat.sendError.fallback'), code: null }
}

function SessionPage() {
    const { api, titleSuggestionAvailable = false } = useAppContext()
    const { t } = useTranslation()
    const goBack = useAppGoBack()
    const navigate = useNavigate()
    const queryClient = useQueryClient()
    const addToast = useAddToast()
    const { sessionId } = useParams({ from: '/sessions/$sessionId' })
    const { outline, messageId, messageQuery, pendingRequestId } = useSearch({ from: '/sessions/$sessionId' })
    const {
        effectiveMessageId: effectiveInitialMessageId,
        effectiveMessageQuery: effectiveInitialMessageQuery,
        searchRequestId,
        consume: consumeMessageTarget,
        clear: clearConsumedMessageTarget,
    } = useConsumedMessageTarget(sessionId, messageId, messageQuery)
    const hasCompleteInitialMessageTarget = Boolean(
        effectiveInitialMessageId?.trim() && effectiveInitialMessageQuery?.trim()
    )
    const {
        session,
        error: sessionError,
        isFetching: checkingSession,
        refetch: refetchSession,
    } = useSession(api, sessionId)
    const {
        status: cursorChatStoreStatus,
        isApplicable: cursorChatStoreApplicable,
        error: cursorChatStoreError,
        isLoading: cursorChatStoreLoading,
    } = useCursorChatStoreStatus({ api, session })
    const {
        messages,
        warning: messagesWarning,
        isSyncingTail: messagesSyncingTail,
        isCatchingUpFromCache: messagesCatchingUpFromCache,
        cachedTailFirstFrame: messagesCachedTailFirstFrame,
        isLoadingMore: messagesLoadingMore,
        hasMore: messagesHasMore,
        resourceBudgetReached: messagesResourceBudgetReached,
        hasNewerMessages,
        loadMore: loadMoreMessages,
        cancelLoadMore: cancelLoadMoreMessages,
        refetch: refetchMessages,
        viewMode: messagesViewMode,
        messagesVersion,
        historyVersion,
        tailRevision,
        readThroughRevision,
        setViewMode,
    } = useMessages(api, sessionId)

    // Tracks the most recent send the hub rejected (4xx/5xx/network), keyed
    // by the session the failed POST actually targeted (post-resolveSessionId).
    // assistant-ui clears the composer eagerly when a send is invoked, so to
    // retain the typed text on error we keep it here and hand it back to the
    // composer for restore + visual error affordance.  Keying by sessionId
    // covers the inactive-session resume race: useSendMessage can resolve
    // the target id, kick off async navigation to it, and then have the POST
    // fail before navigation completes.  Without keying, we'd restore the
    // text into the OLD session's composer and the next render would clear
    // it.  The bumped `id` still lets the composer dedupe restorations of
    // identical text.
    //
    // We persist the classifier `code` (not the bound action) so the
    // composer-visible action stays reactive to `reopeningSessionId` state
    // changes -- the action is built fresh on each render from {raw error
    // record} x {current reopen state}.  See classifySendError + the
    // Reopen affordance below.
    type RawSendError = {
        id: number
        text: string
        message: string | null
        code: string | null
        scheduledAt: number | null
        deliveryMode?: MessageDeliveryMode
        mutationStarted: boolean
        restoreSuppressed: boolean
    }
    const [sendErrors, setSendErrors] = useState<Record<string, RawSendError>>({})
    const [reopeningSessionId, setReopeningSessionId] = useState<string | null>(null)
    const sendErrorIdRef = useRef(0)
    const clearSendError = useCallback(() => {
        setSendErrors((prev) => {
            if (!(sessionId in prev)) return prev
            const next = { ...prev }
            delete next[sessionId]
            return next
        })
    }, [sessionId])

    const suppressSendErrorRestore = useCallback((id: number) => {
        setSendErrors((prev) => {
            const current = prev[sessionId]
            if (!current || current.id !== id || current.restoreSuppressed) return prev
            return {
                ...prev,
                [sessionId]: { ...current, restoreSuppressed: true }
            }
        })
    }, [sessionId])

    // Reopen recovery (#918): one-click affordance attached to the inline
    // composer error when the rejected send was inactive-session.  Mirrors
    // SessionList's Reopen UX -- POST /sessions/:id/reopen via
    // api.reopenSession -- so the operator's mental model is consistent
    // across surfaces.  We do NOT auto-replay the send: per #917 the reopen
    // path has known fragility, so the operator re-clicks Send on the
    // restored composer text once Reopen lands.
    const reopenFromErrorAffordance = useCallback((errorSessionId: string) => {
        if (!api) return
        setReopeningSessionId((prev) => prev ?? errorSessionId)
        void (async () => {
            try {
                const result = await api.reopenSession(errorSessionId)
                // Clear the inline error -- the operator now has a live
                // session to retry against.
                setSendErrors((prev) => {
                    if (!(errorSessionId in prev)) return prev
                    const next = { ...prev }
                    delete next[errorSessionId]
                    return next
                })
                await queryClient.invalidateQueries({ queryKey: queryKeys.session(result.sessionId) })
                await queryClient.invalidateQueries({ queryKey: queryKeys.sessions })
                if (result.sessionId && result.sessionId !== errorSessionId) {
                    retargetSharePendingTransfer(errorSessionId, result.sessionId)
                    await transferComposerDraftThenNavigate(
                        errorSessionId,
                        result.sessionId,
                        () => navigate({
                            to: '/sessions/$sessionId',
                            params: { sessionId: result.sessionId },
                            replace: true,
                            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
                        }),
                    )
                }
            } catch (err) {
                const message = err instanceof Error ? err.message : t('dialog.error.default')
                addToast({
                    title: t('resume.failed.title'),
                    body: message,
                    sessionId: errorSessionId,
                    url: ''
                })
            } finally {
                setReopeningSessionId(null)
            }
        })()
    }, [api, queryClient, navigate, addToast, t])

    const cursorReopenGate = resolveCursorReopenGate({
        applicable: cursorChatStoreApplicable,
        onDisk: cursorChatStoreStatus?.onDisk,
        error: cursorChatStoreError,
        isLoading: cursorChatStoreLoading,
    })
    const cursorReopenDisabledReason = cursorReopenGate.disabledReason === 'missing'
        ? t('session.action.reopenCursorMissing')
        : cursorReopenGate.disabledReason === 'checking'
            ? t('session.action.reopenCursorChecking')
            : undefined
    const cursorReopenUnverifiedHint = cursorReopenGate.probeUnverified
        ? t('session.action.reopenCursorUnverified')
        : undefined
    const canOfferInactiveReopen = session
        ? inactiveSessionCanResume(session, messages.length, cursorChatStoreStatus?.onDisk)
        : false
    const rawSendError = sendErrors[sessionId] ?? null
    const sendError: ComposerSendError | null = rawSendError
        ? {
            id: rawSendError.id,
            text: rawSendError.text,
            message: rawSendError.message,
            scheduledAt: rawSendError.scheduledAt,
            deliveryMode: rawSendError.deliveryMode,
            mutationStarted: rawSendError.mutationStarted,
            restoreSuppressed: rawSendError.restoreSuppressed,
            action: rawSendError.code === 'session_inactive' && canOfferInactiveReopen
                ? {
                    label: t('chat.sendError.sessionInactive.action'),
                    onClick: () => reopenFromErrorAffordance(sessionId),
                    pending: reopeningSessionId === sessionId
                }
                : null
        }
        : null

    const resolvedSessionRef = useRef<{ source: string; target: Promise<string> } | null>(null)
    // Clear when the session id or active flag changes so a same-id resume
    // that later archives again cannot reuse a stale in-flight/cached resume.
    useEffect(() => {
        resolvedSessionRef.current = null
    }, [session?.id, session?.active])
    const resolveSessionId = useCallback(async (currentSessionId: string) => {
        if (!api || !session || session.active) {
            return { sessionId: currentSessionId, resumed: false }
        }
        const cached = resolvedSessionRef.current
        if (cached?.source === currentSessionId) {
            return { sessionId: await cached.target, resumed: true }
        }
        if (!inactiveSessionCanResume(session, messages.length, cursorChatStoreStatus?.onDisk)) {
            throw new ApiError(
                t('chat.sendError.sessionInactive'),
                409,
                'session_inactive',
            )
        }
        try {
            const target = api.resumeSession(currentSessionId, { permissionMode: session.permissionMode ?? undefined })
            resolvedSessionRef.current = { source: currentSessionId, target }
            return { sessionId: await target, resumed: true }
        } catch (error) {
            if (resolvedSessionRef.current?.source === currentSessionId) {
                resolvedSessionRef.current = null
            }
            const message = error instanceof Error ? error.message : t('dialog.error.default')
            addToast({
                title: t('resume.failed.title'),
                body: message,
                sessionId: currentSessionId,
                url: ''
            })
            throw new ApiError(
                t('chat.sendError.sessionInactive'),
                409,
                'session_inactive',
            )
        }
    }, [api, session, messages.length, cursorChatStoreStatus?.onDisk, t, addToast])

    const handleSessionResolved = useCallback((resolvedSessionId: string) => {
        if (session) {
            if (resolvedSessionId !== session.id) {
                retargetSharePendingTransfer(session.id, resolvedSessionId)
                seedMessageWindowFromSession(session.id, resolvedSessionId)
            }
            queryClient.setQueryData(queryKeys.session(resolvedSessionId), (previous: { session?: typeof session } | undefined) => ({
                session: { ...(previous?.session ?? session), id: resolvedSessionId, active: true }
            }))
            void queryClient.invalidateQueries({ queryKey: queryKeys.sessions })
        }
        navigate({
            to: '/sessions/$sessionId',
            params: { sessionId: resolvedSessionId },
            replace: true,
            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
        })
        if (api) {
            void refreshSessionDetailPreservingActive(
                queryClient,
                resolvedSessionId,
                () => api.getSession(resolvedSessionId),
            )
            void syncTailMessages(api, resolvedSessionId).catch(() => {})
        }
    }, [api, navigate, queryClient, session])

    const resolveVoiceSessionId = useCallback(async (currentSessionId: string) => {
        if (!api) throw new Error('API unavailable')
        return resolveVoiceSession(api, currentSessionId)
    }, [api])

    // Voice dictation direct-sends finish asynchronously after transcription
    // and may complete long after the operator navigated away (stopAndSend is
    // designed to survive unmount, #1435). Only navigate to the resumed
    // session when the operator is still on the source session's page;
    // otherwise the completed background send would yank them away from where
    // they moved. The router instance is stable and its state is read live at
    // callback time — a render-time pathname would be stale once the source
    // SessionPage unmounts.
    const router = useRouter()
    const handleVoiceSessionResolved = useCallback((resolvedSessionId: string) => {
        // On wide viewports the files routes keep this chat visible beside them.
        const chatBesideFiles = typeof window !== 'undefined'
            && typeof window.matchMedia === 'function'
            && window.matchMedia(SESSION_FILES_PANEL_QUERY).matches
        if (!isOnSessionPage(router.state.location.pathname, sessionId, { chatBesideFiles })) return
        handleSessionResolved(resolvedSessionId)
    }, [handleSessionResolved, router, sessionId])

    const {
        sendMessage,
        retryMessage,
        isSending,
    } = useSendMessage(api, sessionId, {
        isSessionThinking: session?.thinking ?? false,
        onSuccess: (sentSessionId) => {
            clearDraftsAfterSend(sentSessionId, sessionId)
            // 中文注释：一旦用户已经在 Hapi 内继续这个 Codex 会话，就清除"刚从 Codex 导入"的标记。
            clearCodexImportedSession(session?.metadata?.codexSessionId)
            // A successful send supersedes any previously-rendered error
            // for that session.  Other sessions' errors stay put.
            setSendErrors((prev) => {
                if (!(sentSessionId in prev)) return prev
                const next = { ...prev }
                delete next[sentSessionId]
                return next
            })
        },
        onError: (info: SendErrorInfo) => {
            sendErrorIdRef.current += 1
            const { message, code } = classifySendError(info.error, t)
            setSendErrors((prev) => ({
                ...prev,
                [info.sessionId]: {
                    id: sendErrorIdRef.current,
                    text: info.text,
                    message,
                    code,
                    scheduledAt: info.scheduledAt,
                    deliveryMode: info.deliveryMode,
                    mutationStarted: info.mutationStarted,
                    restoreSuppressed: false,
                }
            }))
        },
        resolveSessionId,
        onSessionResolved: async (resolvedSessionId, context) => {
            if (!sessionId) return undefined
            setSendErrors((prev) => migrateSuppressedSendError(prev, sessionId, resolvedSessionId))
            await transferComposerDraftThenNavigate(
                sessionId,
                resolvedSessionId,
                () => handleSessionResolved(resolvedSessionId),
                [],
                // assistant-ui clears composer text without awaiting this path;
                // keep the submitted snapshot so deferred hydration still has it.
                { textOverride: context.text },
            )
            // Cross-session resume: visible metadata may still carry source-scoped
            // upload paths, and inactive remounts hide stored files entirely.
            // Always defer so the active target can hydrate/re-upload before POST.
            const stored = await getDraftAttachments(resolvedSessionId)
            if ((context.attachments?.length ?? 0) > 0 || stored.length > 0) {
                return { deferUntilDraftHydrated: true }
            }
            return undefined
        },

        onBlocked: (reason) => {
            if (reason === 'no-api') {
                addToast({
                    title: t('send.blocked.title'),
                    body: t('send.blocked.noConnection'),
                    sessionId: sessionId ?? '',
                    url: ''
                })
            }
            // 'no-session' and 'pending' don't need toast - either invalid state or expected behavior
        }
    })

    // Get agent type from session metadata for slash commands
    const agentType = session?.metadata?.flavor ?? 'claude'
    const {
        commands: slashCommands,
        getSuggestions: getSlashSuggestions,
    } = useSlashCommands(api, sessionId, agentType)
    const {
        skills,
        getSuggestions: getSkillSuggestions,
    } = useSkills(api, sessionId)
    const autocompleteSkillNames = useMemo(() => skills.map(skill => skill.name), [skills])
    // Mentionable sessions must have conversation content (#1506).
    const { sessions: allSessions, historyDeferred, loadHistory } = useSessions(api)
    const { mentionInactiveCollapsed, setMentionInactiveCollapsed } = useMentionInactiveCollapsed()
    const { aliasFor } = useProjectPreferences(api)
    const { machines: mentionMachines } = useMachines(api, true)
    const mentionMachineLabelsById = useMachineLabels(mentionMachines)
    // Same fallbacks as share picker / SessionList search.
    const resolveMentionMachineLabel = useCallback((machineId: string | null) => {
        if (machineId && mentionMachineLabelsById[machineId]) {
            return mentionMachineLabelsById[machineId]
        }
        if (machineId) {
            return machineId.slice(0, 8)
        }
        return t('machine.unknown')
    }, [mentionMachineLabelsById, t])

    const fileSuggestions = useMemo(() => createDeferredSuggestions(), [api, sessionId, agentType])

    const getAutocompleteSuggestions = useCallback(async (query: string, context: SuggestionRequestContext) => {
        if (query.startsWith('@')) {
            const search = query.slice(1)
            // v1: plain-text expansion (same grammar as Copy reference) — #1213.
            // v2: segmented rich composer with inline session tokens — #1215.
            // Match via sessionMatchesQuery (share/sidebar).
            const sessionHits = buildSessionMentionSuggestions({
                sessions: historyDeferred && (search || !mentionInactiveCollapsed)
                    ? await loadHistory().catch(() => allSessions)
                    : allSessions,
                query: search,
                excludeId: sessionId,
                resolveMachineLabel: resolveMentionMachineLabel,
                aliasFor,
                inactiveCollapsed: mentionInactiveCollapsed,
                inactiveLabel: t('richComposer.inactiveSessions'),
                toggleInactive: () => {
                    if (mentionInactiveCollapsed && historyDeferred) void loadHistory().catch(() => {})
                    setMentionInactiveCollapsed(!mentionInactiveCollapsed)
                },
            })

            if ((agentType === 'codex' || agentType === 'copilot') && api && sessionId) {
                return fileSuggestions(JSON.stringify([sessionId, agentType, search]), sessionHits, async () => {
                    const response = await api.searchSessionFiles(
                        sessionId,
                        buildFileMentionSearchQuery(search),
                        50,
                        context.signal
                    )
                    if (!response.success) throw new Error(response.error ?? 'File search failed')
                    const fileHits: Suggestion[] = []
                    if (response.files) {
                        for (const file of response.files) {
                            // Codex App Server expects @"path"; Copilot CLI uses @path (relative preferred).
                            const mentionText = agentType === 'copilot'
                                ? `@${file.fullPath}`
                                : `@"${file.fullPath.replace(/(["\\])/g, '\\$1')}"`
                            fileHits.push({
                                key: mentionText,
                                text: mentionText,
                                label: `@${file.fileName}`,
                                description: file.filePath || file.fullPath,
                            })
                        }
                    }
                    return fileHits
                }, context)
            }
            return sessionHits
        }
        if (query.startsWith('$')) {
            return await getSkillSuggestions(query)
        }
        return await getSlashSuggestions(query)
    }, [
        agentType,
        fileSuggestions,
        api,
        sessionId,
        allSessions,
        historyDeferred,
        loadHistory,
        mentionInactiveCollapsed,
        setMentionInactiveCollapsed,
        t,
        resolveMentionMachineLabel,
        aliasFor,
        getSkillSuggestions,
        getSlashSuggestions,
    ])

    const refreshSelectedSession = useCallback(async () => {
        await Promise.all([
            refetchSession(),
            refetchMessages(),
        ])
    }, [refetchMessages, refetchSession])

    const handleInitialOutlineConsumed = useCallback(() => {
        navigate({
            to: '/sessions/$sessionId',
            params: { sessionId },
            replace: true,
            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
        })
    }, [navigate, sessionId])

    const handleInitialPendingRequestConsumed = useCallback(() => {
        navigate({
            to: '/sessions/$sessionId',
            params: { sessionId },
            replace: true,
            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
        })
    }, [navigate, sessionId])

    const handleInitialMessageConsumed = useCallback(() => {
        if (messageId) {
            consumeMessageTarget()
        }
        navigate({
            to: '/sessions/$sessionId',
            params: { sessionId },
            replace: true,
            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
        })
    }, [consumeMessageTarget, messageId, navigate, sessionId])

    const handleSearchTargetDismissed = useCallback(() => {
        clearConsumedMessageTarget()
        navigate({
            to: '/sessions/$sessionId',
            params: { sessionId },
            replace: true,
            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
        })
    }, [clearConsumedMessageTarget, navigate, sessionId])

    if (!session) {
        if (sessionError) {
            return (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center">
                    <div className="text-sm font-medium text-[var(--app-fg)]">Session unavailable</div>
                    <div className="max-w-md text-xs text-[var(--app-hint)]">{sessionError}</div>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            onClick={() => navigate({ to: '/sessions', replace: true })}
                            className="rounded-md border border-[var(--app-border)] px-3 py-1.5 text-sm text-[var(--app-fg)] hover:bg-[var(--app-secondary-bg)]"
                        >
                            Back to sessions
                        </button>
                        <button
                            type="button"
                            onClick={() => { void refetchSession() }}
                            className="rounded-md bg-[var(--app-button)] px-3 py-1.5 text-sm text-[var(--app-button-text)]"
                        >
                            Retry
                        </button>
                    </div>
                </div>
            )
        }
        return (
            <div className="flex-1 flex items-center justify-center p-4">
                <LoadingState label="Loading session…" className="text-sm" />
            </div>
        )
    }

    return (
        <SessionChat
            checkingSession={checkingSession}
            readThroughRevision={readThroughRevision}
            api={api}
            titleSuggestionAvailable={titleSuggestionAvailable}
            session={session}
            cursorChatOnDisk={cursorChatStoreStatus?.onDisk}
            reopenDisabledReason={cursorReopenDisabledReason}
            reopenHint={cursorReopenUnverifiedHint}
            messages={messages}
            messagesWarning={messagesWarning}
            hasMoreMessages={messagesHasMore}
            messagesResourceBudgetReached={messagesResourceBudgetReached}
            hasNewerMessages={hasNewerMessages}
            isSyncingTail={messagesSyncingTail}
            isCatchingUpFromCache={messagesCatchingUpFromCache}
            cachedTailFirstFrame={messagesCachedTailFirstFrame}
            isLoadingMoreMessages={messagesLoadingMore}
            isSending={isSending}
            viewMode={messagesViewMode}
            messagesVersion={messagesVersion}
            historyVersion={historyVersion}
            tailRevision={tailRevision}
            onBack={goBack}
            onRefresh={refreshSelectedSession}
            onLoadMore={loadMoreMessages}
            onCancelLoadMore={cancelLoadMoreMessages}
            onSend={sendMessage}
            resolveSessionIdForUpload={async (id) => (await resolveSessionId(id)).sessionId}
            onUploadSessionResolved={handleSessionResolved}
            resolveSessionIdForVoice={resolveVoiceSessionId}
            onVoiceSessionResolved={handleVoiceSessionResolved}
            onViewModeChange={setViewMode}
            onRetryMessage={retryMessage}
            autocompleteSuggestions={getAutocompleteSuggestions}
            autocompleteSkillNames={autocompleteSkillNames}
            availableSlashCommands={slashCommands}
            sendError={sendError}
            onClearSendError={clearSendError}
            onSuppressSendErrorRestore={suppressSendErrorRestore}
            initialOutlineOpen={outline}
            onInitialOutlineConsumed={handleInitialOutlineConsumed}
            initialTargetMessageId={hasCompleteInitialMessageTarget ? effectiveInitialMessageId : undefined}
            initialTargetMessageQuery={hasCompleteInitialMessageTarget ? effectiveInitialMessageQuery : undefined}
            searchRequestId={searchRequestId}
            initialPendingRequestId={pendingRequestId}
            onInitialPendingRequestConsumed={handleInitialPendingRequestConsumed}
            onInitialTargetConsumed={handleInitialMessageConsumed}
            onSearchTargetDismissed={handleSearchTargetDismissed}
            onAbortRestore={(text) => {
                sendErrorIdRef.current += 1
                setSendErrors((prev) => ({
                    ...prev,
                    [sessionId]: {
                        id: sendErrorIdRef.current,
                        text,
                        message: t('chat.sendError.aborted'),
                        code: 'abort',
                        scheduledAt: null,
                        deliveryMode: 'queue',
                        mutationStarted: true,
                        restoreSuppressed: false
                    }
                }))
            }}
        />
    )
}

function SessionDetailRoute() {
    const { api } = useAppContext()
    const pathname = useLocation({ select: location => location.pathname })
    const { sessionId } = useParams({ from: '/sessions/$sessionId' })
    const navigate = useNavigate()
    const { session, notFound: sessionNotFound } = useSession(api, sessionId)
    const basePath = `/sessions/${sessionId}`
    const isChat = pathname === basePath || pathname === `${basePath}/`
    const filesPanelAvailable = useSessionFilesPanelAvailable()
    const filesPanel = useSidebarResize(SESSION_FILES_PANEL_RESIZE)
    const closeFilesPanel = useCallback(() => {
        navigate({
            to: '/sessions/$sessionId',
            params: { sessionId },
            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
        })
    }, [navigate, sessionId])
    const chatFilesPanelState = useMemo(() => ({
        open: !isChat,
        inPanel: false,
        close: closeFilesPanel,
    }), [closeFilesPanel, isChat])
    const panelFilesPanelState = useMemo(() => ({
        open: true,
        inPanel: true,
        close: closeFilesPanel,
    }), [closeFilesPanel])
    const supersedingSessionId = getSupersedingSessionId(sessionId, session?.metadata)
    const observedSessionRef = useRef<{
        sessionId: string
        supersedingSessionId: string | null
    } | null>(null)

    useEffect(() => {
        if (!session) {
            return
        }
        const shouldFollow = shouldFollowSupersedingSession(
            observedSessionRef.current,
            sessionId,
            session.metadata
        )
        observedSessionRef.current = { sessionId, supersedingSessionId }
        if (!shouldFollow || !supersedingSessionId) return
        prepareFollowSupersedingSession(sessionId, supersedingSessionId)
        navigate({
            to: '/sessions/$sessionId',
            params: { sessionId: supersedingSessionId },
            replace: true,
            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
        })
    }, [navigate, session, sessionId, supersedingSessionId])

    // A merged-away id resolves to the surviving session on the hub; move the
    // URL there so SSE updates (keyed by the live id) reach this view.
    const mergedRedirectId = getMergedSessionRedirectId(sessionId, session)
    useEffect(() => {
        if (!mergedRedirectId) return
        prepareFollowSupersedingSession(sessionId, mergedRedirectId)
        navigate({
            to: '/sessions/$sessionId',
            params: { sessionId: mergedRedirectId },
            replace: true,
            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
        })
    }, [navigate, mergedRedirectId, sessionId])

    useEffect(() => {
        if (!sessionNotFound) {
            return
        }
        navigate({
            to: '/sessions',
            replace: true,
            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
        })
    }, [navigate, sessionNotFound, sessionId])

    if (mergedRedirectId) {
        return (
            <div className="flex-1 flex items-center justify-center p-4">
                <LoadingState label="Opening session…" className="text-sm" />
            </div>
        )
    }

    if (sessionNotFound) {
        return (
            <div className="flex-1 flex items-center justify-center p-4">
                <LoadingState label="Session not found. Returning to sessions…" className="text-sm" />
            </div>
        )
    }

    const isFilesPanelRoute = pathname === `${basePath}/files`
        || pathname === `${basePath}/files/`
        || pathname === `${basePath}/file`
        || pathname === `${basePath}/file/`
    const filesPanelOpen = filesPanelAvailable && isFilesPanelRoute

    // Narrow viewports (and the terminal route) keep the full-pane behavior.
    if (!isChat && !filesPanelOpen) {
        return <Outlet />
    }

    // Keep SessionPage at the same tree position whether or not the files panel
    // is open so toggling the panel doesn't remount the chat (scroll, composer).
    return (
        <div className="flex h-full min-h-0">
            <SessionFilesPanelProvider value={chatFilesPanelState}>
                <div className="flex min-w-0 flex-1 flex-col">
                    <SessionPage />
                </div>
            </SessionFilesPanelProvider>
            {filesPanelOpen ? (
                <>
                    <div
                        className="sidebar-resize-handle shrink-0"
                        data-dragging={filesPanel.isDragging || undefined}
                        onPointerDown={filesPanel.onPointerDown}
                    />
                    <SessionFilesPanelProvider value={panelFilesPanelState}>
                        <aside
                            className="flex min-w-0 shrink-0 flex-col bg-[var(--app-bg)]"
                            style={{ width: `min(${filesPanel.width}px, calc(100% - 424px))` }}
                            data-session-files-panel="true"
                        >
                            <Outlet />
                        </aside>
                    </SessionFilesPanelProvider>
                </>
            ) : null}
        </div>
    )
}

function NewSessionPage() {
    const { api } = useAppContext()
    const openCreatedSession = useNewSessionNavigation()
    const navigate = useNavigate()
    const goBack = useAppGoBack()
    const queryClient = useQueryClient()
    const { machines, defaultMachineId, isLoading: machinesLoading, error: machinesError } = useMachines(api, true)
    const { t } = useTranslation()
    const addToast = useAddToast()
    const {
        directory: initialDirectory,
        machineId: initialMachineId,
        groupId,
        shareTransferId,
        continueFromSessionId,
        returnedFromFolderBrowser,
    } = newSessionRoute.useSearch()
    const {
        session: continueFromSession,
        isLoading: continueFromLoading,
        error: continueFromError,
    } = useSession(api, continueFromSessionId ?? null)

    const creationGroups = useSessionGroups(api)
    const creationSessions = useSessions(api, { includeHistory: true })
    const creationGroup = creationGroups.groups.find(group => group.id === groupId)
    const firstChat = creationSessions.sessions.find(session => session.id === creationGroup?.members[0]?.sessionId)
    const firstMachine = machines.find(machine => machine.id === firstChat?.metadata?.machineId)
    const firstFlavor = firstChat?.metadata?.flavor
    const firstAgent = firstFlavor && (CREATABLE_AGENT_FLAVORS as readonly string[]).includes(firstFlavor)
        ? firstFlavor as AgentType : undefined
    const groupLoading = Boolean(groupId) && (creationGroups.query.isPending || creationSessions.isLoading || machinesLoading)
    const groupError = Boolean(groupId) && (creationGroups.query.isError || Boolean(creationSessions.error) || (!groupLoading && !creationGroup))

    const handleCancel = useCallback(() => {
        if (shareTransferId) {
            void deleteShareTransfer(shareTransferId)
        }
        navigate(continueFromSessionId ? {
            to: '/sessions/$sessionId',
            params: { sessionId: continueFromSessionId },
            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
        } : {
            to: '/sessions',
            ...PRESERVE_SESSION_SIDEBAR_SCROLL,
        })
    }, [continueFromSessionId, navigate, shareTransferId])

    const handleSuccess = useCallback(async (sessionId: string, alreadyPlaced?: boolean) => {
        if (groupId && api && !alreadyPlaced) {
            try {
                await api.addGroupChat(groupId, sessionId)
                void queryClient.invalidateQueries({ queryKey: ['session-groups'] })
            } catch (error) {
                addToast({ title: t('groups.addFailed'), body: error instanceof Error ? error.message : '', sessionId, url: `/sessions/${sessionId}` })
            }
        }
        if (shareTransferId) {
            setSharePendingTransfer(shareTransferId, sessionId)
        }
        void queryClient.invalidateQueries({ queryKey: queryKeys.sessions })
        openCreatedSession(sessionId)
    }, [api, groupId, addToast, t, openCreatedSession, queryClient, shareTransferId])

    const handleChooseFolder = useCallback((args: { machineId: string | null; directory: string }) => {
        const search: { directory: string; machineId?: string; groupId?: string; shareTransferId?: string; continueFromSessionId?: string } = { directory: args.directory.trim() }
        if (groupId) search.groupId = groupId
        if (args.machineId) search.machineId = args.machineId
        if (shareTransferId) search.shareTransferId = shareTransferId
        if (continueFromSessionId) search.continueFromSessionId = continueFromSessionId
        navigate({ to: '/browse', search })
    }, [groupId, continueFromSessionId, navigate, shareTransferId])

    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="flex items-center gap-2 border-b border-[var(--app-border)] bg-[var(--app-bg)] p-3 pt-[calc(0.75rem+var(--route-safe-area-top,env(safe-area-inset-top)))]">
                {!isTelegramApp() && (
                    <button
                        type="button"
                        data-manager-back
                        onClick={goBack}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--app-hint)] transition-colors hover:bg-[var(--app-secondary-bg)] hover:text-[var(--app-fg)]"
                    >
                        <BackIcon />
                    </button>
                )}
                <div className="flex-1 font-semibold">{t('newSession.title')}</div>
            </div>

            <div
                className="app-scroll-y flex-1 min-h-0"
                style={{ paddingBottom: 'calc(var(--app-floating-bottom-offset, 0px) + env(safe-area-inset-bottom))' }}
            >
                {machinesError ? (
                    <div className="p-3 text-sm text-red-600">
                        {machinesError}
                    </div>
                ) : null}

                {groupLoading ? <LoadingState label={t('groups.loadPending')} className="p-4 text-sm" />
                : groupError ? <div role="alert" className="p-3 text-sm text-red-600">{t('groups.loadError')} <button type="button" className="underline" onClick={() => { void creationGroups.query.refetch(); void creationSessions.refetch() }}>{t('button.retry')}</button></div>
                : continueFromSessionId && continueFromLoading ? (
                    <LoadingState label={t('newSession.continue.loading')} className="p-4 text-sm" />
                ) : continueFromSessionId && !continueFromSession ? (
                    <div className="p-3 text-sm text-red-600">
                        {continueFromError ?? t('newSession.continue.notFound')}
                    </div>
                ) : <ManagerNavigation><NewSession
                    api={api}
                    machines={machines}
                    defaultMachineId={defaultMachineId}
                    isLoading={machinesLoading}
                    onCancel={handleCancel}
                    onSuccess={handleSuccess}
                    onChooseFolder={handleChooseFolder}
                    key={groupId ?? 'standalone'}
                    groupId={groupId}
                    groupName={creationGroup?.name}
                    initialDirectory={initialDirectory ?? (firstMachine ? firstChat?.metadata?.path : undefined)}
                    initialMachineId={initialMachineId ?? firstMachine?.id}
                    returnedFromFolderBrowser={returnedFromFolderBrowser}
                    initialAgent={firstAgent}
                    groupDefaultsUnavailable={Boolean(firstChat && (!firstMachine || !firstAgent))}
                    continueFromSession={continueFromSession ?? undefined}
                /></ManagerNavigation>}
            </div>
        </div>
    )
}

function BrowsePage() {
    const { api } = useAppContext()
    const navigate = useNavigate()
    const goBack = useAppGoBack()
    const { machines, defaultMachineId, isLoading: machinesLoading } = useMachines(api, true)
    const { t } = useTranslation()
    const { machineId: initialMachineId, directory: initialDirectory, groupId, shareTransferId, continueFromSessionId } = browseRoute.useSearch()

    const handleStartSession = useCallback((machineId: string, directory: string) => {
        navigate({
            to: '/sessions/new',
            search: {
                directory,
                machineId,
                ...(initialDirectory !== undefined ? { returnedFromFolderBrowser: true } : {}),
                ...(groupId ? { groupId } : {}),
                ...(shareTransferId ? { shareTransferId } : {}),
                ...(continueFromSessionId ? { continueFromSessionId } : {}),
            }
        })
    }, [groupId, continueFromSessionId, initialDirectory, navigate, shareTransferId])

    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="flex items-center gap-2 border-b border-[var(--app-border)] bg-[var(--app-bg)] p-3 pt-[calc(0.75rem+var(--route-safe-area-top,env(safe-area-inset-top)))]">
                {!isTelegramApp() && (
                    <button
                        type="button"
                        onClick={goBack}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--app-hint)] transition-colors hover:bg-[var(--app-secondary-bg)] hover:text-[var(--app-fg)]"
                    >
                        <BackIcon />
                    </button>
                )}
                <div className="flex-1 font-semibold">{t('browse.title')}</div>
            </div>

            <div className="flex-1 min-h-0">
                <WorkspaceBrowser
                    api={api}
                    machines={machines}
                    defaultMachineId={defaultMachineId}
                    machinesLoading={machinesLoading}
                    onStartSession={handleStartSession}
                    initialMachineId={initialMachineId}
                    initialDirectory={initialDirectory}
                />
            </div>
        </div>
    )
}

const rootRoute = createRootRoute({
    component: App,
})

const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    // Redirect while the route loads, not from a one-shot <Navigate> render:
    // a direct link like `/#hub=...&token=...` or `/?token=...` strips its
    // sign-in params with a history replace that can race the index redirect.
    // If the router settled on `/` after that race, the already-fired
    // <Navigate> rendered nothing and the app stayed blank under a `/sessions`
    // address bar. Keep search and hash so sign-in params survive until auth
    // has read and cleared them.
    beforeLoad: ({ search, location }) => {
        const hash = location.hash ? location.hash.replace(/^#/, '') : undefined
        throw redirect({ to: '/sessions', search, ...(hash ? { hash } : {}), replace: true })
    },
})

const sessionsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/sessions',
    component: SessionsPage,
})

const sessionsIndexRoute = createRoute({
    getParentRoute: () => sessionsRoute,
    path: '/',
    component: SessionsIndexPage,
})

const groupDetailRoute = createRoute({
    getParentRoute: () => sessionsRoute,
    path: 'groups/$groupId',
    component: GroupIndexPage,
})

const sessionDetailRoute = createRoute({
    getParentRoute: () => sessionsRoute,
    path: '$sessionId',
    validateSearch: (search: Record<string, unknown>): { outline?: boolean; sidebar?: 'hidden'; messageId?: string; messageQuery?: string; pendingRequestId?: string } => {
        const outline = search.outline === true || search.outline === 'true'
        const sidebar = search.sidebar === 'hidden' ? 'hidden' : undefined
        const messageTarget = normalizeMessageSearchTarget(search.messageId, search.messageQuery)
        const pendingRequestId = typeof search.pendingRequestId === 'string' && search.pendingRequestId.trim()
            ? search.pendingRequestId.trim()
            : undefined
        return {
            ...(outline ? { outline: true } : {}),
            ...(sidebar ? { sidebar } : {}),
            ...messageTarget,
            ...(pendingRequestId ? { pendingRequestId } : {}),
        }
    },
    component: SessionDetailRoute,
})

// Messenger chat opened inside the sessions layout: the sessions sidebar stays
// visible on desktop and the conversation renders in the right-hand pane.
const sessionChatRoute = createRoute({
    getParentRoute: () => sessionsRoute,
    path: 'chats/$conversationId',
    component: SessionChatConversationPage,
})

const chatsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/chats',
    component: ChatsPage,
})

const chatsIndexRoute = createRoute({
    getParentRoute: () => chatsRoute,
    path: '/',
    component: ChatsIndexPage,
})

const chatConversationRoute = createRoute({
    getParentRoute: () => chatsRoute,
    path: '$conversationId',
    component: ChatConversationPage,
})

const sessionFilesRoute = createRoute({
    getParentRoute: () => sessionDetailRoute,
    path: 'files',
    validateSearch: (search: Record<string, unknown>): { tab?: 'changes' | 'directories'; query?: string; comparison?: 'last-commit' | 'branch'; display?: 'diff' } => {
        const tabValue = typeof search.tab === 'string' ? search.tab : undefined
        const tab = tabValue === 'directories'
            ? 'directories'
            : tabValue === 'changes'
                ? 'changes'
                : undefined
        const query = typeof search.query === 'string' && search.query.length > 0
            ? search.query
            : undefined
        const comparison = search.comparison === 'last-commit' || search.comparison === 'branch'
            ? search.comparison
            : undefined
        const display = search.display === 'diff' ? 'diff' : undefined

        return {
            ...(tab ? { tab } : {}),
            ...(query ? { query } : {}),
            ...(comparison ? { comparison } : {}),
            ...(display ? { display } : {}),
        }
    },
    component: FilesPage,
})

const sessionTerminalRoute = createRoute({
    getParentRoute: () => sessionDetailRoute,
    path: 'terminal',
    component: TerminalPage,
})

type SessionFileSearch = {
    path: string
    staged?: boolean
    comparison?: 'last-commit' | 'branch'
    tab?: 'changes' | 'directories'
    query?: string
    origin?: 'chat'
    line?: number
    column?: number
}

function positiveSearchInteger(value: unknown): number | undefined {
    const number = typeof value === 'number'
        ? value
        : typeof value === 'string' && /^\d+$/.test(value)
            ? Number(value)
            : Number.NaN
    return Number.isSafeInteger(number) && number > 0 ? number : undefined
}

const sessionFileRoute = createRoute({
    getParentRoute: () => sessionDetailRoute,
    path: 'file',
    validateSearch: (search: Record<string, unknown>): SessionFileSearch => {
        const path = typeof search.path === 'string' ? search.path : ''
        const staged = search.staged === true || search.staged === 'true'
            ? true
            : search.staged === false || search.staged === 'false'
                ? false
                : undefined
        const comparison = search.comparison === 'last-commit' || search.comparison === 'branch'
            ? search.comparison
            : undefined

        const tabValue = typeof search.tab === 'string' ? search.tab : undefined
        const tab = tabValue === 'directories'
            ? 'directories'
            : tabValue === 'changes'
                ? 'changes'
                : undefined
        const query = typeof search.query === 'string' && search.query.length > 0
            ? search.query
            : undefined
        const origin = search.origin === 'chat' ? 'chat' : undefined
        const line = positiveSearchInteger(search.line)
        const column = positiveSearchInteger(search.column)

        const result: SessionFileSearch = { path }
        if (staged !== undefined) {
            result.staged = staged
        }
        if (comparison !== undefined) {
            result.comparison = comparison
        }
        if (tab !== undefined) {
            result.tab = tab
        }
        if (query !== undefined) {
            result.query = query
        }
        if (origin !== undefined) {
            result.origin = origin
        }
        if (line !== undefined) {
            result.line = line
        }
        if (line !== undefined && column !== undefined) {
            result.column = column
        }
        return result
    },
    component: FilePage,
})

type NewSessionSearch = {
    groupId?: string
    directory?: string
    machineId?: string
    shareTransferId?: string
    continueFromSessionId?: string
    returnedFromFolderBrowser?: boolean
}

const newSessionRoute = createRoute({
    getParentRoute: () => sessionsRoute,
    path: 'new',
    validateSearch: (search: Record<string, unknown>): NewSessionSearch => {
        const result: NewSessionSearch = {}
        if (search.returnedFromFolderBrowser === true) result.returnedFromFolderBrowser = true
        if (typeof search.groupId === 'string' && search.groupId) result.groupId = search.groupId
        if (typeof search.directory === 'string' && search.directory) {
            result.directory = search.directory
        }
        if (typeof search.machineId === 'string' && search.machineId) {
            result.machineId = search.machineId
        }
        if (typeof search.shareTransferId === 'string' && search.shareTransferId) {
            result.shareTransferId = search.shareTransferId
        }
        if (typeof search.continueFromSessionId === 'string' && search.continueFromSessionId) {
            result.continueFromSessionId = search.continueFromSessionId
        }
        return result
    },
    component: NewSessionPage,
})

const browseRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/browse',
    validateSearch: (search: Record<string, unknown>): { machineId?: string; directory?: string; groupId?: string; shareTransferId?: string; continueFromSessionId?: string } => {
        const result: { machineId?: string; directory?: string; groupId?: string; shareTransferId?: string; continueFromSessionId?: string } = {}
        if (typeof search.groupId === 'string' && search.groupId) result.groupId = search.groupId
        if (typeof search.directory === 'string') result.directory = search.directory.trim()
        if (typeof search.machineId === 'string' && search.machineId) {
            result.machineId = search.machineId
        }
        if (typeof search.shareTransferId === 'string' && search.shareTransferId) {
            result.shareTransferId = search.shareTransferId
        }
        if (typeof search.continueFromSessionId === 'string' && search.continueFromSessionId) {
            result.continueFromSessionId = search.continueFromSessionId
        }
        return result
    },
    component: BrowsePage,
})

const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/settings',
    component: SettingsLayout,
})

const settingsIndexRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: '/',
    component: SettingsHubPage,
})

const settingsGeneralRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'general',
    component: SettingsGeneralPage,
})

const settingsDisplayRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'display',
    component: SettingsDisplayPage,
})

const settingsDebugRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'debug',
    component: SettingsDebugPage,
})

const settingsChatRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'chat',
    component: SettingsChatPage,
})

const settingsShortcutsRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'shortcuts',
    component: SettingsShortcutsPage,
})

const settingsVoiceRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'voice',
    component: SettingsVoicePage,
})

const settingsVoiceVoicesRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'voice/voices',
    component: SettingsVoiceVoicesPage,
})

const settingsVoiceAdvancedRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'voice/advanced',
    component: SettingsVoiceAdvancedPage,
})

const settingsGithubRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'github',
    component: SettingsGithubPage,
})

const settingsMachinesRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'machines',
    component: SettingsMachinesPage,
})

const settingsAboutRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'about',
    component: SettingsAboutPage,
})

const settingsStorageRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'storage',
    component: SettingsStoragePage,
})

const settingsUsageRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'usage',
    component: SettingsUsagePage,
})

const settingsLimitsRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: 'limits',
    component: SettingsLimitsPage,
})

// Web Share Target landing route. Service worker (`web/src/sw.ts`)
// intercepts the manifest's `POST /share` and 303-redirects here with an
// IDB transfer id. `error=ingest` is set when the SW failed to write IDB.
// Native / deep-link clients open `/share#url=&text=&title=` (fragment, not
// query) so shared content is never part of the HTTP request line.
const shareRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/share',
    validateSearch: (search: Record<string, unknown>) => parseShareSearch(search),
    component: SharePage,
})

export const routeTree = rootRoute.addChildren([
    indexRoute,
    sessionsRoute.addChildren([
        sessionsIndexRoute,
        groupDetailRoute,
        newSessionRoute,
        sessionChatRoute,
        sessionDetailRoute.addChildren([
            sessionTerminalRoute,
            sessionFilesRoute,
            sessionFileRoute,
        ]),
    ]),
    chatsRoute.addChildren([
        chatsIndexRoute,
        chatConversationRoute,
    ]),
    browseRoute,
    settingsRoute.addChildren([
        settingsIndexRoute,
        settingsGeneralRoute,
        settingsDisplayRoute,
        settingsChatRoute,
        settingsShortcutsRoute,
        settingsVoiceRoute,
        settingsVoiceVoicesRoute,
        settingsVoiceAdvancedRoute,
        settingsGithubRoute,
        settingsMachinesRoute,
        settingsStorageRoute,
        settingsUsageRoute,
        settingsLimitsRoute,
        settingsAboutRoute,
        settingsDebugRoute,
    ]),
    shareRoute,
])

type RouterHistory = Parameters<typeof createRouter>[0]['history']

function normalizeRouterBasepath(baseUrl: string): string {
    const normalized = baseUrl.replace(/\/+$/, '')
    return normalized || '/'
}

export function createAppRouter(history?: RouterHistory, basepath = normalizeRouterBasepath(import.meta.env.BASE_URL)) {
    return createRouter({
        routeTree,
        history,
        basepath,
        // Chat panes pin their thread to the newest message when a
        // conversation opens. Router restoration re-applies a saved (or the
        // previous conversation's) viewport position after those effects, and
        // the resulting scroll event flips the pane's stick-to-bottom guard
        // off — stranding the view above the newest message. Chat routes
        // therefore opt out; the panes manage their own scroll.
        scrollRestoration: ({ location }) => {
            const pathname = location.pathname
            return !pathname.startsWith('/chats/') && !pathname.startsWith('/sessions/chats/')
        },
        getScrollRestorationKey,
    })
}

export type AppRouter = ReturnType<typeof createAppRouter>

declare module '@tanstack/react-router' {
    interface Register {
        router: AppRouter
    }
}
