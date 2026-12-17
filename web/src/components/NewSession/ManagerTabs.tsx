import { useLayoutEffect, useRef } from 'react'
import { CloseIcon } from '@/components/icons'
import { useTranslation } from '@/lib/use-translation'

export type Manager = 'models' | 'projects'

export function ManagerTabs(props: {
    active: Manager
    panelId: string
    canManageModels: boolean
    busy: boolean
    onChange: (manager: Manager | null) => void
}) {
    const { t } = useTranslation()
    const activeTab = useRef<HTMLButtonElement>(null)
    useLayoutEffect(() => {
        const tab = activeTab.current
        tab?.closest('.app-scroll-y')?.scrollTo?.(0, 0)
        tab?.focus({ preventScroll: true })
    }, [props.active])

    return <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-[var(--app-divider)] bg-[var(--app-bg)] px-3 py-2">
        <div role="tablist" aria-label={t('newSession.manage')}
            className="flex flex-1 rounded-xl bg-[var(--app-secondary-bg)] p-1"
            onKeyDown={event => {
                if (props.busy || !props.canManageModels) return
                if (event.key === 'Home') props.onChange('models')
                else if (event.key === 'End') props.onChange('projects')
                else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') props.onChange(props.active === 'models' ? 'projects' : 'models')
                else return
                event.preventDefault()
            }}>
            {(['models', 'projects'] as const).map(manager => {
                const selected = props.active === manager
                return <button key={manager} type="button" role="tab" ref={selected ? activeTab : undefined}
                    id={`${props.panelId}-${manager}`} aria-controls={props.panelId} aria-selected={selected}
                    tabIndex={selected ? 0 : -1} disabled={props.busy || (manager === 'models' && !props.canManageModels && !selected)}
                    className="min-h-10 flex-1 rounded-lg text-sm font-medium text-[var(--app-hint)] aria-selected:bg-[var(--app-bg)] aria-selected:text-[var(--app-fg)] aria-selected:shadow-sm disabled:opacity-50"
                    onClick={() => props.onChange(manager)}>
                    {t(manager === 'models' ? 'newSession.models.title' : 'newSession.projects.title')}
                </button>
            })}
        </div>
        <button type="button" data-manager-back aria-label={t('button.close')} disabled={props.busy} onClick={() => props.onChange(null)}
            className="flex size-11 shrink-0 items-center justify-center rounded-lg text-[var(--app-hint)] hover:bg-[var(--app-secondary-bg)] disabled:opacity-50">
            <CloseIcon className="size-5" />
        </button>
    </div>
}
