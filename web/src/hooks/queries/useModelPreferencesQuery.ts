import { skipToken, useQuery } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import { queryKeys } from '@/lib/query-keys'

export function useModelPreferencesQuery(api: ApiClient | null, enabled: boolean) {
    return useQuery({
        queryKey: queryKeys.modelPreferences,
        queryFn: enabled && api ? () => api.getModelPreferences() : skipToken,
    })
}
