import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { useAppGoBack } from '@/hooks/useAppGoBack'
import { ManagerNavigation } from './ManagerNavigation'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, fireEvent, render as renderWithTestingLibrary, screen, waitFor, within } from '@testing-library/react'
import { useMemo, type ReactNode } from 'react'
import { createProjectLookup } from '@/lib/sessionProjectLabel'
import type { ApiClient } from '@/api/client'
import type { ClaudeModelSummary, CodexModelsResponse, Machine, OpencodeModelsResponse, PiModelSummary, SessionSummary } from '@/types/api'
import { setClaudeGlmBranded } from '@/lib/claudeGlmBranding'
import { ImagePreviewProvider } from '@/components/ImagePreview'
import { saveNewSessionFormDraft } from './newSessionFormDraft'
import {
    loadPreferredLaunchSettings,
    savePreferredAgent,
    savePreferredLaunchSettings,
    savePreferredYoloMode
} from './preferences'

function render(ui: ReactNode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return renderWithTestingLibrary(ui, {
        wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    })
}

const discoveredGlm = { value: 'glm-5.3', displayName: 'GLM 5.3', effortLevels: [] }

const mocks = vi.hoisted(() => ({
    popularModels: [] as Array<{ agent: 'codex' | 'cursor' | 'opencode'; model: string; sessionCount: number; lastUsedAt: number }>,
    narrowViewport: false,
    useRealCatalogHooks: false,
    spawnSession: vi.fn(),
    sendMessage: vi.fn(),
    onSuccess: vi.fn(),
    notification: vi.fn(),
    checkPathsExists: vi.fn(),
    checkProjectPaths: vi.fn(),
    availableAgents: [
        'agy', 'claude', 'codex', 'dsh', 'copilot', 'cursor', 'grok', 'kimi', 'opencode', 'pi'
    ].map((agent) => ({ agent, available: true, defaultModelName: undefined as string | undefined })),
    codexDefaultModelId: 'gpt-6.1-sol',
    codexTerraName: 'GPT-6.1 Terra',
    codexModelsLoading: false,
    codexModelsError: null as string | null,
    agyModelsLoading: false,
    agyModels: [{ modelId: 'gemini-3.6-flash-low', name: 'Gemini 3.6 Flash (Low)' }],
    dshModels: [] as Array<{ modelId: string; name?: string }>,
    dshModelsLoading: false,
    directoryExists: undefined as boolean | undefined,
    existingProjectPaths: [] as string[],
    copilotModels: [] as Array<{ modelId: string; name?: string }>,
    copilotModelsLoading: false,
    kimiModels: [] as Array<{ modelId: string; name?: string; provider?: string }>,
    kimiModelsLoading: false,
    kimiModelsError: null as string | null,
    kimiCurrentModelId: null as string | null,
    grokModels: [] as Array<{ modelId: string; name?: string }>,
    grokCurrentModelId: null as string | null,
    opencodeModels: [] as Array<{ modelId: string; name?: string }>,
    opencodeCurrentModelId: null as string | null,
    opencodeModelsLoading: false,
    opencodeModelsEnabled: false,
    opencodeVariants: null as Record<string, string[]> | null,
    opencodeVariantsLoading: false,
    opencodeVariantsEnabled: false,
    piDialogSelection: ['pi-native-1'] as string[],
    cursorModels: [] as Array<{ modelId: string; name?: string }>,
    cursorSkus: [] as Array<{ modelId: string; name?: string }>,
    cursorCurrentModelId: null as string | null,
    cursorModelsLoading: false,
    cursorModelsError: null as string | null,
    piModels: [] as PiModelSummary[],
    piModelsLoading: false,
    piModelsError: null as string | null,
    piCurrentModelId: null as string | null,
    claudeModels: [] as ClaudeModelSummary[],
    claudeLoading: false,
    nextModelValue: 'gpt-5.6-terra',
    refetchSessions: vi.fn(),
    addToast: vi.fn(),
    saveProjects: vi.fn(),
    projectPreferences: [] as import('@/api/client').ProjectPreference[],
    sessions: [] as SessionSummary[],
    projectsLoading: false,
    modelPreferences: [] as Array<{ agent: string; modelId: string; pinned: boolean; alias: string | null; hidden?: boolean; reasoningEffort?: string | null; speed?: 'fast' | 'standard' | null; showInAll?: boolean }>,
    saveModelPreference: vi.fn(),
    agentOrder: [] as string[],
    reorderAgents: vi.fn(),
    reorderModelPreferences: vi.fn()
}))

vi.mock('@/lib/use-translation', () => ({
    useTranslation: () => ({ t: (key: string, params?: Record<string, string>) => {
        const modelManagerLabels: Record<string, string> = {
            'newSession.models.manage': 'Manage models',
            'newSession.models.hide': 'Hide models',
            'newSession.models.search': 'Search models',
            'newSession.models.aliasFor': 'Alias for {model}',
            'newSession.models.effortFor': 'Effort for {model}',
            'newSession.models.speedFor': 'Speed for {model}',
            'newSession.models.showInAllFor': 'Show {model} in All agents',
            'newSession.models.pin': 'Pin {model}',
            'newSession.models.unpin': 'Unpin {model}',
            'newSession.models.addNamed': 'Add {model}',
            'newSession.models.remove': 'Remove {model}',
            'newSession.models.moveUp': 'Move {model} up',
            'newSession.models.moveDown': 'Move {model} down',
            'newSession.models.newId': 'Model ID',
            'newSession.models.choose': 'Choose a model',
            'newSession.models.custom': 'Enter model ID…',
            'newSession.models.add': 'Add'
        }
        return (modelManagerLabels[key] ?? key).replace('{model}', params?.model ?? '')
    } })
}))
vi.mock('@/hooks/useProjectPreferences', () => ({
    useProjectPreferences: () => ({
        projects: mocks.projectPreferences,
        ...useMemo(() => createProjectLookup(mocks.projectPreferences), [mocks.projectPreferences]),
        loading: mocks.projectsLoading, error: null, save: mocks.saveProjects,
    }),
}))
vi.mock('@/lib/toast-context', () => ({
    useToast: () => ({ addToast: mocks.addToast })
}))
vi.mock('@/hooks/usePlatform', () => ({
    usePlatform: () => ({ haptic: { notification: mocks.notification } })
}))
vi.mock('@/hooks/mutations/useSpawnSession', () => ({
    useSpawnSession: () => ({
        spawnSession: mocks.spawnSession,
        isPending: false,
        error: null
    })
}))
vi.mock('@/hooks/queries/useSessions', () => ({
    useSessions: () => ({ sessions: mocks.sessions, refetch: mocks.refetchSessions })
}))
vi.mock('@/hooks/useMachinePathsExists', () => ({
    useMachinePathsExists: () => ({
        pathExistence: { 'C:\\repo': mocks.directoryExists, ...Object.fromEntries(mocks.existingProjectPaths.map(path => [path, true])) },
        outsideWorkspaceRoots: new Set<string>(),
        checkPathsExists: mocks.checkPathsExists
    })
}))
vi.mock('@/hooks/queries/useAgentAvailability', () => ({
    // Mirror the real hook: no machineId → query disabled → empty agents, not loading.
    useAgentAvailability: (args: { machineId: string | null }) => ({
        agents: args.machineId ? mocks.availableAgents : [],
        isLoading: false,
        error: null,
        upgradeRequired: false,
        refetch: vi.fn()
    })
}))
vi.mock('@/hooks/useDirectorySuggestions', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/hooks/useDirectorySuggestions')>(),
    useDirectorySuggestions: () => []
}))
vi.mock('@/hooks/useActiveSuggestions', () => ({
    useActiveSuggestions: () => [[], -1, vi.fn(), vi.fn(), vi.fn()]
}))
vi.mock('@/hooks/useNarrowViewport', () => ({ useNarrowViewport: () => mocks.narrowViewport }))
vi.mock('@/hooks/queries/usePopularModels', () => ({ usePopularModels: () => ({ models: mocks.popularModels, isLoading: false }) }))
vi.mock('@/hooks/queries/useCodexModels', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/hooks/queries/useCodexModels')>()
    return {
        useCodexModels: (args: Parameters<typeof actual.useCodexModels>[0]) => mocks.useRealCatalogHooks ? actual.useCodexModels(args) : ({
            models: [
                {
                    id: 'gpt-6.1-terra',
                    displayName: mocks.codexTerraName,
                    isDefault: false,
                    defaultReasoningEffort: 'low',
                    supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
                    serviceTiers: ['priority', 'fast']
                },
                {
                    id: 'gpt-6-sol',
                    displayName: 'GPT-6 Sol',
                    isDefault: false,
                    defaultReasoningEffort: 'medium',
                    supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
                    serviceTiers: ['priority', 'fast']
                },
                {
                    id: 'gpt-6.1-sol',
                    displayName: 'GPT-6.1 Sol',
                    isDefault: true,
                    defaultReasoningEffort: 'high',
                    supportedReasoningEfforts: ['low', 'high', 'xhigh'],
                    serviceTiers: ['priority', 'fast']
                },
                {
                    id: 'gpt-6-luna',
                    defaultReasoningEffort: 'medium',
                    displayName: 'GPT-6 Luna',
                    isDefault: false,
                    supportedReasoningEfforts: ['low', 'high', 'max']
                },
                {
                    id: 'gpt-5.6-sol',
                    displayName: 'GPT-5.6 Sol',
                    isDefault: false,
                    supportedReasoningEfforts: ['low', 'high', 'xhigh']
                },
                {
                    id: 'gpt-5.6-terra',
                    displayName: 'GPT-5.6 Terra',
                    isDefault: false,
                    supportedReasoningEfforts: ['low', 'high', 'max']
                }
            ].map(model => ({ ...model, isDefault: model.id === mocks.codexDefaultModelId })),
            isLoading: mocks.codexModelsLoading,
            error: mocks.codexModelsError
        })
    }
})
vi.mock('@/hooks/queries/useAgyModels', () => ({
    useAgyModels: (args: { enabled?: boolean }) => ({
        availableModels: args.enabled ? mocks.agyModels : [],
        currentModelId: null,
        isLoading: mocks.agyModelsLoading,
        error: null,
        refetch: vi.fn()
    })
}))
vi.mock('@/hooks/queries/useClaudeModels', () => ({
    useClaudeModels: () => ({ availableModels: mocks.claudeModels, isLoading: mocks.claudeLoading })
}))
vi.mock('@/hooks/queries/useDshModels', () => ({
    useDshModelsForMachine: () => ({
        availableModels: mocks.dshModels,
        currentModelId: null,
        isLoading: mocks.dshModelsLoading,
        error: null
    }),
    useDshModelsForSession: () => ({
        availableModels: mocks.dshModels,
        currentModelId: null,
        isLoading: mocks.dshModelsLoading,
        error: null
    })
}))
vi.mock('@/hooks/queries/useCursorModelsForMachine', () => ({
    useCursorModelsForMachine: () => ({
        availableModels: [],
        cliModelSkus: [],
        currentModelId: null,
        isLoading: false,
        error: null,
        refetch: vi.fn()
    })
}))
vi.mock('@/hooks/queries/useCursorModelsForMachine', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/hooks/queries/useCursorModelsForMachine')>()
    return {
        useCursorModelsForMachine: (args: Parameters<typeof actual.useCursorModelsForMachine>[0]) => mocks.useRealCatalogHooks ? actual.useCursorModelsForMachine(args) : ({
            availableModels: mocks.cursorModels,
            cliModelSkus: mocks.cursorSkus,
            currentModelId: mocks.cursorCurrentModelId,
            isLoading: mocks.cursorModelsLoading,
            error: mocks.cursorModelsError,
            refetch: vi.fn()
        })
    }
})
vi.mock('@/hooks/queries/useOpencodeModelsForCwd', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/hooks/queries/useOpencodeModelsForCwd')>()
    return {
        useOpencodeModelsForCwd: (args: Parameters<typeof actual.useOpencodeModelsForCwd>[0]) => {
            mocks.opencodeModelsEnabled = Boolean(args.enabled)
            return mocks.useRealCatalogHooks ? actual.useOpencodeModelsForCwd(args) : ({
            availableModels: mocks.opencodeModels,
            currentModelId: mocks.opencodeCurrentModelId,
            isLoading: mocks.opencodeModelsLoading,
            error: null,
            refetch: vi.fn()
            })
        }
    }
})
vi.mock('@/hooks/queries/useOpencodeModelVariants', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/hooks/queries/useOpencodeModelVariants')>()
    return {
        useOpencodeModelVariants: (args: Parameters<typeof actual.useOpencodeModelVariants>[0]) => {
            if (mocks.useRealCatalogHooks) return actual.useOpencodeModelVariants(args)
            mocks.opencodeVariantsEnabled = Boolean(args.enabled)
            return {
                variants: mocks.opencodeVariants,
                isLoading: mocks.opencodeVariantsLoading,
                error: null
            }
        }
    }
})
vi.mock('@/hooks/queries/useGrokModelsForCwd', () => ({
    useGrokModelsForCwd: () => ({
        availableModels: mocks.grokModels,
        currentModelId: mocks.grokCurrentModelId,
        autoPermissionModeSupported: null,
        isLoading: false,
        error: null
    })
}))
vi.mock('@/hooks/queries/useCopilotModelsForCwd', () => ({
    useCopilotModelsForCwd: () => ({
        availableModels: mocks.copilotModels,
        currentModelId: null,
        isLoading: mocks.copilotModelsLoading,
        error: null
    })
}))
vi.mock('@/hooks/queries/useKimiModelsForCwd', () => ({
    useKimiModelsForCwd: () => ({
        availableModels: mocks.kimiModels,
        currentModelId: mocks.kimiCurrentModelId,
        isLoading: mocks.kimiModelsLoading,
        error: mocks.kimiModelsError
    })
}))
vi.mock('@/hooks/queries/usePiModelsForMachine', () => ({
    usePiModelsForMachine: () => ({
        availableModels: mocks.piModels,
        currentModelId: mocks.piCurrentModelId,
        isLoading: mocks.piModelsLoading,
        error: mocks.piModelsError
    })
}))
vi.mock('../../utils/formatRunnerSpawnError', () => ({
    formatRunnerSpawnError: () => null
}))
vi.mock('@/components/CodexSessionSyncDialog', () => ({
    CodexSessionSyncDialog: () => null
}))
vi.mock('@/components/PiSessionImportDialog', () => ({
    PiSessionImportDialog: (props: { isOpen: boolean; sessions: Array<{ id: string }>; onClose: () => void; onConfirm: (ids: string[]) => Promise<void> }) => props.isOpen ? (
        <>
            <div data-testid="pi-session-ids">{props.sessions.map((session) => session.id).join(',')}</div>
            <button type="button" data-testid="close-pi-history" onClick={props.onClose}>close pi history</button>
            <button type="button" data-testid="select-pi-history" disabled={props.sessions.length === 0} onClick={() => void props.onConfirm(mocks.piDialogSelection)}>
                select pi history
            </button>
        </>
    ) : null
}))
vi.mock('@/hooks/useSessionContextHubSync', () => ({
    useSessionContextHubSync: () => ({
        ready: true,
        canPersist: false,
        workAliases: [],
        sessionOverrides: {},
        projectOverrides: {},
        persist: () => undefined,
    })
}))
vi.mock('@/hooks/useSessionContextFilter', () => ({
    useSessionContextFilter: () => ({
        workAliases: [],
        projectOverrides: {},
    })
}))
vi.mock('./SessionTypeSelector', () => ({ SessionTypeSelector: () => null }))
vi.mock('./CopilotAgentModeSelector', () => ({ CopilotAgentModeSelector: () => null }))
vi.mock('./OpencodeModelSelector', () => ({
    OpencodeModelSelector: (props: { selectedModel: string | null | undefined; onModelChange: (model: string | null) => void; onLoadModels?: () => void }) => (
        <>
            {props.onLoadModels ? <button type="button" onClick={props.onLoadModels}>newSession.model.loadOptions</button> : null}
            <button type="button" data-testid="opencode-model-default" onClick={() => props.onModelChange(null)}>default</button>
            <button type="button" data-testid="opencode-model-pick" onClick={() => props.onModelChange('provider/model')}>pick</button>
            <div data-testid="opencode-model">{props.selectedModel ?? 'default'}</div>
        </>
    )
}))
vi.mock('./AgyModelSelector', () => ({
    AgyModelSelector: (props: { selectedModel: string | null; onModelChange: (model: string | null) => void; children?: ReactNode }) => (
        <>
            <button type="button" data-testid="agy-model" onClick={() => props.onModelChange('gemini-3.6-flash-low')}>
                {props.selectedModel ?? 'auto'}
            </button>
            {props.children}
        </>
    )
}))
vi.mock('./EffortField', async (importOriginal) => {
    const { EffortField } = await importOriginal<typeof import('./EffortField')>()
    return {
        EffortField: (props: Parameters<typeof EffortField>[0]) => props.agent === 'codex' || props.agent === 'opencode' || props.agent === 'claude'
            ? <EffortField {...props} />
            : <div data-testid="launch-effort">{props.effort}</div>
    }
})
vi.mock('./ModelSelector', () => ({
    ModelSelector: (props: {
        model: string
        options?: Array<{ value: string; label: string }>
        onModelChange: (model: string) => void
        children?: ReactNode
    }) => (
        <>
            <button type="button" data-testid="model" onClick={() => props.onModelChange(mocks.nextModelValue)}>
                {props.model}
            </button>
            <div data-testid="model-options">{props.options?.map((option) => option.label).join(',')}</div>
            {props.children}
        </>
    )
}))
vi.mock('./ActionButtons', () => ({
    ActionButtons: (props: { onCreate: () => void; onAddChat?: () => void; onChooseFolder?: () => void; onManage?: () => void; onManageModels?: () => void; manageModelsOpen?: boolean; canCreate: boolean; isDisabled: boolean }) => (
        <>
            {props.onAddChat ? <button type="button" disabled={props.isDisabled} onClick={props.onAddChat}>batch.addAnother</button> : null}
            {props.onManage ? <button type="button" onClick={props.onManage}>Manage</button> : null}
            {props.onManageModels ? <button type="button" onClick={props.onManageModels}>{props.manageModelsOpen ? 'Hide models' : 'Manage models'}</button> : null}
            <button type="button" data-testid="create" disabled={!props.canCreate} onClick={props.onCreate}>create</button>
            {props.onChooseFolder ? <button type="button" data-testid="browse" onClick={props.onChooseFolder}>browse</button> : null}
        </>
    )
}))

import { NewSession } from './index'
import { SessionComposer } from './SessionComposer'
import { OPENCODE_HARDCODED_MODEL_ID } from './hardcodedModels'

// Launch and switching scenarios use an explicitly configured picker.
function visibleModels(agent: string, ...ids: string[]) {
    return ids.map(modelId => ({ agent, modelId, pinned: false, alias: null, showInAll: true }))
}

