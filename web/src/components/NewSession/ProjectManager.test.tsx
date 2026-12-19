import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ProjectPreference } from '@/api/client'
import { ProjectManager } from './ProjectManager'
import { defaultProjectPreference, projectKey, type CreateSessionProject } from './useCreateSessionProjects'

const viewport = vi.hoisted(() => ({ narrow: false }))
vi.mock('@/hooks/useNarrowViewport', () => ({ useNarrowViewport: () => viewport.narrow }))
vi.mock('@/lib/use-translation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const machines = [
    { machineId: 'm1', host: 'R3', online: true },
    { machineId: 'm2', host: 'Lenovo', online: true },
]
const row = (machineId: string, path: string, status: CreateSessionProject['status']): CreateSessionProject => ({
    ...defaultProjectPreference(machineId, path),
    key: projectKey(machineId, path),
    host: machines.find(machine => machine.machineId === machineId)!.host,
    status,
    activity: 0,
})

function renderManager(known: CreateSessionProject[] = [], checkMachinePathsExists = vi.fn(), {
    previewProjectDeletion = vi.fn(),
    removeProject = vi.fn(),
} = {}) {
    const save = vi.fn()
    function App() {
        const [projects, setProjects] = useState<ProjectPreference[]>([])
        const rows = new Map(known.map(project => [project.key, project]))
        for (const project of projects) {
            const key = projectKey(project.machineId, project.path)
            rows.set(key, { ...(rows.get(key) ?? row(project.machineId, project.path, 'available')), ...project })
        }
        return <ProjectManager machineId="m1" machines={machines} projects={projects} knownProjects={[...rows.values()]}
            api={{ checkMachinePathsExists, previewProjectDeletion }} removeProject={removeProject} onSelect={vi.fn()} onClose={vi.fn()} save={async next => { save(next); setProjects(next) }} />
    }
    const client = new QueryClient()
    render(<QueryClientProvider client={client}><App /></QueryClientProvider>)
    return save
}

