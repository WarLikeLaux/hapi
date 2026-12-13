import { useId } from 'react'
import type { Machine } from '@/types/api'
import { getMachineTitle } from '@/hooks/useMachineLabels'
import { useTranslation } from '@/lib/use-translation'
import { ChoiceLabel } from './ChoiceLabel'

export function MachineSelector(props: {
    machines: Machine[]
    machineId: string | null
    isLoading?: boolean
    isDisabled: boolean
    onChange: (machineId: string) => void
}) {
    const { t } = useTranslation()
    const radioName = useId()
    const pillClass = (selected: boolean) => `inline-flex min-h-8 max-w-full cursor-pointer items-center rounded-full border px-2.5 py-1 text-xs transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--app-link)] has-[:disabled]:cursor-default has-[:disabled]:opacity-50 ${selected
        ? 'border-[var(--app-link)] bg-[var(--app-link)] font-medium text-[var(--app-bg)]'
        : 'border-[var(--app-border)] bg-[var(--app-subtle-bg)] text-[var(--app-fg)] hover:bg-[var(--app-secondary-bg)]'}`

    return (
        <fieldset aria-label={t('newSession.machine')} className="flex min-w-0 items-center gap-2 p-2 sm:gap-3 sm:p-3">
            <ChoiceLabel kind="machine" />
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:gap-x-3">
                {props.machines.map(machine => (
                    <label key={machine.id} className={pillClass(machine.id === props.machineId)}>
                        <input type="radio" name={radioName} value={machine.id} checked={machine.id === props.machineId}
                            disabled={props.isDisabled || props.isLoading} onChange={() => props.onChange(machine.id)} className="sr-only" />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{getMachineTitle(machine)}</span>
                    </label>
                ))}
                {props.machines.length === 0 ? (
                    <span role="status" className="py-1 text-xs text-[var(--app-hint)]">
                        {t(props.isLoading ? 'loading.machines' : 'misc.noMachines')}
                    </span>
                ) : null}
            </div>
        </fieldset>
    )
}