function configuredPicker() {
    return [
        ...visibleModels('codex', 'gpt-6.1-terra', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-6-luna'),
        ...visibleModels('opencode', 'opencode-go/gemini-4-argon', 'opencode-go/muse-spark-1.3-contributor', 'opencode-go/deepseek-v4.1-flash'),
        ...visibleModels('agy', 'gemini-3.8-flash'),
        ...visibleModels('cursor', 'auto', 'composer-2.5', 'grok-4.7'),
        ...visibleModels('minimax', 'auto')
    ]
}

const machine = { id: 'machine-1', metadata: { host: 'Current machine' } } as Machine
const secondMachine = {
    id: 'machine-2',
    metadata: { displayName: 'New machine', platform: 'linux', happyCliVersion: '0.37.3', workspaceRoots: ['C:\\new-repo'] },
} as Machine
const api = {
    sendMessage: mocks.sendMessage,
    getMachineGitBranch: async () => ({ success: false }),
    checkMachinePathsExists: mocks.checkProjectPaths,
    getProjectMachineLabels: async () => ({ [secondMachine.id]: 'LENOVO' }),
    getModelPreferences: async () => ({ preferences: mocks.modelPreferences, agentOrder: mocks.agentOrder }),
    reorderAgents: mocks.reorderAgents,
    saveModelPreference: mocks.saveModelPreference,
    reorderModelPreferences: mocks.reorderModelPreferences
} as unknown as ApiClient

describe('NewSession launch preferences', () => {
    beforeEach(() => {
        mocks.saveProjects.mockReset().mockResolvedValue(undefined)
        mocks.projectPreferences = []
        mocks.sessions = []
        mocks.projectsLoading = false
        mocks.narrowViewport = false
        mocks.popularModels = []
        mocks.codexModelsError = null
        mocks.codexTerraName = 'GPT-6.1 Terra'
        mocks.codexDefaultModelId = 'gpt-6.1-sol'
        mocks.cursorModelsError = null
        mocks.cursorModelsLoading = false
        mocks.cursorModels = []
        mocks.cursorSkus = []
        mocks.cursorCurrentModelId = null
        mocks.useRealCatalogHooks = false
        localStorage.clear()
        sessionStorage.clear()
        mocks.spawnSession.mockReset()
        mocks.sendMessage.mockReset()
        mocks.sendMessage.mockResolvedValue(undefined)
        mocks.onSuccess.mockReset()
        mocks.notification.mockReset()
        mocks.checkProjectPaths.mockReset()
        mocks.checkProjectPaths.mockImplementation(async (_id: string, paths: string[]) => ({
            exists: Object.fromEntries(paths.map(path => [path, true])),
        }))
        mocks.checkPathsExists.mockReset()
        mocks.checkPathsExists.mockImplementation(async () => ({
            exists: { 'C:\\repo': mocks.directoryExists }
        }))
        mocks.availableAgents.splice(
            0,
            mocks.availableAgents.length,
            ...['agy', 'claude', 'codex', 'dsh', 'copilot', 'cursor', 'grok', 'kimi', 'opencode', 'pi']
                .map((agent) => ({ agent, available: true, defaultModelName: undefined }))
        )
        mocks.codexModelsLoading = false
        mocks.agyModelsLoading = false
        mocks.agyModels = [{ modelId: 'gemini-3.6-flash-low', name: 'Gemini 3.6 Flash (Low)' }]
        mocks.directoryExists = true
        mocks.existingProjectPaths = []
        mocks.copilotModels = []
        mocks.copilotModelsLoading = false
        mocks.kimiModels = []
        mocks.kimiModelsLoading = false
        mocks.kimiModelsError = null
        mocks.kimiCurrentModelId = null
        mocks.grokModels = []
        mocks.grokCurrentModelId = null
        mocks.piCurrentModelId = null
        mocks.opencodeModels = [{ modelId: 'provider/current', name: 'Current' }]
        mocks.opencodeCurrentModelId = 'provider/current'
        mocks.opencodeModelsLoading = false
        mocks.opencodeModelsEnabled = false
        mocks.opencodeVariants = null
        mocks.opencodeVariantsLoading = false
        mocks.opencodeVariantsEnabled = false
        mocks.piDialogSelection = ['pi-native-1']
        mocks.piModels = []
        mocks.piModelsLoading = false
        mocks.piModelsError = null
        mocks.dshModels = []
        mocks.dshModelsLoading = false
        mocks.claudeLoading = false
        mocks.claudeModels = []
        mocks.nextModelValue = 'gpt-5.6-terra'
        mocks.refetchSessions.mockReset()
        mocks.refetchSessions.mockResolvedValue(undefined)
        mocks.addToast.mockReset()
        mocks.modelPreferences = configuredPicker()
        mocks.saveModelPreference.mockReset()
        mocks.saveModelPreference.mockImplementation(async preference => {
            mocks.modelPreferences = mocks.modelPreferences.filter(row => row.agent !== preference.agent || row.modelId !== preference.modelId)
            if (preference.pinned || preference.alias || preference.hidden || preference.reasoningEffort || preference.speed || preference.showInAll) mocks.modelPreferences.push(preference)
            return { preference }
        })
        mocks.agentOrder = []
        mocks.reorderAgents.mockReset().mockImplementation(async (agentOrder: string[]) => {
            mocks.agentOrder = agentOrder
            return { agentOrder }
        })
        mocks.reorderModelPreferences.mockReset()
        mocks.reorderModelPreferences.mockImplementation(async (agent, ids: string[]) => {
            const rows = ids.map(modelId => ({ ...(mocks.modelPreferences.find(row => row.agent === agent && row.modelId === modelId) ?? { agent, modelId, alias: null }), pinned: true, hidden: false }))
            mocks.modelPreferences = [...rows, ...mocks.modelPreferences.filter(row => row.agent !== agent || !ids.includes(row.modelId))]
            return { preferences: mocks.modelPreferences }
        })
        savePreferredAgent('codex')
    })

    async function renderComposer(launchSession: ApiClient['launchSession'], extra: Partial<Parameters<typeof SessionComposer>[0]> = {},
        checkMachinePathsExists: ApiClient['checkMachinePathsExists'] = async (_id, paths) => ({ exists: Object.fromEntries(paths.map(path => [path, true])) }),
    ) {
        Element.prototype.scrollIntoView = vi.fn()
        URL.createObjectURL = vi.fn(() => 'blob:initial-image')
        URL.revokeObjectURL = vi.fn()
        const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
        const createGroup = vi.fn(async () => ({ group: { id: 'new-group', name: 'Comparison' } }))
        const composerApi = { ...api, createGroup,
            launchSession: (machineId: string, input: Parameters<ApiClient['launchSession']>[1]) => {
                const saved = JSON.parse(sessionStorage.getItem(`hapi:session-composition:${extra.groupId ?? 'standalone'}`) ?? 'null')
                expect(saved?.cards.some((card: { launch?: { input: { requestId: string } } }) => card.launch?.input.requestId === input.requestId)).toBe(true)
                return launchSession(machineId, input)
            },
            getGroups: vi.fn(async () => ({ groups: [{ id: 'existing-group', name: 'Existing', members: [], version: 1, updatedAt: 1 }] })),
            checkMachinePathsExists,
        } as unknown as ApiClient
        const view = render(<ImagePreviewProvider><QueryClientProvider client={client}><SessionComposer api={composerApi} machines={[machine]} initialMachineId="machine-1" initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} {...extra} /></QueryClientProvider></ImagePreviewProvider>)
        await act(async () => {})
        return { ...view, createGroup }
    }

    async function selectPlacement(value: string) {
        const trigger = screen.getByRole('button', { name: /^batch.placement/ })
        await waitFor(() => expect(trigger).toBeEnabled())
        fireEvent.click(trigger)
        fireEvent.click(await screen.findByRole('menuitemradio', { name: value === 'new' ? 'batch.newGroup' : value === 'none' ? 'batch.noGroup' : 'Existing' }))
    }

    async function removeChat(number: number) {
        fireEvent.click(screen.getByRole('button', { name: `batch.remove ${number}` }))
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'batch.remove' }))
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }

    async function enterBatchWithOneChat() {
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        await removeChat(2)
        fireEvent.click(within(screen.getByRole('article')).getByRole('button', { expanded: false }))
    }

    it('preserves prompt text and selection when expanding and collapsing the editor', async () => {
        await renderComposer(vi.fn())
        const input = screen.getByRole('textbox', { name: 'newSession.initialPrompt' }) as HTMLTextAreaElement
        fireEvent.change(input, { target: { value: 'A longer initial task' } })
        input.focus()
        input.setSelectionRange(2, 8)
        fireEvent.click(screen.getByRole('button', { name: 'composer.expand' }))
        const expanded = await screen.findByRole('textbox', { name: 'newSession.initialPrompt' }) as HTMLTextAreaElement
        expect(expanded).toHaveValue('A longer initial task')
        expect([expanded.selectionStart, expanded.selectionEnd]).toEqual([2, 8])
        fireEvent.change(expanded, { target: { value: 'Edited task' } })
        fireEvent.click(screen.getByRole('button', { name: 'composer.collapse' }))
        expect(screen.getByRole('textbox', { name: 'newSession.initialPrompt' })).toHaveValue('Edited task')
    })

    it('pastes, previews and removes images, then launches an image-only prompt with its original bytes', async () => {
        const launch = vi.fn().mockResolvedValue({ state: 'succeeded', sessionId: 'image-chat' })
        await renderComposer(launch)
        const prompt = screen.getByRole('textbox', { name: 'newSession.initialPrompt' })
        const file = new File(['image'], 'clipboard.png', { type: 'image/png' })
        const paste = () => fireEvent.paste(prompt, { clipboardData: { items: [{ kind: 'file', type: file.type, getAsFile: () => file }] } })
        paste()
        expect(await screen.findByRole('img', { name: 'Image' })).toHaveAttribute('src', 'blob:initial-image')
        fireEvent.click(screen.getByRole('button', { name: 'newSession.removeImage' }))
        expect(screen.queryByRole('img', { name: 'Image' })).toBeNull()
        paste()
        await screen.findByRole('img', { name: 'Image' })
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('image-chat', true))
        expect(launch).toHaveBeenCalledTimes(1)
        expect(launch.mock.calls[0][1]).toMatchObject({ initialPrompt: '', initialImages: [
            { filename: 'clipboard.png', mimeType: 'image/png', content: 'aW1hZ2U=' },
        ] })
        expect(mocks.spawnSession).not.toHaveBeenCalled()
    })

    it('attaches selected image files to the initial message', async () => {
        const launch = vi.fn().mockResolvedValue({ state: 'succeeded', sessionId: 'file-chat' })
        const view = await renderComposer(launch)
        const file = new File(['image'], 'selected.png', { type: 'image/png' })
        const input = view.container.querySelector('input[type=file]')!
        fireEvent.change(input, { target: { files: [file] } })
        await screen.findByRole('img', { name: 'Image' })
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(1))
        expect(launch.mock.calls[0][1].initialImages).toMatchObject([{ filename: 'selected.png', content: 'aW1hZ2U=' }])
    })

    it('keeps pasted text alongside an image and retains the attachment through adding and returning from another chat', async () => {
        const launch = vi.fn().mockResolvedValue({ state: 'succeeded', sessionId: 'image-and-text' })
        await renderComposer(launch)
        const prompt = screen.getByRole('textbox', { name: 'newSession.initialPrompt' }) as HTMLTextAreaElement
        fireEvent.change(prompt, { target: { value: 'Before after' } })
        prompt.setSelectionRange(7, 7)
        const file = new File(['image'], 'clipboard.png', { type: 'image/png' })
        fireEvent.paste(prompt, { clipboardData: { items: [{ kind: 'file', type: file.type, getAsFile: () => file }], getData: () => 'pasted ' } })
        await screen.findByRole('img', { name: 'Image' })
        expect(prompt).toHaveValue('Before pasted after')
        const textPaste = new Event('paste', { bubbles: true, cancelable: true })
        Object.defineProperty(textPaste, 'clipboardData', { value: { items: [], getData: () => 'plain text' } })
        fireEvent(prompt, textPaste)
        expect(textPaste.defaultPrevented).toBe(false)
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        fireEvent.click(screen.getByRole('button', { name: 'batch.singleChat' }))
        expect(await screen.findByRole('img', { name: 'Image' })).toBeVisible()
        expect(screen.getByRole('textbox', { name: 'newSession.initialPrompt' })).toHaveValue('Before pasted after')
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(1))
        expect(launch.mock.calls[0][1]).toMatchObject({ initialPrompt: 'Before pasted after', initialImages: [{ content: 'aW1hZ2U=' }] })
    })

    it('rejects oversized and unsupported clipboard images without clearing the prompt', async () => {
        await renderComposer(vi.fn())
        const prompt = screen.getByRole('textbox', { name: 'newSession.initialPrompt' })
        fireEvent.change(prompt, { target: { value: 'Keep my task' } })
        for (const file of [new File(['svg'], 'drawing.svg', { type: 'image/svg+xml' }), Object.defineProperty(new File([], 'large.png', { type: 'image/png' }), 'size', { value: 100 * 1024 * 1024 + 1 })]) {
            fireEvent.paste(prompt, { clipboardData: { items: [{ kind: 'file', type: file.type, getAsFile: () => file }] } })
            expect(await screen.findByRole('alert')).toHaveTextContent('newSession.imagesInvalid')
            expect(prompt).toHaveValue('Keep my task')
            expect(screen.queryByRole('img', { name: 'Image' })).toBeNull()
        }
    })

    it('opens the chat image viewer and keeps images above 2 MB outside the form receipt across retry', async () => {
        const launch = vi.fn().mockResolvedValueOnce({ state: 'indeterminate', message: 'Response lost' })
            .mockResolvedValueOnce({ state: 'succeeded', sessionId: 'large-image-chat' })
        const view = await renderComposer(launch)
        const bytes = new Uint8Array(3 * 1024 * 1024).fill(1)
        const file = new File([bytes], 'large.png', { type: 'image/png' })
        fireEvent.paste(screen.getByRole('textbox', { name: 'newSession.initialPrompt' }), {
            clipboardData: { items: [{ kind: 'file', type: file.type, getAsFile: () => file }] },
        })
        const preview = await screen.findByRole('img', { name: 'Image' })
        fireEvent.click(preview.closest('button')!)
        expect(await screen.findByRole('dialog')).toBeVisible()
        fireEvent.keyDown(window, { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await screen.findByText('batch.indeterminate')
        const receipt = sessionStorage.getItem('hapi:session-composition:standalone')!
        expect(receipt.length).toBeLessThan(10000)
        expect(JSON.parse(receipt).cards[0].initialImages[0]).toMatchObject({ filename: 'large.png', size: bytes.length })
        expect(JSON.parse(receipt).cards[0].initialImages[0].content).toBeUndefined()
        expect(launch.mock.calls[0][1].initialImages[0].content).toBe(Buffer.from(bytes).toString('base64'))
        view.unmount()
        await renderComposer(launch)
        fireEvent.click(screen.getByRole('button', { name: 'batch.checkResult' }))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('large-image-chat', true))
        expect(launch.mock.calls[1][1]).toEqual(launch.mock.calls[0][1])
    })

    it('launches after a long tab fills storage with recoverable chat snapshots', async () => {
        const launch = vi.fn().mockResolvedValueOnce({ state: 'indeterminate' })
            .mockResolvedValueOnce({ state: 'succeeded', sessionId: 'recovered-chat' })
        const view = await renderComposer(launch)
        const prompt = 'x'.repeat(80000)
        fireEvent.change(screen.getByRole('textbox', { name: 'newSession.initialPrompt' }), { target: { value: prompt } })
        // Fill the browser's real storage quota with old, server-backed snapshots.
        const snapshot = JSON.stringify({ messages: [{ id: 'server', content: 'x'.repeat(100000) }] })
        for (let i = 0; i < 49; i++) sessionStorage.setItem(`hapi:message-window:v3:old-${i}`, snapshot)
        sessionStorage.setItem('hapi:composer-drafts', '{"another-chat":"keep me"}')
        sessionStorage.setItem('hapi:message-window:v3:pending', JSON.stringify({ messages: [{ id: 'local', localId: 'local' }] }))
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await screen.findByText('batch.indeterminate')
        expect(launch).toHaveBeenCalledTimes(1)
        expect(sessionStorage.getItem('hapi:composer-drafts')).toBe('{"another-chat":"keep me"}')
        expect(sessionStorage.getItem('hapi:message-window:v3:pending')).not.toBeNull()
        view.unmount()
        await renderComposer(launch)
        fireEvent.click(screen.getByRole('button', { name: 'batch.checkResult' }))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('recovered-chat', true))
        expect(launch.mock.calls[1][1].requestId).toBe(launch.mock.calls[0][1].requestId)
    })

    it('passes mute from the creation form to the new session', async () => {
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'muted-chat' })
        await renderComposer(vi.fn())
        fireEvent.click(screen.getByRole('checkbox', { name: /newSession.muted/ }))
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ muted: true })))
    })

    it('shows the single-chat launch state until the request fails, then exposes recovery', async () => {
        let finish!: (result: { state: 'failed'; message: string }) => void
        const launch = vi.fn(() => new Promise<{ state: 'failed'; message: string }>(resolve => { finish = resolve }))
        await renderComposer(launch)
        fireEvent.change(screen.getByRole('textbox', { name: 'newSession.initialPrompt' }), { target: { value: 'Inspect this project' } })
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(1))
        expect(screen.getByRole('status')).toHaveTextContent('batch.startingTitle')
        finish({ state: 'failed', message: 'Runner unavailable' })
        await screen.findByText('Runner unavailable')
        expect(screen.getByRole('button', { name: 'batch.retryChat' })).toBeEnabled()
    })

    it('starts the chat from the initial prompt on Enter and leaves modified or composing Enter alone', async () => {
        const launch = vi.fn().mockResolvedValue({ state: 'succeeded', sessionId: 'enter-chat' })
        await renderComposer(launch, { machines: [machine, secondMachine] })
        fireEvent.change(screen.getByRole('textbox', { name: 'newSession.directory' }), { target: { value: 'C:\\new-repo' } })
        const prompt = screen.getByRole('textbox', { name: 'newSession.initialPrompt' })
        fireEvent.change(prompt, { target: { value: 'Inspect this project' } })
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.keyDown(prompt, { key: 'Enter', shiftKey: true })
        fireEvent.keyDown(prompt, { key: 'Enter', isComposing: true })
        expect(launch).not.toHaveBeenCalled()
        fireEvent.keyDown(prompt, { key: 'Enter' })
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(1))
        expect(launch).toHaveBeenCalledWith(secondMachine.id, expect.objectContaining({ initialPrompt: 'Inspect this project', directory: 'C:\\new-repo' }))
    })

    it('keeps ordinary creation on the original form until another chat is requested', async () => {
        const launch = vi.fn()
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'ordinary-chat' })
        const { createGroup } = await renderComposer(launch)
        expect(screen.queryByRole('group', { name: 'newSession.machine' })).toBeNull()
        expect(screen.getByRole('textbox', { name: 'newSession.directory' })).toHaveValue('C:\\repo')
        expect(screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ })).toHaveValue('')
        expect(screen.queryByRole('checkbox', { name: 'groups.createWithChat' })).toBeNull()
        expect(screen.queryByRole('article')).toBeNull()
        expect(screen.queryByRole('textbox', { name: 'batch.commonPrompt' })).toBeNull()
        expect(screen.queryByRole('button', { name: /^batch.placement/ })).toBeNull()
        expect(screen.getByRole('radio', { name: 'newSession.allAgents' })).toBeChecked()
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('ordinary-chat', true))
        expect(mocks.spawnSession).toHaveBeenCalledTimes(1)
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ groupId: undefined, machineId: machine.id }))
        expect(createGroup).not.toHaveBeenCalled()
        expect(launch).not.toHaveBeenCalled()
    })

    it('offers a newly connected machine without resetting the group launch defaults', async () => {
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'group-chat' })
        const props = { api, groupId: 'existing-group', initialMachineId: machine.id, initialDirectory: 'C:\\repo', onSuccess: mocks.onSuccess, onCancel: () => {} }
        const { rerender, unmount } = render(<NewSession {...props} machines={[machine]} />)

        rerender(<NewSession {...props} machines={[machine, secondMachine]} />)
        const directory = screen.getByRole('textbox', { name: 'newSession.directory' })
        expect(directory).toHaveAccessibleDescription('Current machine')
        fireEvent.change(directory, { target: { value: 'C:\\new-repo-backup' } })
        expect(directory).toHaveAccessibleDescription('Current machine')
        fireEvent.change(directory, { target: { value: 'C:\\new-repo' } })
        expect(directory).toHaveAccessibleDescription('New machine')
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('group-chat', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ groupId: 'existing-group', machineId: secondMachine.id, directory: 'C:\\new-repo' }))

        unmount()
        render(<NewSession api={api} machines={[machine, secondMachine]} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        expect(screen.getByRole('textbox', { name: 'newSession.directory' })).toHaveAccessibleDescription('New machine')
    })

    it('shows the configured machine order without changing the default selection', async () => {
        mocks.sessions = [
            { id: 'local', metadata: { path: 'C:\\repo', machineId: machine.id }, updatedAt: 1 },
            { id: 'remote', metadata: { path: 'C:\\new-repo', machineId: secondMachine.id }, updatedAt: 2 },
        ] as SessionSummary[]
        render(<NewSession api={api} machines={[secondMachine, machine]} defaultMachineId={machine.id}
            onSuccess={mocks.onSuccess} onCancel={() => {}} />)

        const projects = screen.getByRole('region', { name: 'newSession.projects.title' })
        await within(projects).findByRole('button', { name: 'C:\\new-repo · New machine' })
        expect(within(projects).getAllByRole('button', { name: / · / }).map(button => button.getAttribute('aria-label')))
            .toEqual(['C:\\new-repo · New machine', 'C:\\repo · Current machine'])
        expect(screen.getByRole('textbox', { name: 'newSession.directory' })).toHaveAccessibleDescription('Current machine')
        const groupName = screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ })
        expect(groupName.compareDocumentPosition(projects) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('shows zero-chat shortcuts on mobile and saves their tap order without changing pins or hidden paths', async () => {
        mocks.narrowViewport = true
        const base = { machineId: machine.id, alias: null, section: 'work', priority: false, isDefault: false } as const
        const pin = { ...base, path: '/code/pin', priority: true }
        const panel = { ...base, path: '/code/panel', alias: 'Panel', colorHue: 42 }
        const widget = { ...base, path: '/code/widget' }
        const hidden = { ...base, path: '/code/hidden', hidden: true }
        const suno = { ...base, path: '/code/suno', section: 'recent' } as const
        const auto = { ...base, path: '/code/studrabot', section: 'auto' } as const
        mocks.projectPreferences = [pin, panel, widget, hidden, suno, auto]
        const page = () => render(<NewSession api={api} machines={[machine]} initialMachineId={machine.id}
            onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        const chips = (list: string) => within(screen.getByRole('group', { name: 'newSession.' + list + ':' })).getAllByRole('button')
        const chip = (path: string) => screen.getByRole('button', { name: path + ' · Current machine' })
        const first = page()
        const reorder = await screen.findByRole('button', { name: 'newSession.projects.reorder' })
        expect(chips('working')).toEqual([chip(pin.path), chip(panel.path), chip(widget.path)])
        expect(chips('recent')).toEqual([chip(suno.path), chip(auto.path)])
        expect(chip(panel.path)).toHaveTextContent('Panel')
        expect(chip(panel.path).getAttribute('style')).toContain('hsl(42 ')
        fireEvent.click(reorder)
        for (const project of [panel, widget, suno, auto]) expect(chip(project.path)).toBeEnabled()
        fireEvent.click(chip(widget.path))
        fireEvent.click(chip(panel.path))
        await waitFor(() => expect(mocks.saveProjects).toHaveBeenCalledOnce())
        mocks.projectPreferences = mocks.saveProjects.mock.calls[0][0]
        expect(mocks.projectPreferences).toEqual([pin, { ...panel, manualOrder: 1 }, { ...widget, manualOrder: 0 }, hidden, suno, auto])
        first.unmount()
        page()
        await screen.findByRole('button', { name: 'newSession.projects.reorder' })
        expect(chips('working')).toEqual([chip(pin.path), chip(widget.path), chip(panel.path)])
    })

    it('moves chips across machines, keeps pins first and restores automatic activity order', async () => {
        const path = '/code/same'
        const pin = { machineId: machine.id, path: '/code/pin', alias: 'A', section: 'recent', priority: true, isDefault: true } as const
        const hidden = { ...pin, path: '/code/hidden', hidden: true, isDefault: false }
        mocks.projectPreferences = [pin, hidden]
        mocks.sessions = [
            { id: 'local', metadata: { path, machineId: machine.id }, lastUserMessageAt: 20 },
            { id: 'remote', metadata: { path, machineId: secondMachine.id }, lastUserMessageAt: 10 },
        ] as SessionSummary[]
        const page = () => render(<NewSession api={api} machines={[machine, secondMachine]}
            initialMachineId={machine.id} initialDirectory={pin.path} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        const action = (name: string) => screen.findByRole('button', { name: 'newSession.projects.' + name })
        const local = path + ' · Current machine'
        const remote = path + ' · New machine'
        const labels = () => within(screen.getByRole('region', { name: 'newSession.projects.title' }))
            .getAllByRole('button', { name: / · / }).map(button => button.getAttribute('aria-label'))
        const first = page()
        fireEvent.click(await action('reorder'))
        fireEvent.click(screen.getByRole('button', { name: remote }))
        expect(screen.getByRole('button', { name: '/code/pin · Current machine' })).toBeDisabled()
        fireEvent.click(screen.getByRole('button', { name: local }))
        await waitFor(() => expect(mocks.saveProjects).toHaveBeenCalledTimes(1))
        expect(screen.getByRole('textbox', { name: 'newSession.directory' })).toHaveValue(pin.path)
        mocks.projectPreferences = mocks.saveProjects.mock.calls[0][0]
        expect(mocks.projectPreferences).toEqual([pin, hidden,
            expect.objectContaining({ machineId: secondMachine.id, path, manualOrder: 0 }),
            expect.objectContaining({ machineId: machine.id, path, manualOrder: 1 }),
        ])
        first.unmount()

        mocks.sessions = [...mocks.sessions, { id: 'new', metadata: { path: '/code/new', machineId: machine.id }, lastUserMessageAt: Date.now() } as SessionSummary]
        const second = page()
        fireEvent.click(await action('reorder'))
        expect(labels()).toEqual(['/code/pin · Current machine', remote, local, '/code/new · Current machine'])
        fireEvent.click(await action('resetOrder'))
        await waitFor(() => expect(mocks.saveProjects).toHaveBeenCalledTimes(2))
        mocks.projectPreferences = mocks.saveProjects.mock.calls[1][0]
        expect(mocks.projectPreferences.every(project => project.manualOrder === undefined)).toBe(true)
        second.unmount()

        page()
        await action('reorder')
        expect(labels()).toEqual(['/code/pin · Current machine', '/code/new · Current machine', local, remote])
        fireEvent.click(screen.getByRole('button', { name: remote }))
        expect(screen.getByRole('textbox', { name: 'newSession.directory' })).toHaveAccessibleDescription('New machine')
    })

    it.each([false, true])('keeps the visible Codex shortcut and its launch settings across machines (manual pick: %s)', async (manual) => {
        const path = 'C:\\new-repo'
        mocks.projectPreferences = [{ machineId: secondMachine.id, path, alias: 'rig', section: 'auto', priority: false, isDefault: false }]
        mocks.existingProjectPaths = [path]
        mocks.checkPathsExists.mockResolvedValue({ exists: { [path]: true } })
        mocks.modelPreferences = [
            { agent: 'codex', modelId: 'gpt-6.1-terra', hidden: true, pinned: false, showInAll: true, alias: null, reasoningEffort: 'medium' },
            { agent: 'codex', modelId: 'gpt-6-sol', pinned: true, showInAll: true, alias: 'First', reasoningEffort: 'high', speed: 'fast' },
            { agent: 'codex', modelId: 'gpt-6.1-sol', pinned: true, showInAll: true, alias: 'Second', reasoningEffort: 'high' },
        ]
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'remote' })
        render(<NewSession api={api} machines={[machine, secondMachine]} initialMachineId={machine.id}
            initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)

        await screen.findByRole('button', { name: 'First', pressed: true })
        if (manual) {
            fireEvent.click(screen.getByRole('button', { name: 'Second' }))
            fireEvent.click(screen.getByRole('button', { name: 'Low' }))
            fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeStandard' }))
        }
        fireEvent.click(await screen.findByRole('button', { name: path + ' · New machine' }))
        expect(screen.getByRole('button', { name: manual ? 'Second' : 'First' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('button', { name: manual ? 'Low' : 'High' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('button', { name: manual ? 'misc.fastModeStandard' : 'misc.fastModeFast' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            machineId: secondMachine.id, directory: path, agent: 'codex',
            model: manual ? 'gpt-6.1-sol' : 'gpt-6-sol',
            modelReasoningEffort: manual ? 'low' : 'high', serviceTier: manual ? 'standard' : 'fast',
        })))
        expect(mocks.saveModelPreference).not.toHaveBeenCalled()
    })

    it('waits for the destination Codex catalog before falling back to an available shortcut', async () => {
        mocks.useRealCatalogHooks = true
        mocks.availableAgents = mocks.availableAgents.filter(row => row.agent === 'codex')
        mocks.modelPreferences = [
            { agent: 'codex', modelId: 'gpt-6.3-astra', pinned: true, showInAll: true, alias: 'Astra' },
            { agent: 'codex', modelId: 'gpt-6.2-sol', pinned: true, showInAll: true, alias: 'Sol', reasoningEffort: 'high', speed: 'standard' }
        ]
        const destination = Promise.withResolvers<CodexModelsResponse>()
        const catalogApi = {
            ...api,
            getMachineCodexModels: async (id: string) => id === machine.id
                ? { success: true, models: [{ id: 'gpt-6.3-astra', displayName: 'Astra', isDefault: true }] }
                : destination.promise
        } as unknown as ApiClient
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'remote' })
        render(<NewSession api={catalogApi} machines={[machine, secondMachine]} initialMachineId={machine.id}
            initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await screen.findByRole('button', { name: 'Astra', pressed: true })
        fireEvent.change(screen.getByRole('textbox', { name: 'newSession.directory' }), { target: { value: 'C:\\new-repo' } })
        expect(screen.getByTestId('create')).toBeDisabled()
        destination.resolve({ success: true, models: [{
            id: 'gpt-6.2-sol', displayName: 'Sol', isDefault: true, supportedReasoningEfforts: ['low', 'high'], serviceTiers: ['fast']
        }] })
        await screen.findByRole('button', { name: 'Sol', pressed: true })
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            machineId: secondMachine.id, model: 'gpt-6.2-sol', modelReasoningEffort: 'high', serviceTier: 'standard'
        })))
    })

    it('selects a visible shortcut when the previous agent is absent on the new machine', async () => {
        mocks.claudeModels = [{ value: 'opus', displayName: 'Opus' }]
        mocks.modelPreferences = [...visibleModels('claude', 'opus'), ...visibleModels('codex', 'gpt-6-sol')]
        render(<NewSession api={api} machines={[machine, secondMachine]} initialMachineId={machine.id}
            initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        fireEvent.click(await screen.findByRole('button', { name: 'Opus' }))
        mocks.availableAgents = mocks.availableAgents.filter(row => row.agent === 'codex')
        fireEvent.change(screen.getByRole('textbox', { name: 'newSession.directory' }), { target: { value: 'C:\\new-repo' } })
        expect(screen.getByRole('button', { name: 'GPT-6 Sol' })).toHaveAttribute('aria-pressed', 'true')
    })

    it('shows the selected machine’s live branch before launch and clears it outside Git', async () => {
        const path = 'C:\\work\\hapi'
        const plain = 'C:\\work\\plain'
        mocks.existingProjectPaths = [path, plain]
        mocks.projectPreferences = [machine, secondMachine].map(({ id }) => ({
            machineId: id, path, alias: 'HAPI', section: 'work', priority: true, isDefault: false,
        }))
        const getMachineGitBranch = vi.spyOn(api, 'getMachineGitBranch').mockImplementation(async (id, cwd) => cwd === plain
            ? { success: false }
            : { success: true, stdout: `# branch.head feature/${id}\n` })
        onTestFinished(() => { getMachineGitBranch.mockRestore() })
        render(<NewSession api={api} machines={[machine, secondMachine]} initialMachineId={machine.id}
            initialDirectory={path} onSuccess={mocks.onSuccess} onCancel={() => {}} />)

        const directory = screen.getByRole('textbox', { name: 'newSession.directory' })
        expect(await screen.findByText('feature/machine-1')).toBeVisible()
        expect(directory).toHaveAccessibleDescription(/Current machine .*feature\/machine-1/)
        fireEvent.click(await screen.findByRole('button', { name: `${path} · New machine` }))
        expect(screen.queryByText('feature/machine-1')).toBeNull()
        expect(await screen.findByText('feature/machine-2')).toBeVisible()
        expect(getMachineGitBranch).toHaveBeenCalledWith(secondMachine.id, path)
        fireEvent.change(directory, { target: { value: plain } })
        expect(screen.queryByText('feature/machine-2')).toBeNull()
        await waitFor(() => expect(getMachineGitBranch).toHaveBeenCalledWith(secondMachine.id, plain))
        expect(directory).toHaveAccessibleDescription('New machine')
    })

    it('chooses, browses and launches the project on its machine when both machines have the same path', async () => {
        const path = 'C:\\work\\hapi'
        mocks.projectPreferences = [{
            machineId: machine.id, path, alias: 'HAPI', section: 'work', priority: true, isDefault: false,
        }]
        mocks.sessions = [{ id: 'first-session-after-move', metadata: { path, machineId: secondMachine.id }, updatedAt: 1 } as SessionSummary]
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'remote-project' })
        const onChooseFolder = vi.fn()
        mocks.checkPathsExists.mockResolvedValue({ exists: { [path]: true } })
        render(<NewSession api={api} machines={[machine, secondMachine]} initialMachineId={machine.id}
            initialDirectory={path} onSuccess={mocks.onSuccess} onCancel={() => {}} onChooseFolder={onChooseFolder} />)

        const local = await screen.findByRole('button', { name: `${path} · Current machine` })
        const remote = await screen.findByRole('button', { name: `${path} · New machine` })
        expect(local).toHaveTextContent('HAPI')
        expect(local).toHaveAttribute('aria-pressed', 'true')
        expect(remote).toHaveAttribute('aria-pressed', 'false')
        expect(screen.queryByRole('group', { name: 'newSession.machine' })).toBeNull()
        const directory = screen.getByRole('textbox', { name: 'newSession.directory' })
        expect(directory).toHaveValue(path)
        expect(directory).toHaveAccessibleDescription('Current machine')
        fireEvent.click(remote)

        expect(directory).toHaveAccessibleDescription('New machine')
        expect(remote).toHaveAttribute('aria-pressed', 'true')
        expect(local).toHaveAttribute('aria-pressed', 'false')
        expect(directory).toHaveValue(path)
        fireEvent.click(screen.getByRole('button', { name: 'newSession.browse' }))
        expect(onChooseFolder).toHaveBeenCalledWith({ machineId: secondMachine.id, directory: path })

        const manualPath = 'C:\\work\\another-project'
        fireEvent.change(directory, { target: { value: manualPath } })
        expect(directory).toHaveValue(manualPath)
        expect(directory).toHaveAccessibleDescription('New machine')
        fireEvent.click(remote)
        expect(directory).toHaveValue(path)
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            machineId: secondMachine.id, directory: path,
        })))
    })

    it('shows grey offline chips with a saved machine name on a fresh browser, including history', async () => {
        mocks.sessions = [{ id: 'history', metadata: { path: '/rig', machineId: secondMachine.id } }] as SessionSummary[]
        mocks.projectPreferences = [
            { machineId: secondMachine.id, path: '/lab', alias: 'Home', section: 'recent', priority: false, isDefault: false },
            { machineId: secondMachine.id, path: '/hidden', alias: null, section: 'recent', priority: false, isDefault: false, hidden: true },
        ]
        render(<NewSession api={api} machines={[machine]} initialMachineId={machine.id}
            initialDirectory="/local" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        const projects = within(screen.getByRole('region', { name: 'newSession.projects.title' }))
        for (const [path, name] of [['/rig', 'rig'], ['/lab', 'Home']]) {
            const chip = await projects.findByRole('button', { name: path + ' · LENOVO · newSession.projects.offline' })
            expect(chip).toBeDisabled()
            expect(chip).toHaveAttribute('data-offline')
            expect(chip.textContent).toBe(name + 'LENOVO')
            expect(chip.querySelector('[data-machine-device="laptop"]')).toBeVisible()
            fireEvent.click(chip)
        }
        expect(projects.queryByRole('button', { name: /hidden/ })).toBeNull()
        expect(screen.getByRole('textbox', { name: 'newSession.directory' })).toHaveValue('/local')
    })

    it('labels unavailable shortcuts per host and allows reordering offline without launching', async () => {
        const path = 'C:\\work\\desk'
        const missing = 'C:\\work\\old'
        const unknown = 'C:\\work\\no-access'
        const outside = '/outside'
        const configured = { alias: null, isDefault: false, section: 'work' } as const
        mocks.sessions = [{ id: 'history', metadata: { path: '/history', machineId: secondMachine.id } }] as SessionSummary[]
        mocks.projectPreferences = [
            { ...configured, machineId: machine.id, path, priority: true },
            { ...configured, machineId: secondMachine.id, path, priority: true },
            { ...configured, machineId: secondMachine.id, path: missing, priority: false },
            { ...configured, machineId: secondMachine.id, path: unknown, priority: false },
            { ...configured, machineId: secondMachine.id, path: outside, priority: false },
        ]
        mocks.checkProjectPaths.mockImplementation(async (id: string) => id === secondMachine.id
            ? { exists: { [path]: true, '/history': true, [missing]: false, [unknown]: false }, missingPaths: [missing], outsideWorkspaceRoots: [outside] }
            : { exists: { [path]: true } })
        const props = { api, initialMachineId: machine.id, onSuccess: mocks.onSuccess, onCancel: () => {} }
        const { rerender } = render(<NewSession {...props} machines={[machine, secondMachine]} />)
        const working = screen.getByRole('region', { name: 'newSession.projects.title' })
        const remote = await within(working).findByRole('button', { name: `${path} · New machine` })
        expect(within(working).getByRole('button', { name: `${path} · Current machine` })).toBeVisible()
        expect(within(working).getByRole('button', { name: '/history · New machine' })).toBeEnabled()
        expect(within(working).getByRole('button', { name: outside + ' · New machine · newSession.projects.outside' })).toBeDisabled()
        expect(within(working).getByRole('button', { name: missing + ' · New machine · newSession.projects.missing' })).toBeDisabled()
        expect(within(working).getByRole('button', { name: unknown + ' · New machine · newSession.projects.unchecked' })).toBeDisabled()
        fireEvent.click(remote)

        rerender(<NewSession {...props} machines={[machine]} />)
        expect(await within(working).findByRole('button', { name: `${path} · New machine · newSession.projects.offline` })).toBeDisabled()
        expect(screen.getByRole('textbox', { name: 'newSession.directory' })).toHaveValue(path)
        expect(screen.getByTestId('create')).toBeDisabled()
        expect(within(working).getByRole('button', { name: '/history · New machine · newSession.projects.offline' })).toBeDisabled()
        const offline = within(working).getByRole('button', { name: missing + ' · New machine · newSession.projects.offline' })
        expect(offline).toBeDisabled()
        fireEvent.click(within(working).getByRole('button', { name: 'newSession.projects.reorder' }))
        expect(offline).toBeEnabled()
    })

    it('uses the shared machine for every chat in a batch', async () => {
        const launch = vi.fn().mockResolvedValue({ state: 'succeeded', sessionId: 'batch-chat' })
        await renderComposer(launch, { machines: [machine, secondMachine] })
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        expect(screen.getByRole('radio', { name: 'Current machine' })).toBeChecked()
        fireEvent.click(screen.getByRole('radio', { name: 'New machine' }))
        const launchButton = screen.getByRole('button', { name: 'batch.launchCount' })
        expect(launchButton.parentElement).toBe(screen.getByRole('button', { name: 'batch.singleChat' }).parentElement)
        expect(launchButton.parentElement).not.toHaveClass('flex-wrap')
        await waitFor(() => expect(launchButton).toBeEnabled())
        fireEvent.click(launchButton)
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(2))
        expect(launch.mock.calls.map(([machineId, input]) => [machineId, input.directory])).toEqual([
            [secondMachine.id, 'C:\\new-repo'], [secondMachine.id, 'C:\\new-repo'],
        ])
    })

    it('does not offer to recreate a remembered project that disappears before batch launch', async () => {
        const path = 'C:\\repo'
        mocks.sessions = [{ id: 'existing', metadata: { path, machineId: machine.id }, updatedAt: 1 }] as SessionSummary[]
        const launch = vi.fn()
        let exists = true
        await renderComposer(launch, {}, async (_id, paths) => ({
            exists: Object.fromEntries(paths.map(path => [path, exists])),
            missingPaths: exists ? [] : paths,
        }))
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        const launchButton = screen.getByRole('button', { name: 'batch.launchCount' })
        await waitFor(() => expect(launchButton).toBeEnabled())
        exists = false
        fireEvent.click(launchButton)
        expect(await screen.findByText(`newSession.projects.missing · ${path}`)).toBeVisible()
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(launch).not.toHaveBeenCalled()
    })

    it.each(['failed', 'indeterminate'] as const)('launches a single prompt once and restores a %s result for safe recovery', async state => {
        const prompt = '  Inspect this project.\nKeep the full task.\n'
        const launch = vi.fn().mockResolvedValueOnce({ state, message: 'Runner response' })
            .mockResolvedValueOnce({ state: 'succeeded', sessionId: 'prompt-chat' })
        const view = await renderComposer(launch)
        fireEvent.change(screen.getByRole('textbox', { name: 'newSession.initialPrompt' }), { target: { value: prompt } })
        fireEvent.change(screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ }), { target: { value: 'Review' } })
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6.1 Sol' }))
        fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeFast' }))
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(1))
        await screen.findByText(state === 'failed' ? 'batch.failed' : 'batch.indeterminate')
        const original = launch.mock.calls[0][1]
        expect(original).toMatchObject({ initialPrompt: prompt, directory: 'C:\\repo', groupId: 'new-group', agent: 'codex', model: 'gpt-6.1-sol', serviceTier: 'fast' })
        expect(view.createGroup).toHaveBeenCalledTimes(1)
        expect(mocks.spawnSession).not.toHaveBeenCalled()
        expect(mocks.sendMessage).not.toHaveBeenCalled()
        view.unmount()
        const restored = await renderComposer(launch)
        expect(launch).toHaveBeenCalledTimes(1)
        fireEvent.click(screen.getByRole('button', { name: state === 'failed' ? 'batch.retryChat' : 'batch.checkResult' }))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('prompt-chat', true))
        expect(launch).toHaveBeenCalledTimes(2)
        expect(launch.mock.calls[1][1]).toEqual({ ...original, requestId: expect.any(String) })
        if (state === 'failed') expect(launch.mock.calls[1][1].requestId).not.toBe(original.requestId)
        else expect(launch.mock.calls[1][1].requestId).toBe(original.requestId)
        expect(restored.createGroup).not.toHaveBeenCalled()
        expect(sessionStorage.getItem('hapi:session-composition:standalone')).toBeNull()
    })

    it('keeps a newer launch recoverable when an earlier visit finishes in the background', async () => {
        type Result = Awaited<ReturnType<ApiClient['launchSession']>>
        let finishFirst!: (result: Result) => void
        let finishSecond!: (result: Result) => void
        const launch = vi.fn()
            .mockImplementationOnce(() => new Promise<Result>(resolve => { finishFirst = resolve }))
            .mockImplementationOnce(() => new Promise<Result>(resolve => { finishSecond = resolve }))
        const first = await renderComposer(launch)
        fireEvent.change(screen.getByRole('textbox', { name: 'newSession.initialPrompt' }), { target: { value: 'First task' } })
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(1))
        first.unmount()
        await renderComposer(launch)
        fireEvent.click(screen.getByRole('button', { name: 'batch.prepareMore' }))
        fireEvent.change(screen.getByRole('textbox', { name: 'batch.commonPrompt' }), { target: { value: 'Second task' } })
        await waitFor(() => expect(screen.getByRole('button', { name: 'batch.launchOne' })).toBeEnabled())
        fireEvent.click(screen.getByRole('button', { name: 'batch.launchOne' }))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(2))
        const secondRequest = launch.mock.calls[1][1]
        expect(secondRequest.initialPrompt).toBe('Second task')
        await act(async () => { finishFirst({ state: 'succeeded', sessionId: 'first' }) })
        const saved = JSON.parse(sessionStorage.getItem('hapi:session-composition:standalone') ?? 'null')
        expect(saved?.cards[0].launch.input).toEqual(secondRequest)
        await act(async () => { finishSecond({ state: 'succeeded', sessionId: 'second' }) })
        expect(sessionStorage.getItem('hapi:session-composition:standalone')).toBeNull()
    })

    it('keeps a single prompt when adding chats and brings back the first chat override', async () => {
        const launch = vi.fn().mockResolvedValue({ state: 'succeeded', sessionId: 'one-chat' })
        await renderComposer(launch)
        fireEvent.change(screen.getByRole('textbox', { name: 'newSession.initialPrompt' }), { target: { value: 'Shared task' } })
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        expect(screen.getByRole('textbox', { name: 'batch.commonPrompt' })).toHaveValue('Shared task')
        const first = screen.getAllByRole('article')[0]
        fireEvent.click(within(first).getByRole('button', { expanded: false, name: /Codex/ }))
        fireEvent.change(within(first).getByRole('textbox', { name: 'batch.chatPrompt' }), { target: { value: 'Individual task' } })
        fireEvent.click(screen.getByRole('button', { name: 'batch.singleChat' }))
        expect(screen.getByRole('textbox', { name: 'newSession.initialPrompt' })).toHaveValue('Individual task')
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('one-chat', true))
        expect(launch).toHaveBeenCalledTimes(1)
        expect(launch.mock.calls[0][1]).toMatchObject({ initialPrompt: 'Individual task' })
    })

    it('returns to ordinary creation with the first chat settings and clears the batch mode', async () => {
        const launch = vi.fn()
        const view = await renderComposer(launch)
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6 Luna' }))
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        await selectPlacement('new')
        fireEvent.change(screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ }), { target: { value: 'Review' } })
        fireEvent.click(screen.getByRole('button', { name: 'batch.singleChat' }))
        expect(screen.queryByRole('article')).toBeNull()
        expect(await screen.findByRole('button', { name: 'GPT-6 Luna' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ })).toHaveValue('Review')
        expect(screen.getByRole('textbox', { name: 'newSession.directory' })).toHaveValue('C:\\repo')
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'returned-chat' })
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('returned-chat', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-6-luna', groupId: 'new-group' }))
        expect(launch).not.toHaveBeenCalled()
        view.unmount()
        await renderComposer(launch)
        expect(screen.queryByRole('article')).toBeNull()
    })

    it.each(['none', 'existing-group'])('keeps placement %s when returning to one chat from an open group', async placement => {
        await renderComposer(vi.fn(), { groupId: 'existing-group' })
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        fireEvent.change(screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ }), { target: { value: 'Temporary group' } })
        expect(screen.getByRole('button', { name: /^batch.placement/ })).toHaveTextContent('batch.newGroup')
        fireEvent.change(screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ }), { target: { value: '' } })
        expect(screen.getByRole('button', { name: /^batch.placement/ })).toHaveTextContent('batch.noGroup')
        await selectPlacement(placement)
        fireEvent.click(screen.getByRole('button', { name: 'batch.singleChat' }))
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'placed-chat' })
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('placed-chat', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ groupId: placement === 'none' ? undefined : 'existing-group' }))
    })

    it('preserves a prepared chat on cancel and removes only the confirmed chat', async () => {
        const launch = vi.fn()
        await renderComposer(launch)
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        const second = screen.getAllByRole('article')[1]
        fireEvent.change(within(second).getByRole('textbox', { name: 'batch.chatPrompt' }), { target: { value: 'Keep this task until removal is confirmed.' } })
        fireEvent.click(screen.getByRole('button', { name: 'batch.remove 2' }))
        expect(screen.getAllByRole('article', { hidden: true })).toHaveLength(2)
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'button.cancel' }))
        expect(within(second).getByRole('textbox', { name: 'batch.chatPrompt' })).toHaveValue('Keep this task until removal is confirmed.')
        await removeChat(2)
        expect(screen.getAllByRole('article')).toHaveLength(1)
        expect(screen.getByRole('article')).not.toBe(second)
        expect(launch).not.toHaveBeenCalled()
    })

    it('cancels the batch draft so opening Create Session again starts with one chat', async () => {
        const launch = vi.fn()
        const onCancel = vi.fn()
        const view = await renderComposer(launch, { onCancel })
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        fireEvent.click(screen.getByRole('button', { name: 'button.cancel' }))
        expect(onCancel).toHaveBeenCalledOnce()
        view.unmount()
        await renderComposer(launch)
        expect(screen.queryByRole('article')).toBeNull()
        expect(screen.getByRole('button', { name: 'batch.addAnother' })).toBeVisible()
        expect(launch).not.toHaveBeenCalled()
    })

    it('allows preparing another chat before the group name is filled', async () => {
        const { ActionButtons } = await vi.importActual<typeof import('./ActionButtons')>('./ActionButtons')
        const onAddChat = vi.fn()
        render(<ActionButtons isPending={false} isDisabled={false} canCreate={false} onCancel={() => {}} onCreate={() => {}} onAddChat={onAddChat} />)
        expect(screen.getByRole('button', { name: 'newSession.create' })).toBeDisabled()
        const add = screen.getByRole('button', { name: 'batch.addAnother' })
        expect(add).toBeEnabled()
        fireEvent.click(add)
        expect(onAddChat).toHaveBeenCalledOnce()
    })

    it('keeps separate project and model management on the desktop', async () => {
        const { ActionButtons } = await vi.importActual<typeof import('./ActionButtons')>('./ActionButtons')
        const onManageProjects = vi.fn()
        const onManageModels = vi.fn()
        render(<ActionButtons isPending={false} isDisabled={false} canCreate={false}
            onCancel={() => {}} onCreate={() => {}} onManageProjects={onManageProjects}
            onManageModels={onManageModels} />)
        const projects = screen.getByRole('button', { name: 'newSession.projects.manage' })
        const models = screen.getByRole('button', { name: 'Manage models' })
        expect(projects.parentElement).toBe(models.parentElement)
        fireEvent.click(projects)
        fireEvent.click(models)
        expect(onManageProjects).toHaveBeenCalledOnce()
        expect(onManageModels).toHaveBeenCalledOnce()
    })

    it('uses a single Manage button in the phone action row', async () => {
        const { ActionButtons } = await vi.importActual<typeof import('./ActionButtons')>('./ActionButtons')
        const onManage = vi.fn()
        render(<ActionButtons isPending={false} isDisabled={false} canCreate onManage={onManage}
            onCancel={vi.fn()} onCreate={vi.fn()} onManageProjects={vi.fn()} onManageModels={vi.fn()} onAddChat={vi.fn()} />)
        const add = screen.getByRole('button', { name: 'batch.addAnother' })
        const manage = screen.getByRole('button', { name: 'newSession.manage' })
        const create = screen.getByRole('button', { name: 'newSession.create' })
        expect(screen.getAllByRole('button')).toHaveLength(4)
        expect(add).not.toHaveClass('max-sm:hidden')
        expect(manage.parentElement).toBe(add.parentElement)
        expect(manage.parentElement).not.toHaveClass('flex-wrap')
        expect(create.parentElement).not.toHaveClass('flex-wrap')
        fireEvent.click(manage)
        expect(onManage).toHaveBeenCalledOnce()
    })

    it.each([
        ['models', 'header'], ['projects', 'header'],
        ['models', 'browser'], ['projects', 'browser'],
    ])('returns from %s with %s Back without losing the launch draft', async (manager, back) => {
        mocks.narrowViewport = true
        mocks.modelPreferences = [{ agent: 'codex', modelId: 'gpt-6.1-sol', pinned: false, alias: null, showInAll: true }]
        const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
        onTestFinished(() => scroll.mockRestore())
        const history = createMemoryHistory({ initialEntries: ['/sessions', '/sessions/new?directory=seed'] })
        const root = createRootRoute()
        const route = createRoute({
            getParentRoute: () => root, path: '/sessions/new',
            component: function CreatePage() {
                const goBack = useAppGoBack()
                return <ManagerNavigation>
                    <button onClick={goBack}>Back</button>
                    <SessionComposer api={api} machines={[machine]} initialMachineId={machine.id}
                        initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={vi.fn()} />
                </ManagerNavigation>
            },
        })
        const router = createRouter({ routeTree: root.addChildren([route]), history })
        render(<RouterProvider router={router} />)
        await screen.findByRole('button', { name: 'Manage models' })
        const group = () => screen.getByRole('textbox', { name: /^groups\.name/ })
        const prompt = () => screen.getByRole('textbox', { name: 'newSession.initialPrompt' })
        const directory = () => screen.getByRole('textbox', { name: 'newSession.directory' })
        const button = (name: string) => screen.getByRole('button', { name })
        fireEvent.change(group(), { target: { value: 'Compare' } })
        fireEvent.change(prompt(), { target: { value: 'Review the diff' } })
        fireEvent.change(directory(), { target: { value: 'C:\\work' } })
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        fireEvent.click(button('GPT-6.1 Sol'))
        fireEvent.click(button('High'))
        fireEvent.click(button('misc.fastModeStandard'))
        fireEvent.click(button('Manage'))
        await screen.findByRole('textbox', { name: 'Search models' })
        if (manager === 'projects') {
            fireEvent.click(screen.getByRole('tab', { name: 'newSession.projects.title' }))
            await screen.findByRole('region', { name: 'newSession.projects.all' })
        } else {
            const alias = screen.getByRole('textbox', { name: 'Alias for GPT-6.1 Sol' })
            fireEvent.change(alias, { target: { value: 'Review model' } })
            fireEvent.blur(alias)
            await waitFor(() => expect(mocks.saveModelPreference).toHaveBeenCalled())
            fireEvent.click(screen.getByRole('radio', { name: 'Antigravity' }))
            expect(screen.getByRole('radio', { name: 'Antigravity' })).toBeChecked()
        }
        expect(screen.queryByRole('textbox', { name: 'newSession.initialPrompt' })).toBeNull()
        if (back === 'header') fireEvent.click(button('Back'))
        else act(() => history.back())
        await waitFor(() => expect(group()).toHaveValue('Compare'))
        expect(history.location.href).toBe('/sessions/new?directory=seed')
        expect(prompt()).toHaveValue('Review the diff')
        expect(directory()).toHaveValue('C:\\work')
        expect(screen.getByRole('radio', { name: 'Codex' })).toBeChecked()
        for (const name of [manager === 'models' ? 'Review model' : 'GPT-6.1 Sol', 'High', 'misc.fastModeStandard']) {
            expect(button(name)).toHaveAttribute('aria-pressed', 'true')
        }
    })

    it('switches mobile management tabs and closes back to the group draft', async () => {
        mocks.narrowViewport = true
        render(<NewSession api={api} machines={[machine]} initialMachineId={machine.id} initialDirectory="C:\repo"
            onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        const group = screen.getByRole('textbox', { name: /^groups\.name/ })
        fireEvent.change(group, { target: { value: 'Compare' } })
        await screen.findByRole('button', { name: 'Manage models' })
        fireEvent.click(screen.getByRole('button', { name: 'Manage' }))
        const models = screen.getByRole('tab', { name: 'newSession.models.title', selected: true })
        expect(screen.getByRole('textbox', { name: 'Search models' })).toBeVisible()
        fireEvent.click(screen.getByRole('tab', { name: 'newSession.projects.title' }))
        expect(screen.getByRole('tabpanel', { name: 'newSession.projects.title' })).toBeVisible()
        expect(screen.getByRole('region', { name: 'newSession.projects.all' })).toBeVisible()
        fireEvent.keyDown(screen.getByRole('tab', { selected: true }), { key: 'ArrowLeft' })
        expect(models).toHaveFocus()
        fireEvent.click(screen.getByRole('button', { name: 'button.close' }))
        expect(screen.queryByRole('tablist')).toBeNull()
        expect(screen.getByRole('textbox', { name: /^groups\.name/ })).toHaveValue('Compare')
    })

    it('finishes naming a group after adding chats and keeps the first chat model and Fast setting', async () => {
        const launch = vi.fn().mockResolvedValue({ state: 'succeeded', sessionId: 'started' })
        const { createGroup } = await renderComposer(launch)
        fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeFast' }))
        expect(screen.getByTestId('create')).toBeEnabled()
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        fireEvent.change(screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ }), { target: { value: 'Compare' } })
        const first = screen.getAllByRole('article')[0]
        expect(within(first).getByText('GPT-6.1 Terra Fast')).toBeVisible()
        const summary = within(first).getByRole('button', { expanded: false })
        expect(within(summary).getByText('Codex', { exact: true })).toBeVisible()
        expect(within(first).getByText('C:\\repo', { exact: true })).toBeVisible()
        await waitFor(() => expect(screen.getByRole('button', { name: 'batch.launchCount' })).toBeEnabled())
        expect(createGroup).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole('button', { name: 'batch.launchCount' }))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(2))
        expect(createGroup).toHaveBeenCalledWith('Compare', expect.any(String))
        expect(launch.mock.calls[0][1]).toMatchObject({ groupId: 'new-group', serviceTier: 'fast', directory: 'C:\\repo' })
        expect(launch.mock.calls[0][1]).toMatchObject({ model: 'gpt-6.1-terra' })
        expect(launch.mock.calls[0][1].modelReasoningEffort).toBeUndefined()
    })

    it('keeps independent model pairs and Speed when duplicating and launching multiple cards', async () => {
        mocks.modelPreferences = [...visibleModels('codex', 'gpt-6.1-terra', 'gpt-6-luna'), ...visibleModels('cursor', 'composer-2.5')]
        mocks.cursorModels = [{ modelId: 'composer-2.5' }]
        mocks.cursorSkus = [{ modelId: 'composer-2.5-fast' }]
        const launch = vi.fn().mockResolvedValue({ state: 'succeeded', sessionId: 'started' })
        await renderComposer(launch)
        fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeFast' }))
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        const second = screen.getAllByRole('article')[1]
        fireEvent.click(await within(second).findByRole('button', { name: 'Composer 2.5' }))
        fireEvent.click(within(second).getByRole('button', { name: 'misc.fastModeFast' }))
        fireEvent.click(within(second).getByRole('radio', { name: 'Cursor' }))
        fireEvent.click(screen.getByRole('button', { name: 'batch.duplicate 2' }))
        const third = screen.getAllByRole('article')[2]
        expect(within(third).getByRole('radio', { name: 'Cursor' })).toBeChecked()
        expect(await within(third).findByRole('button', { name: 'Composer 2.5' })).toHaveAttribute('aria-pressed', 'true')
        expect(within(third).getByRole('button', { name: 'misc.fastModeFast' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(within(third).getByRole('radio', { name: 'newSession.allAgents' }))
        fireEvent.click(within(third).getByRole('button', { name: 'GPT-6 Luna' }))
        expect(within(third).queryByRole('button', { name: 'misc.fastModeFast' })).toBeNull()
        expect(within(third).getByRole('button', { name: /Codex GPT-6 Luna/ })).toBeVisible()
        await waitFor(() => expect(screen.getByRole('button', { name: 'batch.launchCount' })).toBeEnabled())
        fireEvent.click(screen.getByRole('button', { name: 'batch.launchCount' }))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(3))
        expect(launch.mock.calls.map(call => [call[1].agent, call[1].model, call[1].serviceTier])).toEqual([
            ['codex', 'gpt-6.1-terra', 'fast'], ['cursor', 'composer-2.5-fast', undefined], ['codex', 'gpt-6-luna', undefined],
        ])
    })

    it('hides effort in model choices while keeping it in card summaries, duplication and launches', async () => {
        const launch = vi.fn().mockResolvedValue({ state: 'succeeded', sessionId: 'started' })
        await renderComposer(launch)
        const muse = screen.getByRole('button', { name: 'Muse Spark 1.3' })
        expect(muse).not.toHaveTextContent('(Medium)')
        fireEvent.click(muse)
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        const second = screen.getAllByRole('article')[1]
        const argon = await within(second).findByRole('button', { name: 'Gemini 4 Argon' })
        expect(argon).not.toHaveTextContent('(High)')
        fireEvent.click(argon)
        expect(within(screen.getAllByRole('article')[0]).getByText('Muse Spark 1.3 (Medium)')).toBeVisible()
        expect(within(second).getByText('Gemini 4 Argon (High)')).toBeVisible()
        fireEvent.click(screen.getByRole('button', { name: 'batch.duplicate 1' }))
        const duplicate = screen.getAllByRole('article')[2]
        expect(within(duplicate).getByText('Muse Spark 1.3 (Medium)')).toBeVisible()
        expect(await within(duplicate).findByRole('button', { name: 'Muse Spark 1.3' })).toHaveAttribute('aria-pressed', 'true')
        await waitFor(() => expect(screen.getByRole('button', { name: 'batch.launchCount' })).toBeEnabled())
        fireEvent.click(screen.getByRole('button', { name: 'batch.launchCount' }))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(3))
        expect(launch.mock.calls.map(call => [call[1].agent, call[1].model, call[1].modelReasoningEffort])).toEqual([
            ['opencode', 'opencode-go/muse-spark-1.3-contributor', 'medium'],
            ['opencode', 'opencode-go/gemini-4-argon', 'high'],
            ['opencode', 'opencode-go/muse-spark-1.3-contributor', 'medium'],
        ])
    })

    it('launches duplicate settings concurrently with replacement prompts, project overrides and one shared new group; retries only the rejected chat', async () => {
        const commonPrompt = 'Compare the approaches.\n'.repeat(80)
        const ownPrompt = 'Review security only.\n'.repeat(60)
        let resolveFirst!: (result: unknown) => void
        const first = new Promise(resolve => { resolveFirst = resolve })
        const launch = vi.fn().mockImplementationOnce(() => first)
            .mockResolvedValueOnce({ state: 'failed', message: 'Not installed' })
            .mockResolvedValueOnce({ state: 'succeeded', sessionId: 'second-chat' })
        const { createGroup } = await renderComposer(launch)
        expect(screen.queryByRole('textbox', { name: 'batch.commonPrompt' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6 Luna' }))
        fireEvent.change(screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ }), { target: { value: 'Comparison' } })
        fireEvent.click(screen.getByRole('button', { name: 'batch.addAnother' }))
        expect(screen.getByRole('button', { name: /^batch.placement/ })).toHaveTextContent('batch.newGroup')
        expect(screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ })).toHaveValue('Comparison')
        expect(createGroup).not.toHaveBeenCalled()
        fireEvent.change(screen.getByRole('textbox', { name: 'batch.commonPrompt' }), { target: { value: commonPrompt } })
        await removeChat(2)
        fireEvent.click(screen.getByRole('button', { name: 'batch.duplicate 1' }))
        const sharedCard = screen.getAllByRole('article')[0]
        expect(within(sharedCard).queryByText(/Compare the approaches\./)).toBeNull()
        const sharedPreview = within(sharedCard).getByRole('button', { name: 'batch.showSharedPrompt' })
        fireEvent.click(sharedPreview)
        expect(within(sharedCard).getByRole('region', { name: 'batch.showSharedPrompt' }).textContent).toBe(commonPrompt)
        fireEvent.click(sharedPreview)
        expect(within(sharedCard).queryByRole('region', { name: 'batch.showSharedPrompt' })).toBeNull()
        const second = screen.getAllByRole('article')[1]
        expect(await within(second).findByRole('button', { name: 'GPT-6 Luna' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.change(within(second).getByRole('textbox', { name: 'batch.chatPrompt' }), { target: { value: ownPrompt } })
        fireEvent.click(within(second).getByRole('button', { name: 'batch.otherProject' }))
        fireEvent.change(within(second).getByRole('textbox', { name: 'newSession.directory' }), { target: { value: 'C:\\other' } })
        fireEvent.click(within(second).getByRole('button', { expanded: true }))
        expect(within(second).queryByRole('region', { name: 'batch.showCustomPrompt' })).toBeNull()
        const ownPreview = within(second).getByRole('button', { name: 'batch.showCustomPrompt' })
        fireEvent.click(ownPreview)
        expect(within(second).getByRole('region', { name: 'batch.showCustomPrompt' }).textContent).toBe(ownPrompt)
        expect(within(second).queryByText(/Compare the approaches\./)).toBeNull()
        fireEvent.click(ownPreview)
        await waitFor(() => expect(screen.getByRole('button', { name: 'batch.launchCount' })).toBeEnabled())
        fireEvent.click(screen.getByRole('button', { name: 'batch.launchCount' }))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(2))
        expect(createGroup).toHaveBeenCalledTimes(1)
        expect(launch.mock.calls[0]).toEqual(['machine-1', expect.objectContaining({ groupId: 'new-group', model: 'gpt-6-luna', initialPrompt: commonPrompt, directory: 'C:\\repo' })])
        expect(launch.mock.calls[1]).toEqual(['machine-1', expect.objectContaining({ groupId: 'new-group', model: 'gpt-6-luna', initialPrompt: ownPrompt, directory: 'C:\\other' })])
        await waitFor(() => expect(within(second).getByRole('button', { name: 'batch.retryChat' })).toBeEnabled())
        fireEvent.click(within(second).getByRole('button', { name: 'batch.retryChat' }))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(3))
        expect(launch.mock.calls[2][1]).toEqual({ ...launch.mock.calls[1][1], requestId: expect.any(String) })
        expect(launch.mock.calls[2][1].requestId).not.toBe(launch.mock.calls[1][1].requestId)
        await act(async () => resolveFirst({ state: 'succeeded', sessionId: 'first-chat' }))
        await waitFor(() => expect(screen.getAllByText('batch.succeeded')).toHaveLength(2))
        expect(loadPreferredLaunchSettings('machine-1', 'codex')).toBeNull()
        expect(mocks.sendMessage).not.toHaveBeenCalled()
    })

    it('checks an unknown launch with its original request and restores the result after remount', async () => {
        mocks.claudeModels = [{ value: 'opus', displayName: 'Opus' }]
        mocks.modelPreferences.push(...visibleModels('claude', 'opus'))
        const launch = vi.fn().mockRejectedValueOnce(new Error('Response lost'))
            .mockResolvedValueOnce({ state: 'succeeded', sessionId: 'late-chat' })
        const view = await renderComposer(launch, { groupId: 'existing-group', initialAgent: 'claude' })
        await enterBatchWithOneChat()
        await waitFor(() => expect(screen.getByRole('button', { name: 'batch.launchOne' })).toBeEnabled())
        fireEvent.click(screen.getByRole('button', { name: 'batch.launchOne' }))
        await waitFor(() => expect(screen.getByText('batch.indeterminate')).toBeVisible())
        expect(launch.mock.calls[0][1]).toMatchObject({ groupId: 'existing-group', agent: 'claude', model: 'opus', initialPrompt: '' })
        view.unmount()
        await renderComposer(launch, { groupId: 'existing-group' })
        expect(screen.queryByRole('button', { name: 'batch.retryChat' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'batch.checkResult' }))
        await waitFor(() => expect(screen.getByText('batch.succeeded')).toBeVisible())
        expect(launch.mock.calls[1]).toEqual(launch.mock.calls[0])
        expect(mocks.sendMessage).not.toHaveBeenCalled()
    })

    it('uses the common prompt when the individual prompt is empty and permits an empty regular chat', async () => {
        const launch = vi.fn().mockResolvedValue({ state: 'succeeded', sessionId: 'chat' })
        const view = await renderComposer(launch)
        await enterBatchWithOneChat()
        fireEvent.change(screen.getByRole('textbox', { name: 'batch.commonPrompt' }), { target: { value: 'Common task' } })
        fireEvent.change(screen.getByRole('textbox', { name: 'batch.chatPrompt' }), { target: { value: '   ' } })
        await selectPlacement('new')
        expect(screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ })).toHaveValue('')
        await waitFor(() => expect(screen.getByRole('button', { name: 'batch.launchOne' })).toBeEnabled())
        fireEvent.click(screen.getByRole('button', { name: 'batch.launchOne' }))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(1))
        expect(launch.mock.calls[0][1]).toMatchObject({ initialPrompt: 'Common task', groupId: undefined })
        view.unmount()
        sessionStorage.clear()
        await renderComposer(launch)
        await enterBatchWithOneChat()
        await waitFor(() => expect(screen.getByRole('button', { name: 'batch.launchOne' })).toBeEnabled())
        fireEvent.click(screen.getByRole('button', { name: 'batch.launchOne' }))
        await waitFor(() => expect(launch).toHaveBeenCalledTimes(2))
        expect(launch.mock.calls[1][1]).toMatchObject({ initialPrompt: '', groupId: undefined })
    })

    it('uses the managed default and keeps a manual choice while preferences load', async () => {
        mocks.projectsLoading = true
        mocks.projectPreferences = [{ machineId: 'machine-1', path: '/code/hapi', alias: 'HAPI', section: 'auto', priority: false, isDefault: true }]
        const view = render(<NewSession api={api} machines={[machine]} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.change(screen.getByRole('textbox', { name: 'newSession.directory' }), { target: { value: '/code/manual' } })
        mocks.projectsLoading = false
        view.rerender(<NewSession api={api} machines={[machine]} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        expect(screen.getByRole('textbox', { name: 'newSession.directory' })).toHaveValue('/code/manual')
        view.unmount()
        render(<NewSession api={api} machines={[machine]} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByRole('textbox', { name: 'newSession.directory' })).toHaveValue('/code/hapi'))
    })

    it('keeps form text when choosing a folder on another machine', () => {
        const props = { api, machines: [machine, secondMachine], onSuccess: mocks.onSuccess, onCancel: () => {}, onStartChat: vi.fn() }
        const view = render(<NewSession {...props} initialMachineId={machine.id} initialDirectory="C:\repo" onChooseFolder={vi.fn()} />)
        const groupName = /^groups\.name(?: |$)/
        fireEvent.change(screen.getByRole('textbox', { name: groupName }), { target: { value: 'Review' } })
        fireEvent.change(screen.getByRole('textbox', { name: 'newSession.initialPrompt' }), { target: { value: 'Inspect the project' } })
        fireEvent.click(screen.getByRole('button', { name: 'newSession.browse' }))
        view.unmount()

        render(<NewSession {...props} initialMachineId={secondMachine.id} initialDirectory="C:\new-repo" returnedFromFolderBrowser />)
        expect(screen.getByRole('textbox', { name: groupName })).toHaveValue('Review')
        expect(screen.getByRole('textbox', { name: 'newSession.initialPrompt' })).toHaveValue('Inspect the project')
        expect(screen.getByRole('textbox', { name: 'newSession.directory' })).toHaveValue('C:\\new-repo')
    })

    it('creates an optional named group and reuses its request after a failed launch', async () => {
        const createGroup = vi.fn(async () => ({ group: { id: 'created-group', name: 'HAPI' } }))
        mocks.spawnSession.mockRejectedValueOnce(new Error('Runner unavailable')).mockResolvedValueOnce({ type: 'success', sessionId: 'new-chat' })
        render(<NewSession api={{ ...api, createGroup } as unknown as ApiClient} machines={[machine]} initialMachineId="machine-1" initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ })).toHaveValue('')
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.change(screen.getByRole('textbox', { name: /^groups\.name(?: |$)/ }), { target: { value: '  HAPI  ' } })
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledTimes(1))
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('new-chat', true))
        expect(createGroup).toHaveBeenCalledTimes(2)
        expect(createGroup.mock.calls[0]).toEqual(['HAPI', expect.any(String)])
        expect(createGroup.mock.calls[1]).toEqual(createGroup.mock.calls[0])
        expect(mocks.spawnSession).toHaveBeenLastCalledWith(expect.objectContaining({ groupId: 'created-group' }))
    })

    it('uses the group agent instead of global preferences, allows changing it and retains group membership', async () => {
        savePreferredAgent('claude')
        saveNewSessionFormDraft({
            agent: 'cursor', model: 'auto', cursorSelectedBase: 'auto', machineId: 'machine-1',
            effort: 'auto', modelReasoningEffort: 'default', serviceTier: 'standard', collaborationMode: 'default',
            copilotAgentMode: 'interactive', yoloMode: false, nativePermissionMode: 'default',
            grokPermissionMode: 'default', sessionType: 'simple', worktreeName: '',
        })
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'group-chat' })
        render(<NewSession api={api} machines={[machine]} groupId="group" groupName="HAPI" initialAgent="codex" initialMachineId="machine-1" initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.getByRole('radio', { name: 'newSession.allAgents' })).toBeChecked()
        expect(screen.queryByRole('checkbox', { name: 'groups.createWithChat' })).toBeNull()
        fireEvent.click(screen.getByRole('radio', { name: 'Claude' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ groupId: 'group', agent: 'claude', directory: 'C:\\repo' })))
    })

    it('launches the first visible group shortcut with its own effort and speed instead of hidden Terra', async () => {
        mocks.modelPreferences = [
            { agent: 'codex', modelId: 'gpt-6.1-terra', hidden: true, pinned: false, showInAll: true, alias: null, reasoningEffort: 'medium' },
            { agent: 'codex', modelId: 'gpt-6-sol', pinned: true, showInAll: true, alias: 'Sol', reasoningEffort: 'high', speed: 'standard' },
        ]
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'group-chat' })
        render(<NewSession api={api} machines={[machine]} groupId="group" initialAgent="codex" initialMachineId={machine.id}
            initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)

        await screen.findByRole('button', { name: 'Sol', pressed: true })
        expect(screen.getByRole('radio', { name: 'newSession.allAgents' })).toBeChecked()
        expect(screen.getByRole('button', { name: 'High', pressed: true })).toBeVisible()
        expect(screen.getByRole('button', { name: 'misc.fastModeStandard', pressed: true })).toBeVisible()
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            groupId: 'group', agent: 'codex', model: 'gpt-6-sol', modelReasoningEffort: 'high', serviceTier: 'standard',
        })))
    })

    it('waits for the group agent catalog, then respects model clicks and filter changes in the launch', async () => {
        mocks.claudeLoading = true
        mocks.modelPreferences = [
            ...visibleModels('codex', 'gpt-6-sol', 'gpt-6.1-sol'),
            { agent: 'claude', modelId: 'opus', pinned: true, showInAll: true, alias: 'Opus', reasoningEffort: 'medium' },
            { agent: 'opencode', modelId: 'opencode-go/deepseek-v4.1-flash', pinned: true, showInAll: true, alias: 'DeepSeek', reasoningEffort: 'max' },
        ]
        mocks.opencodeVariants = { 'opencode-go/deepseek-v4.1-flash': ['low', 'max'] }
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'group-chat' })
        const form = () => <NewSession api={api} machines={[machine]} groupId="group" initialAgent="claude"
            initialMachineId={machine.id} initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />
        const view = render(form())
        const selected = (name: string) => expect(screen.getByRole('button', { name, pressed: true })).toBeVisible()
        const filter = (name: string) => fireEvent.click(screen.getByRole('radio', { name }))
        await screen.findByRole('button', { name: 'GPT-6 Sol' })
        expect(screen.getByTestId('create')).toBeDisabled()
        mocks.claudeLoading = false
        mocks.claudeModels = [{ value: 'opus', displayName: 'Opus', effortLevels: ['low', 'medium'] }]
        view.rerender(form())
        selected('Opus')
        selected('Medium')
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6 Sol' }))
        selected('GPT-6 Sol')
        selected('misc.fastModeFast')
        filter('Codex')
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6.1 Sol' }))
        selected('GPT-6.1 Sol')
        fireEvent.click(screen.getByRole('button', { name: 'Low' }))
        filter('OpenCode')
        selected('DeepSeek')
        selected('Max')
        expect(screen.queryByRole('group', { name: 'newSession.speed' })).toBeNull()
        filter('newSession.allAgents')
        selected('DeepSeek')
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            groupId: 'group', agent: 'opencode', model: 'opencode-go/deepseek-v4.1-flash',
            modelReasoningEffort: 'max', effort: undefined, serviceTier: undefined,
        })))
    })

    it('falls back to All agents when the group agent has no shortcuts and waits for a new Cursor selection', async () => {
        mocks.modelPreferences = [...visibleModels('codex', 'gpt-6-sol'), ...visibleModels('cursor', 'composer-2.5')]
        mocks.cursorModelsLoading = true
        const form = () => <NewSession api={api} machines={[machine]} groupId="group" initialAgent="claude"
            initialMachineId={machine.id} initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />
        const view = render(form())
        await screen.findByRole('button', { name: 'GPT-6 Sol', pressed: true })
        fireEvent.click(screen.getByRole('radio', { name: 'Cursor' }))
        expect(screen.getByTestId('create')).toBeDisabled()
        mocks.cursorModelsLoading = false
        mocks.cursorModels = [{ modelId: 'composer-2.5' }]
        view.rerender(form())
        expect(screen.getByRole('button', { name: 'Composer 2.5', pressed: true })).toBeVisible()
        expect(screen.getByTestId('create')).toBeEnabled()
        fireEvent.click(screen.getByRole('radio', { name: 'Claude' }))
        fireEvent.click(screen.getByRole('radio', { name: 'newSession.allAgents' }))
        expect(screen.getByRole('button', { name: 'GPT-6 Sol', pressed: true })).toBeVisible()
    })

    it('falls back to an available group agent with an explanation', async () => {
        mocks.availableAgents = mocks.availableAgents.filter(entry => entry.agent !== 'claude')
        render(<NewSession api={api} machines={[machine]} groupId="group" initialAgent="claude" initialMachineId="machine-1" initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByRole('radio', { name: 'newSession.allAgents' })).toBeChecked())
        expect(screen.getByRole('status')).toHaveTextContent('groups.defaultsUnavailable')
        expect(screen.getByTestId('create')).toBeEnabled()
    })

    it('hides unavailable Agents and falls back to the first available Agent', async () => {
        savePreferredAgent('claude')
        mocks.availableAgents.splice(
            0,
            mocks.availableAgents.length,
            { agent: 'codex', available: true, defaultModelName: undefined }
        )

        render(
            <NewSession initialAgent="claude"
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        await waitFor(() => expect(screen.getByDisplayValue('all')).toBeChecked())
        expect(screen.queryByDisplayValue('claude')).not.toBeInTheDocument()
    })

    it('does not claim Agents are missing when no machine is connected', () => {
        render(
            <NewSession
                api={api}
                machines={[]}
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )

        expect(screen.queryByText('newSession.noAvailableAgents')).not.toBeInTheDocument()
    })

    it('claims Agents are missing only after inspecting a connected machine', () => {
        mocks.availableAgents.splice(0, mocks.availableAgents.length)

        render(
            <NewSession
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )

        expect(screen.getByText('newSession.noAvailableAgents')).toBeInTheDocument()
    })

    it('refuses a directory rejected by workspace-root validation', async () => {
        mocks.checkPathsExists.mockImplementation(async ([path]: string[]) => ({
            exists: { [path]: false },
            outsideWorkspaceRoots: [path]
        }))
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'unexpected' })

        render(
            <NewSession
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))

        await waitFor(() => expect(screen.getByText('newSession.directoryOutsideWorkspaceRoots')).toBeInTheDocument())
        expect(mocks.spawnSession).not.toHaveBeenCalled()
    })

    it('ignores a saved Codex model and agent-wide effort', async () => {
        savePreferredLaunchSettings('machine-1', 'codex', {
            model: 'gpt-5.6-sol',
            cursorSelectedBase: 'auto',
            effort: 'auto',
            modelReasoningEffort: 'high',
            permissionMode: 'safe-yolo'
        })

        render(
            <NewSession
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'GPT-6.1 Terra' })).toHaveAttribute('aria-pressed', 'true')
            expect(within(screen.getByRole('group', { name: 'newSession.effort' })).getByRole('button', { pressed: true })).toHaveTextContent('Low')
        })
    })

    it.each(['grok', 'kimi', 'pi'] as const)('names the %s native default without pinning it at launch', async (agent) => {
        savePreferredAgent(agent)
        if (agent === 'grok') {
            mocks.grokModels = [{ modelId: 'native-default', name: 'Native model' }]
            mocks.grokCurrentModelId = 'native-default'
        } else if (agent === 'kimi') {
            mocks.kimiModels = [{ modelId: 'native-default', name: 'Native model' }]
            mocks.kimiCurrentModelId = 'native-default'
        } else {
            mocks.piModels = [{ modelId: 'native-default', name: 'Native model', provider: 'local' }]
            mocks.piCurrentModelId = 'local/native-default'
        }
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'native-session' })
        render(<NewSession initialAgent={agent} api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.getByTestId('model-options').textContent).toBe('Native model')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent, model: undefined })))
    })

    it('keeps the restored GLM draft after model preferences load', async () => {
        setClaudeGlmBranded(true)
        mocks.claudeModels = [discoveredGlm]
        mocks.modelPreferences = [{ agent: 'claude', modelId: 'glm-5.3', showInAll: true, pinned: true, alias: null }]
        saveNewSessionFormDraft({
            agent: 'claude', model: 'glm-5.3', cursorSelectedBase: 'auto', machineId: 'machine-1',
            effort: 'auto', modelReasoningEffort: 'default', serviceTier: 'standard', collaborationMode: 'default',
            copilotAgentMode: 'interactive', yoloMode: false, nativePermissionMode: 'bypassPermissions',
            grokPermissionMode: 'default', sessionType: 'simple', worktreeName: ''
        })
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'glm-session' })
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await waitFor(() => expect(screen.getByRole('button', { name: 'GLM 5.3' })).toHaveAttribute('aria-pressed', 'true'))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'claude', model: 'glm-5.3' })))
        setClaudeGlmBranded(false)
    })

    it('does not attribute the previous GLM model to Codex while its catalog is loading', async () => {
        setClaudeGlmBranded(true)
        mocks.claudeModels = [discoveredGlm]
        mocks.modelPreferences = [
            ...visibleModels('codex', 'gpt-6.1-terra'),
            { agent: 'claude', modelId: 'glm-5.3', showInAll: true, pinned: true, alias: null },
            { agent: 'codex', modelId: 'gpt-6-luna', pinned: false, hidden: true, alias: null },
            { agent: 'codex', modelId: 'gpt-6-sol', pinned: false, hidden: true, alias: null }
        ]
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'GLM 5.3' }))
        mocks.codexModelsLoading = true
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        fireEvent.click(screen.getByRole('radio', { name: 'newSession.allAgents' }))
        expect(screen.queryByRole('button', { name: 'glm-5.3', description: 'Codex' })).toBeNull()
        expect(screen.getByRole('button', { name: 'GPT-6.1 Terra' })).toHaveAttribute('aria-pressed', 'true')
        setClaudeGlmBranded(false)
    })

    it('keeps the selected Codex model when its catalog fails after switching from GLM', async () => {
        setClaudeGlmBranded(true)
        mocks.claudeModels = [discoveredGlm]
        mocks.modelPreferences = [{ agent: 'claude', modelId: 'glm-5.3', showInAll: true, pinned: true, alias: null }]
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'codex-session' })
        const view = render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'GLM 5.3' }))
        mocks.codexModelsLoading = true
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        mocks.codexModelsLoading = false
        mocks.codexModelsError = 'Catalog unavailable'
        view.rerender(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', model: 'gpt-6.1-terra' })))
        setClaudeGlmBranded(false)
    })

    it('keeps the last model selected when agent switches are batched', async () => {
        mocks.modelPreferences.push(...visibleModels('claude', 'glm-5.3'))
        setClaudeGlmBranded(true)
        mocks.claudeModels = [discoveredGlm]
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'codex-session' })
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        act(() => {
            fireEvent.click(screen.getByRole('button', { name: 'GLM 5.3' }))
            fireEvent.click(screen.getByRole('button', { name: 'GPT-6.1 Sol' }))
        })
        expect(screen.getByRole('button', { name: 'GPT-6.1 Sol' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', model: 'gpt-6.1-sol' })))
        setClaudeGlmBranded(false)
    })

    it('switches from GLM to Codex without carrying the GLM model into the selection or launch', async () => {
        setClaudeGlmBranded(true)
        mocks.claudeModels = [discoveredGlm]
        mocks.modelPreferences = [
            { agent: 'claude', modelId: 'glm-5.3', showInAll: true, pinned: true, alias: null },
            { agent: 'claude', modelId: 'auto', pinned: true, alias: null, showInAll: false },
            { agent: 'codex', modelId: 'gpt-6-luna', pinned: false, hidden: true, alias: null },
            { agent: 'codex', modelId: 'gpt-6-sol', pinned: false, hidden: true, alias: null },
            { agent: 'codex', modelId: 'gpt-6.1-sol', showInAll: true, pinned: false, alias: null },
            { agent: 'codex', modelId: 'gpt-6.1-terra', pinned: false, alias: null, showInAll: true }
        ]
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'codex-session' })
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        act(() => {
            fireEvent.click(screen.getByRole('button', { name: 'GLM 5.3' }))
            fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        })
        fireEvent.click(screen.getByRole('radio', { name: 'newSession.allAgents' }))
        expect(screen.queryByRole('button', { name: 'glm-5.3', description: 'Codex' })).toBeNull()
        expect(screen.getByRole('button', { name: 'GPT-6.1 Terra' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', model: 'gpt-6.1-terra' })))
        setClaudeGlmBranded(false)
    })

    it('drags agent chips directly without switching filters or editing models', async () => {
        mocks.availableAgents = mocks.availableAgents.filter(row => ['codex', 'claude', 'cursor'].includes(row.agent))
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        fireEvent.click(await screen.findByRole('button', { name: 'Manage models' }))
        const picker = within(screen.getByRole('group', { name: 'newSession.agent' }))
        fireEvent.click(picker.getByRole('radio', { name: 'Claude' }))
        const cursor = picker.getByRole('radio', { name: 'Cursor' }).closest('label')!
        const codex = picker.getByRole('radio', { name: 'Codex' }).closest('label')!
        cursor.setPointerCapture = vi.fn()
        vi.spyOn(codex, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 80, 32))
        const pointer = (type: string, x: number) => fireEvent(cursor, Object.assign(
            new MouseEvent(type, { bubbles: true, clientX: x, clientY: 20 }), { pointerId: 1, isPrimary: true }
        ))
        pointer('pointerdown', 210)
        pointer('pointermove', 208)
        expect(cursor).not.toHaveAttribute('data-dragging')
        pointer('pointermove', 50)
        expect(codex).toHaveAttribute('data-target')
        pointer('pointercancel', 50)
        expect(mocks.reorderAgents).not.toHaveBeenCalled()
        expect(codex).not.toHaveAttribute('data-target')
        pointer('pointerdown', 210)
        pointer('pointermove', 50)
        pointer('pointerup', 50)
        fireEvent.click(cursor, { detail: 1 })
        await waitFor(() => expect(mocks.reorderAgents).toHaveBeenCalledWith(['cursor', 'codex', 'claude']))
        expect(picker.getByRole('radio', { name: 'Claude' })).toBeChecked()
        expect(picker.getAllByRole('radio').map(input => input.getAttribute('value'))).toEqual(['all', 'cursor', 'codex', 'claude'])
        expect(mocks.reorderModelPreferences).not.toHaveBeenCalled()
        expect(mocks.saveModelPreference).not.toHaveBeenCalled()
    })

    it('only moves enabled shortcuts in All agents and never pins catalog rows when sorting', async () => {
        mocks.claudeModels = ['opus', 'sonnet', 'haiku', 'fable'].map(value => ({ value, displayName: value }))
        mocks.modelPreferences = [
            { agent: 'claude', modelId: 'opus', pinned: true, showInAll: true, alias: null },
            { agent: 'claude', modelId: 'sonnet', pinned: true, showInAll: false, alias: null },
            { agent: 'claude', modelId: 'haiku', pinned: false, showInAll: false, alias: 'Fast' },
            ...visibleModels('claude', 'fable')
        ]
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        fireEvent.click(await screen.findByRole('button', { name: 'Manage models' }))
        const group = within(screen.getByRole('region', { name: 'Claude' }))
        expect(group.queryByRole('button', { name: /^(Remove|Add) / })).toBeNull()
        expect(group.queryByRole('button', { name: /Move (haiku|sonnet)/i })).toBeNull()
        expect(group.getByRole('checkbox', { name: /Show haiku.*in All agents/i })).not.toBeChecked()
        fireEvent.click(group.getByRole('button', { name: /Move opus.*down/i }))
        await waitFor(() => expect(mocks.reorderModelPreferences).toHaveBeenCalledWith('claude', ['fable', 'sonnet', 'opus']))
        fireEvent.click(screen.getByRole('radio', { name: 'Claude' }))
        expect(screen.getByRole('button', { name: /Add haiku/i })).toBeVisible()
        expect(screen.getByRole('button', { name: /Remove sonnet/i })).toBeVisible()
        expect(screen.queryByRole('button', { name: /Remove haiku/i })).toBeNull()
    })

    it('moves an entire agent in Manage models and restores its first visible model on a new form', async () => {
        mocks.availableAgents = mocks.availableAgents.filter(row => ['codex', 'claude', 'cursor'].includes(row.agent))
        mocks.claudeModels = [{ value: 'opus', displayName: 'Opus', effortLevels: ['low', 'high'] }]
        mocks.modelPreferences = [
            { agent: 'claude', modelId: 'auto', pinned: true, alias: null, showInAll: false },
            { agent: 'claude', modelId: 'opus', showInAll: true, pinned: false, alias: null, reasoningEffort: 'high' }
        ]
        const form = <NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />
        const view = render(form)
        fireEvent.click(await screen.findByRole('button', { name: 'Manage models' }))
        expect(screen.getByRole('button', { name: 'Move Codex up' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Move Cursor down' })).toBeDisabled()
        fireEvent.click(screen.getByRole('button', { name: 'Move Claude up' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'Move Claude up' })).toBeDisabled())
        expect(mocks.reorderAgents).toHaveBeenCalledWith(['claude', 'codex', 'cursor'])
        expect(mocks.reorderModelPreferences).not.toHaveBeenCalled()
        expect(screen.getAllByRole('heading', { level: 3 })[0]).toHaveTextContent('Claude')
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        const radios = screen.getAllByRole('radio').map(input => input.getAttribute('value'))
        expect(radios.slice(0, 4)).toEqual(['all', 'claude', 'codex', 'cursor'])
        expect(within(screen.getByRole('region', { name: 'newSession.model' })).getAllByRole('button')[0]).toHaveAccessibleName('Opus')
        view.unmount()

        mocks.claudeModels = []
        mocks.claudeLoading = true
        const reopened = render(form)
        await screen.findByRole('button', { name: 'Manage models' })
        expect(screen.getByTestId('create')).toBeDisabled()
        mocks.claudeModels = [{ value: 'opus', displayName: 'Opus', effortLevels: ['low', 'high'] }]
        mocks.claudeLoading = false
        reopened.rerender(<NewSession {...form.props} />)
        await waitFor(() => expect(screen.getByRole('button', { name: 'Opus' })).toHaveAttribute('aria-pressed', 'true'))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'claude', model: 'opus', effort: 'high' })))
    })

    it('keeps the previous agent order on save failure and hides agent moves during search', async () => {
        mocks.reorderAgents.mockRejectedValueOnce(new Error('offline'))
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        fireEvent.click(await screen.findByRole('button', { name: 'Manage models' }))
        fireEvent.click(screen.getByRole('button', { name: 'Move Codex down' }))
        expect(await screen.findByRole('alert')).toHaveTextContent('newSession.models.saveFailed')
        expect(screen.getByRole('button', { name: 'Move Codex up' })).toBeDisabled()
        fireEvent.change(screen.getByRole('textbox', { name: 'Search models' }), { target: { value: 'Terra' } })
        expect(screen.queryByRole('button', { name: 'Move Codex down' })).toBeNull()
    })

    it('uses configured agent order, visibility and first model with its saved speed', async () => {
        setClaudeGlmBranded(true)
        mocks.claudeModels = [discoveredGlm]
        mocks.modelPreferences = [
            { agent: 'claude', modelId: 'glm-5.3', showInAll: true, pinned: true, alias: null },
            { agent: 'codex', modelId: 'gpt-6.1-sol', showInAll: true, pinned: true, alias: null, speed: 'standard' },
            { agent: 'codex', modelId: 'gpt-6.1-terra', pinned: true, alias: null, showInAll: false }
        ]
        savePreferredAgent('claude')
        savePreferredLaunchSettings('machine-1', 'codex', { model: 'gpt-6.1-terra', cursorSelectedBase: 'auto', effort: 'auto', modelReasoningEffort: 'default', serviceTier: 'fast' })
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByRole('button', { name: 'GPT-6.1 Sol' })).toHaveAttribute('aria-pressed', 'true'))
        const buttons = within(screen.getByRole('region', { name: 'newSession.model' })).getAllByRole('button')
        expect(buttons[0]).toHaveAttribute('aria-label', 'GPT-6.1 Sol')
        expect(screen.queryByRole('button', { name: 'GPT-6.1 Terra' })).toBeNull()
        expect(buttons.findIndex(button => button.getAttribute('aria-label') === 'GLM 5.3')).toBeGreaterThan(0)
        expect(screen.getByRole('button', { name: 'misc.fastModeStandard' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', model: 'gpt-6.1-sol', serviceTier: 'standard' })))
        setClaudeGlmBranded(false)
    })

    it('applies Cursor speed separately for each chosen model', async () => {
        mocks.cursorModels = [{ modelId: 'composer-2.5' }, { modelId: 'grok-4.7' }]
        mocks.cursorSkus = [{ modelId: 'composer-2.5-fast' }, { modelId: 'grok-4.7-xhigh' }, { modelId: 'grok-4.7-xhigh-fast' }]
        mocks.modelPreferences = [
            { agent: 'cursor', modelId: 'composer-2.5', showInAll: true, pinned: true, alias: null, speed: 'fast' },
            { agent: 'cursor', modelId: 'grok-4.7', showInAll: true, pinned: true, alias: null, speed: 'standard' }
        ]
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByRole('button', { name: 'Composer 2.5' })).toBeVisible())
        fireEvent.click(screen.getByRole('button', { name: 'Composer 2.5' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'misc.fastModeFast' })).toHaveAttribute('aria-pressed', 'true'))
        fireEvent.click(screen.getByRole('button', { name: 'Grok 4.7' }))
        fireEvent.click(screen.getByRole('button', { name: 'XHigh' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'misc.fastModeStandard' })).toHaveAttribute('aria-pressed', 'true'))
        fireEvent.click(screen.getByRole('button', { name: 'Composer 2.5' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'misc.fastModeFast' })).toHaveAttribute('aria-pressed', 'true'))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'cursor', model: 'composer-2.5-fast' })))
    })

    it('saves speed and All agents visibility independently in Manage models', async () => {
        mocks.modelPreferences = [{ agent: 'codex', modelId: 'gpt-6.1-terra', pinned: true, alias: null, showInAll: true }]
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        fireEvent.change(screen.getByRole('combobox', { name: 'Speed for GPT-6.1 Terra' }), { target: { value: 'standard' } })
        await waitFor(() => expect(mocks.saveModelPreference).toHaveBeenCalledWith(expect.objectContaining({ speed: 'standard' })))
        fireEvent.click(screen.getByRole('checkbox', { name: 'Show GPT-6.1 Terra in All agents' }))
        await waitFor(() => expect(mocks.saveModelPreference).toHaveBeenLastCalledWith(expect.objectContaining({ modelId: 'gpt-6.1-terra', speed: 'standard', showInAll: false })))
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        expect(screen.getByRole('button', { name: 'misc.fastModeStandard' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByRole('radio', { name: 'newSession.allAgents' }))
        expect(screen.queryByRole('button', { name: 'GPT-6.1 Terra' })).toBeNull()
    })

    it('keeps model management open while switching agents and restores the form when closed', async () => {
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        expect(screen.queryByRole('textbox', { name: 'newSession.directory' })).toBeNull()
        fireEvent.click(screen.getByRole('radio', { name: 'Antigravity' }))
        expect(screen.getByRole('radio', { name: 'Antigravity' })).toBeChecked()
        expect(screen.getByRole('button', { name: 'Hide models' })).toBeVisible()
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        expect(screen.getByTestId('create')).toBeInTheDocument()
    })

    it('edits configured models across All agents and exposes additions only for a specific agent', async () => {
        mocks.agyModels = ['low', 'high'].map(effort => ({
            modelId: `gemini-4-argon-${effort}`, name: `Gemini 4 Argon (${effort})`
        }))
        mocks.modelPreferences = [{
            agent: 'agy', modelId: 'gemini-4-argon', pinned: true, alias: 'Argon work', showInAll: false
        }]
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)

        fireEvent.click(await screen.findByRole('button', { name: 'Manage models' }))
        expect(screen.getByRole('radio', { name: 'newSession.allAgents' })).toBeChecked()
        expect(screen.getByRole('region', { name: 'Codex' })).toBeVisible()
        const agyModels = within(screen.getByRole('region', { name: 'Antigravity' }))
        expect(agyModels.getByRole('textbox', { name: 'Alias for Gemini 4 Argon' })).toHaveValue('Argon work')
        expect(agyModels.getByRole('checkbox', { name: 'Show Gemini 4 Argon in All agents' })).not.toBeChecked()
        expect(screen.queryByRole('combobox', { name: 'Choose a model' })).not.toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /^Add(?: |$)/ })).not.toBeInTheDocument()
        expect(screen.queryByRole('combobox', { name: 'Effort for GPT-5.6 Sol' })).not.toBeInTheDocument()

        fireEvent.change(agyModels.getByRole('combobox', { name: 'Effort for Gemini 4 Argon' }), { target: { value: 'low' } })
        await waitFor(() => expect(mocks.saveModelPreference).toHaveBeenLastCalledWith(expect.objectContaining({
            agent: 'agy', modelId: 'gemini-4-argon', reasoningEffort: 'low', alias: 'Argon work', showInAll: false
        })))

        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        expect(screen.getByRole('combobox', { name: 'Choose a model' })).toBeVisible()
        fireEvent.click(screen.getByRole('radio', { name: 'newSession.allAgents' }))
        expect(screen.getByRole('region', { name: 'Antigravity' })).toBeVisible()
        expect(screen.queryByRole('combobox', { name: 'Choose a model' })).not.toBeInTheDocument()
    })

    it('opens Codex on GPT-6.1 Terra with Fast and orders the three requested badges', async () => {
        mocks.modelPreferences = [
            ...visibleModels('codex', 'gpt-6-luna'),
            { agent: 'codex', modelId: 'gpt-6.1-terra', pinned: false, alias: null, showInAll: true },
            { agent: 'codex', modelId: 'gpt-6-sol', pinned: false, alias: null, showInAll: true },
            { agent: 'codex', modelId: 'gpt-6.1-sol', pinned: false, alias: null, showInAll: true },
        ]
        render(
            <NewSession
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        expect(screen.getByRole('button', { name: 'GPT-6.1 Terra' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('button', { name: 'GPT-6 Sol' })).toHaveAttribute('aria-pressed', 'false')
        expect(screen.getByRole('button', { name: 'GPT-6.1 Sol' })).toHaveAttribute('aria-pressed', 'false')
        expect(within(screen.getByRole('group', { name: 'newSession.effort' })).getByRole('button', { pressed: true })).toHaveTextContent('Low')
        expect(screen.getByRole('button', { name: 'misc.fastModeFast' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('button', { name: 'GPT-6 Luna' })).toHaveAttribute('aria-pressed', 'false')
        expect(screen.queryByRole('button', { name: 'GPT-6 Astra' })).toBeNull()
        expect(screen.queryByTestId('model')).toBeNull()
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        expect(within(screen.getByRole('region', { name: 'newSession.model' })).getAllByRole('button')
            .slice(0, 3).map(button => button.getAttribute('aria-label')))
            .toEqual(['GPT-6.1 Terra', 'GPT-6 Sol', 'GPT-6.1 Sol'])
    })

    it('keeps GPT model names readable before discovery and when Codex supplies only IDs', async () => {
        mocks.useRealCatalogHooks = true
        const catalog = Promise.withResolvers<CodexModelsResponse>()
        const getMachineCodexModels = vi.fn(() => catalog.promise)
        const catalogApi = { ...api, getMachineCodexModels } as unknown as ApiClient
        const client = new QueryClient()
        render(<QueryClientProvider client={client}>
            <NewSession api={catalogApi} machines={[machine]} initialMachineId="machine-1" initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />
        </QueryClientProvider>)

        const terraBadge = () => screen.getByRole('button', { name: 'GPT-6.1 Terra', pressed: true })
        await waitFor(() => expect(getMachineCodexModels).toHaveBeenCalled())
        await waitFor(() => expect(terraBadge()).toBeVisible())

        catalog.resolve({
            success: true,
            models: [
                { id: 'gpt-6.1-terra', displayName: 'gpt-6.1-terra', isDefault: true },
                { id: 'gpt-5.6-sol', displayName: 'gpt-5.6-sol', isDefault: false },
            ]
        })
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        expect(terraBadge()).toBeVisible()
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        expect(screen.getByRole('option', { name: 'GPT-5.6 Sol' })).toHaveValue('gpt-5.6-sol')
    })

    it('omits separators and placeholders for single, identical and missing model names', async () => {
        mocks.codexTerraName = '   '
        mocks.modelPreferences = [...visibleModels('codex', 'custom-id', 'gpt-5.6-sol')]
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        fireEvent.click(await screen.findByRole('button', { name: 'Manage models' }))
        const codex = within(screen.getByRole('region', { name: 'Codex' }))
        expect(codex.getByTitle('gpt-6.1-terra').textContent).toBe('GPT-6.1 Terra')
        expect(codex.getByTitle('gpt-5.6-sol').textContent).toBe('GPT-5.6 Sol')
        expect(codex.getByTitle('gpt-6-sol').textContent).toBe('GPT-6 Sol')
        expect(codex.getByTitle('custom-id').textContent).toBe('custom-id')
        const opencode = within(screen.getByRole('region', { name: 'OpenCode' }))
        expect(opencode.getByTitle(OPENCODE_HARDCODED_MODEL_ID).textContent).toBe('Gemini 4 Argon')
    })

    it('shows both Codex name sources and applies the saved alias by itself', async () => {
        mocks.codexTerraName = 'Catalog Terra'
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.getByRole('button', { name: 'GPT-6.1 Terra' })).toBeVisible()
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        const alias = screen.getByRole('textbox', { name: 'Alias for GPT-6.1 Terra' })
        fireEvent.change(alias, { target: { value: 'My Terra' } })
        fireEvent.blur(alias)
        await waitFor(() => expect(mocks.saveModelPreference).toHaveBeenCalledWith(expect.objectContaining({ alias: 'My Terra' })))
        fireEvent.change(screen.getByRole('textbox', { name: 'Search models' }), { target: { value: 'My Terra' } })
        const catalogName = screen.getByText('Catalog Terra', { exact: true })
        expect(catalogName).toBeVisible()
        expect(catalogName.parentElement).toHaveTextContent('Catalog Terra | GPT-6.1 Terra')
        expect(screen.getByText('GPT-6.1 Terra', { exact: true })).toBeVisible()
        expect(screen.getByRole('textbox', { name: 'Alias for GPT-6.1 Terra' })).toHaveValue('My Terra')
        expect(screen.queryByRole('textbox', { name: 'Alias for GPT-5.6 Sol' })).not.toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'My Terra' })).toBeVisible())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-6.1-terra' })))
    })

    it('pins a discovered Codex model and applies its saved alias without changing the launch id', async () => {
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        const alias = screen.getByRole('textbox', { name: 'Alias for GPT-5.6 Sol' })
        fireEvent.change(alias, { target: { value: 'My Sol' } })
        fireEvent.blur(alias)
        await waitFor(() => expect(mocks.saveModelPreference).toHaveBeenCalledWith({
            agent: 'codex', modelId: 'gpt-5.6-sol', pinned: false, hidden: false, alias: 'My Sol', reasoningEffort: null, speed: null, showInAll: false
        }))
        expect(await screen.findByRole('option', { name: 'My Sol' })).toHaveValue('gpt-5.6-sol')
        fireEvent.click(screen.getByRole('button', { name: 'Add GPT-5.6 Sol' }))
        await waitFor(() => expect(mocks.saveModelPreference).toHaveBeenLastCalledWith(expect.objectContaining({ modelId: 'gpt-5.6-sol', pinned: true })))
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'My Sol' })).toBeInTheDocument())
        expect(within(screen.getByRole('region', { name: 'newSession.model' })).getAllByRole('button')[0]).toHaveAttribute('aria-label', 'My Sol')
        fireEvent.click(screen.getByRole('button', { name: 'My Sol' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-5.6-sol' })))
    })

    it('adds a model by ID, reorders models, and removes the selected one', async () => {
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        fireEvent.change(screen.getByRole('combobox', { name: 'Choose a model' }), { target: { value: '__custom__' } })
        fireEvent.change(screen.getByRole('textbox', { name: 'Model ID' }), { target: { value: 'new-codex-model' } })
        fireEvent.click(screen.getByRole('button', { name: 'Add' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'Remove new-codex-model' })).toBeInTheDocument())
        fireEvent.click(screen.getByRole('button', { name: 'Move GPT-6.1 Terra down' }))
        await waitFor(() => expect(mocks.reorderModelPreferences).toHaveBeenCalled())
        fireEvent.click(screen.getByRole('button', { name: 'Remove GPT-6.1 Terra' }))
        await waitFor(() => expect(screen.queryByRole('button', { name: 'GPT-6.1 Terra' })).toBeNull())
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        fireEvent.click(screen.getByRole('button', { name: 'new-codex-model' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'new-codex-model' })))
    })

    it('adds a discovered model from the dropdown', async () => {
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        fireEvent.change(screen.getByRole('combobox', { name: 'Choose a model' }), { target: { value: 'gpt-5.6-sol' } })
        fireEvent.click(screen.getByRole('button', { name: 'Add' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'Remove GPT-5.6 Sol' })).toBeInTheDocument())
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        expect(screen.getByRole('button', { name: 'GPT-5.6 Sol' })).toBeInTheDocument()
    })

    it('restores the saved effort of the initial Antigravity model', async () => {
        mocks.agyModels = ['low', 'medium', 'high'].map(effort => ({ modelId: `gemini-3.8-flash-${effort}`, name: `Gemini 3.8 Flash (${effort})` }))
        mocks.modelPreferences = [{ agent: 'agy', modelId: 'gemini-3.8-flash', pinned: true, alias: null, reasoningEffort: 'low' }]
        savePreferredAgent('agy')
        render(<NewSession initialAgent="agy" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(within(screen.getByRole('group', { name: 'newSession.effort' })).getByRole('button', { name: 'Low' })).toHaveAttribute('aria-pressed', 'true'))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'agy', model: 'gemini-3.8-flash-low' })))
    })

    it('keeps a removed Antigravity model hidden and selects an available model when reopened', async () => {
        mocks.agyModels = [
            { modelId: 'gemini-3.8-flash-high', name: 'Gemini 3.8 Flash (High)' },
            { modelId: 'gemini-4-argon-high', name: 'Gemini 4 Argon (High)' },
            { modelId: 'gpt-oss-120b-medium', name: 'GPT-OSS 120B (Medium)' }
        ]
        mocks.modelPreferences = [
            { agent: 'agy', modelId: 'gemini-4-argon', pinned: true, alias: null },
            ...visibleModels('agy', 'gemini-3.8-flash')
        ]
        const props = { initialAgent: 'agy' as const, api, machines: [machine], initialMachineId: 'machine-1', initialDirectory: 'C:\\repo', onSuccess: mocks.onSuccess, onCancel: () => {} }
        const view = render(<NewSession {...props} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('radio', { name: 'Antigravity' }))
        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        fireEvent.click(screen.getByRole('button', { name: 'Remove Gemini 3.8 Flash' }))
        await waitFor(() => expect(mocks.modelPreferences.find(row => row.modelId === 'gemini-3.8-flash')?.hidden).toBe(true))
        view.unmount()
        render(<NewSession {...props} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('radio', { name: 'Antigravity' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'Gemini 4 Argon' })).toHaveAttribute('aria-pressed', 'true'))
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Gemini 3.8 Flash' })).not.toBeInTheDocument())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'agy', model: 'gemini-4-argon-high' })))
    })

    it('waits for saved model preferences before offering a launch', async () => {
        let resolvePreferences!: (value: { preferences: typeof mocks.modelPreferences }) => void
        const delayedApi = { ...api, getModelPreferences: () => new Promise<{ preferences: typeof mocks.modelPreferences }>(resolve => { resolvePreferences = resolve }) } as ApiClient
        mocks.agyModels = [{ modelId: 'gemini-4-argon-high', name: 'Gemini 4 Argon (High)' }]
        render(<NewSession initialAgent="agy" api={delayedApi} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        expect(screen.getByTestId('create')).toBeDisabled()
        await act(async () => resolvePreferences({ preferences: [{ agent: 'agy', modelId: 'gemini-3.8-flash', pinned: false, alias: null, hidden: true }] }))
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        expect(screen.queryByRole('button', { name: 'Gemini 3.8 Flash (High)' })).not.toBeInTheDocument()
    })

    it('shows a pinned Antigravity model with its catalog label in All agents when Codex is selected', async () => {
        mocks.agyModels = [{ modelId: 'gemini-4-argon-high', name: 'Gemini 4 Argon (High)' }]
        mocks.modelPreferences = [{ agent: 'agy', modelId: 'gemini-4-argon', pinned: true, alias: null, showInAll: true }]
        render(<NewSession initialAgent="codex" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        expect(await screen.findByRole('button', { name: 'Gemini 4 Argon', description: 'Antigravity' })).toBeVisible()
    })

    it('groups Antigravity Argon variants and launches the selected effort', async () => {
        mocks.agyModels = ['low', 'medium', 'high'].map(effort => ({ modelId: `gemini-4-argon-${effort}`, name: `Gemini 4 Argon (${effort})` }))
        mocks.modelPreferences = [{ agent: 'agy', modelId: 'gemini-4-argon', showInAll: true, pinned: true, alias: 'Argon work', reasoningEffort: 'medium' }]
        savePreferredAgent('agy')
        render(<NewSession initialAgent="agy" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByRole('button', { name: 'Argon work' })).toBeVisible())
        fireEvent.click(screen.getByRole('button', { name: 'Argon work' }))
        const effort = screen.getByRole('group', { name: 'newSession.effort' })
        expect(within(effort).getByRole('button', { name: 'Medium' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(within(effort).getByRole('button', { name: 'Low' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'agy', model: 'gemini-4-argon-low' })))
    })

    it('keeps a new Antigravity catalog model out of shortcuts until added and launches its chosen effort', async () => {
        const props = { api, machines: [machine], initialMachineId: 'machine-1', initialDirectory: 'C:\\repo', onSuccess: mocks.onSuccess, onCancel: () => {} }
        const view = render(<NewSession {...props} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('radio', { name: 'Antigravity' }))
        expect(screen.getByRole('button', { name: /Gemini 3.8 Flash/ })).toHaveAttribute('aria-pressed', 'true')

        mocks.agyModels = ['low', 'high'].map(effort => ({
            modelId: `gemini-4-argon-${effort}`, name: `Gemini 4 Argon (${effort})`
        }))
        view.rerender(<NewSession {...props} />)
        expect(screen.queryByRole('button', { name: 'Gemini 4 Argon' })).not.toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        fireEvent.change(screen.getByRole('combobox', { name: 'Choose a model' }), { target: { value: 'gemini-4-argon' } })
        fireEvent.click(screen.getByRole('button', { name: 'Add' }))
        await screen.findByRole('button', { name: 'Remove Gemini 4 Argon' })
        fireEvent.change(screen.getByRole('combobox', { name: 'Effort for Gemini 4 Argon' }), { target: { value: 'low' } })
        await waitFor(() => expect(mocks.modelPreferences.find(row => row.modelId === 'gemini-4-argon')?.reasoningEffort).toBe('low'))
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        fireEvent.click(screen.getByRole('button', { name: 'Gemini 4 Argon' }))
        expect(within(screen.getByRole('group', { name: 'newSession.effort' })).getByRole('button', { name: 'Low' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'agy', model: 'gemini-4-argon-low' })))
    })

    it('shows the curated models directly, filters them by agent and has no Other menu', async () => {
        mocks.modelPreferences = [...visibleModels('codex', 'gpt-6-luna'), ...visibleModels('claude', 'glm-5.3')]
        setClaudeGlmBranded(true)
        mocks.claudeModels = [discoveredGlm]
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.queryByRole('button', { name: 'newSession.model.loadOptions' })).toBeNull()
        expect(screen.getByRole('button', { name: 'GLM 5.3' })).toBeVisible()
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        expect(screen.queryByRole('button', { name: 'GLM 5.3' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6 Luna' }))
        fireEvent.click(screen.getByRole('radio', { name: 'newSession.allAgents' }))
        expect(screen.getByRole('button', { name: 'GLM 5.3' })).toBeVisible()
        expect(screen.getByRole('button', { name: 'GPT-6 Luna' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.queryByRole('button', { name: 'newSession.model.loadOptions' })).toBeNull()
        setClaudeGlmBranded(false)
    })

    it('hides per-agent models by default until enabled or pinned', async () => {
        mocks.modelPreferences = [
            { agent: 'cursor', modelId: 'composer-2.5', pinned: false, alias: null, showInAll: true },
            { agent: 'cursor', modelId: 'grok-4.7', pinned: true, alias: null, showInAll: false },
        ]
        mocks.cursorModels = [{ modelId: 'composer-2.5' }, { modelId: 'grok-4.7' }, { modelId: 'claude-sonnet-4.5' }]
        mocks.cursorSkus = []
        render(<NewSession initialAgent="cursor" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('radio', { name: 'Cursor' }))
        expect(screen.getByRole('button', { name: 'Composer 2.5' })).toBeVisible()
        expect(screen.getByRole('button', { name: 'Grok 4.7' })).toBeVisible()
        expect(screen.queryByRole('button', { name: 'Claude Sonnet 4.5' })).toBeNull()
    })

    it.each(['Native model', 'MiniMax M3.1-Flash-Preview'])('shows the minimax native default %s without hiding its release status or pinning it at launch', async defaultModelName => {
        savePreferredAgent('minimax')
        mocks.availableAgents.push({ agent: 'minimax', available: true, defaultModelName })
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'native-session' })
        render(<NewSession initialAgent="minimax" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.getByRole('button', { name: defaultModelName })).toBeInTheDocument()
        expect(screen.queryByTestId('model')).toBeNull()
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'minimax', model: undefined })))
    })

    it('uses the new Codex YOLO default independently of another agent legacy value', async () => {
        savePreferredAgent('claude')
        savePreferredYoloMode(true)

        render(
            <NewSession initialAgent="claude"
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        fireEvent.click(screen.getByDisplayValue('codex'))

        expect(screen.queryByText('misc.permissionMode')).toBeNull()
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'permission-session' })
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ permissionMode: 'yolo' })))
    })

    it('migrates a legacy YOLO value when Codex was the preferred agent', async () => {
        savePreferredAgent('codex')
        savePreferredYoloMode(true)

        render(
            <NewSession initialAgent="codex"
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        expect(screen.queryByText('misc.permissionMode')).toBeNull()
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'permission-session' })
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ permissionMode: 'yolo' })))
    })

    it('shows discovered Copilot models for the selected directory', async () => {
        mocks.copilotModels = [
            { modelId: 'gpt-5.6', name: 'GPT-5.6' },
            { modelId: 'auto', name: 'Auto' }
        ]

        render(
            <NewSession
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        fireEvent.click(screen.getByLabelText('Copilot'))

        await waitFor(() => {
            expect(screen.getByTestId('model-options')).toHaveTextContent('Auto,GPT-5.6')
        })
    })

    it('starts Copilot at Default even with a remembered model', async () => {
        mocks.copilotModelsLoading = true
        savePreferredAgent('copilot')
        savePreferredLaunchSettings('machine-1', 'copilot', {
            model: 'gpt-5.6',
            cursorSelectedBase: 'auto',
            effort: 'auto',
            modelReasoningEffort: 'default'
        })

        render(
            <NewSession initialAgent="copilot"
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        // Auto needs no catalog validation, so creation is not blocked.
        await waitFor(() => expect(screen.getByTestId('model')).toHaveTextContent('auto'))
        expect(screen.getByTestId('create')).toBeEnabled()
    })

    it('shows dynamic Kimi models with Default for the selected directory', async () => {
        mocks.kimiModels = [
            { modelId: 'GLM-5.3-flash', name: 'thehive / GLM-5.3-flash', provider: 'thehive' },
            { modelId: 'deepseek-v4.1-flash', name: 'thehive / hive-deepseek', provider: 'thehive' },
            { modelId: 'hyper-glm-5.3-flash', name: 'charm-hyper / Hyper · GLM-5.3-Flash', provider: 'charm-hyper' },
            { modelId: 'openrouter-union-alpha', provider: 'openrouter' }
        ]

        render(
            <NewSession
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory={'C:\\repo'}
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        fireEvent.click(screen.getByDisplayValue('kimi'))

        await waitFor(() => {
            expect(screen.getByTestId('model-options')).toHaveTextContent(
                'Default,thehive — thehive / GLM-5.3-flash,thehive — thehive / hive-deepseek,charm-hyper — charm-hyper / Hyper · GLM-5.3-Flash,openrouter — openrouter-union-alpha'
            )
        })
    })

    it('starts Kimi at Default even with a remembered alias', async () => {
        mocks.kimiModels = [
            { modelId: 'GLM-5.3-flash', provider: 'thehive' }
        ]
        savePreferredAgent('kimi')
        savePreferredLaunchSettings('machine-1', 'kimi', {
            model: 'GLM-5.3-flash',
            cursorSelectedBase: 'auto',
            effort: 'auto',
            modelReasoningEffort: 'default'
        })

        render(
            <NewSession initialAgent="kimi"
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory={'C:\\repo'}
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        await waitFor(() => {
            expect(screen.getByTestId('model')).toHaveTextContent('auto')
            expect(screen.getByTestId('create')).toBeEnabled()
        })
    })

    it('resets a remembered Kimi alias that the dynamic catalog no longer lists', async () => {
        mocks.kimiModels = [
            { modelId: 'GLM-5.3-flash', provider: 'thehive' }
        ]
        savePreferredAgent('kimi')
        savePreferredLaunchSettings('machine-1', 'kimi', {
            model: 'retired-alias',
            cursorSelectedBase: 'auto',
            effort: 'auto',
            modelReasoningEffort: 'default'
        })

        render(
            <NewSession initialAgent="kimi"
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory={'C:\\repo'}
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        await waitFor(() => {
            expect(screen.getByTestId('model')).toHaveTextContent('auto')
        })
        expect(screen.getByTestId('create')).toBeEnabled()
    })

    it('hides a remembered Codex effort while its catalog loads', async () => {
        mocks.codexModelsLoading = true
        savePreferredLaunchSettings('machine-1', 'codex', {
            model: 'auto',
            cursorSelectedBase: 'auto',
            effort: 'auto',
            modelReasoningEffort: 'xhigh'
        })

        render(
            <NewSession
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        expect(screen.queryByTestId('reasoning')).toBeNull()
        expect(screen.getByTestId('create')).toBeDisabled()
    })

    it.each([
        ['grok', {
            model: 'grok-4',
            cursorSelectedBase: 'auto',
            effort: 'high',
            modelReasoningEffort: 'default'
        }],
    ] as const)('disables creation while %s cwd existence is unresolved', async (
        agent,
        settings
    ) => {
        mocks.directoryExists = undefined
        savePreferredAgent(agent)
        savePreferredLaunchSettings('machine-1', agent, settings)

        render(
            <NewSession initialAgent={agent}
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        mocks.nextModelValue = 'grok-4'
        fireEvent.click(screen.getByTestId('model'))
        await waitFor(() => expect(screen.getByTestId('create')).toBeDisabled())
    })

    it('does not save launch settings after creation succeeds', async () => {
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'session-1' })

        render(
            <NewSession
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        expect(loadPreferredLaunchSettings('machine-1', 'codex')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6 Luna' }))
        expect(loadPreferredLaunchSettings('machine-1', 'codex')).toBeNull()
        fireEvent.click(screen.getByTestId('create'))

        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('session-1', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ permissionMode: 'yolo' }))
        expect(loadPreferredLaunchSettings('machine-1', 'codex')).toBeNull()
    })

    it('pins the hardcoded AGY badge even when a restored draft names a removed model', async () => {
        savePreferredAgent('agy')
        mocks.agyModels = [
            { modelId: 'gemini-3.6-flash-low', name: 'Gemini 3.6 Flash (Low)' },
            { modelId: 'claude-opus-4-6-thinking', name: 'Claude Opus 4.6 (Thinking)' }
        ]
        saveNewSessionFormDraft({
            agent: 'agy', model: 'claude-opus-4-6-thinking', cursorSelectedBase: 'auto', machineId: 'machine-1',
            effort: 'auto', modelReasoningEffort: 'default', serviceTier: 'standard', collaborationMode: 'default',
            copilotAgentMode: 'interactive', yoloMode: false, nativePermissionMode: 'default',
            grokPermissionMode: 'default', sessionType: 'simple', worktreeName: ''
        })
        render(<NewSession initialAgent="agy" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.queryByRole('button', { name: 'Claude Opus 4.6 (Thinking)' })).not.toBeInTheDocument()
        await waitFor(() => expect(screen.getByRole('button', { name: 'Gemini 3.8 Flash (High)' })).toBeInTheDocument())
    })

    it('keeps Antigravity on Gemini 3.8 Flash High when a browse-return draft names another model', async () => {
        savePreferredAgent('agy')
        saveNewSessionFormDraft({
            agent: 'agy', model: 'gemini-3.6-flash-low', cursorSelectedBase: 'auto', machineId: 'machine-1',
            effort: 'auto', modelReasoningEffort: 'default', serviceTier: 'standard', collaborationMode: 'default',
            copilotAgentMode: 'interactive', yoloMode: false, nativePermissionMode: 'default',
            grokPermissionMode: 'default', sessionType: 'simple', worktreeName: ''
        })
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'agy-session' })
        render(<NewSession initialAgent="agy" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByRole('button', { name: 'Gemini 3.8 Flash (High)' })).toHaveAttribute('aria-pressed', 'true'))
        expect(screen.getByRole('button', { name: 'Gemini 3.8 Flash (High)' })).toHaveTextContent('(High)')
        expect(screen.queryByRole('button', { name: 'Gemini 3.6 Flash (Low)' })).toBeNull()
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'agy', model: 'gemini-3.8-flash-high' })))
    })

    it('keeps the hardcoded AGY badge when a browse-return draft names an unadvertised model', async () => {
        savePreferredAgent('agy')
        saveNewSessionFormDraft({
            agent: 'agy', model: 'removed-model', cursorSelectedBase: 'auto', machineId: 'machine-1',
            effort: 'auto', modelReasoningEffort: 'default', serviceTier: 'standard', collaborationMode: 'default',
            copilotAgentMode: 'interactive', yoloMode: false, nativePermissionMode: 'default',
            grokPermissionMode: 'default', sessionType: 'simple', worktreeName: ''
        })
        render(<NewSession initialAgent="agy" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByRole('button', { name: 'Gemini 3.8 Flash (High)' })).toBeInTheDocument())
    })

    it('keeps the hardcoded AGY badge when the machine catalog changes under the form', async () => {
        // The machine refreshes its catalog in the background; the hardcoded
        // badge does not depend on it, so it never flickers or resets.
        savePreferredAgent('agy')
        const view = render(<NewSession initialAgent="agy" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})

        await waitFor(() => expect(screen.getByRole('button', { name: 'Gemini 3.8 Flash (High)' })).toBeInTheDocument())

        mocks.agyModels = [{ modelId: 'gemini-3.8-flash-high', name: 'Gemini 3.8 Flash (High)' }]
        view.rerender(<NewSession initialAgent="agy" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)

        await waitFor(() => expect(screen.getByRole('button', { name: 'Gemini 3.8 Flash' })).toBeInTheDocument())
    })

    it('pins the hardcoded AGY badge even with a remembered model, without blocking creation', async () => {
        savePreferredAgent('agy')
        savePreferredLaunchSettings('machine-1', 'agy', { model: 'removed-model', cursorSelectedBase: 'auto', effort: 'auto', modelReasoningEffort: 'default' })
        render(<NewSession initialAgent="agy" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByRole('button', { name: 'Gemini 3.8 Flash (High)' })).toBeInTheDocument())
    })

    it('starts AGY at the hardcoded default even with a remembered model', async () => {
        savePreferredAgent('agy')
        savePreferredLaunchSettings('machine-1', 'agy', { model: 'gemini-3.6-flash-low', cursorSelectedBase: 'auto', effort: 'auto', modelReasoningEffort: 'default' })
        mocks.agyModelsLoading = true
        render(<NewSession initialAgent="agy" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        // Default needs no catalog validation, so creation is not blocked.
        await waitFor(() => expect(screen.getByRole('button', { name: 'Gemini 3.8 Flash (High)' })).toBeInTheDocument())
        expect(screen.getByTestId('create')).toBeEnabled()
    })

    it('launches Antigravity as Gemini 3.8 Flash High', async () => {
        savePreferredAgent('agy')
        mocks.agyModelsLoading = true
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'agy-session' })
        render(<NewSession initialAgent="agy" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('radio', { name: 'Antigravity' }))
        const high = screen.getByRole('button', { name: 'Gemini 3.8 Flash (High)' })
        expect(high).toHaveAttribute('aria-pressed', 'true')
        expect(high).toHaveTextContent('(High)')
        expect(high.querySelector('svg')).toBeNull()
        expect(screen.queryByRole('button', { name: 'Gemini 3.8 Flash (Medium)' })).toBeNull()
        expect(screen.getByTestId('create')).toBeEnabled()
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'agy', model: 'gemini-3.8-flash-high'
        })))
    })


    it('does not forward the global YOLO preference to managed DSH ACP', async () => {
        savePreferredAgent('dsh')
        savePreferredYoloMode(true)
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'dsh-session' })
        render(<NewSession initialAgent="dsh" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})

        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('dsh-session', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'dsh',
            yolo: undefined,
            permissionMode: undefined
        }))
    })

    it('launches Claude with its native YOLO mode while the permission field is hidden', async () => {
        savePreferredAgent('claude')
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'claude-session' })
        render(<NewSession initialAgent="claude" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})

        fireEvent.click(screen.getByTestId('create'))

        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('claude-session', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'claude',
            yolo: undefined,
            permissionMode: 'bypassPermissions'
        }))
    })

    it('uses Claude permissions after switching from Codex', async () => {
        savePreferredAgent('codex')
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'claude-session' })
        render(<NewSession initialAgent="codex" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})

        // Switching flavors keeps each agent's own YOLO-equivalent launch mode.
        await waitFor(() => expect(screen.getByDisplayValue('all')).toBeChecked())
        fireEvent.click(screen.getByDisplayValue('claude'))
        await waitFor(() => expect(screen.getByDisplayValue('claude')).toBeChecked())
        fireEvent.click(screen.getByTestId('create'))

        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('claude-session', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'claude',
            permissionMode: 'bypassPermissions'
        }))
    })

    it('migrates a legacy YOLO value owned by Claude to bypassPermissions', async () => {
        savePreferredAgent('claude')
        savePreferredYoloMode(true)

        render(<NewSession initialAgent="claude" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})

        expect(screen.queryByText('misc.permissionMode')).toBeNull()
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'permission-session' })
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ permissionMode: 'bypassPermissions' })))
    })

    it('lands Claude on its own YOLO-equivalent default instead of another flavor\'s legacy YOLO inheritance', async () => {
        // hapi:newSession:yolo is a flavor-agnostic global key. The legacyYoloAgent
        // snapshot (captured once at mount, see index.tsx) is what stops a YOLO
        // toggle left on under cursor from being inherited by Claude. Fork:
        // Claude still opens at its YOLO-equivalent mode — as the default, not
        // as an inheritance from another flavor's toggle.
        savePreferredAgent('cursor')
        savePreferredYoloMode(true)

        render(<NewSession initialAgent="cursor" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})

        await waitFor(() => expect(screen.getByDisplayValue('all')).toBeChecked())
        fireEvent.click(screen.getByDisplayValue('claude'))

        expect(screen.queryByText('misc.permissionMode')).toBeNull()
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'permission-session' })
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ permissionMode: 'bypassPermissions' })))
    })

    it('offers only discovered Claude efforts and ignores remembered effort', async () => {
        mocks.modelPreferences = visibleModels('claude', 'auto')
        mocks.claudeModels = [{ value: 'default', effortLevels: ['low', 'high'] }]
        savePreferredAgent('claude')
        savePreferredLaunchSettings('machine-1', 'claude', {
            model: 'auto',
            cursorSelectedBase: 'auto',
            effort: 'high',
            modelReasoningEffort: 'default'
        })
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'claude-session' })
        render(<NewSession initialAgent="claude" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})

        expect(screen.getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'false')
        fireEvent.click(screen.getByTestId('create'))

        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('claude-session', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'claude',
            effort: undefined
        }))
    })

    it('keeps Cursor native default until an explicit badge is picked, using real catalog discovery', async () => {
        mocks.useRealCatalogHooks = true
        savePreferredAgent('cursor')
        mocks.availableAgents.find((entry) => entry.agent === 'cursor')!.defaultModelName = 'Composer 2.5'
        savePreferredLaunchSettings('machine-1', 'cursor', { model: 'composer-2.5', cursorSelectedBase: 'composer-2.5', effort: 'auto', modelReasoningEffort: 'default' })
        const getMachineCursorModels = vi.fn(async () => ({
            success: true,
            availableModels: [{ modelId: 'grok-4.7' }],
            cliModelSkus: [{ modelId: 'grok-4.7-xhigh', name: 'Grok 4.7 Extra High' }],
            currentModelId: null
        }))
        const getMachineOpencodeModelsForCwd = vi.fn(() => new Promise(() => {}))
        const getMachineOpencodeModelVariants = vi.fn()
        const catalogApi = { ...api, getMachineCursorModels, getMachineOpencodeModelsForCwd, getMachineOpencodeModelVariants } as unknown as ApiClient
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'default-session' })
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        const view = render(<QueryClientProvider client={client}>
            <NewSession initialAgent="cursor" api={catalogApi} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />
        </QueryClientProvider>)
        await act(async () => {})

        await waitFor(() => expect(getMachineCursorModels).toHaveBeenCalledTimes(1))
        expect(screen.queryByRole('button', { name: 'Composer 2.5' })).toBeNull()
        expect(screen.getByRole('button', { name: 'newSession.model.agentDefault', description: 'Cursor' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.queryByRole('button', { name: 'misc.fastModeFast' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Grok 4.7' }))
        fireEvent.click(screen.getByRole('button', { name: 'XHigh' }))
        expect(getMachineOpencodeModelVariants.mock.calls.length).toBe(0)
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'cursor', model: 'grok-4.7-xhigh' })))
        view.unmount()
        client.clear()
    })

    it('loads OpenCode choices while allowing its default launch before discovery finishes', async () => {
        mocks.useRealCatalogHooks = true
        savePreferredAgent('opencode')
        savePreferredLaunchSettings('machine-1', 'opencode', { model: 'composer-2.5', cursorSelectedBase: 'composer-2.5', effort: 'auto', modelReasoningEffort: 'default' })
        const getMachineCursorModels = vi.fn(() => new Promise(() => {}))
        const getMachineOpencodeModelsForCwd = vi.fn(() => new Promise(() => {}))
        const getMachineOpencodeModelVariants = vi.fn()
        const catalogApi = { ...api, getMachineCursorModels, getMachineOpencodeModelsForCwd, getMachineOpencodeModelVariants } as unknown as ApiClient
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'default-session' })
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        const view = render(<QueryClientProvider client={client}>
            <NewSession initialAgent="opencode" api={catalogApi} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />
        </QueryClientProvider>)
        await act(async () => {})

        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        expect(getMachineCursorModels).toHaveBeenCalledTimes(1) // All agents also shows discovered Cursor choices
        await waitFor(() => expect(mocks.opencodeModelsEnabled).toBe(true))
        await waitFor(() => expect(getMachineOpencodeModelsForCwd).toHaveBeenCalledTimes(1))
        expect(screen.queryByRole('button', { name: 'newSession.model.loadOptions' })).toBeNull()
        expect(getMachineOpencodeModelVariants.mock.calls.length).toBe(0)
        expect(screen.getByTestId('create')).toBeEnabled()
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'opencode',
            model: 'opencode-go/gemini-4-argon',
            modelReasoningEffort: 'high'
        })))
        view.unmount()
        client.clear()
    })

    it('launches the OpenCode hardcoded badge while model discovery is pending', async () => {
        mocks.useRealCatalogHooks = true
        savePreferredAgent('opencode')
        const getMachineOpencodeModelsForCwd = vi.fn(() => new Promise(() => {}))
        const getMachineOpencodeModelVariants = vi.fn()
        const catalogApi = { ...api, getMachineOpencodeModelsForCwd, getMachineOpencodeModelVariants } as unknown as ApiClient
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'default-session' })
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        const view = render(<QueryClientProvider client={client}>
            <NewSession initialAgent="opencode" api={catalogApi} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />
        </QueryClientProvider>)
        await act(async () => {})

        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        expect(screen.getByRole('button', { name: 'Muse Spark 1.3' })).toBeInTheDocument()
        await waitFor(() => expect(getMachineOpencodeModelsForCwd).toHaveBeenCalledTimes(1))
        expect(getMachineOpencodeModelVariants.mock.calls.length).toBe(0)
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'opencode',
            model: 'opencode-go/gemini-4-argon',
            modelReasoningEffort: 'high'
        })))
        view.unmount()
        client.clear()
    })


    it('launches a pinned OpenCode model selected from another agent when the default is hidden', async () => {
        mocks.directoryExists = true
        mocks.modelPreferences = [
            { agent: 'opencode', modelId: 'opencode-go/gemini-4-argon', pinned: false, alias: null, hidden: true },
            { agent: 'opencode', modelId: 'opencode-go/muse-spark-1.3-contributor', showInAll: true, pinned: true, alias: null },
            { agent: 'opencode', modelId: 'vclaude/claude-sonnet-5-5', showInAll: true, pinned: true, alias: 'Sonnet 5.5' }
        ]
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'sonnet-session' })
        render(<NewSession initialAgent="codex" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'Sonnet 5.5' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'Sonnet 5.5' })).toHaveAttribute('aria-pressed', 'true'))
        expect(screen.getByRole('button', { name: 'Muse Spark 1.3' })).toHaveAttribute('aria-pressed', 'false')
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'opencode', model: 'vclaude/claude-sonnet-5-5'
        })))
    })

    it('shows OpenCode catalog names and editable aliases in Manage models', async () => {
        mocks.directoryExists = true
        const deepseek = 'opencode-go/deepseek-v4.1-flash'
        const muse = 'opencode-go/muse-spark-1.3-contributor'
        mocks.opencodeModels = [
            { modelId: deepseek, name: 'OpenCode Go / DeepSeek V4.1 Flash 1017' },
            { modelId: muse, name: 'OpenCode Go / Muse Spark 1.3 Contributor' },
        ]
        mocks.modelPreferences = [
            { agent: 'opencode', modelId: deepseek, pinned: true, alias: null },
            { agent: 'opencode', modelId: muse, pinned: true, alias: 'My Muse (High)' },
        ]
        render(<NewSession initialAgent="opencode" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory={'C:\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('radio', { name: 'OpenCode' }))
        fireEvent.click(await screen.findByRole('button', { name: 'Manage models' }))

        expect(await screen.findByRole('textbox', { name: 'Alias for DeepSeek V4.1 Flash' })).toHaveValue('')
        expect(screen.getByRole('textbox', { name: 'Alias for Muse Spark 1.3' })).toHaveValue('My Muse (High)')
        expect(screen.getByText('OpenCode Go / Muse Spark 1.3 Contributor', { exact: true })).toBeVisible()
        expect(screen.getByText('Muse Spark 1.3', { exact: true })).toBeVisible()
    })

    it('searches refreshed OpenCode models under All agents and ignores a retired pin', async () => {
        mocks.useRealCatalogHooks = true
        mocks.directoryExists = true
        const retired = 'opencode-go/muse-ember-1.1-free'
        const replacement = 'opencode-go/muse-ember-1.1'
        mocks.modelPreferences = [{ agent: 'opencode', modelId: retired, pinned: true, alias: 'Retired Ember' }]
        const getMachineOpencodeModelsForCwd = vi.fn()
            .mockResolvedValueOnce({ success: true, availableModels: [{ modelId: retired }] })
            .mockResolvedValue({ success: true, availableModels: [
                { modelId: retired },
                { modelId: replacement, name: 'OpenCode Go / Muse Ember 1.1' },
            ] })
        const catalogApi = {
            ...api,
            getMachineOpencodeModelsForCwd,
            getMachineOpencodeModelVariants: async () => ({ success: true, variants: {} }),
        } as unknown as ApiClient
        const client = new QueryClient()
        const view = render(<QueryClientProvider client={client}>
            <NewSession initialAgent="opencode" api={catalogApi} machines={[machine]} initialMachineId={machine.id}
                initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />
        </QueryClientProvider>)
        fireEvent.click(await screen.findByRole('button', { name: 'Manage models' }))
        fireEvent.change(screen.getByRole('textbox', { name: 'Search models' }), { target: { value: 'ember' } })
        await waitFor(() => expect(getMachineOpencodeModelsForCwd).toHaveBeenCalledTimes(1))
        expect(screen.queryByText('Retired Ember')).not.toBeInTheDocument()
        expect(screen.queryByRole('checkbox', { name: 'Show OpenCode Go / Muse Ember 1.1 in All agents' })).not.toBeInTheDocument()

        await act(async () => { await client.invalidateQueries() })

        expect(await screen.findByRole('checkbox', { name: 'Show OpenCode Go / Muse Ember 1.1 in All agents' })).toBeVisible()
        expect(screen.queryByText('Retired Ember')).not.toBeInTheDocument()
        view.unmount()
        client.clear()
    })

    it('launches DeepSeek V4.1 Flash from the quick pick even when the discovered catalog omits it', async () => {
        savePreferredAgent('opencode')
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'deepseek-session' })
        render(<NewSession initialAgent="opencode" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})

        fireEvent.click(screen.getByRole('button', { name: 'DeepSeek V4.1 Flash' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'DeepSeek V4.1 Flash' })).toHaveAttribute('aria-pressed', 'true'))
        expect(screen.getByRole('button', { name: 'Muse Spark 1.3' })).toHaveAttribute('aria-pressed', 'false')
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'opencode', model: 'opencode-go/deepseek-v4.1-flash'
        })))
    })

    it('keeps and launches the chosen OpenCode model after switching projects', async () => {
        mocks.useRealCatalogHooks = true
        const nextDirectory = 'C:\\other'
        mocks.existingProjectPaths = [nextDirectory]
        mocks.checkPathsExists.mockResolvedValue({ exists: { [nextDirectory]: true } })
        mocks.projectPreferences = [{ machineId: machine.id, path: nextDirectory, alias: 'Other project', section: 'work', priority: true, isDefault: false }]
        const modelId = 'opencode-go/deepseek-v4.1-flash'
        const models: OpencodeModelsResponse = {
            success: true,
            currentModelId: OPENCODE_HARDCODED_MODEL_ID,
            availableModels: [
                { modelId: OPENCODE_HARDCODED_MODEL_ID, name: 'Gemini 4 Argon' },
                { modelId, name: 'DeepSeek V4.1 Flash' },
            ],
        }
        const nextCatalog = Promise.withResolvers<OpencodeModelsResponse>()
        const getMachineOpencodeModelsForCwd = vi.fn(async (_machineId: string, cwd: string) =>
            cwd === nextDirectory ? nextCatalog.promise : models)
        const catalogApi = {
            ...api,
            getMachineOpencodeModelsForCwd,
            getMachineOpencodeModelVariants: async () => ({ success: true, variants: { [modelId]: ['max'] } }),
        } as unknown as ApiClient
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'opencode-session' })
        const client = new QueryClient()
        render(<QueryClientProvider client={client}>
            <NewSession initialAgent="opencode" api={catalogApi} machines={[machine]} initialMachineId={machine.id} initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />
        </QueryClientProvider>)

        const deepSeekBadge = () => screen.getByRole('button', { name: 'DeepSeek V4.1 Flash' })
        fireEvent.click(await screen.findByRole('button', { name: 'DeepSeek V4.1 Flash' }))
        expect(deepSeekBadge()).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(await screen.findByRole('button', { name: `${nextDirectory} · Current machine` }))
        await waitFor(() => expect(getMachineOpencodeModelsForCwd).toHaveBeenCalledWith(machine.id, nextDirectory))
        expect(deepSeekBadge()).toHaveAttribute('aria-pressed', 'true')

        nextCatalog.resolve(models)
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'opencode', directory: nextDirectory, model: modelId,
        })))
    })

    it('hides Effort for a Codex model with no levels, even with a saved preference', async () => {
        mocks.useRealCatalogHooks = true
        const id = 'gpt-6.1-terra'
        mocks.modelPreferences = [{ agent: 'codex', modelId: id, pinned: true, alias: null, reasoningEffort: 'max' }]
        const catalogApi = {
            ...api,
            getMachineCodexModels: async () => ({
                success: true, models: [{ id, displayName: 'Terra', isDefault: true, supportedReasoningEfforts: [] }]
            }),
        } as unknown as ApiClient
        render(<NewSession initialAgent="codex" api={catalogApi} machines={[machine]} initialMachineId={machine.id}
            initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await waitFor(() => expect(screen.queryByRole('group', { name: 'newSession.effort' })).toBeNull())
    })

    it('offers retry on OpenCode discovery failure and accepts a genuine single variant', async () => {
        mocks.useRealCatalogHooks = true
        const modelId = OPENCODE_HARDCODED_MODEL_ID
        const catalogApi = {
            ...api,
            getMachineOpencodeModelsForCwd: async () => ({ success: true, availableModels: [{ modelId }] }),
            getMachineOpencodeModelVariants: vi.fn()
                .mockResolvedValueOnce({ success: false, error: 'Offline' })
                .mockResolvedValue({ success: true, variants: { [modelId]: ['high'] } }),
        } as unknown as ApiClient
        render(<NewSession initialAgent="opencode" api={catalogApi} machines={[machine]} initialMachineId={machine.id}
            initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        const effort = within(await screen.findByRole('group', { name: 'newSession.effort' }))
        expect(await effort.findByText('newSession.effortUnavailable')).toBeVisible()
        fireEvent.click(effort.getByRole('button', { name: 'button.retry' }))
        expect(await effort.findByRole('button', { pressed: true })).toHaveTextContent('High')
        expect(effort.getAllByRole('button')).toHaveLength(1)
    })

    it('retries an empty OpenCode catalog without presenting the saved Max as the whole list', async () => {
        mocks.useRealCatalogHooks = true
        const modelId = 'opencode-go/muse-ember-1.1'
        mocks.modelPreferences = [{ agent: 'opencode', modelId, showInAll: true, pinned: true, alias: 'Ember', reasoningEffort: 'max' }]
        const getMachineOpencodeModelVariants = vi.fn()
            .mockResolvedValueOnce({ success: true, variants: {} })
            .mockResolvedValue({ success: true, variants: { [modelId]: ['minimal', 'high', 'max'] } })
        const catalogApi = {
            ...api,
            getMachineOpencodeModelsForCwd: async () => ({ success: true, availableModels: [{ modelId }] }),
            getMachineOpencodeModelVariants,
        } as unknown as ApiClient
        render(<NewSession initialAgent="opencode" api={catalogApi} machines={[machine]} initialMachineId={machine.id}
            initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        fireEvent.click(await screen.findByRole('button', { name: 'Ember' }))
        await waitFor(() => expect(getMachineOpencodeModelVariants).toHaveBeenCalledTimes(1))
        const effort = within(screen.getByRole('group', { name: 'newSession.effort' }))
        expect(effort.getByRole('status')).toHaveTextContent('loading')
        expect(effort.queryByRole('button', { name: 'Max' })).toBeNull()
        expect(await effort.findByRole('button', { name: 'Minimal' }, { timeout: 2500 })).toBeVisible()
        expect(effort.getByRole('button', { pressed: true })).toHaveTextContent('Max')
        expect(getMachineOpencodeModelVariants).toHaveBeenCalledTimes(2)
    })

    it('uses only the selected model’s levels through All agents, specific filters and back', async () => {
        const ember = 'opencode-go/muse-ember-1.1'
        const giga = 'gigachat/GigaChat-4-708B-A41B'
        mocks.modelPreferences = [
            ...visibleModels('opencode', 'opencode-go/gemini-4-argon'),
            { agent: 'opencode', modelId: ember, showInAll: true, pinned: true, alias: 'Ember', reasoningEffort: 'max' },
            { agent: 'opencode', modelId: giga, showInAll: true, pinned: true, alias: 'GigaChat', reasoningEffort: 'max' },
            { agent: 'codex', modelId: 'gpt-6-sol', showInAll: true, pinned: true, alias: 'Sol', reasoningEffort: 'max' },
        ]
        mocks.opencodeVariants = { [ember]: ['minimal', 'max'], [giga]: ['low', 'high'] }
        render(<NewSession api={api} machines={[machine]} initialMachineId={machine.id}
            initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
        const effort = () => within(screen.getByRole('group', { name: 'newSession.effort' }))
        const selected = () => effort().getByRole('button', { pressed: true })
        expect(screen.getByRole('radio', { name: 'newSession.allAgents' })).toBeChecked()
        click('Ember')
        expect(selected()).toHaveTextContent('Max')
        click('Minimal')
        click('Sol')
        expect(selected()).toHaveTextContent('Medium')
        expect(effort().queryByRole('button', { name: 'Max' })).toBeNull()
        click('High')
        click('GigaChat')
        expect(selected()).toHaveTextContent('newSession.model.default')
        expect(effort().queryByRole('button', { name: 'Max' })).toBeNull()
        click('Gemini 4 Argon')
        expect(screen.queryByRole('group', { name: 'newSession.effort' })).toBeNull()
        click('Ember')
        expect(selected()).toHaveTextContent('Max')
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        expect(selected()).toHaveTextContent('Medium')
        fireEvent.click(screen.getByRole('radio', { name: 'OpenCode' }))
        expect(selected()).toHaveTextContent('Max')
    })

    it('uses saved OpenCode effort for each model and allows a launch override', async () => {
        mocks.directoryExists = true
        savePreferredAgent('opencode')
        mocks.opencodeVariants = {
            'opencode-go/gemini-4-argon': ['low', 'medium', 'high'],
            'opencode-go/deepseek-v4.1-flash': ['low', 'high', 'max']
        }
        mocks.modelPreferences = [
            { agent: 'opencode', modelId: 'opencode-go/gemini-4-argon', showInAll: true, pinned: true, alias: null, reasoningEffort: 'low' },
            { agent: 'opencode', modelId: 'opencode-go/deepseek-v4.1-flash', showInAll: true, pinned: true, alias: null, reasoningEffort: 'high' }
        ]
        render(<NewSession initialAgent="opencode" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        const effort = screen.getByRole('group', { name: 'newSession.effort' })
        await waitFor(() => expect(within(effort).getByRole('button', { name: 'Low' })).toHaveAttribute('aria-pressed', 'true'))
        fireEvent.click(screen.getByRole('button', { name: 'DeepSeek V4.1 Flash' }))
        expect(within(effort).getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(within(effort).getByRole('button', { name: 'Low' }))
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled(), { timeout: 5000 })
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'opencode', model: 'opencode-go/deepseek-v4.1-flash', modelReasoningEffort: 'low' })))
    })

    it('sends a manually selected OpenCode effort even for a quick pick with a pinned default', async () => {
        savePreferredAgent('opencode')
        mocks.opencodeVariants = { 'opencode-go/gemini-4-argon': ['low', 'high'] }
        render(<NewSession initialAgent="opencode" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        const effort = screen.getByRole('group', { name: 'newSession.effort' })
        expect(within(effort).getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(within(effort).getByRole('button', { name: 'Low' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'opencode', model: 'opencode-go/gemini-4-argon', modelReasoningEffort: 'low'
        })))
    })

    it.each([false, true])('launches Gemini 4 Argon at high effort when returning to its default badge: %s', async (returnToDefault) => {
        savePreferredAgent('opencode')
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'opencode-session' })
        render(<NewSession initialAgent="opencode" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        const argon = screen.getByRole('button', { name: 'Gemini 4 Argon' })
        expect(argon).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getAllByRole('button').indexOf(argon)).toBeLessThan(
            screen.getAllByRole('button').indexOf(screen.getByRole('button', { name: 'Muse Spark 1.3' }))
        )
        if (returnToDefault) {
            fireEvent.click(screen.getByRole('button', { name: 'DeepSeek V4.1 Flash' }))
            fireEvent.click(argon)
        }
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('opencode-session', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'opencode',
            model: 'opencode-go/gemini-4-argon',
            modelReasoningEffort: 'high'
        }))
        expect(argon).toHaveAttribute('aria-pressed', 'true')
    })

    it.each([
        { label: 'Gemini 4 Argon', model: 'opencode-go/gemini-4-argon', effort: 'high' },
        { label: 'DeepSeek V4.1 Flash', model: 'opencode-go/deepseek-v4.1-flash', effort: 'max' },
    ])('pins $label to $effort despite stale remembered effort', async ({label, model, effort}) => {
        savePreferredAgent('opencode')
        savePreferredLaunchSettings('machine-1', 'opencode', {
            model: 'auto', cursorSelectedBase: 'auto', effort: 'auto', modelReasoningEffort: 'low'
        })
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'pinned-session' })
        render(<NewSession initialAgent="opencode" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', {name: label}))
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'opencode', model, modelReasoningEffort: effort
        })))
    })

    it('launches Muse with Medium by default', async () => {
        savePreferredAgent('opencode')
        mocks.opencodeVariants = { 'opencode-go/muse-spark-1.3-contributor': ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] }
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'muse-session' })
        render(<NewSession initialAgent="opencode" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'Muse Spark 1.3' }))
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'opencode', model: 'opencode-go/muse-spark-1.3-contributor', modelReasoningEffort: 'medium'
        })))
    })

    it.each(['minimal', 'low', 'medium', 'high', 'xhigh', 'max'])('preserves the OpenCode model and explicit %s effort when continuing a session', async (selectedEffort) => {
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'continued-muse' })
        const source = {
            id: 'source-muse', metadata: { flavor: 'opencode', path: 'C:\\repo', host: 'desktop' },
            model: 'opencode-go/muse-spark-1.3-contributor', modelReasoningEffort: selectedEffort
        } as unknown as import('@/types/api').Session
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" continueFromSession={source} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'opencode', model: 'opencode-go/muse-spark-1.3-contributor', modelReasoningEffort: selectedEffort
        })))
    })

    it('probes current model variants once a non-default opencode effort is picked', async () => {
        savePreferredAgent('opencode')
        mocks.opencodeVariants = { 'opencode-go/gemini-4-argon': ['low', 'medium', 'high'] }
        render(<NewSession initialAgent="opencode" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})

        const effort = within(screen.getByRole('group', { name: 'newSession.effort' }))
        fireEvent.click(effort.getByRole('button', { name: 'Medium' }))
        expect(effort.getByRole('button', { pressed: true })).toHaveTextContent('Medium')
        expect(mocks.opencodeVariantsEnabled).toBe(true)
    })

    it('waits for OpenCode variants before launching a non-default effort', async () => {
        savePreferredAgent('opencode')
        mocks.opencodeVariants = { 'opencode-go/gemini-4-argon': ['low', 'high'] }
        const form = () => <NewSession initialAgent="opencode" api={api} machines={[machine]} initialMachineId={machine.id}
            initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />
        const view = render(form())
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'Low' }))
        mocks.opencodeVariantsLoading = true
        mocks.opencodeVariants = null
        view.rerender(form())
        expect(screen.getByTestId('create')).toBeDisabled()

        mocks.opencodeVariantsLoading = false
        mocks.opencodeVariants = { 'opencode-go/gemini-4-argon': ['high'] }
        view.rerender(form())
        expect(screen.getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
        await waitFor(() => expect(screen.getByTestId('create')).toBeEnabled())
    })

    it('does not probe OpenCode variants until the working directory is verified', async () => {
        savePreferredAgent('opencode')
        mocks.directoryExists = undefined
        render(<NewSession initialAgent="opencode" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})

        expect(mocks.opencodeVariantsEnabled).toBe(false)
    })

    it('starts OpenCode on the hardcoded badge even with a remembered model', async () => {
        savePreferredAgent('opencode')
        savePreferredLaunchSettings('machine-1', 'opencode', { model: 'provider/model', cursorSelectedBase: 'auto', effort: 'auto', modelReasoningEffort: 'high' })
        mocks.opencodeModels = [{ modelId: 'provider/model', name: 'Model' }]
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'opencode-session' })
        render(<NewSession initialAgent="opencode" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByRole('button', { name: 'Gemini 4 Argon' })).toHaveAttribute('aria-pressed', 'true'))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'opencode',
            model: 'opencode-go/gemini-4-argon',
            modelReasoningEffort: 'high'
        })))
    })

    it('launches AGY without saving a last-used model', async () => {
        savePreferredAgent('agy')
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'agy-session' })
        render(<NewSession initialAgent="agy" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByRole('button', { name: 'Gemini 3.8 Flash (High)' })).toBeInTheDocument())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('agy-session', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'agy', model: 'gemini-3.8-flash-high' }))
        expect(loadPreferredLaunchSettings('machine-1', 'agy')).toBeNull()
    })

    it('does not persist launch settings after a failed AGY launch', async () => {
        savePreferredAgent('agy')
        savePreferredLaunchSettings('machine-1', 'agy', { model: 'gemini-3.5-flash-low', cursorSelectedBase: 'auto', effort: 'auto', modelReasoningEffort: 'default' })
        mocks.agyModels = [
            { modelId: 'gemini-3.5-flash-low', name: 'Gemini 3.5 Flash (Low)' },
            { modelId: 'gemini-3.6-flash-low', name: 'Gemini 3.6 Flash (Low)' }
        ]
        mocks.spawnSession.mockResolvedValue({ type: 'error', message: 'spawn failed' })
        render(<NewSession initialAgent="agy" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        // The remembered model is pinned to the hardcoded default; the failed
        // launch leaves the saved preference untouched.
        await waitFor(() => expect(screen.getByRole('button', { name: 'Gemini 3.8 Flash (High)' })).toBeInTheDocument())
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.notification).toHaveBeenCalledWith('error'))
        expect(loadPreferredLaunchSettings('machine-1', 'agy')?.model).toBe('gemini-3.5-flash-low')
    })

    it('spawns only once when Create is activated twice during directory validation', async () => {
        let finishDirectoryCheck!: (result: { exists: Record<string, boolean> }) => void
        mocks.checkPathsExists.mockReturnValue(new Promise((resolve) => {
            finishDirectoryCheck = resolve
        }))
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'session-1' })

        render(
            <NewSession
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        const create = screen.getByTestId('create')
        fireEvent.click(create)
        fireEvent.click(create)
        finishDirectoryCheck({ exists: { 'C:\\repo': true } })

        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('session-1', true))
        expect(mocks.checkPathsExists).toHaveBeenCalledTimes(1)
        expect(mocks.spawnSession).toHaveBeenCalledTimes(1)
    })

    it('does not launch a stale pinned Claude model when discovery returns no catalog', async () => {
        mocks.claudeModels = []
        mocks.modelPreferences = [{ agent: 'claude', modelId: 'glm-5.3', pinned: true, alias: null }]
        render(<NewSession initialAgent="claude" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await screen.findByText('newSession.model.loadFailed')
        expect(screen.queryByRole('button', { name: /glm-5.3/i })).toBeNull()
        expect(screen.queryByRole('group', { name: 'newSession.effort' })).toBeNull()
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'claude', model: undefined, effort: undefined })))
    })

    it('starts with all models off, keeps effort edits private and shows an opted-in model past the first four', async () => {
        mocks.modelPreferences = []
        mocks.claudeModels = [
            { value: 'default', effortLevels: ['high'] },
            ...['opus', 'sonnet', 'haiku', 'fable'].map(value => ({ value })),
            { value: 'claude-fable-5', displayName: 'Fable 5', effortLevels: ['high'] }
        ]
        const form = <NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />
        const view = render(form)
        fireEvent.click(await screen.findByRole('button', { name: 'Manage models' }))
        const toggles = screen.getAllByRole('checkbox', { name: /in All agents/ })
        expect(toggles.length).toBeGreaterThan(5)
        for (const toggle of toggles) expect(toggle).not.toBeChecked()
        expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull()
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        expect(screen.getByRole('button', { name: 'Add GPT-6.1 Terra' })).toBeVisible()
        expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        expect(screen.queryByRole('region', { name: 'newSession.model' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        fireEvent.click(screen.getByRole('radio', { name: 'Claude' }))
        const toggle = () => screen.getByRole('checkbox', { name: 'Show Fable 5 in All agents' })
        fireEvent.change(screen.getByRole('combobox', { name: 'Effort for Fable 5' }), { target: { value: 'high' } })
        await waitFor(() => expect(mocks.saveModelPreference).toHaveBeenCalledWith(expect.objectContaining({
            modelId: 'claude-fable-5', reasoningEffort: 'high', showInAll: false
        })))
        expect(toggle()).not.toBeChecked()
        fireEvent.click(toggle())
        await waitFor(() => expect(toggle()).toBeChecked())
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        expect(screen.getByRole('button', { name: 'Fable 5' })).toBeVisible()
        view.unmount()
        render(form)
        await screen.findByRole('button', { name: 'Fable 5' })
        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Fable 5' })).toHaveAttribute('aria-pressed', 'true')
            expect(screen.getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
        })
        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        fireEvent.click(toggle())
        await waitFor(() => expect(toggle()).not.toBeChecked())
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        expect(screen.queryByRole('button', { name: 'Fable 5' })).toBeNull()
        expect(screen.queryByRole('group', { name: 'newSession.effort' })).toBeNull()
    })

    it('distinguishes Claude shortcuts from the catalog and keeps unavailable IDs out of launch and Add', async () => {
        mocks.claudeModels = [
            { value: 'default', effortLevels: ['high'] },
            { value: 'haiku', displayName: 'Haiku 5.5', effortLevels: ['high'] },
            { value: 'haiku', displayName: 'Old name', effortLevels: [] },
            { value: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5', effortLevels: [] }
        ]
        mocks.modelPreferences = [
            { agent: 'claude', modelId: 'auto', pinned: false, hidden: true, alias: null },
            { agent: 'claude', modelId: 'glm-5.3', pinned: true, alias: 'Old provider', reasoningEffort: 'high' },
            { agent: 'claude', modelId: 'haiku', pinned: false, showInAll: false, alias: 'Quick', reasoningEffort: 'high' }
        ]
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        fireEvent.click(await screen.findByRole('radio', { name: 'Claude' }))
        expect(await screen.findByRole('button', { name: /newSession.models.addShortcut/ })).toBeVisible()
        expect(screen.queryByText('newSession.model.agentDefault')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: /newSession.models.addShortcut/ }))
        expect(screen.getByText('glm-5.3')).toBeVisible()
        expect(screen.queryByText('Old name')).toBeNull()
        expect(screen.getByText('claude-haiku-4-5-20251001')).toBeVisible()
        expect(screen.getByRole('combobox', { name: 'Effort for Haiku 5.5' })).toHaveValue('high')
        expect(screen.queryByRole('combobox', { name: 'Effort for Haiku 4.5' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Add Haiku 5.5' })).toBeVisible()
        const choose = screen.getByRole('combobox', { name: 'Choose a model' }) as HTMLSelectElement
        expect(Array.from(choose.options, option => option.value)).toEqual(['', 'haiku', 'claude-haiku-4-5-20251001'])
        expect(choose.options[1]).toHaveTextContent('Haiku 5.5 (Quick)')
        expect(mocks.saveModelPreference).not.toHaveBeenCalled()
        fireEvent.change(choose, { target: { value: 'haiku' } })
        fireEvent.click(screen.getByRole('button', { name: 'Add' }))
        expect(await screen.findByRole('button', { name: 'Remove Haiku 5.5' })).toBeEnabled()
        expect(mocks.saveModelPreference).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'claude', modelId: 'haiku', pinned: true, alias: 'Quick', reasoningEffort: 'high', showInAll: false
        }))
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        expect(screen.getByRole('button', { name: 'Quick' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.queryByRole('button', { name: 'Old provider' })).toBeNull()
        expect(screen.getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
    })

    it('waits for Claude discovery before selecting a shortcut and validates saved effort in both views', async () => {
        mocks.claudeLoading = true
        mocks.modelPreferences = [
            { agent: 'claude', modelId: 'opus', pinned: true, alias: null, reasoningEffort: 'max' },
            { agent: 'claude', modelId: 'haiku', pinned: true, alias: null, reasoningEffort: 'high' }
        ]
        const props = { api, machines: [machine], initialMachineId: 'machine-1', initialDirectory: 'C:\\repo', onSuccess: mocks.onSuccess, onCancel: () => {} }
        const view = render(<NewSession {...props} />)
        fireEvent.click(await screen.findByRole('radio', { name: 'Claude' }))
        expect(screen.getByTestId('create')).toBeDisabled()
        mocks.claudeLoading = false
        mocks.claudeModels = [
            { value: 'opus', displayName: 'Opus', effortLevels: ['low', 'low', 'unknown'] },
            { value: 'haiku', displayName: 'Haiku', effortLevels: ['unknown'] }
        ]
        view.rerender(<NewSession {...props} />)
        expect(await screen.findByRole('button', { name: 'Opus' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('button', { name: 'newSession.model.default' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        const select = screen.getByRole('combobox', { name: 'Effort for Opus' }) as HTMLSelectElement
        expect(Array.from(select.options, option => option.value)).toEqual(['', 'low'])
        expect(select).toHaveValue('')
        expect(screen.queryByRole('combobox', { name: 'Effort for Haiku' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        fireEvent.click(screen.getByRole('button', { name: 'Haiku' }))
        expect(screen.queryByRole('group', { name: 'newSession.effort' })).toBeNull()
        expect(mocks.saveModelPreference).not.toHaveBeenCalled()
    })

    it('uses the live Claude levels for each Manage models row, including Agent default', async () => {
        mocks.modelPreferences = visibleModels('claude', 'auto', 'fable')
        mocks.claudeModels = [
            { value: 'default', effortLevels: ['low', 'high'] },
            { value: 'opus', displayName: 'Opus 5.5', effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },
            { value: 'sonnet', displayName: 'Sonnet', effortLevels: ['high'] },
            { value: 'haiku', displayName: 'Haiku', effortLevels: [] },
            { value: 'fable', displayName: 'Fable' }
        ]
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        fireEvent.click(await screen.findByRole('button', { name: 'Manage models' }))
        const claude = within(screen.getByRole('region', { name: 'Claude' }))
        const levels = (name: string) => Array.from((claude.getByRole('combobox', { name: 'Effort for ' + name }) as HTMLSelectElement).options, option => option.value)
        expect(levels('newSession.model.agentDefault')).toEqual(['', 'low', 'high'])
        expect(levels('Opus 5.5')).toEqual(['', 'low', 'medium', 'high', 'xhigh', 'max'])
        expect(levels('Sonnet')).toEqual(['', 'high'])
        expect(claude.queryByRole('combobox', { name: 'Effort for Haiku' })).toBeNull()
        fireEvent.click(screen.getByRole('radio', { name: 'Claude' }))
        expect(screen.getByRole('textbox', { name: 'Alias for Fable' })).toBeVisible()
        expect(screen.queryByRole('combobox', { name: 'Effort for Fable' })).toBeNull()
    })

    it('applies a managed Claude effort to the current launch and clears the preference independently', async () => {
        mocks.modelPreferences = visibleModels('claude', 'auto')
        mocks.claudeModels = [{ value: 'default', effortLevels: ['low', 'high'] }]
        render(<NewSession initialAgent="claude" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        fireEvent.click(await screen.findByRole('button', { name: 'Low' }))
        fireEvent.click(screen.getByRole('button', { name: 'Manage models' }))
        const select = within(screen.getByRole('region', { name: 'Claude' })).getByRole('combobox', { name: /Effort for/ })
        for (const value of ['low', '', 'high']) {
            fireEvent.change(select, { target: { value } })
            await waitFor(() => expect(mocks.saveModelPreference).toHaveBeenLastCalledWith(expect.objectContaining({
                agent: 'claude', modelId: 'auto', reasoningEffort: value || null
            })))
        }
        fireEvent.click(screen.getByRole('button', { name: 'Hide models' }))
        expect(screen.getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'claude', model: undefined, effort: 'high', modelReasoningEffort: undefined
        })))
    })

    it.each([
        [null, 'high'],
        ['Low', 'low'],
        ['newSession.model.default', undefined]
    ])('resolves Claude effort per model with launch choice %s', async (choice, expected) => {
        mocks.claudeModels = [
            { value: 'opus', displayName: 'Opus', effortLevels: ['low', 'high'] },
            { value: 'sonnet', displayName: 'Sonnet', effortLevels: ['low', 'high'] }
        ]
        mocks.modelPreferences = [
            { agent: 'claude', modelId: 'opus', reasoningEffort: 'max', showInAll: true, pinned: false, alias: null },
            { agent: 'claude', modelId: 'sonnet', reasoningEffort: 'high', showInAll: true, pinned: false, alias: null }
        ]
        render(<NewSession initialAgent="claude" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        fireEvent.click(await screen.findByRole('button', { name: 'Opus' }))
        const field = () => within(screen.getByRole('group', { name: 'newSession.effort' }))
        expect(field().getByRole('button', { name: 'newSession.model.default' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(field().getByRole('button', { name: 'Low' }))
        fireEvent.click(screen.getByRole('button', { name: 'Sonnet' }))
        expect(field().getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
        if (choice) fireEvent.click(field().getByRole('button', { name: choice }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'claude', model: 'sonnet', effort: expected, modelReasoningEffort: undefined
        })))
        expect(mocks.saveModelPreference).not.toHaveBeenCalled()
    })

    it('launches a Claude model and effort from the same machine catalog', async () => {
        mocks.modelPreferences = visibleModels('claude', 'sonnet')
        mocks.claudeModels = [{ value: 'sonnet', displayName: 'Native Sonnet', effortLevels: ['high'] }]
        render(<NewSession initialAgent="claude" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        fireEvent.click(await screen.findByRole('button', { name: 'Native Sonnet' }))
        fireEvent.click(screen.getByRole('button', { name: 'High' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'claude', model: 'sonnet', effort: 'high' })))
    })

    it('uses the live Claude catalog and hides effort for a model with no effort levels', async () => {
        setClaudeGlmBranded(false)
        mocks.claudeModels = [
            { value: 'default', effortLevels: ['high'] },
            { value: 'haiku', displayName: 'Native Haiku', effortLevels: [] }
        ]
        mocks.modelPreferences = [...visibleModels('claude', 'auto', 'haiku'), { agent: 'claude', modelId: 'glm-5.3', pinned: true, alias: null }]
        render(<NewSession initialAgent="claude" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await screen.findByRole('button', { name: 'Native Haiku' })
        expect(screen.queryByTestId('model')).toBeNull()
        expect(screen.queryByRole('button', { name: 'glm-5.3' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'High' }))
        fireEvent.click(screen.getByRole('button', { name: 'Native Haiku' }))
        expect(screen.queryByRole('group', { name: 'newSession.effort' })).toBeNull()
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'claude', model: 'haiku', effort: undefined })))
    })

    it('launches the opaque model selected from the machine DSH catalog', async () => {
        const model = '["provider","native-model"]'
        mocks.dshModels = [{ modelId: model, name: 'Native DSH model' }]
        mocks.nextModelValue = model
        render(<NewSession initialAgent="dsh" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await waitFor(() => expect(screen.getByTestId('model-options')).toHaveTextContent('Native DSH model'))
        fireEvent.click(screen.getByTestId('model'))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'dsh', model })))
    })

    it('hides OpenCode history import on the creation form', () => {
        render(<NewSession initialAgent="opencode" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        expect(screen.queryByRole('button', { name: 'opencodeSync.inline.choose' })).toBeNull()
    })

    it('imports the selected Pi history and resumes the canonical HAPI session', async () => {
        savePreferredAgent('pi')
        const piApi = {
            ...api,
            getPiSessions: vi.fn().mockResolvedValue({
                success: true,
                machineId: 'machine-1',
                sessions: [{
                    id: 'pi-native-1',
                    title: 'Existing Pi session',
                    cwd: 'C:\\repo',
                    file: 'C:\\pi-native-1.jsonl',
                    modifiedAt: 1,
                    messageCount: 2
                }]
            }),
            importPiSessions: vi.fn().mockResolvedValue({
                success: true,
                machineId: 'machine-1',
                results: [{ piSessionId: 'pi-native-1', hapiSessionId: 'hapi-imported-1', action: 'created', appended: 2 }]
            }),
            reopenSession: vi.fn().mockResolvedValue({ ok: true, sessionId: 'hapi-imported-1', resumed: true })
        } as unknown as ApiClient

        render(
            <NewSession initialAgent="pi"
                api={piApi}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        fireEvent.click(screen.getByRole('button', { name: 'piImport.inline.choose' }))
        await waitFor(() => expect(screen.getByTestId('select-pi-history')).toBeEnabled())
        fireEvent.click(screen.getByTestId('select-pi-history'))
        fireEvent.click(screen.getByTestId('create'))

        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('hapi-imported-1', true))
        expect(piApi.importPiSessions).toHaveBeenCalledWith({
            sessionIds: ['pi-native-1'],
            cwd: 'C:\\repo',
            machineId: 'machine-1'
        })
        expect(piApi.reopenSession).toHaveBeenCalledWith('hapi-imported-1')
        expect(mocks.spawnSession).not.toHaveBeenCalled()
    })

    it('discards a stale Pi scan after switching machines', async () => {
        savePreferredAgent('pi')
        mocks.piDialogSelection = ['pi-machine-b']
        const machineA = { id: 'machine-a', metadata: { host: 'Machine A' } } as Machine
        const machineB = { id: 'machine-b', metadata: { host: 'Machine B', workspaceRoots: ['C:\\other'] } } as Machine
        let resolveMachineA!: (value: Awaited<ReturnType<ApiClient['getPiSessions']>>) => void
        let resolveMachineB!: (value: Awaited<ReturnType<ApiClient['getPiSessions']>>) => void
        const machineAScan = new Promise<Awaited<ReturnType<ApiClient['getPiSessions']>>>((resolve) => {
            resolveMachineA = resolve
        })
        const machineBScan = new Promise<Awaited<ReturnType<ApiClient['getPiSessions']>>>((resolve) => {
            resolveMachineB = resolve
        })
        const piApi = {
            ...api,
            getPiSessions: vi.fn((_cwd: string | null, selectedMachineId: string) => (
                selectedMachineId === machineA.id ? machineAScan : machineBScan
            )),
            importPiSessions: vi.fn().mockResolvedValue({
                success: true,
                machineId: machineB.id,
                results: [{ piSessionId: 'pi-machine-b', hapiSessionId: 'hapi-machine-b', action: 'created', appended: 1 }]
            }),
            reopenSession: vi.fn().mockResolvedValue({ ok: true, sessionId: 'hapi-machine-b', resumed: true })
        } as unknown as ApiClient

        render(
            <NewSession initialAgent="pi"
                api={piApi}
                machines={[machineA, machineB]}
                initialMachineId={machineA.id}
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        fireEvent.click(screen.getByRole('button', { name: 'piImport.inline.choose' }))
        fireEvent.click(screen.getByTestId('close-pi-history'))
        fireEvent.change(screen.getByRole('textbox', { name: 'newSession.directory' }), { target: { value: 'C:\\other' } })
        fireEvent.click(screen.getByRole('button', { name: 'piImport.inline.choose' }))
        await act(async () => {
            resolveMachineB({
                success: true,
                machineId: machineB.id,
                sessions: [{ id: 'pi-machine-b', title: 'Machine B', cwd: 'C:\\repo', file: 'B.jsonl', modifiedAt: 2, messageCount: 1 }]
            })
            await machineBScan
        })
        await waitFor(() => expect(screen.getByTestId('pi-session-ids')).toHaveTextContent('pi-machine-b'))

        await act(async () => {
            resolveMachineA({
                success: true,
                machineId: machineA.id,
                sessions: [{ id: 'pi-machine-a', title: 'Machine A', cwd: 'C:\\repo', file: 'A.jsonl', modifiedAt: 1, messageCount: 1 }]
            })
            await machineAScan
        })
        expect(screen.getByTestId('pi-session-ids')).toHaveTextContent('pi-machine-b')
        expect(screen.getByTestId('pi-session-ids')).not.toHaveTextContent('pi-machine-a')

        fireEvent.click(screen.getByTestId('select-pi-history'))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('hapi-machine-b', true))
        expect(piApi.importPiSessions).toHaveBeenCalledWith({
            sessionIds: ['pi-machine-b'],
            cwd: 'C:\\repo',
            machineId: machineB.id
        })
    })

    it('refreshes successful Pi imports even when another batch item fails', async () => {
        savePreferredAgent('pi')
        mocks.piDialogSelection = ['pi-native-1', 'pi-native-2']
        const piApi = {
            ...api,
            getPiSessions: vi.fn().mockResolvedValue({
                success: true,
                machineId: 'machine-1',
                sessions: [1, 2].map((index) => ({
                    id: `pi-native-${index}`,
                    title: `Pi ${index}`,
                    cwd: 'C:\\repo',
                    file: `C:\\pi-${index}.jsonl`,
                    modifiedAt: index,
                    messageCount: 1
                }))
            }),
            importPiSessions: vi.fn().mockResolvedValue({
                success: false,
                machineId: 'machine-1',
                results: [
                    { piSessionId: 'pi-native-1', hapiSessionId: 'hapi-1', action: 'created', appended: 1 },
                    { piSessionId: 'pi-native-2', hapiSessionId: 'hapi-2', error: { code: 'session_active', message: 'active' } }
                ]
            })
        } as unknown as ApiClient

        render(
            <NewSession initialAgent="pi"
                api={piApi}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        fireEvent.click(screen.getByRole('button', { name: 'piImport.inline.choose' }))
        await waitFor(() => expect(screen.getByTestId('select-pi-history')).toBeEnabled())
        fireEvent.click(screen.getByTestId('select-pi-history'))

        await waitFor(() => expect(mocks.refetchSessions).toHaveBeenCalled())
        expect(piApi.getPiSessions).toHaveBeenCalledTimes(2)
        expect(mocks.addToast).toHaveBeenCalledWith(expect.objectContaining({
            title: 'piImport.success.title',
            body: 'piImport.success.body'
        }))
        expect(mocks.addToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'piImport.failed.title' }))
    })

    it('does not save changed launch settings when creation fails', async () => {
        mocks.spawnSession.mockResolvedValue({ type: 'error', message: 'spawn failed' })

        render(
            <NewSession
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        fireEvent.click(screen.getByRole('button', { name: 'GPT-6 Luna' }))
        fireEvent.click(screen.getByTestId('create'))

        await waitFor(() => expect(mocks.notification).toHaveBeenCalledWith('error'))
        expect(mocks.onSuccess).not.toHaveBeenCalled()
        expect(loadPreferredLaunchSettings('machine-1', 'codex')).toBeNull()
    })

    it('keeps the browse-return draft ahead of the saved launch preference', async () => {
        mocks.modelPreferences.push(...visibleModels('codex', 'gpt-5.6-terra'))
        savePreferredAgent('claude')
        savePreferredLaunchSettings('machine-1', 'codex', {
            model: 'gpt-5.6-sol',
            cursorSelectedBase: 'auto',
            effort: 'auto',
            modelReasoningEffort: 'xhigh'
        })
        saveNewSessionFormDraft({
            agent: 'codex',
            model: 'gpt-5.6-terra',
            cursorSelectedBase: 'auto',
            machineId: 'machine-1',
            effort: 'auto',
            modelReasoningEffort: 'max',
            serviceTier: 'standard',
            collaborationMode: 'default',
            copilotAgentMode: 'interactive',
            yoloMode: false,
            nativePermissionMode: 'default',
            grokPermissionMode: 'default',
            sessionType: 'simple',
            worktreeName: ''
        })

        render(
            <NewSession initialAgent="claude"
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        await waitFor(() => {
            // The explicit draft model and its supported effort survive.
            expect(screen.getByRole('button', { name: 'GPT-5.6 Terra' })).toHaveAttribute('aria-pressed', 'true')
            expect(within(screen.getByRole('group', { name: 'newSession.effort' })).getByRole('button', { name: 'Max' })).toHaveAttribute('aria-pressed', 'true')
        })
    })

    it('starts Pi at Default even with a remembered model that left the catalog', async () => {
        savePreferredAgent('pi')
        mocks.piModels = [
            { provider: 'openai-codex', modelId: 'gpt-5.6-sol' },
        ]
        savePreferredLaunchSettings('machine-1', 'pi', {
            model: 'openai-codex/stale-model',
            cursorSelectedBase: 'auto',
            effort: 'high',
            modelReasoningEffort: 'default',
        })

        render(
            <NewSession initialAgent="pi"
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        await waitFor(() => {
            expect(screen.getByTestId('model')).toHaveTextContent('auto')
        })
    })

    it('resets a restored effort the Default Pi selection cannot offer', async () => {
        savePreferredAgent('pi')
        mocks.piModels = [
            {
                provider: 'openai-codex',
                modelId: 'gpt-5.6-sol',
                reasoning: true,
                thinkingLevelMap: { xhigh: 'xhigh', max: 'max' },
            },
        ]
        // Default model (auto) renders the effort field without a map, which
        // hides xhigh — the restored hidden level must not survive into create.
        savePreferredLaunchSettings('machine-1', 'pi', {
            model: 'auto',
            cursorSelectedBase: 'auto',
            effort: 'xhigh',
            modelReasoningEffort: 'default',
        })

        render(
            <NewSession initialAgent="pi"
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        await waitFor(() => {
            expect(screen.getByTestId('launch-effort')).toHaveTextContent('auto')
        })
    })

    it('starts Pi at Default and drops its remembered effort when the Default map does not opt in', async () => {
        savePreferredAgent('pi')
        mocks.piModels = [
            {
                provider: 'openai-codex',
                modelId: 'gpt-5.6-sol',
                reasoning: true,
                thinkingLevelMap: { xhigh: 'xhigh', max: 'max' },
            },
        ]
        // The remembered model itself is not restored, so the effort it was
        // saved with (xhigh, map-gated) is reconciled away to auto.
        savePreferredLaunchSettings('machine-1', 'pi', {
            model: 'openai-codex/gpt-5.6-sol',
            cursorSelectedBase: 'auto',
            effort: 'xhigh',
            modelReasoningEffort: 'default',
        })

        render(
            <NewSession initialAgent="pi"
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        await waitFor(() => {
            expect(screen.getByTestId('model')).toHaveTextContent('auto')
            expect(screen.getByTestId('launch-effort')).toHaveTextContent('auto')
        })
    })

    it('does not submit a hidden restored effort when Pi model discovery fails', async () => {
        savePreferredAgent('pi')
        // A failed catalog never resolves the restored model, so the effort
        // field renders with an undefined map and hides xhigh. Creation is not
        // blocked on error (only on loading), so the hidden level must have
        // been reconciled away rather than forwarded.
        mocks.piModels = []
        mocks.piModelsError = 'probe failed'
        savePreferredLaunchSettings('machine-1', 'pi', {
            model: 'openai-codex/gpt-5.6-sol',
            cursorSelectedBase: 'auto',
            effort: 'xhigh',
            modelReasoningEffort: 'default',
        })

        render(
            <NewSession initialAgent="pi"
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        await waitFor(() => {
            expect(screen.getByTestId('launch-effort')).toHaveTextContent('auto')
        })

        act(() => {
            mocks.spawnSession.mockImplementation(async () => ({ type: 'success', sessionId: 'session-1' }))
        })
        fireEvent.click(screen.getByTestId('create'))

        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('session-1', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'pi',
            effort: undefined,
        }))
    })

    it('shows Pi machine models and thinking-level effort and forwards both on create', async () => {
        savePreferredAgent('pi')
        mocks.piModels = [
            { provider: 'openai-codex', modelId: 'gpt-5.6-sol', name: 'GPT-5.6 Sol' },
            { provider: 'opencode-go', modelId: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
        ]

        render(
            <NewSession initialAgent="pi"
                api={api}
                machines={[machine]}
                initialMachineId="machine-1"
                initialDirectory="C:\\repo"
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        await waitFor(() => {
            // Provider-qualified options surfaced through the unified ModelSelector.
            expect(screen.getByTestId('model-options')).toHaveTextContent('GPT-5.6 Sol')
            expect(screen.getByTestId('model-options')).toHaveTextContent('DeepSeek V4 Pro')
        })

        // Select the second provider's model and a thinking level.
        act(() => {
            mocks.spawnSession.mockImplementation(async () => ({ type: 'success', sessionId: 'session-1' }))
        })
        mocks.nextModelValue = 'opencode-go/deepseek-v4-pro'
        fireEvent.click(screen.getByTestId('model'))
        fireEvent.click(screen.getByTestId('create'))

        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('session-1', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'pi',
            model: 'opencode-go/deepseek-v4-pro',
        }))
    })

    it.each([
        { target: machine, directory: 'C:\\repo', model: 'gpt-5.6-sol' },
        { target: secondMachine, directory: 'C:\\new-repo', model: 'gpt-6.1-terra' },
    ])('continues in another folder on $target.id and sends the source reference', async ({ target, directory, model }) => {
        savePreferredAgent('claude')
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'continued-session' })
        const continueFromSession = {
            id: '8d534fba-33d6-4ce4-9d96-64e9e38d61da',
            metadata: {
                path: 'C:\\code',
                host: 'desktop',
                name: 'HAPI interface work',
                flavor: 'codex',
                preferredPermissionMode: 'yolo',
            },
            model: 'gpt-5.6-sol',
            modelReasoningEffort: 'high',
            effort: null,
            serviceTier: 'fast',
            permissionMode: 'yolo',
            collaborationMode: 'default',
        } as unknown as import('@/types/api').Session

        render(
            <NewSession initialAgent="claude"
                api={api}
                machines={[machine, secondMachine]}
                initialMachineId="machine-1"
                initialDirectory={'C:\\repo'}
                continueFromSession={continueFromSession}
                onSuccess={mocks.onSuccess}
                onCancel={() => {}}
            />
        )
        await act(async () => {})

        expect(screen.getByText('newSession.continue.description')).toBeInTheDocument()
        await waitFor(() => expect(screen.getByDisplayValue('all')).toBeChecked())
        if (target !== machine) {
            fireEvent.change(screen.getByRole('textbox', { name: 'newSession.directory' }), { target: { value: directory } })
        }
        fireEvent.click(screen.getByTestId('create'))

        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('continued-session', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            machineId: target.id,
            directory,
            agent: 'codex',
            model,
            modelReasoningEffort: 'high',
            permissionMode: 'yolo',
        }))
        expect(mocks.sendMessage).toHaveBeenCalledWith(
            'continued-session',
            expect.stringContaining('/sessions/8d534fba-33d6-4ce4-9d96-64e9e38d61da'),
            expect.stringMatching(/^local-/)
        )
    })
})

describe('NewSession GLM-branded claude', () => {
    beforeEach(() => {
        mocks.narrowViewport = false
        mocks.popularModels = []
        mocks.codexModelsError = null
        mocks.codexTerraName = 'GPT-6.1 Terra'
        mocks.codexDefaultModelId = 'gpt-6.1-sol'
        mocks.cursorModelsError = null
        mocks.claudeModels = []
        mocks.cursorCurrentModelId = null
        mocks.useRealCatalogHooks = false
        localStorage.clear()
        sessionStorage.clear()
        mocks.spawnSession.mockReset()
        mocks.onSuccess.mockReset()
        mocks.notification.mockReset()
        mocks.checkPathsExists.mockReset()
        mocks.checkPathsExists.mockImplementation(async () => ({
            exists: { 'C:\\repo': true }
        }))
        setClaudeGlmBranded(true)
        mocks.modelPreferences = visibleModels('claude', 'auto', 'glm-5.3')
        mocks.claudeModels = [discoveredGlm]
    })

    afterEach(() => {
        setClaudeGlmBranded(false)
    })

    it.each([false, true])('launches explicit GLM 5.3, returning to native default: %s', async (returnToDefault) => {
        savePreferredAgent('claude')
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'claude-session' })
        render(<NewSession initialAgent="claude" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.getByRole('button', { name: 'newSession.model.agentDefault', description: 'GLM' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByRole('button', { name: 'GLM 5.3' }))
        await waitFor(() => expect(screen.getByRole('button', { name: 'GLM 5.3' })).toHaveAttribute('aria-pressed', 'true'))
        if (returnToDefault) fireEvent.click(screen.getByRole('button', { name: 'newSession.model.agentDefault', description: 'GLM' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'claude', model: returnToDefault ? undefined : 'glm-5.3'
        })))
    })

    it('hides the effort field and never passes the remembered effort', async () => {
        savePreferredAgent('claude')
        savePreferredLaunchSettings('machine-1', 'claude', {
            model: 'auto',
            cursorSelectedBase: 'auto',
            effort: 'high',
            modelReasoningEffort: 'default'
        })
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'claude-session' })
        render(<NewSession initialAgent="claude" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => { }} />)
        await act(async () => {})

        // GLM serves no effort levels, so the field is gone and a value
        // remembered from a pre-branding launch cannot leak into the spawn.
        expect(screen.queryByTestId('launch-effort')).toBeNull()
        fireEvent.click(screen.getByTestId('create'))

        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('claude-session', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'claude',
            effort: undefined
        }))
    })
})

