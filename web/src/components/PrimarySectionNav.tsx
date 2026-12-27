import { useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useSessions } from '@/hooks/queries/useSessions'
import { useAppContext } from '@/lib/app-context'
import {
    countWorkingSessions,
    isWorkingSession,
} from '@/lib/navigationBadges'
import {
    getUnreadSessionCount,
    observeSessionReadStates,
    useSessionLastSeenVersion,
} from '@/lib/sessionLastSeen'
import { useTranslation } from '@/lib/use-translation'
import { SessionWorkingIcon } from '@/components/SessionRowLayout'
import { prepareSidebarSessions } from '@/components/SessionList'

function AgentIcon() {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4" aria-hidden="true">
            <path d="M12 3v3M8 3h8M5 9h14v10H5z" />
            <path d="M8 13h.01M16 13h.01M9 17h6" />
        </svg>
    )
}

function formatBadgeCount(count: number): string {
    return count > 99 ? '99+' : String(count)
}

export function PrimarySectionNav() {
    const { t } = useTranslation()
    const { api, baseUrl } = useAppContext()
    const { sessions, isLoading: sessionsLoading, error: sessionsError } = useSessions(api)
    const [initializedHub, setInitializedHub] = useState<string | null>(null)
    const lastSeenVersion = useSessionLastSeenVersion()
    const visibleSessions = useMemo(() => prepareSidebarSessions(sessions), [sessions])

    useEffect(() => {
        if (sessionsLoading || sessionsError) {
            return
        }
        observeSessionReadStates(visibleSessions)
        setInitializedHub(baseUrl)
    }, [baseUrl, sessionsError, sessionsLoading, visibleSessions])

    const unreadAgentCount = useMemo(
        () => initializedHub === baseUrl
            ? getUnreadSessionCount(visibleSessions.filter(session => !isWorkingSession(session)))
            : 0,
        [baseUrl, initializedHub, lastSeenVersion, visibleSessions]
    )
    const workingAgentCount = useMemo(() => countWorkingSessions(visibleSessions), [visibleSessions])
    return (
        <nav className="shrink-0 border-t border-[var(--app-border)] bg-[var(--app-subtle-bg)] p-1.5 pb-[max(.375rem,env(safe-area-inset-bottom))]" aria-label={t('nav.primary')}>
            <Link to="/sessions" className="mx-auto flex max-w-content items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[var(--app-fg)] hover:bg-[var(--app-bg)]">
                <AgentIcon />
                <span>{t('nav.agents')}</span>
                {workingAgentCount > 0 ? (
                    <span
                        className="inline-flex min-w-5 items-center justify-center gap-1 rounded-full bg-[var(--app-badge-success-bg)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[var(--app-badge-success-text)]"
                        title={t('session.item.running')}
                        aria-label={`${t('session.item.running')}: ${workingAgentCount}`}
                    >
                        <SessionWorkingIcon compact />
                        {formatBadgeCount(workingAgentCount)}
                    </span>
                ) : null}
                {unreadAgentCount > 0 ? (
                    <span
                        className="min-w-5 rounded-full bg-[var(--app-button)] px-1.5 py-0.5 text-center text-[10px] font-semibold leading-none text-[var(--app-button-text)]"
                        title={t('session.item.newActivity')}
                        aria-label={`${t('session.item.newActivity')}: ${unreadAgentCount}`}
                    >
                        {formatBadgeCount(unreadAgentCount)}
                    </span>
                ) : null}
            </Link>
        </nav>
    )
}
