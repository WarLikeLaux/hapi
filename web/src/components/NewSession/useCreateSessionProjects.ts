import { defaultProjectPreference } from '@/lib/sessionProjectLabel'
import { useMemo } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import type { ApiClient, ProjectPreference } from '@/api/client'
import { getSessionUserActivityAt } from '@/components/SessionList'
import { useMachineLabels } from '@/hooks/useMachineLabels'
import { compareProjectOrder, getProjectPaths, type SessionContextOptionsForPaths } from '@/hooks/useProjectPaths'
import type { Machine, SessionSummary } from '@/types/api'

export type ProjectPathStatus = 'available' | 'missing' | 'outside' | 'offline' | 'unknown'

export type CreateSessionProject = ProjectPreference & {
    key: string
    host: string
    status: ProjectPathStatus
    activity: number
}

export function projectKey(machineId: string, path: string): string {
    return JSON.stringify([machineId, path])
}

export { defaultProjectPreference }

/** Move to the target index, freezing only the affected prefix and any previously ranked tail. */
export function moveProject(
    preferences: readonly ProjectPreference[],
    group: readonly ProjectPreference[],
    from: number,
    to: number,
): ProjectPreference[] {
    const ordered = [...group]
    const [moving] = ordered.splice(from, 1)
    ordered.splice(to, 0, moving)
    const next = new Map(preferences.map(project => [projectKey(project.machineId, project.path), project]))
    const end = Math.max(from, to, group.findLastIndex(project => project.manualOrder !== undefined))
    for (let index = 0; index <= end; index++) {
        const { machineId, path } = ordered[index]
        const key = projectKey(machineId, path)
        const current = next.get(key) ?? defaultProjectPreference(machineId, path)
        next.set(key, { ...current, manualOrder: index })
    }
    return [...next.values()]
}

export function useCreateSessionProjects(
    api: ApiClient,
    machines: Machine[],
    sessions: readonly SessionSummary[],
    options: SessionContextOptionsForPaths,
    enabled: boolean,
    machinesLoading: boolean,
) {
    const labels = useMachineLabels(machines)
    // The machines endpoint only returns online runners. A new browser may not have cached their names yet.
    const needsLabel = (machineId?: string) => machineId && !labels[machineId]
    const { data: savedLabels } = useQuery({
        queryKey: ['project-machine-labels'],
        enabled: enabled && !machinesLoading && Boolean(
            options.projects?.some(project => needsLabel(project.machineId))
            || sessions.some(session => needsLabel(session.metadata?.machineId))
        ),
        queryFn: ({ signal }) => api.getProjectMachineLabels(signal),
        staleTime: 60_000,
        retry: false,
    })
    const inventory = useMemo(() => {
        if (!enabled) return []
        const groups = new Map<string, { machineId: string; online: boolean; sessions: SessionSummary[]; configured: ProjectPreference[] }>()
        for (const machine of machines) {
            groups.set(machine.id, { machineId: machine.id, online: machine.active !== false, sessions: [], configured: [] })
        }
        const groupFor = (machineId: string) => {
            const existing = groups.get(machineId)
            if (existing) return existing
            const group = { machineId, online: false, sessions: [], configured: [] }
            groups.set(machineId, group)
            return group
        }
        for (const session of sessions) {
            if (session.metadata?.machineId && session.metadata.path?.trim()) groupFor(session.metadata.machineId).sessions.push(session)
        }
        for (const project of options.projects ?? []) groupFor(project.machineId).configured.push(project)

        return [...groups.values()].map(({ machineId, online, sessions, configured }) => {
            const { workPaths, recentPaths } = getProjectPaths(
                sessions, machineId, { ...options, projects: configured }, Infinity
            )
            const configuredByPath = new Map(configured.map(project => [project.path, project]))
            const activity = new Map<string, number>()
            for (const session of sessions) {
                const path = session.metadata!.path.trim()
                activity.set(path, Math.max(activity.get(path) ?? 0, getSessionUserActivityAt(session) || 0))
            }
            const host = labels[machineId] ?? savedLabels?.[machineId] ?? machineId.slice(0, 8)
            const paths = [...new Set([...workPaths, ...recentPaths, ...configuredByPath.keys()])].sort()
            const rows = paths.map(path => ({
                ...(configuredByPath.get(path) ?? defaultProjectPreference(machineId, path)),
                key: projectKey(machineId, path),
                host,
                activity: activity.get(path) ?? 0,
            }))
            return { machineId, host, online, paths, rows, workPaths, recentPaths }
        })
    }, [enabled, machines, sessions, options.workAliases, options.projectOverrides, options.projects, labels, savedLabels])

    const checks = useQueries({
        queries: inventory.map(group => ({
            queryKey: ['create-session-project-paths', group.machineId, group.paths],
            enabled: group.online && group.paths.length > 0,
            queryFn: async ({ signal }) => {
                const statuses = new Map<string, ProjectPathStatus>()
                for (let i = 0; i < group.paths.length && !signal.aborted; i += 1000) {
                    const paths = group.paths.slice(i, i + 1000)
                    const result = await api.checkMachinePathsExists(group.machineId, paths)
                    const outside = new Set(result.outsideWorkspaceRoots)
                    const missing = new Set(result.missingPaths)
                    for (const path of paths) {
                        if (outside.has(path)) statuses.set(path, 'outside')
                        else if (result.exists[path] === true) statuses.set(path, 'available')
                        else if (missing.has(path)) statuses.set(path, 'missing')
                    }
                }
                return statuses
            },
            retry: false,
        })),
    })
    const configuredOrder = new Map((options.projects ?? []).map((project, index) => [projectKey(project.machineId, project.path), index]))
    const projects: CreateSessionProject[] = []
    const working: CreateSessionProject[] = []
    const recent: CreateSessionProject[] = []
    for (const [index, group] of inventory.entries()) {
        const check = checks[index]
        const byPath = new Map(group.rows.map(row => {
            const status: ProjectPathStatus = !group.online && !machinesLoading ? 'offline' :
                check.isError ? 'unknown' : check.data?.get(row.path) ?? 'unknown'
            return [row.path, { ...row, status }]
        }))
        projects.push(...byPath.values())
        if (check.isLoading || (!group.online && machinesLoading)) continue
        for (const [paths, list] of [[group.workPaths, working], [group.recentPaths, recent]] as const) {
            for (const path of paths) {
                const row = byPath.get(path)!
                // Going offline keeps the whole list visible. Online history still requires a verified path.
                if (row.status === 'available' || row.status === 'offline' || configuredOrder.has(row.key)) list.push(row)
            }
        }
    }
    const sinceYesterday = Date.now() - 24 * 60 * 60 * 1000
    const comparePinsAndActivity = (a: CreateSessionProject, b: CreateSessionProject) =>
        compareProjectOrder(a, b) ||
        (a.priority ? configuredOrder.get(a.key)! - configuredOrder.get(b.key)! : 0) ||
        Number(b.activity > sinceYesterday) - Number(a.activity > sinceYesterday)
    working.sort(comparePinsAndActivity)
    recent.sort((a, b) => comparePinsAndActivity(a, b) || b.activity - a.activity)

    return { projects, working, recent, inventory, checking: checks.some(check => check.isLoading) }
}
