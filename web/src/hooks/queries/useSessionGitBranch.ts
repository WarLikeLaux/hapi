import { useQuery } from '@tanstack/react-query'
import type { ApiClient } from '@/api/client'
import { getCurrentBranchV2, parseStatusSummaryV2 } from '@/lib/gitParsers'
import { queryKeys } from '@/lib/query-keys'

export function readDisplayGitBranch(statusOutput: string): string | null {
    const summary = parseStatusSummaryV2(statusOutput)
    const branch = getCurrentBranchV2(summary)
    if (branch) return branch
    if (summary.branch.head === '(detached)') {
        const oid = summary.branch.oid
        return oid && oid !== '(initial)' ? `detached@${oid.slice(0, 7)}` : 'detached HEAD'
    }
    return null
}

export function shouldKeepPollingGitBranch(active: boolean, error: unknown): boolean {
    if (!active) return false
    if (error instanceof Error
        && /not a git repository|not a git|path not available/i.test(error.message)) {
        return false
    }
    return true
}

export function useMachineGitBranch(api: ApiClient, machineId: string | null, path: string): string | null {
    const query = useQuery({
        queryKey: queryKeys.machineGitBranch(machineId, path),
        enabled: Boolean(machineId && path),
        queryFn: async () => {
            if (!machineId) return null
            const result = await api.getMachineGitBranch(machineId, path)
            return result.success ? readDisplayGitBranch(result.stdout ?? '') : null
        },
        staleTime: 0,
        refetchInterval: query => query.state.data ? 30_000 : false,
        retry: false,
    })
    return query.isError ? null : query.data ?? null
}

function useSessionGitInfo(
    api: ApiClient | null,
    sessionId: string,
    active: boolean,
    enabled = true,
    cacheScope = sessionId
): { branch: string | null; createMergeRequestUrl: string | null; mergeRequestUrl: string | null } | null {
    return useQuery({
        queryKey: queryKeys.gitBranch(cacheScope),
        queryFn: async () => {
            if (!api || typeof api.getGitStatus !== 'function') return null
            const result = await api.getGitStatus(sessionId, true)
            if (!result.success) {
                throw new Error(result.error ?? result.stderr ?? 'Git branch unavailable')
            }
            return {
                branch: readDisplayGitBranch(result.stdout ?? ''),
                createMergeRequestUrl: result.createMergeRequestUrl ?? null,
                mergeRequestUrl: result.mergeRequestUrl ?? null,
            }
        },
        enabled: Boolean(enabled && api && typeof api.getGitStatus === 'function'),
        staleTime: 15_000,
        // A session rooted outside any git repo (e.g. ~/code itself) fails
        // every poll with "not a git repository". Stop the interval for
        // those so they don't spam git-status RPCs forever; transient errors
        // keep polling.
        refetchInterval: (query) =>
            shouldKeepPollingGitBranch(active, query.state.error) ? 30_000 : false,
        retry: false,
    }).data ?? null
}

export function useSessionGitBranch(
    api: ApiClient | null,
    sessionId: string,
    active: boolean,
    enabled = true,
    cacheScope = sessionId
): string | null {
    const info = useSessionGitInfo(api, sessionId, active, enabled, cacheScope)

    return info?.branch ?? null
}

export function useSessionGitLabCreateMergeRequestUrl(
    api: ApiClient | null,
    sessionId: string,
    active: boolean,
    enabled = true,
    cacheScope = sessionId
): string | null {
    const info = useSessionGitInfo(api, sessionId, active, enabled, cacheScope)

    return info?.createMergeRequestUrl ?? null
}

export function useSessionGitLabMergeRequestUrl(
    api: ApiClient | null,
    sessionId: string,
    active: boolean,
    enabled = true,
    cacheScope = sessionId
): string | null {
    return useSessionGitInfo(api, sessionId, active, enabled, cacheScope)?.mergeRequestUrl ?? null
}
