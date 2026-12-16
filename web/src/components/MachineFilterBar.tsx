import { useId } from 'react'
import { HoverTooltip } from '@/components/HoverTooltip'
import { MachineDeviceIcon } from '@/components/MachineDeviceIcon'
import { MachineHealthTooltipBody } from '@/components/MachineHealthIndicator'
import type { MachineHealthPresentation } from '@/lib/machineHealth'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'

export type MachineFilterItem = {
    id: string
    label: string
    activityCount: number
    healthPresentation: MachineHealthPresentation | null
}

function MachineFilterChip(props: {
    machine: MachineFilterItem
    selected: boolean
    countLabel: string
    onToggle: () => void
}) {
    const { machine, selected, countLabel, onToggle } = props
    const tooltipId = useId()
    const health = machine.healthPresentation
    const hasTooltip = Boolean(health && (health.metrics.length || health.disk || health.load || health.temperatures?.length))
    const label = machine.label

    const button = (
        <button
            type="button"
            onClick={(event) => {
                if (hasTooltip) event.currentTarget.focus()
                onToggle()
            }}
            aria-pressed={selected}
            aria-describedby={hasTooltip ? tooltipId : undefined}
            title={label}
            className={cn(
                'group/chip flex min-h-8 min-w-[44px] max-w-full items-center justify-center rounded-full text-xs',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-link)]',
                'max-md:min-h-[44px] pointer-coarse:min-h-[44px]'
            )}
        >
            <span className={cn(
                'flex h-8 max-w-full items-center gap-1.5 rounded-full border border-[var(--app-border)] bg-[var(--app-subtle-bg)] px-2.5 font-semibold text-[var(--app-hint)] transition-colors',
                'group-hover/chip:bg-[var(--app-secondary-bg)]',
                'group-aria-pressed/chip:border-[color-mix(in_srgb,var(--app-link)_55%,transparent)] group-aria-pressed/chip:bg-[color-mix(in_srgb,var(--app-link)_17%,var(--app-bg))] group-aria-pressed/chip:text-[var(--app-link)]'
            )}>
                <MachineDeviceIcon label={label} />
                <span className="max-w-32 min-w-0 truncate">{label}</span>
                <span aria-hidden="true" className="h-3 w-px shrink-0 bg-current opacity-35" />
                <span className="shrink-0 tabular-nums">
                    {machine.activityCount}<span className="sr-only"> {countLabel}</span>
                </span>
            </span>
        </button>
    )

    if (!health || !hasTooltip) return button

    return (
        <HoverTooltip
            id={tooltipId}
            target={button}
            side="bottom"
            align="start"
            className="max-w-full max-md:static [&>span:first-child]:min-w-0"
            tooltipClassName={cn(
                'pointer-events-auto before:absolute before:inset-x-0 before:-top-1 before:h-1 before:content-[\'\'] px-3 py-2',
                'md:min-w-[19rem] max-md:inset-x-3 max-md:w-auto max-md:max-w-none',
                'max-md:group-focus-within/hover-tooltip:opacity-100 max-md:group-focus-within/hover-tooltip:visible'
            )}
        >
            <MachineHealthTooltipBody presentation={health} />
        </HoverTooltip>
    )
}

export function MachineFilterBar(props: {
    machines: MachineFilterItem[]
    value: string | null
    onChange: (id: string | null) => void
}) {
    const { t } = useTranslation()
    const countLabel = t('sessions.machineFilter.activityCount')
    return (
        <div
            role="group"
            aria-label={t('sessions.machineFilter.label')}
            className="relative flex max-w-full min-w-0 flex-wrap items-center gap-1.5 px-3 pt-1 pb-2"
        >
            {props.machines.map((machine) => {
                const selected = props.value === machine.id
                return (
                    <MachineFilterChip
                        key={machine.id}
                        machine={machine}
                        selected={selected}
                        countLabel={countLabel}
                        onToggle={() => props.onChange(selected ? null : machine.id)}
                    />
                )
            })}
        </div>
    )
}
