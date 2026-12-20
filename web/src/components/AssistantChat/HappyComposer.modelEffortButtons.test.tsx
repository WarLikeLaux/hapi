import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode, TextareaHTMLAttributes } from 'react'
import { useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/lib/i18n-context'
import { setClaudeGlmBranded } from '@/lib/claudeGlmBranding'
import type { PendingSchedule } from '@/components/AssistantChat/ScheduleTimePicker'
import type { ComposerSendIntent } from '@/lib/messageDelivery'
import type { ComposerToolbarLayout } from '@/hooks/useComposerToolbarLayout'
import { HappyComposer } from './HappyComposer'

/**
 * Focused harness for the generic model/effort value buttons and the
 * settings-sheet section order. Reuses the assistant-ui mock strategy from
 * HappyComposer.sendError.test.tsx but keeps ComposerButtons unmocked so the
 * new value buttons are exercised for real.
 */
type FakeAttachment = { id: string; status: { type: 'complete' } }
type MockComposerInputProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
    asChild?: boolean
    maxRows?: number
    submitOnEnter?: boolean
    cancelOnEscape?: boolean
}
type FakeRuntimeState = {
    composer: { text: string; attachments: FakeAttachment[] }
    thread: { isRunning: boolean; isDisabled: boolean }
}

const runtime = vi.hoisted(() => ({
    snapshot: {
        composer: { text: '', attachments: [] as FakeAttachment[] },
        thread: { isRunning: false, isDisabled: false },
    } as FakeRuntimeState,
    setSnapshot: null as null | ((updater: (current: FakeRuntimeState) => FakeRuntimeState) => void),
    pendingSendIntentRef: { current: 'default' },
    sentIntents: [] as ComposerSendIntent[],
    narrowViewport: false,
    toolbarLayout: null as ComposerToolbarLayout | null,
    cancelRun: vi.fn(),
}))

