import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslation } from '@/lib/use-translation'
import { AgentFlavorIcon } from '@/components/AgentFlavorIcon'
import { CheckIcon, CopyIcon, DownloadIcon, FullscreenExitIcon, FullscreenIcon } from '@/components/icons'
import { ZoomableLightbox } from '@/components/ZoomableLightbox'
import { safeCopyToClipboard } from '@/lib/clipboard'
import type { ShareTurnMetadataItem } from '@/lib/shareTurnMetadata'
import { cn } from '@/lib/utils'

type ShareTurnDialogProps = {
    isOpen: boolean
    title: string
    metadataItems: ShareTurnMetadataItem[]
    sourceSnapshots: Array<{
        html: string
        text: string
        role?: 'user' | 'assistant'
    }>
    sourceContentWidth?: number | null
    getMessageImageBlob?: (reference: string, signal: AbortSignal) => Promise<Blob>
    getGeneratedMediaBlob?: (imageId: string) => Promise<Blob>
    onClose: () => void
}

type ShareTurnSnapshot = ShareTurnDialogProps['sourceSnapshots'][number]
type PreparedShareImage = { blob: Blob; layoutWidth: number }

const SHARE_EXPORT_WIDTH = 960
const SHARE_EXPORT_HORIZONTAL_PADDING = 40
const SHARE_EXPORT_SCALE = 2
const MAX_EXPORT_PIXELS = 24_000_000
const SHARE_HIDDEN_CONTENT_SELECTOR = '[data-hapi-share-exclude="true"], .aui-reasoning-group'
const SHARE_FULLSCREEN_STORAGE_KEY = 'hapi-share-preview-fullscreen'
const SHARE_FULLSCREEN_VIEWPORT_HEIGHT = 'var(--tg-viewport-stable-height, var(--app-viewport-height, 100dvh))'

function readShareFullscreenPreference(): boolean {
    try {
        return window.localStorage.getItem(SHARE_FULLSCREEN_STORAGE_KEY) === 'true'
    } catch {
        return false
    }
}

function writeShareFullscreenPreference(value: boolean): void {
    try {
        window.localStorage.setItem(SHARE_FULLSCREEN_STORAGE_KEY, String(value))
    } catch {
        // Fullscreen still works when browser storage is unavailable.
    }
}

function nextFrame(): Promise<void> {
    return new Promise((resolve) => {
        window.requestAnimationFrame(() => resolve())
    })
}

function stripCaptureOnlyControls(root: HTMLElement): void {
    // The shared image has no Show more button, so include the whole prompt.
    for (const element of Array.from(root.querySelectorAll('[data-hapi-collapsible="true"]'))) {
        element.classList.remove('max-h-60', 'overflow-hidden')
    }
    for (const element of Array.from(root.querySelectorAll(SHARE_HIDDEN_CONTENT_SELECTOR))) {
        if (!(element instanceof HTMLElement) || !root.contains(element)) continue

        let previous = element.previousElementSibling
        while (previous?.matches(SHARE_HIDDEN_CONTENT_SELECTOR)) previous = previous.previousElementSibling
        let next = element.nextElementSibling
        while (next?.matches(SHARE_HIDDEN_CONTENT_SELECTOR)) next = next.nextElementSibling

        const separatesVisibleContent = previous != null
            && next != null
            && !previous.matches('.hapi-share-hidden-content-spacer')
        if (separatesVisibleContent) {
            const spacer = document.createElement('div')
            spacer.className = 'hapi-share-hidden-content-spacer'
            spacer.setAttribute('aria-hidden', 'true')
            element.replaceWith(spacer)
        } else {
            element.remove()
        }
    }
    for (const element of Array.from(root.querySelectorAll('.happy-message-actions, .happy-message-actions-first-line, [data-hapi-share-action="true"], button[aria-expanded], input, textarea, select'))) {
        element.remove()
    }
    for (const anchor of Array.from(root.querySelectorAll('a'))) {
        anchor.removeAttribute('href')
        anchor.removeAttribute('target')
        anchor.removeAttribute('rel')
        if (anchor.matches('[data-hapi-generated-media-download="true"]')) {
            anchor.classList.add('cursor-pointer')
            anchor.setAttribute('role', 'button')
            anchor.setAttribute('tabindex', '0')
        }
    }
    for (const element of Array.from(root.querySelectorAll('[role="button"], [contenteditable="true"]'))) {
        const isGeneratedMediaAction = element.tagName.toLowerCase() === 'a'
            && element.matches('[data-hapi-generated-media-download="true"]')
        if (element.tagName.toLowerCase() !== 'a') {
            element.removeAttribute('role')
        }
        element.removeAttribute('contenteditable')
        if (!isGeneratedMediaAction) element.removeAttribute('tabindex')
    }
}

function stripExportControls(root: HTMLElement): void {
    for (const element of Array.from(root.querySelectorAll('[data-hapi-share-export-exclude="true"]'))) {
        element.remove()
    }
    for (const imageButton of Array.from(root.querySelectorAll('button:has(img)'))) {
        imageButton.removeAttribute('title')
        imageButton.removeAttribute('aria-label')
        imageButton.setAttribute('tabindex', '-1')
    }
}

function getPreviewCodeBody(control: HTMLElement): HTMLElement | null {
    const block = control.closest<HTMLElement>('[data-hapi-code-block="true"]')
    if (block) return block.querySelector<HTMLElement>('[data-hapi-code-body="true"]')
    const header = control.closest<HTMLElement>('[data-hapi-code-header="true"]')
    const footer = control.closest<HTMLElement>('[data-hapi-code-footer="true"]')
    const body = header?.nextElementSibling ?? footer?.previousElementSibling
    return body instanceof HTMLElement && body.matches('[data-hapi-code-body="true"]') ? body : null
}

function getGeneratedMediaFileName(media: HTMLElement): string {
    return media.dataset.hapiGeneratedMediaFileName
        || media.querySelector<HTMLElement>('[data-hapi-generated-media-download="true"]')?.getAttribute('download')
        || 'generated-file'
}

function revokePreviewMediaUrls(urls: Set<string>): void {
    for (const url of urls) URL.revokeObjectURL(url)
    urls.clear()
}

