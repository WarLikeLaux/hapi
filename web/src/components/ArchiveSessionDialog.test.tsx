import { StrictMode, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/lib/i18n-context'
import { ToastProvider, useToast } from '@/lib/toast-context'
import { ArchiveSessionDialog } from './ArchiveSessionDialog'

afterEach(cleanup)

function pendingArchive() {
    let resolve!: () => void
    let reject!: (error: Error) => void
    const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail })
    return { promise, resolve, reject }
}

function Harness(props: { confirm: () => Promise<void>; unmountOnClose?: boolean }) {
    const [open, setOpen] = useState(true)
    const [pending, setPending] = useState(false)
    const { toasts } = useToast()
    return <>
        {open || !props.unmountOnClose ? <ArchiveSessionDialog
            isOpen={open} onClose={() => setOpen(false)}
            sessionId="session-1" sessionName="My session" active
            isPending={pending} onConfirm={async () => {
                setPending(true)
                try { await props.confirm() } finally { setPending(false) }
            }}
        /> : null}
        {toasts.map(toast => <div key={toast.id} role="alert">{toast.title}: {toast.body}</div>)}
    </>
}

function view(confirm: () => Promise<void>, unmountOnClose = false) {
    return <StrictMode><I18nProvider><ToastProvider>
        <Harness confirm={confirm} unmountOnClose={unmountOnClose} />
    </ToastProvider></I18nProvider></StrictMode>
}

describe('ArchiveSessionDialog', () => {
    it('closes on confirmation while the stop request is still in flight', async () => {
        const archive = pendingArchive()
        const confirm = vi.fn(() => archive.promise)
        render(view(confirm))
        fireEvent.click(screen.getByRole('button', { name: 'Stop session' }))
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(confirm).toHaveBeenCalledTimes(1)
        await act(async () => archive.resolve())
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it.each([false, true])('surfaces a failure after confirmation (unmount=%s)', async (unmountOnClose) => {
        const archive = pendingArchive()
        const confirm = vi.fn(() => archive.promise)
        render(view(confirm, unmountOnClose))
        fireEvent.click(screen.getByRole('button', { name: 'Stop session' }))
        await act(async () => archive.reject(new Error('Session process is still running')))
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm that the session stopped: Session process is still running')
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(confirm).toHaveBeenCalledTimes(1)
    })
})
