import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import type { ExternalConversation } from '@hapi/protocol/messengers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useExternalConversationInvalidation } from './useExternalConversationInvalidation'
import { queryKeys } from '@/lib/query-keys'

const conversation: ExternalConversation = {
    id: 'telegram:user:1',
    provider: 'telegram',
    remoteId: 'user:1',
    title: 'Friend',
    kind: 'direct',
    selected: true,
    lastMessageAt: 100,
    lastMessagePreview: 'First',
    unreadCount: 0,
    avatarDataUrl: null
}

describe('useExternalConversationInvalidation', () => {
    afterEach(() => vi.useRealTimers())

    it('combines nearby chat events into one list refresh without losing later updates', async () => {
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        const fetchConversations = vi.fn().mockResolvedValue([conversation])
        const wrapper = ({ children }: PropsWithChildren) => (
            <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        )
        const { result } = renderHook(() => {
            useQuery({ queryKey: queryKeys.externalConversations, queryFn: fetchConversations })
            return useExternalConversationInvalidation()
        }, { wrapper })
        await waitFor(() => expect(fetchConversations).toHaveBeenCalledTimes(1))
        act(() => {
            result.current(true)
            result.current()
            result.current(true)
        })
        await waitFor(() => expect(fetchConversations).toHaveBeenCalledTimes(2))
        act(() => result.current())
        await waitFor(() => expect(fetchConversations).toHaveBeenCalledTimes(3))
    })
})
