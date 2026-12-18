import { useQuery } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import type { CursorModelSummary } from '@/types/api'
import { queryKeys } from '@/lib/query-keys'

export function useCursorModelsForMachine(args: {
    api: ApiClient | null
    machineId?: string | null
    enabled?: boolean
}): {
    availableModels: CursorModelSummary[]
    cliModelSkus: CursorModelSummary[]
    currentModelId: string | null
    isLoading: boolean
    error: string | null
    refetch: () => void
} {
    const { api, machineId } = args
    const enabled = Boolean(args.enabled && api && machineId)

    const query = useQuery({
        queryKey: machineId
            ? queryKeys.machineCursorModels(machineId)
            : ['machine-cursor-models', 'unknown'] as const,
        queryFn: async () => {
            if (!api) {
                throw new Error('API unavailable')
            }
            if (!machineId) {
                throw new Error('Cursor models target unavailable')
            }
            const response = await api.getMachineCursorModels(machineId)
            if (!response.success || !response.availableModels?.length) {
                throw new Error(response.error ?? 'No Cursor models returned')
            }
            return response
        },
        enabled,
        staleTime: 60_000,
        gcTime: 24 * 60 * 60_000,
        retry: false,
    })

    const catalog = enabled && !query.error ? query.data : undefined
    return {
        availableModels: catalog?.availableModels ?? [],
        cliModelSkus: catalog?.cliModelSkus ?? [],
        currentModelId: catalog?.currentModelId ?? null,
        isLoading: enabled && query.isLoading,
        error: enabled ? query.error?.message ?? null : null,
        refetch: () => {
            void query.refetch()
        }
    }
}
