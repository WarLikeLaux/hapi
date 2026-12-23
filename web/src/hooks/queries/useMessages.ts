import { useCallback, useEffect, useLayoutEffect, useSyncExternalStore } from 'react'
import type { ApiClient } from '@/api/client'
import type { DecryptedMessage } from '@/types/api'
import {
    activateMessageWindow,
    cancelOlderMessageLoad,
    fetchOlderMessages,
    getMessageWindowState,
    setMessageViewMode,
    subscribeMessageWindow,
    syncTailMessages,
    type MessageViewMode,
    type MessageWindowState,
    type OlderLoadOutcome,
} from '@/lib/message-window-store'

export const EMPTY_STATE: MessageWindowState = {
    sessionId: 'unknown',
    messages: [],
    hasMore: false,
    resourceBudgetReached: false,
    requiresLatestReset: false,
    oldestSeq: null,
    newestSeq: null,
    epoch: null,
    isSyncingTail: false,
    isLoadingMore: false,
    warning: null,
    viewMode: 'tail',
    messagesVersion: 0,
    historyVersion: 0,
    tailRevision: 0,
}

export function useMessages(api: ApiClient | null, sessionId: string | null): {
    messages: DecryptedMessage[]
    readThroughRevision?: number
    warning: string | null
    isSyncingTail: boolean
    /** Cached re-entry: the authoritative latest-page fetch is still in flight. */
    isCatchingUpFromCache: boolean
    /**
     * Cached re-entry fast path: activation kept a hydrated tail window with a
     * usable cursor (viewMode 'tail', no requiresLatestReset). The rendered
     * rows are the best available tail, so the thread's first frame can land
     * at the bottom without waiting for the initial sync key. A retained
     * history window being re-activated keeps requiresLatestReset and is
     * deliberately excluded — its rows may sit mid-history.
     */
    cachedTailFirstFrame: boolean
    isLoadingMore: boolean
    hasMore: boolean
    resourceBudgetReached: boolean
    hasNewerMessages: boolean
    viewMode: MessageViewMode
    messagesVersion: number
    historyVersion: number
    tailRevision: number
    loadMore: (onBeforeApply?: (historyVersion: number) => boolean) => Promise<OlderLoadOutcome>
    cancelLoadMore: () => void
    refetch: () => Promise<void>
    setViewMode: (mode: MessageViewMode) => void
} {
    const state = useSyncExternalStore(
        useCallback((listener) => {
            if (!sessionId) return () => {}
            return subscribeMessageWindow(sessionId, listener)
        }, [sessionId]),
        useCallback(() => sessionId ? getMessageWindowState(sessionId) : EMPTY_STATE, [sessionId]),
        () => EMPTY_STATE
    )

    useLayoutEffect(() => {
        if (sessionId) {
            activateMessageWindow(sessionId)
        }
    }, [sessionId])

    useEffect(() => {
        if (api && sessionId) {
            void syncTailMessages(api, sessionId)
        }
    }, [api, sessionId])

    const loadMore = useCallback(async (onBeforeApply?: (historyVersion: number) => boolean) => {
        if (!api || !sessionId) {
            return { kind: 'stopped', reason: 'unavailable' } as const
        }
        return await fetchOlderMessages(api, sessionId, { onBeforeApply })
    }, [api, sessionId])

    const cancelLoadMore = useCallback(() => {
        if (sessionId) {
            cancelOlderMessageLoad(sessionId)
        }
    }, [sessionId])

    const refetch = useCallback(async () => {
        if (!api || !sessionId) return
        await syncTailMessages(api, sessionId, { ensureAfterCurrent: true })
    }, [api, sessionId])

    const setViewMode = useCallback((mode: MessageViewMode) => {
        if (!sessionId) return
        const previousMode = getMessageWindowState(sessionId).viewMode
        setMessageViewMode(sessionId, mode)
        if (mode === 'tail' && previousMode !== 'tail' && api) {
            void syncTailMessages(api, sessionId, { ensureAfterCurrent: true })
        }
    }, [api, sessionId])

    return {
        messages: state.messages,
        readThroughRevision: state.readThroughRevision,
        warning: state.warning,
        isSyncingTail: state.isSyncingTail,
        isCatchingUpFromCache: state.isSyncingTail && state.messages.length > 0,
        cachedTailFirstFrame: state.viewMode === 'tail' && state.newestSeq !== null && state.messages.length > 0,
        isLoadingMore: state.isLoadingMore,
        hasMore: state.hasMore,
        resourceBudgetReached: state.resourceBudgetReached,
        hasNewerMessages: state.viewMode === 'history' && state.requiresLatestReset,
        viewMode: state.viewMode,
        messagesVersion: state.messagesVersion,
        historyVersion: state.historyVersion,
        tailRevision: state.tailRevision,
        loadMore,
        cancelLoadMore,
        refetch,
        setViewMode,
    }
}
