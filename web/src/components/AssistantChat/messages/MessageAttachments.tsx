import { useEffect, useId, useRef, useState } from 'react'
import { parseMessageImageReference } from '@hapi/protocol'
import { useHappyChatContext } from '@/components/AssistantChat/context'
import { useTranslation } from '@/lib/use-translation'
import type { AttachmentMetadata } from '@/types/api'
import { playableMimeType } from '@/lib/generatedInlineMedia'
import { ReferencedMedia } from './ReferencedMedia'
import { FileIcon } from '@/components/FileIcon'
import { isImageMimeType } from '@/lib/fileAttachments'
import { ImagePreview } from '@/components/ImagePreview'

function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

type ImageAttachmentProps = { attachment: AttachmentMetadata; galleryId: string }

function ImageAttachment(props: ImageAttachmentProps & { src: string }) {
    const { attachment } = props
    return (
        <ImagePreview
            src={props.src}
            galleryId={props.galleryId}
            fileName={attachment.filename}
            label={attachment.filename}
            fileSize={attachment.size}
            buttonClassName="relative overflow-hidden rounded-lg text-left cursor-zoom-in"
            imageClassName="max-h-48 max-w-full object-contain"
        />
    )
}

function DeferredImageAttachment(props: ImageAttachmentProps & { reference: string }) {
    const { api, sessionId } = useHappyChatContext()
    const { t } = useTranslation()
    const placeholder = useRef<HTMLButtonElement>(null)
    const [visible, setVisible] = useState(false)
    const [attempt, setAttempt] = useState(0)
    const [src, setSrc] = useState<string | null>(null)
    const [failed, setFailed] = useState(false)

    useEffect(() => {
        if (visible || !placeholder.current) return
        if (typeof IntersectionObserver === 'undefined') {
            setVisible(true)
            return
        }
        const observer = new IntersectionObserver(entries => {
            if (!entries.some(entry => entry.isIntersecting)) return
            setVisible(true)
            observer.disconnect()
        })
        observer.observe(placeholder.current)
        return () => observer.disconnect()
    }, [visible])

    useEffect(() => {
        if (!visible) return
        const abort = new AbortController()
        let url: string | null = null
        void api.getMessageImageBlob(sessionId, props.reference, abort.signal).then(blob => {
            if (abort.signal.aborted) return
            url = URL.createObjectURL(blob)
            setSrc(url)
        }).catch(() => {
            if (!abort.signal.aborted) setFailed(true)
        })
        return () => {
            abort.abort()
            if (url) URL.revokeObjectURL(url)
        }
    }, [api, sessionId, props.reference, visible, attempt])

    if (src) return <ImageAttachment {...props} src={src} />

    return (
        <button
            ref={placeholder}
            type="button"
            disabled={!failed}
            aria-label={props.attachment.filename}
            data-hapi-message-image={props.reference}
            className="flex h-24 w-32 max-w-full items-center justify-center rounded-lg bg-[var(--app-subtle-bg)] text-xs text-[var(--app-link)]"
            onClick={() => {
                setFailed(false)
                setAttempt(value => value + 1)
            }}
        >
            {failed ? t('media.displayed.retry') : <span className="sr-only">{props.attachment.filename}</span>}
        </button>
    )
}

function FileAttachment(props: { attachment: AttachmentMetadata }) {
    const { attachment } = props
    const mimeType = playableMimeType(attachment.filename, attachment.mimeType)
    if (mimeType) {
        return <ReferencedMedia media={{ path: attachment.path, fileName: attachment.filename, mimeType }} />
    }
    return (
        <div className="flex items-center gap-2 rounded-lg bg-[var(--app-bg)] px-3 py-2">
            <FileIcon fileName={attachment.filename} size={24} />
            <div className="min-w-0 flex-1">
                <div className="truncate text-base font-medium text-[var(--app-fg)]">
                    {isImageMimeType(attachment.mimeType) ? 'Image' : attachment.filename}
                </div>
                <div className="text-xs text-[var(--app-hint)]">
                    {formatFileSize(attachment.size)}
                </div>
            </div>
        </div>
    )
}

export function MessageAttachments(props: { attachments: AttachmentMetadata[] }) {
    const { attachments } = props
    const galleryId = useId()
    if (!attachments || attachments.length === 0) return null

    const images = attachments.filter(a => isImageMimeType(a.mimeType) && a.previewUrl)
    const files = attachments.filter(a => !isImageMimeType(a.mimeType) || !a.previewUrl)

    return (
        <div className="mt-2 flex flex-col gap-2">
            {images.length > 0 && (
                <div
                    className="hapi-share-media-grid flex flex-wrap gap-2"
                    data-hapi-image-count={images.length}
                >
                    {images.map(attachment => {
                        const src = attachment.previewUrl!
                        return parseMessageImageReference(src)
                            ? <DeferredImageAttachment key={src} attachment={attachment} galleryId={galleryId} reference={src} />
                            : <ImageAttachment key={attachment.id} attachment={attachment} galleryId={galleryId} src={src} />
                    })}
                </div>
            )}
            {files.length > 0 && (
                <div className="flex flex-col gap-1.5">
                    {files.map(attachment => (
                        <FileAttachment key={attachment.id} attachment={attachment} />
                    ))}
                </div>
            )}
        </div>
    )
}
