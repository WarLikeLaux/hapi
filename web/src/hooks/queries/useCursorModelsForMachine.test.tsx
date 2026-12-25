import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '@/api/client'
import { useCursorModelsForMachine } from './useCursorModelsForMachine'

function wrapper(queryClient: QueryClient) {
    return ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
}

describe('useCursorModelsForMachine', () => {
    it('keeps ordinary fetches on the cached catalog and sends refresh only for retry', async () => {
        const getMachineCursorModels = vi.fn(async () => ({
            success: true,
            availableModels: [{ modelId: 'grok-4.7[fast=false]', name: 'grok-4.7' }],
            currentModelId: 'grok-4.7[fast=false]'
        }))
        const api = { getMachineCursorModels } as unknown as ApiClient
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

        const { result } = renderHook(() => useCursorModelsForMachine({
            api,
            machineId: 'machine-1',
            enabled: true
        }), { wrapper: wrapper(queryClient) })

        await waitFor(() => expect(result.current.availableModels).toHaveLength(1))
        expect(getMachineCursorModels).toHaveBeenLastCalledWith('machine-1', { refresh: false })

        act(() => { result.current.refetch() })
        await waitFor(() => expect(getMachineCursorModels).toHaveBeenCalledTimes(2))
        expect(getMachineCursorModels).toHaveBeenLastCalledWith('machine-1', { refresh: true })

        await queryClient.refetchQueries({ queryKey: ['machine-cursor-models', 'machine-1'] })
        expect(getMachineCursorModels).toHaveBeenLastCalledWith('machine-1', { refresh: false })
        queryClient.clear()
    })

    it('does not share a catalog between machines', async () => {
        const getMachineCursorModels = vi.fn(async (machineId: string) => ({
            success: true,
            availableModels: [{ modelId: machineId }],
            currentModelId: machineId
        }))
        const api = { getMachineCursorModels } as unknown as ApiClient
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        const shared = wrapper(queryClient)

        const first = renderHook(() => useCursorModelsForMachine({ api, machineId: 'r3', enabled: true }), { wrapper: shared })
        const second = renderHook(() => useCursorModelsForMachine({ api, machineId: 'lenovo', enabled: true }), { wrapper: shared })

        await waitFor(() => expect(first.result.current.currentModelId).toBe('r3'))
        await waitFor(() => expect(second.result.current.currentModelId).toBe('lenovo'))
        expect(getMachineCursorModels).toHaveBeenCalledTimes(2)
        queryClient.clear()
    })
})