function replaceGeneratedMediaPrepareAction(action: HTMLElement, media: HTMLElement, url: string): void {
    const link = document.createElement('a')
    for (const attribute of Array.from(action.attributes)) {
        if (attribute.name === 'type' || attribute.name === 'disabled' || attribute.name === 'aria-busy') continue
        link.setAttribute(attribute.name, attribute.value)
    }
    link.href = url
    link.download = getGeneratedMediaFileName(media)
    link.dataset.hapiGeneratedMediaDownload = 'true'
    link.dataset.hapiGeneratedMediaLoaded = 'true'
    link.innerHTML = action.innerHTML
    const label = link.querySelector<HTMLElement>('span')
    if (label) {
        label.textContent = `Download ${link.download}`
    } else {
        link.textContent = `Download ${link.download}`
    }
    action.replaceWith(link)
}

function setPreviewCodeWrap(control: HTMLElement, enabled: boolean): void {
    const body = getPreviewCodeBody(control)
    const grid = body?.querySelector<HTMLElement>('[data-hapi-code-grid="true"]')
    if (!body || !grid) return

    body.classList.toggle('overflow-x-auto', !enabled)
    grid.classList.toggle('w-full', enabled)
    grid.classList.toggle('w-max', !enabled)
    grid.classList.toggle('min-w-full', !enabled)
    grid.style.gridTemplateColumns = enabled
        ? grid.style.gridTemplateColumns.replace(/max-content\s*$/, 'minmax(0, 1fr)')
        : grid.style.gridTemplateColumns.replace(/minmax\(0,\s*1fr\)\s*$/, 'max-content')
    grid.style.whiteSpace = enabled ? 'pre-wrap' : 'pre'
    grid.style.wordBreak = enabled ? 'break-word' : ''
    for (const cell of Array.from(grid.querySelectorAll<HTMLElement>('[data-code-cell]'))) {
        cell.style.whiteSpace = enabled ? 'pre-wrap' : 'pre'
        cell.style.wordBreak = enabled ? 'break-word' : ''
    }
}

function formatShareTimestamp(date = new Date()): string {
    const pad = (value: number) => String(value).padStart(2, '0')
    return [
        date.getFullYear(),
        pad(date.getMonth() + 1),
        pad(date.getDate()),
        pad(date.getHours()),
        pad(date.getMinutes()),
        pad(date.getSeconds())
    ].join('')
}

function sanitizeShareFileNamePart(title: string): string {
    const withoutControlCharacters = Array.from(title.normalize('NFKC'))
        .filter((character) => {
            const codePoint = character.codePointAt(0) ?? 0
            return codePoint >= 32 && codePoint !== 127
        })
        .join('')
    const sanitized = withoutControlCharacters
        .replace(/[<>:"/\\|?*]+/g, '-')
        .replace(/\s+/g, ' ')
        .replace(/-+/g, '-')
        .replace(/^[ .-]+|[ .-]+$/g, '')
        .trim()
    return Array.from(sanitized || 'Shared turn').slice(0, 80).join('').trim()
}

function getShareFileName(title: string): string {
    return `HAPI-${sanitizeShareFileNamePart(title)}-${formatShareTimestamp()}.png`
}

function prepareExportElement(element: HTMLElement, exportWidth: number): HTMLElement {
    const captureElement = element.cloneNode(true)
    if (!(captureElement instanceof HTMLElement)) {
        throw new Error('Failed to prepare shared image')
    }

    for (const code of Array.from(captureElement.querySelectorAll<HTMLElement>('code'))) {
        if (code.closest('pre')) continue
        const textWrapper = document.createElement('span')
        textWrapper.dataset.hapiInlineCodeText = 'true'
        while (code.firstChild) textWrapper.appendChild(code.firstChild)
        code.appendChild(textWrapper)
    }

    const elementStyle = getComputedStyle(element)
    const backgroundColor = elementStyle.backgroundColor && elementStyle.backgroundColor !== 'rgba(0, 0, 0, 0)'
        ? elementStyle.backgroundColor
        : (getComputedStyle(document.documentElement).getPropertyValue('--app-bg').trim() || '#ffffff')
    const color = elementStyle.color || getComputedStyle(document.documentElement).getPropertyValue('--app-fg').trim() || '#111827'

    captureElement.classList.add('hapi-share-export-root')
    stripExportControls(captureElement)
    captureElement.style.cssText += [
        'position:absolute',
        'left:0',
        'top:0',
        'z-index:-1',
        `width:${exportWidth}px`,
        `max-width:${exportWidth}px`,
        'box-sizing:border-box',
        'transform:none',
        'zoom:1',
        'pointer-events:none',
        'overflow:visible',
        '-webkit-text-size-adjust:100%',
        'text-size-adjust:100%',
        `background:${backgroundColor}`,
        `color:${color}`
    ].join(';')

    const style = document.createElement('style')
    style.textContent = `
        .hapi-share-export-root {
            background: ${backgroundColor} !important;
            color: ${color} !important;
            box-sizing: border-box !important;
            -webkit-text-size-adjust: 100% !important;
            text-size-adjust: 100% !important;
        }
        .hapi-share-export-root [data-hapi-share-exclude="true"],
        .hapi-share-export-root .aui-reasoning-group,
        .hapi-share-export-root button[aria-expanded],
        .hapi-share-export-root [data-hapi-share-export-exclude="true"] {
            display: none !important;
        }
        .hapi-share-export-root,
        .hapi-share-export-root * {
            /* html2canvas-pro renders non-zero letter spacing one grapheme at
               a time and switches CJK glyphs to an ideographic baseline.
               Mixed CJK/Latin text then no longer shares the browser's single
               shaped baseline. Zero spacing keeps each text run intact. */
            letter-spacing: 0 !important;
        }
        .hapi-share-export-root .katex,
        .hapi-share-export-root .katex * {
            letter-spacing: normal !important;
        }
        .hapi-share-export-root .katex {
            line-height: 1.2 !important;
        }
        .hapi-share-export-root :not(pre) > code {
            position: relative !important;
            /* html2canvas-pro paints an inline element's background using its
               full inherited line box. Collapse the code element's own line
               box to its em square so the existing block padding produces the
               same pill height as the browser for both message roles. */
            line-height: 1em !important;
        }
        .hapi-share-export-root [data-hapi-inline-code-text="true"] {
            /* Move only the monospace glyphs. Keep the inline-code border and
               background in the same position as the browser layout. */
            position: relative !important;
            top: -1px !important;
        }
        .hapi-share-export-root .sr-only {
            display: none !important;
        }
        .hapi-share-export-root .hapi-share-hidden-content-spacer {
            display: block !important;
            height: 0.75rem !important;
        }
        .hapi-share-export-root [data-hapi-code-body="true"] {
            scrollbar-width: none !important;
        }
        .hapi-share-export-root [data-hapi-code-body="true"]::-webkit-scrollbar {
            display: none !important;
        }
        .hapi-share-export-root .aui-md-table-wrapper {
            scrollbar-width: none !important;
        }
        .hapi-share-export-root .aui-md-table-wrapper::-webkit-scrollbar {
            display: none !important;
        }
    `
    captureElement.prepend(style)
    return captureElement
}

function waitForFrameLoad(frame: HTMLIFrameElement): Promise<void> {
    return new Promise((resolve) => {
        if (frame.contentDocument?.readyState === 'complete') {
            resolve()
            return
        }
        frame.addEventListener('load', () => resolve(), { once: true })
        window.setTimeout(() => resolve(), 1000)
    })
}

function waitForStyleSheets(document: Document): Promise<void> {
    const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))
    return Promise.all(links.map((link) => {
        if (link.sheet) return Promise.resolve()
        return new Promise<void>((resolve) => {
            link.addEventListener('load', () => resolve(), { once: true })
            link.addEventListener('error', () => resolve(), { once: true })
            window.setTimeout(() => resolve(), 2500)
        })
    })).then(() => undefined)
}

