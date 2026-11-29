import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useParams, useSearch } from '@tanstack/react-router'
import type { GitCommandResponse } from '@/types/api'
import { FileIcon } from '@/components/FileIcon'
import { CopyIcon, CheckIcon, WrapIcon } from '@/components/icons'
import { useAppContext } from '@/lib/app-context'
import { useAppGoBack } from '@/hooks/useAppGoBack'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { formatDiffError, formatReadFileError } from '@/lib/files-i18n'
import { queryKeys } from '@/lib/query-keys'
import { langAlias, splitCodeLines, useShikiHighlightedLines } from '@/lib/shiki'
import { useTranslation } from '@/lib/use-translation'
import { decodeBase64 } from '@/lib/utils'
import { ImagePreview } from '@/components/ImagePreview'
import { MarkdownRenderer } from '@/components/MarkdownRenderer'
import { HtmlFilePreview } from '@/components/HtmlFilePreview'
import { isHtmlFile } from '@/lib/file-html-preview'
import { ExpandableErrorMessage } from '@/components/ExpandableErrorMessage'
import { formatFileMetadata } from '@/lib/file-metadata'
import {
    getInitialMarkdownPreviewMode,
    isMarkdownFile,
    persistMarkdownPreviewMode,
    resolveImageMimeType,
    type MarkdownPreviewMode,
} from '@/lib/file-markdown-preview'
import { downloadBase64File } from '@/lib/file-download'
import { useCodeWrap } from '@/hooks/useCodeWrap'
import { UnifiedDiffDisplay } from '@/components/UnifiedDiffDisplay'
import { scrollFileLineToCenter } from '@/lib/fileLineScroll'
import { useSession } from '@/hooks/queries/useSession'

const MAX_COPYABLE_FILE_BYTES = 1_000_000
const FILE_SCROLL_KEY_PREFIX = 'hapi-file-scroll-'

function getFileScrollStorageKey(sessionId: string, filePath: string, staged: boolean | undefined): string {
    return `${FILE_SCROLL_KEY_PREFIX}${sessionId}:${encodeURIComponent(filePath)}:${staged === true ? 'staged' : 'unstaged'}`
}

function decodePath(value: string): string {
    if (!value) return ''
    const decoded = decodeBase64(value)
    return decoded.ok ? decoded.text : value
}

function DownloadIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
    )
}

function BackIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <polyline points="15 18 9 12 15 6" />
        </svg>
    )
}

function FileContentSkeleton(props: { label: string }) {
    const widths = ['w-full', 'w-11/12', 'w-5/6', 'w-3/4', 'w-2/3', 'w-4/5']

    return (
        <div role="status" aria-live="polite">
            <span className="sr-only">{props.label}</span>
            <div className="animate-pulse space-y-2 rounded-md border border-[var(--app-border)] bg-[var(--app-code-bg)] p-3">
                {Array.from({ length: 12 }).map((_, index) => (
                    <div key={`file-skeleton-${index}`} className={`h-3 ${widths[index % widths.length]} rounded bg-[var(--app-subtle-bg)]`} />
                ))}
            </div>
        </div>
    )
}

function FileContentHeader(props: {
    label: string
    copied: boolean
    copyLabel: string
    onCopy?: () => void
    codeWrap?: boolean
    wrapEnableLabel?: string
    wrapDisableLabel?: string
    onToggleWrap?: () => void
}) {
    const showWrapToggle = props.onToggleWrap !== undefined
        && props.wrapEnableLabel !== undefined
        && props.wrapDisableLabel !== undefined
    const wrapLabel = props.codeWrap ? props.wrapDisableLabel : props.wrapEnableLabel

    return (
        <div
            data-hapi-file-content-header="true"
            className="flex items-center justify-between gap-3 bg-[var(--app-code-header-bg)] px-3 py-2"
        >
            <div className="min-w-0 flex-1 truncate font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--app-code-header-fg)]">
                {props.label}
            </div>
            <div className="flex shrink-0 items-center gap-1">
                {showWrapToggle ? (
                    <button
                        type="button"
                        data-hapi-code-wrap-toggle="true"
                        data-hapi-wrap-enable-label={props.wrapEnableLabel}
                        data-hapi-wrap-disable-label={props.wrapDisableLabel}
                        onClick={props.onToggleWrap}
                        className={`rounded-md p-1 transition-colors hover:bg-[var(--app-code-copy-hover-bg)] hover:text-[var(--app-fg)] ${props.codeWrap ? 'text-[var(--app-fg)]' : 'text-[var(--app-code-header-fg)]'}`}
                        title={wrapLabel}
                        aria-label={wrapLabel}
                        aria-pressed={props.codeWrap}
                    >
                        <WrapIcon className="h-3.5 w-3.5" />
                    </button>
                ) : null}
                {props.onCopy ? (
                    <button
                        type="button"
                        onClick={props.onCopy}
                        className="rounded-md p-1 text-[var(--app-code-header-fg)] transition-colors hover:bg-[var(--app-code-copy-hover-bg)] hover:text-[var(--app-fg)]"
                        title={props.copyLabel}
                        aria-label={props.copyLabel}
                    >
                        {props.copied ? <CheckIcon className="h-3.5 w-3.5" /> : <CopyIcon className="h-3.5 w-3.5" />}
                    </button>
                ) : null}
            </div>
        </div>
    )
}