describe('NewSession fork launch defaults', () => {
    beforeEach(() => {
        mocks.modelPreferences = configuredPicker()
        mocks.narrowViewport = false
        mocks.popularModels = []
        mocks.codexModelsError = null
        mocks.codexTerraName = 'GPT-6.1 Terra'
        mocks.codexDefaultModelId = 'gpt-6.1-sol'
        mocks.cursorModelsError = null
        mocks.claudeModels = []
        mocks.cursorCurrentModelId = null
        mocks.useRealCatalogHooks = false
        localStorage.clear()
        sessionStorage.clear()
        mocks.spawnSession.mockReset()
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'fork-session' })
        mocks.onSuccess.mockReset()
        mocks.notification.mockReset()
        mocks.checkPathsExists.mockReset()
        mocks.checkPathsExists.mockImplementation(async () => ({
            exists: { 'C:\\repo': true }
        }))
        mocks.availableAgents.splice(
            0,
            mocks.availableAgents.length,
            ...['agy', 'claude', 'codex', 'dsh', 'copilot', 'cursor', 'grok', 'kimi', 'opencode', 'pi']
                .map((agent) => ({ agent, available: true, defaultModelName: undefined }))
        )
        mocks.cursorModels = [{ modelId: 'composer-2.5' }, { modelId: 'grok-4.7' }]
        mocks.cursorSkus = [{ modelId: 'composer-2.5-fast' }, { modelId: 'grok-4.7-xhigh' }, { modelId: 'grok-4.7-xhigh-fast' }]
        mocks.cursorModelsLoading = false
        mocks.agyModels = [{ modelId: 'gemini-3.6-flash-low', name: 'Gemini 3.6 Flash (Low)' }]
        savePreferredAgent('codex')
    })

    it('lands a fresh Claude form on its YOLO-equivalent despite a remembered Default', async () => {
        savePreferredAgent('claude')
        savePreferredLaunchSettings('machine-1', 'claude', {
            model: 'auto',
            cursorSelectedBase: 'auto',
            effort: 'auto',
            modelReasoningEffort: 'default',
            permissionMode: 'default'
        })
        render(<NewSession initialAgent="claude" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => { }} />)
        await act(async () => {})

        // Fork: remembered permission modes no longer pin the form; every
        // fresh launch opens on the flavor's own YOLO-equivalent.
        expect(screen.queryByText('misc.permissionMode')).toBeNull()
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'claude-session' })
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ permissionMode: 'bypassPermissions' })))
    })

    it('lands a fresh Codex form on YOLO with no stored preference', async () => {
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => { }} />)
        await act(async () => {})

        expect(screen.queryByText('misc.permissionMode')).toBeNull()
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'codex-session' })
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ permissionMode: 'yolo' })))
    })

    it.each(['standard', 'fast'] as const)('submits the selected Codex %s badge', async (serviceTier) => {
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'speed-session' })
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => { }} />)
        await act(async () => {})

        expect(screen.queryByText('newSession.collaborationMode')).toBeNull()
        expect(screen.getByRole('button', { name: 'misc.fastModeFast' })).toHaveAttribute('aria-pressed', 'true')
        if (serviceTier === 'standard') fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeStandard' }))
        expect(screen.getByRole('button', { name: serviceTier === 'fast' ? 'misc.fastModeFast' : 'misc.fastModeStandard' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-6.1-terra', modelReasoningEffort: undefined, serviceTier, permissionMode: 'yolo' })))
    })

    it('uses Codex default for GPT-6.1 Sol after switching through Terra and GPT-6 Sol', async () => {
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6.1 Sol' }))
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6 Sol' }))
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6.1 Sol' }))
        expect(within(screen.getByRole('group', { name: 'newSession.effort' })).getByRole('button', { pressed: true })).toHaveTextContent('High')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-6.1-sol', modelReasoningEffort: undefined, serviceTier: 'fast' })))
    })

    it('launches GPT-6 Sol with Medium after selecting the second badge', async () => {
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6 Sol' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-6-sol', modelReasoningEffort: undefined, serviceTier: 'fast' })))
    })

    it('uses each saved model effort and allows a one-launch override', async () => {
        mocks.modelPreferences = [
            { agent: 'codex', modelId: 'gpt-6.1-terra', showInAll: true, pinned: true, alias: 'Work', reasoningEffort: 'high' },
            { agent: 'codex', modelId: 'gpt-6.1-sol', showInAll: true, pinned: true, alias: null, reasoningEffort: 'low' }
        ]
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByRole('button', { name: 'Work' })).toBeVisible())
        const effort = screen.getByRole('group', { name: 'newSession.effort' })
        expect(within(effort).getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6.1 Sol' }))
        expect(within(effort).getByRole('button', { name: 'Low' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(within(effort).getByRole('button', { name: 'High' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-6.1-sol', modelReasoningEffort: 'high' })))
    })

    it('launches the explicitly selected Codex effort', async () => {
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        const effort = screen.getByRole('group', { name: 'newSession.effort' })
        fireEvent.click(within(effort).getByRole('button', { name: 'High' }))
        expect(within(effort).getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-6.1-terra', modelReasoningEffort: 'high', serviceTier: 'fast' })))
    })

    it('keeps Terra Medium while Standard speed is chosen manually', async () => {
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.getByRole('button', { name: 'GPT-6.1 Terra' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeStandard' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-6.1-terra', modelReasoningEffort: undefined, serviceTier: 'standard' })))
    })

    it('ignores the previously used Codex model and speed', async () => {
        savePreferredLaunchSettings('machine-1', 'codex', {
            model: 'gpt-6.1-sol', cursorSelectedBase: 'auto', effort: 'auto',
            modelReasoningEffort: 'low', serviceTier: 'standard'
        })
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.getByRole('button', { name: 'GPT-6.1 Terra' })).toHaveAttribute('aria-pressed', 'true')
        expect(within(screen.getByRole('group', { name: 'newSession.effort' })).getByRole('button', { pressed: true })).toHaveTextContent('Low')
        expect(screen.getByRole('button', { name: 'misc.fastModeFast' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-6.1-terra', modelReasoningEffort: undefined, serviceTier: 'fast' })))
    })

    it('falls back to GPT-6.1 Terra when a remembered Codex model leaves the catalog', async () => {
        savePreferredLaunchSettings('machine-1', 'codex', {
            model: 'retired-model', cursorSelectedBase: 'auto', effort: 'auto', modelReasoningEffort: 'default'
        })
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        await waitFor(() => expect(screen.getByRole('button', { name: 'GPT-6.1 Terra' })).toHaveAttribute('aria-pressed', 'true'))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-6.1-terra', modelReasoningEffort: undefined, serviceTier: 'fast' })))
    })

    it('does not restore the removed Astra quick pick', async () => {
        savePreferredLaunchSettings('machine-1', 'codex', {
            model: 'gpt-6-astra', cursorSelectedBase: 'auto', effort: 'auto', modelReasoningEffort: 'default'
        })
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.getByRole('button', { name: 'GPT-6.1 Terra' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.queryByRole('button', { name: 'GPT-6 Astra' })).toBeNull()
    })

    it('drops Fast when switching to a Codex model without a fast tier', async () => {
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'standard-session' })
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => { }} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeFast' }))
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6 Luna' }))
        expect(screen.queryByRole('button', { name: 'misc.fastModeFast' })).toBeNull()
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-6-luna', serviceTier: undefined })))
    })

    it.each([
        { label: 'Grok 4.7', model: 'grok-4.7-xhigh-fast', speed: 'fast' },
        { label: 'Grok 4.7', model: 'grok-4.7-xhigh', speed: 'standard' },
        { label: 'Composer 2.5', model: 'composer-2.5-fast', speed: 'fast' },
        { label: 'Composer 2.5', model: 'composer-2.5', speed: 'standard' },
    ])('launches Cursor $label with $speed and YOLO', async ({ label, model, speed }) => {
        savePreferredAgent('cursor')
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'fork-session' })
        render(<NewSession initialAgent="cursor" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => { }} />)
        await act(async () => {})

        expect(screen.queryByText('cursorImport.inline.title')).toBeNull()
        expect(screen.queryByRole('button', { name: 'cursorImport.inline.choose' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: label }))
        expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true')
        if (model.includes('xhigh')) fireEvent.click(screen.getByRole('button', { name: 'XHigh' }))
        expect(screen.getByRole('button', { name: 'misc.fastModeStandard' })).toHaveAttribute('aria-pressed', 'true')
        if (speed === 'fast') fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeFast' }))
        expect(screen.queryByText('newSession.yolo')).toBeNull()

        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.onSuccess).toHaveBeenCalledWith('fork-session', true))
        expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'cursor', model, permissionMode: 'yolo', serviceTier: undefined }))
    })


    it('keeps a restored Cursor effort when enabling advertised Fast', async () => {
        savePreferredAgent('cursor')
        mocks.cursorModels = [{ modelId: 'grok-4.7' }]
        mocks.cursorSkus = [{ modelId: 'grok-4.7-high' }, { modelId: 'grok-4.7-high-fast' }]
        saveNewSessionFormDraft({
            agent: 'cursor', model: 'grok-4.7-high', cursorSelectedBase: 'auto', machineId: 'machine-1',
            effort: 'auto', modelReasoningEffort: 'default', serviceTier: 'standard', collaborationMode: 'default',
            copilotAgentMode: 'interactive', yoloMode: false, nativePermissionMode: 'yolo',
            grokPermissionMode: 'default', sessionType: 'simple', worktreeName: ''
        })
        render(<NewSession initialAgent="cursor" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeFast' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'grok-4.7-high-fast' })))
    })

    it('uses All agents as a filter and launches the explicitly selected executor/model without carrying Fast', async () => {
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'pair-session' })
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.getByRole('radio', { name: 'newSession.allAgents' })).toBeChecked()
        fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeFast' }))
        fireEvent.click(screen.getByRole('button', { name: 'Composer 2.5' }))
        expect(screen.getByRole('radio', { name: 'newSession.allAgents' })).toBeChecked()
        expect(screen.getByRole('button', { name: 'Composer 2.5' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByRole('radio', { name: 'Cursor' }))
        expect(screen.queryByRole('button', { name: 'GPT-6 Luna' })).toBeNull()
        fireEvent.click(screen.getByRole('radio', { name: 'newSession.allAgents' }))
        expect(screen.getByRole('button', { name: 'Composer 2.5' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'cursor', model: 'composer-2.5', serviceTier: undefined })))
    })

    it('keeps the create-page Codex default independent of the CLI catalog default', async () => {
        mocks.codexDefaultModelId = 'gpt-6-luna'
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.getByRole('button', { name: 'GPT-6.1 Terra' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('button', { name: 'GPT-6.1 Sol' })).toHaveAttribute('aria-pressed', 'false')
        expect(screen.getByRole('button', { name: 'misc.fastModeFast' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        fireEvent.click(screen.getByRole('radio', { name: 'newSession.allAgents' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', model: 'gpt-6.1-terra', modelReasoningEffort: undefined, serviceTier: 'fast' })))
    })

    it.each(['codex', 'minimax'] as const)('distinguishes identical model labels by executor and launches %s', async agent => {
        mocks.availableAgents.push({ agent: 'minimax', available: true, defaultModelName: 'GPT-6 Luna' })
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        expect(screen.getAllByRole('button', { name: 'GPT-6 Luna' })).toHaveLength(2)
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6 Luna', description: agent === 'codex' ? 'Codex' : 'MiniMax Code' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent, model: agent === 'codex' ? 'gpt-6-luna' : undefined, serviceTier: undefined })))
    })

    it('keeps Cursor native default distinct from an explicit Grok effort and speed', async () => {
        mocks.modelPreferences = visibleModels('cursor', 'auto', 'grok-4.7')
        savePreferredAgent('cursor')
        mocks.availableAgents.find((entry) => entry.agent === 'cursor')!.defaultModelName = 'Grok 4.7 256K Extra High Fast'
        mocks.cursorCurrentModelId = 'grok-4.7[fast=true,reasoning_effort=xhigh]'
        mocks.cursorModels = [{ modelId: 'grok-4.7' }, { modelId: 'composer-2.5' }]
        mocks.cursorSkus = [{ modelId: 'grok-4.7-xhigh' }, { modelId: 'grok-4.7-xhigh-fast' }, { modelId: 'composer-2.5' }, { modelId: 'composer-2.5-fast' }]
        mocks.spawnSession.mockResolvedValue({ type: 'success', sessionId: 'cursor-session' })
        render(<NewSession initialAgent="cursor" api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('radio', { name: 'Cursor' }))

        expect(screen.getByRole('button', { name: 'newSession.model.agentDefault' })).toHaveAttribute('aria-pressed', 'true')
        const grok = screen.getByRole('button', { name: 'Grok 4.7' })
        expect(grok).toHaveAttribute('aria-pressed', 'false')
        fireEvent.click(grok)
        fireEvent.click(screen.getByRole('button', { name: 'XHigh' }))
        fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeFast' }))
        fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeStandard' }))
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            agent: 'cursor', model: 'grok-4.7-xhigh', serviceTier: undefined
        })))
    })

    it('hides Cursor Speed without an advertised fast counterpart and launches the standard wire', async () => {
        mocks.cursorModels = [{ modelId: 'composer-2.5' }]
        mocks.cursorSkus = []
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'Composer 2.5' }))
        expect(screen.queryByRole('button', { name: 'misc.fastModeFast' })).toBeNull()
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'cursor', model: 'composer-2.5', serviceTier: undefined })))
    })

    it('uses advertised ACP speed wires without changing the selected model', async () => {
        mocks.modelPreferences = visibleModels('cursor', 'composer-2.5[fast=false]')
        mocks.cursorModels = [{ modelId: 'composer-2.5[fast=false]' }, { modelId: 'composer-2.5[fast=true]' }]
        mocks.cursorSkus = []
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'Composer 2.5' }))
        fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeFast' }))
        expect(screen.getByRole('button', { name: 'Composer 2.5' })).toHaveAttribute('aria-pressed', 'true')
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'cursor', model: 'composer-2.5[fast=true]' })))
    })

    it('resets to Cursor native settings when filtering from Codex even if discovery fails', async () => {
        mocks.cursorModelsError = 'Discovery unavailable'
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6.1 Sol' }))
        fireEvent.click(screen.getByRole('button', { name: 'misc.fastModeFast' }))
        fireEvent.click(screen.getByRole('radio', { name: 'Cursor' }))
        expect(screen.queryByRole('button', { name: 'misc.fastModeFast' })).toBeNull()
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'cursor', model: undefined, serviceTier: undefined })))
    })

    it.each([true, false])('orders model groups by agent regardless of usage (MiniMax available: %s)', async minimaxAvailable => {
        mocks.modelPreferences.push(...visibleModels('claude', 'auto', 'glm-5.3'))
        setClaudeGlmBranded(true)
        mocks.claudeModels = [discoveredGlm]
        mocks.availableAgents.push({ agent: 'minimax', available: minimaxAvailable, defaultModelName: 'MiniMax M3.1-Flash-Preview' })
        mocks.popularModels = [
            { agent: 'cursor', model: 'composer-2.5', sessionCount: 20, lastUsedAt: 200 },
            { agent: 'opencode', model: 'opencode-go/muse-spark-1.3-contributor', sessionCount: 10, lastUsedAt: 300 },
        ]
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory="C:\\repo" onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        const choices = screen.getByRole('region', { name: 'newSession.model' })
        expect(within(choices).getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['GPT-6.1 Terra', 'GPT-6 Sol', 'GPT-6.1 Sol', 'GPT-6 Luna', 'newSession.model.agentDefault', 'GLM 5.3', 'Gemini 4 Argon', 'Muse Spark 1.3', 'DeepSeek V4.1 Flash', 'Gemini 3.8 Flash (High)', 'newSession.model.agentDefault', 'Composer 2.5', 'Grok 4.7', ...(minimaxAvailable ? ['MiniMax M3.1-Flash-Preview'] : [])])
        expect(screen.getByRole('button', { name: 'GPT-6.1 Terra' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('button', { name: 'GPT-6.1 Terra' }).querySelector('svg')).not.toBeNull()
        expect(screen.getByRole('button', { name: 'GPT-6 Luna' })).toBeVisible()
        if (minimaxAvailable) {
            fireEvent.click(screen.getByRole('button', { name: 'MiniMax M3.1-Flash-Preview' }))
            expect(screen.getByRole('button', { name: 'MiniMax M3.1-Flash-Preview' })).toHaveAttribute('aria-pressed', 'true')
            expect(within(choices).getAllByRole('button')[0]).toHaveAttribute('aria-label', 'GPT-6.1 Terra')
        }
        fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
        expect(screen.getByRole('button', { name: 'GPT-6 Luna' }).querySelector('svg')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'GPT-6 Luna' }))
        fireEvent.click(screen.getByRole('radio', { name: 'newSession.allAgents' }))
        expect(screen.getByRole('button', { name: 'GPT-6 Luna' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('button', { name: 'GPT-6.1 Sol' })).toBeVisible()
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', model: 'gpt-6-luna' })))
    })

    it('shows configured choices on mobile with no selected filter, supports clearing an agent and preserves the launched pair', async () => {
        mocks.modelPreferences = [
            ...visibleModels('codex', 'gpt-6-luna', 'gpt-6.1-sol'),
            { agent: 'opencode', modelId: 'opencode-go/deepseek-v4.1-flash', pinned: false, alias: null, showInAll: true },
            { agent: 'opencode', modelId: 'opencode-go/muse-spark-1.3-contributor', pinned: false, alias: null, showInAll: true },
        ]
        mocks.directoryExists = true
        mocks.opencodeModelsLoading = false
        mocks.opencodeVariantsLoading = false
        mocks.narrowViewport = true
        mocks.popularModels = [
            { agent: 'codex', model: 'gpt-6.1-sol', sessionCount: 20, lastUsedAt: 200 },
            { agent: 'opencode', model: 'opencode-go/muse-spark-1.3-contributor', sessionCount: 10, lastUsedAt: 300 },
        ]
        render(<NewSession api={api} machines={[machine]} initialMachineId="machine-1" initialDirectory={'C:\\repo'} onSuccess={mocks.onSuccess} onCancel={() => {}} />)
        await act(async () => {})
        const agentPicker = within(screen.getByRole('group', { name: 'newSession.agent' }))
        expect(screen.queryByLabelText('newSession.allAgents')).toBeNull()
        expect(agentPicker.getAllByRole('radio').every(input => !(input as HTMLInputElement).checked)).toBe(true)
        expect(screen.getByRole('button', { name: 'Muse Spark 1.3' })).toBeVisible()
        expect(screen.getByRole('button', { name: 'Muse Spark 1.3' })).not.toHaveTextContent('(Medium)')
        expect(screen.getByRole('button', { name: 'GPT-6 Luna' })).toBeVisible()
        fireEvent.click(screen.getByRole('radio', { name: 'OpenCode' }))
        expect(screen.getByRole('radio', { name: 'OpenCode' })).toBeChecked()
        expect(screen.getByRole('button', { name: 'DeepSeek V4.1 Flash' })).toBeVisible()
        expect(screen.queryByRole('button', { name: 'GPT-6.1 Sol' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Muse Spark 1.3' }))
        fireEvent.click(screen.getByRole('radio', { name: 'OpenCode' }))
        expect(agentPicker.getAllByRole('radio').every(input => !(input as HTMLInputElement).checked)).toBe(true)
        expect(screen.getByRole('button', { name: 'GPT-6.1 Sol' })).toBeVisible()
        expect(screen.getByRole('button', { name: 'Muse Spark 1.3' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByTestId('create')).toBeEnabled()
        fireEvent.click(screen.getByTestId('create'))
        await waitFor(() => expect(mocks.spawnSession).toHaveBeenCalledWith(expect.objectContaining({ agent: 'opencode', model: 'opencode-go/muse-spark-1.3-contributor', modelReasoningEffort: 'medium', serviceTier: undefined })))
    })

})
