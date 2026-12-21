import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { PropsWithChildren } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/lib/i18n-context'
import { ChatsPage } from './chats'

const context = vi.hoisted(() => ({ api: {} as Record<string, unknown>, sessions: [] as object[] }))
vi.mock('@tanstack/react-router', () => ({
    useLocation: () => '/chats',
    useNavigate: () => vi.fn(),
    Outlet: () => null,
    Link: ({ children }: PropsWithChildren) => <a>{children}</a>
}))
vi.mock('@/lib/app-context', () => ({ useAppContext: () => ({ api: context.api, baseUrl: '' }) }))
vi.mock('@/hooks/queries/useSessions', () => ({ useSessions: () => ({ sessions: context.sessions }) }))

describe('Chats list and primary navigation', () => {
    it('spins the working badge only during work and searches both metadata caches without loading histories', async () => {
        const getExternalMessages = vi.fn()
        const selected = {
            provider: 'telegram', id: 'one', title: 'Family', sourceTitle: 'Relatives', selected: true,
            lastMessagePreview: 'See you', unreadCount: 3
        }
        const getMessengerCandidates = vi.fn(async (provider: string) => ({
            conversations: [
                ...Array.from({ length: 60 }, (_, i) => ({ id: provider + i, provider, title: 'Chat ' + i })),
                { id: provider, provider, title: 'Алиса ' + provider, username: 'alice_' + provider, selected: false }
            ]
        }))
        context.api = {
            getMessengerConnections: async () => ({ connections: [] }),
            getExternalConversations: async () => ({ conversations: [selected] }),
            getMessengerCandidates, getExternalMessages
        }
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        const page = () => <QueryClientProvider client={client}><I18nProvider><ChatsPage /></I18nProvider></QueryClientProvider>
        const view = render(page())
        await screen.findByText('See you')
        expect(getMessengerCandidates).not.toHaveBeenCalled()
        expect(getExternalMessages).not.toHaveBeenCalled()
        expect(screen.queryByTitle('Running')).toBeNull()
        context.sessions = [{ id: 'worker', active: true, thinking: true }]
        view.rerender(page())
        const icon = screen.getByTitle('Running').querySelector('svg')!
        await waitFor(() => expect(icon.style.transform).toContain('rotate('))
        const angle = icon.style.transform
        await waitFor(() => expect(icon.style.transform).not.toBe(angle))
        context.sessions = []
        view.rerender(page())
        expect(screen.queryByTitle('Running')).toBeNull()
        const input = screen.getByRole('searchbox')
        fireEvent.change(input, { target: { value: 'АЛИСА' } })
        await screen.findByText('Алиса telegram')
        await screen.findByText('Алиса yandex')
        fireEvent.change(input, { target: { value: '@ALICE_' } })
        expect(screen.getByText('@alice_telegram')).toBeVisible()
        expect(screen.getByText('@alice_yandex')).toBeVisible()
        fireEvent.change(input, { target: { value: 'Relatives' } })
        expect(screen.getByText('Family')).toBeVisible()
        expect(getMessengerCandidates).toHaveBeenCalledTimes(2)
        expect(getExternalMessages).not.toHaveBeenCalled()
        view.unmount()
        client.clear()
    })
})
