import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AssistantRuntimeProvider, ThreadPrimitive } from '@assistant-ui/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { normalizeDecryptedMessage } from '@/chat/normalize'
import { reduceChatBlocks } from '@/chat/reducer'
import { buildVisibleChatBlocks } from '@/chat/toolGroups'
import type { NormalizedMessage } from '@/chat/types'
import type { DecryptedMessage, Session } from '@/types/api'
import { useHappyRuntime } from '@/lib/assistant-runtime'
import { ImagePreviewProvider } from '@/components/ImagePreview'
import { I18nProvider } from '@/lib/i18n-context'
import { HappyChatProvider, type HappyChatContextValue } from '@/components/AssistantChat/context'
import { HappyAssistantMessage } from './AssistantMessage'
import { HappySystemMessage } from './SystemMessage'

const session = { id: 'gallery-test', active: true, thinking: false } as Session
const api = {
    readSessionFile: vi.fn(async () => ({ success: true, content: 'eA==', size: 1 })),
    getGeneratedImageBlob: vi.fn(async () => new Blob(['image'], { type: 'image/png' })) }
const context = { api, sessionId: session.id, metadata: null, disabled: false,
    showSessionSummaryInChat: false, terminalToolDisplayMode: 'compact', onRefresh() {},
    hasMoreMessages: false, isSyncingTail: false, isLoadingMoreMessages: false,
    loadOlderMessagesPreservingScroll: async () => 'terminal-stop' } as unknown as HappyChatContextValue

// display_image emits separate agent records, joined into one answer by assistant-ui.
const row = (id: string, data: unknown): DecryptedMessage => ({ id, seq: 1, localId: null, createdAt: 1000,
    content: { role: 'agent', content: { type: 'codex', data } } } as DecryptedMessage)
const image = (id: string) => row(id, { type: 'generated-image', imageId: id, fileName: `${id}.png`, mimeType: 'image/png',
    source: { ingress: 'mcp', toolCallId: `display-${id}`, toolName: 'display_image' } })
const user = (id: string) => ({ id, seq: 1, localId: null, createdAt: 1000,
    content: { role: 'user', content: { type: 'text', text: id } } } as DecryptedMessage)
const messages = [user('request'), row('intro', { type: 'message', message: 'Six screenshots' }),
    ...Array.from({ length: 6 }, (_, i) => image(`shot-${i + 1}`)),
    user('next-request'), image('single')]

function Transcript({ rows, historyVersion = 0 }: { rows: DecryptedMessage[]; historyVersion?: number }) {
    const normalized = rows.map(normalizeDecryptedMessage).filter((m): m is NormalizedMessage => m !== null)
    const blocks = buildVisibleChatBlocks(reduceChatBlocks(normalized, null).blocks, { hasMoreMessages: false })
    const runtime = useHappyRuntime({ session, blocks, messagesVersion: rows.length, historyVersion,
        isSending: false, isRunning: false, onSendMessage: vi.fn(), onAbort: vi.fn(async () => {}) })
    return <I18nProvider><ImagePreviewProvider><HappyChatProvider value={context}><AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root><ThreadPrimitive.Messages components={{ AssistantMessage: HappyAssistantMessage,
            UserMessage: () => null, SystemMessage: HappySystemMessage }} /></ThreadPrimitive.Root>
    </AssistantRuntimeProvider></HappyChatProvider></ImagePreviewProvider></I18nProvider>
}

