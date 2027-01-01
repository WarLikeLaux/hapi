import { useState } from 'react'
import {
    CREATABLE_AGENT_FLAVORS, REVIEW_JUDGES, isModelShortcut, findBestCliSkuForAcpWire, MUSE_SPARK_MODEL_ID, getClaudeModelChoices,
    getClaudeEffortLevelsForModel, getDefaultOpencodeReasoningEffort, getDeprecatedOpencodeModelReplacement, type ReviewSeat,
} from '@hapi/protocol'
import type { ApiClient } from '@/api/client'
import { useAgentAvailability } from '@/hooks/queries/useAgentAvailability'
import { useModelPreferencesQuery } from '@/hooks/queries/useModelPreferencesQuery'
import { useCodexModels } from '@/hooks/queries/useCodexModels'
import { useClaudeModels } from '@/hooks/queries/useClaudeModels'
import { useCursorModelsForMachine } from '@/hooks/queries/useCursorModelsForMachine'
import { useOpencodeModelsForCwd } from '@/hooks/queries/useOpencodeModelsForCwd'
import { useOpencodeModelVariants } from '@/hooks/queries/useOpencodeModelVariants'
import { getCodexModelDisplayName, getOpencodeModelDisplayName } from '@/lib/modelChipLabel'
import { getCodexModelReasoningEfforts, resolveCodexModel } from '@/lib/codexModelCapabilities'
import { useTranslation } from '@/lib/use-translation'
import { MODEL_OPTIONS } from './NewSession/types'
import { CODEX_DEFAULT_MODEL_ID, CODEX_HARDCODED_OPTIONS, OPENCODE_HARDCODED_OPTIONS } from './NewSession/hardcodedModels'
import { buildNewSessionCursorModelCatalog, cursorLaunchEfforts, cursorLaunchOptions, getCursorModelSpeedOptions } from './NewSession/newSessionCursorModels'
import { getCodexSpeedOptions, getDisplayedCodexServiceTier, CODEX_SPEED_LABELS } from './AssistantChat/codexFastMode'
import { formatCodexReasoningEffortLabel } from './AssistantChat/codexReasoningEffortOptions'

type Agent = ReviewSeat['agent']
type Option = { value: string; label: string }
const canJudge = (agent: Agent) => REVIEW_JUDGES.some(value => value === agent)

