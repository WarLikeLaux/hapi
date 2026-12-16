import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from '@/lib/use-translation'

const RESPONSE_TEXT = '[data-hapi-response-text]'
const EXCLUDED = 'pre, [data-hapi-code-body], [data-hapi-code-footer], input, textarea, select, [contenteditable], button'
const EDGE_GAP = 8

type SelectedExcerpt = {
    text: string
    range: Range
    x: number
    y: number
    above: boolean
}

export function ResponseSelectionAction({ viewportRef, onComment }: {
    viewportRef: RefObject<HTMLDivElement | null>
    onComment: (excerpt: string) => void
}) {
    const { t } = useTranslation()
    const [excerpt, setExcerpt] = useState<SelectedExcerpt | null>(null)
    const buttonRef = useRef<HTMLButtonElement>(null)

    useEffect(() => {
        const viewport = viewportRef.current
        if (!viewport) return
        const desktop = window.matchMedia('(hover: hover) and (pointer: fine)')
        const dismiss = () => setExcerpt(null)
        const onPointerDown = (event: PointerEvent) => {
            if (!buttonRef.current?.contains(event.target as Node)) dismiss()
        }
        const onPointerUp = (event: PointerEvent) => {
            if (!desktop.matches || event.pointerType !== 'mouse' || event.button !== 0) return
            const selection = window.getSelection()
            if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return
            const range = selection.getRangeAt(0)
            const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement
            const end = range.endContainer instanceof Element ? range.endContainer : range.endContainer.parentElement
            const response = start?.closest(RESPONSE_TEXT)
            if (!response || !viewport.contains(response) || response !== end?.closest(RESPONSE_TEXT)) return
            if (start?.closest(EXCLUDED) || end?.closest(EXCLUDED)) return
            if (Array.from(response.querySelectorAll(EXCLUDED)).some(element => range.intersectsNode(element))) return
            const text = selection.toString().trim()
            if (!text) return

            const forward = selection.focusNode === range.endContainer && selection.focusOffset === range.endOffset
            const rects = Array.from(range.getClientRects()).filter(rect => rect.width && rect.height)
            const viewportRect = viewport.getBoundingClientRect()
            const visible = rects.filter(rect => rect.bottom > viewportRect.top && rect.top < viewportRect.bottom)
            const rect = forward ? visible.at(-1) : visible[0]
            if (!rect) return
            const above = rect.top >= viewportRect.top + 44
            setExcerpt({
                text,
                range: range.cloneRange(),
                x: Math.max(EDGE_GAP, Math.min(event.clientX, window.innerWidth - EDGE_GAP)),
                y: above ? rect.top - 6 : Math.min(rect.bottom, viewportRect.bottom) + 6,
                above,
            })
        }
        const onSelectionChange = () => {
            const selection = window.getSelection()
            setExcerpt(current => {
                if (!current || !selection || selection.rangeCount !== 1 || selection.isCollapsed) return null
                const range = selection.getRangeAt(0)
                if (current.range.startContainer !== range.startContainer || current.range.startOffset !== range.startOffset
                    || current.range.endContainer !== range.endContainer || current.range.endOffset !== range.endOffset) return null
                return current
            })
        }
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') dismiss()
        }

        viewport.addEventListener('pointerup', onPointerUp)
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('selectionchange', onSelectionChange)
        document.addEventListener('keydown', onKeyDown)
        window.addEventListener('scroll', dismiss, true)
        window.addEventListener('resize', dismiss)
        desktop.addEventListener('change', dismiss)
        return () => {
            viewport.removeEventListener('pointerup', onPointerUp)
            document.removeEventListener('pointerdown', onPointerDown, true)
            document.removeEventListener('selectionchange', onSelectionChange)
            document.removeEventListener('keydown', onKeyDown)
            window.removeEventListener('scroll', dismiss, true)
            window.removeEventListener('resize', dismiss)
            desktop.removeEventListener('change', dismiss)
        }
    }, [viewportRef])

    if (!excerpt) return null
    const horizontalAnchor = excerpt.x < window.innerWidth / 2
        ? { left: excerpt.x }
        : { right: window.innerWidth - excerpt.x }

    return createPortal(
        <button
            ref={buttonRef}
            type="button"
            style={{ ...horizontalAnchor, top: excerpt.y }}
            className={`fixed z-40 select-none rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] px-3 py-1.5 text-sm font-medium text-[var(--app-link)] shadow-md hover:bg-[var(--app-subtle-bg)] focus-visible:outline-2 focus-visible:outline-[var(--app-link)] ${excerpt.above ? '-translate-y-full' : ''}`}
            onMouseDown={event => event.preventDefault()}
            onClick={() => {
                setExcerpt(null)
                onComment(excerpt.text)
            }}
        >
            {t('message.commentOnSelection')}
        </button>,
        document.body,
    )
}
