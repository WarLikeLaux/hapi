import { getAgentConfigDescriptor, type PiThinkingLevelMap } from '@hapi/protocol'
import { getPiThinkingLevelOptions } from '@/components/AssistantChat/piThinkingLevelOptions'
import { useTranslation } from '@/lib/use-translation'
import { SelectControl } from '@/components/ui/select-control'
import type { AgentType, CodexReasoningEffort, LaunchEffort } from './types'
import { GROK_EFFORT_OPTIONS } from './types'
import { ChoiceLabel } from './ChoiceLabel'
import { EffortChips } from './EffortChips'

export type EffortFieldProps = {
    agent: AgentType
    /** Launch-effort state (Claude / Grok / Pi). */
    effort: LaunchEffort
    onEffortChange: (value: string) => void
    /** Reasoning-effort state (Codex / OpenCode). */
    reasoningEffort: CodexReasoningEffort
    onReasoningEffortChange: (value: string) => void
    isDisabled: boolean
    catalogStatus?: 'loading' | 'unavailable'
    onRetry?: () => void
    /** Model-dependent launch-effort options (Grok). */
    grokOptions?: Array<{ value: string; label: string }>
    agyOptions?: Array<{ value: string; label: string }>
    /** Launch-effort options the selected Claude model accepts; undefined hides the control. */
    claudeOptions?: Array<{ value: string; label: string }>
    codexOptions?: Array<{ value: string; label: string }>
    opencodeOptions?: Array<{ value: string; label: string }>
    /** Selected Pi model — hides effort when the model cannot reason and filters levels via thinkingLevelMap. */
    piSelectedModel?: { reasoning?: boolean; thinkingLevelMap?: PiThinkingLevelMap } | null
}

/**
 * Renders the Effort section of the create-session form from the agent's
 * configuration descriptor (see shared/src/agentConfig.ts).
 *
 * One component serves every flavor with an `effort` field:
 * - Claude: the selected model's launch-effort levels when known.
 * - Grok: model-dependent launch-effort levels.
 * - Pi: model-dependent thinking levels (filtered by the selected model's
 *   thinkingLevelMap; hidden when the model cannot reason).
 * Codex offers the selected model's supported reasoning levels as chips.
 * OpenCode offers model variants when its catalog provides them.
 */
export function EffortField(props: EffortFieldProps) {
    const { t } = useTranslation()
    if (props.agent === 'codex' || props.agent === 'opencode' || props.agent === 'claude') {
        const options = props.claudeOptions ?? (props.agent === 'codex' ? props.codexOptions : props.opencodeOptions)
        if (!options?.length && !props.catalogStatus) return null
        return (
            <section className="flex min-w-0 items-center gap-2 p-2 sm:gap-3 sm:p-3" role="group" aria-label={t('newSession.effort')}>
                <ChoiceLabel kind="effort" />
                {options?.length ? (
                    <EffortChips options={options} value={props.claudeOptions ? props.effort : props.reasoningEffort} disabled={props.isDisabled} onChange={props.claudeOptions ? props.onEffortChange : props.onReasoningEffortChange} />
                ) : <span role="status" className="text-xs text-[var(--app-hint)]">
                    {props.catalogStatus === 'loading' ? t('loading') : t('newSession.effortUnavailable')}
                    {props.onRetry ? <button type="button" className="ml-2 underline" disabled={props.isDisabled} onClick={props.onRetry}>{t('button.retry')}</button> : null}
                </span>}
            </section>
        )
    }
    const descriptor = getAgentConfigDescriptor(props.agent)
    const field = descriptor.fields.find((candidate) => candidate.id === 'effort')
    if (!field) {
        return null
    }

    let options: Array<{ value: string; label: string }>
    if (props.agent === 'agy') {
        if (!props.agyOptions?.length) return null
        options = [{ value: 'auto', label: t('newSession.model.default') }, ...props.agyOptions]
    } else if (props.agent === 'grok') {
        options = props.grokOptions ?? GROK_EFFORT_OPTIONS
    } else if (props.agent === 'pi') {
        if (props.piSelectedModel?.reasoning === false) {
            return null
        }
        options = [
            { value: 'auto', label: t('newSession.model.default') },
            ...getPiThinkingLevelOptions(props.effort, props.piSelectedModel?.thinkingLevelMap)
        ]
    } else {
        return null
    }

    return (
        <div className="flex flex-col gap-1.5 px-3 py-3">
            <label className="text-xs font-medium text-[var(--app-hint)]">
                {t('newSession.effort')}{' '}
                <span className="font-normal">({t('newSession.model.optional')})</span>
            </label>
            <SelectControl
                value={props.effort}
                onChange={(e) => props.onEffortChange(e.target.value)}
                disabled={props.isDisabled}
            >
                {options.map((option) => (
                    <option key={option.value} value={option.value}>
                        {option.label}
                    </option>
                ))}
            </SelectControl>
        </div>
    )
}
