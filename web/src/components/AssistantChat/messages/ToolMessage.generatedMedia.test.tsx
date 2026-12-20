import { ImagePreviewProvider } from '@/components/ImagePreview'
import type { ReactElement } from 'react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { fireEvent, render as renderComponent, screen, waitFor } from '@testing-library/react'
import { HappyChatProvider } from '@/components/AssistantChat/context'
import {
    computeTinyImageScale,
    createSandboxedHtmlPreviewBlob,
    GeneratedImageCard,
    isMarkdownFileName,
} from '@/components/AssistantChat/messages/ToolMessage'
import { I18nProvider } from '@/lib/i18n-context'
import type { ApiClient } from '@/api/client'
import type { HappyChatContextValue } from '@/components/AssistantChat/context'

function render(ui: ReactElement) {
    return renderComponent(ui, { wrapper: ImagePreviewProvider })
}

function renderCard(options: {
    mimeType: string | null
    fileName?: string
    fromMcp?: boolean
    locale?: 'en' | 'zh-CN' | 'ru'
    getGeneratedImageBlob?: ReturnType<typeof vi.fn>
}) {
    if (options.locale) {
        localStorage.setItem('hapi-lang', options.locale)
    } else {
        localStorage.removeItem('hapi-lang')
    }

    const getGeneratedImageBlob = options.getGeneratedImageBlob ?? vi.fn(async () => new Blob(['x'], { type: options.mimeType ?? 'image/png' }))
    const api = { getGeneratedImageBlob } as unknown as ApiClient
    const value: HappyChatContextValue = {
        api,
        sessionId: 'session-1',
        metadata: null,
        terminalToolDisplayMode: 'compact',
        showSessionSummaryInChat: false,
        disabled: false,
        onRefresh: () => {},
        hasMoreMessages: false,
        isSyncingTail: false,
        isLoadingMoreMessages: false,
        loadOlderMessagesPreservingScroll: async () => 'loaded',
    }

    render(
        <I18nProvider>
            <HappyChatProvider value={value}>
                <GeneratedImageCard
                    block={{
                        kind: 'generated-image',
                        id: 'block-1:0',
                        source: options.fromMcp ? { ingress: 'mcp', toolName: 'display_media' } : undefined,
                        localId: null,
                        createdAt: 1,
                        imageId: 'img-1',
                        fileName: options.fileName ?? 'clip.mp4',
                        mimeType: options.mimeType,
                    }}
                />
            </HappyChatProvider>
        </I18nProvider>
    )

    return { getGeneratedImageBlob }
}

