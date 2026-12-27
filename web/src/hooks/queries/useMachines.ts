import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import type { ApiClient } from '@/api/client'
import type { Machine } from '@/types/api'
import { sortMachinesByOrder } from '@/lib/machine-order'
import { queryKeys } from '@/lib/query-keys'
import { readMachinesWithLiveUpdates } from '@/lib/machineListRead'

const MACHINE_LIST_TIMEOUT_MS = 15_000

export type MachineListState = 'loading' | 'refreshing' | 'error' | 'stale' | 'ready'

const EMPTY_MACHINES: Machine[] = []

export function useMachines(api: ApiClient | null, enabled: boolean): {
    machines: Machine[]
    machineOrder: string[]
    defaultMachineId: string | undefined
    machineOrderLoaded: boolean
    machineOrderError: boolean
    isLoading: boolean
    listState: MachineListState
    error: string | null
    refetch: () => Promise<unknown>
} {
    const client = useQueryClient()
    const query = useQuery({
        queryKey: queryKeys.machines,
        queryFn: async ({ signal }) => {
            if (!api) {
                throw new Error('API unavailable')
            }
            const request = new AbortController()
            const cancel = () => request.abort(signal.reason)
            if (signal.aborted) cancel()
            else signal.addEventListener('abort', cancel, { once: true })
            const timer = setTimeout(() => request.abort(new Error('Machine list request timed out')), MACHINE_LIST_TIMEOUT_MS)
            try {
                return await readMachinesWithLiveUpdates(client, () => api.getMachines(request.signal))
            } finally {
                clearTimeout(timer)
                signal.removeEventListener('abort', cancel)
            }
        },
        enabled: Boolean(api && enabled),
        retry: 1,
    })
    const orderQuery = useQuery({
        queryKey: queryKeys.machineOrder,
        queryFn: ({ signal }) => {
            if (!api) throw new Error('API unavailable')
            return api.getMachineOrder(signal)
        },
        enabled: Boolean(api && enabled),
        refetchOnWindowFocus: true,
    })
    const availableMachines = query.data?.machines ?? EMPTY_MACHINES
    const machineOrder = useMemo(() => Array.from(new Set([
        ...(orderQuery.data?.machineIds ?? []),
        ...availableMachines.map(machine => machine.id),
    ])), [availableMachines, orderQuery.data])
    const machines = useMemo(
        () => sortMachinesByOrder(availableMachines, orderQuery.data?.machineIds ?? [], machine => machine.id),
        [availableMachines, orderQuery.data]
    )

    const listState: MachineListState = query.isRefetching && !query.isRefetchError ? 'refreshing'
        : query.fetchStatus !== 'idle' ? 'loading'
        : query.isLoadingError ? 'error'
        : query.failureCount > 0 ? 'stale'
        : 'ready'
    return {
        machines,
        machineOrder,
        defaultMachineId: availableMachines[0]?.id,
        machineOrderLoaded: orderQuery.data !== undefined,
        machineOrderError: orderQuery.isError,
        isLoading: query.isLoading,
        listState,
        error: query.error instanceof Error ? query.error.message : query.error ? 'Failed to load machines' : null,
        refetch: query.refetch,
    }
}