function resolveLanguage(path: string): string | undefined {
    const parts = path.split('.')
    if (parts.length <= 1) return undefined
    const ext = parts[parts.length - 1]?.toLowerCase()
    if (!ext) return undefined
    return langAlias[ext] ?? ext
}

function getUtf8ByteLength(value: string): number {
    return new TextEncoder().encode(value).length
}

function isBinaryContent(content: string): boolean {
    if (!content) return false
    if (content.includes('\0')) return true
    const nonPrintable = content.split('').filter((char) => {
        const code = char.charCodeAt(0)
        return code < 32 && code !== 9 && code !== 10 && code !== 13
    }).length
    return nonPrintable / content.length > 0.1
}

function extractCommandError(result: GitCommandResponse | undefined): string | null {
    if (!result) return null
    if (result.success) return null
    return result.error ?? result.stderr ?? 'Failed to load diff'
}

export default function FilePage() {
    const { api } = useAppContext()
    const { t, locale } = useTranslation()
    const { copied: pathCopied, copy: copyPath } = useCopyToClipboard()
    const { copied: contentCopied, copy: copyContent } = useCopyToClipboard()
    const goBack = useAppGoBack()
    const { sessionId } = useParams({ from: '/sessions/$sessionId/file' })
    const search = useSearch({ from: '/sessions/$sessionId/file' })
    const { session } = useSession(api, sessionId)
    const encodedPath = typeof search.path === 'string' ? search.path : ''
    const staged = search.staged
    const comparison = search.comparison
    const targetLine = search.line
    const targetColumn = search.column
    const markdownLinkSearch = useMemo(
        () => ({ origin: search.origin, tab: search.tab, query: search.query }),
        [search.origin, search.tab, search.query]
    )

    const filePath = useMemo(() => decodePath(encodedPath), [encodedPath])
    const fileName = filePath.split('/').pop() || filePath || t('file.page.fallbackName')
    const imageMimeType = useMemo(() => resolveImageMimeType(filePath), [filePath])
    const markdownFile = useMemo(() => isMarkdownFile(filePath), [filePath])
    const htmlFile = useMemo(() => isHtmlFile(filePath), [filePath])
    const previewableFile = markdownFile || htmlFile

    const diffQuery = useQuery({
        queryKey: queryKeys.gitFileDiff(sessionId, filePath, staged, comparison),
        queryFn: async () => {
            if (!api || !sessionId || !filePath) {
                throw new Error('Missing session or path')
            }
            return await api.getGitDiffFile(sessionId, filePath, staged, comparison)
        },
        enabled: Boolean(api && sessionId && filePath)
    })

    const fileQuery = useQuery({
        queryKey: queryKeys.sessionFile(sessionId, filePath),
        queryFn: async () => {
            if (!api || !sessionId || !filePath) {
                throw new Error('Missing session or path')
            }
            return await api.readSessionFile(sessionId, filePath)
        },
        enabled: Boolean(api && sessionId && filePath)
    })

    const diffContent = diffQuery.data?.success ? (diffQuery.data.stdout ?? '') : ''
    const diffError = extractCommandError(diffQuery.data)
    const diffSuccess = diffQuery.data?.success === true
    const diffFailed = diffQuery.data?.success === false

    const fileContentResult = fileQuery.data
    const decodedContentResult = fileContentResult?.success && fileContentResult.content
        ? decodeBase64(fileContentResult.content)
        : { text: '', ok: true }
    const decodedContent = decodedContentResult.text
    const binaryFile = fileContentResult?.success
        ? !decodedContentResult.ok || isBinaryContent(decodedContent)
        : false
    const imagePreviewUrl = fileContentResult?.success && fileContentResult.content && imageMimeType
        ? `data:${imageMimeType};base64,${fileContentResult.content}`
        : null

    const language = useMemo(() => imageMimeType ? undefined : resolveLanguage(filePath), [filePath, imageMimeType])
    const [markdownMode, setMarkdownMode] = useState<MarkdownPreviewMode>(() =>
        targetLine === undefined ? getInitialMarkdownPreviewMode() : 'source'
    )
    const showMarkdownSource = !previewableFile || markdownMode === 'source'
    const highlightedLines = useShikiHighlightedLines(
        imageMimeType || !showMarkdownSource ? '' : decodedContent,
        language
    )
    const sourceLines = useMemo(() => splitCodeLines(decodedContent), [decodedContent])
    const renderedSourceLines = highlightedLines ?? sourceLines
    const resolvedTargetLine = targetLine !== undefined && renderedSourceLines.length > 0
        ? Math.min(targetLine, renderedSourceLines.length)
        : targetLine
    const sourceLineNumberWidth = Math.max(String(renderedSourceLines.length).length, 3)
    const contentSizeBytes = useMemo(
        () => (decodedContent ? getUtf8ByteLength(decodedContent) : 0),
        [decodedContent]
    )
    const canCopyContent = fileContentResult?.success === true
        && !binaryFile
        && decodedContent.length > 0
        && contentSizeBytes <= MAX_COPYABLE_FILE_BYTES

    const canDownload = fileContentResult?.success === true && Boolean(fileContentResult.content)

    const [displayMode, setDisplayMode] = useState<'diff' | 'file'>(
        targetLine === undefined ? 'diff' : 'file'
    )
    const { codeWrap, setCodeWrap } = useCodeWrap()
    const fileScrollRef = useRef<HTMLDivElement>(null)
    const [targetLineElement, setTargetLineElement] = useState<HTMLSpanElement | null>(null)
    const scrolledTargetKeyRef = useRef<string | null>(null)
    const restoredScrollKeyRef = useRef<string | null>(null)
    const fileScrollKey = useMemo(
        () => getFileScrollStorageKey(sessionId, filePath, staged),
        [filePath, sessionId, staged]
    )

    const restoreFileScroll = useCallback((element: HTMLDivElement | null = fileScrollRef.current) => {
        if (!element) return
        try {
            const saved = sessionStorage.getItem(fileScrollKey)
            if (saved !== null) element.scrollTop = Number(saved)
        } catch {
            // Ignore unavailable storage.
        }
    }, [fileScrollKey])

    useLayoutEffect(() => {
        if (targetLine === undefined) restoreFileScroll()
        const frame = targetLine === undefined && typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame(() => restoreFileScroll())
            : undefined
        return () => {
            if (frame !== undefined && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(frame)
            }
            const element = fileScrollRef.current
            if (!element) return
            try {
                sessionStorage.setItem(fileScrollKey, String(element.scrollTop))
            } catch {
                // Ignore unavailable storage.
            }
        }
    }, [fileScrollKey, restoreFileScroll, targetLine])

    // Query results can arrive after the route first renders. Re-apply the
    // saved position once content has been mounted, but do not overwrite
    // user scrolling when a query refreshes the same file.
    useEffect(() => {
        if (diffQuery.isLoading || fileQuery.isLoading) return
        if (targetLine !== undefined) return
        if (restoredScrollKeyRef.current === fileScrollKey) return
        restoreFileScroll()
        restoredScrollKeyRef.current = fileScrollKey
    }, [diffQuery.isLoading, fileQuery.isLoading, fileScrollKey, restoreFileScroll, targetLine])

    useEffect(() => {
        if (targetLine === undefined) return
        setDisplayMode('file')
        if (markdownFile) setMarkdownMode('source')
    }, [filePath, markdownFile, targetLine])

    useEffect(() => {
        if (targetLine === undefined || diffQuery.isLoading || fileQuery.isLoading) return
        if (displayMode !== 'file' || !showMarkdownSource) return
        const renderStage = highlightedLines === null ? 'plain' : 'highlighted'
        const targetKey = `${sessionId}:${filePath}:${resolvedTargetLine}:${targetColumn ?? ''}:${renderStage}`
        if (scrolledTargetKeyRef.current === targetKey) return

        let frame: number | undefined
        let attempts = 0
        const scrollToTarget = () => {
            const scrollContainer = fileScrollRef.current
            if (targetLineElement && scrollContainer) {
                // Let the browser scroll every relevant ancestor. Android standalone
                // PWAs may put vertical scrolling on the outer shell, while desktop
                // layouts keep it on fileScrollRef.
                scrollFileLineToCenter(scrollContainer, targetLineElement)
            }

            attempts += 1
            if (attempts >= 8) {
                if (targetLineElement) scrolledTargetKeyRef.current = targetKey
                return
            }
            frame = requestAnimationFrame(scrollToTarget)
        }
        frame = requestAnimationFrame(scrollToTarget)
        return () => {
            if (frame !== undefined) cancelAnimationFrame(frame)
        }
    }, [diffQuery.isLoading, displayMode, fileContentResult, filePath, fileQuery.isLoading, highlightedLines, resolvedTargetLine, sessionId, showMarkdownSource, targetColumn, targetLine, targetLineElement])
    useLayoutEffect(() => {
        const element = fileScrollRef.current
        if (!element) return
        const content = element.querySelector<HTMLElement>('.file-preview-scroll-content')

        const updateScrollbarCompensation = () => {
            const scrollbarWidth = Math.max(0, element.offsetWidth - element.clientWidth)
            element.style.setProperty('--file-preview-scrollbar-compensation', `${scrollbarWidth}px`)
            const contentWidth = content?.getBoundingClientRect().width ?? element.clientWidth
            const contentOffset = scrollbarWidth > 0
                ? Math.min(
                    scrollbarWidth / 2,
                    Math.max(0, (element.offsetWidth - contentWidth) / 2)
                )
                : 0
            element.style.setProperty('--file-preview-scroll-content-offset', `${contentOffset}px`)
        }

        updateScrollbarCompensation()
        const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateScrollbarCompensation)
        resizeObserver?.observe(element)
        if (content) resizeObserver?.observe(content)
        window.addEventListener('resize', updateScrollbarCompensation)
        return () => {
            resizeObserver?.disconnect()
            window.removeEventListener('resize', updateScrollbarCompensation)
        }
    }, [])

    const setMarkdownPreviewMode = (mode: MarkdownPreviewMode) => {
        setMarkdownMode(mode)
        persistMarkdownPreviewMode(mode)
    }

    useEffect(() => {
        if (imageMimeType) {
            setDisplayMode('file')
            return
        }
        if (diffSuccess && !diffContent) {
            setDisplayMode('file')
            return
        }
        if (diffFailed) {
            setDisplayMode('file')
        }
    }, [diffSuccess, diffFailed, diffContent, imageMimeType])

    const loading = diffQuery.isLoading || fileQuery.isLoading
    const fileError = fileContentResult && !fileContentResult.success
        ? (fileContentResult.error ?? 'Failed to read file')
        : null
    const missingPath = !filePath
    const diffErrorMessage = diffError ? formatDiffError(diffError, t) : null
    const fileErrorMessage = fileError ? formatReadFileError(fileError, t) : null
    const fileMetadata = formatFileMetadata(fileContentResult?.size, fileContentResult?.modified, locale)

    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="bg-[var(--app-bg)] pt-[var(--route-safe-area-top,env(safe-area-inset-top))]">
                <div className="mx-auto w-full max-w-content flex items-center gap-2 p-3 border-b border-[var(--app-border)]">
                    <button
                        type="button"
                        onClick={goBack}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--app-hint)] transition-colors hover:bg-[var(--app-secondary-bg)] hover:text-[var(--app-fg)]"
                    >
                        <BackIcon />
                    </button>
                    <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{fileName}</div>
                        <div className="truncate text-xs text-[var(--app-hint)]">{fileMetadata ?? (filePath || t('file.page.unknownPath'))}</div>
                    </div>
                </div>
            </div>

            <div className="bg-[var(--app-bg)]">
                <div className="mx-auto w-full max-w-content px-3 py-2 flex items-center gap-2 border-b border-[var(--app-divider)]">
                    <FileIcon fileName={fileName} size={20} />
                    <span className="min-w-0 flex-1 truncate text-xs text-[var(--app-hint)]">{filePath || t('file.page.unknownPath')}</span>
                    <button
                        type="button"
                        onClick={() => copyPath(filePath)}
                        className="shrink-0 rounded p-1 text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)] hover:text-[var(--app-fg)] transition-colors"
                        title={t('file.page.copyPath')}
                    >
                        {pathCopied ? <CheckIcon className="h-3.5 w-3.5" /> : <CopyIcon className="h-3.5 w-3.5" />}
                    </button>
                    {canDownload ? (
                        <button
                            type="button"
                            onClick={() => downloadBase64File(fileName, fileContentResult!.content!, imageMimeType)}
                            className="shrink-0 rounded p-1 text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)] hover:text-[var(--app-fg)] transition-colors"
                            title={t('file.page.download')}
                        >
                            <DownloadIcon className="h-3.5 w-3.5" />
                        </button>
                    ) : null}
                </div>
            </div>

            {diffContent || (previewableFile && displayMode === 'file') ? (
                <div className="bg-[var(--app-bg)]">
                    <div className="mx-auto w-full max-w-content px-3 py-2 flex items-center gap-2 border-b border-[var(--app-divider)]">
                        {diffContent ? (
                            <>
                                <button
                                    type="button"
                                    onClick={() => setDisplayMode('diff')}
                                    className={`rounded px-3 py-1 text-xs font-semibold ${displayMode === 'diff' ? 'bg-[var(--app-secondary-bg)] text-[var(--app-fg)] ring-1 ring-inset ring-[var(--app-border)]' : 'text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)]'}`}
                                >
                                    {t('file.page.tab.diff')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setDisplayMode('file')}
                                    className={`rounded px-3 py-1 text-xs font-semibold ${displayMode === 'file' ? 'bg-[var(--app-secondary-bg)] text-[var(--app-fg)] ring-1 ring-inset ring-[var(--app-border)]' : 'text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)]'}`}
                                >
                                    {t('file.page.tab.file')}
                                </button>
                            </>
                        ) : null}
                        {previewableFile && displayMode === 'file' ? (
                            <>
                                {diffContent ? <span className="mx-1 h-4 w-px bg-[var(--app-divider)]" aria-hidden="true" /> : null}
                                <button
                                    type="button"
                                    onClick={() => setMarkdownPreviewMode('source')}
                                    className={`rounded px-3 py-1 text-xs font-semibold ${showMarkdownSource ? 'bg-[var(--app-secondary-bg)] text-[var(--app-fg)] ring-1 ring-inset ring-[var(--app-border)]' : 'text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)]'}`}
                                >
                                    {t('file.page.tab.source')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setMarkdownPreviewMode('preview')}
                                    className={`rounded px-3 py-1 text-xs font-semibold ${!showMarkdownSource ? 'bg-[var(--app-secondary-bg)] text-[var(--app-fg)] ring-1 ring-inset ring-[var(--app-border)]' : 'text-[var(--app-hint)] hover:bg-[var(--app-subtle-bg)]'}`}
                                >
                                    {t('file.page.tab.preview')}
                                </button>
                            </>
                        ) : null}
                    </div>
                </div>
            ) : null}

            <div ref={fileScrollRef} data-hapi-file-scroll="true" className="app-scroll-y file-preview-scroll-y flex-1 min-h-0">
                <div className="file-preview-scroll-content mx-auto w-full max-w-content p-4">
                    {diffErrorMessage ? (
                        <ExpandableErrorMessage
                            message={diffErrorMessage}
                            expandLabel={t('file.page.expandError')}
                            collapseLabel={t('file.page.collapseError')}
                            className="mb-3 rounded-md bg-amber-500/10 p-2 text-xs text-[var(--app-hint)]"
                        />
                    ) : null}
                    {missingPath ? (
                        <div className="text-sm text-[var(--app-hint)]">{t('file.page.missingPath')}</div>
                    ) : loading ? (
                        <FileContentSkeleton label={t('loading.file')} />
                    ) : fileErrorMessage ? (
                        <ExpandableErrorMessage
                            message={fileErrorMessage}
                            expandLabel={t('file.page.expandError')}
                            collapseLabel={t('file.page.collapseError')}
                            className="text-sm text-[var(--app-hint)]"
                        />
                    ) : displayMode === 'diff' && diffContent ? (
                        <UnifiedDiffDisplay diffContent={diffContent} />
                    ) : displayMode === 'diff' && diffError ? (
                        <div className="text-sm text-[var(--app-hint)]">{diffErrorMessage}</div>
                    ) : displayMode === 'file' ? (
                        imagePreviewUrl ? (
                            <ImagePreview
                                src={imagePreviewUrl}
                                label={t('file.page.imagePreviewAlt', { name: fileName })}
                                fileSize={fileContentResult?.size}
                            />
                        ) : binaryFile ? (
                            <div className="text-sm text-[var(--app-hint)]">
                                {t('file.page.binary')}
                            </div>
                        ) : (
                            decodedContent ? (
                                htmlFile && !showMarkdownSource ? (
                                    <HtmlFilePreview sessionId={sessionId} filePath={filePath} html={decodedContent} />
                                ) : markdownFile && !showMarkdownSource ? (
                                    <div className="markdown-content">
                                        {canCopyContent ? (
                                            <div className="mb-3 overflow-hidden rounded-md">
                                                <FileContentHeader
                                                    label={t('file.page.tab.preview')}
                                                    copied={contentCopied}
                                                    copyLabel={t('file.page.copyContent')}
                                                    onCopy={() => copyContent(decodedContent)}
                                                />
                                            </div>
                                        ) : null}
                                        <MarkdownRenderer
                                            content={decodedContent}
                                            standalone
                                            sessionId={sessionId}
                                            filePath={filePath}
                                            workspacePath={session?.metadata?.path}
                                            fileSearch={markdownLinkSearch}
                                        />
                                    </div>
                                ) : (
                                    <div
                                        data-hapi-file-source-preview="true"
                                        className="min-w-0 max-w-full overflow-hidden rounded-md bg-[var(--app-code-bg)]"
                                    >
                                        <FileContentHeader
                                            label={language ?? 'text'}
                                            copied={contentCopied}
                                            copyLabel={t('file.page.copyContent')}
                                            onCopy={canCopyContent ? () => copyContent(decodedContent) : undefined}
                                            codeWrap={codeWrap}
                                            wrapEnableLabel={t('code.wrap.enable')}
                                            wrapDisableLabel={t('code.wrap.disable')}
                                            onToggleWrap={() => setCodeWrap(!codeWrap)}
                                        />
                                        <div className={`min-w-0 w-full max-w-full ${codeWrap ? '' : 'overflow-x-auto'}`}>
                                            <pre
                                                className={`shiki m-0 grid bg-[var(--app-code-bg)] text-xs font-mono ${codeWrap ? 'w-full' : 'w-max min-w-full'}`}
                                                style={{
                                                    gridTemplateColumns: `calc(${sourceLineNumberWidth}ch + 1.5rem) ${codeWrap ? 'minmax(0, 1fr)' : 'max-content'}`,
                                                    whiteSpace: codeWrap ? 'pre-wrap' : 'pre',
                                                    ...(codeWrap ? { wordBreak: 'break-word' as const } : {})
                                                }}
                                            >
                                                <code className="contents">
                                                    {renderedSourceLines.map((line, index) => {
                                                        const lineNumber = index + 1
                                                        const isTarget = lineNumber === resolvedTargetLine
                                                        const rowPad = `${index === 0 ? 'pt-3' : ''} ${index === renderedSourceLines.length - 1 ? 'pb-3' : ''}`
                                                        const targetStyle = isTarget
                                                            ? { backgroundColor: 'color-mix(in srgb, #fbbf24 15%, transparent)' }
                                                            : undefined
                                                        return (
                                                            <span key={lineNumber} className="contents">
                                                                <span
                                                                    data-line-number
                                                                    aria-hidden="true"
                                                                    className={`select-none bg-[var(--app-code-header-bg)] px-3 text-right text-[var(--app-hint)]/70 ${rowPad}`}
                                                                    style={targetStyle}
                                                                >
                                                                    {lineNumber}
                                                                </span>
                                                                <span
                                                                    ref={isTarget ? setTargetLineElement : undefined}
                                                                    data-code-cell
                                                                    data-hapi-target-line={isTarget ? 'true' : undefined}
                                                                    aria-current={isTarget ? 'location' : undefined}
                                                                    className={`pl-4 pr-8 ${rowPad}`}
                                                                    style={{
                                                                        ...(codeWrap ? { minWidth: 0 } : { minWidth: 'max-content' }),
                                                                        ...targetStyle,
                                                                    }}
                                                                >
                                                                    {line}
                                                                </span>
                                                            </span>
                                                        )
                                                    })}
                                                </code>
                                            </pre>
                                        </div>
                                    </div>
                                )
                            ) : (
                                <div className="text-sm text-[var(--app-hint)]">{t('file.page.empty')}</div>
                            )
                        )
                    ) : (
                        <div className="text-sm text-[var(--app-hint)]">{t('file.page.noChanges')}</div>
                    )}
                </div>
            </div>
        </div>
    )
}
