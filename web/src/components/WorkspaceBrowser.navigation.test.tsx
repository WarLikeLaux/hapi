import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '@/api/client'
import { I18nProvider } from '@/lib/i18n-context'
import type { Machine } from '@/types/api'
import { WorkspaceBrowser } from './WorkspaceBrowser'

describe('WorkspaceBrowser from Create Session', () => {
    it('opens the project on its machine, drills into a folder, and keeps machine listings separate', async () => {
        const machines = [
            { id: 'linux', metadata: { host: 'Linux', workspaceRoots: ['/work'] } },
            { id: 'windows', metadata: { host: 'Windows', workspaceRoots: ['C:\\work', 'C:\\work\\shared'] } },
        ] as Machine[]
        const listDirectory = vi.fn<ApiClient['listMachineDirectory']>(async (_, path) => ({
            success: true,
            entries: [{ type: 'directory', name: path === '/work' ? 'other-project' : 'src' }],
        }))
        const api = { listMachineDirectory: listDirectory, getWorkspacePins: async () => ({ pins: [] }) } as unknown as ApiClient
        const client = new QueryClient()
        const choose = vi.fn()
        render(<QueryClientProvider client={client}><I18nProvider>
            <WorkspaceBrowser api={api} machines={machines} machinesLoading={false}
                initialMachineId="windows" initialDirectory="c:/Work/shared/project" onStartSession={choose} />
        </I18nProvider></QueryClientProvider>)

        const entry = await screen.findByRole('button', { name: 'src' })
        expect(listDirectory.mock.calls.map(([id, path]) => [id, path])).toEqual([['windows', 'c:/Work/shared/project']])
        expect(screen.getByRole('combobox', { name: 'Machine' })).toHaveValue('windows')
        fireEvent.click(entry)
        const action = await screen.findByRole('button', { name: 'Use this folder' })
        await screen.findByRole('button', { name: 'src' })
        fireEvent.click(action)
        expect(choose).toHaveBeenLastCalledWith('windows', 'c:\\Work\\shared\\project\\src')

        fireEvent.change(screen.getByRole('combobox', { name: 'Machine' }), { target: { value: 'linux' } })
        expect(await screen.findByRole('button', { name: 'other-project' })).toBeVisible()
        expect(listDirectory).toHaveBeenLastCalledWith('linux', '/work', expect.anything())
        fireEvent.click(screen.getByRole('button', { name: 'Use this folder' }))
        expect(choose).toHaveBeenLastCalledWith('linux', '/work')
    })
})
