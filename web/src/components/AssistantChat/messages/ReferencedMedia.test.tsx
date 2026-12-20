import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { ApiClient } from '@/api/client'
import { HappyChatProvider, type HappyChatContextValue } from '@/components/AssistantChat/context'
import { I18nProvider } from '@/lib/i18n-context'
import { assistantMedia, textMedia } from '@/lib/messageMedia'
import { MessageAttachments } from './MessageAttachments'
import { readMediaBlob } from './ReferencedMedia'

describe('media in chat', () => {
    it('renders controls for uploads, including a generic MIME, and keeps documents as files', async () => {
        vi.stubGlobal('IntersectionObserver', undefined)
        onTestFinished(() => { vi.unstubAllGlobals() })
        const readSessionFile = vi.fn(async () => ({ success: true, content: 'eA==', size: 1 }))
        const ctx = { sessionId: 'session', api: { readSessionFile } } as unknown as HappyChatContextValue
        const attachments = ['audio.bin', 'movie.MP4', 'notes.txt', 'docs.zip', 'book.pdf'].map(filename => ({
            id: filename, path: '/tmp/hapi-blobs/' + filename, filename, size: 1,
            mimeType: filename === 'audio.bin' ? 'audio/mpeg' : 'application/octet-stream',
        }))
        const { container } = render(<I18nProvider><HappyChatProvider value={ctx}>
            <MessageAttachments attachments={attachments} />
        </HappyChatProvider></I18nProvider>)
        await waitFor(() => expect(container.querySelector('audio[controls][src]')).toBeVisible())
        expect(container.querySelector('video[controls][src][playsinline]')).toBeVisible()
        expect(readSessionFile).toHaveBeenCalledTimes(2)
        for (const name of ['notes.txt', 'docs.zip', 'book.pdf']) expect(screen.getByText(name)).toBeVisible()
    })

    it('resolves bare, quoted and linked files with workspace containment and deduplication', () => {
        const text = 'mix.mp3, [same](./mix.mp3) [video](https://example.org/a%20b.webm?t=2)\n'
            + '`/work/my song.mp3` /other/movie.mp4 ../outside.mp4 javascript:bad.mp4 file:///bad.mp4\n'
            + '```sh\nplay example.mp3\n```'
        expect(textMedia(text, '/work').map(item => item.path)).toEqual([
            'mix.mp3', 'https://example.org/a%20b.webm?t=2', '/work/my song.mp3',
        ])
    })

    it('extracts direct and grouped tool outputs without reading arguments or failed calls', () => {
        expect(assistantMedia([
            { type: 'tool-call', args: {}, toolName: 'ToolGroup', toolCallId: 'group', argsText: '', artifact: {
                kind: 'tool-group', tools: [
                    { tool: { state: 'completed', result: { files: [{ path: 'music/a.wav' }] } } },
                    { tool: { state: 'error', result: 'missing.mp3' } },
                ],
            } },
            { type: 'tool-call', args: {}, toolName: 'render', toolCallId: 'render', argsText: 'input.mp3',
                result: { content: [
                    { type: 'text', text: 'Saved [clip](out.mp4)' },
                    { type: 'audio', data: 'eA==', mimeType: 'audio/wav' },
                ] } },
        ]).map(item => item.path)).toEqual(['music/a.wav', 'out.mp4', 'data:audio/wav;base64,eA=='])
    })

    it('joins bounded RPC reads and rejects incomplete chunks', async () => {
        const size = 4 * 1024 * 1024 + 1
        const readSessionFile = vi.fn()
            .mockResolvedValueOnce({ success: true, size, content: btoa('x'.repeat(size - 1)) })
            .mockResolvedValueOnce({ success: true, size, content: 'eA==' })
        const api = { readSessionFile } as unknown as ApiClient
        const signal = new AbortController().signal
        const blob = await readMediaBlob(api, 's', 'clip', 'video/mp4', signal)
        expect(blob.size).toBe(size)
        expect(readSessionFile).toHaveBeenLastCalledWith('s', 'clip', size - 1, size - 1, signal)
        readSessionFile.mockResolvedValueOnce({ success: true, size: 5, content: 'eA==' })
        await expect(readMediaBlob(api, 's', 'clip', 'video/mp4', signal)).rejects.toThrow('Incomplete')
    })
})
