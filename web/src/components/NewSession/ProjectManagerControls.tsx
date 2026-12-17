import { SelectControl } from '@/components/ui/select-control'
import { useState, type ReactNode } from 'react'
import * as Popover from '@radix-ui/react-popover'
import type { ProjectPreference } from '@/api/client'
import { ProjectAppearance } from '@/components/ProjectAppearance'
import { MachineDeviceIcon } from '@/components/MachineDeviceIcon'
import { CheckIcon, CloseIcon, InfoIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { projectName } from '@/lib/sessionProjectLabel'
import { useTranslation } from '@/lib/use-translation'
import { basename } from '@/utils/path'
import { useManagerPanel, keepOpenForBack } from './ManagerNavigation'
import type { CreateSessionProject, ProjectPathStatus } from './useCreateSessionProjects'

export const projectControl = 'min-h-9 rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] px-2.5 text-xs text-[var(--app-fg)] focus-visible:outline-2 focus-visible:outline-[var(--app-link)] disabled:opacity-40'
export const projectIconButton = 'inline-flex size-10 shrink-0 items-center justify-center rounded-full text-[var(--app-hint)] transition-colors hover:bg-[var(--app-secondary-bg)] hover:text-[var(--app-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)] disabled:opacity-40 sm:size-8'
const popoverSurface = 'z-50 rounded-xl border border-[var(--app-border)] bg-[var(--app-dialog-bg)] text-[var(--app-fg)] shadow-xl'
const actionClass = 'flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 py-1 text-left text-sm hover:bg-[var(--app-subtle-bg)] focus-visible:outline-2 focus-visible:outline-[var(--app-link)] disabled:opacity-40'

export function ProjectGlyph({ children }: { children: ReactNode }) {
    return <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
}

export function ProjectMachineBadge({ host }: { host: string }) {
    return <span className="inline-flex max-w-[42%] shrink-0 items-center gap-1 rounded-full border border-[var(--app-border)] bg-[var(--app-subtle-bg)] px-1.5 py-px text-[11px] font-medium leading-tight text-[var(--app-hint)]" title={host}>
        <MachineDeviceIcon label={host.toUpperCase()} />
        <span className="min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap [text-box:trim-both_cap_alphabetic]">{host}</span>
    </span>
}

const folderStatus = {
    available: { icon: CheckIcon, tone: 'text-[var(--app-badge-success-text)]', label: 'folderVerified' },
    missing: { icon: CloseIcon, tone: 'text-[var(--app-badge-error-text)]', label: 'folderMissing' },
    outside: { icon: InfoIcon, tone: 'text-[var(--app-badge-warning-text)]', label: 'folderOutside' },
    offline: { icon: OfflineIcon, tone: 'text-[var(--app-hint)]', label: 'folderOffline' },
    unknown: { icon: QuestionIcon, tone: 'text-[var(--app-hint)]', label: 'folderUnknown' },
} as const

function OfflineIcon() {
    return <ProjectGlyph><path d="m3 3 18 18M2 8.8a16 16 0 0 1 4-2.4m4-1.3a16 16 0 0 1 12 3.7M5 13a11 11 0 0 1 5-2.3m5 .4a11 11 0 0 1 4 2M8.5 16.5a5 5 0 0 1 7 0M12 20h.01" /></ProjectGlyph>
}

function QuestionIcon() {
    return <ProjectGlyph><circle cx="12" cy="12" r="9" /><path d="M9.8 9.5a2.3 2.3 0 1 1 3.5 2c-.8.5-1.3.8-1.3 2M12 17h.01" /></ProjectGlyph>
}

export function ProjectFolderStatus({ status }: { status: ProjectPathStatus }) {
    const { t } = useTranslation()
    const { icon: Icon, tone, label } = folderStatus[status]
    const description = t(`newSession.projects.${label}`)
    const [open, setOpen] = useState(false)
    useManagerPanel(open, () => setOpen(false))
    return <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
            <button type="button" className={projectIconButton} aria-label={description} title={description}>
                <span className={tone} aria-hidden="true"><Icon /></span>
            </button>
        </Popover.Trigger>
        <Popover.Portal>
            <Popover.Content onInteractOutside={keepOpenForBack} aria-label={description} align="start" sideOffset={4} collisionPadding={12} className={`${popoverSurface} max-w-64 px-3 py-2 text-xs`}>
                {description}
            </Popover.Content>
        </Popover.Portal>
    </Popover.Root>
}

type ProjectActionsProps = {
    project: CreateSessionProject
    narrow: boolean
    busy: boolean
    canMoveUp: boolean
    canMoveDown: boolean
    onMove: (direction: 'up' | 'down') => Promise<boolean>
    onChange: (patch: Partial<ProjectPreference>) => Promise<boolean>
    onSelect: () => void
    onDelete: () => void
}

export function ProjectActions(props: ProjectActionsProps) {
    const { t } = useTranslation()
    const { project, busy } = props
    const [open, setOpen] = useState(false)
    useManagerPanel(open, () => { if (!busy) setOpen(false) })
    const name = projectName(project)
    const label = `${t('newSession.projects.actions')} · ${name} · ${project.host}`
    const trigger = <button type="button" aria-label={label} title={t('newSession.projects.actions')}
        disabled={busy} className={`${projectIconButton} data-[state=open]:bg-[var(--app-subtle-bg)]`}>
        <ProjectGlyph><path d="M5 12h.01m6.99 0h.01m6.99 0h.01" strokeWidth="3" /></ProjectGlyph>
    </button>
    const content = <ProjectActionList {...props} onClose={() => setOpen(false)} />

    if (props.narrow) {
        return <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next) }}>
            <DialogTrigger asChild>{trigger}</DialogTrigger>
            <DialogContent aria-describedby={undefined}
                className="bottom-0 left-0 top-auto max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 overflow-y-auto rounded-none rounded-t-2xl border-t border-[var(--app-border)] p-3 pb-[calc(.75rem+env(safe-area-inset-bottom))]">
                <DialogTitle className="sr-only">{label}</DialogTitle>
                {content}
            </DialogContent>
        </Dialog>
    }

    return <Popover.Root open={open} onOpenChange={next => { if (!busy) setOpen(next) }}>
        <Popover.Trigger asChild>{trigger}</Popover.Trigger>
        <Popover.Portal>
            <Popover.Content onInteractOutside={keepOpenForBack} aria-label={label} align="end" sideOffset={4} collisionPadding={12}
                className={`${popoverSurface} max-h-[var(--radix-popover-content-available-height)] w-80 overflow-y-auto p-2`}>
                {content}
            </Popover.Content>
        </Popover.Portal>
    </Popover.Root>
}

