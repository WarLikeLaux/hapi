import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { ApiClient } from '@/api/client'
import type { Machine } from '@/types/api'
import {
    getMatchingDirectoryPaths,
    resolveDirectorySearchTarget,
    useDirectoryAutocomplete
} from './useDirectorySuggestions'

describe('directory filesystem suggestions', () => {
    it('lists the parent directory for a partially typed project name', () => {
        expect(resolveDirectorySearchTarget('/workspace/code/proj', ['/workspace/code'])).toEqual({
            directory: '/workspace/code',
            nameQuery: 'proj'
        })
    })

    it('lists a workspace root itself when the input is the root', () => {
        expect(resolveDirectorySearchTarget('/workspace/code', ['/workspace/code'])).toEqual({
            directory: '/workspace/code',
            nameQuery: ''
        })
    })

    it('does not browse a parent outside the configured workspace roots', () => {
        expect(resolveDirectorySearchTarget('/workspace/co', ['/workspace/code'])).toBeNull()
    })

    it('supports Windows workspace paths case-insensitively', () => {
        expect(resolveDirectorySearchTarget('C:\\Code\\Proj', ['c:\\code'])).toEqual({
            directory: 'C:\\Code',
            nameQuery: 'Proj'
        })
    })

    it('returns every matching child directory and excludes files', () => {
        const target = { directory: '/workspace/code', nameQuery: 'proj' }
        expect(getMatchingDirectoryPaths(target, [
            { name: 'project-web', type: 'directory' },
            { name: 'notes-project', type: 'directory' },
            { name: 'project-api', type: 'directory' },
            { name: 'project.txt', type: 'file' }
        ])).toEqual([
            '/workspace/code/project-api',
            '/workspace/code/project-web',
            '/workspace/code/notes-project'
        ])
    })

    it('distinguishes matches from different roots and respects hidden projects', async () => {
        const listMachineDirectory = vi.fn<ApiClient['listMachineDirectory']>().mockResolvedValue({
            success: true,
            entries: ['hapi', 'hapi-old'].map(name => ({ name, type: 'directory' }))
        })
        const machine = {
            id: 'm1',
            metadata: { workspaceRoots: ['/home/alice/code', '/home/bob/code'] }
        } as Machine
        const hidden = new Set(['/home/alice/code/hapi-old'])
        const { result } = renderHook(() => useDirectoryAutocomplete({ listMachineDirectory }, machine, [], hidden))

        expect(await result.current('hapi')).toEqual([
            { key: '/home/alice/code/hapi', text: '/home/alice/code/hapi', label: 'alice/code/hapi', title: '/home/alice/code/hapi' },
            { key: '/home/bob/code/hapi', text: '/home/bob/code/hapi', label: 'bob/code/hapi', title: '/home/bob/code/hapi' },
            { key: '/home/bob/code/hapi-old', text: '/home/bob/code/hapi-old', label: 'hapi-old', title: '/home/bob/code/hapi-old' }
        ])
    })

    it('finds a verified project by alias or folder while keeping its real selection value', async () => {
        const path = '/code/teletypeapp-api'
        const machine = { id: 'm1' } as Machine
        const { result } = renderHook(() => useDirectoryAutocomplete(
            { listMachineDirectory: vi.fn() }, machine, [path], new Set(), () => 'Rem'
        ))
        for (const query of ['rem', 'teletypeapp']) {
            expect(await result.current(query)).toEqual([{ key: path, text: path, title: path, label: 'Rem' }])
        }
    })

    it('finds an unvisited folder by name and keeps its absolute path', async () => {
        const listMachineDirectory = vi.fn<ApiClient['listMachineDirectory']>().mockResolvedValue({
            success: true,
            entries: [{ type: 'directory', name: 'hapi' }]
        })
        const machine = {
            id: 'm2',
            metadata: { workspaceRoots: ['C:\\code'] }
        } as Machine
        const { result } = renderHook(() => useDirectoryAutocomplete({ listMachineDirectory }, machine, [], new Set()))

        expect(await result.current('hapi')).toEqual([
            { key: 'C:\\code\\hapi', text: 'C:\\code\\hapi', label: 'hapi', title: 'C:\\code\\hapi' }
        ])
        expect(listMachineDirectory).toHaveBeenCalledWith('m2', 'C:\\code')
    })
})
