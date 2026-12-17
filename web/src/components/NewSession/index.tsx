import { randomId } from '@/lib/randomId'
import { CursorImportActions } from './CursorImportActions'
import { CursorSessionImportDialog } from '@/components/CursorSessionImportDialog'
import { useLocalSessionImport } from '@/hooks/useLocalSessionImport'
import type { LocalSessionImportApi, LocalSessionListItem } from '@/lib/localSessionImport'
import { apiErrorMessage } from '@/api/client'
import { useProjectPreferences } from '@/hooks/useProjectPreferences'
import { useSessionManager } from './ManagerNavigation'
import { ManagerTabs } from './ManagerTabs'
import { ProjectManager } from './ProjectManager'
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { ApiClient } from '@/api/client'
import type { CodexDuplicateSessionGroup, CodexLocalSessionSummary, Machine, OpencodeLocalSessionSummary, PiLocalSessionSummary, Session } from '@/types/api'
import { MUSE_SPARK_MODEL_ID, getClaudeModelChoices, getClaudeEffortLevelsForModel, resolveClaudeEffortForModel, getDefaultOpencodeReasoningEffort, getDeprecatedOpencodeModelReplacement, isKnownFlavor, isRemovedAgyModel, resolveHapiYoloPermissionMode, type CodexCollaborationMode, type GrokPermissionMode, type PermissionMode, type CopilotAgentMode } from '@hapi/protocol'
import { CodexServiceTierSchema } from '@hapi/protocol/schemas'
import { getCodexSpeedOptions, STANDARD_FAST_SPEEDS } from '@/components/AssistantChat/codexFastMode'
import { formatCodexReasoningEffortLabel } from '@/components/AssistantChat/codexReasoningEffortOptions'
import { usePlatform } from '@/hooks/usePlatform'
import { useMachinePathsExists } from '@/hooks/useMachinePathsExists'
import { useSpawnSession } from '@/hooks/mutations/useSpawnSession'
import { useCodexModels } from '@/hooks/queries/useCodexModels'
import { useCursorModelsForMachine } from '@/hooks/queries/useCursorModelsForMachine'
import { useAgyModels } from '@/hooks/queries/useAgyModels'
import { useOpencodeModelsForCwd } from '@/hooks/queries/useOpencodeModelsForCwd'
import { useOpencodeModelVariants } from '@/hooks/queries/useOpencodeModelVariants'
import { useGrokModelsForCwd } from '@/hooks/queries/useGrokModelsForCwd'
import { useCopilotModelsForCwd } from '@/hooks/queries/useCopilotModelsForCwd'
import { useKimiModelsForCwd } from '@/hooks/queries/useKimiModelsForCwd'
import { useClaudeModels } from '@/hooks/queries/useClaudeModels'
import { useDshModelsForMachine } from '@/hooks/queries/useDshModels'
import { usePiModelsForMachine } from '@/hooks/queries/usePiModelsForMachine'
import { useAgentAvailability } from '@/hooks/queries/useAgentAvailability'
import { useSessions } from '@/hooks/queries/useSessions'
import { useActiveSuggestions } from '@/hooks/useActiveSuggestions'
import { useDirectoryAutocomplete, useDirectorySuggestions } from '@/hooks/useDirectorySuggestions'
import { useLastUsedMachine } from '@/hooks/useLastUsedMachine'
import { getMachineTitle } from '@/hooks/useMachineLabels'
import { getRecentProjectPaths } from '@/hooks/useRecentProjectPaths'
import { projectKey, useCreateSessionProjects } from './useCreateSessionProjects'
import { useSessionContextFilter } from '@/hooks/useSessionContextFilter'
import { useSessionContextHubSync } from '@/hooks/useSessionContextHubSync'
import { useTranslation } from '@/lib/use-translation'
import { getClaudeGlmBranded, useClaudeGlmBranding } from '@/lib/claudeGlmBranding'
import { getCodexModelReasoningEfforts, resolveCodexModel } from '@/lib/codexModelCapabilities'
import { getSessionSpeedLabel } from '@/lib/sessionFastMode'
import { getCodexModelDisplayName, getOpencodeModelDisplayName, modelChipText } from '@/lib/modelChipLabel'
import {
    buildNewSessionCursorModelCatalog,
    CURSOR_COMPOSER_STANDARD_WIRE,
    CURSOR_GROK_XHIGH_WIRE,
    cursorSelectionIsFast,
    getCursorModelSpeedOptions,
    isHardcodedCursorModelId,
    resolveCursorQuickPickValue,
} from './newSessionCursorModels'
import {
    clearNewSessionFormDraft,
    loadNewSessionFormDraft,
    newSessionDraftMatchesMachine,
    saveNewSessionFormDraft,
    shouldRestoreNewSessionFormDraft
} from './newSessionFormDraft'
import { isOpencodeReasoningEffortValid, MODEL_OPTIONS } from './types'
import type { NewSessionFormDraft } from './newSessionFormDraft'
import { type LaunchSessionRequest } from '@hapi/protocol'
import { InitialPrompt } from './InitialPrompt'
import type { InitialImageDraft } from './initialImageDrafts'
import type { AgentType, LaunchEffort, CodexReasoningEffort, NewSessionServiceTier, SessionType } from './types'
import { ActionButtons } from './ActionButtons'
import { AgentSelector } from './AgentSelector'
import { ModelChoices, modelChoiceLabel, type ModelChoice } from './ModelChoices'
import { ChoiceLabel } from './ChoiceLabel'
import { EffortChips } from './EffortChips'
import { useNarrowViewport } from '@/hooks/useNarrowViewport'
import { OpencodeImportActions } from './OpencodeImportActions'
import { OpencodeSessionImportDialog } from '@/components/OpencodeSessionImportDialog'
import { PiImportActions } from './PiImportActions'
import { clearBatchImportedCodexSelection, resolveCodexImportRedirectSessionId } from './codexImportMerge'
import { DirectorySection, MachineProjectShortcuts } from './DirectorySection'
import { findContainingDirectoryRoot, normalizeDirectoryPath } from '@/utils/path'
import { CopilotAgentModeSelector } from './CopilotAgentModeSelector'
import { FastModeSelector } from './FastModeSelector'
import { MuteControl } from './MuteControl'
import { ModelSelector } from './ModelSelector'
import { EffortField } from './EffortField'
import { ModelManager } from './ModelManager'
import { useModelPreferences } from './useModelPreferences'
import { shouldEnableOpencodeModelDiscovery } from './opencodeModelsGate'
import { buildGrokEffortOptions, buildGrokModelOptions, shouldEnableGrokModelDiscovery } from './grokModels'
import { buildKimiModelOptions, shouldEnableKimiModelDiscovery } from './grokModels'
import { groupModelsByProvider } from '@/components/AssistantChat/piModelGroups'
import { isThinkingLevelSupported } from '@/components/AssistantChat/piThinkingLevelOptions'
import {
    loadPreferredYoloMode,
    savePreferredYoloMode,
} from './preferences'
import {
    AGY_HIGH_MODEL_ID,
    AGY_HIGH_MODEL_LABEL,
    AGY_QUICK_MODEL_ID,
    CLAUDE_GLM_HARDCODED_LABEL,
    CLAUDE_GLM_MODEL_ID,
    CLAUDE_GLM_MODEL_LABEL,
    CODEX_HARDCODED_OPTIONS,
    CODEX_DEFAULT_MODEL_ID,
    MINIMAX_HARDCODED_LABEL,
    OPENCODE_HARDCODED_LABEL,
    OPENCODE_HARDCODED_MODEL_ID,
    OPENCODE_HARDCODED_OPTIONS,
} from './hardcodedModels'
import { orderCreateSessionAgents, resolveDefaultMachineDirectory } from './defaults'
import { usesNativePermissionSelect, usesSharedPermissionModeState } from '@/lib/codexFamilyPermissionAgents'
import { CodexSessionSyncDialog } from '@/components/CodexSessionSyncDialog'
import { PiSessionImportDialog } from '@/components/PiSessionImportDialog'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { formatRunnerSpawnError } from '../../utils/formatRunnerSpawnError'
import { markCodexSessionsImported } from '@/lib/codexImportedSessions'
import { useToast } from '@/lib/toast-context'
import { buildSessionReferenceText } from '@/lib/sessionReference'
import { getSessionTitle } from '@/lib/sessionTitle'
import { makeClientSideId } from '@/lib/messages'

export type SessionEditorState = {
    input: Omit<LaunchSessionRequest, 'requestId' | 'initialPrompt' | 'initialImages'>
    draft: NewSessionFormDraft
    canCreate: boolean
    modelLabel: string
}

function codexCreateModelOrDefault(model: string | null | undefined): string {
    return !model || model === 'auto' || model === 'gpt-6-astra'
        ? CODEX_DEFAULT_MODEL_ID : model
}

// A preference can select a level, but must never add one to the catalog.
// While discovery is pending, preserve the draft without inventing buttons.
function supportedEffort(levels: string[] | null, ...choices: Array<string | null | undefined>) {
    return choices.find(value => value && value !== 'default' && (!levels || levels.includes(value))) ?? undefined
}

function effortOptions(levels: string[] | null, defaultLevel: string | undefined, defaultLabel: string) {
    if (!levels?.length) return []
    const options = levels.map(value => ({ value, label: formatCodexReasoningEffortLabel(value) }))
    if (!defaultLevel) options.unshift({ value: 'default', label: defaultLabel })
    return options
}

function opencodeLevels(catalog: Record<string, string[]> | null, id: string) {
    // Preserve Spark's existing fallback when the native catalog omits it.
    if (catalog?.[id]) return catalog[id]
    if (id === MUSE_SPARK_MODEL_ID) return ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']
    return catalog ? [] : null
}

