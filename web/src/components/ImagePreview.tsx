import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, type SyntheticEvent } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import type { RouterHistory } from '@tanstack/react-router'
import { ArrowLeftIcon, ArrowRightIcon, CloseIcon, MinusIcon, PlusIcon } from '@/components/icons'
import { formatFileSize } from '@/lib/file-metadata'

const MIN_IMAGE_SCALE = 0.25
const MAX_IMAGE_SCALE = 8
const IMAGE_SCALE_STEP = 0.25
const BACKDROP_CLICK_MAX_MOVEMENT = 4

function clampImageScale(value: number): number {
    return Math.min(MAX_IMAGE_SCALE, Math.max(MIN_IMAGE_SCALE, value))
}

type ImagePoint = { x: number; y: number }

type PreviewImage = {
    src: string
    label: string
    fileName: string
    fileSize?: number
    referrerPolicy?: ComponentPropsWithoutRef<'img'>['referrerPolicy']
}

type ThumbnailProps = Omit<ComponentPropsWithoutRef<'img'>,
    'src' | 'alt' | 'className' | 'style' | 'draggable' | 'loading' | 'referrerPolicy' | 'onLoad' | 'onError'>

function getPointDistance(a: ImagePoint, b: ImagePoint): number {
    return Math.hypot(a.x - b.x, a.y - b.y)
}

function getPointCenter(a: ImagePoint, b: ImagePoint): ImagePoint {
    return {
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2
    }
}

type PreviewSelection = {
    images: PreviewImage[]
    index: number
    blobs: Promise<(Blob | null)[]>
    trigger: HTMLButtonElement
}

const ImagePreviewContext = createContext<((images: PreviewImage[], index: number, trigger: HTMLButtonElement) => void) | null>(null)

/** Own the open image independently of chat rows, attachment uploads, and route errors. */
export function ImagePreviewProvider({ children, history }: { children: ReactNode; history?: RouterHistory }) {
    const [selection, setSelection] = useState<PreviewSelection | null>(null)
    const [revision, setRevision] = useState(0)
    const open = useCallback((images: PreviewImage[], index: number, trigger: HTMLButtonElement) => {
        // Start copying blob sources while their originating cards still own the URLs.
        const blobs = Promise.all(images.map(image => image.src.startsWith('blob:')
            ? fetch(image.src).then(response => response.blob()).catch(() => null)
            : Promise.resolve(null)))
        setSelection({ images, index, blobs, trigger })
        setRevision(current => current + 1)
    }, [])
    const close = useCallback(() => setSelection(null), [])

    return (
        <ImagePreviewContext.Provider value={open}>
            {children}
            {selection ? <ImageViewer key={revision} selection={selection} onClose={close} history={history} /> : null}
        </ImagePreviewContext.Provider>
    )
}

const ImageGalleryContext = createContext<string | undefined>(undefined)

/** One rendered message can join many wire records and tool results. */
export function MessageImageGallery({ children }: { children: ReactNode }) {
    const id = useId()
    return <ImageGalleryContext.Provider value={id}>{children}</ImageGalleryContext.Provider>
}

