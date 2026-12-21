import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '@/api/client'
import { queryKeys } from '@/lib/query-keys'
import { useExternalMessages } from './useExternalMessages'

describe('useExternalMessages', () => {
    it('reopens at the latest ten even when an expanded snapshot is cached', () => {
        const client = new QueryClient()
        const messages = Array.from({ length: 40 }, (_, i) => ({ id: String(i) }))
        client.setQueryData(queryKeys.externalMessages('chat'), { messages, participants: [], hasOlder: false })
        const wrapper = ({ children }: PropsWithChildren) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
        )
        const { result } = renderHook(() => useExternalMessages(null, 'chat'), { wrapper })
        expect(result.current.data?.messages).toEqual(messages.slice(-10))
        expect(result.current.data?.hasOlder).toBe(true)
    })

    it('marks a conversation read on mount even when its cached snapshot is fresh', async () => {
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false, staleTime: 5_000 } }
        })
        const cached = { messages: [], participants: [] }
        const refreshed = { messages: [], participants: [] }
        queryClient.setQueryData(queryKeys.externalMessages('telegram:user:1'), cached)
        const getExternalMessages = vi.fn().mockResolvedValue(refreshed)
        const api = { getExternalMessages } as unknown as ApiClient
        const wrapper = ({ children }: PropsWithChildren) => (
            <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        )

        const { result } = renderHook(
            () => useExternalMessages(api, 'telegram:user:1'),
            { wrapper }
        )

        expect(result.current.data).toBe(cached)
        await waitFor(() => expect(getExternalMessages).toHaveBeenCalledTimes(1))
        expect(getExternalMessages).toHaveBeenCalledWith('telegram:user:1')
    })
})