export function NewSession(props: {
    onAddChat?: (state: SessionEditorState) => void
    onStartChat?: (state: SessionEditorState) => void
    initialDraft?: NewSessionFormDraft
    editor?: {
        initialDraft?: NewSessionFormDraft
        disabled: boolean
        onChange: (state: SessionEditorState) => void
    }
    groupId?: string
    groupName?: string
    initialAgent?: AgentType
    groupDefaultsUnavailable?: boolean
    api: ApiClient
    machines: Machine[]
    defaultMachineId?: string
    isLoading?: boolean
    onSuccess: (sessionId: string, alreadyPlaced?: boolean) => void
    onCancel: () => void
    onChooseFolder?: (args: { machineId: string | null; directory: string }) => void
    initialDirectory?: string
    initialMachineId?: string
    returnedFromFolderBrowser?: boolean
    continueFromSession?: Session
}) {
    const { haptic, isTouch } = usePlatform()
    const { t } = useTranslation()
    const { addToast } = useToast()
    const { spawnSession, isPending, error: spawnError } = useSpawnSession(props.api)
    const { sessions, isLoading: sessionsLoading, refetch: refetchSessions } = useSessions(props.api)
    const projectPreferences = useProjectPreferences(props.api)
    const { manager: activeManager, setManager, closeAfterSelection } = useSessionManager()
    const manager = props.editor ? null : activeManager
    const [projectBusy, setProjectBusy] = useState(false)
    const projectManagerOpen = manager === 'projects'
    const modelManagerOpen = manager === 'models'
    const panelId = useId()
    const manageButton = useRef<HTMLButtonElement>(null)
    const defaultApplied = useRef(false)
    const pickedProject = useRef<string | null>(null)
    const modelPreferences = useModelPreferences(props.api)
    const { getLastUsedMachineId, setLastUsedMachineId } = useLastUsedMachine()

    const editorDraft = props.editor?.initialDraft ?? props.initialDraft
    const continueFrom = props.continueFromSession
    const continueAgent = isKnownFlavor(continueFrom?.metadata?.flavor)
        ? continueFrom.metadata.flavor
        : null
    const [machineId, setMachineId] = useState<string | null>(props.initialMachineId ?? null)
    const [directory, setDirectory] = useState(props.initialDirectory ?? '')
    const [initialPrompt, setInitialPrompt] = useState(editorDraft?.initialPrompt ?? '')
    const [muted, setMuted] = useState(editorDraft?.muted ?? false)
    const [initialImages, setInitialImages] = useState<InitialImageDraft[]>(editorDraft?.initialImages ?? [])
    const [readingImages, setReadingImages] = useState(false)
    const [groupName, setGroupName] = useState(editorDraft?.groupCreation?.name ?? '')
    const createGroup = !props.editor && !props.groupId && Boolean(groupName.trim())
    const groupRequestRef = useRef<{ name: string; requestId: string } | null>(editorDraft?.groupCreation ?? null)
    const [createdGroup, setCreatedGroup] = useState<{ id: string; name: string } | null>(null)

    const [suppressSuggestions, setSuppressSuggestions] = useState(false)
    const [isDirectoryFocused, setIsDirectoryFocused] = useState(false)
    const isNarrow = useNarrowViewport()
    const mobileManager = isNarrow ? manager : null
    const wasManaging = useRef(false)
    useEffect(() => {
        if (wasManaging.current && !manager) manageButton.current?.focus()
        wasManaging.current = Boolean(mobileManager)
    }, [manager, mobileManager])
    const [agentFilter, setAgentFilter] = useState<AgentType | 'all'>(editorDraft?.agentFilter ?? 'all')
    const pendingModelChoice = useRef<ModelChoice | null>(null)
    const pendingCursorSpeed = useRef<{ id: string; speed: 'fast' | 'standard' } | null>(null)
    const initialChoicePending = useRef(!editorDraft && !continueFrom && !props.initialAgent)
    const agentChoicePending = useRef<AgentType | null>(null)
    const [agent, setAgent] = useState<AgentType>(() => editorDraft?.agent ?? continueAgent ?? props.initialAgent ?? 'codex')
    const [model, setModel] = useState(() => {
        const restored = editorDraft?.model ?? continueFrom?.model
        return agent === 'codex' && !continueFrom
            ? codexCreateModelOrDefault(restored) : restored ?? 'auto'
    })
    const selectedCustomModel = modelPreferences.preferences.some(row => row.agent === agent && row.modelId === model && row.pinned && !row.hidden)
    const [cursorSelectedBase, setCursorSelectedBase] = useState(editorDraft?.cursorSelectedBase ?? 'auto')
    const [effort, setEffort] = useState<LaunchEffort>(() => editorDraft?.effort ?? continueFrom?.effort ?? 'auto')
    const [modelReasoningEffort, setModelReasoningEffort] = useState<CodexReasoningEffort>(() =>
        editorDraft?.modelReasoningEffort ?? continueFrom?.modelReasoningEffort ?? 'default')
    const [opencodeSelectedModel, setOpencodeSelectedModel] = useState<string | null>(() => {
        const selected = editorDraft?.agent === 'opencode' ? editorDraft.model : continueAgent === 'opencode' ? continueFrom?.model : null
        return selected && selected !== 'auto' ? getDeprecatedOpencodeModelReplacement(selected) ?? selected : null
    })
    const [serviceTier, setServiceTier] = useState<NewSessionServiceTier>(() => {
        const restored = editorDraft?.serviceTier ?? continueFrom?.serviceTier
        return CodexServiceTierSchema.safeParse(restored).data ?? (agent === 'codex' ? 'fast' : 'standard')
    })
    // Fork: the collaboration-mode selector is dormant; a hidden field must
    // not carry a non-default mode into the spawn, so it stays at 'default'.
    const [collaborationMode, setCollaborationMode] = useState<CodexCollaborationMode>('default')
    const [copilotAgentMode, setCopilotAgentMode] = useState<CopilotAgentMode>(() => editorDraft?.copilotAgentMode ?? continueFrom?.copilotAgentMode ?? 'interactive')
    const [yoloMode, setYoloMode] = useState(() => editorDraft?.yoloMode ?? loadPreferredYoloMode())
    // Fork: when the hub brands claude as GLM (z.ai), the flavor has no
    // meaningful effort control and the no-pick model is GLM 5.3 Flash.
    const claudeGlmBranded = useClaudeGlmBranding()
    // Fork: YOLO is the launch default for every flavor — native-select
    // flavors start at their own YOLO-equivalent mode (claude/grok map to
    // bypassPermissions, codex family to yolo).
    const [nativePermissionMode, setNativePermissionMode] = useState<PermissionMode>(() => editorDraft?.nativePermissionMode ?? continueFrom?.permissionMode ?? continueFrom?.metadata?.preferredPermissionMode ?? resolveHapiYoloPermissionMode(continueAgent ?? props.initialAgent ?? 'codex') ?? 'default')
    const [grokPermissionMode, setGrokPermissionMode] = useState<GrokPermissionMode>(editorDraft?.grokPermissionMode ?? 'bypassPermissions')
    const [sessionType, setSessionType] = useState<SessionType>('simple')
    const [worktreeName, setWorktreeName] = useState('')
    const [directoryCreationConfirmed, setDirectoryCreationConfirmed] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [codexImportSessions, setCodexImportSessions] = useState<CodexLocalSessionSummary[]>([])
    const [selectedCodexImportSessionId, setSelectedCodexImportSessionId] = useState<string | null>(null)
    const [codexImportMachineId, setCodexImportMachineId] = useState<string | null>(null)
    const [isLoadingCodexImportSessions, setIsLoadingCodexImportSessions] = useState(false)
    const [codexImportError, setCodexImportError] = useState<string | null>(null)
    const [isImportingCodexSession, setIsImportingCodexSession] = useState(false)
    const [isCodexImportDialogOpen, setIsCodexImportDialogOpen] = useState(false)
    const [piImportSessions, setPiImportSessions] = useState<PiLocalSessionSummary[]>([])
    const [selectedPiImportSessionId, setSelectedPiImportSessionId] = useState<string | null>(null)
    const [piImportMachineId, setPiImportMachineId] = useState<string | null>(null)
    const [isLoadingPiImportSessions, setIsLoadingPiImportSessions] = useState(false)
    const [piImportError, setPiImportError] = useState<string | null>(null)
    const [isImportingPiSession, setIsImportingPiSession] = useState(false)
    const [isBulkImportingPiSessions, setIsBulkImportingPiSessions] = useState(false)
    const [isPiImportDialogOpen, setIsPiImportDialogOpen] = useState(false)
    const piLoadGenerationRef = useRef(0)
    const [opencodeImportSessions, setOpencodeImportSessions] = useState<OpencodeLocalSessionSummary[]>([])
    const [selectedOpencodeImportSessionId, setSelectedOpencodeImportSessionId] = useState<string | null>(null)
    const [opencodeImportMachineId, setOpencodeImportMachineId] = useState<string | null>(null)
    const [isLoadingOpencodeImportSessions, setIsLoadingOpencodeImportSessions] = useState(false)
    const [opencodeImportError, setOpencodeImportError] = useState<string | null>(null)
    const [isImportingOpencodeSession, setIsImportingOpencodeSession] = useState(false)
    const [isBulkImportingOpencodeSessions, setIsBulkImportingOpencodeSessions] = useState(false)
    const [isOpencodeImportDialogOpen, setIsOpencodeImportDialogOpen] = useState(false)
    const opencodeLoadGenerationRef = useRef(0)
    const cursorImportApiAdapter = useMemo<LocalSessionImportApi>(() => ({
        getLocalSessions: (_flavor, cwd, adapterMachineId) => props.api.getCursorSessions(cwd ?? null, adapterMachineId ?? null),
        importLocalSessions: (_flavor, payload) => props.api.importCursorSessions(payload)
    }), [props.api])
    const cursorImport = useLocalSessionImport({
        api: cursorImportApiAdapter,
        flavor: 'cursor',
        directory,
        machineId,
        auto: false
    })
    const [selectedCursorImportSessionId, setSelectedCursorImportSessionId] = useState<string | null>(null)
    const [isImportingCursorSession, setIsImportingCursorSession] = useState(false)
    const [isBulkImportingCursorSessions, setIsBulkImportingCursorSessions] = useState(false)
    const [isCursorImportDialogOpen, setIsCursorImportDialogOpen] = useState(false)
    const [isCreating, setIsCreating] = useState(false)
    const createInFlightRef = useRef(false)
    const [isBulkImportingCodexSessions, setIsBulkImportingCodexSessions] = useState(false)
    const [isRestartingCodexDesktop, setIsRestartingCodexDesktop] = useState(false)
    const [pendingDuplicateSessionIds, setPendingDuplicateSessionIds] = useState<string[]>([])
    const [pendingDuplicateHapiSessionIds, setPendingDuplicateHapiSessionIds] = useState<string[]>([])
    const [duplicateSessionGroups, setDuplicateSessionGroups] = useState<CodexDuplicateSessionGroup[]>([])
    const [isDuplicateMergeConfirmOpen, setIsDuplicateMergeConfirmOpen] = useState(false)
    const [isMergingDuplicateSessions, setIsMergingDuplicateSessions] = useState(false)
    const isFormDisabled = Boolean(
        props.editor?.disabled
        || isCreating
        || isPending
        || props.isLoading
        || isImportingCodexSession
        || isBulkImportingCodexSessions
        || isImportingPiSession
        || isBulkImportingPiSessions
        || isImportingOpencodeSession
        || isBulkImportingOpencodeSessions
        || isImportingCursorSession
        || isBulkImportingCursorSessions
    )
    const worktreeInputRef = useRef<HTMLInputElement>(null)
    const preserveRestoredDraftRef = useRef(Boolean(continueFrom || editorDraft))

    useEffect(() => {
        if (sessionType === 'worktree') {
            worktreeInputRef.current?.focus()
        }
    }, [sessionType])

    useEffect(() => {
        if (preserveRestoredDraftRef.current) {
            return
        }
        setEffort('auto')
        setModelReasoningEffort('default')
        setGrokPermissionMode('bypassPermissions')
        setNativePermissionMode(resolveHapiYoloPermissionMode(agent) ?? 'default')
        setServiceTier(agent === 'codex' ? 'fast' : 'standard')
        setCollaborationMode('default')
        setCopilotAgentMode('interactive')
        setModel(agent === 'codex' ? CODEX_DEFAULT_MODEL_ID : 'auto')
        setCursorSelectedBase('auto')
    }, [agent])

    useEffect(() => {
        if (agent !== 'codex') {
            setSelectedCodexImportSessionId(null)
            setCodexImportSessions([])
            setCodexImportMachineId(null)
            setCodexImportError(null)
        }
    }, [agent])

    useEffect(() => {
        savePreferredYoloMode(yoloMode)
    }, [yoloMode])

    useEffect(() => {
        if (props.initialDirectory !== undefined) {
            setDirectory(props.initialDirectory)
        }
    }, [props.initialDirectory])

    useEffect(() => {
        if (props.initialMachineId !== undefined) {
            setMachineId(props.initialMachineId)
        }
    }, [props.initialMachineId])

    const restoredFromBrowseRef = useRef(false)
    useEffect(() => {
        if (restoredFromBrowseRef.current) {
            return
        }
        if (continueFrom || props.editor || props.initialDraft) {
            return
        }
        if (!shouldRestoreNewSessionFormDraft({
            initialDirectory: props.initialDirectory,
            initialMachineId: props.initialMachineId
        })) {
            return
        }
        const draft = loadNewSessionFormDraft()
        if (!draft || draft.groupId !== props.groupId) {
            return
        }
        const targetMachineId = props.initialMachineId ?? machineId
        const sameMachine = newSessionDraftMatchesMachine(draft, targetMachineId)
        if (!sameMachine && !props.returnedFromFolderBrowser) {
            clearNewSessionFormDraft()
            return
        }
        if (!props.groupId && draft.groupCreation) {
            setGroupName(draft.groupCreation.name)
            groupRequestRef.current = draft.groupCreation
        }
        restoredFromBrowseRef.current = true
        setMuted(draft.muted ?? false)
        setInitialPrompt(draft.initialPrompt ?? '')
        setInitialImages(draft.initialImages ?? [])
        clearNewSessionFormDraft()
        if (!sameMachine) return

        initialChoicePending.current = false
        preserveRestoredDraftRef.current = true
        setAgent(draft.agent)
        setAgentFilter(draft.agentFilter ?? 'all')
        setModel(draft.agent === 'codex' ? codexCreateModelOrDefault(draft.model) : draft.model)
        setCursorSelectedBase(draft.cursorSelectedBase)
        setEffort(draft.effort)
        setModelReasoningEffort(draft.modelReasoningEffort)
        setOpencodeSelectedModel(
            draft.agent === 'opencode' && draft.model !== 'auto'
                ? getDeprecatedOpencodeModelReplacement(draft.model) ?? draft.model
                : null
        )
        agyModelPickedByUserRef.current = false
        setAgySelectedModel(
            draft.agent === 'agy' && draft.model !== 'auto' ? draft.model : null
        )
        setServiceTier(draft.serviceTier)
        setCollaborationMode('default')
        setCopilotAgentMode(draft.copilotAgentMode)
        setYoloMode(draft.yoloMode)
        setNativePermissionMode(draft.nativePermissionMode)
        setGrokPermissionMode(draft.grokPermissionMode)
        // The worktree selector is not rendered in this fork, so a stale draft
        // must not resurrect a worktree launch behind the hidden control.
        setSessionType('simple')
        setWorktreeName('')
    }, [
        continueFrom,
        props.initialDirectory,
        props.initialMachineId,
        machineId,
        props.returnedFromFolderBrowser
    ])

    useEffect(() => {
        if (!props.machines.length) return
        if (pickedProject.current && !props.machines.some(machine => machine.id === machineId && machine.active !== false)) return
        const selected = props.machines.find(m => m.id === machineId)
            ?? props.machines.find(m => m.id === getLastUsedMachineId())
            ?? props.machines.find(m => m.id === props.defaultMachineId)
            ?? props.machines[0]
        const replacingOfflineMachine = defaultApplied.current && machineId !== null && machineId !== selected.id
        if (machineId !== selected.id) setMachineId(selected.id)
        if (!replacingOfflineMachine && (defaultApplied.current || projectPreferences.loading || sessionsLoading)) return
        if (replacingOfflineMachine || props.initialDirectory === undefined) {
            setDirectory(projectPreferences.projects.find(p => p.isDefault && p.machineId === selected.id)?.path
                ?? resolveDefaultMachineDirectory(selected, getRecentProjectPaths(sessions, selected.id), projectPreferences.projects.filter(p => p.machineId === selected.id && p.hidden).map(p => p.path)))
        }
        defaultApplied.current = true
    }, [props.machines, props.defaultMachineId, machineId, getLastUsedMachineId, sessions, props.initialDirectory, projectPreferences.loading, projectPreferences.projects, sessionsLoading])

    const selectedMachine = useMemo(
        () => (machineId ? props.machines.find((machine) => machine.id === machineId) ?? null : null),
        [machineId, props.machines]
    )
    const agentAvailability = useAgentAvailability({
        api: props.api,
        machineId,
    })
    const configuredDefaultModelName = agentAvailability.agents.find((entry) => entry.agent === agent)?.defaultModelName
    const availableAgents = useMemo(
        () => orderCreateSessionAgents(agentAvailability.agents
            .filter((entry) => entry.available && entry.agent !== 'gemini')
            .map((entry) => entry.agent as AgentType)),
        [agentAvailability.agents]
    )
    const selectedAgentAvailable = availableAgents.includes(agent)
    // Browsing another catalog must not trigger the launch agent's reset effects.
    const [managerFilter, setManagerFilter] = useState<AgentType | 'all' | null>(null)
    useEffect(() => { if (!manager) setManagerFilter(null) }, [manager])
    const filter = modelManagerOpen ? managerFilter ?? agentFilter : agentFilter
    const effectiveFilter = filter !== 'all' && !availableAgents.includes(filter) ? 'all' : filter
    const catalogAgent = modelManagerOpen && effectiveFilter !== 'all' ? effectiveFilter : agent
    const needsCatalog = (flavor: AgentType) => agent === flavor || catalogAgent === flavor
    const manageAllModels = effectiveFilter === 'all'
    const managingAllModels = modelManagerOpen && manageAllModels

    useEffect(() => {
        if (agentAvailability.isLoading || agentAvailability.error || availableAgents.length === 0) return
        if (availableAgents.includes(agent)) return
        preserveRestoredDraftRef.current = false
        setAgent(availableAgents[0]!)
    }, [agent, agentAvailability.error, agentAvailability.isLoading, availableAgents])
    const codexModelsState = useCodexModels({
        api: props.api,
        machineId,
        enabled: Boolean(machineId) && (needsCatalog('codex') || (managingAllModels && availableAgents.includes('codex')))
    })
    const [agySelectedModel, setAgySelectedModel] = useState<string | null>(editorDraft?.agent === 'agy' && editorDraft.model !== 'auto' ? editorDraft.model : null)
    // Whether the AGY model on screen is one the user picked here, as opposed to
    // one restored from a draft or a saved preference. A restored model that the
    // machine does not advertise is dropped (it may never have been runnable on
    // this machine); one the user just picked is kept, because the catalog can
    // change under an open form while they are looking at it.
    const agyModelPickedByUserRef = useRef(false)
    const runnerSpawnError = useMemo(
        () => formatRunnerSpawnError(selectedMachine),
        [selectedMachine]
    )
    const codexModelOptions = useMemo(() => {
        // With no model picked, codex runs whatever its own config default is,
        // and the catalog marks that model — so the "no pick" option is named
        // after it instead of a blind "Default". Until the catalog lands,
        // the plain word stays. The catalog row for the default model itself
        // is skipped (picking the option already launches it) unless the user
        // explicitly pinned that id.
        const defaultModel = resolveCodexModel(codexModelsState.models, 'auto')
        const options = [{ value: 'auto', label: defaultModel ? getCodexModelDisplayName(defaultModel.id, defaultModel.displayName) : 'Default' }]
        for (const codexModel of codexModelsState.models) {
            if (codexModel.id === defaultModel?.id && model !== codexModel.id) {
                continue
            }
            options.push({
                value: codexModel.id,
                label: getCodexModelDisplayName(codexModel.id, codexModel.displayName)
            })
        }
        if (agent === 'codex' && model !== 'auto' && !options.some((option) => option.value === model)) {
            options.splice(1, 0, { value: model, label: getCodexModelDisplayName(model) })
        }
        return options
    }, [agent, codexModelsState.models, model])
    const codexModel = resolveCodexModel(codexModelsState.models, model)
    const codexSupportedReasoningEfforts = useMemo(
        () => codexModel ? getCodexModelReasoningEfforts(codexModelsState.models, model) ?? [] : null,
        [codexModel, codexModelsState.models, model]
    )
    const savedCodexEffort = modelPreferences.preferences.find(row => row.agent === 'codex' && row.modelId === model)?.reasoningEffort
    const effectiveCodexEffort = supportedEffort(codexSupportedReasoningEfforts, modelReasoningEffort, savedCodexEffort) ?? 'default'
    // Highlight the native default without sending an explicit launch override.
    const codexDefaultLevel = supportedEffort(codexSupportedReasoningEfforts, savedCodexEffort, codexModel?.defaultReasoningEffort)
    const displayedCodexEffort = effectiveCodexEffort === 'default' ? codexDefaultLevel ?? 'default' : effectiveCodexEffort
    useEffect(() => {
        if (
            agent !== 'codex'
            || modelReasoningEffort === 'default'
            || !codexSupportedReasoningEfforts
            || codexSupportedReasoningEfforts.includes(modelReasoningEffort)
        ) {
            return
        }
        setModelReasoningEffort('default')
    }, [agent, codexSupportedReasoningEfforts, modelReasoningEffort])


    useEffect(() => {
        if (
            agent !== 'codex'
            || model === 'auto'
            || codexModelsState.isLoading
            || codexModelsState.isUnavailable
            || modelPreferences.loading
            || codexModelsState.error
        ) {
            return
        }
        if (!codexModelsState.models.some((candidate) => candidate.id === model)
            && !modelPreferences.preferences.some(preference => preference.agent === 'codex' && preference.modelId === model && preference.pinned && !preference.hidden)
            && !CODEX_HARDCODED_OPTIONS.some((option) => option.value === model)) {
            setModel(CODEX_DEFAULT_MODEL_ID)
        }
    }, [agent, codexModelsState.error, codexModelsState.isLoading, codexModelsState.isUnavailable, codexModelsState.models, model, modelPreferences.loading, modelPreferences.preferences])
    const codexSpeedOptions = agent === 'codex' && !codexModelsState.error
        ? getCodexSpeedOptions(model === 'auto' ? null : model, codexModelsState.models)
        : []
    const effectiveCodexServiceTier = codexSpeedOptions.includes(serviceTier) ? serviceTier
        : codexSpeedOptions.includes('fast') ? 'fast' : 'standard'

    useEffect(() => {
        if (agent !== 'codex' && serviceTier !== 'standard') {
            setServiceTier('standard')
        }
    }, [agent, serviceTier])
    useEffect(() => {
        if (agent === 'claude' && claudeGlmBranded && model !== 'auto' && model !== CLAUDE_GLM_MODEL_ID) {
            setModel('auto')
        }
    }, [agent, claudeGlmBranded, model])
    const cursorModelsState = useCursorModelsForMachine({
        api: props.api,
        machineId,
        enabled: Boolean(machineId) && (needsCatalog('cursor') || (managingAllModels && availableAgents.includes('cursor')))
    })
    const availableCursorCatalog = useMemo(
        () => buildNewSessionCursorModelCatalog(
            cursorModelsState.availableModels,
            'auto',
            cursorModelsState.cliModelSkus
        ),
        [cursorModelsState.availableModels, cursorModelsState.cliModelSkus]
    )
    const cursorEffectiveModel = model === 'auto' ? cursorModelsState.currentModelId : model
    const cursorQuickPick = model === 'auto' || model === 'default[]'
        ? resolveCursorQuickPickValue(cursorModelsState.currentModelId, configuredDefaultModelName)
        : undefined
    const cursorSpeedLookup = cursorQuickPick ?? cursorEffectiveModel ?? 'auto'
    const cursorSpeedOptions = agent === 'cursor' && !cursorModelsState.isLoading && !cursorModelsState.error
        ? getCursorModelSpeedOptions(cursorSpeedLookup, [...cursorModelsState.availableModels, ...cursorModelsState.cliModelSkus])
        : null
    const cursorServiceTier = model === 'auto' || model === 'default[]'
        ? (cursorSelectionIsFast(cursorModelsState.currentModelId, configuredDefaultModelName) ? 'fast' : 'standard')
        : (cursorSpeedOptions?.fast === cursorEffectiveModel ? 'fast' : 'standard')

    useEffect(() => {
        if (
            agent !== 'cursor'
            || cursorModelsState.isLoading
            || cursorModelsState.error
            || modelPreferences.loading
        ) {
            return
        }
        if (model !== 'auto' && model !== 'default[]' && !selectedCustomModel && !isHardcodedCursorModelId(model) && !availableCursorCatalog.wireToBase.has(model)
            && ![...cursorModelsState.availableModels, ...cursorModelsState.cliModelSkus].some(option => option.modelId === model)) {
            setModel('auto')
            setCursorSelectedBase('auto')
            return
        }
        if (
            cursorSelectedBase !== 'auto'
            && cursorSelectedBase !== 'default[]'
            && !isHardcodedCursorModelId(model)
            && !availableCursorCatalog.variantsByBase.has(cursorSelectedBase)
        ) {
            setCursorSelectedBase('auto')
        }
    }, [
        agent,
        selectedCustomModel,
        modelPreferences.loading,
        availableCursorCatalog,
        cursorModelsState.error,
        cursorModelsState.isLoading,
        cursorModelsState.availableModels,
        cursorModelsState.cliModelSkus,
        cursorSelectedBase,
        model
    ])

    const recentPaths = useMemo(
        () => getRecentProjectPaths(sessions, machineId),
        [sessions, machineId]
    )

    const hubContextSync = useSessionContextHubSync()
    const { workAliases, projectOverrides } = useSessionContextFilter(hubContextSync)
    const projectPicker = useCreateSessionProjects(props.api, props.machines, sessions,
        { workAliases, projectOverrides, projects: projectPreferences.projects }, !props.editor, Boolean(props.isLoading))
    const trimmedDirectory = directory.trim()
    const directoryProjectKey = machineId ? projectKey(machineId, trimmedDirectory) : null
    const directoryProject = projectPicker.projects.find(project => project.key === directoryProjectKey)
    const isKnownProject = Boolean(directoryProject || (directoryProjectKey !== null && pickedProject.current === directoryProjectKey))
    const directoryMachineLabel = selectedMachine ? getMachineTitle(selectedMachine) : directoryProject?.host
    const hasProjectShortcuts = projectPicker.working.length > 0 || projectPicker.recent.length > 0 || projectPicker.checking
    const deferredDirectory = useDeferredValue(trimmedDirectory)
    const suggestedPaths = useDirectorySuggestions(machineId, sessions, recentPaths)
    const hiddenPaths = useMemo(
        () => new Set(projectPreferences.projects.filter(project => project.machineId === machineId && project.hidden).map(project => project.path)),
        [projectPreferences.projects, machineId]
    )
    const allPaths = useMemo(() => suggestedPaths.filter(path => !hiddenPaths.has(path)), [suggestedPaths, hiddenPaths])

    const pathsToCheck = useMemo(
        () => Array.from(new Set([
            ...(deferredDirectory ? [deferredDirectory] : []),
            ...allPaths
        ])).slice(0, 1000),
        [allPaths, deferredDirectory]
    )

    const { pathExistence, outsideWorkspaceRoots, checkPathsExists } = useMachinePathsExists(
        props.api,
        machineId,
        pathsToCheck
    )

    const verifiedPaths = useMemo(
        () => allPaths.filter((path) => pathExistence[path]),
        [allPaths, pathExistence]
    )

    const deferredDirectoryExists = deferredDirectory
        ? pathExistence[deferredDirectory]
        : undefined
    const discoverOpencodeModels = shouldEnableOpencodeModelDiscovery({
        agent: needsCatalog('opencode') || (managingAllModels && availableAgents.includes('opencode')) ? 'opencode' : agent,
        machineId,
        cwd: deferredDirectory,
        cwdExists: deferredDirectoryExists,
    })
    const opencodeModelsState = useOpencodeModelsForCwd({
        api: props.api,
        machineId,
        cwd: deferredDirectory,
        // Gate on positive existence: typing partial paths must not spawn an
        // expensive `opencode acp` probe for a non-existent cwd while the
        // existence check is in flight.
        enabled: discoverOpencodeModels
    })
    const opencodeVariantsState = useOpencodeModelVariants({
        api: props.api,
        machineId,
        cwd: deferredDirectory || null,
        enabled: discoverOpencodeModels && !opencodeModelsState.isLoading && opencodeModelsState.availableModels.length > 0
    })
    const opencodeEffectiveModelId = !opencodeSelectedModel || opencodeSelectedModel === 'auto'
        ? OPENCODE_HARDCODED_MODEL_ID : opencodeSelectedModel
    const opencodeVariantOptions = useMemo(() => opencodeLevels(
        deferredDirectory === trimmedDirectory ? opencodeVariantsState.variants : null, opencodeEffectiveModelId
    ), [deferredDirectory, trimmedDirectory, opencodeVariantsState.variants, opencodeEffectiveModelId])
    const savedOpencodeEffort = modelPreferences.preferences.find(row => row.agent === 'opencode' && row.modelId === opencodeEffectiveModelId)?.reasoningEffort
    const opencodeDefaultEffort = supportedEffort(opencodeVariantOptions, savedOpencodeEffort, getDefaultOpencodeReasoningEffort(opencodeEffectiveModelId))
    const effectiveOpencodeEffort = supportedEffort(opencodeVariantOptions, modelReasoningEffort, opencodeDefaultEffort) ?? 'default'
    const opencodeLoading = deferredDirectory !== trimmedDirectory || (deferredDirectory !== '' && deferredDirectoryExists === undefined)
        || opencodeModelsState.isLoading || opencodeVariantsState.isLoading
    const effortStatus = agent === 'opencode' && !opencodeVariantOptions
        ? (opencodeLoading ? 'loading' : 'unavailable')
        : agent === 'codex' && !codexModel ? (codexModelsState.isLoading ? 'loading' : 'unavailable') : undefined
    const opencodeCatalogPending = agent === 'opencode'
        && (Boolean(opencodeSelectedModel) || modelReasoningEffort !== 'default')
        && deferredDirectory !== ''
        && (
            deferredDirectoryExists === undefined
            || (deferredDirectoryExists === true
                && (opencodeModelsState.isLoading || opencodeVariantsState.isLoading))
        )

    useEffect(() => {
        if (
            agent !== 'opencode'
            || modelReasoningEffort === 'default'
            || opencodeCatalogPending
            || !opencodeVariantOptions
        ) {
            return
        }
        if (!isOpencodeReasoningEffortValid(modelReasoningEffort, opencodeVariantOptions)) {
            setModelReasoningEffort('default')
        }
    }, [agent, modelReasoningEffort, opencodeVariantOptions, opencodeCatalogPending])
    const grokModelsState = useGrokModelsForCwd({
        api: props.api,
        machineId,
        cwd: deferredDirectory,
        enabled: shouldEnableGrokModelDiscovery({
            agent: needsCatalog('grok') ? 'grok' : agent,
            machineId,
            cwd: deferredDirectory,
            cwdExists: deferredDirectoryExists,
        })
    })
    const copilotModelsState = useCopilotModelsForCwd({
        api: props.api,
        machineId,
        cwd: deferredDirectory,
        enabled: needsCatalog('copilot') && deferredDirectoryExists === true
    })
    const kimiModelsState = useKimiModelsForCwd({
        api: props.api,
        machineId,
        cwd: deferredDirectory,
        enabled: shouldEnableKimiModelDiscovery({
            agent: needsCatalog('kimi') ? 'kimi' : agent,
            machineId,
            cwd: deferredDirectory,
            cwdExists: deferredDirectoryExists,
        })
    })
    const kimiModelOptions = useMemo(
        () => buildKimiModelOptions(kimiModelsState.availableModels),
        [kimiModelsState.availableModels]
    )
    const copilotModelOptions = useMemo(
        () => [
            { value: 'auto', label: 'Auto' },
            ...copilotModelsState.availableModels
                .filter((candidate) => candidate.modelId !== 'auto')
                .map((candidate) => ({
                    value: candidate.modelId,
                    label: candidate.name ?? candidate.modelId
                }))
        ],
        [copilotModelsState.availableModels]
    )
    const grokModelOptions = useMemo(
        () => buildGrokModelOptions(grokModelsState.availableModels),
        [grokModelsState.availableModels]
    )
    const grokEffortOptions = useMemo(
        () => buildGrokEffortOptions(
            grokModelsState.availableModels,
            model,
            grokModelsState.currentModelId
        ),
        [grokModelsState.availableModels, grokModelsState.currentModelId, model]
    )
    useEffect(() => {
        if (
            agent === 'grok'
            && grokPermissionMode === 'auto'
            && grokModelsState.autoPermissionModeSupported === false
        ) {
            setGrokPermissionMode('default')
        }
    }, [agent, grokPermissionMode, grokModelsState.autoPermissionModeSupported])
    const agyModelsState = useAgyModels({
        api: props.api,
        machineId,
        enabled: availableAgents.includes('agy') && Boolean(machineId)
    })
    const agyGroups = useMemo(() => {
        const groups = new Map<string, { value: string; label: string; variants: Array<{ id: string; effort: string }> }>()
        for (const entry of agyModelsState.availableModels) {
            if (isRemovedAgyModel(entry.modelId)) continue
            const match = entry.modelId.match(/^(.*)-(low|medium|high|xhigh|max)$/)
            const base = match?.[1] ?? entry.modelId
            const label = entry.name ?? base
            const group = groups.get(base) ?? {
                value: base,
                label: match ? modelChoiceLabel(label) : label,
                variants: []
            }
            if (match) group.variants.push({ id: entry.modelId, effort: match[2] })
            groups.set(base, group)
        }
        const order = ['low', 'medium', 'high', 'xhigh', 'max']
        return [...groups.values()].map(group => ({ ...group, variants: group.variants.sort((a, b) => order.indexOf(a.effort) - order.indexOf(b.effort)) }))
    }, [agyModelsState.availableModels])
    const agyWire = agyModelPickedByUserRef.current ? agySelectedModel ?? AGY_HIGH_MODEL_ID : AGY_HIGH_MODEL_ID
    const agyBase = agyWire.replace(/-(low|medium|high|xhigh|max)$/, '')
    const agyGroup = agyGroups.find(group => group.value === agyBase)
    const savedAgyEffort = modelPreferences.preferences.find(row => row.agent === 'agy' && row.modelId === agyBase)?.reasoningEffort

    const claudeModelsState = useClaudeModels({ api: props.api, machineId, enabled: needsCatalog('claude') && !claudeGlmBranded })
    const claudeModelOptions = useMemo(() => {
        const discovered = getClaudeModelChoices(claudeModelsState.availableModels)
        return discovered.length ? [{ value: 'auto', label: t('newSession.model.default') }, ...discovered] : MODEL_OPTIONS.claude
    }, [claudeModelsState.availableModels, t])
    const claudeEffortLevels = getClaudeEffortLevelsForModel(model === 'auto' ? null : model, claudeModelsState.availableModels)
    useEffect(() => {
        if (agent === 'claude' && !claudeGlmBranded && effort !== 'auto'
            && claudeEffortLevels && !claudeEffortLevels.includes(effort)) setEffort('auto')
    }, [agent, claudeGlmBranded, effort, claudeEffortLevels])
    const dshModelsState = useDshModelsForMachine({ api: props.api, machineId, enabled: agent === 'dsh' })
    const dshModelOptions = [{ value: 'auto', label: t('newSession.model.default') }, ...dshModelsState.availableModels.map(row => ({ value: row.modelId, label: row.name ?? row.modelId }))]

    const piModelsState = usePiModelsForMachine({
        api: props.api,
        machineId,
        enabled: needsCatalog('pi') && Boolean(machineId)
    })
    // Pi models are grouped by provider (optionSource: 'machine' in the agent
    // config descriptor). Option values are provider-qualified
    // (`provider/modelId`) so two providers sharing a modelId stay distinct;
    // the CLI startup match resolves the qualified id before applying set_model.
    const piModelOptions = useMemo(() => {
        const groups = groupModelsByProvider(piModelsState.availableModels)
        return [
            { value: 'auto', label: 'Default' },
            ...groups.flatMap((group) => group.models.map((model) => ({
                value: `${model.provider || 'unknown'}/${model.modelId}`,
                label: model.name ?? model.modelId,
                group: group.label,
            }))),
        ]
    }, [piModelsState.availableModels])
    const piSelectedModel = useMemo(() => {
        if (agent !== 'pi' || model === 'auto') return null
        const slash = model.indexOf('/')
        if (slash > 0) {
            const provider = model.slice(0, slash)
            const modelId = model.slice(slash + 1)
            return piModelsState.availableModels.find(
                (candidate) => candidate.provider === provider && candidate.modelId === modelId
            ) ?? null
        }
        return piModelsState.availableModels.find((candidate) => candidate.modelId === model) ?? null
    }, [agent, model, piModelsState.availableModels])
    useEffect(() => {
        // A non-reasoning Pi model must not carry a stale launch effort (the
        // CLI would reject it and fall back to Pi's default), and a level the
        // selected model's thinkingLevelMap marks unsupported must not survive
        // a model switch (mirrors the HappyComposer effort reconciliation).
        if (agent !== 'pi' || effort === 'auto') {
            return
        }
        if (piSelectedModel?.reasoning === false) {
            setEffort('auto')
            return
        }
        // Reset a level the current selection cannot offer, so a level the
        // field no longer renders can never be submitted. This covers:
        //   - a resolved model whose map excludes the level;
        //   - the Default selection (model === 'auto', no map, hides xhigh/max);
        //   - a failed catalog request, where a restored explicit model stays
        //     unresolved for good and creation is not blocked (only loading
        //     gates it), so waiting for a map that will never arrive would let
        //     the hidden level through.
        // While a concrete model is still resolving (no error yet) do not
        // reset — the map may still prove a restored xhigh/max valid.
        const piSelectionSettled = model === 'auto'
            || Boolean(piSelectedModel)
            || Boolean(piModelsState.error)
        if (
            piSelectionSettled
            && !isThinkingLevelSupported(effort, piSelectedModel?.thinkingLevelMap)
        ) {
            setEffort('auto')
        }
    }, [agent, model, piSelectedModel, piModelsState.error, effort])
    useEffect(() => {
        // Reconcile a restored Pi selection with the live machine catalog
        // (mirrors the Codex/Grok/Copilot validation effects). A model that
        // left the catalog must not stay in state: the native select would
        // visually fall back to Default while Create still sends the stale id.
        if (
            agent !== 'pi'
            || piModelsState.isLoading
            || piModelsState.error
            || modelPreferences.loading
            || model === 'auto'
        ) {
            return
        }
        if (!selectedCustomModel && !piModelOptions.some((option) => option.value === model)) {
            setModel('auto')
            setEffort('auto')
        }
    }, [agent, model, piModelOptions, piModelsState.error, piModelsState.isLoading, modelPreferences.loading, selectedCustomModel])
    useEffect(() => {
        if (preserveRestoredDraftRef.current) {
            return
        }
        // Reset selection when agent / machine changes. The default is "Default"
        // (null → no --model → agy uses its own default); we intentionally do NOT
        // auto-pick the first model, so the user's explicit "Default" choice
        // sticks instead of snapping to the first option.
        agyModelPickedByUserRef.current = false
        setAgySelectedModel(null)
    }, [agent, machineId])

    useEffect(() => {
        if (agent === 'agy' && isRemovedAgyModel(agySelectedModel)) {
            setAgySelectedModel(null)
            return
        }
        if (
            agent !== 'agy'
            || agyModelsState.isLoading
            || agyModelsState.error
            || agySelectedModel === null
            || agySelectedModel === AGY_HIGH_MODEL_ID
            || agyModelPickedByUserRef.current
        ) {
            return
        }
        if (!agyModelsState.availableModels.some((candidate) => candidate.modelId === agySelectedModel)) {
            setAgySelectedModel(null)
        }
    }, [
        agent,
        agyModelsState.availableModels,
        agyModelsState.error,
        agyModelsState.isLoading,
        agySelectedModel
    ])

    useEffect(() => {
        // Project catalogs reload independently of the model selected for launch.
        if (preserveRestoredDraftRef.current) {
            return
        }
        setOpencodeSelectedModel(null)
    }, [agent, machineId])

    const usesNativeSelect = usesNativePermissionSelect(agent)
    const usesSharedPermissionMode = usesSharedPermissionModeState(agent)


    useEffect(() => {
        if (agent !== 'agy' || agyModelPickedByUserRef.current || !savedAgyEffort) return
        const variant = agyGroup?.variants.find(item => item.effort === savedAgyEffort)
        if (variant) { agyModelPickedByUserRef.current = true; setAgySelectedModel(variant.id) }
    }, [agent, agyGroup, savedAgyEffort])

    useEffect(() => {
        if (
            agent !== 'grok'
            || deferredDirectoryExists !== true
            || grokModelsState.isLoading
            || grokModelsState.error
            || modelPreferences.loading
        ) {
            return
        }
        if (
            model !== 'auto'
            && !selectedCustomModel
            && !grokModelsState.availableModels.some((candidate) => candidate.modelId === model)
        ) {
            setModel('auto')
        }
        if (
            effort !== 'auto'
            && !grokEffortOptions.some((option) => option.value === effort)
        ) {
            setEffort('auto')
        }
    }, [
        agent,
        modelPreferences.loading,
        selectedCustomModel,
        deferredDirectoryExists,
        effort,
        grokEffortOptions,
        grokModelsState.availableModels,
        grokModelsState.error,
        grokModelsState.isLoading,
        model
    ])
    useEffect(() => {
        if (
            agent === 'copilot'
            && deferredDirectoryExists === true
            && !copilotModelsState.isLoading
            && !copilotModelsState.error
            && !modelPreferences.loading
            && !selectedCustomModel
            && model !== 'auto'
            && !copilotModelsState.availableModels.some((candidate) => candidate.modelId === model)
        ) {
            setModel('auto')
        }
    }, [
        agent,
        modelPreferences.loading,
        selectedCustomModel,
        copilotModelsState.availableModels,
        copilotModelsState.error,
        copilotModelsState.isLoading,
        deferredDirectoryExists,
        model
    ])
    useEffect(() => {
        if (
            agent === 'kimi'
            && deferredDirectoryExists === true
            && !kimiModelsState.isLoading
            && !kimiModelsState.error
            && !modelPreferences.loading
            && !selectedCustomModel
            && model !== 'auto'
            && !kimiModelsState.availableModels.some((candidate) => candidate.modelId === model)
        ) {
            setModel('auto')
        }
    }, [
        agent,
        modelPreferences.loading,
        selectedCustomModel,
        kimiModelsState.availableModels,
        kimiModelsState.error,
        kimiModelsState.isLoading,
        deferredDirectoryExists,
        model
    ])

    const currentDirectoryExists = trimmedDirectory ? pathExistence[trimmedDirectory] : undefined
    const directoryOutsideWorkspaceRoots = Boolean(trimmedDirectory) &&
        (outsideWorkspaceRoots.has(trimmedDirectory) || directoryProject?.status === 'outside')
    const projectOffline = Boolean(isKnownProject && (!selectedMachine || selectedMachine.active === false))
    const projectMissing = directoryProject?.status === 'missing'
    const projectUnverified = isKnownProject && (currentDirectoryExists === false ||
        (currentDirectoryExists !== true && directoryProject?.status !== 'available'))
    const projectBlocked = projectOffline || projectMissing || projectUnverified
    const needsDirectoryCreationWarning = !isKnownProject && !directoryOutsideWorkspaceRoots
        && sessionType === 'simple'
        && trimmedDirectory !== ''
        && currentDirectoryExists === false
    const missingWorktreeDirectory = !directoryOutsideWorkspaceRoots
        && sessionType === 'worktree'
        && trimmedDirectory !== ''
        && currentDirectoryExists === false
    const directoryStatusMessage = directoryOutsideWorkspaceRoots
        ? t('newSession.directoryOutsideWorkspaceRoots')
        : projectOffline
            ? t('newSession.projects.offline')
            : projectMissing
                ? t('newSession.projects.missing')
                : missingWorktreeDirectory
                    ? t('session.directoryMissingWorktree')
                    : projectUnverified && currentDirectoryExists === false
                        ? t('newSession.projects.unchecked')
                        : needsDirectoryCreationWarning
                            ? t(directoryCreationConfirmed ? 'session.directoryMissingSimpleConfirm' : 'session.directoryMissingSimple')
                            : null
    const directoryStatusTone = directoryOutsideWorkspaceRoots || missingWorktreeDirectory || projectOffline || projectMissing
        ? 'error'
        : needsDirectoryCreationWarning ? 'warning' : null
    const createLabel = needsDirectoryCreationWarning && directoryCreationConfirmed
        ? t('session.createAndCreateDirectory')
        : undefined

    useEffect(() => {
        setDirectoryCreationConfirmed(false)
    }, [machineId, sessionType, trimmedDirectory])

    const getSuggestions = useDirectoryAutocomplete(props.api, selectedMachine, verifiedPaths, hiddenPaths, projectPreferences.aliasFor)

    const activeQuery = (!isDirectoryFocused || suppressSuggestions) ? null : directory

    const [suggestions, selectedIndex, moveUp, moveDown, clearSuggestions] = useActiveSuggestions(
        activeQuery,
        getSuggestions,
        { allowEmptyQuery: true, autoSelectFirst: false }
    )



    const handleArchiveCodexImportSession = useCallback(async (session: CodexLocalSessionSummary) => {
        if (!props.api) return
        const result = await props.api.archiveCodexSession(session.id, codexImportMachineId ?? machineId)
        if (!result.success) {
            throw new Error(result.error)
        }
        setCodexImportSessions((current) => current.filter((item) => item.id !== session.id))
        if (selectedCodexImportSessionId === session.id) {
            setSelectedCodexImportSessionId(null)
        }
    }, [codexImportMachineId, machineId, props.api, selectedCodexImportSessionId])

    const loadCodexImportSessions = useCallback(async () => {
        if (agent !== 'codex' || !machineId) return
        setIsLoadingCodexImportSessions(true)
        setCodexImportError(null)
        try {
            const result = await props.api.getCodexSessions(trimmedDirectory || null, machineId)
            setCodexImportSessions(result.sessions)
            setCodexImportMachineId(result.machineId ?? machineId)
            setSelectedCodexImportSessionId((current) => current && result.sessions.some((session) => session.id === current) ? current : null)
        } catch (e) {
            setCodexImportSessions([])
            setCodexImportMachineId(null)
            setSelectedCodexImportSessionId(null)
            setCodexImportError(e instanceof Error ? e.message : t('codexSync.failed.body'))
        } finally {
            setIsLoadingCodexImportSessions(false)
        }
    }, [agent, machineId, props.api, trimmedDirectory, t])

    useEffect(() => {
        piLoadGenerationRef.current += 1
        setIsLoadingPiImportSessions(false)
    }, [agent, machineId, trimmedDirectory])

    useEffect(() => () => {
        piLoadGenerationRef.current += 1
    }, [])

    const loadPiImportSessions = useCallback(async () => {
        if (agent !== 'pi' || !machineId) return
        const generation = ++piLoadGenerationRef.current
        setIsLoadingPiImportSessions(true)
        setPiImportError(null)
        try {
            const result = await props.api.getPiSessions(trimmedDirectory || null, machineId)
            if (generation !== piLoadGenerationRef.current) return
            if (!result.success) throw new Error(result.error)
            setPiImportSessions(result.sessions)
            setPiImportMachineId(result.machineId ?? machineId)
            setSelectedPiImportSessionId((current) => current && result.sessions.some((session) => session.id === current) ? current : null)
        } catch (loadError) {
            if (generation !== piLoadGenerationRef.current) return
            setPiImportSessions([])
            setPiImportMachineId(null)
            setSelectedPiImportSessionId(null)
            setPiImportError(loadError instanceof Error ? loadError.message : t('piImport.failed.body'))
        } finally {
            if (generation === piLoadGenerationRef.current) setIsLoadingPiImportSessions(false)
        }
    }, [agent, machineId, props.api, trimmedDirectory, t])

    useEffect(() => {
        opencodeLoadGenerationRef.current += 1
        setIsLoadingOpencodeImportSessions(false)
    }, [agent, machineId, trimmedDirectory])

    useEffect(() => () => {
        opencodeLoadGenerationRef.current += 1
    }, [])

    const loadOpencodeImportSessions = useCallback(async () => {
        if (agent !== 'opencode' || !machineId) return
        const generation = ++opencodeLoadGenerationRef.current
        setIsLoadingOpencodeImportSessions(true)
        setOpencodeImportError(null)
        try {
            const result = await props.api.getOpencodeSessions(trimmedDirectory || null, machineId)
            if (generation !== opencodeLoadGenerationRef.current) return
            if (!result.success) throw new Error(result.error)
            setOpencodeImportSessions(result.sessions)
            setOpencodeImportMachineId(result.machineId ?? machineId)
            setSelectedOpencodeImportSessionId((current) => current && result.sessions.some((session) => session.id === current) ? current : null)
        } catch (loadError) {
            if (generation !== opencodeLoadGenerationRef.current) return
            setOpencodeImportSessions([])
            setOpencodeImportMachineId(null)
            setSelectedOpencodeImportSessionId(null)
            setOpencodeImportError(loadError instanceof Error ? loadError.message : t('opencodeSync.failed.body'))
        } finally {
            if (generation === opencodeLoadGenerationRef.current) setIsLoadingOpencodeImportSessions(false)
        }
    }, [agent, machineId, props.api, trimmedDirectory, t])

    useEffect(() => {
        setSelectedCursorImportSessionId((current) => current && cursorImport.sessions.some((session) => session.id === current) ? current : null)
    }, [cursorImport.sessions])

    const formatCursorImportError = useCallback((code?: string, message?: string): string => {
        if (!code) return message?.trim() || t('cursorImport.failed.body')
        const key = `cursorImport.error.${code}` as const
        const localized = t(key)
        if (localized !== key) return localized
        return message?.trim() || t('cursorImport.failed.body')
    }, [t])

    const formatOpencodeImportError = useCallback((_code?: string, message?: string): string => {
        return message?.trim() || t('opencodeSync.failed.body')
    }, [t])

    const formatPiImportError = useCallback((code?: string, message?: string): string => {
        if (code === 'transcript_diverged') return t('piImport.error.diverged')
        if (code === 'session_active') return t('piImport.error.active')
        return message?.trim() || t('piImport.failed.body')
    }, [t])

    const normalizeCodexScriptError = useCallback((message: string | null | undefined, fallback: string): string => {
        const raw = (message ?? '').trim()
        if (!raw) return fallback
        if (/执行超时|timed\s*out|timeout/i.test(raw)) return t('codexSync.error.timeout')
        if (/当前会话仍处于活跃状态，请等待会话结束后重试|Active Hapi process already has this Codex thread/i.test(raw)) {
            return t('codexSync.error.active')
        }
        if (/未安装\/找不到codex客户端|unable to find codex launcher|找不到.*codex/i.test(raw)) {
            return t('codexSync.restart.failed.notFound')
        }
        return raw
    }, [t])

    const formatCodexImportFailure = useCallback((reason: string): string => {
        if (
            reason === t('codexSync.error.timeout')
            || reason === t('codexSync.error.active')
            || reason === t('codexSync.restart.failed.notFound')
        ) {
            return reason
        }
        return t('codexSync.failed.bodyWithReason', { reason })
    }, [t])

    const handleRestartCodexDesktop = useCallback(async () => {
        setIsRestartingCodexDesktop(true)
        try {
            const status = await props.api.getCodexDesktopStatus()
            if (!status.codexClientAvailable) throw new Error(t('codexSync.restart.failed.notFound'))

            const result = await props.api.restartCodexDesktop()
            if (!result.success) {
                throw new Error(normalizeCodexScriptError(result.error, t('codexSync.restart.failed.body')))
            }
            addToast({
                title: t('codexSync.restart.started.title'),
                body: t('codexSync.restart.started.body'),
                sessionId: '',
                url: ''
            })
        } catch (restartError) {
            addToast({
                title: t('codexSync.restart.failed.title'),
                body: normalizeCodexScriptError(
                    restartError instanceof Error ? restartError.message : null,
                    t('codexSync.restart.failed.body')
                ),
                sessionId: '',
                url: ''
            })
        } finally {
            setIsRestartingCodexDesktop(false)
        }
    }, [addToast, normalizeCodexScriptError, props.api, t])

    const closeDuplicateMergeDialog = useCallback(() => {
        setIsDuplicateMergeConfirmOpen(false)
        setPendingDuplicateSessionIds([])
        setPendingDuplicateHapiSessionIds([])
        setDuplicateSessionGroups([])
    }, [])

    const handleBulkImportCodexSessions = useCallback(async (sessionIds: string[]) => {
        if (isBulkImportingCodexSessions || isLoadingCodexImportSessions) return

        setIsBulkImportingCodexSessions(true)
        try {
            const result = await props.api.syncCodexSession({
                sessionIds,
                cwd: trimmedDirectory || null,
                machineId: codexImportMachineId ?? machineId
            })
            if (!result.success) {
                throw new Error(normalizeCodexScriptError(result.error, t('codexSync.failed.body')))
            }

            markCodexSessionsImported(sessionIds)
            setSelectedCodexImportSessionId((current) =>
                clearBatchImportedCodexSelection(current, sessionIds)
            )
            setIsCodexImportDialogOpen(false)
            addToast({
                title: t('codexSync.success.title'),
                body: t('codexSync.success.body', { n: result.syncedCount ?? sessionIds.length }),
                sessionId: '',
                url: ''
            })
            await refetchSessions()

            closeDuplicateMergeDialog()
            setPendingDuplicateHapiSessionIds(result.hapiSessionIds ?? [])
            try {
                const duplicateResult = await props.api.getCodexDuplicateSessions({ sessionIds })
                if (!duplicateResult.success) {
                    throw new Error(normalizeCodexScriptError(
                        duplicateResult.error,
                        t('codexSync.duplicates.detect.failed.body')
                    ))
                }
                if (duplicateResult.duplicates.length > 0) {
                    setPendingDuplicateSessionIds(sessionIds)
                    setPendingDuplicateHapiSessionIds(result.hapiSessionIds ?? [])
                    setDuplicateSessionGroups(duplicateResult.duplicates)
                    setIsDuplicateMergeConfirmOpen(true)
                }
            } catch (duplicateError) {
                addToast({
                    title: t('codexSync.duplicates.detect.failed.title'),
                    body: normalizeCodexScriptError(
                        duplicateError instanceof Error ? duplicateError.message : null,
                        t('codexSync.duplicates.detect.failed.body')
                    ),
                    sessionId: '',
                    url: ''
                })
            }
        } catch (importError) {
            const reason = normalizeCodexScriptError(
                importError instanceof Error ? importError.message : null,
                t('dialog.error.default')
            )
            addToast({
                title: t('codexSync.failed.title'),
                body: formatCodexImportFailure(reason),
                sessionId: '',
                url: ''
            })
        } finally {
            setIsBulkImportingCodexSessions(false)
        }
    }, [
        addToast,
        closeDuplicateMergeDialog,
        codexImportMachineId,
        formatCodexImportFailure,
        isBulkImportingCodexSessions,
        isLoadingCodexImportSessions,
        machineId,
        normalizeCodexScriptError,
        props.api,
        refetchSessions,
        t,
        trimmedDirectory
    ])

    const handleMergeDuplicateSessions = useCallback(async () => {
        if (isMergingDuplicateSessions || pendingDuplicateSessionIds.length === 0) return

        setIsMergingDuplicateSessions(true)
        try {
            const result = await props.api.mergeCodexDuplicateSessions({ sessionIds: pendingDuplicateSessionIds })
            if (!result.success) {
                throw new Error(normalizeCodexScriptError(result.error, t('codexSync.duplicates.merge.failed.body')))
            }
            addToast({
                title: t('codexSync.duplicates.merge.success.title'),
                body: t('codexSync.duplicates.merge.success.body'),
                sessionId: '',
                url: ''
            })
            const redirectSessionId = resolveCodexImportRedirectSessionId(
                result.merged,
                pendingDuplicateHapiSessionIds
            )
            closeDuplicateMergeDialog()
            await refetchSessions()
            if (redirectSessionId) props.onSuccess(redirectSessionId)
        } catch (mergeError) {
            addToast({
                title: t('codexSync.duplicates.merge.failed.title'),
                body: normalizeCodexScriptError(
                    mergeError instanceof Error ? mergeError.message : null,
                    t('codexSync.duplicates.merge.failed.body')
                ),
                sessionId: '',
                url: ''
            })
            throw mergeError
        } finally {
            setIsMergingDuplicateSessions(false)
        }
    }, [
        addToast,
        closeDuplicateMergeDialog,
        isMergingDuplicateSessions,
        normalizeCodexScriptError,
        pendingDuplicateHapiSessionIds,
        pendingDuplicateSessionIds,
        props.api,
        props.onSuccess,
        refetchSessions,
        t
    ])

    const handleBulkImportPiSessions = useCallback(async (sessionIds: string[]) => {
        if (isBulkImportingPiSessions || isLoadingPiImportSessions) return
        setIsBulkImportingPiSessions(true)
        try {
            const result = await props.api.importPiSessions({
                sessionIds,
                cwd: trimmedDirectory || null,
                machineId: piImportMachineId ?? machineId
            })
            const importedCount = result.results.filter((item) => item.hapiSessionId && !item.error).length
            const failed = result.results.filter((item) => item.error)
            if (importedCount > 0) {
                addToast({
                    title: t('piImport.success.title'),
                    body: t('piImport.success.body', { n: importedCount }),
                    sessionId: '',
                    url: ''
                })
                await refetchSessions()
                await loadPiImportSessions()
            }
            if (failed.length > 0) {
                const first = failed[0]!.error!
                addToast({
                    title: t('piImport.failed.title'),
                    body: t('piImport.failed.partial', {
                        failed: failed.length,
                        reason: formatPiImportError(first.code, first.message)
                    }),
                    sessionId: '',
                    url: ''
                })
                return
            }
            setIsPiImportDialogOpen(false)
            setSelectedPiImportSessionId(null)
        } catch (importError) {
            addToast({
                title: t('piImport.failed.title'),
                body: importError instanceof Error ? importError.message : t('piImport.failed.body'),
                sessionId: '',
                url: ''
            })
        } finally {
            setIsBulkImportingPiSessions(false)
        }
    }, [
        addToast,
        formatPiImportError,
        isBulkImportingPiSessions,
        isLoadingPiImportSessions,
        loadPiImportSessions,
        machineId,
        piImportMachineId,
        props.api,
        refetchSessions,
        t,
        trimmedDirectory
    ])

    const handleBulkImportOpencodeSessions = useCallback(async (sessionIds: string[]) => {
        if (isBulkImportingOpencodeSessions || isLoadingOpencodeImportSessions) return
        setIsBulkImportingOpencodeSessions(true)
        try {
            const result = await props.api.importOpencodeSessions({
                sessionIds,
                cwd: trimmedDirectory || null,
                machineId: opencodeImportMachineId ?? machineId
            })
            const importedCount = result.results.filter((item) => item.hapiSessionId && !item.error).length
            const failed = result.results.filter((item) => item.error)
            if (importedCount > 0) {
                addToast({
                    title: t('opencodeSync.success.title'),
                    body: t('opencodeSync.success.body', { n: importedCount }),
                    sessionId: '',
                    url: ''
                })
                await refetchSessions()
                await loadOpencodeImportSessions()
            }
            if (failed.length > 0) {
                const first = failed[0]!.error!
                addToast({
                    title: t('opencodeSync.failed.title'),
                    body: t('opencodeSync.failed.partial', {
                        failed: failed.length,
                        reason: formatOpencodeImportError(first.code, first.message)
                    }),
                    sessionId: '',
                    url: ''
                })
                return
            }
            setIsOpencodeImportDialogOpen(false)
            setSelectedOpencodeImportSessionId(null)
        } catch (importError) {
            addToast({
                title: t('opencodeSync.failed.title'),
                body: importError instanceof Error ? importError.message : t('opencodeSync.failed.body'),
                sessionId: '',
                url: ''
            })
        } finally {
            setIsBulkImportingOpencodeSessions(false)
        }
    }, [
        addToast,
        formatOpencodeImportError,
        isBulkImportingOpencodeSessions,
        isLoadingOpencodeImportSessions,
        loadOpencodeImportSessions,
        machineId,
        opencodeImportMachineId,
        props.api,
        refetchSessions,
        t,
        trimmedDirectory
    ])

    const handleBulkImportCursorSessions = useCallback(async (sessionIds: string[]) => {
        if (isBulkImportingCursorSessions || cursorImport.isLoading) return
        setIsBulkImportingCursorSessions(true)
        try {
            const result = await props.api.importCursorSessions({
                sessionIds,
                cwd: trimmedDirectory || null,
                machineId: cursorImport.machineId ?? machineId
            })
            const importedCount = result.results.filter((item) => item.hapiSessionId && !item.error && item.action === 'created').length
            const failed = result.results.filter((item) => item.error)
            if (importedCount > 0) {
                addToast({
                    title: t('cursorImport.success.title'),
                    body: t('cursorImport.success.body', { n: importedCount }),
                    sessionId: '',
                    url: ''
                })
                await refetchSessions()
                await cursorImport.refresh()
            }
            if (failed.length > 0) {
                const first = failed[0]!.error!
                addToast({
                    title: t('cursorImport.failed.title'),
                    body: t('cursorImport.failed.partial', {
                        failed: failed.length,
                        reason: formatCursorImportError(first.code, first.message)
                    }),
                    sessionId: '',
                    url: ''
                })
                return
            }
            setIsCursorImportDialogOpen(false)
            setSelectedCursorImportSessionId(null)
        } catch (importError) {
            addToast({
                title: t('cursorImport.failed.title'),
                body: apiErrorMessage(importError, t('cursorImport.failed.body')),
                sessionId: '',
                url: ''
            })
        } finally {
            setIsBulkImportingCursorSessions(false)
        }
    }, [
        addToast,
        cursorImport.isLoading,
        cursorImport.machineId,
        cursorImport.refresh,
        formatCursorImportError,
        isBulkImportingCursorSessions,
        machineId,
        props.api,
        refetchSessions,
        t,
        trimmedDirectory
    ])

    const selectedCodexImportSession = useMemo(
        () => codexImportSessions.find((session) => session.id === selectedCodexImportSessionId) ?? null,
        [codexImportSessions, selectedCodexImportSessionId]
    )
    const selectedPiImportSession = useMemo(
        () => piImportSessions.find((session) => session.id === selectedPiImportSessionId) ?? null,
        [piImportSessions, selectedPiImportSessionId]
    )
    const selectedOpencodeImportSession = useMemo(
        () => opencodeImportSessions.find((session) => session.id === selectedOpencodeImportSessionId) ?? null,
        [opencodeImportSessions, selectedOpencodeImportSessionId]
    )
    const selectedCursorImportSession = useMemo(
        () => cursorImport.sessions.find((session) => session.id === selectedCursorImportSessionId) ?? null,
        [cursorImport.sessions, selectedCursorImportSessionId]
    )
    // Pi history import reopens the native session as-is; the launch-only
    // model/effort controls would silently not apply, so hide them.
    const showPiLaunchConfig = agent !== 'pi' || !selectedPiImportSession
    const catalogDefaultModelId = agent === 'grok' ? grokModelsState.currentModelId
        : agent === 'kimi' ? kimiModelsState.currentModelId
            : agent === 'pi' ? piModelsState.currentModelId : agent === 'dsh' ? dshModelsState.currentModelId : null
    const optionsForAgent = (agent: AgentType) => agent === 'claude' && !claudeGlmBranded ? claudeModelOptions
        : agent === 'dsh' ? dshModelOptions
        : agent === 'codex' ? codexModelOptions
        : agent === 'grok' ? grokModelOptions
            : agent === 'copilot' ? copilotModelOptions
                : agent === 'kimi' ? kimiModelOptions
                    : agent === 'pi' && showPiLaunchConfig ? piModelOptions : MODEL_OPTIONS[agent]
    const launchModelOptions = optionsForAgent(agent)
    const nativeDefaultModelName = configuredDefaultModelName
        ?? launchModelOptions.find((option) => option.value === catalogDefaultModelId)?.label
        ?? catalogDefaultModelId
    const namedLaunchModelOptions = launchModelOptions
        .filter((option) => option.value === 'auto' || option.value !== catalogDefaultModelId || model === option.value)
        .map((option) => option.value === 'auto' && nativeDefaultModelName ? { ...option, label: nativeDefaultModelName } : option)
    const handleAgentChange = useCallback((newAgent: AgentType) => {
        preserveRestoredDraftRef.current = false
        setAgent(newAgent)
    }, [])

    function applyModelChoice(choice: ModelChoice) {
        const speed = modelPreferences.preferences.find(row => row.agent === choice.agent && row.modelId === choice.value)?.speed
        if (choice.agent === 'codex') setServiceTier(speed ?? 'fast')
        pendingCursorSpeed.current = choice.agent === 'cursor' ? { id: choice.value, speed: speed === 'fast' ? 'fast' : 'standard' } : null
        if (choice.agent === 'codex' || choice.agent === 'opencode') setModelReasoningEffort('default')
        if (choice.agent === 'agy') {
            agyModelPickedByUserRef.current = choice.value !== 'auto'
            const group = agyGroups.find(item => item.value === choice.value)
            const saved = modelPreferences.preferences.find(row => row.agent === 'agy' && row.modelId === choice.value)?.reasoningEffort
            const fallback = choice.value === AGY_QUICK_MODEL_ID ? AGY_HIGH_MODEL_ID : choice.value
            setAgySelectedModel(group?.variants.find(item => item.effort === saved)?.id ?? group?.variants.find(item => item.effort === 'high')?.id ?? group?.variants[0]?.id ?? fallback)
        } else if (choice.agent === 'opencode') {
            setOpencodeSelectedModel(choice.value === 'auto' ? null : choice.value)
        } else {
            setModel(choice.value)
            if (choice.agent === 'cursor') setCursorSelectedBase('auto')
        }
    }

    const agyQuickModel = {
        value: AGY_QUICK_MODEL_ID,
        label: agyGroups.find(group => group.value === AGY_QUICK_MODEL_ID)?.label ?? AGY_HIGH_MODEL_LABEL
    }
    const codexName = (id: string) => getCodexModelDisplayName(id, resolveCodexModel(codexModelsState.models, id)?.displayName)
    const opencodeCatalogName = (id: string) => opencodeModelsState.availableModels.find(entry => entry.modelId === id)?.name
    const opencodeName = (id: string) => getOpencodeModelDisplayName(id, opencodeCatalogName(id))
    const quickModels: Partial<Record<AgentType, readonly { value: string; label: string }[]>> = {
        codex: CODEX_HARDCODED_OPTIONS.map(({ value }) => ({ value, label: codexName(value) })),
        claude: claudeGlmBranded ? [
            { value: 'auto', label: CLAUDE_GLM_HARDCODED_LABEL },
            { value: CLAUDE_GLM_MODEL_ID, label: CLAUDE_GLM_MODEL_LABEL },
        ] : undefined,
        agy: [agyQuickModel],
        opencode: OPENCODE_HARDCODED_OPTIONS.map(({ value }) => ({ value, label: opencodeName(value) })),
        cursor: [
            { value: CURSOR_GROK_XHIGH_WIRE, label: 'Grok 4.7 Extra High' },
            { value: CURSOR_COMPOSER_STANDARD_WIRE, label: 'Composer 2.5' },
        ],
        minimax: [{ value: 'auto', label: MINIMAX_HARDCODED_LABEL }],
    }
    const opencodeCatalogOptions = opencodeModelsState.availableModels
        .filter(option => !OPENCODE_HARDCODED_OPTIONS.some(quick => quick.value === option.modelId))
        .map(option => ({ value: option.modelId, label: opencodeName(option.modelId) }))
    const manageModelOptions = catalogAgent === 'opencode'
        ? [...OPENCODE_HARDCODED_OPTIONS, ...opencodeCatalogOptions]
        : catalogAgent === 'cursor'
            ? [...(quickModels.cursor ?? []), ...cursorModelsState.availableModels.map(option => ({ value: option.modelId, label: option.name ?? option.modelId }))]
            : catalogAgent === 'agy'
                ? [agyQuickModel, ...agyGroups.filter(group => group.value !== AGY_QUICK_MODEL_ID)]
                : [...(quickModels[catalogAgent] ?? []), ...optionsForAgent(catalogAgent).filter(option => catalogAgent !== 'codex' || (option.value !== 'auto' && option.value !== 'gpt-6-astra'))]
    for (const preference of modelPreferences.preferences) {
        if (preference.agent === catalogAgent
            && !(catalogAgent === 'opencode' && getDeprecatedOpencodeModelReplacement(preference.modelId))
            && !manageModelOptions.some(option => option.value === preference.modelId)) {
            manageModelOptions.push({ value: preference.modelId, label: catalogAgent === 'codex' ? codexName(preference.modelId) : preference.modelId })
        }
    }
    const labelManagedOpencodeModel = ({ value }: { value: string }) => ({
        value,
        label: opencodeName(value)
    })
    const selectedModel = agent === 'agy' ? agyBase
        : agent === 'opencode' ? opencodeSelectedModel ?? OPENCODE_HARDCODED_MODEL_ID
        : agent === 'cursor' ? cursorSpeedOptions?.standard ?? model : model
    const cursorDefaultChoice = model === 'auto' && agent === 'cursor'
        ? cursorQuickPick ?? quickModels.cursor?.find(option => option.value === cursorSpeedOptions?.standard || option.value === cursorEffectiveModel || option.label === nativeDefaultModelName)?.value
        : undefined
    let displayedModel = cursorDefaultChoice ?? selectedModel
    if (agent === 'codex' && model === 'auto') {
        displayedModel = resolveCodexModel(codexModelsState.models, null)?.id ?? 'auto'
    } else if (agent === 'cursor' && selectedModel.endsWith('[fast=false]')) {
        displayedModel = selectedModel.slice(0, -12)
    }
    const modelChoices: ModelChoice[] = availableAgents
        .filter(flavor => effectiveFilter === 'all' || flavor === effectiveFilter)
        .flatMap(flavor => {
            const defaultName = agentAvailability.agents.find(entry => entry.agent === flavor)?.defaultModelName
            const savedForFlavor = modelPreferences.preferences.filter(row => row.agent === flavor
                && !(flavor === 'opencode' && getDeprecatedOpencodeModelReplacement(row.modelId)))
            const catalogOptions = flavor === catalogAgent ? manageModelOptions : flavor === 'agy' ? agyGroups : []
            const choicesForFlavor = [...(quickModels[flavor] ?? [])].filter(option => !savedForFlavor.some(row => row.modelId === option.value && row.hidden))
            for (const preference of savedForFlavor) {
                if (preference.pinned && !preference.hidden && !choicesForFlavor.some(option => option.value === preference.modelId)) {
                    const known = catalogOptions.find(option => option.value === preference.modelId)
                    const fallbackLabel = flavor === 'codex' ? codexName(preference.modelId)
                        : flavor === 'opencode' ? opencodeName(preference.modelId) : preference.modelId
                    choicesForFlavor.push({ value: preference.modelId, label: known?.label ?? fallbackLabel })
                }
            }
            const options = choicesForFlavor.map(option => {
                const alias = savedForFlavor.find(row => row.modelId === option.value)?.alias
                if (option.value !== 'auto' || flavor === 'opencode' || !defaultName) return { ...option, alias }
                // Hide the promotion suffix while preserving the actual release status.
                if (flavor === 'minimax') return { ...option, alias, label: defaultName.replace(/\s+\(Free\)$/i, '') }
                const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9.]/g, '')
                return { ...option, alias, label: normalize(defaultName).startsWith(normalize(option.label)) ? option.label : defaultName }
            })
            if ((quickModels[flavor] || savedForFlavor.length > 0) && flavor === agent && agentChoicePending.current !== flavor && !options.some(option => option.value === displayedModel) && !savedForFlavor.some(row => row.modelId === displayedModel && row.hidden)) {
                const alias = savedForFlavor.find(row => row.modelId === displayedModel)?.alias
                const catalogLabel = agent === 'codex' ? codexName(displayedModel)
                    : agent === 'opencode' ? opencodeName(displayedModel) : undefined
                const label = displayedModel === 'auto'
                    ? nativeDefaultModelName ?? t('newSession.model.default')
                    : catalogLabel ?? (flavor === 'agy' ? catalogOptions.find(option => option.value === displayedModel)?.label : undefined)
                        ?? namedLaunchModelOptions.find(option => option.value === displayedModel)?.label ?? displayedModel
                options.unshift({ value: displayedModel, alias, label })
            }
            return options.map(option => ({ ...option, agent: flavor }))
        })

    const orderedModelChoices = availableAgents
        .filter(flavor => effectiveFilter === 'all' || flavor === effectiveFilter)
        .flatMap(flavor => {
            const choices = modelChoices.filter(choice => choice.agent === flavor)
            const pinned = modelPreferences.preferences
                .filter(preference => preference.agent === flavor && preference.pinned)
                .map(preference => choices.find(choice => choice.value === preference.modelId))
                .filter((choice): choice is ModelChoice => choice !== undefined)
            const pinnedIds = new Set(pinned.map(choice => choice.value))
            return [...pinned, ...choices.filter(choice => !pinnedIds.has(choice.value))]
        })
    const visibleModelChoices = manageAllModels
        ? orderedModelChoices.filter(choice => !modelPreferences.preferences.some(row => row.agent === choice.agent && row.modelId === choice.value && row.showInAll === false))
        : orderedModelChoices
    const managedAgents = manageAllModels ? availableAgents.filter(flavor => flavor !== 'dsh') : [catalogAgent]
    const canManageModels = Boolean(machineId) && !agentAvailability.isLoading && !agentAvailability.error && !modelPreferences.loading
        && (manageAllModels ? managedAgents.length > 0 : effectiveFilter === catalogAgent && catalogAgent !== 'dsh' && (catalogAgent !== 'pi' || showPiLaunchConfig))

    useEffect(() => {
        if (!initialChoicePending.current || modelPreferences.loading || agentAvailability.isLoading || agentAvailability.error) return
        const first = visibleModelChoices[0]
        if (!first) return
        initialChoicePending.current = false
        if (first.agent === agent) applyModelChoice(first)
        else { pendingModelChoice.current = first; setAgent(first.agent) }
    }, [modelPreferences.loading, modelPreferences.preferences, agentAvailability.isLoading, agentAvailability.error, availableAgents])

    useEffect(() => {
        if (!agentChoicePending.current || agentChoicePending.current !== agent || modelPreferences.loading) return
        if (agent === 'cursor' && cursorModelsState.error) {
            agentChoicePending.current = null
            return
        }
        const first = visibleModelChoices.find(choice => choice.agent === agent)
        if (!first) return
        agentChoicePending.current = null
        applyModelChoice(first)
    }, [agent, effectiveFilter, modelPreferences.loading, modelPreferences.preferences, cursorModelsState.error])

    useEffect(() => {
        const pending = pendingCursorSpeed.current
        if (agent !== 'cursor' || !pending || cursorModelsState.isLoading || (!cursorModelsState.error && !cursorModelsState.availableModels.length && !cursorModelsState.cliModelSkus.length)) return
        const options = getCursorModelSpeedOptions(pending.id, [...cursorModelsState.availableModels, ...cursorModelsState.cliModelSkus])
        if (options) setModel(options[pending.speed])
        pendingCursorSpeed.current = null
    }, [agent, model, cursorModelsState.isLoading, cursorModelsState.availableModels, cursorModelsState.cliModelSkus])

    useEffect(() => {
        if (modelPreferences.loading || !modelPreferences.preferences.some(row => row.agent === agent && row.modelId === displayedModel && row.hidden)) return
        const fallback = visibleModelChoices.find(choice => choice.agent === agent)
        if (fallback) applyModelChoice(fallback)
    }, [agent, displayedModel, modelPreferences.loading, modelPreferences.preferences, visibleModelChoices])

    // Agent-change effects reset permissions/effort before applying the explicit
    // pair. Otherwise those resets could silently replace a clicked model.
    useEffect(() => {
        const choice = pendingModelChoice.current
        if (choice?.agent === agent) {
            pendingModelChoice.current = null
            applyModelChoice(choice)
        }
    }, [agent])

    const handleMachineChange = useCallback((newMachineId: string, projectPath?: string) => {
        defaultApplied.current = true
        preserveRestoredDraftRef.current = false
        setMachineId(newMachineId)
        setModel(agent === 'codex' ? CODEX_DEFAULT_MODEL_ID : 'auto')
        setCursorSelectedBase('auto')
        setSelectedCodexImportSessionId(null)
        setCodexImportSessions([])
        setCodexImportMachineId(null)
        setSelectedPiImportSessionId(null)
        setPiImportSessions([])
        setPiImportMachineId(null)
        setSelectedOpencodeImportSessionId(null)
        setOpencodeImportSessions([])
        setOpencodeImportMachineId(null)
        const machine = props.machines.find((candidate) => candidate.id === newMachineId)
        setDirectory(projectPath ?? (machine
            ? projectPreferences.projects.find(p => p.isDefault && p.machineId === newMachineId)?.path ?? resolveDefaultMachineDirectory(machine, getRecentProjectPaths(sessions, newMachineId), projectPreferences.projects.filter(p => p.machineId === newMachineId && p.hidden).map(p => p.path))
            : ''))
    }, [agent, sessions, props.machines, projectPreferences.projects])

    const handleChooseFolderClick = useCallback(() => {
        if (!props.onChooseFolder) {
            return
        }
        saveNewSessionFormDraft({
            muted,
            agentFilter,
            initialPrompt,
            initialImages,
            groupId: props.groupId,
            groupCreation: createGroup ? {
                name: groupName.trim(),
                requestId: groupRequestRef.current?.name === groupName.trim() ? groupRequestRef.current.requestId : randomId(),
            } : undefined,
            agent,
            model: agent === 'agy'
                ? (agySelectedModel ?? 'auto')
                : agent === 'opencode'
                    ? (opencodeSelectedModel ?? 'auto')
                    : model,
            cursorSelectedBase,
            machineId,
            effort,
            modelReasoningEffort,
            serviceTier,
            collaborationMode,
            copilotAgentMode,
            yoloMode,
            nativePermissionMode,
            grokPermissionMode,
            sessionType,
            worktreeName
        })
        props.onChooseFolder({ machineId, directory: trimmedDirectory })
    }, [
        props.onChooseFolder,
        muted,
        agentFilter,
        initialPrompt,
        initialImages,
        props.groupId,
        createGroup,
        groupName,
        agent,
        model,
        opencodeSelectedModel,
        agySelectedModel,
        cursorSelectedBase,
        machineId,
        effort,
        modelReasoningEffort,
        serviceTier,
        collaborationMode,
        copilotAgentMode,
        yoloMode,
        nativePermissionMode,
        grokPermissionMode,
        sessionType,
        worktreeName,
        trimmedDirectory
    ])

    const handleSelectCodexImportSession = useCallback((session: CodexLocalSessionSummary) => {
        setSelectedCodexImportSessionId(session.id)
        if (session.cwd?.trim()) {
            setDirectory(session.cwd.trim())
        }
    }, [])

    const handleSelectPiImportSession = useCallback((session: PiLocalSessionSummary) => {
        setSelectedPiImportSessionId(session.id)
        if (session.cwd?.trim()) setDirectory(session.cwd.trim())
    }, [])

    const handleSelectOpencodeImportSession = useCallback((session: OpencodeLocalSessionSummary) => {
        setSelectedOpencodeImportSessionId(session.id)
        if (session.cwd?.trim()) setDirectory(session.cwd.trim())
    }, [])

    const handleSelectCursorImportSession = useCallback((session: LocalSessionListItem) => {
        setSelectedCursorImportSessionId(session.id)
        if (session.cwd?.trim()) setDirectory(session.cwd.trim())
    }, [])

    const handlePathClick = useCallback((path: string) => {
        defaultApplied.current = true
        setDirectory(path)
    }, [])

    const handleMachineProjectClick = (projectMachineId: string, path: string) => {
        pickedProject.current = projectKey(projectMachineId, path)
        clearSuggestions()
        setSuppressSuggestions(true)
        if (projectMachineId === machineId) {
            handlePathClick(path)
        } else {
            handleMachineChange(projectMachineId, path)
        }
    }

    const handleSuggestionSelect = useCallback((index: number) => {
        const suggestion = suggestions[index]
        if (suggestion) {
            pickedProject.current = machineId ? projectKey(machineId, suggestion.text) : null
            defaultApplied.current = true
            setDirectory(suggestion.text)
            clearSuggestions()
            setSuppressSuggestions(true)
        }
    }, [suggestions, clearSuggestions, machineId])

    const handleDirectoryChange = useCallback((value: string) => {
        pickedProject.current = null
        defaultApplied.current = true
        setSuppressSuggestions(false)
        if (!projectManagerOpen) {
            const matches = props.machines.map(machine => {
                const projects = projectPicker.inventory.find(group => group.machineId === machine.id)
                const root = findContainingDirectoryRoot(value.trim(), [
                    ...(machine.metadata?.workspaceRoots ?? []),
                    machine.metadata?.homeDir ?? '',
                    ...(projects?.workPaths ?? []),
                    ...(projects?.recentPaths ?? []),
                ])
                return { id: machine.id, depth: root ? normalizeDirectoryPath(root).length : 0 }
            })
            const best = Math.max(0, ...matches.map(match => match.depth))
            const bestMatches = matches.filter(match => match.depth === best)
            if (best > 0 && bestMatches.length === 1 && bestMatches[0].id !== machineId) {
                handleMachineChange(bestMatches[0].id, value)
                return
            }
        }
        setDirectory(value)
    }, [handleMachineChange, machineId, projectPicker.inventory, projectManagerOpen, props.machines])

    const handleDirectoryFocus = useCallback(() => {
        setSuppressSuggestions(false)
        setIsDirectoryFocused(true)
    }, [])

    const handleDirectoryBlur = useCallback(() => {
        setIsDirectoryFocused(false)
    }, [])

    const handleDirectoryKeyDown = useCallback((event: ReactKeyboardEvent<HTMLInputElement>) => {
        if (suggestions.length === 0) return

        if (event.key === 'ArrowUp') {
            event.preventDefault()
            moveUp()
        }

        if (event.key === 'ArrowDown') {
            event.preventDefault()
            moveDown()
        }

        if (event.key === 'Enter' || event.key === 'Tab') {
            if (selectedIndex >= 0) {
                event.preventDefault()
                handleSuggestionSelect(selectedIndex)
            }
        }

        if (event.key === 'Escape') {
            clearSuggestions()
        }
    }, [suggestions, selectedIndex, moveUp, moveDown, clearSuggestions, handleSuggestionSelect])

    function buildLaunchInput(): SessionEditorState['input'] {
        const resolvedModel = agent === 'opencode'
            ? (!opencodeSelectedModel || opencodeSelectedModel === 'auto' ? OPENCODE_HARDCODED_MODEL_ID : opencodeSelectedModel)
            : agent === 'agy'
                ? (agyModelPickedByUserRef.current ? agySelectedModel ?? AGY_HIGH_MODEL_ID : AGY_HIGH_MODEL_ID)
                : agent === 'cursor'
                    ? (model === 'auto' || !model ? undefined : model)
                    : (model !== 'auto' ? model : undefined)
        // GLM has no effort levels: a branded claude never passes one,
        // even if a remembered value was restored before the flag arrived.
        const resolvedEffort = ((agent === 'claude' && !claudeGlmBranded) || agent === 'grok' || agent === 'pi') && effort !== 'auto'
            ? (agent === 'claude' ? resolveClaudeEffortForModel(effort, model === 'auto' ? null : model, claudeModelsState.availableModels) ?? undefined : effort)
            : undefined
        const resolvedModelReasoningEffort = agent === 'opencode'
            ? (modelReasoningEffort !== 'default' ? modelReasoningEffort : opencodeDefaultEffort)
            : agent === 'codex' && effectiveCodexEffort !== 'default'
                ? effectiveCodexEffort
                : undefined
        const resolvedServiceTier = codexSpeedOptions.length > 0
            ? effectiveCodexServiceTier
            : undefined
        const resolvedCollaborationMode = agent === 'codex' && collaborationMode !== 'default'
            ? collaborationMode
            : undefined

        return {
            muted,
            directory: trimmedDirectory,
            agent,
            model: resolvedModel,
            effort: resolvedEffort,
            modelReasoningEffort: resolvedModelReasoningEffort,
            yolo: agent === 'dsh' || usesNativeSelect ? undefined : yoloMode,
            permissionMode: agent === 'grok'
                ? grokPermissionMode
                : usesSharedPermissionMode
                    ? nativePermissionMode
                    : undefined,
            sessionType,
            worktreeName: sessionType === 'worktree' ? (worktreeName.trim() || undefined) : undefined,
            serviceTier: resolvedServiceTier,
            collaborationMode: resolvedCollaborationMode,
            copilotAgentMode: agent === 'copilot' ? copilotAgentMode : undefined,
        }
    }

    async function handleCreate() {
        if (!machineId || !selectedMachine || !trimmedDirectory || projectBlocked || createInFlightRef.current) return

        if (props.onStartChat && (initialPrompt.trim() || initialImages.length) && !continueFrom && !selectedCodexImportSession && !selectedPiImportSession && !selectedCursorImportSession) {
            props.onStartChat(buildCompositionState())
            return
        }

        createInFlightRef.current = true
        setIsCreating(true)
        setError(null)
        try {
            if (!selectedAgentAvailable) {
                haptic.notification('error')
                setError(t('newSession.agentUnavailable'))
                return
            }
            const existsResult = await checkPathsExists([trimmedDirectory])
            if (existsResult.outsideWorkspaceRoots?.includes(trimmedDirectory)) {
                haptic.notification('error')
                setError(t('newSession.directoryOutsideWorkspaceRoots'))
                return
            }
            const directoryExists = existsResult.exists[trimmedDirectory]

            if (isKnownProject && directoryExists !== true) {
                setError(t(existsResult.missingPaths?.includes(trimmedDirectory) ? 'newSession.projects.missing' : 'newSession.projects.unchecked'))
                return
            }

            if (sessionType === 'worktree' && directoryExists === false) {
                haptic.notification('error')
                setError(t('session.directoryMissingWorktree'))
                return
            }

            if (sessionType === 'simple' && directoryExists === false && !directoryCreationConfirmed) {
                setDirectoryCreationConfirmed(true)
                return
            }


            const { model: resolvedModel, modelReasoningEffort: resolvedModelReasoningEffort, serviceTier: resolvedServiceTier, collaborationMode: resolvedCollaborationMode } = buildLaunchInput()

            let targetGroupId = props.groupId
            if (!targetGroupId && createGroup) {
                const name = groupName.trim()
                if (!name || name.length > 120) { setError(t('groups.invalidName')); return }
                if (groupRequestRef.current?.name !== name) groupRequestRef.current = { name, requestId: randomId() }
                const { group } = await props.api.createGroup(name, groupRequestRef.current.requestId)
                setCreatedGroup(group)
                targetGroupId = group.id
            }

            const finishImportedSession = async (sessionId: string) => {
                if (targetGroupId) {
                    try {
                        await props.api.addGroupChat(targetGroupId, sessionId)
                    } catch (error) {
                        addToast({ title: t('groups.addFailed'), body: error instanceof Error ? error.message : '', sessionId, url: `/sessions/${sessionId}` })
                    }
                }
                props.onSuccess(sessionId, true)
            }

            if (agent === 'codex' && selectedCodexImportSession) {
                setIsImportingCodexSession(true)
                const result = await props.api.syncCodexSession({
                    sessionIds: [selectedCodexImportSession.id],
                    cwd: selectedCodexImportSession.cwd ?? trimmedDirectory,
                    machineId: codexImportMachineId ?? machineId,
                    model: resolvedModel ?? null,
                    modelReasoningEffort: resolvedModelReasoningEffort ?? null,
                    serviceTier: resolvedServiceTier,
                    collaborationMode: resolvedCollaborationMode ?? 'default',
                    yolo: nativePermissionMode === 'yolo'
                })
                if (result.success) {
                    const importedSessionId = result.hapiSessionIds?.[0]
                    if (!importedSessionId) {
                        throw new Error('Imported session id missing')
                    }
                    // 中文注释：Codex transcript 导入只会创建 Hapi 记录，不会自动启动 agent。
                    // 这里立刻 resume，避免进入会话页时先看到离线，等首条消息才触发启动。
                    const resumedSessionId = await props.api.resumeSession(
                        importedSessionId,
                        nativePermissionMode !== 'default'
                            ? { permissionMode: nativePermissionMode }
                            : undefined
                    )
                    haptic.notification('success')
                    markCodexSessionsImported([selectedCodexImportSession.id])
                    clearNewSessionFormDraft()
                    setLastUsedMachineId(machineId)
                    await finishImportedSession(resumedSessionId)
                    return
                }
                setIsImportingCodexSession(false)
                haptic.notification('error')
                setError(result.error || result.message || t('codexSync.failed.body'))
                return
            }

            if (agent === 'pi' && selectedPiImportSession) {
                setIsImportingPiSession(true)
                const result = await props.api.importPiSessions({
                    sessionIds: [selectedPiImportSession.id],
                    cwd: selectedPiImportSession.cwd ?? trimmedDirectory,
                    machineId: piImportMachineId ?? machineId
                })
                const imported = result.results.find((item) => item.piSessionId === selectedPiImportSession.id)
                if (imported?.error) {
                    setIsImportingPiSession(false)
                    haptic.notification('error')
                    setError(formatPiImportError(imported.error.code, imported.error.message))
                    return
                }
                if (!imported?.hapiSessionId) throw new Error(result.error || t('piImport.failed.body'))
                const reopened = await props.api.reopenSession(imported.hapiSessionId)
                haptic.notification('success')
                clearNewSessionFormDraft()
                setLastUsedMachineId(machineId)
                await finishImportedSession(reopened.sessionId)
                return
            }

            if (agent === 'opencode' && selectedOpencodeImportSession) {
                setIsImportingOpencodeSession(true)
                const result = await props.api.importOpencodeSessions({
                    sessionIds: [selectedOpencodeImportSession.id],
                    cwd: selectedOpencodeImportSession.cwd ?? trimmedDirectory,
                    machineId: opencodeImportMachineId ?? machineId,
                    model: resolvedModel ?? null,
                    modelReasoningEffort: resolvedModelReasoningEffort ?? null,
                    permissionMode: nativePermissionMode
                })
                const imported = result.results.find((item) => item.opencodeSessionId === selectedOpencodeImportSession.id)
                if (imported?.error) {
                    setIsImportingOpencodeSession(false)
                    haptic.notification('error')
                    setError(formatOpencodeImportError(imported.error.code, imported.error.message))
                    return
                }
                if (!imported?.hapiSessionId) throw new Error(result.error || t('opencodeSync.failed.body'))
                const reopened = await props.api.reopenSession(imported.hapiSessionId)
                haptic.notification('success')
                clearNewSessionFormDraft()
                setLastUsedMachineId(machineId)
                await finishImportedSession(reopened.sessionId)
                return
            }

            if (agent === 'cursor' && selectedCursorImportSession) {
                setIsImportingCursorSession(true)
                const result = await props.api.importCursorSessions({
                    sessionIds: [selectedCursorImportSession.id],
                    cwd: selectedCursorImportSession.cwd ?? trimmedDirectory,
                    machineId: cursorImport.machineId ?? machineId
                })
                const imported = result.results.find((item) => item.cursorSessionId === selectedCursorImportSession.id)
                if (imported?.error) {
                    setIsImportingCursorSession(false)
                    haptic.notification('error')
                    setError(formatCursorImportError(imported.error.code, imported.error.message))
                    return
                }
                if (!imported?.hapiSessionId) throw new Error(result.error || t('cursorImport.failed.body'))
                const reopened = await props.api.reopenSession(imported.hapiSessionId)
                haptic.notification('success')
                clearNewSessionFormDraft()
                setLastUsedMachineId(machineId)
                props.onSuccess(reopened.sessionId)
                return
            }

            const result = await spawnSession({ ...buildLaunchInput(), machineId, groupId: targetGroupId })


            if (result.type === 'success') {
                if (continueFrom) {
                    try {
                        await props.api.sendMessage(
                            result.sessionId,
                            `${buildSessionReferenceText(getSessionTitle(continueFrom), continueFrom.id)} Continue the work from that session in this project directory.`,
                            makeClientSideId('local')
                        )
                    } catch (sendError) {
                        addToast({
                            title: t('newSession.continue.sendFailed.title'),
                            body: sendError instanceof Error ? sendError.message : t('dialog.error.default'),
                            sessionId: result.sessionId,
                            url: `/sessions/${result.sessionId}`,
                        })
                    }
                }
                haptic.notification('success')
                clearNewSessionFormDraft()
                setLastUsedMachineId(machineId)
                props.onSuccess(result.sessionId, true)
                return
            }

            haptic.notification('error')
            setError(result.message)
        } catch (e) {
            setIsImportingCodexSession(false)
            setIsImportingPiSession(false)
            setIsImportingOpencodeSession(false)
            setIsImportingCursorSession(false)
            haptic.notification('error')
            setError(e instanceof Error ? e.message : 'Failed to create session')
        } finally {
            createInFlightRef.current = false
            setIsCreating(false)
        }
    }

    const isLaunchPreferenceValidationPending =
        (agent === 'codex'
            && (model !== 'auto' || modelReasoningEffort !== 'default')
            && codexModelsState.isLoading)
        || (agent === 'cursor'
            && model !== 'default[]'
            && (model !== 'auto' || cursorSelectedBase !== 'auto')
            && cursorModelsState.isLoading)
        || (agent === 'grok'
            && deferredDirectory !== ''
            && (model !== 'auto' || effort !== 'auto')
            && (
                deferredDirectoryExists === undefined
                || (deferredDirectoryExists === true && grokModelsState.isLoading)
            ))
        || (agent === 'opencode'
            && deferredDirectory !== ''
            && Boolean(opencodeSelectedModel)
            && (
                deferredDirectoryExists === undefined
                || (deferredDirectoryExists === true && opencodeModelsState.isLoading)
            ))
        || (opencodeCatalogPending && modelReasoningEffort !== 'default')
        || (agent === 'copilot'
            && model !== 'auto'
            && (
                deferredDirectoryExists === undefined
                || (deferredDirectoryExists === true && copilotModelsState.isLoading)
            ))
        || (agent === 'kimi'
            && deferredDirectory !== ''
            && model !== 'auto'
            && (
                deferredDirectoryExists === undefined
                || (deferredDirectoryExists === true && kimiModelsState.isLoading)
            ))
        || (agent === 'pi'
            && model !== 'auto'
            && piModelsState.isLoading)
    const codexSpeedSelectionPending = agent === 'codex'
        && serviceTier !== 'standard'
        && codexModelsState.isLoading
    const canCreate = Boolean(
        selectedMachine
        && trimmedDirectory
        && !modelPreferences.loading
        && !isFormDisabled
        && !missingWorktreeDirectory
        && !projectBlocked
        && !directoryOutsideWorkspaceRoots
        && !agentAvailability.isLoading
        && !agentAvailability.error
        && selectedAgentAvailable
        && !isLaunchPreferenceValidationPending
        && !codexSpeedSelectionPending
        && !readingImages
        && (!createGroup || (groupName.trim().length > 0 && groupName.trim().length <= 120))
    )

    function buildEditorState(): SessionEditorState {
        const input = buildLaunchInput()
        const codexModel = agent === 'codex' ? resolveCodexModel(codexModelsState.models, input.model) : null
        const selectedChoice = modelChoices.find(choice => choice.agent === agent && choice.value === displayedModel)
        const modelName = selectedChoice?.label ?? (agent === 'claude' && claudeGlmBranded ? (model === 'auto' ? CLAUDE_GLM_HARDCODED_LABEL : CLAUDE_GLM_MODEL_LABEL) : undefined)
            ?? (agent === 'agy' ? AGY_HIGH_MODEL_LABEL : undefined)
            ?? (agent === 'opencode' ? OPENCODE_HARDCODED_OPTIONS.find(option => option.value === (opencodeSelectedModel ?? 'auto'))?.label : undefined)
            ?? (agent === 'minimax' && model === 'auto' ? MINIMAX_HARDCODED_LABEL : undefined)
            ?? namedLaunchModelOptions.find(option => option.value === (input.model ?? 'auto'))?.label
            ?? input.model ?? nativeDefaultModelName ?? t('newSession.model.default')
        return {
            input, canCreate,
            modelLabel: modelChipText({
                name: agent === 'cursor' ? modelChoiceLabel(modelName) : modelName,
                alias: selectedChoice?.alias,
                wireId: input.model ?? codexModel?.id, flavor: agent,
                modelReasoningEffort: agent === 'codex' ? undefined : input.modelReasoningEffort,
                effort: input.effort, speedLabel: getSessionSpeedLabel(agent, input.serviceTier),
            }),
            draft: { muted, initialPrompt, initialImages, agent, model: agent === 'agy' ? (agySelectedModel ?? 'auto') : agent === 'opencode' ? (opencodeSelectedModel ?? 'auto') : model,
                cursorSelectedBase, machineId, effort, modelReasoningEffort, serviceTier, collaborationMode, copilotAgentMode,
                yoloMode, nativePermissionMode, grokPermissionMode, sessionType, worktreeName, agentFilter }
        }
    }

    function buildCompositionState() {
        const state = buildEditorState()
        state.draft.groupId = props.groupId ?? createdGroup?.id
        if (!state.draft.groupId && createGroup) {
            const name = groupName.trim()
            if (groupRequestRef.current?.name !== name) groupRequestRef.current = { name, requestId: randomId() }
            state.draft.groupCreation = groupRequestRef.current
        }
        return state
    }

    function handleAddChat() {
        props.onAddChat?.(buildCompositionState())
    }

    const editorStateJson = props.editor ? JSON.stringify(buildEditorState()) : null
    const editorOnChange = props.editor?.onChange
    useEffect(() => {
        if (editorStateJson) editorOnChange?.(JSON.parse(editorStateJson) as SessionEditorState)
    }, [editorStateJson, editorOnChange])

    const muteControl = !continueFrom ? <MuteControl muted={muted} disabled={isFormDisabled} onChange={setMuted} /> : null

    return <>
        {mobileManager ? <ManagerTabs active={mobileManager} panelId={panelId} canManageModels={canManageModels}
            busy={projectBusy} onChange={setManager} /> : null}
        <div className="flex flex-col divide-y divide-[var(--app-divider)] [&>div]:pr-[10px] lg:[&>div]:pr-3"
            role={mobileManager ? 'tabpanel' : undefined} id={mobileManager ? panelId : undefined}
            aria-labelledby={mobileManager ? `${panelId}-${mobileManager}` : undefined}>
            {continueFrom ? (
                <div className="px-3 py-2 text-sm text-[var(--app-hint)]">
                    {t('newSession.continue.description', { title: getSessionTitle(continueFrom) })}
                </div>
            ) : null}
            {!props.editor && !projectManagerOpen && !modelManagerOpen ? <div className="px-3 py-3 text-sm">
                {props.groupId || createdGroup ? <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[var(--app-hint)]">{t('groups.newChatIn', { name: props.groupName ?? createdGroup?.name ?? '' })}</p>{muteControl}</div> : <>
                    <div className="flex flex-col gap-1.5 text-xs text-[var(--app-hint)]">
                        <div className="flex flex-wrap items-center justify-between gap-2"><label htmlFor="new-group-name" title={t('batch.groupHint')}>{t('groups.name')} <span className="font-normal">({t('newSession.model.optional')})</span></label>{muteControl}</div>
                        <input id="new-group-name" aria-describedby="new-group-description" value={groupName} maxLength={120} disabled={isFormDisabled} onChange={event => setGroupName(event.target.value)} placeholder={t('groups.namePlaceholder')}
                            className="min-h-10 rounded-md border border-[var(--app-border)] bg-[var(--app-bg)] px-3 text-sm text-[var(--app-fg)]" />
                        <p id="new-group-description" className="sr-only">{t('batch.groupHint')}</p>
                    </div>
                </>}
                {props.groupDefaultsUnavailable || (props.initialAgent && !agentAvailability.isLoading && !agentAvailability.error && !availableAgents.includes(props.initialAgent)) ? <p role="status" className="mt-2 text-xs text-[var(--app-hint)]">{t('groups.defaultsUnavailable')}</p> : null}
            </div> : null}
            {!props.editor && !modelManagerOpen && !projectManagerOpen ? <div>
                {hasProjectShortcuts || props.machines.length > 0 || projectPicker.projects.length > 0 ? <div className="px-3 pt-3">
                    <MachineProjectShortcuts working={projectPicker.working} recent={projectPicker.recent}
                        preferences={projectPreferences.projects}
                        save={projectPreferences.error || projectPreferences.loading || sessionsLoading || projectPicker.checking ? undefined : projectPreferences.save}
                        checking={projectPicker.checking} machineId={machineId} directory={trimmedDirectory}
                        isDisabled={isFormDisabled} onSelect={handleMachineProjectClick} />
                </div> : props.machines.length === 0 ? <p role="status" className="px-3 pt-3 text-xs text-[var(--app-hint)]">
                    {t(props.isLoading ? 'loading.machines' : 'misc.noMachines')}
                </p> : null}
                <DirectorySection
                    machineLabel={directoryMachineLabel}
                    directory={directory}
                    suggestions={suggestions}
                    selectedIndex={selectedIndex}
                    isDisabled={isFormDisabled}
                    workPaths={[]}
                    recentPaths={[]}
                    showShortcutHint={!hasProjectShortcuts && Boolean(selectedMachine?.metadata?.workspaceRoots?.length) && !sessionsLoading && !projectPreferences.loading}
                    statusMessage={suggestions.length > 0 ? null : directoryStatusMessage}
                    statusTone={directoryStatusTone}
                    onDirectoryChange={handleDirectoryChange}
                    onDirectoryFocus={handleDirectoryFocus}
                    onDirectoryBlur={handleDirectoryBlur}
                    onDirectoryKeyDown={handleDirectoryKeyDown}
                    onSuggestionSelect={handleSuggestionSelect}
                    onPathClick={handlePathClick}
                    onChooseFolder={props.onChooseFolder && !projectOffline ? handleChooseFolderClick : undefined}
                />
            </div> : null}
            {runnerSpawnError ? (
                <div className="px-3 py-2 text-xs text-red-600">
                    Runner last spawn error: {runnerSpawnError}
                </div>
            ) : null}
            {!props.editor && projectManagerOpen ? <div className="pt-3">
                {projectPreferences.loading ? <p role="status" className="px-3 py-2 text-xs text-[var(--app-hint)]">{t('newSession.projects.loading')}</p> : projectPreferences.error ? <p role="alert" className="px-3 py-2 text-xs text-red-600">{t('newSession.projects.loadError')} <button type="button" className="underline" onClick={() => void projectPreferences.retry()}>{t('button.retry')}</button></p> : <ProjectManager machineId={machineId} machines={projectPicker.inventory} projects={projectPreferences.projects}
                    knownProjects={projectPicker.projects} api={props.api} save={projectPreferences.save} removeProject={projectPreferences.removeProject}
                    onBusyChange={setProjectBusy} onClose={mobileManager ? undefined : () => setManager(null)}
                    onSelect={(machine, path) => { handleMachineProjectClick(machine, path); closeAfterSelection() }} />}
            </div> : null}
            {props.editor && directoryStatusMessage ? <p role="status" className="px-3 py-2 text-xs text-[var(--app-hint)]">{directoryStatusMessage}</p> : null}
            {props.editor && props.initialAgent && !agentAvailability.isLoading && !agentAvailability.error && !availableAgents.includes(props.initialAgent) ? <p role="status" className="px-3 py-2 text-xs text-[var(--app-hint)]">{t('groups.defaultsUnavailable')}</p> : null}
            {/* Fork: worktree launches are never used here, so the type
                selector is not rendered — sessions always launch in place
                (`sessionType` stays 'simple'; the draft restore clamps it). */}
            {!projectManagerOpen ? <AgentSelector
                agent={agent}
                muted={props.editor && !continueFrom ? muted : undefined}
                onMutedChange={setMuted}
                filter={effectiveFilter}
                showAllAgents={!isNarrow}
                allowClear={isNarrow}
                onFilterChange={modelManagerOpen ? setManagerFilter : value => {
                    initialChoicePending.current = false
                    setAgentFilter(value)
                    if (value !== 'all') {
                        const hasPendingChoice = pendingModelChoice.current !== null
                        pendingModelChoice.current = null
                        if (value !== agent || hasPendingChoice) {
                            agentChoicePending.current = value
                            handleAgentChange(value)
                        }
                    }
                }}
                agents={availableAgents}
                isDisabled={isFormDisabled || agentAvailability.isLoading || Boolean(agentAvailability.error)}
                onAgentChange={value => { setAgentFilter(value); handleAgentChange(value) }}
            /> : null}
            {agentAvailability.isLoading ? (
                <div className="px-3 py-2 text-xs text-[var(--app-hint)]">
                    {t('newSession.agentAvailabilityLoading')}
                </div>
            ) : agentAvailability.error ? (
                <div className="flex items-center justify-between gap-3 px-3 py-2 text-xs text-red-600">
                    <span>
                        {agentAvailability.upgradeRequired
                            ? t('newSession.runnerUpgradeRequired')
                            : t('newSession.agentAvailabilityFailed')}
                    </span>
                    <button type="button" className="underline" onClick={agentAvailability.refetch}>
                        {t('button.retry')}
                    </button>
                </div>
            ) : machineId && availableAgents.length === 0 ? (
                <div className="px-3 py-2 text-xs text-red-600">
                    {t('newSession.noAvailableAgents')}
                </div>
            ) : null}
            {!projectManagerOpen && !modelManagerOpen ? <>
            {/* Fork: codex history import is never used here, so its entry
                point is not rendered; the plumbing stays dormant. */}
            {!props.editor && agent === 'pi' ? (
                <PiImportActions
                    selectedSession={selectedPiImportSession}
                    isLoading={isLoadingPiImportSessions}
                    isDisabled={isFormDisabled}
                    error={piImportError}
                    onChooseHistory={() => {
                        setIsPiImportDialogOpen(true)
                        void loadPiImportSessions()
                    }}
                    onClear={() => setSelectedPiImportSessionId(null)}
                />
            ) : null}
            {/* Fork: keep OpenCode import plumbing dormant while its entry point is hidden. */}
            {false && !props.editor && agent === 'opencode' ? (
                <OpencodeImportActions
                    selectedSession={selectedOpencodeImportSession}
                    isLoading={isLoadingOpencodeImportSessions}
                    isDisabled={isFormDisabled}
                    error={opencodeImportError}
                    onChooseHistory={() => {
                        setIsOpencodeImportDialogOpen(true)
                        void loadOpencodeImportSessions()
                    }}
                    onClear={() => setSelectedOpencodeImportSessionId(null)}
                />
            ) : null}
            {!props.editor && !continueFrom && agent === 'cursor' ? (
                <CursorImportActions
                    selectedSession={selectedCursorImportSession}
                    isLoading={cursorImport.isLoading}
                    isDisabled={isFormDisabled}
                    error={cursorImport.error}
                    onChooseHistory={() => {
                        setIsCursorImportDialogOpen(true)
                        void cursorImport.refresh()
                    }}
                    onClear={() => setSelectedCursorImportSessionId(null)}
                />
            ) : null}
            <ModelChoices
                options={modelPreferences.loading ? [] : visibleModelChoices}
                showAgent={effectiveFilter === 'all'}
                agent={agent}
                model={displayedModel}
                isDisabled={isFormDisabled || !machineId || agentAvailability.isLoading || Boolean(agentAvailability.error)}
                onSelect={choice => {
                    initialChoicePending.current = false
                    agentChoicePending.current = null
                    if (choice.agent === agent) {
                        if (pendingModelChoice.current) {
                            pendingModelChoice.current = null
                            handleAgentChange(choice.agent)
                        }
                        applyModelChoice(choice)
                    } else {
                        pendingModelChoice.current = choice
                        handleAgentChange(choice.agent)
                    }
                }}
            />
            {!quickModels[agent] ? <ModelSelector
                agent={agent} model={model} options={namedLaunchModelOptions}
                isDisabled={isFormDisabled || Boolean(agent === 'grok' ? grokModelsState.error
                    : agent === 'copilot' ? copilotModelsState.error
                    : agent === 'kimi' ? kimiModelsState.error
                    : agent === 'pi' ? piModelsState.error : agent === 'dsh' ? dshModelsState.error : null)}
                isLoading={(agent === 'grok' && grokModelsState.isLoading)
                    || (agent === 'copilot' && copilotModelsState.isLoading)
                    || (agent === 'kimi' && kimiModelsState.isLoading)
                    || (agent === 'pi' && piModelsState.isLoading)
                    || (agent === 'dsh' && dshModelsState.isLoading)}
                error={agent === 'grok' ? grokModelsState.error
                    : agent === 'copilot' ? copilotModelsState.error
                    : agent === 'kimi' ? kimiModelsState.error
                    : agent === 'pi' ? piModelsState.error : agent === 'dsh' ? dshModelsState.error : null}
                onModelChange={setModel}
            /> : null}
            {agent === 'codex' && codexModelsState.error ? <p role="alert" className="px-3 py-2 text-sm text-red-600">{t('newSession.model.loadFailed')}: {codexModelsState.error}</p> : null}
            <div className={codexSpeedOptions.length > 0 || cursorSpeedOptions ? 'flex flex-col divide-y divide-[var(--app-divider)] lg:flex-row lg:flex-wrap lg:divide-y-0' : ''}>
            {!modelPreferences.loading && agent === 'agy' && agyGroup?.variants.length ? <section className="flex min-w-0 items-center gap-2 p-2 sm:gap-3 sm:p-3" role="group" aria-label={t('newSession.effort')}>
                <ChoiceLabel kind="effort" />
                <EffortChips options={agyGroup.variants.map(variant => ({ value: variant.id, label: formatCodexReasoningEffortLabel(variant.effort) }))}
                    value={agyWire} disabled={isFormDisabled} onChange={value => { agyModelPickedByUserRef.current = true; setAgySelectedModel(value) }} />
            </section> : null}
            {showPiLaunchConfig && !(agent === 'claude' && (claudeGlmBranded || claudeEffortLevels?.length === 0)) ? (
                <EffortField
                    agent={agent}
                    effort={effort}
                    claudeOptions={agent === 'claude' && claudeEffortLevels ? [{ value: 'auto', label: t('newSession.model.default') }, ...claudeEffortLevels.map(value => ({ value, label: formatCodexReasoningEffortLabel(value) }))] : undefined}
                    onEffortChange={setEffort}
                    reasoningEffort={agent === 'codex' ? displayedCodexEffort : agent === 'opencode' ? effectiveOpencodeEffort : modelReasoningEffort}
                    onReasoningEffortChange={setModelReasoningEffort}
                    catalogStatus={effortStatus}
                    onRetry={agent === 'opencode' && effortStatus === 'unavailable' && discoverOpencodeModels
                        ? (opencodeModelsState.availableModels.length ? opencodeVariantsState.refetch : opencodeModelsState.refetch)
                        : undefined}
                    codexOptions={agent === 'codex' ? effortOptions(codexSupportedReasoningEfforts, codexDefaultLevel, t('newSession.model.default')) : undefined}
                    opencodeOptions={agent === 'opencode' ? effortOptions(opencodeVariantOptions, opencodeDefaultEffort, t('newSession.model.default')) : undefined}
                    isDisabled={isFormDisabled || (agent === 'codex' && codexModelsState.isLoading)}
                    grokOptions={agent === 'grok' ? grokEffortOptions : undefined}
                    piSelectedModel={agent === 'pi' ? piSelectedModel : null}
                />
            ) : null}
            <FastModeSelector
                options={cursorSpeedOptions ? STANDARD_FAST_SPEEDS : codexSpeedOptions}
                value={agent === 'cursor' ? cursorServiceTier : effectiveCodexServiceTier}
                isDisabled={isFormDisabled || (agent === 'codex' && codexModelsState.isLoading)}
                onChange={(value) => {
                    if (cursorSpeedOptions) {
                        if (value !== 'ultrafast') setModel(cursorSpeedOptions[value])
                    } else {
                        setServiceTier(value)
                    }
                }}
            />
            </div>
            {/* Fork: the collaboration-mode selector is dormant — codex
                launches with its own default mode and the field stays out of
                the form. State/plumbing remain for a future restore. */}
            <CopilotAgentModeSelector
                agent={agent}
                value={copilotAgentMode}
                isDisabled={isFormDisabled}
                onChange={setCopilotAgentMode}
            />

            </> : null}
            {!props.editor && modelManagerOpen && canManageModels ? <ModelManager
                key={effectiveFilter}
                groups={managedAgents.map(flavor => ({
                    agent: flavor,
                    shown: orderedModelChoices.filter(choice => choice.agent === flavor)
                        .map(choice => flavor === 'opencode' ? labelManagedOpencodeModel(choice) : choice)
                }))}
                catalog={manageAllModels ? undefined : {
                    agent: catalogAgent,
                    options: catalogAgent === 'opencode' ? manageModelOptions.map(labelManagedOpencodeModel) : manageModelOptions
                }}
                searchCatalogs={manageAllModels ? { opencode: opencodeCatalogOptions } : undefined}
                getAgentModelName={(flavor, id) => {
                    if (flavor === 'codex') return codexModelsState.models.find(model => model.id === id)?.displayName
                    if (flavor === 'opencode') return opencodeCatalogName(id)
                    return undefined
                }}
                getSpeedOptions={(flavor, id) => {
                    if (flavor === 'codex') return getCodexSpeedOptions(id === 'auto' ? null : id, codexModelsState.models)
                    if (flavor === 'cursor' && getCursorModelSpeedOptions(id, [...cursorModelsState.availableModels, ...cursorModelsState.cliModelSkus])) return STANDARD_FAST_SPEEDS
                    return []
                }}
                getEffortOptions={(flavor, id) => {
                    if (flavor === 'codex') return getCodexModelReasoningEfforts(codexModelsState.models, id) ?? []
                    if (flavor === 'opencode') return opencodeLevels(opencodeVariantsState.variants, id) ?? []
                    if (flavor === 'agy') return agyGroups.find(group => group.value === id)?.variants.map(item => item.effort) ?? []
                    return undefined
                }}
                preferences={modelPreferences.preferences} error={modelPreferences.error} onSave={async preference => {
                    await modelPreferences.save(preference)
                    if (preference.agent !== agent) return
                    // Editing a name or visibility must not reset per-launch overrides.
                    const previous = modelPreferences.preferences.find(row => row.agent === agent && row.modelId === preference.modelId)
                    if (preference.modelId === displayedModel && preference.speed && preference.speed !== previous?.speed) {
                        if (agent === 'codex') setServiceTier(preference.speed)
                        if (agent === 'cursor' && cursorSpeedOptions && (preference.speed === 'standard' || preference.speed === 'fast')) setModel(preference.speed === 'standard' ? cursorSpeedOptions.standard : cursorSpeedOptions.fast)
                    }
                    if ((preference.reasoningEffort ?? null) === (previous?.reasoningEffort ?? null)) return
                    if ((preference.agent === 'codex' && preference.modelId === model) || (preference.agent === 'opencode' && preference.modelId === opencodeEffectiveModelId)) setModelReasoningEffort('default')
                    if (preference.agent === 'agy' && preference.modelId === agyBase && preference.reasoningEffort) {
                        const variant = agyGroup?.variants.find(item => item.effort === preference.reasoningEffort)
                        if (variant) { agyModelPickedByUserRef.current = true; setAgySelectedModel(variant.id) }
                    }
                }} onReorder={modelPreferences.reorder}
                onRemove={(flavor, id) => {
                    if (flavor === agent && id === displayedModel) {
                        const fallback = visibleModelChoices.find(choice => choice.agent === agent && choice.value !== id)
                        if (fallback) applyModelChoice(fallback)
                    }
                }} /> : null}
            {!projectManagerOpen && !modelManagerOpen && props.onStartChat && !props.editor && !continueFrom && !selectedCodexImportSession && !selectedPiImportSession && !selectedCursorImportSession ? <div className="px-3 py-3">
                <InitialPrompt label={t('newSession.initialPrompt')} value={initialPrompt} onChange={setInitialPrompt}
                    images={initialImages} onImagesChange={setInitialImages} onReadingChange={setReadingImages}
                    agent={agent} disabled={isFormDisabled} placeholder={t('batch.promptPlaceholder')}
                    onSubmit={!isTouch ? () => { if (canCreate) void handleCreate() } : undefined} />
            </div> : null}
            {(error ?? spawnError) ? (
                <div className="px-3 py-2 text-sm text-red-600">
                    {error ?? spawnError}
                </div>
            ) : null}

            {!props.editor && !mobileManager && (!projectManagerOpen || projectPreferences.loading || projectPreferences.error) ? <ActionButtons
                isPending={isCreating || isPending || isImportingCodexSession || isImportingPiSession || isImportingCursorSession}
                canCreate={canCreate}
                isDisabled={isFormDisabled || readingImages}
                createLabel={createLabel}
                onCancel={props.onCancel}
                onCreate={handleCreate}
                managing={projectManagerOpen || modelManagerOpen}
                onManageProjects={() => setManager(projectManagerOpen ? null : 'projects')}
                manageProjectsOpen={projectManagerOpen}
                onAddChat={props.onAddChat && !selectedCodexImportSession && !selectedPiImportSession && !selectedCursorImportSession ? handleAddChat : undefined}
                onManageModels={modelManagerOpen || canManageModels ? () => setManager(modelManagerOpen ? null : 'models') : undefined}
                manageModelsOpen={modelManagerOpen}
                onManage={isNarrow ? () => setManager(canManageModels ? 'models' : 'projects') : undefined}
                manageButtonRef={manageButton}
            /> : null}
            <CodexSessionSyncDialog
                isOpen={isCodexImportDialogOpen}
                onClose={() => setIsCodexImportDialogOpen(false)}
                sessions={codexImportSessions}
                currentCodexSessionId={selectedCodexImportSessionId}
                currentWorkDirectory={trimmedDirectory}
                selectionMode="multiple"
                onConfirm={async (sessionIds) => {
                    if (sessionIds.length === 1) {
                        const session = codexImportSessions.find((candidate) => candidate.id === sessionIds[0])
                        if (session) {
                            handleSelectCodexImportSession(session)
                            setIsCodexImportDialogOpen(false)
                        }
                        return
                    }
                    await handleBulkImportCodexSessions(sessionIds)
                }}
                onRestartCodexDesktop={handleRestartCodexDesktop}
                onArchiveSession={handleArchiveCodexImportSession}
                isPending={isBulkImportingCodexSessions}
                isRestartingCodexDesktop={isRestartingCodexDesktop}
                isLoading={isLoadingCodexImportSessions}
            />
            <PiSessionImportDialog
                isOpen={isPiImportDialogOpen}
                onClose={() => setIsPiImportDialogOpen(false)}
                sessions={piImportSessions}
                currentSessionId={selectedPiImportSessionId}
                currentWorkDirectory={trimmedDirectory}
                onConfirm={async (sessionIds) => {
                    if (sessionIds.length === 1) {
                        const session = piImportSessions.find((candidate) => candidate.id === sessionIds[0])
                        if (session) {
                            handleSelectPiImportSession(session)
                            setIsPiImportDialogOpen(false)
                        }
                        return
                    }
                    await handleBulkImportPiSessions(sessionIds)
                }}
                isPending={isBulkImportingPiSessions}
                isLoading={isLoadingPiImportSessions}
            />
            <OpencodeSessionImportDialog
                isOpen={isOpencodeImportDialogOpen}
                onClose={() => setIsOpencodeImportDialogOpen(false)}
                sessions={opencodeImportSessions}
                currentSessionId={selectedOpencodeImportSessionId}
                currentWorkDirectory={trimmedDirectory}
                onConfirm={async (sessionIds) => {
                    if (sessionIds.length === 1) {
                        const session = opencodeImportSessions.find((candidate) => candidate.id === sessionIds[0])
                        if (session) {
                            handleSelectOpencodeImportSession(session)
                            setIsOpencodeImportDialogOpen(false)
                        }
                        return
                    }
                    await handleBulkImportOpencodeSessions(sessionIds)
                }}
                isPending={isBulkImportingOpencodeSessions}
                isLoading={isLoadingOpencodeImportSessions}
            />
            <CursorSessionImportDialog
                isOpen={isCursorImportDialogOpen}
                onClose={() => setIsCursorImportDialogOpen(false)}
                sessions={cursorImport.sessions}
                currentSessionId={selectedCursorImportSessionId}
                currentWorkDirectory={trimmedDirectory}
                onConfirm={async (sessionIds) => {
                    if (sessionIds.length === 1) {
                        const session = cursorImport.sessions.find((candidate) => candidate.id === sessionIds[0])
                        if (session) {
                            handleSelectCursorImportSession(session)
                            setIsCursorImportDialogOpen(false)
                        }
                        return
                    }
                    await handleBulkImportCursorSessions(sessionIds)
                }}
                isPending={isBulkImportingCursorSessions}
                isLoading={cursorImport.isLoading}
            />
            <ConfirmDialog
                isOpen={isDuplicateMergeConfirmOpen && duplicateSessionGroups.length > 0}
                onClose={closeDuplicateMergeDialog}
                title={t('codexSync.duplicates.confirm.title')}
                description={t('codexSync.duplicates.confirm.description')}
                confirmLabel={t('codexSync.duplicates.confirm.confirm')}
                confirmingLabel={t('codexSync.duplicates.confirm.confirming')}
                onConfirm={handleMergeDuplicateSessions}
                isPending={isMergingDuplicateSessions}
                centerTitle
            />
        </div>
    </>
}
