import { useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { getFlavorLabel, type ReviewSeat } from '@hapi/protocol'
import { Check, ChevronDown, Plus, Scale, Search, ShieldCheck, X } from 'lucide-react'
import { useTranslation } from '@/lib/use-translation'
import { SelectControl } from './ui/select-control'
import { AgentFlavorIcon } from './AgentFlavorIcon'
import type { useReviewTeam } from './useReviewTeam'

type Team = ReturnType<typeof useReviewTeam>
const sizes = [['short', 2], ['standard', 3], ['extended', 5]] as const
const grid = 'grid grid-cols-[68px_108px_minmax(0,1fr)_86px_122px_22px] min-[1100px]:grid-cols-[78px_144px_minmax(0,1fr)_100px_122px_22px] items-center gap-1.5 min-[1150px]:grid-cols-[88px_148px_minmax(0,1fr)_106px_128px_24px] min-[1150px]:gap-2'

function Pick({ label, value, options, icon, change }: {
    label: string
    value?: string
    options: { value: string; label: string }[]
    icon?: React.ReactNode
    change: (value: string) => void
}) {
    if (!options.length) return <span className="pl-2 text-[var(--app-hint)]">—</span>
    const selected = options.find(row => row.value === (value ?? ''))
    return <div className="relative min-w-0">
        <SelectControl aria-label={label} value={value ?? ''} title={selected?.label}
            onChange={event => change(event.target.value)}
            className={`h-9 rounded-md pl-2.5 text-xs min-[1100px]:text-[13px] ${icon ? 'min-[1100px]:pl-9' : ''}`}>
            {options.map(row => <option key={row.value} value={row.value}>{row.label}</option>)}
        </SelectControl>
        {icon && <span className="pointer-events-none absolute top-1/2 left-3 hidden -translate-y-1/2 min-[1100px]:block">{icon}</span>}
    </div>
}

function ModelPicker({ row, label, judge }: { judge: boolean; row: Team['rows'][number]; label: string }) {
    const { t } = useTranslation()
    const { seat: { agent, model }, models, update } = row
    const [query, setQuery] = useState('')
    const [open, setOpen] = useState(false)
    const matches = open ? [...models].filter(([id, name]) =>
        (id + ' ' + name).toLowerCase().includes(query.trim().toLowerCase())) : []
    const choose = (value: string) => {
        if (value !== (model ?? '')) update({ agent, model: judge ? value : value || undefined })
        setOpen(false)
    }
    return <Popover.Root open={open} onOpenChange={next => { setOpen(next); setQuery('') }}>
        <Popover.Trigger type="button" aria-label={label} title={model}
            className="flex min-h-9 min-w-0 items-center justify-between gap-2.5 py-1.5 text-left rounded-md border border-[var(--app-border)] bg-[var(--app-bg)] pr-3 pl-2.5 hover:border-[var(--app-hint)]">
            <span className="line-clamp-2 min-w-0 leading-4 break-words">{models.get(model ?? '')}</span>
            <ChevronDown className="size-4 shrink-0 text-[var(--app-hint)]" />
        </Popover.Trigger>
        <Popover.Portal>
            <Popover.Content sideOffset={5} collisionPadding={16} aria-label={label}
                className="z-[70] flex max-h-[min(360px,var(--radix-popover-content-available-height))] w-[340px] flex-col overflow-hidden rounded-lg border border-[var(--app-border)] bg-[var(--app-dialog-bg)] [font-family:Arial,sans-serif] text-sm shadow-2xl">
                {judge && <div className="border-b border-[var(--app-border)] px-4 py-2.5 text-xs font-medium text-[var(--app-hint)]">
                    {t('review.shortcuts')}
                </div>}
                {(!judge || models.size > 6) && <label className="flex items-center gap-2 border-b border-[var(--app-border)] px-3 py-2.5">
                    <Search className="size-4 text-[var(--app-hint)]" />
                    <input type="search" className="min-w-0 flex-1 bg-transparent outline-none" value={query}
                        aria-label={t('review.search')} placeholder={t('review.search')}
                        onChange={event => setQuery(event.target.value)} onKeyDown={event => {
                            if (event.key === 'Enter' && matches.length) { event.preventDefault(); choose(matches[0][0]) }
                            if (event.key === 'ArrowDown') {
                                event.preventDefault()
                                event.currentTarget.closest('label')?.nextElementSibling?.querySelector('button')?.focus()
                            }
                        }} />
                </label>}
                <div className="overflow-auto overscroll-contain p-1">
                    {!matches.length && <p className="p-3 text-[var(--app-hint)]">{t('review.empty')}</p>}
                    {matches.map(([id, name]) => <button key={id} type="button" aria-pressed={id === (model ?? '')}
                        onClick={() => choose(id)} className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left hover:bg-[var(--app-subtle-bg)] focus:bg-[var(--app-subtle-bg)] aria-pressed:text-[var(--app-link)]"
                        onKeyDown={event => {
                            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                                event.preventDefault()
                                const button = event.currentTarget
                                const target = event.key === 'ArrowDown' ? button.nextElementSibling : button.previousElementSibling
                                if (target instanceof HTMLElement) target.focus()
                                else if (event.key === 'ArrowUp') button.parentElement?.previousElementSibling?.querySelector('input')?.focus()
                            }
                        }}>
                        <span className="min-w-0 break-words">{name}
                            {id !== name && <span className="block font-mono text-xs text-[var(--app-hint)]">{id}</span>}
                        </span>
                        {id === (model ?? '') && <Check className="size-4 shrink-0" />}
                    </button>)}
                </div>
            </Popover.Content>
        </Popover.Portal>
    </Popover.Root>
}