export function ImagePreview(props: {
    src: string
    label: string
    fileName?: string
    fileSize?: number
    buttonClassName?: string
    buttonStyle?: CSSProperties
    imageClassName?: string
    imageStyle?: CSSProperties
    caption?: ReactNode
    galleryId?: string
    disabled?: boolean
    autoFocusTrigger?: boolean
    loading?: ComponentPropsWithoutRef<'img'>['loading']
    referrerPolicy?: ComponentPropsWithoutRef<'img'>['referrerPolicy']
    thumbnailProps?: ThumbnailProps
    onThumbnailLoad?: (event: SyntheticEvent<HTMLImageElement>) => void
    onThumbnailError?: (event: SyntheticEvent<HTMLImageElement>) => void
    onTriggerPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void
    onTriggerContextMenu?: (event: MouseEvent<HTMLButtonElement>) => void
    onTriggerClick?: (event: MouseEvent<HTMLButtonElement>) => void
}) {
    const open = useContext(ImagePreviewContext)
    const triggerRef = useRef<HTMLButtonElement>(null)
    useEffect(() => {
        if (props.autoFocusTrigger && !props.disabled) triggerRef.current?.focus({ preventScroll: true })
    }, [props.autoFocusTrigger, props.disabled])
    const messageGalleryId = useContext(ImageGalleryContext)
    const galleryId = props.galleryId ?? messageGalleryId
    const stopEvent = useCallback((event: SyntheticEvent) => event.stopPropagation(), [])

    const openViewer = useCallback((event: MouseEvent<HTMLButtonElement>) => {
        if (!open) throw new Error('ImagePreview requires ImagePreviewProvider')
        event.preventDefault()
        event.stopPropagation()
        // Ungrouped previews are standalone; callers opt into message-local galleries.
        const triggers = galleryId
            ? Array.from(document.querySelectorAll<HTMLButtonElement>('[data-image-preview-trigger]'))
                .filter((trigger) => !trigger.disabled && trigger.dataset.imagePreviewGallery === galleryId)
            : [event.currentTarget]
        const images = triggers.flatMap((trigger): PreviewImage[] => {
            const image = trigger.querySelector('img')
            if (!image) return []
            return [{
                src: image.getAttribute('src') ?? image.src,
                label: trigger.dataset.imagePreviewLabel ?? image.alt,
                fileName: trigger.dataset.imagePreviewFileName ?? image.alt,
                fileSize: parseFileSize(trigger.dataset.imagePreviewFileSize),
                referrerPolicy: (image.getAttribute('referrerpolicy') ?? undefined) as PreviewImage['referrerPolicy']
            }]
        })
        const index = triggers.indexOf(event.currentTarget)
        open(images, index >= 0 ? index : 0, event.currentTarget)
    }, [open, galleryId])

    const handleTriggerPointerDown = useCallback((event: PointerEvent<HTMLButtonElement>) => {
        props.onTriggerPointerDown?.(event)
        stopEvent(event)
    }, [props.onTriggerPointerDown, stopEvent])

    const handleTriggerClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
        if (props.disabled) return
        props.onTriggerClick?.(event)
        if (event.defaultPrevented) return
        openViewer(event)
    }, [openViewer, props.disabled, props.onTriggerClick])

    if (!props.src) return null
    return (
        <button
            type="button"
            ref={triggerRef}
            disabled={props.disabled}
            onPointerDown={handleTriggerPointerDown}
            onMouseDown={stopEvent}
            onTouchStart={stopEvent}
            onContextMenu={props.onTriggerContextMenu}
            onClick={handleTriggerClick}
            data-image-preview-trigger=""
            data-image-preview-file-name={props.fileName ?? props.label}
            data-image-preview-file-size={props.fileSize === undefined ? undefined : String(props.fileSize)}
            data-image-preview-label={props.label}
            data-image-preview-gallery={galleryId ?? ''}
            className={props.buttonClassName ?? 'group flex min-h-[18rem] w-full items-center justify-center overflow-auto rounded-md border border-[var(--app-border)] bg-[var(--app-code-bg)] p-3 text-left'}
            title={props.disabled ? 'Loading image' : 'Click to zoom'}
        >
            <img
                {...props.thumbnailProps}
                src={props.src}
                alt={props.label}
                loading={props.loading}
                referrerPolicy={props.referrerPolicy}
                onLoad={props.onThumbnailLoad}
                onError={props.onThumbnailError}
                className={props.imageClassName ?? 'max-h-[calc(100vh-14rem)] max-w-full object-contain transition-transform group-hover:scale-[1.01]'}
                style={props.imageStyle}
                draggable={false}
            />
            {props.caption}
        </button>
    )
}

function parseFileSize(value: string | undefined): number | undefined {
    if (value === undefined) return undefined
    const fileSize = Number(value)
    return Number.isFinite(fileSize) && fileSize >= 0 ? fileSize : undefined
}

