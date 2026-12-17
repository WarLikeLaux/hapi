import { useMemo } from 'react'
import { createProjectLookup } from '@/lib/sessionProjectLabel'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ApiClient, ProjectIdentity, ProjectPreference } from '@/api/client'
import { clearMessageWindow } from '@/lib/message-window-store'
import { queryKeys } from '@/lib/query-keys'
import type { SessionsResponse } from '@/types/api'

const key = queryKeys.projectPreferences
const emptyProjects: ProjectPreference[] = []

export function useProjectPreferences(api: ApiClient | null) {
    const client = useQueryClient()
    const query = useQuery({
        queryKey: key,
        queryFn: () => api!.getProjectPreferences(),
        enabled: Boolean(api),
        staleTime: 30_000,
    })
    const projects = query.data?.projects ?? emptyProjects
    const { projectFor, aliasFor } = useMemo(() => createProjectLookup(projects), [projects])

    async function save(projects: ProjectPreference[]) {
        if (!api) throw new Error('API unavailable')
        const result = await api.saveProjectPreferences(projects)
        client.setQueryData(key, result)
    }
    async function removeProject(project: ProjectIdentity, revision: string) {
        if (!api) throw new Error('API unavailable')
        const { projects, deletedSessionIds } = await api.deleteProject(project, revision)
        await Promise.all([
            client.cancelQueries({ queryKey: key }),
            client.cancelQueries({ queryKey: queryKeys.sessions, exact: true }),
        ])
        client.setQueryData(key, { projects })
        const deleted = new Set(deletedSessionIds)
        client.setQueryData<SessionsResponse>(queryKeys.sessions, current => current && ({
            ...current, sessions: current.sessions.filter(session => !deleted.has(session.id)),
        }))
        for (const id of deletedSessionIds) {
            client.removeQueries({ queryKey: queryKeys.session(id) })
            clearMessageWindow(id)
        }
        void client.invalidateQueries({ queryKey: queryKeys.sessions })
    }

    return { removeProject, projects, projectFor, aliasFor, loading: Boolean(api) && query.isLoading, error: query.error, retry: query.refetch, save }
}
