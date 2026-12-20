import { useEffect, useState, type RefObject } from 'react'
import { isInlineAudioMimeType } from '@/lib/generatedInlineMedia'

// Mount controls immediately. Only load authenticated blobs close to the
// viewport, and keep the same source when scrolling away and back.
export function useMediaInView(ref: RefObject<HTMLElement | null>, enabled = true) {
    const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined')
    useEffect(() => {
        if (!enabled || visible || !ref.current) return
        const observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) setVisible(true)
        }, { rootMargin: '500px 0px' })
        observer.observe(ref.current)
        return () => observer.disconnect()
    }, [enabled, ref, visible])
    return visible
}

export function InlinePlayer(props: {
    mimeType: string
    fileName: string
    src?: string | null
    poster?: string
    remote?: boolean
}) {
    const common = {
        src: props.src ?? undefined,
        controls: true,
        'aria-label': props.fileName,
        preload: props.remote ? 'none' : 'metadata',
    }
    return isInlineAudioMimeType(props.mimeType)
        ? <audio {...common} className="block w-full min-w-0" />
        : <div className="flex min-h-32 min-w-0 items-center justify-center rounded-xl bg-[var(--app-subtle-bg)]">
            <video {...common} playsInline poster={props.poster} className="max-h-[min(28rem,50dvh)] sm:max-h-[min(28rem,60vh)] min-w-[min(100%,20rem)] max-w-full rounded-xl object-contain" />
        </div>
}
