import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import html2canvas from 'html2canvas-pro'
import { I18nProvider } from '@/lib/i18n-context'
import { ShareTurnDialog, inlineBlobImageSources } from './ShareTurnDialog'

vi.mock('html2canvas-pro', () => ({
    default: vi.fn(async () => {
        const canvas = document.createElement('canvas')
        Object.defineProperty(canvas, 'toBlob', {
            value: (callback: BlobCallback) => callback(new Blob(['png'], { type: 'image/png' })),
        })
        return canvas
    }),
}))

const snapshots = [{
    html: '<div><div data-hapi-collapsible="true" class="max-h-60 overflow-hidden">long prompt</div></div>',
    text: 'long prompt',
    role: 'user' as const,
}, {
    html: `
        <div data-hapi-message-role="assistant">
            <div data-hapi-generated-media-id="generated-1" data-hapi-generated-media-file-name="fixture.zip">
                <button type="button" data-hapi-generated-media-download="true">Prepare download</button>
            </div>
        </div>
    `,
    text: 'Prepare download',
    role: 'assistant' as const,
}]

function renderDialog(getGeneratedMediaBlob: (imageId: string) => Promise<Blob>, isOpen = true) {
    return render(
        <I18nProvider>
            <ShareTurnDialog
                isOpen={isOpen}
                title="Generated file fixture"
                metadataItems={[]}
                sourceSnapshots={snapshots}
                getGeneratedMediaBlob={getGeneratedMediaBlob}
                onClose={vi.fn()}
            />
        </I18nProvider>
    )
}

afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