describe('GeneratedImageCard video fetch', () => {
    it('identifies an older MCP message and restores audio on retry', async () => {
        vi.stubGlobal('IntersectionObserver', undefined)
        onTestFinished(() => { vi.unstubAllGlobals() })
        const getGeneratedImageBlob = vi.fn().mockRejectedValueOnce(new Error('HTTP 404'))
            .mockResolvedValueOnce(new Blob(['audio'], { type: 'audio/mpeg' }))
        renderCard({ fromMcp: true, mimeType: 'audio/mpeg', fileName: 'track.mp3', locale: 'ru', getGeneratedImageBlob })
        expect(await screen.findByText('Файл недоступен.')).toBeInTheDocument()
        expect(getGeneratedImageBlob).toHaveBeenCalledWith('session-1', 'img-1', 'block-1')
        fireEvent.click(screen.getByRole('button', { name: 'Повторить' }))
        expect(await screen.findByLabelText('track.mp3')).toHaveAttribute('controls')
    })

    it('recognizes common Markdown file extensions', () => {
        expect(isMarkdownFileName('notes.md')).toBe(true)
        expect(isMarkdownFileName('GUIDE.MARKDOWN')).toBe(true)
        expect(isMarkdownFileName('archive.md.txt')).toBe(false)
    })

    it('labels displayed images in English without implying AI generation', () => {
        renderCard({ mimeType: 'image/png', locale: 'en' })

        expect(screen.getByText('Displayed image')).toBeInTheDocument()
        expect(screen.getByText('clip.mp4')).toBeInTheDocument()
        expect(screen.queryByText(/Generated image/)).not.toBeInTheDocument()
    })

    it('localizes the displayed image label in Chinese', () => {
        renderCard({ mimeType: 'image/png', locale: 'zh-CN' })

        expect(screen.getByText('展示图片')).toBeInTheDocument()
        expect(screen.getByText('clip.mp4')).toBeInTheDocument()
        expect(screen.queryByText(/Generated image/)).not.toBeInTheDocument()
    })

    it.each([
        ['video/mp4', 'clip.mp4', 'video'],
        ['audio/mpeg', 'demo.mp3', 'audio'],
        ['application/octet-stream', 'demo.MP3', 'audio'],
        [null, 'clip.webm', 'video'],
    ])('mounts controls immediately for %s / %s', async (mimeType, fileName, tag) => {
        vi.stubGlobal('IntersectionObserver', undefined)
        onTestFinished(() => { vi.unstubAllGlobals() })
        const { getGeneratedImageBlob } = renderCard({ mimeType, fileName })
        const player = document.querySelector(`${tag}[controls]`)
        expect(player).toBeInTheDocument()
        expect(screen.queryByText(/Load (audio|video)/)).toBeNull()
        await waitFor(() => expect(player).toHaveAttribute('src'))
        expect(getGeneratedImageBlob).toHaveBeenCalledWith('session-1', 'img-1')
    })

    it('still fetches images on mount', async () => {
        const { getGeneratedImageBlob } = renderCard({ mimeType: 'image/png' })

        await waitFor(() => {
            expect(getGeneratedImageBlob).toHaveBeenCalledWith('session-1', 'img-1')
        })
    })

    it('keeps tiny image previews sized to their content instead of stretching the frame', async () => {
        renderCard({ mimeType: 'image/png' })

        const image = await screen.findByRole('img', { name: 'clip.mp4' })
        const frame = image.parentElement?.parentElement
        if (!frame) throw new Error('Expected generated image frame')
        const card = frame.parentElement
        if (!card) throw new Error('Expected generated image card')

        expect(frame).toHaveClass('w-fit', 'max-w-full')
        expect(frame).not.toHaveClass('min-h-32', 'min-w-[12rem]')
        expect(card).toHaveClass('w-fit', 'max-w-[92%]')
    })

    it('reserves layout space when scaling a skinny tiny image', async () => {
        expect(computeTinyImageScale(16, 32)).toBe(2)

        class MockImage {
            naturalWidth = 16
            naturalHeight = 32
            onload: (() => void) | null = null

            set src(_value: string) {
                queueMicrotask(() => this.onload?.())
            }
        }

        vi.stubGlobal('Image', MockImage)
        try {
            renderCard({ mimeType: 'image/png' })
            const image = await screen.findByRole('img', { name: 'clip.mp4' })

            await waitFor(() => {
                expect(image).toHaveStyle({ width: '32px', height: '64px' })
            })
            expect(image).not.toHaveStyle({ transform: 'scale(2)' })
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it('shows a friendly error and retries a failed image load', async () => {
        const getGeneratedImageBlob = vi.fn()
            .mockRejectedValueOnce(new Error('HTTP 404'))
            .mockResolvedValueOnce(new Blob(['x'], { type: 'image/png' }))
        renderCard({ mimeType: 'image/png', locale: 'en', getGeneratedImageBlob })

        await waitFor(() => {
            expect(screen.getByText('File unavailable.')).toBeInTheDocument()
        })
        expect(screen.queryByText('HTTP 404')).not.toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

        await waitFor(() => {
            expect(getGeneratedImageBlob).toHaveBeenCalledTimes(2)
            expect(screen.getByRole('img', { name: 'clip.mp4' })).toBeInTheDocument()
        })
    })

    it('keeps the retry control mounted and focused when a retry fails again', async () => {
        let rejectRetry: (error: Error) => void = () => {}
        const getGeneratedImageBlob = vi.fn()
            .mockRejectedValueOnce(new Error('HTTP 404'))
            .mockImplementationOnce(() => new Promise<Blob>((_resolve, reject) => {
                rejectRetry = reject
            }))
        renderCard({ mimeType: 'image/png', locale: 'en', getGeneratedImageBlob })

        await waitFor(() => {
            expect(screen.getByText('File unavailable.')).toBeInTheDocument()
        })

        const retry = screen.getByRole('button', { name: 'Retry' })
        retry.focus()
        fireEvent.click(retry)

        await waitFor(() => expect(retry).toHaveAttribute('aria-busy', 'true'))
        // Repeat activation while the request is in flight must not queue a second fetch.
        fireEvent.click(retry)
        expect(getGeneratedImageBlob).toHaveBeenCalledTimes(2)

        rejectRetry(new Error('HTTP 404'))
        await waitFor(() => expect(retry).not.toHaveAttribute('aria-busy'))
        expect(screen.getByText('File unavailable.')).toBeInTheDocument()
        // Same DOM node, so a keyboard user keeps the focus position they had.
        expect(screen.getByRole('button', { name: 'Retry' })).toBe(retry)
        expect(document.activeElement).toBe(retry)
    })

    it('moves focus to the loaded preview when a retry succeeds', async () => {
        const getGeneratedImageBlob = vi.fn()
            .mockRejectedValueOnce(new Error('HTTP 404'))
            .mockResolvedValueOnce(new Blob(['x'], { type: 'image/png' }))
        renderCard({ mimeType: 'image/png', locale: 'en', getGeneratedImageBlob })

        await waitFor(() => {
            expect(screen.getByText('File unavailable.')).toBeInTheDocument()
        })

        const retry = screen.getByRole('button', { name: 'Retry' })
        retry.focus()
        fireEvent.click(retry)

        await waitFor(() => {
            expect(screen.getByRole('img', { name: 'clip.mp4' })).toBeInTheDocument()
        })
        // The retry control unmounts on success; focus must land on the preview control.
        await waitFor(() => {
            expect(document.activeElement).toBe(document.querySelector('[data-image-preview-trigger]'))
        })
    })

    it('leaves focus where the user moved it when a retry succeeds later', async () => {
        let resolveRetry: (blob: Blob) => void = () => {}
        const getGeneratedImageBlob = vi.fn()
            .mockRejectedValueOnce(new Error('HTTP 404'))
            .mockImplementationOnce(() => new Promise<Blob>((resolve) => {
                resolveRetry = resolve
            }))
        renderCard({ mimeType: 'image/png', locale: 'en', getGeneratedImageBlob })

        await waitFor(() => {
            expect(screen.getByText('File unavailable.')).toBeInTheDocument()
        })

        const retry = screen.getByRole('button', { name: 'Retry' })
        retry.focus()
        fireEvent.click(retry)
        await waitFor(() => expect(retry).toHaveAttribute('aria-busy', 'true'))

        // While the request is pending the user tabs to an unrelated control.
        const elsewhere = document.createElement('button')
        elsewhere.textContent = 'elsewhere'
        document.body.appendChild(elsewhere)
        elsewhere.focus()
        expect(document.activeElement).toBe(elsewhere)

        try {
            resolveRetry(new Blob(['x'], { type: 'image/png' }))
            await waitFor(() => {
                expect(screen.getByRole('img', { name: 'clip.mp4' })).toBeInTheDocument()
            })
            // The late success must not drag focus back off the user's new target.
            expect(document.activeElement).toBe(elsewhere)
        } finally {
            elsewhere.remove()
        }
    })

    it('moves focus to the preview without scrolling the chat', async () => {
        const getGeneratedImageBlob = vi.fn()
            .mockRejectedValueOnce(new Error('HTTP 404'))
            .mockResolvedValueOnce(new Blob(['x'], { type: 'image/png' }))
        renderCard({ mimeType: 'image/png', locale: 'en', getGeneratedImageBlob })

        await waitFor(() => {
            expect(screen.getByText('File unavailable.')).toBeInTheDocument()
        })

        const retry = screen.getByRole('button', { name: 'Retry' })
        retry.focus()
        // Scrolling with a wheel keeps Retry focused, so the hand-off has to take
        // focus without yanking the chat back to the card.
        const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus')
        try {
            fireEvent.click(retry)
            await waitFor(() => {
                expect(screen.getByRole('img', { name: 'clip.mp4' })).toBeInTheDocument()
            })
            const preview = document.querySelector('[data-image-preview-trigger]')
            await waitFor(() => expect(document.activeElement).toBe(preview))
            expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true })
        } finally {
            focusSpy.mockRestore()
        }
    })

    it('does not take focus back when the retry control was blurred first', async () => {
        let resolveRetry: (blob: Blob) => void = () => {}
        const getGeneratedImageBlob = vi.fn()
            .mockRejectedValueOnce(new Error('HTTP 404'))
            .mockImplementationOnce(() => new Promise<Blob>((resolve) => {
                resolveRetry = resolve
            }))
        renderCard({ mimeType: 'image/png', locale: 'en', getGeneratedImageBlob })

        await waitFor(() => {
            expect(screen.getByText('File unavailable.')).toBeInTheDocument()
        })

        const retry = screen.getByRole('button', { name: 'Retry' })
        retry.focus()
        fireEvent.click(retry)
        await waitFor(() => expect(retry).toHaveAttribute('aria-busy', 'true'))

        // Clicking non-focusable chat text drops focus to the document body, which is
        // indistinguishable from the retry control unmounting once the swap is done.
        retry.blur()
        expect(document.activeElement).toBe(document.body)

        resolveRetry(new Blob(['x'], { type: 'image/png' }))
        await waitFor(() => {
            expect(screen.getByRole('img', { name: 'clip.mp4' })).toBeInTheDocument()
        })
        // The user moved on, so the late success must not pull focus back.
        expect(document.activeElement).toBe(document.body)
    })

    it('keeps the unavailable message outside the share-filtered retry action', async () => {
        const getGeneratedImageBlob = vi.fn().mockRejectedValue(new Error('HTTP 404'))
        renderCard({ mimeType: 'image/png', locale: 'en', getGeneratedImageBlob })

        await waitFor(() => {
            expect(screen.getByText('File unavailable.')).toBeInTheDocument()
        })

        const retry = screen.getByRole('button', { name: 'Retry' })
        // Share Turn snapshots strip [data-hapi-share-action="true"] because the copied
        // markup carries no click handler; the message has to survive that removal.
        expect(retry).toHaveAttribute('data-hapi-share-action', 'true')
        const message = screen.getByText('File unavailable.')
        expect(retry.contains(message)).toBe(false)
        expect(message.closest('[data-hapi-share-action="true"]')).toBeNull()
    })

    it('localizes the failed image retry state in Simplified Chinese', async () => {
        const getGeneratedImageBlob = vi.fn().mockRejectedValue(new Error('HTTP 404'))
        renderCard({ mimeType: 'image/png', locale: 'zh-CN', getGeneratedImageBlob })

        await waitFor(() => {
            expect(screen.getByText('文件暂不可用。')).toBeInTheDocument()
            expect(screen.getByText('重新加载')).toBeInTheDocument()
        })
        expect(screen.queryByText('HTTP 404')).not.toBeInTheDocument()
    })

    it('localizes the failed image retry state in Russian', async () => {
        const getGeneratedImageBlob = vi.fn().mockRejectedValue(new Error('HTTP 404'))
        renderCard({ mimeType: 'image/png', locale: 'ru', getGeneratedImageBlob })

        await waitFor(() => {
            expect(screen.getByText('Файл недоступен.')).toBeInTheDocument()
            expect(screen.getByText('Повторить')).toBeInTheDocument()
        })
        expect(screen.queryByText('HTTP 404')).not.toBeInTheDocument()
    })

    it('loads unknown files on demand and renders a download link', async () => {
        renderCard({ mimeType: 'application/octet-stream', fileName: 'archive.zip' })

        const prepareButton = screen.getByRole('button', { name: 'Prepare download' })
        expect(prepareButton.closest('[data-hapi-generated-media-id]')).toHaveAttribute('data-hapi-generated-media-id', 'img-1')
        expect(prepareButton).toHaveAttribute('data-hapi-generated-media-download', 'true')
        fireEvent.click(prepareButton)

        await waitFor(() => {
            expect(screen.getByRole('link', { name: /Download archive\.zip/ })).toHaveAttribute('download', 'archive.zip')
        })
        expect(screen.getByRole('link', { name: /Download archive\.zip/ }).closest('[data-hapi-generated-media-id]')).toHaveAttribute('data-hapi-generated-media-loaded', 'true')
        expect(screen.getByRole('link', { name: /Download archive\.zip/ })).toHaveAttribute('data-hapi-generated-media-download', 'true')
    })

    it('renders small Markdown inline on mount with a working copy button', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined)
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText },
        })
        const { getGeneratedImageBlob } = renderCard({
            mimeType: 'text/markdown',
            fileName: 'notes.md',
            getGeneratedImageBlob: vi.fn(async () => new Blob(['# Inline heading'], { type: 'text/markdown' })),
        })

        expect(await screen.findByRole('heading', { name: 'Inline heading' })).toBeInTheDocument()
        expect(getGeneratedImageBlob).toHaveBeenCalledWith('session-1', 'img-1')
        expect(screen.queryByRole('button', { name: 'Preview notes.md' })).not.toBeInTheDocument()
        expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('download', 'notes.md')

        fireEvent.click(screen.getByRole('button', { name: 'Copy' }))

        await waitFor(() => expect(writeText).toHaveBeenCalledWith('# Inline heading'))
        expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument()
    })

    it('keeps large Markdown behind the preview dialog with copy and download actions', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined)
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText },
        })
        const largeMarkdown = `# Big report\n\n${'paragraph line\n'.repeat(1200)}`
        renderCard({
            mimeType: 'text/markdown',
            fileName: 'notes.md',
            getGeneratedImageBlob: vi.fn(async () => new Blob([largeMarkdown], { type: 'text/markdown' })),
        })

        expect(await screen.findByRole('button', { name: 'Preview notes.md' })).toBeInTheDocument()
        expect(screen.queryByRole('heading', { name: 'Big report' })).not.toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: 'Preview notes.md' }))

        expect(await screen.findByRole('heading', { name: 'Big report' })).toBeInTheDocument()
        expect(screen.getByRole('dialog')).toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: 'Copy' }))

        await waitFor(() => expect(writeText).toHaveBeenCalledWith(largeMarkdown))
        expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('download', 'notes.md')
        expect(screen.queryByRole('link', { name: /Download notes\.md/ })).not.toBeInTheDocument()
    })

    it('fetches HTML on mount and renders a one-tap browser link', async () => {
        const { getGeneratedImageBlob } = renderCard({
            mimeType: 'application/octet-stream',
            fileName: 'diagram.html',
            getGeneratedImageBlob: vi.fn(async () => new Blob(['<h1>Diagram</h1>'])),
        })

        await waitFor(() => {
            expect(getGeneratedImageBlob).toHaveBeenCalledWith('session-1', 'img-1')
        })
        const link = await screen.findByRole('link', { name: 'Open diagram.html' })
        expect(link).toHaveAttribute('target', '_blank')
        expect(link).not.toHaveAttribute('download')
        expect(screen.queryByRole('button', { name: 'Prepare download' })).not.toBeInTheDocument()
    })

    it('isolates interactive HTML from the HAPI origin', async () => {
        const preview = await createSandboxedHtmlPreviewBlob(
            new Blob(['<script>document.body.textContent = localStorage.token</script>']),
            'unsafe.html'
        )
        const wrapper = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
            reader.onerror = () => reject(reader.error)
            reader.readAsText(preview)
        })

        expect(preview.type).toBe('text/html')
        expect(wrapper).toContain('sandbox="allow-scripts allow-forms allow-modals allow-downloads"')
        expect(wrapper).not.toContain('allow-same-origin')
        expect(wrapper).toContain('&lt;script&gt;')
    })
})
