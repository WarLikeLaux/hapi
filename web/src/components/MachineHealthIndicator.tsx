import { useEffect, useId, useRef, useState } from 'react'
import { HoverTooltip } from '@/components/HoverTooltip'
import {
    MACHINE_HEALTH_BAR_FILL_CLASS,
    formatMachineDiskUsage,
    type MachineHealthPresentation,
    type MachineHealthTone
} from '@/lib/machineHealth'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/lib/use-translation'

function TooltipMetricStat({ label, value, percent, tone }: {
    label: string
    value: string
    percent?: number
    tone: MachineHealthTone
}) {
    return (
        // `contents`: the cells join the tooltip's shared grid (see MachineHealthTooltipBody).
        <span className="contents">
            <span className="whitespace-nowrap text-[var(--app-hint)]">{label}</span>
            <span
                className={cn(
                    'whitespace-nowrap font-semibold tabular-nums',
                    percent === undefined && 'col-span-2',
                    tone !== 'ok' ? 'text-[var(--app-fg)]' : 'text-[var(--app-fg)]/90'
                )}
            >
                {value}
            </span>
            {percent !== undefined ? (
                <span
                    className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--app-border)]/80"
                    aria-hidden="true"
                >
                    <span
                        className={cn('block h-full rounded-full', MACHINE_HEALTH_BAR_FILL_CLASS[tone])}
                        style={{ width: `${percent === 0 ? 0 : Math.max(4, Math.min(100, percent))}%` }}
                    />
                </span>
            ) : null}
        </span>
    )
}

function MachineHealthHint({ showIoWait }: { showIoWait: boolean }) {
    const { t } = useTranslation()
    const hint = t(showIoWait ? 'machine.health.tooltip.ioWait' : 'machine.health.tooltip.hint')
    const tooltipId = useId()
    const [clickOpen, setClickOpen] = useState(false)
    const containerRef = useRef<HTMLSpanElement>(null)

    useEffect(() => {
        if (!clickOpen) return

        const closeOnOutsidePointer = (event: PointerEvent) => {
            if (!containerRef.current?.contains(event.target as Node)) {
                setClickOpen(false)
            }
        }
        document.addEventListener('pointerdown', closeOnOutsidePointer)
        return () => document.removeEventListener('pointerdown', closeOnOutsidePointer)
    }, [clickOpen])

    const target = (
        <button
            type="button"
            className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-current text-[9px] font-semibold leading-none text-[var(--app-hint)]"
            aria-label={hint}
            aria-expanded={clickOpen}
            aria-controls={tooltipId}
            onClick={(event) => {
                event.stopPropagation()
                if (clickOpen) {
                    event.currentTarget.blur()
                }
                setClickOpen((open) => !open)
            }}
            onKeyDown={(event) => {
                if (event.key === 'Escape') {
                    setClickOpen(false)
                }
            }}
        >
            ?
        </button>
    )

    return (
        <HoverTooltip
            id={tooltipId}
            target={target}
            side="bottom"
            align="row"
            open={clickOpen}
            containerRef={containerRef}
            hoverGroup="help"
            tooltipClassName="pointer-events-auto whitespace-nowrap text-center text-[11px]"
        >
            {hint}
        </HoverTooltip>
    )
}

export function MachineHealthTooltipBody(props: {
    presentation: MachineHealthPresentation
}) {
    const { t } = useTranslation()
    const { presentation } = props
    const { load } = presentation
    const statusKey = `machine.health.status.${presentation.status}` as const

    return (
        <span lang="en" className="block space-y-1.5">
            <span className="flex items-baseline justify-between gap-3 whitespace-nowrap">
                <span className="inline-flex items-center gap-1 font-medium">
                    {t('machine.health.tooltip.title')}
                    <MachineHealthHint showIoWait={presentation.metrics.some(metric => metric.id === 'iowait')} />
                </span>
                {presentation.status !== 'healthy' ? (
                    <span className="text-right text-[var(--app-fg)]">{t(statusKey)}</span>
                ) : null}
            </span>
            {/* One grid for every row so all values and meters line up. */}
            <span className="grid grid-cols-[max-content_max-content_minmax(4rem,1fr)] items-center gap-x-2 gap-y-1">
                {presentation.metrics.map((metric) => (
                    <TooltipMetricStat
                        key={metric.id}
                        value={`${metric.percent}%`}
                        percent={metric.percent}
                        tone={metric.tone}
                        label={t(`machine.health.metric.${metric.id}`, { n: metric.percent })}
                    />
                ))}
                {presentation.disk ? (
                    <TooltipMetricStat
                        value={formatMachineDiskUsage(presentation.disk)}
                        percent={presentation.disk.percent}
                        tone={presentation.disk.tone}
                        label={t('machine.health.metric.disk')}
                    />
                ) : null}
                {load ? (
                    <TooltipMetricStat
                        label={t('machine.health.tooltip.load')}
                        value={load.cpuCount === undefined
                            ? load.average
                            : t('machine.health.tooltip.loadValue', { load: load.average, cores: load.cpuCount })}
                        percent={load.percent}
                        tone={load.tone}
                    />
                ) : null}
                {presentation.temperatures?.map(({ id, celsius, limitC, percent, tone }) => (
                    <TooltipMetricStat
                        key={id}
                        label={t(`machine.health.temperature.${id}`)}
                        value={limitC === undefined ? `${Math.round(celsius)} °C` : `${Math.round(celsius)} / ${Math.round(limitC)} °C`}
                        percent={percent}
                        tone={tone}
                    />
                ))}
                {presentation.uptimeDetail ? (
                    <TooltipMetricStat
                        label={t('machine.health.tooltip.uptimeShort')}
                        value={presentation.uptimeDetail}
                        tone="unknown"
                    />
                ) : null}
            </span>
        </span>
    )
}
