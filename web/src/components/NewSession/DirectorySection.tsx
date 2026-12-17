import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import * as Popover from '@radix-ui/react-popover'
import type { Suggestion } from '@/hooks/useActiveSuggestions'
import { Autocomplete } from '@/components/ChatInput/Autocomplete'
import { FloatingOverlay } from '@/components/ChatInput/FloatingOverlay'
import { MachineDeviceIcon } from '@/components/MachineDeviceIcon'
import { getProjectLabelHue } from '@/components/SessionRowSummary'
import type { ProjectPreference } from '@/api/client'
import { projectName } from '@/lib/sessionProjectLabel'
import { useTranslation } from '@/lib/use-translation'
import { DirectoryInput } from './DirectoryInput'
import { useProjectReorder, type ProjectChipOrder, type ProjectOrderProps } from './useProjectReorder'


function CodexImportIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            {/* 中文注释：导入 Codex 历史依赖当前目录，放在 Browse 后面表达“选目录后导入”；图标用“下载进托盘”样式，与刷新图标区分。 */}
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="12" x2="12" y2="3" />
        </svg>
    )
}

function FolderIcon(props: { className?: string }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={props.className}>
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1-2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
    )
}

function PathChip(props: {
    path: string
    isDisabled: boolean
    onPathClick: (path: string) => void
    project?: ProjectPreference
    selected?: boolean
    host?: string
    offline?: boolean
    statusLabel?: string
    order?: ProjectChipOrder
}) {
    const hue = props.project?.colorHue ?? getProjectLabelHue(props.path)
    return (
        <button
            {...props.order?.drag}
            data-offline={props.offline || undefined}
            data-dragging={props.order?.dragging || undefined}
            data-target={props.order?.target || undefined}
            data-editing={props.order?.editing || undefined}
            type="button"
            onClick={() => props.order?.editing ? props.order.pick() : props.onPathClick(props.path)}
            disabled={props.isDisabled}
            className="inline-flex max-w-full shrink-0 data-[dragging]:opacity-50 data-[editing]:min-h-9 data-[target]:outline-2 data-[target]:outline-offset-2 data-[target]:outline-[var(--app-link)] items-center gap-1.5 rounded-[5px] border border-[var(--session-project-border)] bg-[var(--session-project-bg)] px-2 py-1 text-xs font-medium leading-tight text-[var(--session-project-fg)] transition-[filter] enabled:hover:brightness-110 aria-pressed:ring-1 aria-pressed:ring-[var(--app-link)] disabled:opacity-50 data-[offline]:disabled:opacity-100"
            style={(props.offline ? {
                '--session-project-fg': 'light-dark(#505960, #bdc7d1)',
                '--session-project-bg': 'light-dark(#e9edf0, #39424b)',
                '--session-project-border': 'light-dark(#c2cbd3, #56616c)',
            } : {
                // Same hue hashing as the session list project
                // badges, so one project keeps its color in both.
                '--session-project-fg': `light-dark(hsl(${hue} 78% 27%), hsl(${hue} 95% 88%))`,
                '--session-project-bg': `light-dark(hsl(${hue} 92% 89%), hsl(${hue} 68% 30%))`,
                '--session-project-border': `light-dark(hsl(${hue} 70% 72%), hsl(${hue} 68% 45%))`,
            }) as CSSProperties}
            title={props.host ? `${props.host} · ${props.path}` : props.path}
            aria-label={props.host ? [props.path, props.host, props.statusLabel].filter(Boolean).join(' · ') : props.path}
            aria-pressed={props.order?.editing ? props.order.selected : props.selected}
        >
            {props.order?.pinned && <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 16v5m-6-5h12l-3-4V5h2V3H7v2h2v7z" /></svg>}
            {props.project?.avatarDataUrl && (
                <img src={props.project.avatarDataUrl} alt="" draggable={false} className="-my-0.5 size-5 shrink-0 rounded-full" />
            )}
            <span className="max-w-[200px] truncate">{projectName(props.project ?? props)}</span>
            {props.host ? <span className="flex shrink-0 items-center gap-1 border-l border-current/25 pl-1.5 text-[10px]">
                <MachineDeviceIcon label={props.host.toUpperCase()} />
                <span className="[text-box:trim-both_cap_alphabetic]">{props.host}{!props.offline && props.statusLabel ? ` · ${props.statusLabel}` : null}</span>
            </span> : null}
        </button>
    )
}

type PathRowProps = {
    label: string
    paths: readonly string[]
    isDisabled: boolean
    onPathClick: (path: string) => void
    projectForPath?: (path: string) => ProjectPreference | undefined
}

function PathRow(props: PathRowProps) {
    if (props.paths.length === 0) return null
    return (
        <div className="flex flex-col gap-1 mt-1">
            <span className="text-xs text-[var(--app-hint)]">{props.label}:</span>
            <div className="flex flex-wrap gap-x-2 gap-y-3">
                {props.paths.map((path) => (
                    <PathChip
                        key={path}
                        path={path}
                        project={props.projectForPath?.(path)}
                        isDisabled={props.isDisabled}
                        onPathClick={props.onPathClick}
                    />
                ))}
            </div>
        </div>
    )
}

/** Two compact rows on phones, one full row on wider screens. */
function ResponsivePathRow<T>(props: {
    label: string
    moreLabel: string
    isDisabled: boolean
    expanded?: boolean
    items: readonly T[]
    renderChip: (item: T, measurement: boolean, close?: () => void) => React.ReactNode
}) {
    const [visibleCount, setVisibleCount] = useState(props.items.length)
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
                setVisibleCount(props.items.length)
                return
            }
            const children = Array.from(samples.children) as HTMLElement[]
            const moreWidth = children.pop()!.getBoundingClientRect().width
            const gap = parseFloat(getComputedStyle(samples).columnGap) || 0
            const maxRows = wide.matches ? 1 : 2
            let row = 1
            let used = 0
            let count = 0
            for (const [index, child] of children.entries()) {
                const chipWidth = child.getBoundingClientRect().width
                if (used && used + gap + chipWidth > width) {
                    row++
                    used = 0
                }
                if (row > maxRows) break
                used += (used ? gap : 0) + chipWidth
                // Reserve room for the overflow button unless every project fits.
                if (index === children.length - 1 || row < maxRows || used + gap + moreWidth <= width) {
                    count = index + 1
                }
            }
            setVisibleCount(count)
        }
        measure()
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
        observer?.observe(root)
        wide.addEventListener('change', measure)
        void document.fonts?.ready.then(measure)
        return () => { disposed = true; observer?.disconnect(); wide.removeEventListener('change', measure) }
    }, [props.items, props.renderChip])
    const count = props.expanded ? props.items.length : visibleCount
    const remaining = props.items.slice(count)
    const more = <button type="button" disabled={props.isDisabled} aria-label={props.moreLabel} title={props.moreLabel}
        className="flex h-[25px] w-8 shrink-0 items-center justify-center rounded-[5px] border border-[var(--app-border)] text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)] focus-visible:outline-2 focus-visible:outline-[var(--app-link)] disabled:opacity-50">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" /></svg>
    </button>
    if (!props.items.length) return null
    return <div className="relative mt-1 flex min-w-0 flex-col gap-1">
        <span id={labelId} className="text-xs text-[var(--app-hint)]">{props.label}:</span>
        <div className="pointer-events-none invisible absolute inset-0 overflow-hidden" aria-hidden="true">
            <div ref={measurements} className="flex w-max gap-2">
                {props.items.map(item => props.renderChip(item, true))}
                {more}
            </div>
        </div>
        <div ref={container} role="group" aria-labelledby={labelId} className="flex min-w-0 flex-wrap gap-2">
            {props.items.slice(0, count).map(item => props.renderChip(item, false))}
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

