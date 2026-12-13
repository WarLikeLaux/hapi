import { useId } from 'react'
import { HoverTooltip } from '@/components/HoverTooltip'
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

type DeviceIcon = 'laptop' | 'mini-pc'

function MachineDeviceIcon({ device }: { device: DeviceIcon }) {
    return (
        <span aria-hidden="true" data-machine-filter-device={device} className="relative block size-4 shrink-0">
            {device === 'laptop' ? (
                <>
                    <span className="absolute inset-x-0.5 top-0.5 h-[9px] rounded-t-[2px] border-[1.5px] border-current" />
                    <span className="absolute inset-x-0 bottom-[3px] h-[1.5px] rounded-full bg-current" />
                </>
            ) : (
                <>
                    <span className="absolute inset-x-0 top-[3px] h-[10px] rounded-[3px] border-[1.5px] border-current" />
                    <span className="absolute left-[3.5px] top-[7px] h-[1.5px] w-[4px] rounded-full bg-current" />
                    <span className="absolute right-[3.5px] top-[7px] size-[1.5px] rounded-full bg-current" />
                </>
            )}
        </span>
    )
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
    const label = machine.label

    const button = (
        <button
            type="button"
            onClick={onToggle}
            aria-pressed={selected}
            aria-describedby={health?.metrics.length ? tooltipId : undefined}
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
                {(label === 'MAIN' || label === 'LENOVO') && <MachineDeviceIcon device="laptop" />}
                {label === 'R3' && <MachineDeviceIcon device="mini-pc" />}
                <span className="max-w-32 min-w-0 truncate">{label}</span>
                <span aria-hidden="true" className="h-3 w-px shrink-0 bg-current opacity-35" />
                <span className="shrink-0 tabular-nums">
                    {machine.activityCount}<span className="sr-only"> {countLabel}</span>
                </span>
            </span>
        </button>
    )

    if (!health?.metrics.length) return button

    return (
        <HoverTooltip
            id={tooltipId}
            target={button}
            side="bottom"
            align="start"
            className="max-w-full [&>span:first-child]:min-w-0"
            tooltipClassName="pointer-events-auto before:absolute before:inset-x-0 before:-top-1 before:h-1 before:content-[''] px-3 py-2 min-w-[19rem] max-md:hidden"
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
            className="flex max-w-full min-w-0 flex-wrap items-center gap-1.5 px-3 pt-1 pb-2"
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
