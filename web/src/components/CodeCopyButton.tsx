import { CheckIcon, CopyIcon } from '@/components/icons'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { useTranslation } from '@/lib/use-translation'
import { cn } from '@/lib/utils'

export const CODE_COPY_FOOTER_MIN_LINES = 18

export function CodeCopyButton({ code, showLabel = false }: { code: string; showLabel?: boolean }) {
    const { t } = useTranslation()
    const { copied, copy } = useCopyToClipboard()
    const copyLabel = t('code.copy')
    const copiedLabel = t('message.copied')

    return (
        <button
            type="button"
            data-hapi-code-copy="true"
            data-hapi-copy-label={copyLabel}
            data-hapi-copied-label={copiedLabel}
            data-hapi-share-export-exclude="true"
            onClick={event => {
                event.stopPropagation()
                void copy(code)
            }}
            className={cn(
                'rounded-md p-1 text-[var(--app-code-header-fg)] transition-colors hover:bg-[var(--app-code-copy-hover-bg)] hover:text-[var(--app-fg)] focus-visible:outline-2 focus-visible:outline-[var(--app-link)]',
                showLabel && 'min-h-8 px-2 text-xs'
            )}
            title={copied ? copiedLabel : copyLabel}
            aria-label={copied ? copiedLabel : copyLabel}
        >
            <span data-hapi-copy-default="true" className={copied ? 'hidden' : undefined}>
                <span className="flex items-center gap-1.5">
                    <CopyIcon className="h-3.5 w-3.5" />
                    {showLabel && copyLabel}
                </span>
            </span>
            <span data-hapi-copy-success="true" className={copied ? undefined : 'hidden'}>
                <span className="flex items-center gap-1.5">
                    <CheckIcon className="h-3.5 w-3.5" />
                    {showLabel && copiedLabel}
                </span>
            </span>
        </button>
    )
}

export function CodeCopyFooter({ code }: { code: string }) {
    return (
        <div data-hapi-code-footer="true" data-hapi-share-export-exclude="true" className="flex justify-end rounded-b-xl bg-[var(--app-code-header-bg)] px-2 py-1">
            <CodeCopyButton code={code} showLabel />
        </div>
    )
}