vi.mock('@assistant-ui/react', async () => {
    const React = await import('react')
    return {
        useAui: () => ({
            composer: () => ({
                setText: (text: string) => {
                    runtime.setSnapshot!((current) => ({
                        ...current,
                        composer: { ...current.composer, text },
                    }))
                },
                send: () => {
                    const intent = runtime.pendingSendIntentRef?.current ?? 'default'
                    runtime.sentIntents.push(intent as ComposerSendIntent)
                    if (runtime.pendingSendIntentRef) runtime.pendingSendIntentRef.current = 'default'
                    runtime.setSnapshot!((current) => ({
                        ...current,
                        composer: { text: '', attachments: [] },
                    }))
                },
                addAttachment: async () => {},
            }),
            thread: () => ({ cancelRun: runtime.cancelRun }),
        }),
        useAuiState: (selector: (state: typeof runtime.snapshot) => unknown) => selector(runtime.snapshot),
        ComposerPrimitive: {
            Root: ({ children, onSubmit }: { children: ReactNode; onSubmit?: () => void }) => (
                <form onSubmit={onSubmit}>{children}</form>
            ),
            AddAttachment: ({ children }: { children: ReactNode }) => <>{children}</>,
            Input: React.forwardRef<HTMLTextAreaElement, MockComposerInputProps>(
                ({
                    asChild: _asChild,
                    onChange,
                    maxRows: _maxRows,
                    submitOnEnter: _submitOnEnter,
                    cancelOnEscape: _cancelOnEscape,
                    ...props
                }, ref) => (
                    <textarea
                        {...props}
                        ref={ref}
                        value={runtime.snapshot.composer.text}
                        onChange={(event) => {
                            runtime.setSnapshot!((current) => ({
                                ...current,
                                composer: { ...current.composer, text: event.target.value },
                            }))
                        }}
                    />
                ),
            ),
        },
    }
})
vi.mock('@/hooks/useComposerToolbarLayout', async () => {
    const actual = await import('@/hooks/useComposerToolbarLayout')
    return {
        ...actual,
        useComposerToolbarLayout: () => ({ layout: runtime.toolbarLayout ?? actual.DEFAULT_COMPOSER_TOOLBAR_LAYOUT }),
    }
})
vi.mock('@/hooks/useNarrowViewport', () => ({
    useNarrowViewport: () => runtime.narrowViewport,
}))
vi.mock('@/hooks/useComposerDraft', () => ({
    useComposerDraft: () => ({ sessionId: undefined, complete: true, restoredAny: false, hasStoredAttachments: false }),
}))
vi.mock('@/hooks/useComposerEnterBehavior', () => ({
    useComposerEnterBehavior: () => ({ composerEnterBehavior: 'send' }),
    getEffectiveComposerEnterBehavior: (behavior: string, isTouch: boolean) => isTouch ? 'newline' : behavior,
}))
vi.mock('@/hooks/usePlatform', () => ({ usePlatform: () => ({ haptic: { impact: () => {}, notification: () => {} }, isTouch: false }) }))
vi.mock('@/hooks/usePWAInstall', () => ({ usePWAInstall: () => ({ isStandalone: false, isIOS: false }) }))
vi.mock('@/hooks/useActiveWord', () => ({ useActiveWord: () => null }))
vi.mock('@/hooks/useActiveSuggestions', () => ({ useActiveSuggestions: () => [[], -1, () => {}, () => {}, () => {}] }))
vi.mock('@/components/ChatInput/FloatingOverlay', () => ({ FloatingOverlay: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/components/ChatInput/Autocomplete', () => ({ Autocomplete: () => null }))
vi.mock('@/components/AssistantChat/StatusBar', async (importOriginal) => ({
    ...await importOriginal<typeof import('./StatusBar')>(),
    StatusBar: () => null,
}))

function renderComposer(agentFlavor: string, overrides: Partial<Parameters<typeof HappyComposer>[0]> = {}) {
    render(
        <I18nProvider>
            <HappyComposer
                sessionId="composer-test"
                disabled={false}
                agentFlavor={agentFlavor}
                model="claude-sonnet-4"
                effort="high"
                permissionMode="default"
                onModelChange={vi.fn()}
                onEffortChange={vi.fn()}
                onPermissionModeChange={vi.fn()}
                availableModelOptions={[{ value: 'claude-sonnet-4', label: 'Sonnet 4' }]}
                pendingSendIntentRef={runtime.pendingSendIntentRef as { current: ComposerSendIntent }}
                {...overrides}
            />
        </I18nProvider>
    )
}

describe('HappyComposer generic model/effort value buttons', () => {
    afterEach(() => {
        cleanup()
        setClaudeGlmBranded(false)
        runtime.setSnapshot = null
        runtime.narrowViewport = false
        runtime.toolbarLayout = null
        runtime.snapshot.thread.isRunning = false
        runtime.cancelRun.mockClear()
        localStorage.removeItem('hapi.fue.v1.rich-composer-mentions')
        runtime.snapshot.thread.isDisabled = false
        runtime.sentIntents = []
    })

    it('shows the model pill with inline effort for Claude on wide viewports', () => {
        renderComposer('claude')
        expect(screen.getByText('Sonnet 4 (High)')).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'High' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy()
    })

    it('shows the same OpenCode model label in the composer and above the effort picker', () => {
        const model = 'opencode-go/deepseek-v4.1-flash'
        const label = 'DeepSeek (Home)'
        const setEffort = vi.fn()
        renderComposer('opencode', {
            model,
            modelReasoningEffort: 'ultra',
            opencodeCurrentEffort: 'max',
            availableModelOptions: [{ value: model, label }],
            availableModelReasoningEffortOptions: [
                { value: 'low', name: 'Low' }, { value: 'high', name: 'High' },
                { value: 'max', name: 'Max' }, { value: 'default', name: 'Default' }
            ],
            onModelReasoningEffortChange: setEffort,
        })

        expect(screen.getByText(label)).toBeVisible()
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        expect(within(screen.getByRole('group', { name: 'Model' })).getByRole('button', { name: label })).toBeVisible()
        const [modelGroup, effortGroup] = screen.getAllByRole('group')
        expect(modelGroup).toHaveAccessibleName('Model')
        expect(effortGroup).toHaveAccessibleName('Effort')
        const effort = within(effortGroup)
        expect(effort.getByRole('button', { name: 'Max' })).toHaveAttribute('aria-pressed', 'true')
        expect(effort.queryByRole('button', { name: 'Ultra' })).toBeNull()
        fireEvent.click(effort.getByRole('button', { name: 'Low' }))
        fireEvent.click(effort.getByRole('button', { name: 'Default' }))
        expect(setEffort.mock.calls).toEqual([['low'], ['default']])
    })

    it('explains a single available OpenCode effort level without offering a choice', () => {
        const setEffort = vi.fn()
        renderComposer('opencode', {
            availableModelReasoningEffortOptions: [{ value: 'max', name: 'Max' }],
            onModelReasoningEffortChange: setEffort,
        })

        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        const effort = within(screen.getByRole('group', { name: 'Effort' }))
        expect(effort.getByText('Only available level: Max')).toBeVisible()
        expect(effort.queryByRole('button')).toBeNull()
    })

    it('keeps the active OpenCode model and pins visible and puts the rest in Other models', () => {
        const model = 'opencode-go/deepseek-v4.1-flash'
        const pinned = 'opencode-go/muse-spark-1.3-contributor'
        const fable = 'Anthropic / Claude Fable 5'
        const onModelChange = vi.fn()
        renderComposer('opencode', {
            model,
            availableModelOptions: [
                { value: pinned, label: 'Muse Spark' },
                { value: 'anthropic/claude-fable-5', label: fable },
                { value: model, label: 'DeepSeek Flash' }
            ],
            opencodePinnedModelIds: [pinned],
            onModelChange,
        })

        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        const models = within(screen.getByRole('group', { name: 'Model' }))
        expect(models.getByRole('button', { name: 'Muse Spark' })).toBeVisible()
        expect(models.getByRole('button', { name: 'DeepSeek Flash' })).toHaveAttribute('aria-pressed', 'true')
        expect(models.queryByRole('button', { name: fable })).toBeNull()
        fireEvent.click(models.getByRole('button', { name: 'Other models' }))
        fireEvent.click(screen.getByRole('button', { name: fable }))
        expect(onModelChange).toHaveBeenCalledWith('anthropic/claude-fable-5')
    })

    it('shows the model pill for flavors without effort support', () => {
        renderComposer('codex')
        expect(screen.getByText('Sonnet 4')).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'High' })).toBeNull()
    })

    it('hides the model pill on narrow viewports, keeping settings', () => {
        runtime.narrowViewport = true
        renderComposer('claude')
        expect(screen.queryByText('Sonnet 4 (High)')).toBeNull()
        expect(screen.queryByRole('button', { name: 'High' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy()
    })

    it('keeps the model pill non-interactive (selection lives in the settings sheet)', () => {
        renderComposer('claude')
        fireEvent.click(screen.getByText('Sonnet 4 (High)'))
        expect(screen.queryByText('Model')).toBeNull()
    })

    it('shows effort and model without permission or collaboration controls', () => {
        renderComposer('claude')
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        expect(screen.getByRole('group', { name: 'Model' })).toBeTruthy()
        expect(screen.getByText('Effort')).toBeTruthy()
        expect(screen.queryByText('Permission Mode')).toBeNull()
        expect(screen.queryByText('Collaboration Mode')).toBeNull()
    })

    it('shows generic value buttons for Pi with the provider-qualified model label', () => {
        renderComposer('pi', {
            piModels: [
                { provider: 'gemini', modelId: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', reasoning: true },
                { provider: 'vertex', modelId: 'gemini-2.5-pro', name: 'Vertex Gemini 2.5 Pro', reasoning: true },
            ],
            piSelectedModel: { provider: 'gemini', modelId: 'gemini-2.5-pro' },
        })
        // Pi uses the same display-only model pill as every other flavor.
        expect(screen.getByText('Gemini 2.5 Pro (High)')).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'High' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy()
    })

    it('opens the settings sheet with provider-grouped model rows for Pi', () => {
        renderComposer('pi', {
            piModels: [
                { provider: 'gemini', modelId: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', reasoning: true },
                { provider: 'vertex', modelId: 'gemini-2.5-pro', name: 'Vertex Gemini 2.5 Pro', reasoning: true },
            ],
            piSelectedModel: { provider: 'gemini', modelId: 'gemini-2.5-pro' },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        expect(screen.getByText('Model')).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Gemini 2.5 Pro · Gemini' })).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Vertex Gemini 2.5 Pro · Vertex' })).toBeTruthy()
        expect(screen.getByText('Effort')).toBeTruthy()
    })

    it('keeps the gear reachable on narrow viewports even when the toolbar layout hides it', () => {
        runtime.narrowViewport = true
        runtime.toolbarLayout = {
            mode: 'left',
            left: ['attachment', 'expand', 'terminal'],
            right: [],
            hidden: ['settings', 'abort'],
        }
        renderComposer('claude')
        // Narrow mode collapses the model pill into the settings sheet, so the
        // gear must stay visible regardless of the persisted layout.
        expect(screen.queryByText('Sonnet 4 (High)')).toBeNull()
        expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy()
    })

    it('keeps the Pi settings gear live mid-turn on narrow viewports', () => {
        runtime.narrowViewport = true
        runtime.snapshot.thread.isDisabled = true
        renderComposer('pi', {
            piModels: [
                { provider: 'gemini', modelId: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', reasoning: true },
            ],
            piSelectedModel: { provider: 'gemini', modelId: 'gemini-2.5-pro' },
        })
        // Value buttons are collapsed on narrow; the gear is the only trigger and
        // must stay clickable while a Pi turn is running (#1442).
        const gear = screen.getByRole('button', { name: 'Settings' })
        expect(gear).not.toBeDisabled()
        fireEvent.click(gear)
        expect(screen.getByText('Model')).toBeTruthy()
        expect(screen.getByText('Gemini 2.5 Pro · Gemini')).toBeTruthy()
    })

    it('highlights only the matching provider row when model IDs collide across providers', () => {
        renderComposer('pi', {
            piModels: [
                { provider: 'gemini', modelId: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', reasoning: true },
                { provider: 'vertex', modelId: 'gemini-2.5-pro', name: 'Vertex Gemini 2.5 Pro', reasoning: true },
            ],
            piSelectedModel: { provider: 'vertex', modelId: 'gemini-2.5-pro' },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        expect(screen.getByRole('button', { name: 'Gemini 2.5 Pro · Gemini' })).toHaveAttribute('aria-pressed', 'false')
        expect(screen.getByRole('button', { name: 'Vertex Gemini 2.5 Pro · Vertex' })).toHaveAttribute('aria-pressed', 'true')
    })

    it('does not show provider-less model rows when the Pi catalog is empty', () => {
        renderComposer('pi', {
            model: 'gemini-2.5-pro',
            piModels: [],
            piSelectedModel: null,
        })
        // Without a resolved catalog there are no model or effort settings at
        // all: the gear is hidden and no provider-less fallback rows can be
        // reached (selecting one would post a bare model id the Pi runner
        // cannot resolve to a provider).
        expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull()
        expect(screen.queryByText('Model')).toBeNull()
        expect(screen.queryByText('Default')).toBeNull()
    })

    it('clears Cursor variant drill-down when the sheet is closed and reopened through the gear', () => {
        renderComposer('cursor', {
            model: 'composer-2.5-fast',
            selectedModelBase: 'composer-2.5',
            availableModelOptions: [
                { value: 'composer-2.5', label: 'Composer 2.5' },
                { value: 'composer-2.5-fast', label: 'Composer 2.5 Fast' },
                { value: 'composer-2.5-mini', label: 'Composer 2.5 Mini' },
            ],
            resolveModelVariantsForBase: (base) => base === 'composer-2.5'
                ? [
                    { value: 'composer-2.5-fast', label: 'Composer 2.5 Fast' },
                    { value: 'composer-2.5-mini', label: 'Composer 2.5 Mini' },
                ]
                : [],
        })
        // Open from the gear (the model pill is display-only).
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        // Drill into the multi-variant base row: the Model section is replaced
        // by the variant sub-list with a back control.
        const baseRow = screen.getByRole('button', { name: 'Composer 2.5' })
        fireEvent.click(baseRow)
        expect(screen.queryByText('Model')).toBeNull()
        expect(screen.getByText('← Models')).toBeTruthy()
        // Close and reopen through the gear: drill-down must reset to the
        // base model list.
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        expect(screen.queryByText('← Models')).toBeNull()
        expect(screen.getByText('Model')).toBeTruthy()
    })

    it('sends nothing when a Cursor base is opened and one request when a variant is picked', () => {
        const onModelChange = vi.fn()
        const onModelEffortChange = vi.fn()
        renderComposer('cursor', {
            model: 'composer-2.5-fast',
            selectedModelBase: 'composer-2.5',
            selectedModelVariant: 'composer-2.5-fast',
            onModelChange,
            onModelEffortChange,
            availableModelOptions: [
                { value: 'composer-2.5', label: 'Composer 2.5' },
                { value: 'gpt-5.5', label: 'GPT-5.5' },
            ],
            resolveModelVariantsForBase: (base) => base === 'gpt-5.5'
                ? [
                    { value: 'gpt-5.5-medium', label: 'Medium' },
                    { value: 'gpt-5.5-high-fast', label: 'High Fast' },
                ]
                : [],
        })
        // The model pill is display-only in this fork; the gear opens the sheet.
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        fireEvent.click(screen.getByRole('button', { name: 'GPT-5.5' }))
        // Browsing: no request, and no variant of the unapplied base is marked.
        expect(onModelChange).not.toHaveBeenCalled()
        expect(screen.getByRole('button', { name: 'Medium' }).innerHTML).not.toContain('bg-[var(--app-link)]')
        // Going back leaves the session untouched.
        fireEvent.click(screen.getByText('← Models'))
        expect(onModelChange).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole('button', { name: 'GPT-5.5' }))
        fireEvent.click(screen.getByRole('button', { name: 'High Fast' }))
        expect(onModelEffortChange).toHaveBeenCalledTimes(1)
        expect(onModelEffortChange).toHaveBeenCalledWith('gpt-5.5-high-fast')
        expect(onModelChange).not.toHaveBeenCalled()
    })

    it('exposes no effort action while the Pi catalog is unresolved mid-turn', () => {
        runtime.snapshot.thread.isDisabled = true
        renderComposer('pi', {
            model: 'gemini-2.5-pro',
            piModels: [],
            piSelectedModel: null,
        })
        // With no resolved catalog entry there is no capability map, so no
        // effort value button and no gear that could open an effort sheet
        // (the old dedicated control was disabled in this state too). The
        // model value button must not render either: a bare session id has no
        // provider and the sheet has no Model section to open.
        expect(screen.queryByText('gemini-2.5-pro')).toBeNull()
        expect(screen.queryByRole('button', { name: 'High' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull()
    })

    it('clears the Pi thinking level when the selected effort row is clicked again', () => {
        const effortChanges: Array<string | null> = []
        renderComposer('pi', {
            effort: 'high',
            piModels: [
                { provider: 'gemini', modelId: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', reasoning: true },
            ],
            piSelectedModel: { provider: 'gemini', modelId: 'gemini-2.5-pro' },
            onEffortChange: (level) => effortChanges.push(level),
        })
        // Open the sheet from the gear (effort has no dedicated toolbar button
        // anymore), then re-click the 'High' row to clear the pinned level.
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        const effortRows = screen.getAllByRole('button', { name: 'High' })
        expect(effortRows.length).toBeGreaterThan(0)
        fireEvent.click(effortRows[0])
        expect(effortChanges).toEqual([null])
    })

    it('re-evaluates the Pi sheet row disabled state when configuration controls change', () => {
        const common = {
            sessionId: 'composer-test',
            disabled: false,
            agentFlavor: 'pi' as const,
            model: 'gemini-2.5-pro',
            effort: 'high' as const,
            permissionMode: 'default' as const,
            onModelChange: vi.fn(),
            onEffortChange: vi.fn(),
            onPermissionModeChange: vi.fn(),
            piModels: [{ provider: 'gemini', modelId: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', reasoning: true }],
            piSelectedModel: { provider: 'gemini', modelId: 'gemini-2.5-pro' },
            pendingSendIntentRef: runtime.pendingSendIntentRef as { current: ComposerSendIntent },
        }
        const { rerender } = render(
            <I18nProvider>
                <HappyComposer {...common} active={true} />
            </I18nProvider>
        )
        // Open the sheet while controls are live.
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        const sheetRow = () => screen.getByRole('button', { name: 'Gemini 2.5 Pro · Gemini' })
        expect(sheetRow()).not.toBeDisabled()
        // Inactive session disables configuration controls; the sheet rows must follow.
        rerender(
            <I18nProvider>
                <HappyComposer {...common} active={false} />
            </I18nProvider>
        )
        expect(sheetRow()).toBeDisabled()
    })

    it('maps the default selection (model=null) onto the localized default option label', () => {
        renderComposer('claude', { model: null })
        expect(screen.getByText('Default (High)')).toBeTruthy()
        expect(screen.queryByText('Sonnet 4')).toBeNull()
    })

    it('maps auto/default wire values onto the localized default option label', () => {
        renderComposer('claude', { model: 'auto' })
        expect(screen.getByText('Default (High)')).toBeTruthy()
    })

    it('shows the pinned reasoning effort inline on the Codex model pill', () => {
        renderComposer('codex', {
            modelReasoningEffort: 'high',
            onModelReasoningEffortChange: vi.fn(),
            availableModelReasoningEffortOptions: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }],
        })
        expect(screen.getByText('Sonnet 4 (High)')).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'High' })).toBeNull()
    })

    it('uses the custom name in the picker and keeps live status on the pill', () => {
        const model = 'gpt-6.3-astra'
        const onModelChange = vi.fn()
        const props = {
            model,
            serviceTier: 'fast',
            modelReasoningEffort: 'high',
            availableModelOptions: [{ value: model, label: 'GPT-6.3 Astra', alias: 'Work Astra' }],
            onModelChange,
        } as const
        renderComposer('codex', { ...props, availableModelOptions: [...props.availableModelOptions] })

        expect(screen.getByText('Work Astra Fast (High)')).toBeVisible()
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        const option = within(screen.getByRole('group', { name: 'Model' })).getByRole('button', {
            name: 'Work Astra'
        })
        expect(option).toBeVisible()
        fireEvent.click(option)
        expect(onModelChange).toHaveBeenCalledWith(model)
    })

    it('names the Codex inline effort after the config default effort when nothing is pinned', () => {
        renderComposer('codex', {
            modelReasoningEffort: null,
            defaultModelReasoningEffort: 'high',
            onModelReasoningEffortChange: vi.fn(),
            availableModelReasoningEffortOptions: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }, { value: 'xhigh' }],
        })
        // Nothing is pinned, but the no-pick state runs the config default (high).
        expect(screen.getByText('Sonnet 4 (High)')).toBeTruthy()
    })

    it('allows changing Codex reasoning effort from the settings sheet', () => {
        const onModelReasoningEffortChange = vi.fn()
        renderComposer('codex', {
            modelReasoningEffort: 'high',
            onModelReasoningEffortChange,
            availableModelReasoningEffortOptions: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }],
        })
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        expect(screen.getByText('Effort')).toBeTruthy()
        expect(screen.getByText('Model')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Medium' }))
        expect(onModelReasoningEffortChange).toHaveBeenCalledWith('medium')
    })

    it('labels the GLM-branded claude model pill after the default GLM model and hides effort', () => {
        setClaudeGlmBranded(true)
        renderComposer('claude', { model: null })
        expect(screen.getByText('GLM 5.3 Flash')).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'Default' })).toBeNull()
        // GLM has no effort levels: no effort button even though effort="high".
        expect(screen.queryByRole('button', { name: 'Auto' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'High' })).toBeNull()
    })

    it('offers explicit GLM 5.3 in the sheet and keyboard cycle while keeping aliases', () => {
        setClaudeGlmBranded(true)
        const onModelChange = vi.fn()
        renderComposer('claude', { model: null, onModelChange })
        fireEvent.keyDown(window, { key: 'm', ctrlKey: true })
        expect(onModelChange).toHaveBeenLastCalledWith('glm-5.3')
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
        const menu = document.querySelector('[data-compact-choices-popup]')!
        expect(within(menu as HTMLElement).getByText('Sonnet')).toBeTruthy()
        fireEvent.click(within(menu as HTMLElement).getByRole('button', { name: 'GLM 5.3' }))
        expect(onModelChange).toHaveBeenLastCalledWith('glm-5.3')
    })

    it.each([
        ['claude', 'glm-5.3', 'GLM 5.3'],
        ['agy', 'gemini-3.8-flash-high', 'Gemini 3.8 Flash (High)'],
        ['agy', 'gemini-3.8-flash-medium', 'Gemini 3.8 Flash (Medium)'],
    ])('shows the selected %s model %s distinctly in the composer', (flavor, model, label) => {
        setClaudeGlmBranded(true)
        renderComposer(flavor, { model })
        expect(screen.getByText(label)).toBeTruthy()
    })

    it('keeps the Model sheet section but drops Effort for GLM-branded claude', () => {
        setClaudeGlmBranded(true)
        renderComposer('claude', { model: null })
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        expect(screen.getByText('Model')).toBeTruthy()
        // The value button caption and the matching sheet row share the label.
        expect(screen.getAllByText('GLM 5.3 Flash').length).toBeGreaterThan(1)
        expect(screen.queryByText('Effort')).toBeNull()
        expect(screen.getByText('Model')).toBeTruthy()
    })
    it('first-use Escape dismisses FUE before settings and never aborts the running turn', () => {
        localStorage.removeItem('hapi.fue.v1.rich-composer-mentions')
        runtime.snapshot.thread.isRunning = true
        runtime.cancelRun.mockClear()
        renderComposer('claude')
        expect(screen.getByRole('dialog')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        fireEvent.keyDown(screen.getByRole('button', { name: 'Settings' }), { key: 'Escape' })
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(screen.getByText('Model')).toBeTruthy()
        expect(runtime.cancelRun).not.toHaveBeenCalled()
        fireEvent.keyDown(screen.getByRole('button', { name: 'Settings' }), { key: 'Escape' })
        expect(screen.queryByText('Model')).toBeNull()
        expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus()
        expect(runtime.cancelRun).not.toHaveBeenCalled()
    })

    it('leaves another modal its Escape while settings are open', () => {
        localStorage.setItem('hapi.fue.v1.rich-composer-mentions', '1')
        renderComposer('claude')
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        const modal = document.createElement('div')
        modal.setAttribute('role', 'dialog')
        modal.setAttribute('aria-modal', 'true')
        document.body.appendChild(modal)
        fireEvent.keyDown(modal, { key: 'Escape' })
        expect(screen.getByText('Model')).toBeTruthy()
        modal.remove()
        fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
        expect(screen.queryByText('Model')).toBeNull()
    })

    it.each(['trigger', 'menu', 'input'])('Escape closes settings from %s without aborting a running turn', origin => {
        localStorage.setItem('hapi.fue.v1.rich-composer-mentions', '1')
        runtime.snapshot.thread.isRunning = true
        runtime.cancelRun.mockClear()
        renderComposer('claude')
        const trigger = screen.getByRole('button', { name: 'Settings' })
        trigger.focus()
        fireEvent.click(trigger)
        const target = origin === 'trigger' ? screen.getByRole('button', { name: 'Settings' })
            : origin === 'menu' ? screen.getByRole('button', { name: 'Sonnet 4' })
            : screen.getByRole('textbox')
        target.focus()
        fireEvent.keyDown(target, { key: 'Escape' })
        expect(screen.queryByText('Model')).toBeNull()
        expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus()
        expect(runtime.cancelRun).not.toHaveBeenCalled()
        runtime.snapshot.thread.isRunning = false
    })
    it('lets Escape reach the chat shortcut during a running turn and stops only on Abort', () => {
        localStorage.setItem('hapi.fue.v1.rich-composer-mentions', '1')
        runtime.snapshot.thread.isRunning = true
        renderComposer('codex')

        const input = screen.getByRole('textbox')
        input.focus()
        const escape = createEvent.keyDown(input, { key: 'Escape' })
        fireEvent(input, escape)

        expect(escape.defaultPrevented).toBe(false)
        expect(runtime.cancelRun).not.toHaveBeenCalled()

        fireEvent.click(screen.getByRole('button', { name: 'Abort' }))
        expect(runtime.cancelRun).toHaveBeenCalledOnce()
    })

    it('returns focus to the settings trigger', () => {
        localStorage.setItem('hapi.fue.v1.rich-composer-mentions', '1')
        renderComposer('claude')
        const trigger = screen.getByRole('button', { name: 'Settings' })
        fireEvent.click(trigger)
        fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
        expect(trigger).toHaveFocus()
        expect(screen.queryByText('Model')).toBeNull()
        expect(runtime.cancelRun).not.toHaveBeenCalled()
    })

    it('disables Stop and Escape for an offline OpenCode session with a retained question', () => {
        localStorage.setItem('hapi.fue.v1.rich-composer-mentions', '1')
        renderComposer('opencode', {
            active: false,
            allowSendWhenInactive: true,
            agentState: { requests: { question: { tool: 'AskUserQuestion', arguments: {}, createdAt: 1 } } }
        })

        const stop = screen.getByRole('button', { name: 'Abort' })
        expect(stop).toBeDisabled()
        fireEvent.click(stop)
        fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
        expect(runtime.cancelRun).not.toHaveBeenCalled()
    })

    it('keeps settings and input focus during IME Escape', () => {
        localStorage.setItem('hapi.fue.v1.rich-composer-mentions', '1')
        runtime.snapshot.thread.isRunning = true
        renderComposer('claude')
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
        const input = screen.getByRole('textbox')
        input.focus()
        fireEvent.keyDown(input, { key: 'Escape', isComposing: true })
        expect(screen.getByText('Model')).toBeTruthy()
        expect(input).toHaveFocus()
        expect(runtime.cancelRun).not.toHaveBeenCalled()
        fireEvent.keyDown(input, { key: 'Escape' })
        expect(screen.queryByText('Model')).toBeNull()
    })

})

it('lets the user stop an OpenCode session that is waiting on an autonomous question', () => {
    renderComposer('opencode', {
        agentState: { requests: { question: { tool: 'AskUserQuestion', arguments: {}, createdAt: 1 } } }
    })

    const stop = screen.getByRole('button', { name: 'Abort' }) as HTMLButtonElement
    expect(stop.disabled).toBe(false)
    fireEvent.click(stop)
    expect(runtime.cancelRun).toHaveBeenCalledOnce()
})