const unavailableLabels = {
    offline: 'newSession.projects.offline',
    missing: 'newSession.projects.missing',
    outside: 'newSession.projects.outside',
    unknown: 'newSession.projects.unchecked',
} as const

export function MachineProjectShortcuts(props: ProjectOrderProps & {
    checking: boolean
    machineId: string | null
    directory: string
    onSelect: (machineId: string, path: string) => void
}) {
    const { t } = useTranslation()
    const labelId = useId()
    const order = useProjectReorder(props)
    const action = 'min-h-8 rounded px-2 text-xs font-medium text-[var(--app-link)] hover:bg-[var(--app-subtle-bg)] disabled:opacity-50'
    return <section aria-labelledby={labelId} className="flex flex-col gap-1">
        <div className="flex items-center gap-1">
            <h2 id={labelId} className="mr-auto text-sm font-medium">{t('newSession.projects.title')}</h2>
            {order.editing && order.manual && <button type="button" className={action} disabled={!order.enabled}
                onClick={order.reset}>{t('newSession.projects.resetOrder')}</button>}
            {order.show && <button type="button" className={action} disabled={order.editing ? order.busy : !order.enabled}
                onClick={order.toggle}>{t(order.editing ? 'newSession.projects.done' : 'newSession.projects.reorder')}</button>}
        </div>
        {order.editing && <p role="status" className="text-xs text-[var(--app-hint)]">
            {t(order.picking ? 'newSession.projects.pickTarget' : 'newSession.projects.pickSource')}
        </p>}
        {order.error && <p role="alert" className="text-xs text-red-500">{t('newSession.projects.error')}</p>}
        {props.checking && !props.working.length && !props.recent.length
            ? <p role="status" className="text-xs text-[var(--app-hint)]">{t('newSession.projects.checking')}</p>
            : null}
        {([
            { label: t('newSession.working'), projects: props.working },
            { label: t('newSession.recent'), projects: props.recent },
        ]).map(({ label, projects }) => <ResponsivePathRow key={label} label={label}
            items={projects} expanded={order.editing} isDisabled={props.isDisabled}
            moreLabel={t('newSession.projects.moreProjects', { list: label })}
            renderChip={(project, measurement, close) => {
                const chip = measurement ? undefined : order.chip(project)
                return <PathChip
                    order={chip}
                    key={project.key}
                    path={project.path}
                    host={project.host}
                    offline={project.status === 'offline'}
                    statusLabel={project.status === 'available' ? undefined : t(unavailableLabels[project.status])}
                    project={project}
                    isDisabled={measurement || props.isDisabled || (chip?.editing ? chip.disabled : project.status !== 'available')}
                    selected={!measurement && project.machineId === props.machineId && project.path === props.directory}
                    onPathClick={path => { props.onSelect(project.machineId, path); close?.() }}
                />
            }} />)}
    </section>
}