describe('ShareTurnDialog answer-only mode', () => {
    it('exports only the response by default, restores the full turn on toggle, and resets on reopen', async () => {
        const sourceSnapshots = [
            {
                html: '<div data-hapi-message-role="user">Private question<img src="data:image/png;base64,fixture" alt="Private attachment"></div>',
                text: 'Private question',
            },
            { html: '', text: 'Private fallback', role: 'user' as const },
            { html: '<div data-hapi-message-role="assistant">First answer</div>', text: 'First answer' },
            { html: '', text: 'Second answer', role: 'assistant' as const },
        ]
        // Avoid image decoding in jsdom while still verifying that the attachment
        // is removed from the export DOM.
        vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
        vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1)
        const writeImage = vi.fn().mockResolvedValue(undefined)
        vi.stubGlobal('navigator', { clipboard: { write: writeImage } })
        vi.stubGlobal('ClipboardItem', class {
            constructor(readonly data: Record<string, Blob>) {}
        })
        const canvas = vi.mocked(html2canvas)
        const dialog = (isOpen: boolean) => (
            <I18nProvider>
                <ShareTurnDialog
                    isOpen={isOpen}
                    title="Title derived from private question"
                    metadataItems={[]}
                    sourceSnapshots={sourceSnapshots}
                    onClose={vi.fn()}
                />
            </I18nProvider>
        )
        const view = render(dialog(true))
        const onlyAnswer = await screen.findByRole('switch', { name: 'Only agent response' })
        const copy = screen.getByRole('button', { name: 'Copy', exact: true })
        expect(onlyAnswer).toBeChecked()
        expect(screen.getByText('Agent response', { exact: true })).toBeVisible()
        expect(screen.queryByText('Private question')).toBeNull()
        expect(screen.queryByText('Private fallback')).toBeNull()
        expect(screen.queryByAltText('Private attachment')).toBeNull()
        expect(screen.getByText('First answer')).toBeVisible()
        expect(screen.getByText('Second answer')).toBeVisible()

        await waitFor(() => expect(copy).toBeEnabled())
        const exported = canvas.mock.lastCall?.[0]
        expect(exported?.querySelector('[data-hapi-share-body]')?.textContent).toBe('First answerSecond answer')
        expect(exported?.querySelector('img')).toBeNull()
        expect(exported?.textContent).toContain('Agent response')
        expect(exported?.textContent).not.toContain('Title derived from private question')

        view.rerender(dialog(true))
        expect(copy).toBeEnabled()

        fireEvent.click(copy)
        expect(await screen.findByRole('button', { name: 'Copied' })).toBeEnabled()
        expect(writeImage).toHaveBeenCalledWith([expect.objectContaining({ data: { 'image/png': expect.any(Blob) } })])

        fireEvent.click(onlyAnswer)
        expect(onlyAnswer).not.toBeChecked()
        expect(screen.getByRole('button', { name: 'Copy', exact: true })).toBeDisabled()
        expect(screen.getByText('Private question')).toBeVisible()
        expect(screen.getByText('Private fallback')).toBeVisible()
        expect(screen.getByAltText('Private attachment')).toBeVisible()
        await waitFor(() => expect(copy).toBeEnabled())
        expect(canvas.mock.lastCall?.[0].textContent).toContain('Title derived from private question')

        view.rerender(dialog(false))
        view.rerender(dialog(true))
        expect(await screen.findByRole('switch', { name: 'Only agent response' })).toBeChecked()
        expect(screen.queryByText('Private question')).toBeNull()
    })

    it('keeps the original content and title when only the user message is available', async () => {
        render(
            <I18nProvider>
                <ShareTurnDialog
                    isOpen
                    title="In-progress turn"
                    metadataItems={[]}
                    sourceSnapshots={[{ html: '', text: 'Question awaiting an answer', role: 'user' }]}
                    onClose={vi.fn()}
                />
            </I18nProvider>
        )
        expect(await screen.findByText('Question awaiting an answer')).toBeVisible()
        expect(screen.getByText('In-progress turn')).toBeVisible()
        expect(screen.queryByRole('switch')).toBeNull()
        expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled()
    })

    it('explains unavailable image copying and keeps Download available', async () => {
        vi.stubGlobal('ClipboardItem', undefined)
        renderDialog(vi.fn())

        const copy = await screen.findByRole('button', { name: 'Copy' })
        expect(copy).toBeDisabled()
        expect(copy).toHaveAccessibleDescription('Copying images is unavailable in this browser. You can still download the image.')
        await waitFor(() => expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled())
    })

    it('surfaces a metadata item title as a hover tooltip', () => {
        render(
            <I18nProvider>
                <ShareTurnDialog
                    isOpen={true}
                    title="Shared turn"
                    metadataItems={[{
                        key: 'lastActive',
                        text: '2 minutes ago',
                        title: '2026-12-20 10:00:00',
                    }]}
                    sourceSnapshots={[]}
                    onClose={vi.fn()}
                />
            </I18nProvider>
        )

        expect(screen.getByText('2 minutes ago')).toHaveAttribute('title', '2026-12-20 10:00:00')
    })
})

it('loads a deferred user image only when the prompt is included in the exported turn', async () => {
    const reference = 'hapi-message-image:message-1:0'
    const getMessageImageBlob = vi.fn(async () => new Blob(['image'], { type: 'image/png' }))
    const canvas = vi.mocked(html2canvas)
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fixture')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    // Return the blob directly instead of wrapping it in a Response: some
    // Node/undici versions drop the blob type through Response.blob(), which
    // would inline the image as a text/plain data URL instead of image/png.
    const imageBlob = new Blob(['image'], { type: 'image/png' })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => imageBlob })))

    render(
        <I18nProvider>
            <ShareTurnDialog
                isOpen
                title="Deferred image"
                metadataItems={[]}
                sourceSnapshots={[
                    {
                        html: `<div data-hapi-message-role="user">Question <button disabled aria-label="image.png" data-hapi-message-image="${reference}">image.png</button></div>`,
                        text: 'Question',
                    },
                    { html: '<div data-hapi-message-role="assistant">Answer</div>', text: 'Answer' },
                ]}
                getMessageImageBlob={getMessageImageBlob}
                onClose={vi.fn()}
            />
        </I18nProvider>
    )

    const download = await screen.findByRole('button', { name: 'Download' })
    await waitFor(() => expect(download).toBeEnabled())
    expect(getMessageImageBlob).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('switch', { name: 'Only agent response' }))
    expect(await screen.findByAltText('image.png')).toHaveAttribute('src', 'blob:fixture')
    expect(getMessageImageBlob).toHaveBeenCalledWith(reference, expect.any(AbortSignal))
    await waitFor(() => expect(download).toBeEnabled())
    await waitFor(() => expect(
        canvas.mock.lastCall?.[0].querySelector('img[alt="image.png"]')?.getAttribute('src')
    ).toMatch(/^(?:blob:fixture|data:image\/png;base64,)/), { timeout: 10_000 })
}, 15_000)

