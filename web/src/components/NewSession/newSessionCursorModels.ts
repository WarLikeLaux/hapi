import { prettyModelName } from '@/lib/modelChipLabel'
import { formatCodexReasoningEffortLabel } from '@/components/AssistantChat/codexReasoningEffortOptions'
import { parseCursorSkuParamHints, parseCursorWireParams, type AgentFlavor } from '@hapi/protocol'
import {
    buildCursorCatalogFromSources,
    buildCursorPickerState,
    pickCursorModelsForPicker,
    resolveCursorBaseFromWire,
    resolveWireIdForBaseChange,
    type CursorPickerState
} from '@/lib/cursorPickerState'
import type { CursorModelCatalog } from '@/lib/cursorModelOptions'
import type { CursorModelSummary } from '@/types/api'

export function shouldShowCursorModelsUnavailable(args: {
    agent: AgentFlavor
    isLoading: boolean
    error: string | null
    availableModels: readonly CursorModelSummary[]
}): boolean {
    return args.agent === 'cursor'
        && !args.isLoading
        && !args.error
        && pickCursorModelsForPicker(args.availableModels).length === 0
}

export function buildNewSessionCursorModelCatalog(
    availableModels: readonly CursorModelSummary[],
    currentModel: string,
    cliModelSkus?: readonly CursorModelSummary[]
): CursorModelCatalog {
    return buildCursorCatalogFromSources({
        sessionModels: [],
        machineModels: availableModels,
        cliModelSkus,
        sessionModelFromHub: currentModel !== 'auto' ? currentModel : null,
        defaultValue: 'auto'
    })
}

export function buildNewSessionCursorPickerState(
    machineModels: readonly CursorModelSummary[],
    currentModel: string,
    cliModelSkus?: readonly CursorModelSummary[]
): CursorPickerState {
    const catalog = buildNewSessionCursorModelCatalog(machineModels, currentModel, cliModelSkus)
    return buildCursorPickerState({
        catalog,
        currentWireId: currentModel,
        defaultValue: 'auto'
    })
}

export function buildNewSessionCursorModelOptions(
    picker: CursorPickerState
): CursorPickerState['modelOptions'] {
    return picker.modelOptions
}

export function buildNewSessionCursorEffortOptions(
    picker: CursorPickerState
): CursorPickerState['effortOptions'] {
    return picker.effortOptions
}

export function shouldShowNewSessionCursorVariantPicker(picker: CursorPickerState): boolean {
    return picker.mode === 'dual' && picker.showEffortPicker && picker.effortOptions.length > 1
}

/** Keep an advertised launch id behind every chip, including on wire-only ACP versions. */
export function cursorLaunchOptions(catalog: CursorModelCatalog, models: readonly CursorModelSummary[]) {
    return Array.from(catalog.variantsByBase, ([base, variants]) => {
        const first = variants.find(row => !cursorSelectionIsFast(row.wireId)) ?? variants[0]
        const name = models.find(row => row.modelId === first.wireId)?.name
        return { value: first.wireId, label: name && name !== base ? name : prettyModelName(base) }
    })
}

/** Choose only variants offered for this base. Preserve Fast when the new level supports it. */
export function cursorLaunchEfforts(catalog: CursorModelCatalog, model: string, defaultLabel: string) {
    const base = catalog.wireToBase.get(model)
    if (!base) return []
    const levels = new Map<string, string>()
    for (const { wireId } of catalog.variantsByBase.get(base) ?? []) {
        const hints = wireId.includes('[') ? parseCursorWireParams(wireId) : parseCursorSkuParamHints(wireId)
        const level = hints.effort ?? hints.reasoning_effort ?? hints.reasoning ?? ''
        const previous = levels.get(level)
        if (!previous || wireId === model || (cursorSelectionIsFast(previous) !== cursorSelectionIsFast(model)
            && cursorSelectionIsFast(wireId) === cursorSelectionIsFast(model))) {
            levels.set(level, wireId)
        }
    }
    const order = ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
    return [...levels].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
        .map(([level, value]) => ({ value, label: level ? formatCodexReasoningEffortLabel(level) : defaultLabel }))
}

/** Only advertise Speed when discovery provides both wires for the same model/effort. */
export function getCursorModelSpeedOptions(modelId: string, models: readonly CursorModelSummary[]): { standard: string; fast: string } | null {
    if (modelId === 'auto' || modelId === 'default[]') return null
    function identity(wire: string): { key: string; fast: boolean } {
        const bracket = wire.indexOf('[')
        if (bracket === -1) return { key: wire.replace(/-fast$/, ''), fast: wire.endsWith('-fast') }
        const params = wire.slice(bracket + 1, -1).split(',').filter(Boolean)
        return {
            key: wire.slice(0, bracket) + params.filter(param => !param.startsWith('fast=')).sort().join(','),
            fast: params.includes('fast=true'),
        }
    }
    const selected = identity(modelId)
    const matching = models.filter(model => identity(model.modelId).key === selected.key)
    const standard = matching.find(model => model.modelId === modelId && !selected.fast)
        ?? matching.find(model => !identity(model.modelId).fast)
    const fast = matching.find(model => identity(model.modelId).fast)
    return standard && fast ? { standard: standard.modelId, fast: fast.modelId } : null
}

/** Fast tier of the live Cursor selection, including parameterized `fast=true` wires. */
export function cursorSelectionIsFast(
    modelId: string | null | undefined,
    defaultName?: string | null
): boolean {
    if (modelId && modelId !== 'auto' && modelId !== 'default[]') {
        const bracket = modelId.indexOf('[')
        if (bracket !== -1) {
            return modelId.slice(bracket + 1, -1).split(',').some(param => param.trim() === 'fast=true')
        }
        return /-fast$/i.test(modelId)
    }
    return /\bfast\b/i.test(defaultName ?? '')
}

export function resolveNewSessionCursorBaseSelectValue(
    picker: CursorPickerState,
    cursorSelectedBase: string
): string {
    if (picker.mode !== 'dual') {
        return picker.wireId ?? 'auto'
    }
    if (cursorSelectedBase !== 'auto') {
        return cursorSelectedBase
    }
    return 'auto'
}

/** Keep Effort <select> controlled when catalog reloads after Browse remount. */
export function resolveNewSessionCursorEffortSelectValue(
    model: string,
    effortOptions: readonly { value: string }[]
): string {
    if (effortOptions.length === 0) {
        return 'auto'
    }
    if (model !== 'auto' && effortOptions.some((row) => row.value === model)) {
        return model
    }
    return 'auto'
}

export function isCursorEffortWireAllowed(
    wireId: string,
    catalog: CursorModelCatalog,
    baseKey: string | null
): boolean {
    if (!baseKey || baseKey === 'auto') {
        return false
    }
    const variants = catalog.variantsByBase.get(baseKey) ?? []
    return variants.some((entry) => entry.wireId === wireId)
}

export { pickCursorModelsForPicker, resolveWireIdForBaseChange, resolveCursorBaseFromWire }
