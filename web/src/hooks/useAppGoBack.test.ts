import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const routerMocks = vi.hoisted(() => ({
    navigate: vi.fn(),
    historyBack: vi.fn(),
    pathname: '/sessions',
    search: {} as unknown,
}))

vi.mock('@tanstack/react-router', () => ({
    useNavigate: () => routerMocks.navigate,
    useRouter: () => ({ history: { back: routerMocks.historyBack } }),
    useLocation: ({ select }: {
        select: (location: { pathname: string; search: unknown }) => unknown
    }) => select({ pathname: routerMocks.pathname, search: routerMocks.search }),
}))

import { getSessionFilesBackSearch, getSettingsBackTarget, useAppGoBack } from './useAppGoBack'

beforeEach(() => {
    routerMocks.navigate.mockReset()
    routerMocks.historyBack.mockReset()
    routerMocks.pathname = '/sessions'
    routerMocks.search = {}
})

describe('getSettingsBackTarget', () => {
    it.each([
        ['/chats/telegram%3A1', '/chats'],
        ['/chats/', '/settings'],
        ['/chats', '/settings'],
        ['/settings', '/sessions'],
        ['/settings/general', '/settings'],
        ['/settings/display', '/settings'],
        ['/settings/voice', '/settings'],
        ['/settings/voice/voices', '/settings/voice'],
        ['/settings/voice/advanced', '/settings/voice'],
        ['/sessions', null],
    ])('maps %s to %s', (pathname, target) => {
        expect(getSettingsBackTarget(pathname)).toBe(target)
    })
})

describe('getSessionFilesBackSearch', () => {
    it('preserves the directory tab and file search query', () => {
        expect(getSessionFilesBackSearch({
            path: 'encoded-path',
            staged: false,
            tab: 'directories',
            query: '感',
            comparison: 'branch',
        })).toEqual({
            tab: 'directories',
            query: '感',
            comparison: 'branch',
        })
    })

    it('drops unrelated and invalid search values', () => {
        expect(getSessionFilesBackSearch({
            path: 'encoded-path',
            tab: 'changes',
            query: '',
        })).toEqual({})
        expect(getSessionFilesBackSearch(null)).toEqual({})
    })
})

it('returns from a messenger conversation opened in the sessions sidebar to sessions', () => {
    routerMocks.pathname = '/sessions/chats/telegram%3A1'
    const { result } = renderHook(() => useAppGoBack())
    act(() => result.current())
    expect(routerMocks.navigate).toHaveBeenCalledWith({ to: '/sessions', resetScroll: false })
})

describe('useAppGoBack file preview navigation', () => {
    it('returns directly to chat when the preview was opened from a chat link', () => {
        routerMocks.pathname = '/sessions/session-1/file'
        routerMocks.search = { path: 'encoded-path', origin: 'chat' }
        const { result } = renderHook(() => useAppGoBack())

        act(() => result.current())

        expect(routerMocks.navigate).toHaveBeenCalledWith({
            to: '/sessions/session-1',
            resetScroll: false,
        })
    })

    it('keeps returning file-browser previews to their previous file context', () => {
        routerMocks.pathname = '/sessions/session-1/file'
        routerMocks.search = {
            path: 'encoded-path',
            tab: 'directories',
            query: 'readme',
            comparison: 'last-commit',
        }
        const { result } = renderHook(() => useAppGoBack())

        act(() => result.current())

        expect(routerMocks.navigate).toHaveBeenCalledWith({
            to: '/sessions/session-1/files',
            search: {
                tab: 'directories',
                query: 'readme',
                comparison: 'last-commit',
            },
            resetScroll: false,
        })
    })
})
