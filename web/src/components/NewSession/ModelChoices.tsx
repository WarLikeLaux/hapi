import { useId } from 'react'
import { getFlavorLabel } from '@hapi/protocol'
import { AgentFlavorIcon } from '@/components/AgentFlavorIcon'
import { useTranslation } from '@/lib/use-translation'
import { ResponsiveChipRow } from './ResponsiveChipRow'
import { ChoiceLabel } from './ChoiceLabel'
import { resolveModelDisplayLabel } from '@/lib/modelChipLabel'
import type { AgentType } from './types'

export type ModelChoice = { agent: AgentType; value: string; label: string; alias?: string | null }

// Effort stays in the accessible name. The picker shows it only for Antigravity.
export function modelChoiceLabel(label: string, keepEffort = false): string {
    if (keepEffort) return label
    return label.replace(/\s+(?:\((?:minimal|low|medium|high|extra[ -]?high|xhigh|max|ultra)\)|(?:minimal|low|medium|high|extra[ -]?high|xhigh|max|ultra))$/i, '')
}

export function ModelChoices(props: {
    options: readonly ModelChoice[]
    showAgent?: boolean
    isLoading?: boolean
    collapsible?: boolean
    agent: AgentType
    model: string
    isDisabled: boolean
    onSelect: (choice: ModelChoice) => void
}) {
    const { t } = useTranslation()
    const descriptionId = useId()
    const key = (choice: ModelChoice) => `${choice.agent}:${choice.value}`
    const selectedKey = `${props.agent}:${props.model}`
    const chipClass = (choice: ModelChoice, hasAlias: boolean) => `inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-full border px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--app-bg)] disabled:opacity-50 sm:max-w-full sm:px-2.5 ${props.collapsible ? '' : 'sm:shrink-0'} ${hasAlias || props.collapsible ? 'max-w-full text-left' : 'max-w-[calc(50%-0.25rem)] whitespace-nowrap'} ${key(choice) === selectedKey
        ? 'border-[var(--app-link)] bg-[var(--app-link)] font-medium text-[var(--app-bg)]'
        : 'border-[var(--app-border)] bg-[var(--app-subtle-bg)] text-[var(--app-fg)] hover:bg-[var(--app-secondary-bg)]'}`
    if (!props.options.length && !props.isLoading) return null
    function renderChip(choice: ModelChoice, measurement: boolean, close?: () => void) {
        const base = modelChoiceLabel(choice.label, choice.agent === 'agy' || choice.agent === 'codex' || choice.agent === 'opencode')
        const text = resolveModelDisplayLabel(base, choice.alias)
        const hasAlias = text !== base
        const className = chipClass(choice, hasAlias)
        if (measurement) return <span key={key(choice)} className={className}>{text}</span>
        const id = `${descriptionId}-${props.options.indexOf(choice)}`
        return <button
            key={key(choice)}
            type="button"
            aria-pressed={key(choice) === selectedKey}
            aria-label={hasAlias ? text : choice.label}
            aria-describedby={id}
            title={`${getFlavorLabel(choice.agent)} · ${text}`}
            disabled={props.isDisabled}
            onClick={() => { props.onSelect(choice); close?.() }}
            className={className}
        >
            <span id={id} className="sr-only">{getFlavorLabel(choice.agent)}</span>
            {props.showAgent ? <AgentFlavorIcon flavor={choice.agent} className="h-3.5 w-3.5 shrink-0" /> : null}
            <span className={hasAlias || props.collapsible ? 'min-w-0 break-words' : 'min-w-0 truncate'}>{text}</span>
        </button>
    }
    return (
        <section aria-label={t('newSession.model')} aria-busy={props.isLoading || undefined}
            className="flex min-w-0 items-center gap-2 p-2 sm:gap-3 sm:p-3">
            <ChoiceLabel kind="model" />
            <div className="relative min-w-0 flex-1">
                {props.collapsible ? (
                    <ResponsiveChipRow
                        items={props.options}
                        selectedIndex={props.options.findIndex(choice => key(choice) === selectedKey)}
                        moreLabel={t('newSession.model.more')}
                        isDisabled={props.isDisabled}
                        renderChip={renderChip}
                    />
                ) : (
                    <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-x-3 sm:gap-y-2">
                        {Array.from({ length: Math.ceil(props.options.length / 2) }, (_, row) => (
                            <div key={row} className="flex min-w-0 flex-wrap gap-2 sm:contents">
                                {props.options.slice(row * 2, row * 2 + 2).map(choice => renderChip(choice, false))}
                            </div>
                        ))}
                    </div>
                )}
                {props.isLoading ? <span role="status" className="text-xs text-[var(--app-hint)]">{t('newSession.model.loading')}</span> : null}
            </div>
        </section>
    )
}