function ProjectActionList({ project, busy, onChange, onClose, onSelect, onDelete, onMove, canMoveUp, canMoveDown }: ProjectActionsProps & { onClose: () => void }) {
    const { t } = useTranslation()
    const [alias, setAlias] = useState<string | null>(null)
    const [saveError, setSaveError] = useState(false)
    useManagerPanel(alias !== null, () => { if (!busy) setAlias(null) })
    const available = project.status === 'available'

    async function save(change: Promise<boolean>, close = false) {
        setSaveError(false)
        if (!await change) {
            setSaveError(true)
            return
        }
        if (close) onClose()
    }

    return <>
        <div className="mb-1.5 border-b border-[var(--app-divider)] px-2.5 pb-2.5 pt-1.5">
            <div className="flex items-center gap-2 pr-9 sm:pr-0">
                <span className="min-w-0 truncate text-sm font-semibold" title={project.path}>{projectName(project)}</span>
                <ProjectMachineBadge host={project.host} />
            </div>
            <p className="mt-1 break-all text-xs text-[var(--app-hint)]">{project.path}</p>
        </div>
        <ProjectAppearance project={project} label={projectName(project)} disabled={busy} onChange={onChange} />
        {available && <button type="button" className={`${actionClass} text-[var(--app-link)]`} disabled={busy} onClick={onSelect}>
            <CheckIcon />{t('newSession.projects.choose')}
        </button>}
        {alias === null ? <button type="button" className={actionClass} disabled={busy} onClick={() => setAlias(project.alias ?? '')}>
            <ProjectGlyph><path d="m14 5 5 5M5 14 15.5 3.5a2.1 2.1 0 0 1 3 0l2 2a2.1 2.1 0 0 1 0 3L10 19l-6 1z" /></ProjectGlyph>
            {t('newSession.projects.rename')}
        </button> : <div className="px-2.5 py-2">
            <label className="block text-xs text-[var(--app-hint)]">
                {t('newSession.projects.alias')}
                <input autoFocus className={`${projectControl} mt-1 w-full`} value={alias} maxLength={80}
                    disabled={busy} placeholder={basename(project.path)} onChange={event => setAlias(event.target.value)}
                    onKeyDown={event => {
                        if (event.key === 'Enter') {
                            event.preventDefault()
                            void save(onChange({ alias: alias.trim() || null }), true)
                        }
                    }} />
            </label>
            <div className="mt-2 flex justify-end gap-2">
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setAlias(null)}>{t('button.cancel')}</Button>
                <Button type="button" size="sm" disabled={busy} onClick={() => void save(onChange({ alias: alias.trim() || null }), true)}>{t('button.save')}</Button>
            </div>
        </div>}
        <label className="flex min-h-10 items-center justify-between gap-2 px-2.5 py-1 text-sm">
            <span>{t('newSession.projects.section')}</span>
            <SelectControl compact className="h-9" value={project.section} disabled={busy}
                onChange={event => void save(onChange({ section: event.target.value as ProjectPreference['section'] }))}>
                <option value="auto">{t('newSession.projects.auto')}</option>
                <option value="work">{t('newSession.working')}</option>
                <option value="recent">{t('newSession.recent')}</option>
            </SelectControl>
        </label>
        <div className="flex items-center">
            <button type="button" className={actionClass} disabled={busy} onClick={() => void save(onChange({ priority: !project.priority }))}>
                <ProjectGlyph><path d="M12 16v5m-6-5h12l-3-4V5h2V3H7v2h2v7z" /></ProjectGlyph>
                {t(project.priority ? 'newSession.projects.unpin' : 'newSession.projects.pin')}
            </button>
            {project.priority && <div className="flex shrink-0">
                <button type="button" className={projectIconButton} disabled={busy || !canMoveUp} aria-label={t('newSession.projects.up')} onClick={() => void save(onMove('up'))}>↑</button>
                <button type="button" className={projectIconButton} disabled={busy || !canMoveDown} aria-label={t('newSession.projects.down')} onClick={() => void save(onMove('down'))}>↓</button>
            </div>}
        </div>
        <button type="button" className={actionClass} disabled={busy || (!project.isDefault && !available)}
            title={!project.isDefault && !available ? t('newSession.projects.defaultNeedsVerified') : undefined}
            onClick={() => void save(onChange({ isDefault: !project.isDefault }))}>
            <ProjectGlyph><path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" /></ProjectGlyph>
            {t(project.isDefault ? 'newSession.projects.clearDefault' : 'newSession.projects.setDefault')}
        </button>
        <div className="mt-1 border-t border-[var(--app-divider)] pt-1">
            <button type="button" className={`${actionClass} text-[var(--app-badge-error-text)]`} disabled={busy}
                onClick={() => { onClose(); onDelete() }}>
                <ProjectGlyph><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" /></ProjectGlyph>
                {t('newSession.projects.delete')}
            </button>
        </div>
        {saveError && <p role="alert" className="px-2.5 py-2 text-xs text-red-600 dark:text-red-400">{t('newSession.projects.error')}</p>}
    </>
}