export function DirectoryStatus({ message, tone }: {
    message?: string | null
    tone?: 'warning' | 'error' | null
}) {
    if (!message) return null
    return <div className={`mt-1 rounded-md px-2 py-1 text-xs ${tone === 'error'
        ? 'bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-400'
        : 'bg-amber-500/10 text-[var(--app-hint)]'}`}>{message}</div>
}

export function DirectorySection(props: {
    label?: string
    machineLabel?: string
    directory: string
    suggestions: readonly Suggestion[]
    selectedIndex: number
    isDisabled: boolean
    workPaths: string[]
    recentPaths: string[]
    showShortcutHint?: boolean
    projectForPath?: (path: string) => ProjectPreference | undefined
    statusMessage?: string | null
    statusTone?: 'warning' | 'error' | null
    onDirectoryChange: (value: string) => void
    onDirectoryFocus: () => void
    onDirectoryBlur: () => void
    onDirectoryKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void
    onSuggestionSelect: (index: number) => void
    onPathClick: (path: string) => void
    onChooseFolder?: () => void
    onImportCodexHistory?: () => void
    isImportingCodexHistory?: boolean
}) {
    const { t } = useTranslation()
    const inputId = useId()
    const showShortcutHint = props.showShortcutHint && props.onChooseFolder && !props.isDisabled
        && props.workPaths.length === 0 && props.recentPaths.length === 0

    return (
        <div className="flex flex-col gap-1.5 px-3 py-3">
            <div className="flex items-center gap-2">
                <label htmlFor={inputId} className="text-xs font-medium text-[var(--app-hint)]">
                    {props.label ?? t('newSession.directory')}
                </label>
                {props.machineLabel ? <span id={`${inputId}-machine`} title={props.machineLabel}
                    className="flex min-w-0 items-center gap-1 border-l border-[var(--app-border)] pl-2 text-xs text-[var(--app-hint)]">
                    <MachineDeviceIcon label={props.machineLabel.toUpperCase()} />
                    <span className="min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap [text-box:trim-both_cap_alphabetic]">{props.machineLabel}</span>
                </span> : null}
            </div>
            <div className="flex items-start gap-2">
                <div className="relative flex-1 min-w-0">
                    <DirectoryInput
                        id={inputId}
                        type="text"
                        aria-label={t('newSession.directory')}
                        aria-describedby={[
                            props.machineLabel ? `${inputId}-machine` : '',
                            showShortcutHint ? `${inputId}-hint` : '',
                        ].filter(Boolean).join(' ') || undefined}
                        placeholder={t('newSession.placeholder')}
                        value={props.directory}
                        onChange={(event) => props.onDirectoryChange(event.target.value)}
                        onKeyDown={props.onDirectoryKeyDown}
                        onFocus={props.onDirectoryFocus}
                        onBlur={props.onDirectoryBlur}
                        disabled={props.isDisabled}
                        className="w-full rounded-md border border-[var(--app-border)] bg-[var(--app-bg)] p-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--app-link)] disabled:opacity-50"
                    />
                    {props.suggestions.length > 0 && (
                        <div className="absolute top-full left-0 right-0 z-10 mt-1">
                            <FloatingOverlay maxHeight={200}>
                                <Autocomplete
                                    suggestions={props.suggestions}
                                    selectedIndex={props.selectedIndex}
                                    onSelect={props.onSuggestionSelect}
                                />
                            </FloatingOverlay>
                        </div>
                    )}
                </div>
                {props.onChooseFolder && (
                    <button
                        type="button"
                        onClick={props.onChooseFolder}
                        disabled={props.isDisabled}
                        aria-label={t('newSession.browse')}
                        className="self-stretch shrink-0 flex min-w-10 items-center justify-center gap-1 rounded-md border border-[var(--app-border)] bg-[var(--app-subtle-bg)] px-2 py-2 text-xs text-[var(--app-fg)] hover:bg-[var(--app-secondary-bg)] transition-colors disabled:opacity-50"
                        title={t('newSession.browse')}
                    >
                        <FolderIcon className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">{t('newSession.browse')}</span>
                    </button>
                )}

                {props.onImportCodexHistory ? (
                    <button
                        type="button"
                        onClick={props.onImportCodexHistory}
                        disabled={props.isDisabled || props.isImportingCodexHistory}
                        aria-label={t('codexSync.tooltip')}
                        aria-busy={props.isImportingCodexHistory}
                        className="shrink-0 flex items-center gap-1 rounded-md border border-[var(--app-border)] bg-[var(--app-subtle-bg)] px-2 py-2 text-xs text-[var(--app-fg)] hover:bg-[var(--app-secondary-bg)] transition-colors disabled:opacity-50"
                        title={t('codexSync.tooltip')}
                    >
                        <CodexImportIcon className={`h-3.5 w-3.5 ${props.isImportingCodexHistory ? 'animate-spin' : ''}`} />
                        {t('codexSync.newSessionAction')}
                    </button>
                ) : null}
            </div>

            {showShortcutHint ? (
                <p id={`${inputId}-hint`} className={`text-xs text-[var(--app-hint)] ${props.suggestions.length > 0 ? 'invisible' : ''}`}>
                    {t('newSession.noProjectShortcuts')}
                </p>
            ) : null}
            <PathRow
                projectForPath={props.projectForPath}
                label={t('newSession.working')}
                paths={props.workPaths}
                isDisabled={props.isDisabled}
                onPathClick={props.onPathClick}
            />
            <ResponsivePathRow
                label={t('newSession.recent')}
                moreLabel={t('newSession.moreRecentPaths')}
                items={props.recentPaths}
                isDisabled={props.isDisabled}
                renderChip={(path, measurement, close) => <PathChip
                    key={path} path={path} project={props.projectForPath?.(path)} isDisabled={measurement || props.isDisabled}
                    onPathClick={chosen => { props.onPathClick(chosen); close?.() }}
                />}
            />
            <DirectoryStatus message={props.statusMessage} tone={props.statusTone} />
        </div>
    )
}
