import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ProjectPreference } from '@/api/client'
import { ProjectManager } from './ProjectManager'
import { defaultProjectPreference, projectKey, type CreateSessionProject } from './useCreateSessionProjects'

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

function renderManager(known: CreateSessionProject[] = [], checkMachinePathsExists = vi.fn()) {
    const save = vi.fn()
    function App() {
        const [projects, setProjects] = useState<ProjectPreference[]>([])
        const rows = new Map(known.map(project => [project.key, project]))
        for (const project of projects) {
            const key = projectKey(project.machineId, project.path)
            rows.set(key, { ...(rows.get(key) ?? row(project.machineId, project.path, 'available')), ...project })
        }
        return <ProjectManager machineId="m1" machines={machines} projects={projects} knownProjects={[...rows.values()]}
            api={{ checkMachinePathsExists }} onSelect={vi.fn()} save={async next => { save(next); setProjects(next) }} />
    }
    render(<App />)
    return save
}

describe('project management', () => {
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
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.cleanup' }))
        expect(screen.getAllByRole('checkbox')).toHaveLength(2)
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.selectAll' }))
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.reviewCleanup' }))
        expect(save).not.toHaveBeenCalled()
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'newSession.projects.hide' }))
        await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
        expect(check).toHaveBeenCalledWith('m2', expect.arrayContaining([same, old]))
        expect(save.mock.calls[0][0]).toEqual(expect.arrayContaining([
            expect.objectContaining({ machineId: 'm2', path: same, hidden: true }),
            expect.objectContaining({ machineId: 'm2', path: old, hidden: true }),
        ]))
        expect(save.mock.calls[0][0]).toHaveLength(2)
        fireEvent.click((await screen.findAllByRole('button', { name: 'newSession.projects.show' }))[0])
        await waitFor(() => expect(save.mock.calls[1][0].filter((project: ProjectPreference) => !project.hidden)).toHaveLength(1))
    })

    it('keeps the selection if a folder can no longer be confirmed missing', async () => {
        const path = '/code/stale'
        const save = renderManager([row('m2', path, 'missing')], vi.fn().mockResolvedValue({ exists: { [path]: false } }))
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.cleanup' }))
        fireEvent.click(screen.getByRole('checkbox'))
        fireEvent.click(screen.getByRole('button', { name: 'newSession.projects.reviewCleanup' }))
        const dialog = within(screen.getByRole('dialog'))
        fireEvent.click(dialog.getByRole('button', { name: 'newSession.projects.hide' }))
        expect(await dialog.findByText('newSession.projects.cleanupChanged')).toBeVisible()
        expect(save).not.toHaveBeenCalled()
    })
})
