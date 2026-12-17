import { forwardRef, type SelectHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

export interface SelectControlProps extends SelectHTMLAttributes<HTMLSelectElement> {
    containerClassName?: string
    compact?: boolean
}

export const SelectControl = forwardRef<HTMLSelectElement, SelectControlProps>(
    function SelectControl({ children, className, containerClassName, compact, ...props }, ref) {
        return (
            <span className={cn('relative block min-w-0', containerClassName)}>
                <select
                    ref={ref}
                    className={cn(
                        'app-select app-select-field peer w-full min-w-0 cursor-pointer appearance-none truncate rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] text-[var(--app-fg)] outline-none hover:border-[var(--app-hint)] focus-visible:ring-2 focus-visible:ring-[var(--app-link)] disabled:cursor-not-allowed disabled:opacity-50',
                        compact ? 'h-8 pl-2 text-xs' : 'h-10 pl-3 text-sm',
                        className,
                        compact ? 'pr-5 app-select-compact' : 'pr-10'
                    )}
                    {...props}
                >
                    {children}
                </select>
                <svg
                    aria-hidden="true"
                    className={cn(
                        'pointer-events-none absolute top-1/2 -translate-y-1/2 text-[var(--app-hint)] peer-disabled:opacity-50 peer-open:rotate-180 peer-open:text-[var(--app-link)]',
                        compact ? 'right-1 size-3.5' : 'right-3 size-4'
                    )}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                >
                    <path d="m6 9 6 6 6-6" />
                </svg>
            </span>
        )
    }
)
