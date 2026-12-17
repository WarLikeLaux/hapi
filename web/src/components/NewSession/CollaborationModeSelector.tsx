import { getCodexCollaborationModeOptions, type CodexCollaborationMode } from '@hapi/protocol'
import { useTranslation } from '@/lib/use-translation'
import type { AgentType } from './types'
import { SelectControl } from '@/components/ui/select-control'

export function CollaborationModeSelector(props: {
    agent: AgentType
    value: CodexCollaborationMode
    isDisabled: boolean
    onChange: (value: CodexCollaborationMode) => void
}) {
    const { t } = useTranslation()

    if (props.agent !== 'codex') {
        return null
    }

    return (
        <div className="flex flex-col gap-1.5 px-3 py-3">
            <label className="text-xs font-medium text-[var(--app-hint)]">
                {t('newSession.collaborationMode')}{' '}
                <span className="font-normal">({t('newSession.model.optional')})</span>
            </label>
            <SelectControl
                value={props.value}
                onChange={(e) => props.onChange(e.target.value as CodexCollaborationMode)}
                disabled={props.isDisabled}
            >
                {getCodexCollaborationModeOptions().map((option) => (
                    <option key={option.mode} value={option.mode}>
                        {option.label}
                    </option>
                ))}
            </SelectControl>
        </div>
    )
}
