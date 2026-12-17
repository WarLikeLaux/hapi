import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useBlocker, useLocation, useRouter } from '@tanstack/react-router'
import type { Manager } from './ManagerTabs'

declare module '@tanstack/react-router' {
    interface HistoryState {
        sessionManager?: Manager
    }
}

type BackHandler = () => void
const Navigation = createContext<{
    manager: Manager | null
    setManager: (manager: Manager | null) => void
    closeAfterSelection: () => void
    panels: Set<BackHandler>
} | null>(null)

export function ManagerNavigation({ children }: { children: ReactNode }) {
    const { history } = useRouter()
    const manager = useLocation({ select: location => location.state.sessionManager ?? null })
    const [panels] = useState(() => new Set<BackHandler>())

    // Tabs share one history entry. Nested project controls consume Back first.
    useBlocker({
        disabled: !manager,
        enableBeforeUnload: false,
        shouldBlockFn: ({ action }) => {
            if (action !== 'BACK') return false
            const close = Array.from(panels).at(-1)
            if (!close) {
                // A browser gesture doesn't move focus like a click on the header.
                if (manager === 'models' && document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
                return false
            }
            close()
            return true
        },
    })

    function setManager(next: Manager | null) {
        if (next === manager) return
        if (!next) return history.back()
        const { href, state } = history.location
        const update = manager ? history.replace : history.push
        update(href, { ...state, sessionManager: next })
    }

    return <Navigation.Provider value={{
        manager, setManager, panels,
        closeAfterSelection: () => history.back({ ignoreBlocker: true }),
    }}>{children}</Navigation.Provider>
}

export function useSessionManager() {
    const navigation = useContext(Navigation)
    const [manager, setManager] = useState<Manager | null>(null)
    return navigation ?? { manager, setManager, closeAfterSelection: () => setManager(null) }
}

export function useManagerPanel(open: boolean, close: BackHandler) {
    const panels = useContext(Navigation)?.panels
    const latest = useRef(close)
    useLayoutEffect(() => { latest.current = close })
    useLayoutEffect(() => {
        if (!open || !panels) return
        const handler = () => latest.current()
        panels.add(handler)
        return () => { panels.delete(handler) }
    }, [open, panels])
}

// Radix would otherwise dismiss the popover on pointerdown before the Back click.
export function keepOpenForBack(event: Event) {
    if (event.target instanceof Element && event.target.closest('[data-manager-back]')) event.preventDefault()
}
