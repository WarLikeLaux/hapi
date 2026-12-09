import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { useTranslation } from '@/lib/use-translation'
import { useToast } from '@/lib/toast-context'

export function ParkSessionDialog(props: {
    isOpen: boolean
    onClose: () => void
    sessionId: string
    sessionName: string
    onConfirm: () => Promise<void>
    isPending: boolean
}) {
    const { t } = useTranslation()
    const { addToast } = useToast()
    return (
        <ConfirmDialog
            isOpen={props.isOpen}
            onClose={props.onClose}
            title={t('dialog.park.title')}
            description={t('dialog.park.description', { name: props.sessionName })}
            confirmLabel={t('dialog.park.confirm')}
            confirmingLabel={t('dialog.park.confirming')}
            onConfirm={props.onConfirm}
            isPending={props.isPending}
            closeOnConfirm
            onBackgroundError={message => addToast({
                title: t('dialog.park.error'), body: message,
                sessionId: props.sessionId, url: `/sessions/${props.sessionId}`,
            })}
            centerTitle
        />
    )
}
