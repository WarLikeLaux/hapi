import { useCallback } from 'react'
import { useLocation, useNavigate, useRouter } from '@tanstack/react-router'
import { PRESERVE_SESSION_SIDEBAR_SCROLL } from '@/lib/sessionNavigation'

export function getSettingsBackTarget(pathname: string): string | null {
    if (pathname === '/chats' || pathname === '/chats/') return '/settings'
    if (pathname.startsWith('/chats/')) return '/chats'
    if (pathname === '/settings') return '/sessions'
    if (pathname === '/settings/voice/advanced' || pathname === '/settings/voice/voices') return '/settings/voice'
    if (pathname.startsWith('/settings/')) return '/settings'
    return null
}

export function getSessionFilesBackSearch(search: unknown): {
    tab?: 'directories'
    query?: string
    comparison?: 'last-commit' | 'branch'
} {
    if (!search || typeof search !== 'object') return {}

    const currentSearch = search as { tab?: unknown; query?: unknown; comparison?: unknown }
    return {
        ...(currentSearch.tab === 'directories' ? { tab: 'directories' as const } : {}),
        ...(typeof currentSearch.query === 'string' && currentSearch.query.length > 0
            ? { query: currentSearch.query }
            : {}),
        ...(currentSearch.comparison === 'last-commit' || currentSearch.comparison === 'branch'
            ? { comparison: currentSearch.comparison }
            : {}),
    }
}

export function useAppGoBack(): () => void {
    const navigate = useNavigate()
    const router = useRouter()
    const pathname = useLocation({ select: (location) => location.pathname })
    const search = useLocation({ select: (location) => location.search })

    return useCallback(() => {
        // Use explicit path navigation for consistent behavior across all environments
        if (pathname === '/sessions/new') {
            if (router.history.location.state.sessionManager) {
                router.history.back()
                return
            }
            navigate({
                to: '/sessions',
                ...PRESERVE_SESSION_SIDEBAR_SCROLL,
            })
            return
        }

        // Settings uses explicit parent routes so mobile drill-down remains predictable.
        const settingsBackTarget = getSettingsBackTarget(pathname)
        if (settingsBackTarget) {
            navigate({ to: settingsBackTarget })
            return
        }

        // Chat file links return to the conversation; file-browser previews
        // retain their deterministic parent route and browsing context.
        if (pathname.match(/^\/sessions\/[^/]+\/file$/)) {
            const origin = search && typeof search === 'object' && 'origin' in search
                ? (search as { origin?: unknown }).origin
                : undefined
            if (origin === 'chat') {
                navigate({
                    to: pathname.replace(/\/file$/, ''),
                    ...PRESERVE_SESSION_SIDEBAR_SCROLL,
                })
                return
            }

            const filesPath = pathname.replace(/\/file$/, '/files')
            navigate({
                to: filesPath,
                search: getSessionFilesBackSearch(search),
                ...PRESERVE_SESSION_SIDEBAR_SCROLL,
            })
            return
        }

        // For session routes, navigate to parent path
        if (pathname.startsWith('/sessions/')) {
            const parentPath = pathname.startsWith('/sessions/chats/')
                ? '/sessions'
                : pathname.replace(/\/[^/]+$/, '') || '/sessions'
            navigate({
                to: parentPath,
                ...PRESERVE_SESSION_SIDEBAR_SCROLL,
            })
            return
        }

        // Fallback to history.back() for other cases
        router.history.back()
    }, [navigate, pathname, router, search])
}