export function useReviewTeam(api: ApiClient, machineId: string, directory: string) {
    const { t } = useTranslation()
    const availability = useAgentAvailability({ api, machineId })
    const modelPreferences = useModelPreferencesQuery(api, true)
    const { preferences = [], agentOrder = [] } = modelPreferences.data ?? {}
    const agents = availability.agents.filter(entry => entry.available && CREATABLE_AGENT_FLAVORS.includes(entry.agent))
    const order = (agent: Agent) => agentOrder.indexOf(agent) < 0 ? Infinity : agentOrder.indexOf(agent)
    agents.sort((a, b) => order(a.agent) - order(b.agent))
    const available = (agent: Agent) => agents.some(entry => entry.agent === agent)
    const codex = useCodexModels({ api, machineId, enabled: available('codex') })
    const claude = useClaudeModels({ api, machineId, enabled: available('claude') })
    const cursor = useCursorModelsForMachine({ api, machineId, enabled: available('cursor') })
    const opencode = useOpencodeModelsForCwd({ api, machineId, cwd: directory, enabled: available('opencode') })
    const { variants, isLoading: loadingVariants } = useOpencodeModelVariants({
        api, machineId, cwd: directory, enabled: available('opencode') && opencode.availableModels.length > 0,
    })
    const cursorCatalog = buildNewSessionCursorModelCatalog(cursor.availableModels, 'auto', cursor.cliModelSkus)
    // ACP reports reasoning_effort while CLI SKU matching uses effort.
    const cursorDefault = cursor.currentModelId && (cursorCatalog.wireToBase.has(cursor.currentModelId)
        ? cursor.currentModelId
        : findBestCliSkuForAcpWire(cursor.currentModelId.replace(/([\[,])reasoning_effort=/, '$1effort='), [...cursorCatalog.wireToBase.keys()]))
    const catalog: Partial<Record<Agent, readonly Option[]>> = {
        codex: codex.models.length
            ? codex.models.map(row => ({ value: row.id, label: getCodexModelDisplayName(row.id, row.displayName) }))
            : CODEX_HARDCODED_OPTIONS,
        claude: getClaudeModelChoices(claude.availableModels),
        cursor: cursorLaunchOptions(cursorCatalog, cursor.availableModels),
        opencode: [...OPENCODE_HARDCODED_OPTIONS, ...opencode.availableModels.map(row =>
            ({ value: row.modelId, label: getOpencodeModelDisplayName(row.modelId, row.name) }))],
    }
    const choices = agents.map(({ agent, defaultModelName }) => {
        const options = catalog[agent] ?? MODEL_OPTIONS[agent]
        const saved = preferences.filter(row => row.agent === agent && row.modelId !== 'auto')
        const availableModels = new Map(options.filter(option => option.value !== 'auto').map(option => [option.value, option.label]))
        const models = new Map<string, string>()
        for (const pref of saved) {
            if (pref.hidden || (agent === 'opencode' && getDeprecatedOpencodeModelReplacement(pref.modelId))) {
                availableModels.delete(pref.modelId)
            } else if (agent !== 'cursor' || availableModels.has(pref.modelId)) {
                const label = pref.alias || availableModels.get(pref.modelId) || pref.modelId
                if (isModelShortcut(pref)) models.set(pref.modelId, label)
                availableModels.set(pref.modelId, label)
            }
        }
        const favorite = models.keys().next().value
        for (const [id, label] of availableModels) models.set(id, label)
        const current = agent === 'codex' ? resolveCodexModel(codex.models, 'auto')?.id ?? CODEX_DEFAULT_MODEL_ID
            : agent === 'opencode' ? defaultModelName || opencode.currentModelId
            : agent === 'cursor' ? cursorDefault : defaultModelName
        const base = current && agent === 'cursor' && cursorCatalog.wireToBase.get(current)
        const visibleBase = base && [...models.keys()].some(id => cursorCatalog.wireToBase.get(id) === base)
        const preferred = current && (models.has(current) || visibleBase) ? current
            : favorite ?? (agent === 'codex' ? models.keys().next().value : undefined)
        if (!preferred) models.set('', agent === 'opencode' && defaultModelName
            ? getOpencodeModelDisplayName(defaultModelName) : defaultModelName || t('review.default'))
        const shortcuts = new Map<string, string>()
        if (canJudge(agent)) {
            for (const pref of preferences) {
                if (pref.agent !== agent || !isModelShortcut(pref)) continue
                const id = pref.modelId === 'auto' ? '' : pref.modelId
                // As in New Session, saved Claude aliases cannot introduce unavailable model IDs.
                if (agent === 'claude' && id && !options.some(option => option.value === id)) continue
                shortcuts.set(id, pref.alias || models.get(id) || defaultModelName || t('review.default'))
            }
        }
        return { agent, models, preferred, shortcuts }
    })

    const judges = choices.filter(entry => entry.shortcuts.size > 0)
    const judge = REVIEW_JUDGES.find(agent => judges.some(entry => entry.agent === agent))
    const ordered = [...choices.filter(entry => entry.agent !== judge), ...choices.filter(entry => entry.agent === judge)]
    const [custom, setCustom] = useState<ReviewSeat[] | null>(null)
    const defaults = (count: number): ReviewSeat[] => {
        if (!judge) return []
        return [{ agent: judge }, ...Array.from({ length: count }, (_, i) => {
            const entry = ordered[i % ordered.length]!
            const round = Math.floor(i / ordered.length) + (entry.agent === judge ? 1 : 0)
            const other = [...entry.models.keys()].filter(id => id && id !== entry.preferred
                && (entry.agent !== 'cursor' || !entry.preferred || !cursorCatalog.wireToBase.has(entry.preferred)
                    || cursorCatalog.wireToBase.get(entry.preferred) !== cursorCatalog.wireToBase.get(id)))
            return { agent: entry.agent, model: round ? other[round - 1] : undefined }
        })]
    }
    const team = custom && judges.some(entry => entry.agent === custom[0]?.agent) ? custom : defaults(3)
    const rows = team.map((input, index) => {
        const update = (seat: ReviewSeat) => setCustom(team.map((row, i) => i === index ? seat : row))
        const { agent } = input
        const choice = choices.find(entry => entry.agent === agent)
        const models = new Map(index ? choice?.models : choice?.shortcuts)
        const model = index ? input.model ?? choice?.preferred
            : input.model !== undefined && models.has(input.model) ? input.model : models.keys().next().value
        const seat: ReviewSeat = model ? { agent, model } : { agent }
        const saved = preferences.find(row => row.agent === agent && row.modelId === (model || 'auto'))
        const codexModel = resolveCodexModel(codex.models, model)
        const levels: readonly string[] = agent === 'codex' ? getCodexModelReasoningEfforts(codex.models, model) ?? ['low', 'medium', 'high', 'xhigh']
            : agent === 'claude' ? getClaudeEffortLevelsForModel(model || null, claude.availableModels) ?? []
            : agent === 'opencode' && model ? variants?.[model] ?? (model === MUSE_SPARK_MODEL_ID
                ? ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] : []) : []
        const fallback = agent === 'codex' ? codexModel?.defaultReasoningEffort
            : agent === 'opencode' && model ? getDefaultOpencodeReasoningEffort(model) : null
        const effort = [input.modelReasoningEffort, input.effort, saved?.reasoningEffort, fallback]
            .find(level => level && levels.includes(level))
        if (effort && agent === 'claude') seat.effort = effort
        else if (effort) seat.modelReasoningEffort = effort
        let efforts: Option[] = levels.map(value => ({ value, label: formatCodexReasoningEffortLabel(value) }))
        if (efforts.length && (!fallback || !effort)) efforts.unshift({ value: '', label: t('review.auto') })
        const speeds: Option[] = []
        if (agent === 'codex') {
            const tiers = getCodexSpeedOptions(model, codex.models)
            if (tiers.length) {
                const tier = input.serviceTier ?? saved?.speed ?? getDisplayedCodexServiceTier(codexModel?.defaultServiceTier)
                seat.serviceTier = tiers.includes(tier) ? tier : 'standard'
                for (const value of tiers) speeds.push({ value, label: t(CODEX_SPEED_LABELS[value]) })
            }
        }
        // Cursor encodes effort and speed in the advertised model ID itself.
        if (agent === 'cursor' && model) {
            const base = cursorCatalog.wireToBase.get(model)
            const representative = base && [...models.keys()].find(id => cursorCatalog.wireToBase.get(id) === base)
            if (representative && representative !== model) {
                const label = models.get(representative)!
                models.delete(representative)
                models.set(model, label)
            }
            efforts = cursorLaunchEfforts(cursorCatalog, model, t('review.auto'))
            const pair = getCursorModelSpeedOptions(model, [...cursor.availableModels, ...cursor.cliModelSkus])
            if (pair) speeds.push({ value: pair.standard, label: t(CODEX_SPEED_LABELS.standard) },
                { value: pair.fast, label: t(CODEX_SPEED_LABELS.fast) })
        }
        if (model && !models.has(model)) models.set(model, model)
        return {
            seat, models, efforts, speeds, update,
            effort: agent === 'cursor' ? model : effort,
            speed: agent === 'cursor' ? model : seat.serviceTier,
            remove: () => setCustom(team.filter((_, i) => i !== index)),
        }
    })
    return {
        agents, judges, rows, error: availability.error || modelPreferences.error?.message,
        retry: () => { availability.refetch(); void modelPreferences.refetch() },
        loading: availability.isLoading || modelPreferences.isLoading,
        loadingModels: team.some(({ agent }) =>
            (agent === 'codex' && codex.isLoading) || (agent === 'claude' && claude.isLoading)
            || (agent === 'cursor' && cursor.isLoading)
            || (agent === 'opencode' && (opencode.isLoading || loadingVariants))),
        invalid: team.some(row => !available(row.agent)),
        resize: (count: number) => setCustom(defaults(count).map((row, i) => team[i] ?? row)),
    }
}
