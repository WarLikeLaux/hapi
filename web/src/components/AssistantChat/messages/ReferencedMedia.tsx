import { useEffect, useRef, useState } from 'react'
import { DEFAULT_MAX_UPLOAD_BYTES } from '@hapi/protocol/apiTypes'
import type { ApiClient } from '@/api/client'
import { useHappyChatContext } from '@/components/AssistantChat/context'
import { InlinePlayer, useMediaInView } from '@/components/InlinePlayer'
import { inlineMediaLabelKey } from '@/lib/generatedInlineMedia'
import type { MediaReference } from '@/lib/messageMedia'
import { useTranslation } from '@/lib/use-translation'

const CHUNK_BYTES = 4 * 1024 * 1024

export async function readMediaBlob(api: ApiClient, sessionId: string, path: string, mimeType: string, signal: AbortSignal) {
    const chunks: Blob[] = []
    let size: number | undefined
    let modified: number | undefined
    let offset = 0
    do {
        const part = await api.readSessionFile(sessionId, path, CHUNK_BYTES, offset, signal)
        signal.throwIfAborted()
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

export function ReferencedMedia({ media }: { media: MediaReference }) {
    const { api, sessionId } = useHappyChatContext()
    const { t } = useTranslation()
    const { path, mimeType, fileName, remote } = media
    const ref = useRef<HTMLDivElement>(null)
    const visible = useMediaInView(ref, !remote)
    const [url, setUrl] = useState<string>()
    const [failed, setFailed] = useState(false)
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        if (!visible || remote) return
        const abort = new AbortController()
        let src: string | undefined
        setUrl(undefined)
        setFailed(false)
        void readMediaBlob(api, sessionId, path, mimeType, abort.signal).then(blob => {
            if (abort.signal.aborted) return
            src = URL.createObjectURL(blob)
            setUrl(src)
        }).catch(() => {
            if (!abort.signal.aborted) setFailed(true)
        })
        return () => {
            abort.abort()
            if (src) URL.revokeObjectURL(src)
        }
    }, [api, sessionId, path, mimeType, visible, remote, attempt])

    const label = t(inlineMediaLabelKey(mimeType))
    return <div ref={ref} className="my-1 min-w-0 max-w-full rounded-2xl border border-[var(--app-border)] bg-[var(--app-tool-card-bg)] p-3">
        <div className="mb-2 truncate text-xs font-medium text-[var(--app-hint)]" title={fileName}>
            {failed ? fileName : t('media.displayed.header', { label, fileName })}
        </div>
        <InlinePlayer src={remote ? path : url} remote={remote} mimeType={mimeType} fileName={fileName} />
        {failed && <div className="mt-1 text-xs text-[var(--app-hint)]">
            {t('media.displayed.unavailable')}{' '}
            <button type="button" className="underline" onClick={() => setAttempt(n => n + 1)}>{t('media.displayed.retry')}</button>
        </div>}
    </div>
}
