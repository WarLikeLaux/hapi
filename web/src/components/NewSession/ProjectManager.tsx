import { useState } from 'react'
import type { ApiClient, ProjectPreference } from '@/api/client'
import { MachineDeviceIcon } from '@/components/MachineDeviceIcon'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { useTranslation } from '@/lib/use-translation'
import { basename } from '@/utils/path'
import { defaultProjectPreference, projectKey, type CreateSessionProject } from './useCreateSessionProjects'

const control = 'min-h-8 rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] px-2 py-1.5 text-xs text-[var(--app-fg)] focus-visible:outline-2 focus-visible:outline-[var(--app-link)] disabled:opacity-40'
const nameOf = (project: ProjectPreference) => project.alias || basename(project.path)
const statusLabels = {
    available: null,
    missing: 'newSession.projects.missing',
    outside: 'newSession.directoryOutsideWorkspaceRoots',
    offline: 'newSession.projects.offline',
    unknown: 'newSession.projects.unchecked',
} as const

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
    api: Pick<ApiClient, 'checkMachinePathsExists'>
    save: (projects: ProjectPreference[]) => Promise<void>
    onSelect: (machineId: string, path: string) => void
}) {
    const { t } = useTranslation()
    const [path, setPath] = useState('')
    const [showAdd, setShowAdd] = useState(false)
    const [addMachine, setAddMachine] = useState(props.machineId ?? '')
    const [search, setSearch] = useState('')
    const [host, setHost] = useState('')
    const [hidden, setHidden] = useState(false)
    const [sort, setSort] = useState('name')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(false)
    const [bulk, setBulk] = useState(false)
    const [checked, setChecked] = useState<string[]>([])
    const [confirm, setConfirm] = useState(false)

    const configured = new Map(props.projects.map((project, index) => [projectKey(project.machineId, project.path), index]))
    const priority = props.projects.filter(project => project.priority && !project.hidden)
    const hiddenCount = props.knownProjects.filter(project => project.hidden).length
    const nameOrder = (a: CreateSessionProject, b: CreateSessionProject) =>
        nameOf(a).localeCompare(nameOf(b)) ||
        Number(b.status === 'available') - Number(a.status === 'available') ||
        Number(b.isDefault) - Number(a.isDefault) ||
        a.host.localeCompare(b.host)
    const filtered = props.knownProjects
        .filter(project => Boolean(project.hidden) === hidden && (!host || project.machineId === host)
            && `${project.path} ${nameOf(project)}`.toLowerCase().includes(search.trim().toLowerCase()))
        .sort((a, b) => {
            if (sort === 'activity') return b.activity - a.activity || nameOrder(a, b)
            if (sort === 'priority') {
                return Number(b.priority) - Number(a.priority)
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

    async function update(next: ProjectPreference[]) {
        setBusy(true)
        setError(false)
        try {
            await props.save(next)
            return true
        } catch {
            setError(true)
            return false
        } finally {
            setBusy(false)
        }
    }

    function change(project: ProjectPreference, patch: Partial<ProjectPreference>) {
        void update(preferencesWithUpdates(props.projects, [{ project, patch }]))
    }

    function move(project: CreateSessionProject, target: ProjectPreference) {
        const index = configured.get(project.key)!
        const other = configured.get(projectKey(target.machineId, target.path))!
        const next = [...props.projects]
        ;[next[index], next[other]] = [next[other], next[index]]
        void update(next)
    }

    async function hideSelected() {
        setBusy(true)
        try {
            const pathsByMachine = new Map<string, string[]>()
            for (const project of selected) {
                const paths = pathsByMachine.get(project.machineId) ?? []
                paths.push(project.path)
                pathsByMachine.set(project.machineId, paths)
            }
            const stillMissing = await Promise.all([...pathsByMachine].map(async ([machineId, paths]) => {
                const result = await props.api.checkMachinePathsExists(machineId, paths)
                return paths.every(path => result.missingPaths?.includes(path) && !result.outsideWorkspaceRoots?.includes(path))
            })).catch(() => [false])
            if (!selected.length || !stillMissing.every(Boolean)) throw new Error(t('newSession.projects.cleanupChanged'))
            await props.save(preferencesWithUpdates(props.projects, selected.map(project => ({
                project, patch: { hidden: true, isDefault: false },
            }))))
            setBulk(false)
            setChecked([])
            setHidden(true)
        } finally {
            setBusy(false)
        }
    }

    return <section aria-label={t('newSession.projects.all')} className="mx-3 mb-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-subtle-bg)] p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{t('newSession.projects.all')}</h2>
            {!bulk && addTarget ? <button type="button" className={control} aria-expanded={showAdd} onClick={() => setShowAdd(!showAdd)}>{t('newSession.projects.addPath')}</button> : null}
        </div>
        {!bulk && showAdd && addTarget ? <div className="space-y-2">
            <p className="text-xs text-[var(--app-hint)]">{t('newSession.projects.hint')}</p>
            <div className="flex flex-wrap gap-2">
                <select aria-label={t('newSession.machine')} className={control} value={addTarget.machineId} onChange={event => setAddMachine(event.target.value)} disabled={busy}>
                    {props.machines.filter(machine => machine.online).map(machine => <option key={machine.machineId} value={machine.machineId}>{machine.host}</option>)}
                </select>
                <input aria-label={t('newSession.projects.path')} placeholder={t('newSession.projects.path')} value={path} onChange={e => setPath(e.target.value)} maxLength={4096} className={`${control} min-w-32 flex-1`} />
                <button type="button" disabled={busy || !canAdd} onClick={async () => {
                    if (await update([...props.projects, defaultProjectPreference(addTarget.machineId, path.trim())])) setPath('')
                }} className={control}>{t('newSession.projects.add')}</button>
            </div>
            {path.trim() && !validPath ? <p role="status" className="text-xs text-[var(--app-hint)]">{t('newSession.projects.absolutePath')}</p> : null}
        </div> : null}
        {!bulk ? <>
            <input aria-label={t('newSession.projects.search')} placeholder={t('newSession.projects.search')} value={search} onChange={event => setSearch(event.target.value)} className={`${control} w-full`} />
            <div className="flex items-center gap-2">
                <select aria-label={t('newSession.machine')} className={`${control} min-w-0 max-sm:flex-1`} value={host} onChange={event => setHost(event.target.value)}>
                    <option value="">{t('newSession.projects.allMachines')}</option>
                    {props.machines.map(machine => <option key={machine.machineId} value={machine.machineId}>{machine.host}</option>)}
                </select>
                <select aria-label={t('newSession.projects.sort')} className={`${control} min-w-0 max-sm:flex-1`} value={sort} onChange={event => setSort(event.target.value)}>
                    <option value="name">{t('newSession.projects.sortName')}</option>
                    <option value="activity">{t('newSession.projects.sortActivity')}</option>
                    <option value="priority">{t('newSession.projects.sortPriority')}</option>
                </select>
                <button type="button" aria-pressed={hidden} className={`${control} ml-auto shrink-0 aria-pressed:border-[var(--app-link)] aria-pressed:text-[var(--app-link)]`} onClick={() => setHidden(!hidden)}>
                    {t('newSession.projects.hiddenList')} · {hiddenCount}
                </button>
            </div>
            {!hidden && candidates.length ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-xs">
                <span>{t('newSession.projects.missingCount', { count: candidates.length })}</span>
                <button type="button" disabled={busy} className={control} onClick={() => { setChecked([]); setBulk(true) }}>{t('newSession.projects.cleanup')}</button>
            </div> : null}
        </> : <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>{t('newSession.projects.selectedCount', { count: selected.length })}</span>
            <button type="button" className={control} onClick={() => setChecked(candidates.map(project => project.key))}>{t('newSession.projects.selectAll')}</button>
        </div>}
        <div className="max-h-[min(60vh,32rem)] overflow-y-auto divide-y divide-[var(--app-divider)]">
            {(bulk ? candidates : filtered).map(project => {
                const status = statusLabels[project.status]
                const info = <>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="break-all text-sm font-medium">{nameOf(project)}</span>
                        {project.priority ? <span className="text-xs text-[var(--app-link)]">{t('newSession.projects.pinned')}</span> : null}
                        {project.isDefault ? <span className="text-xs text-[var(--app-hint)]">{t('newSession.projects.defaultSet')}</span> : null}
                        {status ? <span className={`text-xs ${project.status === 'missing' ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--app-hint)]'}`}>{t(status)}</span> : null}
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--app-hint)]">
                        <MachineDeviceIcon label={project.host.toUpperCase()} />
                        <span className="shrink-0 font-medium">{project.host}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate" title={project.path}>{project.path}</span>
                    </span>
                </>
                if (bulk) return <label key={project.key} className="flex min-h-11 cursor-pointer items-center gap-2 py-2">
                    <input type="checkbox" className="size-4 shrink-0" checked={checked.includes(project.key)} onChange={event =>
                        setChecked(event.target.checked ? [...checked, project.key] : checked.filter(key => key !== project.key))
                    } />
                    <span className="min-w-0">{info}</span>
                </label>

                const index = priority.findIndex(item => projectKey(item.machineId, item.path) === project.key)
                const up = index > 0 ? priority[index - 1] : undefined
                const down = index >= 0 ? priority[index + 1] : undefined
                return <div key={project.key} className="group py-2">
                    {project.hidden ? <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">{info}</div>
                        <button type="button" className={`${control} shrink-0`} disabled={busy} onClick={() => change(project, { hidden: false })}>{t('newSession.projects.show')}</button>
                    </div> : <details>
                        <summary aria-label={`${t('newSession.projects.actions')} · ${nameOf(project)} · ${project.host}`} className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
                            <span className="min-w-0">{info}</span>
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-[var(--app-border)]" aria-hidden="true">
                                <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
                                    <circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" />
                                </svg>
                            </span>
                        </summary>
                        <code className="mt-1 block break-all text-xs text-[var(--app-hint)] sm:hidden">{project.path}</code>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                            {project.status === 'available' ? <button type="button" className={control} disabled={busy}
                                onClick={() => props.onSelect(project.machineId, project.path)}>{t('newSession.projects.choose')}</button> : null}
                            <input key={project.alias} aria-label={t('newSession.projects.alias')} placeholder={t('newSession.projects.alias')} defaultValue={project.alias ?? ''} maxLength={80}
                                disabled={busy} onBlur={event => {
                                    const alias = event.target.value.trim() || null
                                    if (alias !== project.alias) change(project, { alias })
                                }} className={`${control} min-w-24 flex-1`} />
                            <select aria-label={t('newSession.projects.section')} value={project.section} disabled={busy} onChange={event => change(project, { section: event.target.value as ProjectPreference['section'] })} className={control}>
                                <option value="auto">{t('newSession.projects.auto')}</option>
                                <option value="work">{t('newSession.working')}</option>
                                <option value="recent">{t('newSession.recent')}</option>
                            </select>
                            <button type="button" className={control} disabled={busy} aria-pressed={project.priority} onClick={() => change(project, { priority: !project.priority })}>{t('newSession.projects.priority')}{project.priority ? ' ✓' : ''}</button>
                            {project.priority ? <>
                                <button type="button" className={control} disabled={busy || !up} aria-label={t('newSession.projects.up')} onClick={() => up && move(project, up)}>↑</button>
                                <button type="button" className={control} disabled={busy || !down} aria-label={t('newSession.projects.down')} onClick={() => down && move(project, down)}>↓</button>
                            </> : null}
                            <button type="button" className={control} disabled={busy || (!project.isDefault && project.status !== 'available')} aria-pressed={project.isDefault} onClick={() => change(project, { isDefault: !project.isDefault })}>
                                {t(project.isDefault ? 'newSession.projects.defaultSet' : 'newSession.projects.setDefault')}
                            </button>
                            <button type="button" className={control} disabled={busy} onClick={async () => {
                                if (await update(preferencesWithUpdates(props.projects, [{ project, patch: { hidden: true, isDefault: false } }]))) setHidden(true)
                            }}>{t('newSession.projects.hide')}</button>
                        </div>
                    </details>}
                </div>
            })}
            {!(bulk ? candidates : filtered).length ? <p className="py-2 text-xs text-[var(--app-hint)]">{t('newSession.projects.empty')}</p> : null}
        </div>
        {bulk ? <div className="flex justify-end gap-2">
            <button type="button" className={control} onClick={() => setBulk(false)}>{t('button.cancel')}</button>
            <button type="button" className={control} disabled={busy || !selected.length} onClick={() => setConfirm(true)}>{t('newSession.projects.reviewCleanup')}</button>
        </div> : null}
        {error ? <p role="alert" className="text-xs text-red-600">{t('newSession.projects.error')}</p> : null}
        <ConfirmDialog isOpen={confirm} onClose={() => { if (!busy) setConfirm(false) }}
            title={t('newSession.projects.confirmCleanup', { count: selected.length })}
            description={t('newSession.projects.cleanupHint')}
            confirmLabel={t('newSession.projects.hide')}
            confirmingLabel={t('newSession.projects.saving')}
            onConfirm={hideSelected}
            isPending={busy}
            isConfirmDisabled={selected.length === 0} />
    </section>
}
