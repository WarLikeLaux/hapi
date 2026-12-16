import { skipToken, useQuery } from '@tanstack/react-query'
import { getDeprecatedOpencodeModelReplacement } from '@hapi/protocol'
import type { OpencodeModelsResponse } from '@hapi/protocol/apiTypes'
import { useMemo } from 'react'
import type { ApiClient } from '@/api/client'
import type { OpencodeModelSummary } from '@/types/api'
import { resolveModelDisplayLabel, getOpencodeModelDisplayName } from '@/lib/modelChipLabel'
import { queryKeys } from '@/lib/query-keys'
import { useModelPreferencesQuery } from './useModelPreferencesQuery'
import { useOpencodeModelsForCwd } from './useOpencodeModelsForCwd'

export function shouldRetryOpencodeModelsQuery(failureCount: number): boolean {
    return failureCount < 3
}

const EMPTY_MODELS: OpencodeModelSummary[] = []
const MAX_OPENCODE_MODEL_DISCOVERY_POLLS = 10

export function getOpencodeModelsRefetchInterval(
    enabled: boolean,
    data: OpencodeModelsResponse | undefined,
    pollCount: number
): 1000 | false {
    if (!enabled || pollCount >= MAX_OPENCODE_MODEL_DISCOVERY_POLLS) {
        return false
    }
    if (!data) {
        return 1000
    }
    if (data.success === false) {
        return 1000
    }
    return (data.availableModels?.length ?? 0) > 0 ? false : 1000
}

export function useOpencodeSessionModels(args: {
    api: ApiClient | null
    sessionId: string
    enabled: boolean
    active: boolean
    model?: string | null
    machineId?: string | null
    cwd?: string | null
}) {
    const { api, sessionId } = args
    const enabled = Boolean(args.enabled && api)
    const catalogEnabled = Boolean(enabled && args.active && sessionId)
    const { data: catalog } = useQuery({
        queryKey: queryKeys.sessionOpencodeModels(sessionId),
        queryFn: api && catalogEnabled ? () => api.getSessionOpencodeModels(sessionId) : skipToken,
        staleTime: 30_000,
        retry: (failureCount) => shouldRetryOpencodeModelsQuery(failureCount),
        refetchInterval: (query) => getOpencodeModelsRefetchInterval(
            catalogEnabled,
            query.state.data,
            query.state.dataUpdateCount + query.state.errorUpdateCount
        ),
    })
    const { data: preferences } = useModelPreferencesQuery(api, enabled)
    const modelId = args.model?.trim() || (catalogEnabled ? catalog?.currentModelId ?? null : null)
    // An attached ACP session may keep its startup list for the life of the
    // process. Use the runner's periodically refreshed catalog for choices.
    const projectCatalog = useOpencodeModelsForCwd({
        api,
        machineId: args.machineId,
        cwd: args.cwd,
        enabled: catalogEnabled,
    })
    const availableModels = !catalogEnabled ? EMPTY_MODELS
        : projectCatalog.hasCatalog ? projectCatalog.availableModels
        : catalog?.availableModels ?? EMPTY_MODELS
    return useMemo(() => {
        const saved = new Map(preferences?.preferences
            .filter((row) => row.agent === 'opencode')
            .map((row) => [row.modelId, row]))
        const available = new Map(availableModels
            .filter(entry => !getDeprecatedOpencodeModelReplacement(entry.modelId))
            .map(entry => [entry.modelId, entry]))
        const labelFor = (id: string) => resolveModelDisplayLabel(getOpencodeModelDisplayName(id, available.get(id)?.name), saved.get(id)?.alias)

        const options: Array<{ value: string; label: string }> = []
        const pins = new Set<string>()
        for (const [id, preference] of saved) {
            if (preference.pinned && !preference.hidden && available.has(id)) {
                pins.add(id)
                options.push({ value: id, label: labelFor(id) })
            }
        }
        for (const id of available.keys()) {
            if (!pins.has(id) && (id === modelId || !saved.get(id)?.hidden)) {
                options.push({ value: id, label: labelFor(id) })
            }
        }
        const label = modelId ? labelFor(modelId) : null
        if (modelId && label && !getDeprecatedOpencodeModelReplacement(modelId) && !options.some((option) => option.value === modelId)) {
            options.unshift({ value: modelId, label })
        }
        return { modelId, label, options, pinnedIds: [...pins] }
    }, [availableModels, modelId, preferences])
}
