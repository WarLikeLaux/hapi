import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { ApiClient } from '@/api/client'
import { HappyChatProvider, type HappyChatContextValue } from '@/components/AssistantChat/context'
import { I18nProvider } from '@/lib/i18n-context'
import { assistantMedia, textMedia } from '@/lib/messageMedia'
import { MessageAttachments } from './MessageAttachments'
import { readMediaBlob, ReferencedMedia } from './ReferencedMedia'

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

    it('does not promote transcripts, diagnostic URLs or command output to attachments', () => {
        const transcript = '[agent] **Раунд 1 (4-59).mp3**\n**Выход (без вступления).mp3**\n'
            + '`02-20 - Свой фреймворк (клип, версия 2, 1080p).mp4`\n`Kto-lirichnee-Suno.mp3`\n[old](old.mp3)'
        const browser = '### Result\n[["https://example.org/sil-100.mp3",0.096],["https://example.org/clip.m4a"]]'
        const outputs = [
            { content: [{ type: 'text', text: transcript }] },
            { content: [{ type: 'text', text: browser }] },
            { content: [{ type: 'text', text: '["https://example.org/clip.m4a"]' }] },
            'wrote /work/temporary.wav',
            { isError: true, files: ['failed.mp3'] },
        ]
        const part = { type: 'tool-call' as const, args: {}, argsText: '', toolCallId: 'call', toolName: 'read' }
        expect(assistantMedia(outputs.map(result => ({ ...part, result })), '/work')).toEqual([])
        expect(assistantMedia([{ ...part, artifact: {
            kind: 'tool-group', tools: outputs.map(result => ({ tool: { state: 'completed', result } })),
        } }], '/work')).toEqual([])
    })

    it('keeps complete names and balanced link destinations without guessing the last word of prose', () => {
        const clip = 'Свой фреймворк (клип, версия 2, 1080p).mp4'
        const text = 'Упоминали трек.mp3 и Выход (без вступления).mp3\n'
            + '**Раунд 1 (4-59).mp3** «Трек (без вступления).mp3»\n'
            + '/work/музыка/Мой трек (1).mp3\n'
            + '[видео](<./Видео/' + clip + '>) [трек](Микс%20(версия%20(2)).mp3)'
        expect(textMedia(text, '/work').map(item => item.path)).toEqual([
            'Раунд 1 (4-59).mp3', 'Трек (без вступления).mp3', '/work/музыка/Мой трек (1).mp3',
            'Видео/' + clip, 'Микс (версия (2)).mp3',
        ])
    })

    it('keeps explicit file errors even if the same name is also mentioned in text', () => {
        const file = 'Музыка/Запись (2).mp3'
        const text = { type: 'text' as const, text: '`' + file + '`' }
        const tool = { type: 'tool-call' as const, args: {}, argsText: '', toolCallId: 'call', toolName: 'render',
            result: { files: [file] } }
        for (const refs of [
            assistantMedia([text, tool]), assistantMedia([tool, text]),
            textMedia('[трек](<' + file + '>) ' + text.text),
        ]) {
            expect(refs.map(ref => ref.path)).toEqual([file])
            expect(refs[0].inferred).toBeFalsy()
        }
    })

    it('only mounts a player for a readable local mention', async () => {
        vi.stubGlobal('IntersectionObserver', undefined)
        onTestFinished(() => { vi.unstubAllGlobals() })
        const readSessionFile = vi.fn()
            .mockResolvedValueOnce({ success: false, error: 'ENOENT: no such file or directory' })
            .mockResolvedValueOnce({ success: true, content: 'eA==', size: 1 })
        const ctx = { sessionId: 's', api: { readSessionFile } } as unknown as HappyChatContextValue
        const media = textMedia('**Раунд 1 (4-59).mp3** и `Мой клип (2).mp4`')
        const { container } = render(<I18nProvider><HappyChatProvider value={ctx}>
            {media.map(item => <ReferencedMedia key={item.path} media={item} />)}
        </HappyChatProvider></I18nProvider>)
        expect(container.querySelector('audio,video')).toBeNull()
        await waitFor(() => expect(container.querySelector('video[src]')).toBeVisible())
        expect(container.querySelector('audio')).toBeNull()
        expect(container).not.toHaveTextContent(/Раунд|File not found|Retry/)
        expect(readSessionFile.mock.calls.map(args => args[1])).toEqual(['Раунд 1 (4-59).mp3', 'Мой клип (2).mp4'])
    })

    it.each(['display_video', 'display_media'])('uses a confirmed %s card even when its title differs from the path', name => {
        const tool = {
            name: 'mcp__hapi__' + name, state: 'completed', input: { path: '/work/full/meeting.mp4' },
            result: { content: [{ text: 'Displayed ' + name.slice(8) + ': Scene.mp4' }] },
        }
        const call = { kind: 'tool-call', tool }
        const part = { type: 'tool-call' as const, args: {}, argsText: '', toolCallId: 'call', toolName: tool.name }
        const card = { ...part, toolCallId: 'card', toolName: 'DisplayedAttachment', artifact: {
            kind: 'generated-image', fileName: 'Scene.mp4', source: { ingress: 'mcp', toolName: name },
        } }
        const text = { type: 'text' as const, text: '**meeting.mp4** Scene.mp4 full/meeting.mp4 /work/full/meeting.mp4' }
        for (const artifact of [call, { kind: 'tool-group', tools: [call] }]) {
            const parts = [{ ...part, artifact }, card, text]
            expect(assistantMedia(parts, '/work')).toEqual([])
            const explicit = '[another](./meeting.mp4) other/meeting.mp4 https://example.org/meeting.mp4'
            expect(assistantMedia([...parts, { type: 'text', text: explicit }], '/work').map(m => m.path))
                .toEqual(['meeting.mp4', 'other/meeting.mp4', 'https://example.org/meeting.mp4'])
        }
        // Neither the input alone nor a failed / unrelated receipt identifies the attachment.
        for (const candidate of [{ ...tool, state: 'error' }, { ...tool, result: {} }]) {
            expect(assistantMedia([{ ...part, artifact: { ...call, tool: candidate } }, card, text], '/work')
                .map(m => m.path)).toContain('meeting.mp4')
        }
        expect(assistantMedia([card, text], '/work').map(m => m.path)).toEqual([
            'meeting.mp4', 'full/meeting.mp4', '/work/full/meeting.mp4',
        ])
    })

    it('shows the session host and missing path, then retries only that session after restoration', async () => {
        vi.stubGlobal('IntersectionObserver', undefined)
        onTestFinished(() => { vi.unstubAllGlobals() })
        const readSessionFile = vi.fn()
            .mockResolvedValueOnce({ success: false, error: 'ENOENT: no such file or directory' })
            .mockResolvedValueOnce({ success: true, content: 'eA==', size: 1 })
        const ctx = { sessionId: 's', metadata: { host: 'R3', machineId: 'r3', path: '/work' },
            api: { readSessionFile } } as unknown as HappyChatContextValue
        const { container } = render(<I18nProvider><HappyChatProvider value={ctx}>
            <ReferencedMedia media={{ path: 'a/clip.mp4', fileName: 'clip.mp4', mimeType: 'video/mp4' }} />
        </HappyChatProvider></I18nProvider>)
        expect(await screen.findByText('File not found.')).toBeVisible()
        expect(screen.getByText('/work/a/clip.mp4')).toHaveTextContent('R3 · /work/a/clip.mp4')
        expect(container.querySelector('video')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
        await waitFor(() => expect(container.querySelector('video[src]')).toBeVisible())
        expect(readSessionFile.mock.calls.map(args => args.slice(0, 2))).toEqual([
            ['s', 'a/clip.mp4'], ['s', 'a/clip.mp4'],
        ])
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
