import { renderProjectIcon } from '@/components/projectIcon'
import { SelectControl } from '@/components/ui/select-control'
import { useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import type { ApiClient, ProjectIdentity, ProjectPreference } from '@/api/client'
import { CloseIcon, PlusIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { compareProjectOrder } from '@/hooks/useProjectPaths'
import { useNarrowViewport } from '@/hooks/useNarrowViewport'
import { projectName } from '@/lib/sessionProjectLabel'
import { useTranslation } from '@/lib/use-translation'
import { useManagerPanel, keepOpenForBack } from './ManagerNavigation'
import { ProjectDeleteDialog } from './ProjectDeleteDialog'
import { ProjectActions, ProjectFolderStatus, ProjectGlyph, ProjectMachineBadge, projectControl, projectIconButton } from './ProjectManagerControls'
import { defaultProjectPreference, moveProject, projectKey, type CreateSessionProject } from './useCreateSessionProjects'

const textButton = 'border-transparent text-[var(--app-hint)] hover:text-[var(--app-fg)]'
const segmentButton = 'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--app-hint)] transition-colors hover:text-[var(--app-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)] aria-pressed:bg-[var(--app-bg)] aria-pressed:text-[var(--app-fg)] aria-pressed:shadow-sm'

function preferencesWithUpdates(
    projects: readonly ProjectPreference[],
    updates: readonly { project: ProjectPreference; patch: Partial<ProjectPreference> }[],
): ProjectPreference[] {
    const next = new Map(projects.map(project => [projectKey(project.machineId, project.path), project]))
    if (updates.some(({ patch }) => patch.isDefault)) {
        for (const [key, project] of next) next.set(key, { ...project, isDefault: false })
    }
    for (const { project, patch } of updates) {
        const { machineId, path } = project
        const key = projectKey(machineId, path)
        next.set(key, { ...(next.get(key) ?? defaultProjectPreference(machineId, path)), ...patch })
    }
    return [...next.values()]
}

export function ProjectManager(props: {
    machineId: string | null
    machines: readonly { machineId: string; host: string; online: boolean }[]
    projects: ProjectPreference[]
    knownProjects: readonly CreateSessionProject[]
    api: Pick<ApiClient, 'checkMachinePathsExists' | 'previewProjectDeletion'>
    save: (projects: ProjectPreference[]) => Promise<void>
    removeProject: (project: ProjectIdentity, revision: string) => Promise<void>
    onSelect: (machineId: string, path: string) => void
    onClose?: () => void
    onBusyChange?: (busy: boolean) => void
}) {
    const { t } = useTranslation()
    const [path, setPath] = useState('')
    const [showAdd, setShowAdd] = useState(false)
    const [addMachine, setAddMachine] = useState(props.machineId ?? '')
    const [search, setSearch] = useState('')
    const [host, setHost] = useState('')
    const [hidden, setHidden] = useState(false)
    const [sort, setSort] = useState('name')
    const [busy, setLocalBusy] = useState(false)
    function setBusy(value: boolean) {
        setLocalBusy(value)
        props.onBusyChange?.(value)
    }
    const [error, setError] = useState(false)
    const [bulk, setBulk] = useState(false)
    const [checked, setChecked] = useState<string[]>([])
    const [confirmation, setConfirmation] = useState<readonly CreateSessionProject[] | null>(null)
    const [deleteTarget, setDeleteTarget] = useState<CreateSessionProject | null>(null)
    const narrow = useNarrowViewport()
    const [filtersOpen, setFiltersOpen] = useState(false)
    useManagerPanel(showAdd, () => { if (!busy) setShowAdd(false) })
    useManagerPanel(hidden, () => setHidden(false))
    useManagerPanel(bulk, () => { if (!busy) setBulk(false) })
    useManagerPanel(filtersOpen, () => setFiltersOpen(false))
    useManagerPanel(Boolean(confirmation), () => { if (!busy) setConfirmation(null) })

    const configured = new Map(props.projects.map((project, index) => [projectKey(project.machineId, project.path), index]))
    const priority = props.projects.filter(project => project.priority && !project.hidden).sort(compareProjectOrder)
    const hiddenCount = props.knownProjects.filter(project => project.hidden).length
    const nameOrder = (a: CreateSessionProject, b: CreateSessionProject) =>
        projectName(a).localeCompare(projectName(b)) ||
        Number(b.status === 'available') - Number(a.status === 'available') ||
        Number(b.isDefault) - Number(a.isDefault) ||
        a.host.localeCompare(b.host)
    const filtered = props.knownProjects
        .filter(project => Boolean(project.hidden) === hidden && (!host || project.machineId === host)
            && `${project.path} ${projectName(project)}`.toLowerCase().includes(search.trim().toLowerCase()))
        .sort((a, b) => {
            if (sort === 'activity') return b.activity - a.activity || nameOrder(a, b)
            if (sort === 'priority') {
                return compareProjectOrder(a, b)
                    || (a.priority ? configured.get(a.key)! - configured.get(b.key)! : 0)
                    || nameOrder(a, b)
            }
            return nameOrder(a, b)
        })
    const candidates = filtered.filter(project => project.status === 'missing')
    const selected = candidates.filter(project => checked.includes(project.key))
    const addTarget = props.machines.find(machine => machine.machineId === addMachine && machine.online)
        ?? props.machines.find(machine => machine.online)
    const validPath = path.trim().startsWith('/') || /^[a-zA-Z]:[\\/]/.test(path.trim()) || path.trim().startsWith('\\\\')
    const canAdd = addTarget && validPath &&
        !props.knownProjects.some(project => project.machineId === addTarget.machineId && project.path === path.trim())

    async function update(next: ProjectPreference[], reportError = true) {
        setBusy(true)
        setError(false)
        try {
            await props.save(next)
            return true
        } catch {
            setError(reportError)
            return false
        } finally {
            setBusy(false)
        }
    }

    async function hideSelected() {
        if (!confirmation?.length) return
        setBusy(true)
        try {
            const pathsByMachine = new Map<string, string[]>()
            for (const project of confirmation) {
                const paths = pathsByMachine.get(project.machineId) ?? []
                paths.push(project.path)
                pathsByMachine.set(project.machineId, paths)
            }
            const stillMissing = await Promise.all([...pathsByMachine].map(async ([machineId, paths]) => {
                const result = await props.api.checkMachinePathsExists(machineId, paths)
                return paths.every(path => result.exists[path] === false && result.missingPaths?.includes(path) && !result.outsideWorkspaceRoots?.includes(path))
            })).catch(() => [false])
            if (!stillMissing.every(Boolean)) throw new Error(t('newSession.projects.cleanupChanged'))
            await props.save(preferencesWithUpdates(props.projects, confirmation.map(project => ({
                project, patch: { hidden: true, isDefault: false },
            }))))
            setBulk(false)
            setChecked([])
        } finally {
            setBusy(false)
        }
    }

    const rows = bulk ? candidates : filtered

    return <section aria-label={t('newSession.projects.all')} className="mx-auto w-full max-w-5xl px-3 pb-3 sm:px-4">
        <div className="flex flex-col gap-2 pb-2">
            <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">{t(bulk ? 'newSession.projects.cleanup' : 'newSession.projects.all')}</h2>
                <div className="flex shrink-0 items-center gap-1">
                    {bulk ? <Button type="button" size="sm" variant="outline" className={textButton} disabled={busy || !candidates.length || selected.length === candidates.length}
                        onClick={() => setChecked(candidates.map(project => project.key))}>{t('newSession.projects.selectAll')}</Button>
                        : addTarget && <Button type="button" size="sm" variant="outline" className={`${textButton} gap-1.5`} aria-expanded={showAdd} onClick={() => setShowAdd(!showAdd)}>
                            <PlusIcon />{t('newSession.projects.addPath')}
                        </Button>}
                    {props.onClose ? <button type="button" data-manager-back aria-label={t('newSession.projects.close')} title={t('newSession.projects.close')}
                        className={projectIconButton} disabled={busy} onClick={props.onClose}><CloseIcon /></button> : null}
                </div>
            </div>
            {!bulk && showAdd && addTarget ? <div className="space-y-2 rounded-lg border border-[var(--app-border)] p-2.5">
                <p className="text-xs text-[var(--app-hint)]">{t('newSession.projects.hint')}</p>
                <div className="flex flex-wrap gap-2">
                    <SelectControl aria-label={t('newSession.machine')} compact className="h-9" value={addTarget.machineId} onChange={event => setAddMachine(event.target.value)} disabled={busy}>
                        {props.machines.filter(machine => machine.online).map(machine => <option key={machine.machineId} value={machine.machineId}>{machine.host}</option>)}
                    </SelectControl>
                    <input aria-label={t('newSession.projects.path')} placeholder={t('newSession.projects.path')} value={path} onChange={e => setPath(e.target.value)}
                        maxLength={4096} className={`${projectControl} min-w-32 flex-1`} />
                    <button type="button" disabled={busy || !canAdd} onClick={async () => {
                        if (await update([...props.projects, defaultProjectPreference(addTarget.machineId, path.trim())])) setPath('')
                    }} className={projectControl}>{t('newSession.projects.add')}</button>
                </div>
                {path.trim() && !validPath && <p role="status" className="text-xs text-[var(--app-hint)]">{t('newSession.projects.absolutePath')}</p>}
            </div> : null}
            {bulk ? <p className="text-xs text-[var(--app-hint)]">{t('newSession.projects.missingCount', { count: candidates.length })}</p> : <>
                <div className="flex min-w-0 items-center rounded-lg border border-[var(--app-border)] bg-[var(--app-subtle-bg)] focus-within:ring-1 focus-within:ring-[var(--app-link)]">
                    <div className="flex min-w-0 flex-1 items-center gap-2 px-2.5 text-[var(--app-hint)]">
                        <ProjectGlyph><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></ProjectGlyph>
                        <input type="search" aria-label={t('newSession.projects.search')} placeholder={t('newSession.projects.search')} value={search}
                            onChange={event => setSearch(event.target.value)} className="min-h-9 min-w-0 flex-1 bg-transparent text-sm text-[var(--app-fg)] outline-none" />
                    </div>
                    <Popover.Root open={filtersOpen} onOpenChange={setFiltersOpen}>
                        <Popover.Trigger asChild>
                            <button type="button" className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-r-lg border-l border-[var(--app-divider)] px-2.5 text-xs text-[var(--app-hint)] transition-colors hover:bg-[var(--app-secondary-bg)] hover:text-[var(--app-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)] aria-expanded:text-[var(--app-link)]">
                                <ProjectGlyph><path d="M4 7h16M7 12h10m-7 5h4" /></ProjectGlyph>
                                {t('newSession.projects.filters')}
                                {(host || sort !== 'name') && <span className="size-1.5 rounded-full bg-[var(--app-link)]" aria-label={t('newSession.projects.filtered')} />}
                            </button>
                        </Popover.Trigger>
                        <Popover.Portal>
                            <Popover.Content onInteractOutside={keepOpenForBack} aria-label={t('newSession.projects.filters')} align="end" sideOffset={4} collisionPadding={12}
                                className="z-50 grid w-56 gap-2 rounded-xl border border-[var(--app-border)] bg-[var(--app-dialog-bg)] p-3 text-xs shadow-xl">
                                <label className="grid gap-1 text-[var(--app-hint)]">
                                    {t('newSession.machine')}
                                    <SelectControl compact className="h-9" value={host} onChange={event => setHost(event.target.value)}>
                                        <option value="">{t('newSession.projects.allMachines')}</option>
                                        {props.machines.map(machine => <option key={machine.machineId} value={machine.machineId}>{machine.host}</option>)}
                                    </SelectControl>
                                </label>
                                <label className="grid gap-1 text-[var(--app-hint)]">
                                    {t('newSession.projects.sort')}
                                    <SelectControl compact className="h-9" value={sort} onChange={event => setSort(event.target.value)}>
                                        <option value="name">{t('newSession.projects.sortName')}</option>
                                        <option value="activity">{t('newSession.projects.sortActivity')}</option>
                                        <option value="priority">{t('newSession.projects.sortPriority')}</option>
                                    </SelectControl>
                                </label>
                            </Popover.Content>
                        </Popover.Portal>
                    </Popover.Root>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="inline-flex rounded-xl bg-[var(--app-secondary-bg)] p-1">
                        <button type="button" aria-pressed={!hidden} className={segmentButton} onClick={() => setHidden(false)}>
                            {t('newSession.projects.visibleList')}
                        </button>
                        <button type="button" aria-pressed={hidden} className={segmentButton} onClick={() => setHidden(true)}>
                            {t('newSession.projects.hiddenList')}
                            <span className="rounded-full bg-[var(--app-subtle-bg)] px-1.5 text-[11px] tabular-nums">{hiddenCount}</span>
                        </button>
                    </div>
                    {!hidden && <Button type="button" size="sm" variant="outline" className={`${textButton} gap-1.5`}
                        disabled={busy || !candidates.length} title={t(candidates.length ? 'newSession.projects.cleanup' : 'newSession.projects.noMissing')}
                        onClick={() => { setChecked([]); setBulk(true) }}>
                        <ProjectGlyph><rect x="4" y="4" width="16" height="16" rx="3" /><path d="m8 12 3 3 5-6" /></ProjectGlyph>
                        {t('newSession.projects.cleanup')}
                        <span className="tabular-nums">{candidates.length}</span>
                    </Button>}
                </div>
            </>}
        </div>
        {rows.length ? <ul className="max-h-[min(60dvh,34rem)] space-y-0.5 overflow-y-auto overscroll-contain">
            {rows.map(project => {
                const name = projectName(project)
                const verifiedDefault = project.isDefault && project.status === 'available'
                const isChecked = checked.includes(project.key)
                const info = <>
                    <span className="flex min-w-0 items-center gap-1.5">
                        {renderProjectIcon(project.path, project.avatarDataUrl, 'size-4 shrink-0')}
                        <span className="truncate text-sm font-medium" title={project.path}>{name}</span>
                        {project.priority && <span className="shrink-0 rounded px-1 text-[11px] text-[var(--app-link)]">{t('newSession.projects.pinned')}</span>}
                        {project.isDefault && <span className={`max-w-[52%] shrink-0 truncate text-[11px] ${verifiedDefault ? 'text-[var(--app-link)]' : 'text-[var(--app-hint)]'}`}
                            title={t(verifiedDefault ? 'newSession.projects.defaultSet' : 'newSession.projects.savedDefaultHint')}>
                            {t(verifiedDefault ? 'newSession.projects.defaultSet' : 'newSession.projects.savedDefault')}
                        </span>}
                    </span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-[var(--app-hint)]">
                        <ProjectMachineBadge host={project.host} />
                        <span className="truncate" title={project.path}>{project.path}</span>
                    </span>
                </>
                const index = priority.findIndex(item => projectKey(item.machineId, item.path) === project.key)
                const up = index > 0 ? priority[index - 1] : undefined
                const down = index >= 0 ? priority[index + 1] : undefined
                const visibilityAction = t(project.hidden ? 'newSession.projects.show' : 'newSession.projects.hide')
                return <li key={project.key} className={`flex min-w-0 items-center rounded-lg pr-1 transition-colors hover:bg-[var(--app-secondary-bg)] ${bulk && isChecked ? 'bg-[var(--app-secondary-bg)]' : ''}`}>
                    {!bulk && <ProjectFolderStatus status={project.status} />}
                    {bulk ? <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-2 py-1.5">
                        <input type="checkbox" className="size-4 shrink-0 accent-[var(--app-link)]" checked={isChecked} disabled={busy}
                            aria-label={`${name} · ${project.host} · ${project.path}`}
                            onChange={event => setChecked(event.target.checked ? [...checked, project.key] : checked.filter(key => key !== project.key))} />
                        <span className="min-w-0 flex-1">{info}</span>
                    </label> : <div className="min-w-0 flex-1 py-1.5">{info}</div>}
                    {bulk ? <ProjectFolderStatus status={project.status} /> : <>
                        <Button type="button" variant="outline" size="sm" className={`${textButton} shrink-0 px-2 text-xs max-sm:min-h-10`}
                            disabled={busy} aria-label={`${visibilityAction} · ${name} · ${project.host}`} title={visibilityAction}
                            onClick={() => void update(preferencesWithUpdates(props.projects, [{
                                project, patch: project.hidden ? { hidden: false } : { hidden: true, isDefault: false },
                            }]))}>
                            {visibilityAction}
                        </Button>
                        {project.hidden
                            ? <Button type="button" size="sm" variant="outline" disabled={busy}
                                className={`${textButton} shrink-0 px-2 text-xs text-[var(--app-badge-error-text)] max-sm:min-h-10`}
                                aria-label={`${t('newSession.projects.delete')} · ${name} · ${project.host}`}
                                onClick={() => setDeleteTarget(project)}>{t('newSession.projects.deleteShort')}</Button>
                            : <ProjectActions project={project} narrow={narrow} busy={busy} canMoveUp={Boolean(up)} canMoveDown={Boolean(down)}
                            onChange={patch => update(preferencesWithUpdates(props.projects, [{ project, patch }]), false)}
                            onMove={direction => update(moveProject(props.projects, priority, index, index + (direction === 'up' ? -1 : 1)), false)}
                            onSelect={() => props.onSelect(project.machineId, project.path)}
                            onDelete={() => setDeleteTarget(project)} />}
                    </>}
                </li>
            })}
        </ul> : <p className="px-3 py-6 text-center text-sm text-[var(--app-hint)]">{t('newSession.projects.empty')}</p>}
        {bulk && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--app-divider)] px-2 py-2.5">
            <span className="text-xs text-[var(--app-hint)]" aria-live="polite">{t('newSession.projects.selectedCount', { count: selected.length })}</span>
            <div className="flex gap-2">
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setBulk(false)}>{t('button.cancel')}</Button>
                <Button type="button" size="sm" disabled={busy || !selected.length} onClick={() => setConfirmation(selected)}>{t('newSession.projects.reviewCleanup')}</Button>
            </div>
        </div>}
        {error && <p role="alert" className="px-3 py-2 text-xs text-red-600 dark:text-red-400">{t('newSession.projects.error')}</p>}
        <ConfirmDialog isOpen={confirmation !== null} onClose={() => { if (!busy) setConfirmation(null) }}
            title={t('newSession.projects.confirmCleanup', { count: confirmation?.length ?? 0 })}
            description={t('newSession.projects.cleanupHint')}
            confirmLabel={t('newSession.projects.hide')}
            confirmingLabel={t('newSession.projects.saving')}
            onConfirm={hideSelected}
            isPending={busy}>
            {confirmation && <ul aria-label={t('newSession.projects.cleanupSelection')} className="mt-3 max-h-[35dvh] divide-y divide-[var(--app-divider)] overflow-y-auto overscroll-contain rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)]">
                {confirmation.map(project => <li key={project.key} className="px-2.5 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                        <ProjectMachineBadge host={project.host} />
                        <span className="min-w-0 break-all text-xs font-medium" title={project.path}>{projectName(project)}</span>
                    </div>
                    <p className="mt-1 break-all text-xs text-[var(--app-hint)]">{project.path}</p>
                    {project.isDefault && <p className="mt-1 text-xs text-[var(--app-hint)]">{t('newSession.projects.cleanupClearsDefault')}</p>}
                </li>)}
            </ul>}
        </ConfirmDialog>
        {deleteTarget && <ProjectDeleteDialog project={deleteTarget} api={props.api} onDelete={props.removeProject}
            onClose={() => setDeleteTarget(null)} />}
    </section>
}
