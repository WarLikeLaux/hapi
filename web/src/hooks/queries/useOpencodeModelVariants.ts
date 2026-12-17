import { useQuery } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import type { OpencodeModelVariantsResponse } from '@/types/api'
import { queryKeys } from '@/lib/query-keys'

class EmptyVariantCatalog extends Error {}

export function useOpencodeModelVariants(args: {
    api: ApiClient | null
    machineId?: string | null
    /** Requesting directory — the variant catalog respects project-level opencode config, so only same-cwd servers are reused. */
    cwd?: string | null
    enabled?: boolean
}): {
    variants: Record<string, string[]> | null
    isLoading: boolean
    error: string | null
    refetch: () => void
} {
    const { api, machineId, cwd } = args
    const enabled = Boolean(args.enabled && api && machineId)

    const query = useQuery({
        queryKey: [...queryKeys.machineOpencodeModelVariants(machineId ?? 'unknown'), cwd ?? null],
        queryFn: async (): Promise<OpencodeModelVariantsResponse> => {
            if (!api) {
                throw new Error('API unavailable')
            }
            if (!machineId) {
                throw new Error('OpenCode model variants target unavailable')
            }
            const response = await api.getMachineOpencodeModelVariants(machineId, cwd)
            if (!response.success) throw new Error(response.error ?? 'Failed to load OpenCode model variants')
            // A cold OpenCode server can return success before it has loaded any
            // providers. Retry the whole empty map, never a missing model key.
            if (!response.variants || !Object.keys(response.variants).length) {
                throw new EmptyVariantCatalog('Empty OpenCode variant catalog')
            }
            return response
        },
        enabled,
        staleTime: 30_000,
        retry: (count, error) => error instanceof EmptyVariantCatalog && count < 3,
        retryDelay: attempt => 500 * 2 ** attempt,
    })

    return {
        variants: query.data?.variants ?? null,
        isLoading: query.isLoading,
        error: query.error?.message ?? null,
        refetch: () => { void query.refetch() },
    }
}