describe('project management', () => {
    it('previews the default without saving it and restores it when the uploaded image is removed', async () => {
        const save = renderManager([{ ...row('m1', '/code/health', 'available'), avatarDataUrl: 'data:image/png;base64,test' }])
        const item = screen.getByRole('listitem')
        expect(item.querySelector('img')).toHaveAttribute('src', 'data:image/png;base64,test')
        fireEvent.click(screen.getByLabelText('newSession.projects.actions · health · R3'))
        expect(save).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole('button', { name: 'project.removeAvatar' }))
        await waitFor(() => expect(item.querySelector('.lucide-cross')).toBeInTheDocument())
        expect(screen.getByRole('dialog').querySelector('.lucide-cross')).toBeInTheDocument()
        expect(save).toHaveBeenCalledWith([expect.objectContaining({ avatarDataUrl: null })])
    })

    it('adds an absolute project path without history and lets it become the default', async () => {
        const save = renderManager()
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.addPath' }))
        fireEvent.change(screen.getByLabelText('newSession.projects.path'), { target: { value: 'relative' } })
        expect(screen.getByRole('button', { name: 'newSession.projects.add' })).toBeDisabled()
        fireEvent.change(screen.getByLabelText('newSession.projects.path'), { target: { value: '/code/hapi' } })
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.add' }))
        fireEvent.click(await screen.findByLabelText('newSession.projects.actions · hapi · R3'))
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.setDefault' }))
        await waitFor(() => expect(save).toHaveBeenLastCalledWith([expect.objectContaining({ path: '/code/hapi', isDefault: true })]))
    })

    it('distinguishes verified, missing, offline, unverified and outside folders and labels an unverified default', () => {
        const path = '/code/hapi'
        renderManager([
            { ...row('m2', path, 'unknown'), isDefault: true },
            row('m1', path, 'available'),
            row('m2', '/code/old', 'missing'),
            row('m1', '/code/offline', 'offline'),
            row('m2', '/other/path', 'outside'),
        ])
        for (const status of ['Verified', 'Missing', 'Offline', 'Unknown', 'Outside']) {
            const hint = `newSession.projects.folder${status}`
            expect(screen.getByRole('button', { name: hint })).toHaveAttribute('title', hint)
        }
        const sameName = screen.getAllByRole('listitem').filter(item => within(item).queryByText('hapi'))
        expect(sameName).toHaveLength(2)
        expect(within(sameName[0]).getByText('R3')).toBeVisible()
        expect(within(sameName[1]).getByText('newSession.projects.savedDefault')).toBeVisible()
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.folderOffline' }))
        expect(within(screen.getByRole('dialog')).getByText('newSession.projects.folderOffline')).toBeVisible()
    })

    it('saves the chosen color, resets to auto and rejects non-image uploads', async () => {
        const save = renderManager([row('m1', '/code/hapi', 'available')])
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.actions · hapi · R3' }))
        const panel = within(screen.getByRole('dialog'))
        fireEvent.change(panel.getByLabelText('project.uploadAvatar'), {
            target: { files: [new File(['invalid'], 'file.svg', { type: 'image/svg+xml' })] },
        })
        expect(await panel.findByRole('alert')).toHaveTextContent('project.invalidAvatar')
        expect(save).not.toHaveBeenCalled()
        fireEvent.click(panel.getAllByRole('button', { name: 'project.swatch' })[0])
        await waitFor(() => expect(panel.getByRole('button', { name: 'project.auto' })).toBeEnabled())
        expect(save).toHaveBeenLastCalledWith([expect.objectContaining({ machineId: 'm1', path: '/code/hapi', colorHue: 0 })])
        fireEvent.click(panel.getByRole('button', { name: 'project.auto' }))
        await waitFor(() => expect(save).toHaveBeenLastCalledWith([expect.objectContaining({ colorHue: null })]))
    })

    it.each([false, true])('edits a project in its own action panel (narrow: %s)', async narrow => {
        viewport.narrow = narrow
        try {
            const save = renderManager([row('m1', '/code/hapi', 'available'), row('m2', '/code/hapi', 'available')])
            const trigger = screen.getByRole('button', { name: 'newSession.projects.actions · hapi · R3' })
            expect(screen.queryByRole('textbox', { name: 'newSession.projects.alias' })).not.toBeInTheDocument()
            fireEvent.click(trigger)
            const panel = within(screen.getByRole('dialog', { name: 'newSession.projects.actions · hapi · R3' }))
            expect(panel.getByText('/code/hapi')).toBeVisible()
            fireEvent.click(panel.getByRole('button', { name: 'newSession.projects.pin' }))
            await waitFor(() => expect(panel.getByRole('button', { name: 'newSession.projects.unpin' })).toBeVisible())
            fireEvent.change(panel.getByRole('combobox', { name: 'newSession.projects.section' }), { target: { value: 'work' } })
            await waitFor(() => expect(save).toHaveBeenLastCalledWith([
                expect.objectContaining({ machineId: 'm1', path: '/code/hapi', priority: true, section: 'work' }),
            ]))
            fireEvent.click(panel.getByRole('button', { name: 'newSession.projects.rename' }))
            fireEvent.change(panel.getByRole('textbox', { name: 'newSession.projects.alias' }), { target: { value: 'HAPI on R3' } })
            fireEvent.click(panel.getByRole('button', { name: 'button.save' }))
            await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
            expect(screen.getByRole('button', { name: 'newSession.projects.actions · HAPI on R3 · R3' })).toBeVisible()
            expect(screen.getByRole('button', { name: 'newSession.projects.actions · hapi · Lenovo' })).toBeVisible()
        } finally {
            viewport.narrow = false
        }
    })

    it.each([false, true])('confirms the exact project and reviewed history before deletion (hidden: %s)', async hidden => {
        const path = '/code/hapi'
        const previewProjectDeletion = vi.fn().mockResolvedValue({ sessionCount: 2, activeCount: 1, revision: 'reviewed-revision' })
        const removeProject = vi.fn().mockResolvedValue(undefined)
        renderManager([
            { ...row('m2', path, 'offline'), hidden },
            row('m1', path, 'available'),
        ], vi.fn(), { previewProjectDeletion, removeProject })

        function openDelete() {
            if (hidden) {
                fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.delete · hapi · Lenovo' }))
            } else {
                fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.actions · hapi · Lenovo' }))
                fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.delete' }))
            }
            return within(screen.getByRole('dialog', { name: 'newSession.projects.deleteTitle' }))
        }
        if (hidden) fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.hiddenList 1' }))
        const first = openDelete()
        expect(first.getByText('Lenovo')).toBeVisible()
        expect(first.getByText(path)).toBeVisible()
        expect(first.getByRole('button', { name: 'newSession.projects.delete' })).toBeDisabled()
        await waitFor(() => expect(previewProjectDeletion).toHaveBeenLastCalledWith({ machineId: 'm2', path }, expect.any(AbortSignal)))
        fireEvent.click(first.getByRole('button', { name: 'button.cancel' }))
        expect(removeProject).not.toHaveBeenCalled()

        const dialog = openDelete()
        const confirm = dialog.getByRole('button', { name: 'newSession.projects.delete' })
        await waitFor(() => expect(confirm).toBeEnabled())
        expect(dialog.getByText(/newSession.projects.deleteActive/)).toBeVisible()
        fireEvent.click(confirm)
        await waitFor(() => expect(removeProject).toHaveBeenCalledWith({ machineId: 'm2', path }, 'reviewed-revision'))
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        if (hidden) fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.visibleList' }))
        expect(screen.getByRole('button', { name: 'newSession.projects.actions · hapi · R3' })).toBeVisible()
    })

    it('hides directly from a row and keeps the search and selected view during hide and restore', async () => {
        const path = '/code/hapi'
        const save = renderManager([
            { ...row('m2', path, 'unknown'), isDefault: true },
            row('m1', path, 'available'),
        ])
        const search = screen.getByRole('searchbox', { name: 'newSession.projects.search' })
        fireEvent.change(search, { target: { value: 'hapi' } })
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.hide · hapi · Lenovo' }))
        await waitFor(() => expect(save).toHaveBeenLastCalledWith([
            expect.objectContaining({ machineId: 'm2', path, hidden: true, isDefault: false }),
        ]))
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'newSession.projects.visibleList' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('button', { name: 'newSession.projects.hide · hapi · R3' })).toBeVisible()
        expect(screen.queryByRole('button', { name: 'newSession.projects.hide · hapi · Lenovo' })).not.toBeInTheDocument()

        const hidden = screen.getByRole('button', { name: 'newSession.projects.hiddenList 1' })
        expect(hidden).toHaveAttribute('aria-pressed', 'false')
        fireEvent.click(hidden)
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.show · hapi · Lenovo' }))
        await waitFor(() => expect(save).toHaveBeenLastCalledWith([
            expect.objectContaining({ machineId: 'm2', path, hidden: false, isDefault: false }),
        ]))
        expect(screen.getByRole('button', { name: 'newSession.projects.hiddenList 0' })).toHaveAttribute('aria-pressed', 'true')
        expect(search).toHaveValue('hapi')
    })

    it('hides and restores existing entries without changing the other machine with the same path', async () => {
        const same = '/code/hapi'
        const old = '/code/old'
        const offline = '/code/offline'
        const check = vi.fn().mockResolvedValue({ exists: { [same]: false, [old]: false }, missingPaths: [same, old] })
        const save = renderManager([
            row('m1', same, 'available'),
            row('m2', same, 'missing'),
            row('m2', old, 'missing'),
            row('m2', offline, 'offline'),
        ], check)
        fireEvent.click(screen.getByRole('button', { name: /^newSession.projects.cleanup / }))
        expect(screen.getAllByRole('checkbox')).toHaveLength(2)
        fireEvent.click(screen.getByRole('checkbox', { name: `hapi · Lenovo · ${same}` }))
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.reviewCleanup' }))
        const review = within(screen.getByRole('dialog'))
        expect(review.getByText('Lenovo')).toBeVisible()
        expect(review.getByText(same)).toBeVisible()
        expect(review.queryByText(old)).not.toBeInTheDocument()
        expect(review.queryByText('R3')).not.toBeInTheDocument()
        fireEvent.click(review.getByRole('button', { name: 'button.cancel' }))
        expect(save).not.toHaveBeenCalled()
        expect(check).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.selectAll' }))
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.reviewCleanup' }))
        const fullReview = within(screen.getByRole('dialog'))
        expect(fullReview.getAllByRole('listitem')).toHaveLength(2)
        expect(fullReview.getByText(old)).toBeVisible()
        fireEvent.click(fullReview.getByRole('button', { name: 'newSession.projects.hide' }))
        await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
        expect(check).toHaveBeenCalledWith('m2', expect.arrayContaining([same, old]))
        expect(save.mock.calls[0][0]).toEqual(expect.arrayContaining([
            expect.objectContaining({ machineId: 'm2', path: same, hidden: true }),
            expect.objectContaining({ machineId: 'm2', path: old, hidden: true }),
        ]))
        expect(save.mock.calls[0][0]).toHaveLength(2)
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
        expect(screen.getByRole('button', { name: 'newSession.projects.visibleList' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('button', { name: 'newSession.projects.hide · hapi · R3' })).toBeVisible()
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.hiddenList 2' }))
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.show · hapi · Lenovo' }))
        await waitFor(() => expect(save.mock.calls[1][0].filter((project: ProjectPreference) => !project.hidden)).toHaveLength(1))
    })

    it('keeps the selection if a folder can no longer be confirmed missing', async () => {
        const path = '/code/stale'
        const save = renderManager([row('m2', path, 'missing')], vi.fn().mockResolvedValue({ exists: { [path]: false } }))
        fireEvent.click(screen.getByRole('button', { name: /^newSession.projects.cleanup / }))
        fireEvent.click(screen.getByRole('checkbox'))
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.reviewCleanup' }))
        const dialog = within(screen.getByRole('dialog'))
        fireEvent.click(dialog.getByRole('button', { name: 'newSession.projects.hide' }))
        expect(await dialog.findByText('newSession.projects.cleanupChanged')).toBeVisible()
        expect(save).not.toHaveBeenCalled()
    })
})
