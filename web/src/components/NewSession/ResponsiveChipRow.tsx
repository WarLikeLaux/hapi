import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import * as Popover from '@radix-ui/react-popover'

function selectedFirst<T>(items: readonly T[], index: number) {
    return [items[index], ...items.slice(0, index), ...items.slice(index + 1)]
}

export function chipLayout(widths: number[], width: number, gap: number, moreWidth: number, maxRows: number, selectedIndex = -1) {
    function fit(chips: number[]) {
        let row = 1
        let used = 0
        let count = 0
        for (const [index, chipWidth] of chips.entries()) {
            if (used && used + gap + chipWidth > width) {
                row++
                used = 0
            }
            if (row > maxRows) break
            used += (used ? gap : 0) + chipWidth
            // Reserve room for the overflow button unless every chip fits.
            if (index === chips.length - 1 || row < maxRows || used + gap + moreWidth <= width) {
                count = index + 1
            }
        }
        return count
    }

    const count = fit(widths)
    if (selectedIndex < count || selectedIndex >= widths.length) return { count, promote: false }

    // Only move the selection when it would be hidden. Its width may differ
    // from every visible chip, so measure the resulting order again.
    return { count: Math.max(1, fit(selectedFirst(widths, selectedIndex))), promote: true }
}

/** Two compact rows on phones, one full row on wider screens. */
export function ResponsiveChipRow<T>(props: {
    label?: string
    selectedIndex?: number
    moreLabel: string
    isDisabled: boolean
    expanded?: boolean
    items: readonly T[]
    renderChip: (item: T, measurement: boolean, close?: () => void) => React.ReactNode
}) {
    const [visibleCount, setVisibleCount] = useState(props.items.length)
    const [promoteSelection, setPromoteSelection] = useState(false)
    const [open, setOpen] = useState(false)
    const measurements = useRef<HTMLDivElement>(null)
    const container = useRef<HTMLDivElement>(null)
    const labelId = useId()
    useEffect(() => { setOpen(false) }, [visibleCount, props.isDisabled])
    useLayoutEffect(() => {
        const root = container.current
        const samples = measurements.current
        if (!root || !samples) return
        const wide = window.matchMedia('(min-width: 640px)')
        let disposed = false
        function measure() {
            if (disposed || !root || !samples) return
            const width = root.getBoundingClientRect().width
            if (!width) {
                setPromoteSelection(false)
                setVisibleCount(props.items.length)
                return
            }
            const children = Array.from(samples.children) as HTMLElement[]
            const moreWidth = children.pop()!.getBoundingClientRect().width
            const gap = parseFloat(getComputedStyle(samples).columnGap) || 0
            const maxRows = wide.matches ? 1 : 2
            const widths = children.map(child => child.getBoundingClientRect().width)
            const layout = chipLayout(widths, width, gap, moreWidth, maxRows, props.selectedIndex)
            setVisibleCount(layout.count)
            setPromoteSelection(layout.promote)
        }
        measure()
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
        observer?.observe(root)
        wide.addEventListener('change', measure)
        void document.fonts?.ready.then(measure)
        return () => { disposed = true; observer?.disconnect(); wide.removeEventListener('change', measure) }
    }, [props.items, props.renderChip, props.selectedIndex])
    const count = props.expanded ? props.items.length : visibleCount
    const selected = props.selectedIndex ?? -1
    const items = promoteSelection && selected > 0 && selected < props.items.length
        ? selectedFirst(props.items, selected)
        : props.items
    const remaining = items.slice(count)
    const more = <button type="button" disabled={props.isDisabled} aria-label={props.moreLabel} title={props.moreLabel}
        className="flex h-[25px] w-8 shrink-0 items-center justify-center rounded-[5px] border border-[var(--app-border)] text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)] focus-visible:outline-2 focus-visible:outline-[var(--app-link)] disabled:opacity-50">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" /></svg>
    </button>
    if (!props.items.length) return null
    return <div className={props.label ? 'relative mt-1 flex min-w-0 flex-col gap-1' : 'relative min-w-0 flex-1'}>
        {props.label && <span id={labelId} className="text-xs text-[var(--app-hint)]">{props.label}:</span>}
        <div className="pointer-events-none invisible absolute inset-0 overflow-hidden" aria-hidden="true">
            <div ref={measurements} className="flex w-max gap-2">
                {props.items.map(item => props.renderChip(item, true))}
                {more}
            </div>
        </div>
        <div ref={container} role={props.label ? 'group' : undefined} aria-labelledby={props.label ? labelId : undefined} className={`flex min-w-0 flex-wrap items-center gap-2 ${promoteSelection ? 'sm:flex-nowrap' : ''}`}>
            {items.slice(0, count).map(item => props.renderChip(item, false))}
            {remaining.length ? <Popover.Root open={open && !props.isDisabled} onOpenChange={setOpen}>
                <Popover.Trigger asChild>{more}</Popover.Trigger>
                <Popover.Portal><Popover.Content aria-label={props.moreLabel} side="bottom" align="end" sideOffset={6} collisionPadding={12}
                    className="z-50 flex max-h-[min(22rem,var(--radix-popover-content-available-height))] w-[min(24rem,calc(100vw-1.5rem))] flex-wrap gap-2 overflow-y-auto rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] p-3 text-[var(--app-fg)] shadow-lg">
                    {remaining.map(item => props.renderChip(item, false, () => setOpen(false)))}
                </Popover.Content></Popover.Portal>
            </Popover.Root> : null}
        </div>
    </div>
}
