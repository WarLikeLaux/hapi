import { useProjectPreferences } from '@/hooks/useProjectPreferences'
import { useMemo, useState } from 'react'
import type { ApiClient } from '@/api/client'
import type { Machine, SessionSummary } from '@/types/api'
import { DirectorySection } from './DirectorySection'
import { getRecentProjectPaths } from '@/hooks/useRecentProjectPaths'
import { useProjectPaths } from '@/hooks/useProjectPaths'
import { useSessionContextFilter } from '@/hooks/useSessionContextFilter'
import { useSessionContextHubSync } from '@/hooks/useSessionContextHubSync'
import { useDirectoryAutocomplete, useDirectorySuggestions } from '@/hooks/useDirectorySuggestions'
import { useActiveSuggestions } from '@/hooks/useActiveSuggestions'
import { useMachineGitBranch } from '@/hooks/queries/useSessionGitBranch'
import { useMachinePathsExists } from '@/hooks/useMachinePathsExists'

/** Shared and per-chat projects use the same recent paths, browsing and keyboard completion. */
export function ProjectDirectory(props: {
    api: ApiClient; machine?: Machine; sessions: SessionSummary[]; value: string; disabled: boolean; compact?: boolean
    label?: string
    onChange: (value: string) => void; onBrowse?: () => void
}) {
    const [focused, setFocused] = useState(false)
    const [suppressed, setSuppressed] = useState(false)
    const preferences = useProjectPreferences(props.api)
    const context = useSessionContextFilter(useSessionContextHubSync())
    const { workPaths, recentPaths } = useProjectPaths(props.sessions, props.machine?.id ?? null, { ...context, projects: preferences.projects })
    const recent = useMemo(() => getRecentProjectPaths(props.sessions, props.machine?.id ?? null), [props.sessions, props.machine?.id])
    const suggestedPaths = useDirectorySuggestions(props.machine?.id ?? null, props.sessions, recent)
    const hiddenPaths = useMemo(
        () => new Set(preferences.projects.filter(project => project.machineId === props.machine?.id && project.hidden).map(project => project.path)),
        [preferences.projects, props.machine?.id]
    )
    const allPaths = useMemo(() => [...new Set([...workPaths, ...recentPaths, ...suggestedPaths])]
        .filter(path => !hiddenPaths.has(path)).slice(0, 1000), [workPaths, recentPaths, suggestedPaths, hiddenPaths])
    const directory = props.value.trim()
    const pathsToCheck = directory && !allPaths.includes(directory) ? [directory, ...allPaths].slice(0, 1000) : allPaths
    const { pathExistence } = useMachinePathsExists(props.api, props.machine?.id ?? null, pathsToCheck)
    const branch = useMachineGitBranch(props.api,
        props.machine && props.machine.active !== false && pathExistence[directory] ? props.machine.id : null, directory)
    const verifiedPaths = useMemo(() => allPaths.filter(path => pathExistence[path]), [allPaths, pathExistence])
    const suggest = useDirectoryAutocomplete(props.api, props.machine, verifiedPaths, hiddenPaths, preferences.aliasFor)
    const [suggestions, selectedIndex, up, down, clear] = useActiveSuggestions(focused && !suppressed && !props.disabled ? props.value : null, suggest)
    function select(path: string) { setSuppressed(true); clear(); props.onChange(path) }
    return <DirectorySection branch={branch} projectForPath={path => preferences.projectFor(props.machine?.id, path)} label={props.label} directory={props.value} suggestions={suggestions} selectedIndex={selectedIndex}
        isDisabled={props.disabled} workPaths={props.compact ? [] : workPaths.filter(path => pathExistence[path] === true)}
        recentPaths={props.compact ? [] : recentPaths.filter(path => pathExistence[path] === true)}
        showShortcutHint={Boolean(props.machine?.metadata?.workspaceRoots?.length) && !props.compact && !preferences.loading}
        onDirectoryChange={value => { setSuppressed(false); props.onChange(value) }}
        onDirectoryFocus={() => { setFocused(true); setSuppressed(false) }} onDirectoryBlur={() => setFocused(false)}
        onDirectoryKeyDown={event => {
            if (suggestions.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(event.key)) {
                event.preventDefault()
                if (event.key === 'ArrowDown') down()
                else if (event.key === 'ArrowUp') up()
                else if (suggestions[selectedIndex]) select(suggestions[selectedIndex].text)
            }
            if (event.key === 'Escape') { setSuppressed(true); clear() }
        }} onSuggestionSelect={index => { if (suggestions[index]) select(suggestions[index].text) }}
        onPathClick={select} onChooseFolder={props.onBrowse} />
}
