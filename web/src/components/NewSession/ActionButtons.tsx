import type { Ref } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/Spinner'
import { PlusIcon } from '@/components/icons'
import { useTranslation } from '@/lib/use-translation'

const actionGroup = 'flex items-center justify-end gap-2 sm:flex-wrap'
const sessionActionButton = 'max-sm:h-11 max-sm:px-2 min-[400px]:max-sm:px-3 max-[360px]:text-[13px]'

export function ActionButtons(props: {
    isPending: boolean
    canCreate: boolean
    isDisabled: boolean
    createLabel?: string
    onCancel: () => void
    onCreate: () => void
    onAddChat?: () => void
    managing?: boolean
    onManageProjects?: () => void
    manageProjectsOpen?: boolean
    onManageModels?: () => void
    manageModelsOpen?: boolean
    onManage?: () => void
    manageButtonRef?: Ref<HTMLButtonElement>
}) {
    const { t } = useTranslation()
    const showModels = (!props.managing || props.manageModelsOpen) && Boolean(props.onManageModels)
    const showProjects = (!props.managing || props.manageProjectsOpen) && Boolean(props.onManageProjects)
    return (
        <div className="flex w-full justify-end gap-2 px-3 pt-3 pb-[calc(env(safe-area-inset-bottom)+1rem)] sm:flex-wrap">
            {!props.managing && props.onAddChat ? <Button variant="outline" onClick={props.onAddChat} disabled={props.isDisabled}
                aria-label={t('batch.addAnother')} title={t('batch.addAnother')}
                className="sm:mr-auto shrink-0 gap-1.5 max-sm:size-11 max-sm:px-0">
                <PlusIcon className="size-5 sm:size-3.5" />
                <span className="hidden sm:inline">{t('batch.addAnother')}</span>
            </Button> : null}
            {props.onManage ? <Button ref={props.manageButtonRef} variant="outline" type="button" onClick={props.onManage}
                disabled={props.isDisabled} className={`mr-auto ${sessionActionButton}`}>
                {t('newSession.manage')}
            </Button> : showModels || showProjects ? <div className={actionGroup}>
                {showModels ? <Button variant="outline" type="button" onClick={props.onManageModels} aria-expanded={props.manageModelsOpen}>
                    {t(props.manageModelsOpen ? 'newSession.models.hide' : 'newSession.models.manage')}
                </Button> : null}
                {showProjects ? <Button variant="outline" type="button" onClick={props.onManageProjects} aria-expanded={props.manageProjectsOpen}
                    disabled={props.isDisabled}>
                    {t(props.manageProjectsOpen ? 'newSession.projects.close' : 'newSession.projects.manage')}
                </Button> : null}
            </div> : null}
            {!props.managing ? <div className={actionGroup}>
                <Button variant="secondary" className={sessionActionButton} onClick={props.onCancel} disabled={props.isDisabled}>
                    {t('button.cancel')}
                </Button>
                <Button onClick={props.onCreate} disabled={!props.canCreate} aria-busy={props.isPending}
                    aria-label={props.isPending ? undefined : props.createLabel} className={`${sessionActionButton} gap-1 sm:gap-2`}>
                    {props.isPending ? <>
                        <Spinner size="sm" label={null} className="text-[var(--app-button-text)]" />
                        <span className="max-sm:sr-only">{t('newSession.creating')}</span>
                    </> : props.createLabel ? <>
                        <span className="hidden sm:inline">{props.createLabel}</span>
                        <span className="sm:hidden">{t('newSession.create')}</span>
                        <svg aria-hidden="true" className="size-4 sm:hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2zM12 10v6m-3-3h6" />
                        </svg>
                    </> : t('newSession.create')}
                </Button>
            </div> : null}
        </div>
    )
}