describe('ShareTurnDialog generated-file lifecycle', () => {
    it('ignores a generated-file response after the preview closes', async () => {
        let resolveBlob: ((blob: Blob) => void) | undefined
        const getGeneratedMediaBlob = vi.fn(() => new Promise<Blob>((resolve) => {
            resolveBlob = resolve
        }))
        const createObjectUrl = vi.spyOn(URL, 'createObjectURL')
        const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click')
        const view = renderDialog(getGeneratedMediaBlob)

        fireEvent.click(await screen.findByRole('switch', { checked: true }))
        expect((await screen.findByText('long prompt')).className).toBe('')
        fireEvent.click(await screen.findByRole('button', { name: 'Prepare download' }))
        await waitFor(() => expect(getGeneratedMediaBlob).toHaveBeenCalledWith('generated-1'))

        view.rerender(
            <I18nProvider>
                <ShareTurnDialog
                    isOpen={false}
                    title="Generated file fixture"
                    metadataItems={[]}
                    sourceSnapshots={snapshots}
                    getGeneratedMediaBlob={getGeneratedMediaBlob}
                    onClose={vi.fn()}
                />
            </I18nProvider>
        )

        await act(async () => {
            resolveBlob?.(new Blob(['file'], { type: 'application/zip' }))
            await Promise.resolve()
            await Promise.resolve()
        })

        expect(createObjectUrl).not.toHaveBeenCalled()
        expect(anchorClick).not.toHaveBeenCalled()
    })
})

describe('inlineBlobImageSources', () => {
    it('replaces blob sources with data URLs and reuses duplicate conversions', async () => {
        const root = document.createElement('div')
        root.innerHTML = `
            <img src="blob:http://localhost/generated-image" srcset="blob:http://localhost/generated-image 1x" alt="First generated image">
            <img src="blob:http://localhost/generated-image" alt="Second generated image">
            <img src="data:image/png;base64,existing" alt="Existing data image">
        `
        const fetchMock = vi.fn(async () => new Response(new Blob(['image'], { type: 'image/png' })))
        vi.stubGlobal('fetch', fetchMock)
        vi.stubGlobal('FileReader', class {
            result: string | ArrayBuffer | null = null
            onload: ((this: FileReader, event: ProgressEvent<FileReader>) => void) | null = null
            onerror: ((this: FileReader, event: ProgressEvent<FileReader>) => void) | null = null

            readAsDataURL() {
                this.result = 'data:image/png;base64,aW1hZ2U='
                this.onload?.call(this as unknown as FileReader, new ProgressEvent('load'))
            }
        })

        await inlineBlobImageSources(root)

        const images = Array.from(root.querySelectorAll('img'))
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(images[0].src).toBe('data:image/png;base64,aW1hZ2U=')
        expect(images[0].hasAttribute('srcset')).toBe(false)
        expect(images[1].src).toBe('data:image/png;base64,aW1hZ2U=')
        expect(images[2].src).toBe('data:image/png;base64,existing')
    })

    it('keeps the original blob source when inlining fails', async () => {
        const root = document.createElement('div')
        root.innerHTML = '<img src="blob:http://localhost/generated-image" alt="Generated image">'
        vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))

        await inlineBlobImageSources(root)

        expect(root.querySelector('img')?.src).toBe('blob:http://localhost/generated-image')
    })
})
