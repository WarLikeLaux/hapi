import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { PropsWithChildren } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/lib/i18n-context'
import { PrimarySectionNav } from '@/components/PrimarySectionNav'
import { ChatsPage } from './chats'

const context = vi.hoisted(() => ({ navigate: vi.fn(), api: {} as Record<string, unknown>, sessions: [] as object[] }))
vi.mock('@tanstack/react-router', () => ({
    useLocation: () => '/chats',
    useNavigate: () => context.navigate,
    useRouter: () => ({}),
    Outlet: () => null,
    Link: ({ to, children }: PropsWithChildren<{ to: string }>) => <a href={to}>{children}</a>
}))
vi.mock('@/lib/app-context', () => ({ useAppContext: () => ({ api: context.api, baseUrl: '' }) }))
vi.mock('@/hooks/queries/useSessions', () => ({ useSessions: () => ({ sessions: context.sessions }) }))

describe('Chats list and primary navigation', () => {
    it('keeps only Agents and its working badge in primary navigation', async () => {
        const page = () => <I18nProvider><PrimarySectionNav /></I18nProvider>
        const view = render(page())
        expect(screen.getAllByRole('link')).toHaveLength(1)
        expect(screen.getByRole('link', { name: 'Agents' })).toHaveAttribute('href', '/sessions')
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
        view.unmount()
    })

    it('opens a conversation, returns to settings and searches both metadata caches without loading histories', async () => {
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
        const view = render(<QueryClientProvider client={client}><I18nProvider><ChatsPage /></I18nProvider></QueryClientProvider>)
        await screen.findByText('See you')
        expect(getMessengerCandidates).not.toHaveBeenCalled()
        expect(getExternalMessages).not.toHaveBeenCalled()
        expect(screen.queryByRole('navigation')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: /Family/ }))
        expect(context.navigate).toHaveBeenCalledWith({ to: '/chats/$conversationId', params: { conversationId: 'one' } })
        fireEvent.click(screen.getByRole('button', { name: 'Back' }))
        expect(context.navigate).toHaveBeenLastCalledWith({ to: '/settings' })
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
