import { useCallback, useEffect, useMemo, useState } from 'react'

export type SessionHeaderMetadataKey =
    | 'showLabels'
    | 'agent'
    | 'agentIcon'
    | 'project'
    | 'model'
    | 'reasoning'
    | 'fastMode'
    | 'branch'
    | 'machine'
    | 'lastActive'
    | 'createdAt'
    | 'updatedAt'
    | 'worktree'

export type SessionHeaderMetadataPreferences = Record<SessionHeaderMetadataKey, boolean>

export const DEFAULT_SESSION_HEADER_METADATA: SessionHeaderMetadataPreferences = {
    showLabels: true,
    agent: true,
    agentIcon: true,
    project: true,
    model: true,
    reasoning: true,
    fastMode: true,
    branch: true,
    machine: true,
    lastActive: true,
    createdAt: false,
    updatedAt: false,
    worktree: true,
}

const STORAGE_KEY = 'hapi-session-header-metadata'

function isBrowser(): boolean {
    return typeof window !== 'undefined' && typeof document !== 'undefined'
}

function parseOverrides(raw: string | null): Partial<SessionHeaderMetadataPreferences> {
    if (!raw) return {}

    try {
        const parsed: unknown = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return {}
        }

        const record = parsed as Record<string, unknown>
        // Before the branch setting existed, a saved true could be the old machine default.
        if (typeof record.branch !== 'boolean' && record.machine === true) delete record.machine
        // Preserve the pre-agentIcon preference for existing browsers: before
        // this field existed, `agent` controlled both the label and icon.
        if (typeof record.agentIcon !== 'boolean' && typeof record.agent === 'boolean') {
            record.agentIcon = record.agent
        }
        return Object.fromEntries(
            Object.keys(DEFAULT_SESSION_HEADER_METADATA)
                .filter(key => typeof record[key] === 'boolean')
                .map(key => [key, record[key]])
        )
    } catch {
        return {}
    }
}

export function parseSessionHeaderMetadata(raw: string | null, forSharing = false): SessionHeaderMetadataPreferences {
    return { ...DEFAULT_SESSION_HEADER_METADATA, machine: !forSharing, ...parseOverrides(raw) }
}

function readPreferences(): string | null {
    if (!isBrowser()) return null
    try {
        return localStorage.getItem(STORAGE_KEY)
    } catch {
        return null
    }
}

export function useSessionHeaderMetadata({ forSharing = false } = {}): {
    preferences: SessionHeaderMetadataPreferences
    setPreference: (key: SessionHeaderMetadataKey, value: boolean) => void
} {
    const [stored, setStored] = useState(readPreferences)
    const preferences = useMemo(() => parseSessionHeaderMetadata(stored, forSharing), [stored, forSharing])

    useEffect(() => {
        if (!isBrowser()) return
        const onStorage = (event: StorageEvent) => {
            if (event.key === STORAGE_KEY) setStored(event.newValue)
        }
        window.addEventListener('storage', onStorage)
        return () => window.removeEventListener('storage', onStorage)
    }, [])

    const setPreference = useCallback((key: SessionHeaderMetadataKey, value: boolean) => {
        setStored(current => {
            const overrides = parseOverrides(current)
            if (key === 'machine') overrides.branch ??= DEFAULT_SESSION_HEADER_METADATA.branch
            const next = JSON.stringify({ ...overrides, [key]: value })
            try {
                localStorage.setItem(STORAGE_KEY, next)
            } catch {
                // Keep the preference for this tab if storage is unavailable.
            }
            return next
        })
    }, [])

    return { preferences, setPreference }
}