export function ReviewTeam({ team }: { team: Team }) {
    const { t } = useTranslation()
    const { agents, rows, error, loading, retry, resize } = team
    const count = rows.length - 1
    return <section className="flex min-w-0 flex-col gap-5 p-4 min-[1150px]:p-6">
        <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold">{t('review.team')}</h3>
            <div className="flex gap-0.5 rounded-lg bg-[var(--app-bg)] p-1 text-[13px]">
                {sizes.map(([key, n]) => <button key={key} type="button" aria-pressed={count === n}
                    disabled={count < 0} onClick={() => resize(n)}
                    className="rounded-md px-2.5 py-1.5 font-medium text-[var(--app-hint)] hover:text-[var(--app-fg)] aria-pressed:bg-[var(--app-dialog-bg)] aria-pressed:text-[var(--app-link)] aria-pressed:shadow-sm">
                    {t('review.' + key)} · {n}
                </button>)}
            </div>
        </div>
        {loading ? <p>{t('review.loading')}</p> : error || !rows.length ? <div>
            {error || t('review.missing')}
            <button type="button" onClick={retry} className="ml-2 text-[var(--app-link)]">{t('review.retry')}</button>
        </div> : <div className="space-y-2.5 text-xs min-[1100px]:text-[13px]">
            <div className={`${grid} text-xs text-[var(--app-hint)]`}>
                {['role', 'agent', 'model', 'effort', 'speed'].map(key => <span key={key}>{t('review.' + key)}</span>)}
            </div>
            {rows.map((row, i) => {
                const { seat, effort, efforts, speed, speeds, update, remove } = row
                const { agent } = seat
                const label = i ? t('review.expert', { n: i }) : t('review.judge')
                const name = (key: string) => label + ' · ' + t('review.' + key)
                return <div key={i} className={`${grid} ${!i ? 'border-b border-[var(--app-border)] pb-3' : ''}`}>
                    <span className={i ? 'font-medium' : 'flex items-center gap-1.5 font-semibold text-[var(--app-link)]'}>
                        {!i && <Scale className="size-4" />}{label}
                    </span>
                    <Pick label={name('agent')} value={agent} icon={<AgentFlavorIcon flavor={agent} className="size-4" />}
                        options={(i ? agents : team.judges).map(row => ({ value: row.agent, label: getFlavorLabel(row.agent) }))}
                        change={value => update({ agent: value as ReviewSeat['agent'] })} />
                    <ModelPicker judge={!i} label={name('model')} row={row} />
                    <Pick label={name('effort')} value={effort ?? undefined} options={efforts}
                        change={value => update(agent === 'cursor' ? { agent, model: value }
                            : agent === 'claude' ? { ...seat, effort: value } : { ...seat, modelReasoningEffort: value })} />
                    <Pick label={name('speed')} value={speed} options={speeds}
                        change={value => update(agent === 'cursor' ? { agent, model: value }
                            : { ...seat, serviceTier: value as ReviewSeat['serviceTier'] })} />
                    {i > 0 && count > 2 && <button type="button" aria-label={t('review.remove', { n: i })} onClick={remove}
                        className="grid size-6 place-items-center rounded text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)] hover:text-[var(--app-fg)]">
                        <X className="size-4" />
                    </button>}
                </div>
            })}
            {count < 5 && <button type="button" className="flex items-center gap-1.5 py-1.5 font-medium text-[var(--app-link)] hover:underline"
                onClick={() => resize(count + 1)}><Plus className="size-4" />{t('review.add')}</button>}
        </div>}
        <div className="mt-auto flex items-start gap-3 rounded-lg bg-[var(--app-subtle-bg)] p-3.5 text-[13px] leading-5">
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-[var(--app-link)]" />
            <div><p className="font-medium">{t('review.rule')}</p><p className="text-[var(--app-hint)]">{t('review.private')}</p></div>
        </div>
    </section>
}
