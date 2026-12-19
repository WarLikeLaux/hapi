import { useId, useRef, useState, type LabelHTMLAttributes, type PointerEvent } from 'react'
import { getFlavorLabel } from '@hapi/protocol'
import type { AgentType } from './types'
import { AgentFlavorIcon } from '@/components/AgentFlavorIcon'
import { useTranslation } from '@/lib/use-translation'
import { ChoiceLabel } from './ChoiceLabel'
import { MuteControl } from './MuteControl'

export function AgentSelector(props: {
    agent: AgentType
    muted?: boolean
    onMutedChange?: (value: boolean) => void
    filter?: AgentType | 'all'
    showAllAgents?: boolean
    allowClear?: boolean
    onFilterChange?: (value: AgentType | 'all') => void
    agents: readonly AgentType[]
    onReorder?: (agents: AgentType[]) => Promise<void>
    savingOrder?: boolean
    isDisabled: boolean
    onAgentChange: (value: AgentType) => void
}) {
    const { t } = useTranslation()
    const radioName = useId()
    const sortable = props.onReorder && props.agents.length > 1 && !props.isDisabled && !props.savingOrder
    const press = useRef<{ pointerId: number; x: number; y: number } | null>(null)
    const dragged = useRef(false)
    const [drag, setDrag] = useState<{ source: AgentType; target?: AgentType; x: number; y: number } | null>(null)

    function dropTarget(event: PointerEvent<HTMLLabelElement>) {
        const labels = event.currentTarget.closest('fieldset')?.querySelectorAll<HTMLLabelElement>('label[data-agent]')
        const hit = Array.from(labels ?? []).find(label => {
            if (label === event.currentTarget) return false
            const rect = label.getBoundingClientRect()
            return event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom
        })
        return props.agents.find(agent => agent === hit?.dataset.agent)
    }

    function cancelDrag(event: PointerEvent<HTMLLabelElement>) {
        if (press.current?.pointerId !== event.pointerId) return
        press.current = null
        setDrag(null)
    }

    function dragProps(source: AgentType): LabelHTMLAttributes<HTMLLabelElement> {
        if (!props.onReorder) return {}
        return {
            style: drag?.source === source ? { transform: `translate(${drag.x}px, ${drag.y}px)` } : undefined,
            onPointerDown(event) {
                if (event.button !== 0 || !event.isPrimary) return
                dragged.current = false
                if (!sortable) return
                event.currentTarget.setPointerCapture(event.pointerId)
                press.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
            },
            onPointerMove(event) {
                const start = press.current
                if (!start || start.pointerId !== event.pointerId) return
                const x = event.clientX - start.x
                const y = event.clientY - start.y
                if (!dragged.current && Math.hypot(x, y) < 6) return
                dragged.current = true
                // Keep the chip clear of the drop target and above a touching finger.
                const offset = event.pointerType === 'touch' ? -42 : 42
                setDrag({ source, target: dropTarget(event), x, y: y + offset })
            },
            onPointerUp(event) {
                if (press.current?.pointerId !== event.pointerId) return
                cancelDrag(event)
                if (!dragged.current || !sortable) return
                const target = dropTarget(event)
                if (!target) return
                const next = [...props.agents]
                next.splice(next.indexOf(source), 1)
                next.splice(props.agents.indexOf(target), 0, source)
                void props.onReorder?.(next)
            },
            onPointerCancel: cancelDrag,
            onLostPointerCapture: cancelDrag,
            onClickCapture(event) {
                // A pointer release also clicks the label. Only taps should switch filters.
                if (dragged.current && event.detail > 0) {
                    event.preventDefault()
                    event.stopPropagation()
                }
            },
        }
    }

    const choices: Array<AgentType | 'all'> = [
        ...(props.onFilterChange && props.showAllAgents !== false ? ['all' as const] : []),
        ...props.agents
    ]
    const choiceClass = (selected: boolean, movable = false) => `inline-flex min-h-8 ${movable ? 'touch-none select-none cursor-grab active:cursor-grabbing' : 'cursor-pointer'} items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--app-link)] has-[:disabled]:opacity-50 ${selected
        ? 'border-[var(--app-link)] bg-[var(--app-link)] font-medium text-[var(--app-bg)]'
        : 'border-[var(--app-border)] bg-[var(--app-subtle-bg)] text-[var(--app-fg)] hover:bg-[var(--app-secondary-bg)]'}`
    const rows = Array.from({ length: Math.ceil(choices.length / 2) }, (_, index) => choices.slice(index * 2, index * 2 + 2))

    return (
        <fieldset aria-label={t('newSession.agent')} className="flex min-w-0 items-center gap-2 p-2 sm:gap-3 sm:p-3">
            <ChoiceLabel kind="agent" />
            <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-3">
                {rows.map((row, index) => <div key={index} className="flex flex-wrap items-center gap-x-2 gap-y-2 sm:contents">
                    {row.map(choice => choice === 'all' ? <label key="all" className={choiceClass(props.filter === 'all')}>
                        <input type="radio" name={radioName} value="all" checked={props.filter === 'all'}
                            onChange={() => props.onFilterChange?.('all')} disabled={props.isDisabled}
                            className="sr-only" />
                        <span >{t('newSession.allAgents')}</span>
                    </label> : <label key={choice} data-agent={choice} {...dragProps(choice)}
                        data-dragging={drag?.source === choice || undefined} data-target={drag?.target === choice || undefined}
                        className={`${choiceClass((props.filter ?? props.agent) === choice, sortable)} data-[dragging]:relative data-[dragging]:z-20 data-[dragging]:shadow-lg data-[dragging]:text-[var(--app-fg)] data-[dragging]:bg-[var(--app-secondary-bg)] data-[target]:outline-2 data-[target]:outline-offset-2 data-[target]:outline-[var(--app-link)]`}>
                        <input type="radio" name={radioName} value={choice}
                            checked={(props.filter ?? props.agent) === choice}
                            onClick={() => { if (props.allowClear && props.filter === choice) props.onFilterChange?.('all') }}
                            onChange={() => props.onFilterChange ? props.onFilterChange(choice) : props.onAgentChange(choice)}
                            disabled={props.isDisabled} className="sr-only" />
                        <AgentFlavorIcon flavor={choice} className="h-3.5 w-3.5 shrink-0" />
                        <span >{getFlavorLabel(choice)}</span>
                    </label>)}
                </div>)}
                {props.muted !== undefined ? <span className="sm:ml-auto"><MuteControl muted={props.muted} disabled={props.isDisabled} onChange={value => props.onMutedChange?.(value)} /></span> : null}
            </div>
        </fieldset>
    )
}
