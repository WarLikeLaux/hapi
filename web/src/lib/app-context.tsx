import { createContext, useContext, type ReactNode } from 'react'
import type { ApiClient } from '@/api/client'

export type AppContextValue = {
    api: ApiClient
    token: string
    baseUrl: string
    unreadChatsCount?: number
    isHubConnected?: boolean
    titleSuggestionAvailable?: boolean
}

const AppContext = createContext<AppContextValue | null>(null)

export function AppContextProvider(props: {
    value: AppContextValue
    children: ReactNode
}) {
    return (
        <AppContext.Provider value={props.value}>
            {props.children}
        </AppContext.Provider>
    )
}

export function useHubClock() {
    return useContext(AppContext)?.api.hubClock
}

export function useAppContext(): AppContextValue {
    const context = useContext(AppContext)
    if (!context) {
        throw new Error('AppContext is not available')
    }
    return context
}

export function useOptionalAppContext(): AppContextValue | null {
    return useContext(AppContext)
}
