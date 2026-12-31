import { useEffect, useRef, useState } from 'react'
import { DEFAULT_MAX_UPLOAD_BYTES } from '@hapi/protocol/apiTypes'
import type { ApiClient } from '@/api/client'
import { useHappyChatContext } from '@/components/AssistantChat/context'
import { InlinePlayer, useMediaInView } from '@/components/InlinePlayer'
import { resolveAbsoluteFilePath } from '@/lib/file-path'
import { inlineMediaLabelKey } from '@/lib/generatedInlineMedia'
import type { MediaReference } from '@/lib/messageMedia'
import { useTranslation } from '@/lib/use-translation'

const CHUNK_BYTES = 4 * 1024 * 1024

class MissingMediaError extends Error {}

export async function readMediaBlob(api: ApiClient, sessionId: string, path: string, mimeType: string, signal: AbortSignal) {
    const chunks: Blob[] = []
    let size: number | undefined
    let modified: number | undefined
    let offset = 0
    do {
        const part = await api.readSessionFile(sessionId, path, CHUNK_BYTES, offset, signal)
        signal.throwIfAborted()
        if (!part.success && part.error?.startsWith('ENOENT:')) throw new MissingMediaError()
        if (!part.success || !part.content || !part.size || part.size > DEFAULT_MAX_UPLOAD_BYTES
            || (offset && (size !== part.size || modified !== part.modified))) {
            throw new Error('Missing, oversized or changed media file')
        }
        size = part.size
        modified = part.modified
        const binary = atob(part.content)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
        if (bytes.length !== Math.min(size - offset, CHUNK_BYTES)) throw new Error('Incomplete media chunk')
        chunks.push(new Blob([bytes]))
        offset += bytes.length
    } while (offset < size)
    return new Blob(chunks, { type: mimeType })
}

export function MediaSourceHint({ path }: { path?: string }) {
    const { metadata } = useHappyChatContext()
    const machine = metadata?.host || metadata?.machineId
    if (!machine && !path) return null
    return <div data-hapi-share-export-exclude="true" className="mb-2 max-w-full select-text break-all text-balance font-mono text-xs">
        {machine && <span className="font-medium text-[var(--app-fg)]">{machine}{path && ' · '}</span>}
        {path && resolveAbsoluteFilePath(metadata?.path, path)}
    </div>
}

export function ReferencedMedia({ media }: { media: MediaReference }) {
    const { api, sessionId, metadata } = useHappyChatContext()
    const { t } = useTranslation()
    const { path, mimeType, fileName, remote } = media
    const ref = useRef<HTMLDivElement>(null)
    const visible = useMediaInView(ref, !remote)
    const [url, setUrl] = useState<string>()
    const [failure, setFailure] = useState<'missing' | 'unavailable'>()
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        if (!visible || remote) return
        const abort = new AbortController()
        let src: string | undefined
        setUrl(undefined)
        setFailure(undefined)
        void readMediaBlob(api, sessionId, path, mimeType, abort.signal).then(blob => {
            if (abort.signal.aborted) return
            src = URL.createObjectURL(blob)
            setUrl(src)
        }).catch(error => {
            if (!abort.signal.aborted) setFailure(error instanceof MissingMediaError ? 'missing' : 'unavailable')
        })
        return () => {
            abort.abort()
            if (src) URL.revokeObjectURL(src)
        }
    }, [api, sessionId, path, mimeType, visible, remote, attempt, metadata?.machineId, metadata?.path])

    // A name in chat is only a possible local file. Keep a lazy-load target
    // without advertising a player until the session actually returns bytes.
    if (media.inferred && !url) return <div ref={ref} aria-hidden="true" />

    const label = t(inlineMediaLabelKey(mimeType))
    return <div ref={ref} className="my-1 min-w-0 max-w-full rounded-2xl border border-[var(--app-border)] bg-[var(--app-tool-card-bg)] p-3">
        <div className="mb-2 truncate text-xs font-medium text-[var(--app-hint)]" title={fileName}>
            {failure ? fileName : t('media.displayed.header', { label, fileName })}
        </div>
        {failure ? (
            <div className="text-xs text-[var(--app-hint)]">
                <MediaSourceHint path={path} />
                {failure === 'missing' ? t('media.displayed.missing') : t('media.displayed.unavailable')}{' '}
                <button type="button" data-hapi-share-action="true" className="underline" onClick={() => setAttempt(n => n + 1)}>
                    {t('media.displayed.retry')}
                </button>
            </div>
        ) : <InlinePlayer src={remote ? path : url} remote={remote} mimeType={mimeType} fileName={fileName} />}
    </div>
}
