import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import type { ApiClient } from '@/api/client'
import type { Machine } from '@/types/api'
import { sortMachinesByOrder } from '@/lib/machine-order'
import { queryKeys } from '@/lib/query-keys'

const EMPTY_MACHINES: Machine[] = []

export function useMachines(api: ApiClient | null, enabled: boolean): {
    machines: Machine[]
    machineOrder: string[]
    defaultMachineId: string | undefined
    machineOrderLoaded: boolean
    machineOrderError: boolean
    isLoading: boolean
    error: string | null
    refetch: () => Promise<unknown>
} {
    const query = useQuery({
        queryKey: queryKeys.machines,
        queryFn: async () => {
            if (!api) {
                throw new Error('API unavailable')
            }
            return await api.getMachines()
        },
        enabled: Boolean(api && enabled),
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

    return {
        machines,
        machineOrder,
        defaultMachineId: availableMachines[0]?.id,
        machineOrderLoaded: orderQuery.data !== undefined,
        machineOrderError: orderQuery.isError,
        isLoading: query.isLoading,
        error: query.error instanceof Error ? query.error.message : query.error ? 'Failed to load machines' : null,
        refetch: query.refetch,
    }
}
