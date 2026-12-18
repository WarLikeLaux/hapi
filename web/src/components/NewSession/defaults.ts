import type { Machine } from '@/types/api'
import { basename } from '@/utils/path'
import type { AgentType } from './types'

// Default order for agents without a saved position.
const CREATE_SESSION_AGENT_ORDER: readonly AgentType[] = [
    'codex',
    'claude',
    'opencode',
    'agy',
    'cursor',
]

export function orderCreateSessionAgents(agents: readonly AgentType[], saved: readonly AgentType[] = []): AgentType[] {
    const priority = [...saved, ...CREATE_SESSION_AGENT_ORDER]
    const rank = (agent: AgentType) => {
        const index = priority.indexOf(agent)
        if (index >= 0) return index
        return agent === 'minimax' ? priority.length + 1 : priority.length
    }
    return [...agents].sort((left, right) => rank(left) - rank(right))
}

export function resolveDefaultMachineDirectory(
    machine: Machine,
    recentPaths: readonly string[],
    hiddenPaths: readonly string[] = []
): string {
    const visiblePaths = recentPaths.filter(path => !hiddenPaths.includes(path.trim()))
    const hapiPath = visiblePaths
        .map((path) => path.trim())
        .find((path) => path.length > 0 && basename(path) === 'hapi')
    if (hapiPath) return hapiPath

    const workspaceRoot = machine.metadata?.workspaceRoots
        ?.find((path) => path.trim().length > 0 && !hiddenPaths.includes(path.trim()))
        ?.trim()
    if (workspaceRoot) return workspaceRoot

    const recentPath = visiblePaths.find((path) => path.trim().length > 0)?.trim()
    if (recentPath) return recentPath

    const home = machine.metadata?.homeDir?.trim() ?? ''
    return hiddenPaths.includes(home) ? '' : home
}
