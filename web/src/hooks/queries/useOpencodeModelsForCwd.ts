import { useQuery } from '@tanstack/react-query'
import { getDeprecatedOpencodeModelReplacement } from '@hapi/protocol'
import type { OpencodeModelsResponse } from '@hapi/protocol/apiTypes'
import type { ApiClient } from '@/api/client'
import type { OpencodeModelSummary } from '@/types/api'
import { queryKeys } from '@/lib/query-keys'

function filterOpencodeCatalog(data: OpencodeModelsResponse): OpencodeModelsResponse {
    return {
        ...data,
        availableModels: data.availableModels?.filter(model => !getDeprecatedOpencodeModelReplacement(model.modelId)),
    }
}

export function useOpencodeModelsForCwd(args: {
    api: ApiClient | null
    machineId?: string | null
    cwd?: string | null
    enabled?: boolean
}): {
    availableModels: OpencodeModelSummary[]
    currentModelId: string | null
    isLoading: boolean
    error: string | null
    hasCatalog: boolean
    refetch: () => void
} {
    const { api, machineId, cwd } = args
    const trimmedCwd = typeof cwd === 'string' ? cwd.trim() : ''
    const enabled = Boolean(args.enabled && api && machineId && trimmedCwd)

    const query = useQuery({
        queryKey: machineId && trimmedCwd
            ? queryKeys.machineOpencodeModelsForCwd(machineId, trimmedCwd)
            : ['machine-opencode-models', 'unknown', 'unknown'] as const,
        queryFn: async () => {
            if (!api) {
                throw new Error('API unavailable')
            }
            if (!machineId || !trimmedCwd) {
                throw new Error('OpenCode models target unavailable')
            }
            const response = await api.getMachineOpencodeModelsForCwd(machineId, trimmedCwd)
            if (!response.success) {
                throw new Error(response.error ?? 'Failed to load OpenCode models')
            }
            return response
        },
        enabled,
        select: filterOpencodeCatalog,
        staleTime: 30_000,
        refetchInterval: 5 * 60_000,
        retry: false,
    })

    return {
        availableModels: query.data?.availableModels ?? [],
        currentModelId: query.data?.currentModelId ?? null,
        isLoading: enabled && query.isLoading,
        hasCatalog: query.data?.success === true && query.data.availableModels !== undefined,
        error: enabled ? query.error?.message ?? null : null,
        refetch: () => {
            void query.refetch()
        }
    }
}
