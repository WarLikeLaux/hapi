import {
    CREATABLE_AGENT_FLAVORS,
    getYoloToggleMigrationMode,
    getPermissionModesForFlavor,
    resolveHapiYoloPermissionMode,
    type PermissionMode
} from '@hapi/protocol'
import {
    CLAUDE_EFFORT_OPTIONS,
    CODEX_REASONING_EFFORT_OPTIONS,
    MODEL_OPTIONS,
    type AgentType,
    type CodexReasoningEffort,
    type LaunchEffort,
    type NewSessionServiceTier
} from './types'
import { CodexServiceTierSchema } from '@hapi/protocol/schemas'
import { LEGACY_YOLO_BRIDGE_AGENTS, usesSharedPermissionModeState } from '@/lib/codexFamilyPermissionAgents'

const AGENT_STORAGE_KEY = 'hapi:newSession:agent'
const YOLO_STORAGE_KEY = 'hapi:newSession:yolo'
const LAUNCH_SETTINGS_STORAGE_PREFIX = 'hapi:newSession:launchSettings:v1'
const CODEX_YOLO_DEFAULT_MIGRATION_KEY = 'hapi:newSession:codexYoloDefault:v1'

export type PreferredLaunchSettings = {
    model: string
    cursorSelectedBase: string
    effort: LaunchEffort
    modelReasoningEffort: CodexReasoningEffort
    serviceTier?: NewSessionServiceTier
    permissionMode?: PermissionMode
}

// Only launchable flavors are valid defaults; a stale 'gemini' preference
// (no longer creatable) falls back to 'claude'.
const VALID_AGENTS = CREATABLE_AGENT_FLAVORS

export function loadPreferredAgent(): AgentType {
    try {
        const stored = localStorage.getItem(AGENT_STORAGE_KEY)
        if (stored && VALID_AGENTS.includes(stored as AgentType)) {
            return stored as AgentType
        }
    } catch {
        // Ignore storage errors
    }
    return 'codex'
}

export function savePreferredAgent(agent: AgentType): void {
    try {
        localStorage.setItem(AGENT_STORAGE_KEY, agent)
    } catch {
        // Ignore storage errors
    }
}

export function loadPreferredYoloMode(): boolean {
    try {
        const stored = localStorage.getItem(YOLO_STORAGE_KEY)
        // Fork: YOLO is the launch default; only an explicit stored 'off'
        // turns it off.
        if (stored === null) {
            return true
        }
        return stored === 'true'
    } catch {
        return true
    }
}

export function savePreferredYoloMode(enabled: boolean): void {
    try {
        localStorage.setItem(YOLO_STORAGE_KEY, enabled ? 'true' : 'false')
    } catch {
        // Ignore storage errors
    }
}

function launchSettingsStorageKey(machineId: string, agent: AgentType): string {
    return `${LAUNCH_SETTINGS_STORAGE_PREFIX}:${encodeURIComponent(machineId)}:${agent}`
}

export function loadPreferredLaunchSettings(
    machineId: string,
    agent: AgentType
): PreferredLaunchSettings | null {
    try {
        const raw = localStorage.getItem(launchSettingsStorageKey(machineId, agent))
        if (!raw) {
            return null
        }
        const parsed = JSON.parse(raw) as Partial<PreferredLaunchSettings>
        if (!parsed || typeof parsed !== 'object' || typeof parsed.model !== 'string') {
            return null
        }
        const storedPermissionMode = typeof parsed.permissionMode === 'string'
            ? parsed.permissionMode
            : undefined
        let permissionMode = storedPermissionMode
            ? getPermissionModesForFlavor(agent).includes(storedPermissionMode as PermissionMode)
                ? storedPermissionMode as PermissionMode
                : 'default'
            : undefined
        // Existing installations may have persisted Codex "default" before
        // YOLO became this fork's initial launch mode. Migrate that value once;
        // later explicit choices remain respected.
        if (
            agent === 'codex'
            && storedPermissionMode === 'default'
            && localStorage.getItem(CODEX_YOLO_DEFAULT_MIGRATION_KEY) !== 'true'
        ) {
            permissionMode = 'yolo'
            localStorage.setItem(CODEX_YOLO_DEFAULT_MIGRATION_KEY, 'true')
        }
        const serviceTier = agent === 'codex' ? CodexServiceTierSchema.safeParse(parsed.serviceTier).data : undefined
        return {
            model: parsed.model,
            cursorSelectedBase: typeof parsed.cursorSelectedBase === 'string'
                ? parsed.cursorSelectedBase
                : 'auto',
            effort: typeof parsed.effort === 'string' ? parsed.effort : 'auto',
            modelReasoningEffort: typeof parsed.modelReasoningEffort === 'string'
                ? parsed.modelReasoningEffort
                : 'default',
            ...(serviceTier ? { serviceTier } : {}),
            ...(permissionMode ? { permissionMode } : {})
        }
    } catch {
        return null
    }
}

