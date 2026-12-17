import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ApiError, apiErrorMessage, type ApiClient, type ProjectIdentity } from '@/api/client'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { projectName } from '@/lib/sessionProjectLabel'
import { useTranslation } from '@/lib/use-translation'
import { useManagerPanel } from './ManagerNavigation'
import { ProjectMachineBadge } from './ProjectManagerControls'
import type { CreateSessionProject } from './useCreateSessionProjects'

export function ProjectDeleteDialog({ project, api, onDelete, onClose }: {
    project: CreateSessionProject
    api: Pick<ApiClient, 'previewProjectDeletion'>
    onDelete: (project: ProjectIdentity, revision: string) => Promise<void>
    onClose: () => void
}) {
    const { t } = useTranslation()
    const [pending, setPending] = useState(false)
    useManagerPanel(true, () => { if (!pending) onClose() })
    const identity = { machineId: project.machineId, path: project.path }
    const preview = useQuery({
        queryKey: ['project-delete-preview', identity.machineId, identity.path],
        queryFn: ({ signal }) => api.previewProjectDeletion(identity, signal),
        gcTime: 0,
        retry: false,
        refetchOnWindowFocus: false,
    })
    const summary = preview.data
    const description = preview.isError
        ? t('newSession.projects.deletePreviewFailed')
        : summary
            ? [
                t('newSession.projects.deleteDescription', { count: summary.sessionCount }),
                ...(summary.activeCount ? [t('newSession.projects.deleteActive', { count: summary.activeCount })] : []),
            ].join('\n')
            : t('newSession.projects.deletePreviewLoading')

    async function confirmDelete() {
        if (!summary) return
        setPending(true)
        try {
            await onDelete(identity, summary.revision)
        } catch (error) {
            if (error instanceof ApiError) {
                if (error.code === 'project_deletion_changed') {
                    await preview.refetch()
                    throw new Error(t('newSession.projects.deleteChanged'))
                }
                if (error.code === 'project_deletion_blocked') await preview.refetch()
            }
            throw new Error(apiErrorMessage(error, t('dialog.error.default')))
        } finally {
            setPending(false)
        }
    }

    return <ConfirmDialog isOpen onClose={() => { if (!pending) onClose() }}
        title={t('newSession.projects.deleteTitle')}
        description={description}
        confirmLabel={t('newSession.projects.delete')}
        confirmingLabel={t('newSession.projects.deleting')}
        onConfirm={confirmDelete}
        isPending={pending}
        isConfirmDisabled={!summary || preview.isFetching || preview.isError}
        destructive>
        <div className="mt-3 space-y-1 rounded-lg bg-[var(--app-bg)] p-2.5">
            <div className="flex flex-wrap items-center gap-2">
                <ProjectMachineBadge host={project.host} />
                <span className="min-w-0 break-all text-sm font-medium" title={project.path}>{projectName(project)}</span>
            </div>
            <p className="max-h-24 overflow-y-auto break-all text-xs text-[var(--app-hint)]">{project.path}</p>
        </div>
        {preview.isError && <Button type="button" size="sm" variant="outline" className="mt-2"
            disabled={preview.isFetching} onClick={() => void preview.refetch()}>{t('button.retry')}</Button>}
    </ConfirmDialog>
}
