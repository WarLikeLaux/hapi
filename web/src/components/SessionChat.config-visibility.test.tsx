import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import type { ApiClient } from '@/api/client'
import type { Session } from '@/types/api'
import { I18nProvider } from '@/lib/i18n-context'
import { ToastProvider } from '@/lib/toast-context'
import { SessionChat } from './SessionChat'

type ComposerProps = {
    model?: string | null
    opencodeCurrentEffort?: string | null
    availableModelOptions?: Array<{ value: string; label: string }>
    availableModelReasoningEffortOptions?: Array<{ value: string; name?: string }>
    opencodePinnedModelIds?: string[]
    onModelChange?: unknown
    onEffortChange?: unknown
    onModelReasoningEffortChange?: unknown
}

const state = vi.hoisted(() => ({ captured: null as ComposerProps | null }))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useNavigate: () => async () => {}
}))

vi.mock('@/components/AssistantChat/HappyComposer', () => ({
    HappyComposer: (props: ComposerProps) => {
        state.captured = props
        return null
    }
}))

class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
}
if (typeof globalThis.ResizeObserver === 'undefined') {
    ;(globalThis as Record<string, unknown>).ResizeObserver = ResizeObserverStub
}
if (typeof Element.prototype.scrollTo !== 'function') {
    Element.prototype.scrollTo = function scrollTo() {}
}

const ok = (extra: Record<string, unknown> = {}) => ({ success: true, ...extra })

const api = {
    getSessionCodexModels: vi.fn(async () => ok({ models: [] })),
    getMachineCodexModels: vi.fn(async () => ok({ models: [] })),
    getSessionCursorModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getMachineAgyModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getMachineClaudeModels: vi.fn(async () => ok({ availableModels: [] })),
    getModelPreferences: vi.fn(async () => ({ preferences: [] })),
    getSessionOpencodeModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getMachineOpencodeModelsForCwd: vi.fn(),
    getSessionOpencodeReasoningEffortOptions: vi.fn(async () => ok({ options: [], currentValue: null })),
    getSessionGrokModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getSessionGrokReasoningEffortOptions: vi.fn(async () => ok({ options: [], currentValue: null })),
    getSessionCopilotModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getSessionCopilotReasoningEffortOptions: vi.fn(async () => ok({ options: [], currentValue: null })),
    getSessionKimiModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getSessionKimiReasoningEffortOptions: vi.fn(async () => ok({ options: [], currentValue: null })),
    getSessionDshModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    getMachineDshModels: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    callPiEndpoint: vi.fn(async () => ok({ availableModels: [], currentModelId: null })),
    fetchTranscriptionProviders: vi.fn(async () => [])
} as unknown as ApiClient

function makeSession(flavor: string | null, local: boolean, shared = false): Session {
    return {
        id: 'ses-visibility',
        active: true,
        thinking: false,
        activeTurnStartedAt: null,
        metadata: {
            flavor,
            capabilities: shared ? { concurrentClients: true } : undefined
        },
        agentState: { controlledByUser: local, requests: {}, completedRequests: {} }
    } as unknown as Session
}

function shell(session: Session): ReactNode {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchInterval: false } } })
    return (
        <QueryClientProvider client={queryClient}>
            <I18nProvider>
                <ToastProvider>
                    <SessionChat
                        api={api}
                        session={session}
                        messages={[]}
                        messagesWarning={null}
                        hasMoreMessages={false}
                        isSyncingTail={false}
                        isCatchingUpFromCache={false}
                        cachedTailFirstFrame={false}
                        isLoadingMoreMessages={false}
                        isSending={false}
                        viewMode="tail"
                        messagesVersion={0}
                        historyVersion={0}
                        tailRevision={0}
                        onBack={() => {}}
                        onRefresh={() => {}}
                        onLoadMore={async () => 'terminal-stop' as never}
                        onCancelLoadMore={() => {}}
                        onSend={async () => false}
                        onViewModeChange={() => {}}
                    />
                </ToastProvider>
            </I18nProvider>
        </QueryClientProvider>
    )
}

afterEach(() => {
    cleanup()
    state.captured = null
})

it('gives the header and composer the saved Codex alias and HAPI fallback', async () => {
    const model = 'gpt-6.1-terra'
    vi.mocked(api.getSessionCodexModels).mockResolvedValueOnce({
        success: true, models: [{ id: model, displayName: 'GPT-6.1-Terra', isDefault: true }]
    })
    vi.mocked(api.getModelPreferences).mockResolvedValueOnce({
        agentOrder: [],
        preferences: [{ agent: 'codex', modelId: model, pinned: true, alias: 'Astra Work' }]
    })
    render(shell({ ...makeSession('codex', false, true), model, modelReasoningEffort: 'high' }))
    await waitFor(() => {
        expect(state.captured?.availableModelOptions).toEqual([
            { value: model, label: 'GPT-6.1 Terra', alias: 'Astra Work' }
        ])
        expect(screen.getByTestId('session-header-model')).toHaveTextContent('Astra Work (High)')
    })
})