export function savePreferredLaunchSettings(
    machineId: string,
    agent: AgentType,
    settings: PreferredLaunchSettings
): void {
    try {
        if (agent === 'codex') {
            localStorage.setItem(CODEX_YOLO_DEFAULT_MIGRATION_KEY, 'true')
        }
        localStorage.setItem(
            launchSettingsStorageKey(machineId, agent),
            JSON.stringify(settings)
        )
    } catch {
        // Ignore storage errors
    }
}

function resolvePreferredOptionValue(
    preferredValue: string,
    availableValues: readonly string[],
    fallbackValue: string
): string {
    return availableValues.includes(preferredValue) ? preferredValue : fallbackValue
}

export function resolvePreferredLaunchSettings(
    agent: AgentType,
    preferred: PreferredLaunchSettings | null,
    legacyYolo = false
): PreferredLaunchSettings {
    const preferredModel = preferred?.model ?? 'auto'
    const staticModelValues = MODEL_OPTIONS[agent].map((option) => option.value)
    // Kimi's catalog is dynamic (machine discovery); validating a saved alias
    // against the static list would reset it to 'auto'. The settled-catalog
    // effect in NewSession validates it once the real catalog has arrived.
    // AGY families are also validated against the machine catalog after loading.
    // Claude's catalog is dynamic too, and a saved Claude model is kept even
    // when the catalog drops it (it is offered as "no longer listed").
    const model = staticModelValues.length > 0 && agent !== 'codex' && agent !== 'copilot' && agent !== 'kimi' && agent !== 'claude' && agent !== 'agy'
        ? resolvePreferredOptionValue(preferredModel, staticModelValues, 'auto')
        : preferredModel
    const effort = agent === 'claude'
        ? resolvePreferredOptionValue(
            preferred?.effort ?? 'auto',
            CLAUDE_EFFORT_OPTIONS.map((option) => option.value),
            'auto'
        )
        : (preferred?.effort ?? 'auto')
    const modelReasoningEffort = agent === 'opencode'
        ? resolvePreferredOptionValue(
            preferred?.modelReasoningEffort ?? 'default',
            CODEX_REASONING_EFFORT_OPTIONS
                .filter((option) => option.value !== 'xhigh')
                .map((option) => option.value),
            'default'
        )
        : (preferred?.modelReasoningEffort ?? 'default')
    const usesSharedPermissionMode = usesSharedPermissionModeState(agent)
    const availablePermissionModes = getPermissionModesForFlavor(agent)
    const preferredPermissionMode = preferred?.permissionMode
    // A removed explicit mode falls back to Default, never to a stale YOLO toggle.
    const legacyYoloBridgeMode = preferredPermissionMode === undefined && legacyYolo && LEGACY_YOLO_BRIDGE_AGENTS.includes(agent)
        ? resolveHapiYoloPermissionMode(agent)
        : null
    const defaultPermissionMode = resolveHapiYoloPermissionMode(agent) ?? 'default'
    const permissionMode = usesSharedPermissionMode
        ? preferredPermissionMode
            ? availablePermissionModes.includes(preferredPermissionMode)
                ? preferredPermissionMode
                : 'default'
            : legacyYoloBridgeMode && availablePermissionModes.includes(legacyYoloBridgeMode)
                ? legacyYoloBridgeMode
                : defaultPermissionMode
        : undefined

    return {
        model,
        cursorSelectedBase: preferred?.cursorSelectedBase ?? 'auto',
        effort,
        modelReasoningEffort,
        ...(agent === 'codex' && preferred?.serviceTier ? { serviceTier: preferred.serviceTier } : {}),
        ...(permissionMode ? { permissionMode } : {})
    }
}