describe('rendered assistant message gallery', () => {
    it('shows players for published, returned and referenced media outside the image carousel', async () => {
        vi.stubGlobal('IntersectionObserver', undefined)
        onTestFinished(() => { vi.unstubAllGlobals() })
        const { container } = render(<Transcript rows={[
            user('request'), image('before'),
            row('audio', { type: 'generated-image', imageId: 'audio', fileName: 'one.mp3', mimeType: null,
                source: { ingress: 'mcp', toolName: 'display_media' } }),
            row('video', { type: 'generated-image', imageId: 'video', fileName: 'two.webm', mimeType: 'video/webm',
                source: { ingress: 'tool_result', toolName: 'render' } }),
            image('after'),
            row('result', { type: 'message', message: 'one.mp3 [Listen](https://example.org/song.MP3?t=3) and `clips/test.mp4`' }),
        ]} />)
        await waitFor(() => expect(container.querySelectorAll('audio[controls][src]')).toHaveLength(2))
        expect(container.querySelectorAll('video[controls][playsinline][src]')).toHaveLength(2)
        expect(screen.getByLabelText('song.MP3')).toHaveAttribute('preload', 'none')
        expect(screen.queryByRole('region', { name: 'Images (2)' })).toBeNull()
    })

    it('keeps agent image inspection in work while showing published images once', async () => {
        const inspected = (id: string) => row(`inspection-${id}`, {
            type: 'generated-image', imageId: `inspected-${id}`, fileName: `${id}.png`, mimeType: 'image/png',
            source: { ingress: 'tool_result', flavor: 'codex', toolName: 'view_image', toolCallId: `view-${id}` },
        })
        const { container } = render(<Transcript rows={[user('request'), inspected('first'), inspected('second'), image('first'), image('second')]} />)
        const carousel = await screen.findByRole('region', { name: 'Images (2)' })
        expect(within(carousel).getByRole('button', { name: 'first.png' })).toBeVisible()
        expect(container.querySelectorAll('[data-hapi-generated-media-id]')).toHaveLength(2)
        fireEvent.click(screen.getByRole('button', { name: /Show work/ }))
        expect(screen.getByRole('dialog').querySelectorAll('[data-hapi-generated-media-id]')).toHaveLength(2)
    })
    it('keeps images separated by another message in distinct sequences', async () => {
        const rows = [user('request'), image('first'), image('second'),
            row('between', { type: 'message', message: 'Between images' }), image('third'), image('fourth')]
        render(<Transcript rows={rows} />)
        const groups = await screen.findAllByRole('region', { name: 'Images (2)' })
        expect(within(groups[0]).getByRole('button', { name: 'first.png' })).toBeVisible()
        expect(within(groups[0]).queryByRole('button', { name: 'second.png' })).toBeNull()
        fireEvent.keyDown(groups[0], { key: 'ArrowRight' })
        expect(within(groups[0]).getByRole('button', { name: 'second.png' })).toBeVisible()
        expect(within(groups[0]).getByText('second')).toBeVisible()
        expect(within(groups[0]).getByRole('button', { name: 'Go to image 2' })).toHaveAttribute('aria-current', 'true')
        fireEvent.click(within(groups[0]).getByRole('button', { name: 'second.png' }))
        expect(within(screen.getByRole('dialog')).getByText('2 / 2')).toBeVisible()
        expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Next image' })).toBeDisabled()
        fireEvent.keyDown(window, { key: 'Escape' })
        fireEvent.click(screen.getByRole('button', { name: 'third.png' }))
        expect(within(screen.getByRole('dialog')).getByText('1 / 2')).toBeVisible()
    })
    it('joins six display-image results, preserves selection through history/live updates, and isolates the next answer', async () => {
        const { container, rerender } = render(<Transcript rows={messages} />)
        await waitFor(() => expect(container.querySelectorAll('[data-image-preview-trigger]')).toHaveLength(7))
        expect(container.querySelectorAll('[data-hapi-message-role="assistant"]')).toHaveLength(2)
        const carousel = screen.getByRole('region', { name: 'Images (6)' })
        for (let i = 0; i < 3; i++) fireEvent.click(within(carousel).getByRole('button', { name: 'Next image' }))
        fireEvent.click(within(carousel).getByRole('button', { name: 'shot-4.png' }))
        expect(within(screen.getByRole('dialog')).getByText('4 / 6')).toBeVisible()
        expect(screen.getByRole('dialog')).toHaveAccessibleName('shot-4.png')
        fireEvent.keyDown(window, { key: 'ArrowLeft' })
        expect(within(screen.getByRole('dialog')).getByText('3 / 6')).toBeVisible()
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Next image' }))
        fireEvent.click(screen.getByTitle('Zoom in'))
        expect(screen.getByTitle('Reset zoom')).toHaveTextContent('125%')
        const expanded = [user('older-request'), image('older'), user('boundary'), ...messages,
            user('new-request'), image('new')]
        rerender(<Transcript rows={expanded} historyVersion={1} />)
        expect(within(screen.getByRole('dialog')).getByText('4 / 6')).toBeVisible()
        fireEvent.keyDown(window, { key: 'ArrowRight' })
        fireEvent.keyDown(window, { key: 'ArrowRight' })
        expect(within(screen.getByRole('dialog')).getByText('6 / 6')).toBeVisible()
        expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Next image' })).toBeDisabled()
        fireEvent.keyDown(window, { key: 'ArrowRight' })
        expect(screen.getByRole('dialog')).toHaveAccessibleName('shot-6.png')
        fireEvent.keyDown(window, { key: 'Escape' })
        expect(screen.queryByRole('dialog')).toBeNull()
        await waitFor(() => expect(container.querySelectorAll('[data-image-preview-trigger]')).toHaveLength(9))
        fireEvent.click(screen.getByRole('button', { name: 'single.png' }))
        expect(screen.getByRole('dialog')).toHaveAccessibleName('single.png')
        expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Next image' })).toBeNull()
        fireEvent.keyDown(window, { key: 'ArrowLeft' })
        expect(screen.getByRole('dialog')).toHaveAccessibleName('single.png')
        fireEvent.click(screen.getByTitle('Close'))
        fireEvent.click(within(carousel).getByRole('button', { name: 'Previous image' }))
        fireEvent.click(within(carousel).getByRole('button', { name: 'Previous image' }))
        fireEvent.click(within(carousel).getByRole('button', { name: 'shot-2.png' }))
        expect(within(screen.getByRole('dialog')).getByText('2 / 6')).toBeVisible()
        expect(screen.getByTitle('Reset zoom')).toHaveTextContent('100%')
    })
})