const KATEX_FONT_FAMILIES = [
    'KaTeX_Main',
    'KaTeX_Math',
    'KaTeX_AMS',
    'KaTeX_Caligraphic',
    'KaTeX_Fraktur',
    'KaTeX_SansSerif',
    'KaTeX_Script',
    'KaTeX_Size1',
    'KaTeX_Size2',
    'KaTeX_Size3',
    'KaTeX_Size4',
    'KaTeX_Typewriter',
] as const

const loadedKaTeXFonts = new WeakMap<Document, Map<string, Promise<FontFace[]>>>()

export function getKaTeXFontRequests(root: HTMLElement): string[] {
    const requests = new Set<string>()
    const elements = [
        ...(root.matches('.katex') ? [root] : []),
        ...Array.from(root.querySelectorAll<HTMLElement>('.katex, .katex *')),
    ]
    const getStyle = root.ownerDocument.defaultView?.getComputedStyle.bind(root.ownerDocument.defaultView)

    for (const element of elements) {
        const style = getStyle?.(element)
        if (!style) continue
        const family = style.fontFamily
            .split(',')
            .map((value) => value.trim().replace(/^['"]|['"]$/g, ''))
            .find((value): value is (typeof KATEX_FONT_FAMILIES)[number] => (
                KATEX_FONT_FAMILIES.includes(value as (typeof KATEX_FONT_FAMILIES)[number])
            ))
        if (!family) continue

        const fontStyle = style.fontStyle === 'italic' ? 'italic' : 'normal'
        const numericWeight = Number.parseInt(style.fontWeight, 10)
        const fontWeight = style.fontWeight === 'bold' || numericWeight >= 600 ? 'bold' : 'normal'
        const stylePrefix = fontStyle === 'italic' ? 'italic ' : ''
        const weightPrefix = fontWeight === 'bold' ? 'bold ' : ''
        requests.add(`${stylePrefix}${weightPrefix}16px "${family}"`)
    }

    return requests.size > 0 ? [...requests] : ['16px "KaTeX_Main"']
}

function loadKaTeXFont(document: Document, request: string): Promise<FontFace[]> {
    let documentFonts = loadedKaTeXFonts.get(document)
    if (!documentFonts) {
        documentFonts = new Map()
        loadedKaTeXFonts.set(document, documentFonts)
    }

    const existing = documentFonts.get(request)
    if (existing) return existing

    const loading = document.fonts.load(request).catch(() => {
        documentFonts?.delete(request)
        return []
    })
    documentFonts.set(request, loading)
    return loading
}

async function waitForKaTeXFonts(root: HTMLElement): Promise<void> {
    const ownerDocument = root.ownerDocument
    if (!ownerDocument.fonts) return

    // Loading every KaTeX family/style combination makes each export wait for
    // fonts that are not present in the captured formula. The computed styles
    // identify the small subset actually used by this turn.
    const fontRequests = getKaTeXFontRequests(root)
    await Promise.all(fontRequests.map((request) => loadKaTeXFont(ownerDocument, request)))
}

function createTextFallback(snapshot: ShareTurnSnapshot): HTMLDivElement {
    const fallback = document.createElement('div')
    fallback.className = snapshot.role === 'user'
        ? 'happy-user-bubble happy-chat-text ml-auto w-fit min-w-0 max-w-[92%] whitespace-pre-wrap break-words rounded-2xl bg-[var(--app-chat-user-surface-bg)] px-4 py-2.5 text-[var(--app-chat-user-fg)] shadow-none'
        : 'whitespace-pre-wrap break-words rounded-2xl border border-[var(--app-border)] px-4 py-2.5 text-sm leading-6 text-[var(--app-fg)]'
    if (snapshot.role) fallback.dataset.hapiMessageRole = snapshot.role
    fallback.textContent = snapshot.text
    return fallback
}

function resolveCssUrls(cssText: string, styleSheetUrl: string | null, fallbackBaseUrl: string): string {
    const baseUrl = styleSheetUrl ?? fallbackBaseUrl
    if (!baseUrl) return cssText
    return cssText.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (match, quote: string, rawUrl: string) => {
        const url = rawUrl.trim()
        if (!url || /^(?:data:|blob:|#|[a-z][a-z\d+.-]*:|\/\/)/i.test(url)) return match
        try {
            return `url(${quote}${new URL(url, baseUrl).href}${quote})`
        } catch {
            return match
        }
    })
}

function copyLoadedStyleSheets(source: Document, target: Document): void {
    const copiedOwners = new Set<Node>()
    const styleSheets = [
        ...Array.from(source.styleSheets),
        ...Array.from(source.adoptedStyleSheets ?? [])
    ]

    for (const sheet of styleSheets) {
        if (sheet.disabled) continue
        try {
            const cssText = resolveCssUrls(
                Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n'),
                sheet.href,
                source.baseURI
            )
            if (!cssText) continue
            const style = target.createElement('style')
            style.dataset.hapiShareStyles = 'inlined'
            style.textContent = cssText
            target.head.appendChild(style)
            if (sheet.ownerNode) copiedOwners.add(sheet.ownerNode)
        } catch {
            // Cross-origin sheets cannot expose cssRules. Clone their owner as a
            // network fallback; same-origin app CSS always takes the inline path.
        }
    }
    for (const node of Array.from(source.head.querySelectorAll('link[rel="stylesheet"], style'))) {
        if (copiedOwners.has(node)) continue
        const clone = node.cloneNode(true)
        if (clone instanceof HTMLLinkElement && node instanceof HTMLLinkElement) {
            clone.href = node.href
            clone.crossOrigin = node.crossOrigin
        }
        target.head.appendChild(clone)
    }
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
            if (typeof reader.result === 'string') {
                resolve(reader.result)
                return
            }
            reject(new Error('Failed to inline shared image'))
        }
        reader.onerror = () => reject(reader.error ?? new Error('Failed to inline shared image'))
        reader.readAsDataURL(blob)
    })
}

/**
 * html2canvas-pro's foreign-object renderer omits blob-backed images even
 * after they load. Keep that renderer for KaTeX and wrapped inline code, but
 * inline the image bytes in the export clone first.
 */
export async function inlineBlobImageSources(root: HTMLElement): Promise<void> {
    const dataUrls = new Map<string, Promise<string>>()
    const images = Array.from(root.querySelectorAll<HTMLImageElement>('img'))

    await Promise.all(images.map(async (image) => {
        const source = image.currentSrc || image.src
        if (!/^blob:/i.test(source)) return

        let dataUrl = dataUrls.get(source)
        if (!dataUrl) {
            dataUrl = fetch(source)
                .then((response) => {
                    if (!response.ok) throw new Error(`Failed to inline shared image: ${response.status}`)
                    return response.blob()
                })
                .then(readBlobAsDataUrl)
            dataUrls.set(source, dataUrl)
        }

        try {
            image.removeAttribute('srcset')
            image.removeAttribute('sizes')
            image.src = await dataUrl
        } catch {
            // Keep the original source so the normal image fallback still applies.
        }
    }))
}
async function waitForImages(root: HTMLElement): Promise<void> {
    const images = Array.from(root.querySelectorAll('img'))
    await Promise.all(images.map(async (image) => {
        if (image.complete && image.naturalWidth > 0) return
        try {
            if ('decode' in image) {
                await image.decode()
                return
            }
        } catch {
            // Fall through to load/error listeners.
        }
        await new Promise<void>((resolve) => {
            image.addEventListener('load', () => resolve(), { once: true })
            image.addEventListener('error', () => resolve(), { once: true })
            window.setTimeout(() => resolve(), 15000)
        })
    }))
}

async function waitForExportReady(root: HTMLElement): Promise<void> {
    const ownerDocument = root.ownerDocument
    await waitForStyleSheets(ownerDocument)
    if (root.querySelector('.katex')) {
        await waitForKaTeXFonts(root)
    } else if (ownerDocument.fonts) {
        await ownerDocument.fonts.ready.catch(() => undefined)
    }
    await waitForImages(root)
    await nextFrame()
    await nextFrame()
}

async function renderSharePng(
    element: HTMLElement,
    exportWidth: number
): Promise<PreparedShareImage> {
    const captureElement = prepareExportElement(element, exportWidth)
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.style.cssText = [
        'position:fixed',
        'left:-10000px',
        'top:0',
        `width:${exportWidth}px`,
        'height:1000px',
        'border:0',
        'opacity:0',
        'pointer-events:none'
    ].join(';')

    document.body.appendChild(frame)
    const frameDocument = frame.contentDocument
    if (!frameDocument) {
        frame.remove()
        throw new Error('Failed to prepare shared image')
    }
    frameDocument.open()
    frameDocument.write('<!doctype html><html><head></head><body></body></html>')
    frameDocument.close()
    await waitForFrameLoad(frame)
    frameDocument.documentElement.className = document.documentElement.className
    frameDocument.documentElement.setAttribute('style', document.documentElement.getAttribute('style') ?? '')
    for (const attr of Array.from(document.documentElement.attributes)) {
        if (attr.name === 'class' || attr.name === 'style') continue
        frameDocument.documentElement.setAttribute(attr.name, attr.value)
    }
    frameDocument.body.className = document.body.className
    frameDocument.body.setAttribute('style', [
        document.body.getAttribute('style') ?? '',
        'margin:0',
        `width:${exportWidth}px`,
        'min-height:1000px',
        'overflow:visible',
        'background:transparent'
    ].join(';'))

    const base = frameDocument.createElement('base')
    base.href = document.baseURI
    frameDocument.head.appendChild(base)

    copyLoadedStyleSheets(document, frameDocument)

    captureElement.style.position = 'static'
    captureElement.style.left = 'auto'
    captureElement.style.top = 'auto'
    captureElement.style.zIndex = 'auto'
    frameDocument.body.appendChild(captureElement)
    let canvas: HTMLCanvasElement
    let captureWidth: number
    try {
        await inlineBlobImageSources(captureElement)
        await waitForExportReady(captureElement)
        // A PNG cannot scroll. Give wide tables room for the remaining
        // columns and remeasure once in case the wider frame changes CSS breakpoints.
        const tableWrappers = Array.from(captureElement.querySelectorAll('.aui-md-table-wrapper'))
        let layoutWidth = exportWidth
        for (let pass = 0; pass < 2; pass += 1) {
            const overflow = tableWrappers.reduce(
                (maxOverflow, wrapper) => Math.max(maxOverflow, wrapper.scrollWidth - wrapper.clientWidth),
                0
            )
            if (overflow === 0) break

            layoutWidth += overflow
            const width = `${layoutWidth}px`
            frame.style.width = width
            frameDocument.body.style.width = width
            captureElement.style.width = width
            captureElement.style.maxWidth = width
        }
        captureWidth = captureElement.scrollWidth
        const captureHeight = captureElement.scrollHeight
        const maxScale = Math.sqrt(MAX_EXPORT_PIXELS / Math.max(1, captureWidth * captureHeight))
        const scale = Math.min(SHARE_EXPORT_SCALE, maxScale)
        const backgroundColor = getComputedStyle(captureElement).backgroundColor || '#ffffff'
        const containsKaTeX = captureElement.querySelector('.katex') !== null
        const containsInlineCode = Array.from(captureElement.querySelectorAll('code'))
            .some((code) => !code.closest('pre'))
        const { default: html2canvas } = await import('html2canvas-pro')
        canvas = await html2canvas(captureElement, {
            backgroundColor,
            // KaTeX relies on browser font metrics and nested CSS positioning,
            // while wrapped inline code needs browser fragment painting instead
            // of one bounding rectangle in html2canvas-pro's canvas renderer.
            foreignObjectRendering: containsKaTeX || containsInlineCode,
            imageTimeout: 15000,
            logging: false,
            removeContainer: true,
            scale,
            useCORS: true,
            width: captureWidth,
            height: captureHeight,
            windowWidth: Math.max(exportWidth, captureWidth),
            windowHeight: Math.max(document.documentElement.clientHeight, captureHeight),
        })
    } finally {
        frame.remove()
    }

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('Failed to encode shared image')
    return { blob, layoutWidth: captureWidth }
}

async function copyImageBlob(blob: Blob): Promise<void> {
    const ClipboardItemCtor = window.ClipboardItem
    if (!navigator.clipboard?.write || !ClipboardItemCtor) {
        throw new Error('Image clipboard is not supported in this browser')
    }
    await navigator.clipboard.write([
        new ClipboardItemCtor({ [blob.type]: blob })
    ])
}

function downloadBlob(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function ShareTurnDialog(props: ShareTurnDialogProps) {
    const { t } = useTranslation()
    const copyUnavailableId = useId()
    const previewViewportRef = useRef<HTMLDivElement | null>(null)
    const captureRef = useRef<HTMLDivElement | null>(null)
    const bodyRef = useRef<HTMLDivElement | null>(null)
    const previewMediaUrlsRef = useRef<Set<string>>(new Set())
    const [busy, setBusy] = useState<'copy' | 'download' | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [copied, setCopied] = useState(false)
    const [restoreTick, setRestoreTick] = useState(0)
    const [ready, setReady] = useState(false)
    const [preparedImage, setPreparedImage] = useState<PreparedShareImage | null>(null)
    const [previewRevision, setPreviewRevision] = useState(0)
    const [canHideUserPrompt, setCanHideUserPrompt] = useState(false)
    const [hideUserPrompt, setHideUserPrompt] = useState(true)
    const [isFullScreen, setIsFullScreen] = useState(readShareFullscreenPreference)
    const [previewImage, setPreviewImage] = useState<{
        src: string
        label: string
        naturalWidth: number
        naturalHeight: number
    } | null>(null)
    const shareTitle = canHideUserPrompt && hideUserPrompt ? t('shareTurn.answerTitle') : props.title
    const generatedLabel = t('shareTurn.generated')
    // Chat updates can recreate the metadata array without changing the preview.
    const metadataKey = JSON.stringify(props.metadataItems)
    const canCopyImage = typeof navigator.clipboard?.write === 'function' && typeof window.ClipboardItem === 'function'
    const usesCoarsePrimaryPointer = window.matchMedia('(pointer: coarse)').matches
    const sourceWidth = props.sourceContentWidth ?? 0
    const exportWidth = sourceWidth > 0 && window.matchMedia('(min-width: 640px)').matches && !usesCoarsePrimaryPointer
        ? Math.min(1240, Math.max(480, Math.ceil(sourceWidth + SHARE_EXPORT_HORIZONTAL_PADDING)))
        : SHARE_EXPORT_WIDTH
    const previewWidth = preparedImage?.layoutWidth || exportWidth

    useLayoutEffect(() => {
        revokePreviewMediaUrls(previewMediaUrlsRef.current)
        setReady(false)
        if (!props.isOpen) {
            setHideUserPrompt(true)
            setCanHideUserPrompt(false)
            return undefined
        }
        const body = bodyRef.current
        if (!body) {
            const frame = window.requestAnimationFrame(() => {
                setRestoreTick((tick) => tick + 1)
            })
            return () => window.cancelAnimationFrame(frame)
        }
        const nodes: { element: HTMLElement; role: string | undefined }[] = []
        let hasUser = false
        let hasAssistant = false
        for (const snapshot of props.sourceSnapshots) {
            const template = document.createElement('template')
            if (snapshot.html.trim()) {
                template.innerHTML = snapshot.html
            } else if (snapshot.text.trim()) {
                template.content.appendChild(createTextFallback(snapshot))
            }
            for (const node of Array.from(template.content.children)) {
                if (!(node instanceof HTMLElement)) continue
                node.removeAttribute('id')
                node.classList.remove('scroll-mt-4')
                if (node.matches('[data-hapi-share-exclude="true"]')) continue
                stripCaptureOnlyControls(node)
                if ((node.innerText || node.textContent || '').trim().length === 0 && node.querySelector('img, video, canvas, svg') == null) continue
                const role = snapshot.role ?? node.dataset.hapiMessageRole
                if (role === 'user') hasUser = true
                if (role === 'assistant') hasAssistant = true
                nodes.push({ element: node, role })
            }
        }
        const canHide = hasUser && hasAssistant
        const visibleNodes = hideUserPrompt && canHide ? nodes.filter(({ role }) => role === 'assistant') : nodes
        body.replaceChildren(...visibleNodes.map(({ element }) => element))
        setCanHideUserPrompt(canHide)
        const loadImage = props.getMessageImageBlob
        const placeholders = Array.from(body.querySelectorAll<HTMLButtonElement>('button[data-hapi-message-image]'))
        if (!loadImage || placeholders.length === 0) {
            setReady(true)
            return undefined
        }

        const abort = new AbortController()
        void Promise.all(placeholders.map(async (button) => {
            const reference = button.dataset.hapiMessageImage
            if (!reference) return
            try {
                const blob = await loadImage(reference, abort.signal)
                if (abort.signal.aborted) return
                const image = document.createElement('img')
                const url = URL.createObjectURL(blob)
                previewMediaUrlsRef.current.add(url)
                image.src = url
                image.alt = button.getAttribute('aria-label') ?? ''
                image.className = 'max-h-48 max-w-full object-contain'
                button.disabled = false
                button.className = 'relative overflow-hidden rounded-lg text-left cursor-zoom-in'
                button.replaceChildren(image)
            } catch {
                // Leave the attachment label visible if the image is unavailable.
                if (!abort.signal.aborted) button.textContent = button.getAttribute('aria-label')
            }
        })).then(() => {
            if (!abort.signal.aborted) setReady(true)
        })
        return () => abort.abort()
    }, [props.isOpen, props.sourceSnapshots, props.getMessageImageBlob, restoreTick, hideUserPrompt])

    useLayoutEffect(() => {
        const viewport = previewViewportRef.current
        const capture = captureRef.current
        if (!props.isOpen || !ready || !viewport || !capture) return

        const fitPreview = () => {
            const style = getComputedStyle(viewport)
            const availableWidth = viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
            if (availableWidth > 0) {
                capture.style.setProperty('--hapi-share-preview-width', `${previewWidth}px`)
                capture.style.setProperty('--hapi-share-preview-scale', String(Math.min(1, availableWidth / previewWidth)))
            }
        }
        fitPreview()
        if (typeof ResizeObserver === 'undefined') return

        const observer = new ResizeObserver(fitPreview)
        observer.observe(viewport)
        return () => observer.disconnect()
    }, [props.isOpen, ready, previewWidth])

    // Reset transient UI state when the share dialog opens so a freshly opened
    // turn never inherits a leftover previewImage from a previous open.
    // This deliberately does NOT depend on `props.sourceSnapshots`: a parent
    // re-render can replace the array reference without changing the rendered
    // content, and we must keep the lightbox state stable across that flicker
    // so an open image preview does not snap closed mid-view.
    useEffect(() => {
        if (!props.isOpen) return
        setError(null)
        setCopied(false)
        setPreviewImage(null)
    }, [props.isOpen])

    useEffect(() => {
        return () => revokePreviewMediaUrls(previewMediaUrlsRef.current)
    }, [])

    useEffect(() => {
        const capture = captureRef.current
        if (!props.isOpen || !ready || !capture) {
            setPreparedImage(null)
            return undefined
        }

        let cancelled = false
        setPreparedImage(null)
        void renderSharePng(capture, exportWidth).then((image) => {
            if (!cancelled) setPreparedImage(image)
        }).catch((err) => {
            if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to create image')
        })
        return () => {
            cancelled = true
        }
    }, [props.isOpen, props.sourceSnapshots, metadataKey, shareTitle, generatedLabel, ready, restoreTick, previewRevision, exportWidth, hideUserPrompt])

    const handlePreviewClick = (event: ReactMouseEvent<HTMLElement>) => {
        const target = event.target
        if (!(target instanceof Element)) return

        const generatedMediaAction = target.closest<HTMLElement>('[data-hapi-generated-media-download="true"]')
        if (generatedMediaAction) {
            const media = generatedMediaAction.closest<HTMLElement>('[data-hapi-generated-media-id]')
            const imageId = media?.dataset.hapiGeneratedMediaId
            if (!imageId || !props.getGeneratedMediaBlob) return

            // Once the preview has created a real object URL, let the browser
            // handle the native download on the next click.
            if (generatedMediaAction instanceof HTMLAnchorElement
                && generatedMediaAction.getAttribute('href')) return

            event.preventDefault()
            event.stopPropagation()
            if (generatedMediaAction.getAttribute('aria-busy') === 'true') return

            const loaded = generatedMediaAction.dataset.hapiGeneratedMediaLoaded === 'true'
            generatedMediaAction.setAttribute('aria-busy', 'true')
            if (generatedMediaAction instanceof HTMLButtonElement) generatedMediaAction.disabled = true
            void props.getGeneratedMediaBlob(imageId)
                .then((blob) => {
                    if (!generatedMediaAction.isConnected) return
                    if (!loaded && generatedMediaAction instanceof HTMLButtonElement) {
                        const url = URL.createObjectURL(blob)
                        previewMediaUrlsRef.current.add(url)
                        replaceGeneratedMediaPrepareAction(generatedMediaAction, media, url)
                        setPreparedImage(null)
                        setPreviewRevision((revision) => revision + 1)
                        return
                    }
                    downloadBlob(blob, getGeneratedMediaFileName(media))
                })
                .catch((err: unknown) => {
                    setError(err instanceof Error ? err.message : 'Failed to download file')
                })
                .finally(() => {
                    if (!generatedMediaAction.isConnected) return
                    generatedMediaAction.removeAttribute('aria-busy')
                    if (generatedMediaAction instanceof HTMLButtonElement) generatedMediaAction.disabled = false
                })
            return
        }

        const wrapButton = target.closest<HTMLButtonElement>('[data-hapi-code-wrap-toggle="true"]')
        if (wrapButton) {
            event.preventDefault()
            event.stopPropagation()
            if (!getPreviewCodeBody(wrapButton)) return
            const enabled = wrapButton.getAttribute('aria-pressed') !== 'true'
            wrapButton.setAttribute('aria-pressed', String(enabled))
            wrapButton.title = enabled
                ? (wrapButton.dataset.hapiWrapDisableLabel ?? '')
                : (wrapButton.dataset.hapiWrapEnableLabel ?? '')
            setPreviewCodeWrap(wrapButton, enabled)
            setPreparedImage(null)
            setPreviewRevision((revision) => revision + 1)
            return
        }

        const copyButton = target.closest<HTMLButtonElement>('[data-hapi-code-copy="true"]')
        if (copyButton) {
            event.preventDefault()
            event.stopPropagation()
            const body = getPreviewCodeBody(copyButton)
            const cells = Array.from(body?.querySelectorAll<HTMLElement>('[data-code-cell]') ?? [])
            const code = (cells.length > 0
                ? cells.map((cell) => cell.textContent ?? '').join('\n')
                : body?.querySelector('pre')?.textContent ?? '')
            if (!code) return
            void safeCopyToClipboard(code).then(() => {
                copyButton.querySelector('[data-hapi-copy-default="true"]')?.classList.add('hidden')
                copyButton.querySelector('[data-hapi-copy-success="true"]')?.classList.remove('hidden')
                copyButton.title = copyButton.dataset.hapiCopiedLabel ?? copyButton.title
                copyButton.setAttribute('aria-label', copyButton.title)
                window.setTimeout(() => {
                    if (!copyButton.isConnected) return
                    copyButton.querySelector('[data-hapi-copy-default="true"]')?.classList.remove('hidden')
                    copyButton.querySelector('[data-hapi-copy-success="true"]')?.classList.add('hidden')
                    copyButton.title = copyButton.dataset.hapiCopyLabel ?? copyButton.title
                    copyButton.setAttribute('aria-label', copyButton.title)
                }, 1500)
            }).catch(() => undefined)
            return
        }

        const imageButton = target.closest<HTMLButtonElement>('[data-image-preview-trigger]')
        const image = imageButton?.querySelector<HTMLImageElement>('img')
        if (image) {
            event.preventDefault()
            event.stopPropagation()
            setPreviewImage({
                src: image.currentSrc || image.src,
                label: image.alt || imageButton?.dataset.imagePreviewLabel || 'Image preview',
                naturalWidth: image.naturalWidth || image.width,
                naturalHeight: image.naturalHeight || image.height
            })
        }
    }

    const handlePreviewKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        const target = event.target
        if (!(target instanceof Element)) return
        const action = target.closest<HTMLAnchorElement>(
            'a[data-hapi-generated-media-download="true"]:not([href])'
        )
        if (!action) return
        event.preventDefault()
        action.click()
    }

    const withPng = async (action: (blob: Blob) => Promise<void> | void, mode: 'copy' | 'download') => {
        const capture = captureRef.current
        if (!capture || !ready) return
        setBusy(mode)
        setError(null)
        try {
            // Copy becomes available once the image is ready, so the clipboard
            // write starts within the click's activation window.
            const { blob } = preparedImage ?? await renderSharePng(capture, exportWidth)
            await action(blob)
            if (mode === 'copy') setCopied(true)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to create image')
        } finally {
            setBusy(null)
        }
    }

    const toggleFullScreen = () => {
        const nextFullScreen = !isFullScreen
        setIsFullScreen(nextFullScreen)
        writeShareFullscreenPreference(nextFullScreen)
    }

    return (
        <Dialog open={props.isOpen} onOpenChange={(open) => { if (!open) props.onClose() }}>
            <DialogContent
                className={cn(
                    'flex flex-col overflow-hidden p-4',
                    isFullScreen
                        ? 'rounded-none'
                        : 'max-h-[calc(100dvh-24px)] max-w-3xl'
                )}
                closeButtonClassName={isFullScreen
                    ? 'top-[calc(1rem+env(safe-area-inset-top))] right-[calc(0.75rem+env(safe-area-inset-right))]'
                    : 'top-4'}
                style={isFullScreen ? {
                    left: 0,
                    top: 0,
                    width: '100vw',
                    maxWidth: 'none',
                    height: SHARE_FULLSCREEN_VIEWPORT_HEIGHT,
                    maxHeight: SHARE_FULLSCREEN_VIEWPORT_HEIGHT,
                    paddingTop: 'calc(1rem + env(safe-area-inset-top))',
                    paddingRight: 'calc(1rem + env(safe-area-inset-right))',
                    paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))',
                    paddingLeft: 'calc(1rem + env(safe-area-inset-left))',
                    transform: 'none',
                    translate: '0 0'
                } : undefined}
                aria-describedby={undefined}
            >
                <button
                    type="button"
                    data-hapi-share-control="fullscreen"
                    onClick={toggleFullScreen}
                    disabled={!ready || busy !== null}
                    className="absolute left-3 top-4 flex h-8 w-8 items-center justify-center rounded-full text-[var(--app-hint)] transition-colors hover:bg-[var(--app-subtle-bg)] hover:text-[var(--app-fg)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-link)] disabled:pointer-events-none disabled:opacity-40"
                    style={isFullScreen ? {
                        top: 'calc(1rem + env(safe-area-inset-top))',
                        left: 'calc(0.75rem + env(safe-area-inset-left))'
                    } : undefined}
                    aria-label={t(isFullScreen ? 'shareTurn.exitFullscreenPreview' : 'shareTurn.fullscreenPreview')}
                    title={t(isFullScreen ? 'shareTurn.exitFullscreenPreview' : 'shareTurn.fullscreenPreview')}
                >
                    {isFullScreen
                        ? <FullscreenExitIcon className="h-4 w-4" />
                        : <FullscreenIcon className="h-4 w-4" />}
                </button>
                <DialogHeader className="min-h-8 shrink-0 justify-center !px-10 text-center sm:text-center">
                    <DialogTitle>{t('shareTurn.title')}</DialogTitle>
                </DialogHeader>

                <div ref={previewViewportRef} className={cn(
                    'hapi-share-preview-scroll mt-3 min-h-0 overflow-auto rounded-2xl border border-[var(--app-border)] bg-[var(--app-bg)] p-2 sm:p-3',
                    isFullScreen
                        ? 'flex-1 max-h-none [scrollbar-gutter:stable_both-edges]'
                        : 'max-h-[58dvh] sm:max-h-[65dvh]'
                )}>
                    <div
                        ref={captureRef}
                        onClick={handlePreviewClick}
                        onKeyDown={handlePreviewKeyDown}
                        className="hapi-share-preview-root mx-auto w-[720px] max-w-full rounded-[28px] bg-[var(--app-bg)] p-5 text-[var(--app-fg)]"
                    >
                        <style>{`
                            .hapi-share-preview-root .happy-assistant-bubble:has(.aui-md-table-wrapper) {
                                width: 100% !important;
                            }
                            .hapi-share-preview-root .aui-md-table :is(th, td, code) {
                                overflow-wrap: anywhere;
                            }
                            /* Keep long cell values from squeezing neighboring columns. */
                            .hapi-share-preview-root .aui-md-table :is(th, td) {
                                max-width: 48ch;
                            }
                            @media (max-width: 639px), (pointer: coarse) {
                                .hapi-share-preview-root:not(.hapi-share-export-root) {
                                    width: var(--hapi-share-preview-width);
                                    max-width: none;
                                    zoom: var(--hapi-share-preview-scale);
                                }
                            }
                            .hapi-share-preview-root .hapi-share-hidden-content-spacer {
                                display: block !important;
                                height: 0.75rem !important;
                            }
                            .hapi-share-preview-root .hapi-share-media-grid[data-hapi-image-count="2"] {
                                flex-wrap: nowrap !important;
                            }
                            .hapi-share-preview-root .hapi-share-media-grid > button {
                                height: auto !important;
                                align-self: start !important;
                                flex-shrink: 1 !important;
                                min-width: 0 !important;
                                cursor: zoom-in !important;
                                pointer-events: auto !important;
                            }
                            .hapi-share-preview-root .hapi-share-media-grid > button > img {
                                width: auto !important;
                                max-width: 100% !important;
                                height: auto !important;
                            }
                        `}</style>
                        <div className="mb-4 border-b border-[var(--app-divider)] pb-3">
                            <div className="min-w-0">
                                <div className="truncate text-lg font-semibold">{shareTitle}</div>
                                {props.metadataItems.length > 0 ? (
                                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--app-hint)]">
                                        {props.metadataItems.map((item) => item.key === 'agent' ? (
                                            <span
                                                key={item.key}
                                                role={item.showIcon !== false && item.showText === false ? 'img' : undefined}
                                                aria-label={item.showIcon !== false && item.showText === false ? item.text : undefined}
                                                className={`inline-flex items-center gap-1 ${item.showIcon !== false && item.showText === false ? '-mr-2' : ''}`}
                                                title={item.title ?? undefined}
                                            >
                                                {item.showIcon !== false ? (
                                                    <AgentFlavorIcon
                                                        flavor={item.flavor}
                                                        className="h-3.5 w-3.5 shrink-0"
                                                        data-testid="share-turn-agent-icon"
                                                    />
                                                ) : null}
                                                {item.showText !== false ? item.text : null}
                                            </span>
                                        ) : (
                                            <span key={item.key} title={item.title ?? undefined} className={item.key === 'fastMode' ? 'text-[#34C759]' : undefined}>
                                                {item.text}
                                            </span>
                                        ))}
                                    </div>
                                ) : null}
                            </div>
                        </div>
                        <div ref={bodyRef} data-hapi-share-body="true" className="flex flex-col gap-3" />
                        <div className="mt-4 border-t border-[var(--app-divider)] pt-3 text-right text-[10px] text-[var(--app-hint)]">
                            {generatedLabel}
                        </div>
                    </div>
                </div>
                {previewImage ? (
                    <ZoomableLightbox
                        open
                        onClose={() => setPreviewImage(null)}
                        title={previewImage.label}
                        ariaLabel={previewImage.label}
                        fitContentKey={previewImage.src}
                        fitContentSize={previewImage.naturalWidth > 0 && previewImage.naturalHeight > 0
                            ? { width: previewImage.naturalWidth, height: previewImage.naturalHeight }
                            : null}
                    >
                        <img
                            src={previewImage.src}
                            alt={previewImage.label}
                            width={previewImage.naturalWidth || undefined}
                            height={previewImage.naturalHeight || undefined}
                            className="block max-w-none select-none object-contain"
                            draggable={false}
                        />
                    </ZoomableLightbox>
                ) : null}

                {error ? (
                    <div className="rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-600">{error}</div>
                ) : null}

                <div className="mt-3 shrink-0 space-y-2">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        {canHideUserPrompt ? (
                            <Button
                                type="button"
                                variant="outline"
                                role="switch"
                                aria-checked={hideUserPrompt}
                                disabled={busy !== null}
                                onClick={() => {
                                    setHideUserPrompt((previous) => !previous)
                                    setPreparedImage(null)
                                    setCopied(false)
                                    setError(null)
                                }}
                                className="group h-auto min-h-11 justify-between gap-3 whitespace-normal rounded-lg px-3 text-left text-[var(--app-fg)]"
                            >
                                {t('shareTurn.onlyAnswer')}
                                <span aria-hidden="true" className="flex h-5 w-9 shrink-0 items-center rounded-full border border-[var(--app-hint)] p-0.5 group-aria-checked:border-[var(--app-button)] group-aria-checked:bg-[var(--app-button)]">
                                    <span className="size-3.5 rounded-full bg-[var(--app-hint)] motion-safe:transition-transform group-aria-checked:translate-x-4 group-aria-checked:bg-[var(--app-button-text)]" />
                                </span>
                            </Button>
                        ) : null}
                        <div className="grid grid-cols-2 gap-2 sm:ml-auto sm:grid-cols-[repeat(2,minmax(8rem,auto))]">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => { void withPng(copyImageBlob, 'copy') }}
                                disabled={!canCopyImage || busy !== null || !preparedImage}
                                aria-describedby={canCopyImage ? undefined : copyUnavailableId}
                                className="h-auto min-h-11 gap-2 whitespace-normal rounded-lg px-2.5 text-[var(--app-fg)]"
                            >
                                {copied ? <CheckIcon className="size-4 shrink-0" /> : <CopyIcon className="size-4 shrink-0" />}
                                <span aria-live="polite">
                                    {busy === 'copy' ? t('shareTurn.copying') : copied ? t('shareTurn.copied') : t('shareTurn.copy')}
                                </span>
                            </Button>
                            <Button
                                type="button"
                                onClick={() => {
                                    void withPng((blob) => downloadBlob(blob, getShareFileName(shareTitle)), 'download')
                                }}
                                disabled={busy !== null || !ready}
                                className="h-auto min-h-11 gap-2 whitespace-normal rounded-lg px-2.5"
                            >
                                <DownloadIcon className="size-4 shrink-0" />
                                {busy === 'download' ? t('shareTurn.saving') : t('shareTurn.download')}
                            </Button>
                        </div>
                    </div>
                    {canCopyImage ? null : (
                        <p id={copyUnavailableId} className="text-sm text-[var(--app-hint)] sm:text-right">
                            {t('shareTurn.copyUnavailable')}
                        </p>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}