function ImageViewer(props: { selection: PreviewSelection; onClose: () => void; history?: RouterHistory }) {
    const [previewImages, setPreviewImages] = useState(props.selection.images)
    const [previewIndex, setPreviewIndex] = useState(props.selection.index)
    const [imageDimensions, setImageDimensions] = useState<{ src: string; width: number; height: number } | null>(null)
    const [scale, setScale] = useState(1)
    const [offset, setOffset] = useState({ x: 0, y: 0 })
    const closeRef = useRef<HTMLButtonElement>(null)
    const scaleRef = useRef(scale)
    const offsetRef = useRef(offset)
    const activePointersRef = useRef(new Map<number, ImagePoint>())
    const dragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null)
    const pinchRef = useRef<{ startDistance: number; startScale: number; startCenter: ImagePoint; origin: ImagePoint } | null>(null)
    const backdropPressRef = useRef<{ pointerId: number; x: number; y: number } | null>(null)

    const stopEvent = useCallback((event: SyntheticEvent) => event.stopPropagation(), [])

    useEffect(() => {
        let disposed = false
        const ownedUrls: string[] = []
        void props.selection.blobs.then(blobs => {
            if (disposed) return
            setPreviewImages(props.selection.images.map((image, index) => {
                const blob = blobs[index]
                if (!blob) return image
                const src = URL.createObjectURL(blob)
                ownedUrls.push(src)
                return { ...image, src }
            }))
        })
        return () => {
            disposed = true
            for (const url of ownedUrls) URL.revokeObjectURL(url)
        }
    }, [props.selection])

    const updateScale = useCallback((next: number | ((current: number) => number)) => {
        setScale((current) => {
            const value = typeof next === 'function' ? next(current) : next
            scaleRef.current = value
            return value
        })
    }, [])

    const updateOffset = useCallback((next: ImagePoint) => {
        offsetRef.current = next
        setOffset(next)
    }, [])

    const resetView = useCallback(() => {
        updateScale(1)
        updateOffset({ x: 0, y: 0 })
    }, [updateOffset, updateScale])

    const closeViewer = useCallback(() => {
        props.onClose()
        activePointersRef.current.clear()
        dragRef.current = null
        pinchRef.current = null
        backdropPressRef.current = null
        resetView()
    }, [props.onClose, resetView])

    useEffect(() => {
        const history = props.history
        if (!history) return
        const pathname = history.location.pathname
        // Back dismisses the preview without leaving the chat or adding a history entry.
        const unblock = history.block({
            blockerFn: ({ action }) => {
                if (action !== 'BACK') return false
                closeViewer()
                return true
            },
            enableBeforeUnload: false,
        })
        const unsubscribe = history.subscribe(({ location }) => {
            if (location.pathname !== pathname) closeViewer()
        })
        return () => {
            unblock()
            unsubscribe()
        }
    }, [closeViewer, props.history])

    const showPreview = useCallback((index: number) => {
        setPreviewIndex(index)
        resetView()
    }, [resetView])

    const zoomBy = useCallback((delta: number) => {
        updateScale((current) => clampImageScale(current + delta))
    }, [updateScale])

    const handleWheel = useCallback((event: WheelEvent) => {
        event.preventDefault()
        event.stopPropagation()
        const delta = event.deltaY < 0 ? IMAGE_SCALE_STEP : -IMAGE_SCALE_STEP
        zoomBy(delta)
    }, [zoomBy])

    const attachWheelHandler = useCallback((surface: HTMLDivElement | null) => {
        if (!surface) return
        surface.addEventListener('wheel', handleWheel, { passive: false })
        return () => surface.removeEventListener('wheel', handleWheel)
    }, [handleWheel])

    const beginPinch = useCallback(() => {
        const pointers = Array.from(activePointersRef.current.values())
        if (pointers.length < 2) return

        const [first, second] = pointers
        pinchRef.current = {
            startDistance: getPointDistance(first, second),
            startScale: scaleRef.current,
            startCenter: getPointCenter(first, second),
            origin: offsetRef.current
        }
        dragRef.current = null
    }, [])

    const handlePointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
        backdropPressRef.current = event.target === event.currentTarget
            ? { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
            : null

        if (activePointersRef.current.size >= 2) {
            backdropPressRef.current = null
            beginPinch()
            return
        }

        dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            originX: offsetRef.current.x,
            originY: offsetRef.current.y
        }
    }, [beginPinch])

    const handlePointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
        if (!activePointersRef.current.has(event.pointerId)) return
        activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
        const press = backdropPressRef.current
        if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > BACKDROP_CLICK_MAX_MOVEMENT) {
            backdropPressRef.current = null
        }

        if (activePointersRef.current.size >= 2 && pinchRef.current) {
            const pointers = Array.from(activePointersRef.current.values())
            const [first, second] = pointers
            const distance = getPointDistance(first, second)
            const center = getPointCenter(first, second)
            const pinch = pinchRef.current
            const nextScale = pinch.startDistance > 0
                ? clampImageScale(pinch.startScale * (distance / pinch.startDistance))
                : pinch.startScale

            updateScale(nextScale)
            updateOffset({
                x: pinch.origin.x + center.x - pinch.startCenter.x,
                y: pinch.origin.y + center.y - pinch.startCenter.y
            })
            return
        }

        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        updateOffset({
            x: drag.originX + event.clientX - drag.startX,
            y: drag.originY + event.clientY - drag.startY
        })
    }, [updateOffset, updateScale])

    const handlePointerUp = useCallback((event: PointerEvent<HTMLDivElement>) => {
        const backdropPress = backdropPressRef.current
        const moved = backdropPress
            ? Math.hypot(event.clientX - backdropPress.x, event.clientY - backdropPress.y)
            : Number.POSITIVE_INFINITY
        const shouldCloseFromBackdrop = event.type === 'pointerup'
            && backdropPress?.pointerId === event.pointerId
            && event.target === event.currentTarget
            && activePointersRef.current.size === 1
            && moved <= BACKDROP_CLICK_MAX_MOVEMENT

        activePointersRef.current.delete(event.pointerId)
        if (backdropPress?.pointerId === event.pointerId) {
            backdropPressRef.current = null
        }
        if (dragRef.current?.pointerId === event.pointerId) {
            dragRef.current = null
        }
        pinchRef.current = null

        const remainingPointer = activePointersRef.current.entries().next().value as [number, ImagePoint] | undefined
        if (remainingPointer) {
            dragRef.current = {
                pointerId: remainingPointer[0],
                startX: remainingPointer[1].x,
                startY: remainingPointer[1].y,
                originX: offsetRef.current.x,
                originY: offsetRef.current.y
            }
        }
        if (shouldCloseFromBackdrop) {
            closeViewer()
        }
    }, [closeViewer])

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            // Modified keys belong to the browser, such as Ctrl/Cmd +/-/0 page zoom.
            if (event.ctrlKey || event.metaKey) return
            if (event.key === 'Escape') {
                closeViewer()
            }
            if (event.key === '0') {
                resetView()
            }
            if (event.key === '+' || event.key === '=') {
                zoomBy(IMAGE_SCALE_STEP)
            }
            if (event.key === '-') {
                zoomBy(-IMAGE_SCALE_STEP)
            }
            if (event.key === 'ArrowLeft' && previewIndex > 0) {
                showPreview(previewIndex - 1)
            }
            if (event.key === 'ArrowRight' && previewIndex < previewImages.length - 1) {
                showPreview(previewIndex + 1)
            }
        }

        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [closeViewer, previewImages.length, previewIndex, resetView, showPreview, zoomBy])

    const activePreview = previewImages[previewIndex]
    if (!activePreview?.src) return null
    const activeImageDimensions = imageDimensions?.src === activePreview.src ? imageDimensions : null
    const activeImageFileSize = formatFileSize(activePreview.fileSize)
    const imageMetadata = [
        activeImageDimensions ? `${activeImageDimensions.width} × ${activeImageDimensions.height} px` : null,
        activeImageFileSize
    ].filter(Boolean).join(' · ')
    const hasMultiplePreviews = previewImages.length > 1

    return (
        <Dialog.Root open onOpenChange={open => { if (!open) props.onClose() }}>
            <Dialog.Portal>
                <Dialog.Content
                    className="pointer-events-auto fixed inset-0 z-[60] flex flex-col bg-black/90 text-white"
                    data-hapi-nested-scroll="true"
                    onOpenAutoFocus={event => {
                        event.preventDefault()
                        closeRef.current?.focus()
                    }}
                    onCloseAutoFocus={event => {
                        event.preventDefault()
                        props.selection.trigger.focus()
                    }}
                    onClick={stopEvent}
                    onWheel={stopEvent}
                    onPointerDown={stopEvent}
                    onPointerMove={stopEvent}
                    onPointerUp={stopEvent}
                    onTouchStart={stopEvent}
                    onTouchMove={stopEvent}
                    onTouchEnd={stopEvent}
                    aria-label={activePreview.label}
                    aria-describedby={undefined}
                >
                    <Dialog.Title className="sr-only">{activePreview.label}</Dialog.Title>
                    <div className="flex shrink-0 items-center gap-2 border-b border-white/10 bg-black/50 px-3 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] max-sm:gap-1">
                        <button
                            type="button"
                            ref={closeRef}
                            onClick={closeViewer}
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded bg-white/10 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-white max-sm:order-1 sm:h-8 sm:w-8"
                            title="Close"
                        >
                            <CloseIcon className="h-4 w-4" />
                        </button>
                        <div
                            data-image-preview-info="desktop"
                            className="flex min-w-0 flex-1 items-center gap-2 text-sm max-sm:hidden"
                        >
                            <span className="min-w-0 truncate font-medium">{activePreview.fileName}</span>
                            {imageMetadata ? (
                                <span className="shrink-0 whitespace-nowrap text-sm text-white/60">
                                    {imageMetadata}
                                </span>
                            ) : null}
                        </div>
                        <div
                            data-image-preview-controls=""
                            className="order-0 ml-auto flex shrink-0 items-center gap-2 max-sm:order-2 max-sm:gap-1"
                        >
                            <button
                                type="button"
                                onClick={() => zoomBy(-IMAGE_SCALE_STEP)}
                                className="flex h-8 w-8 items-center justify-center rounded bg-white/10 hover:bg-white/20 disabled:opacity-40"
                                disabled={scale <= MIN_IMAGE_SCALE}
                                title="Zoom out"
                            >
                                <MinusIcon className="h-4 w-4" />
                            </button>
                            <button
                                type="button"
                                onClick={resetView}
                                className="flex h-8 items-center justify-center rounded bg-white/10 px-3 text-sm hover:bg-white/20"
                                title="Reset zoom"
                            >
                                {Math.round(scale * 100)}%
                            </button>
                            <button
                                type="button"
                                onClick={() => zoomBy(IMAGE_SCALE_STEP)}
                                className="flex h-8 w-8 items-center justify-center rounded bg-white/10 hover:bg-white/20 disabled:opacity-40"
                                disabled={scale >= MAX_IMAGE_SCALE}
                                title="Zoom in"
                            >
                                <PlusIcon className="h-4 w-4" />
                            </button>
                            {hasMultiplePreviews ? (
                                <>
                                    <span aria-live="polite" aria-atomic="true" className="min-w-10 text-center text-xs tabular-nums text-white/70">
                                        {previewIndex + 1} / {previewImages.length}
                                    </span>
                                </>
                            ) : null}
                        </div>
                    </div>
                    <div
                        className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden active:cursor-grabbing"
                        ref={attachWheelHandler}
                        data-wheel-zoom
                        onPointerDown={handlePointerDown}
                        onPointerMove={handlePointerMove}
                        onPointerUp={handlePointerUp}
                        onPointerCancel={handlePointerUp}
                        onDoubleClick={resetView}
                    >
                        {hasMultiplePreviews ? ([
                            { label: 'Previous image', index: previewIndex - 1, disabled: previewIndex === 0, side: 'left-2', Icon: ArrowLeftIcon },
                            { label: 'Next image', index: previewIndex + 1, disabled: previewIndex === previewImages.length - 1, side: 'right-2', Icon: ArrowRightIcon }
                        ] as const).map(({ label, index, disabled, side, Icon }) => (
                            <button
                                key={label}
                                type="button"
                                aria-label={label}
                                title={label}
                                disabled={disabled}
                                onPointerDown={stopEvent}
                                onPointerUp={stopEvent}
                                onDoubleClick={stopEvent}
                                onClick={() => showPreview(index)}
                                className={`absolute ${side} top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/25 text-white hover:bg-white/40 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40`}
                            >
                                <Icon className="h-5 w-5" />
                            </button>
                        )) : null}
                        <img
                            src={activePreview.src}
                            alt={activePreview.label}
                            referrerPolicy={activePreview.referrerPolicy}
                            draggable={false}
                            onLoad={(event) => {
                                const { naturalWidth, naturalHeight } = event.currentTarget
                                if (naturalWidth > 0 && naturalHeight > 0) {
                                    setImageDimensions({
                                        src: activePreview.src,
                                        width: naturalWidth,
                                        height: naturalHeight
                                    })
                                }
                            }}
                            className="absolute left-1/2 top-1/2 max-h-full max-w-full select-none object-contain"
                            style={{
                                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px)) scale(${scale})`,
                                transformOrigin: 'center center'
                            }}
                        />
                    </div>
                    <div
                        data-image-preview-info="mobile"
                        className="hidden min-w-0 shrink-0 items-center gap-2 border-t border-white/10 bg-black/50 px-3 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] pt-2 text-sm max-sm:flex max-sm:gap-1"
                    >
                        <span className="min-w-0 flex-1 truncate font-medium">{activePreview.fileName}</span>
                        {imageMetadata ? (
                            <span className="shrink-0 whitespace-nowrap text-sm text-white/60">
                                {imageMetadata}
                            </span>
                        ) : null}
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    )
}