it('combines OpenCode session discovery with the user’s model preferences', async () => {
    const model = 'opencode-go/deepseek-v4.1-flash'
    const pinned = 'opencode-go/muse-spark-1.3-contributor'
    const hidden = 'opencode-go/gemini-4-argon'
    const fable = 'anthropic/claude-fable-5'
    vi.mocked(api.getSessionOpencodeModels).mockResolvedValueOnce({
        success: true,
        currentModelId: model,
        availableModels: [
            { modelId: fable, name: 'Anthropic / Claude Fable 5' },
            { modelId: hidden, name: 'Gemini Argon' },
            { modelId: model, name: 'OpenCode Go / DeepSeek V4.1 Flash 1017' },
            { modelId: pinned, name: 'OpenCode Go / Muse Spark 1.3 Contributor' },
        ]
    })
    vi.mocked(api.getModelPreferences).mockResolvedValueOnce({
        agentOrder: [],
        preferences: [
            { agent: 'opencode', modelId: pinned, pinned: true, alias: null },
            { agent: 'opencode', modelId: model, pinned: false, alias: 'DeepSeek (Home)' },
            { agent: 'opencode', modelId: hidden, pinned: true, hidden: true, alias: null },
        ]
    })
    vi.mocked(api.getSessionOpencodeReasoningEffortOptions).mockResolvedValueOnce({
        success: true,
        currentModelId: model,
        options: [{ value: 'low', name: 'Low' }, { value: 'max', name: 'Max' }],
        currentValue: 'max',
    })

    render(shell(makeSession('opencode', false)))
    await waitFor(() => {
        expect(state.captured?.model).toBe(model)
        expect(state.captured?.opencodeCurrentEffort).toBe('max')
        expect(state.captured?.opencodePinnedModelIds).toEqual([pinned])
        expect(state.captured?.availableModelOptions).toEqual([
            { value: pinned, label: 'Muse Spark 1.3' },
            { value: fable, label: 'Anthropic / Claude Fable 5' },
            { value: model, label: 'DeepSeek (Home)' },
        ])
        expect(state.captured?.availableModelReasoningEffortOptions).toEqual([
            { value: 'low', name: 'Low' }, { value: 'max', name: 'Max' }
        ])
    })
})

it('offers the current project catalog in an OpenCode session with a stale ACP catalog', async () => {
    const retired = 'opencode-go/muse-ember-1.1-free'
    const replacement = 'opencode-go/muse-ember-1.1'
    vi.mocked(api.getSessionOpencodeModels).mockResolvedValueOnce({
        success: true,
        currentModelId: retired,
        availableModels: [{ modelId: retired }],
    })
    vi.mocked(api.getMachineOpencodeModelsForCwd).mockResolvedValueOnce({
        success: true,
        availableModels: [{ modelId: replacement, name: 'OpenCode Go / Muse Ember 1.1' }],
    })
    const session = makeSession('opencode', false)
    session.metadata = { ...session.metadata!, machineId: 'runner', path: '/project' }
    session.model = retired

    render(shell(session))
    await waitFor(() => {
        expect(state.captured?.model).toBe(retired)
        expect(state.captured?.availableModelOptions).toEqual([{ value: replacement, label: 'OpenCode Go / Muse Ember 1.1' }])
    })
    expect(api.getMachineOpencodeModelsForCwd).toHaveBeenCalledWith('runner', '/project')
})

const FLAVORS = [
    'agy', 'claude', 'codex', 'dsh', 'copilot', 'cursor',
    'gemini', 'grok', 'kimi', 'opencode', 'pi', 'unknown', null
] as const

type Op = 'model' | 'effort' | 'modelReasoningEffort'
const PROP: Record<Op, keyof ComposerProps> = {
    model: 'onModelChange',
    effort: 'onEffortChange',
    modelReasoningEffort: 'onModelReasoningEffortChange'
}

// Visibility on HEAD with an active session and empty catalogs. `true` means
// the composer receives a handler, so the control is offered.
const HEAD_VISIBLE: Record<Op, Record<string, boolean>> = {
    model: {
        agy: true, claude: true, codex: true, dsh: true, copilot: true,
        cursor: false, gemini: true, grok: true, kimi: true, opencode: true,
        pi: true, unknown: true, null: true
    },
    effort: {
        agy: false, claude: true, codex: true, dsh: true, copilot: false,
        cursor: true, gemini: true, grok: false, kimi: false, opencode: true,
        pi: true, unknown: true, null: true
    },
    modelReasoningEffort: {
        agy: false, claude: false, codex: true, dsh: true, copilot: false,
        cursor: false, gemini: false, grok: false, kimi: false, opencode: true,
        pi: false, unknown: false, null: false
    }
}

// Flavors that lose the control while a single local client drives the session.
const HEAD_LOCAL_HIDDEN: Record<Op, ReadonlySet<string>> = {
    model: new Set(['codex', 'cursor', 'grok', 'copilot', 'claude', 'kimi', 'opencode']),
    effort: new Set(['agy', 'grok', 'copilot', 'kimi', 'claude']),
    modelReasoningEffort: new Set(['codex', 'opencode', 'dsh'])
}

function isVisible(op: Op): boolean {
    const handler = state.captured?.[PROP[op]]
    return handler !== undefined && handler !== null
}

describe('SessionChat config control visibility', () => {
    for (const op of ['model', 'effort', 'modelReasoningEffort'] as const) {
        it(`pins ${op} visibility for every flavor and local state`, { timeout: 15_000 }, async () => {
            for (const flavor of FLAVORS) {
                const key = String(flavor)
                for (const local of [false, true]) {
                    render(shell(makeSession(flavor, local)))
                    const want = HEAD_VISIBLE[op][key] && !(local && HEAD_LOCAL_HIDDEN[op].has(key))
                    expect(isVisible(op), `${op} flavor=${key} local=${local}`).toBe(want)
                    cleanup()
                    state.captured = null
                }
            }
        })

        it(`keeps ${op} visible for a shared session even when controlledByUser is true`, { timeout: 15_000 }, async () => {
            for (const flavor of FLAVORS) {
                const key = String(flavor)
                render(shell(makeSession(flavor, true, true)))
                expect(isVisible(op), `${op} flavor=${key} shared`).toBe(HEAD_VISIBLE[op][key])
                cleanup()
                state.captured = null
            }
        })
    }
})
