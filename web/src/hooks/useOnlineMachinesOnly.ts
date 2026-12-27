import { useCallback, useEffect, useState } from 'react'

const KEY = 'hapi-session-list-online-machines-only'
const CHANGE = 'hapi-session-list-online-machines-only-changed'

function readPreference(): boolean {
    try { return typeof window !== 'undefined' && localStorage.getItem(KEY) === 'true' } catch { return false }
}

export function useOnlineMachinesOnly() {
    const [onlineMachinesOnly, setShow] = useState(readPreference)
    useEffect(() => {
        const refresh = () => setShow(readPreference())
        const onChange = (event: Event) => setShow((event as CustomEvent<boolean>).detail)
        const onStorage = (event: StorageEvent) => { if (event.key === KEY || event.key === null) refresh() }
        window.addEventListener('storage', onStorage)
        window.addEventListener(CHANGE, onChange)
        return () => { window.removeEventListener('storage', onStorage); window.removeEventListener(CHANGE, onChange) }
    }, [])
    const setOnlineMachinesOnly = useCallback((value: boolean) => {
        try { if (value) localStorage.setItem(KEY, 'true'); else localStorage.removeItem(KEY) } catch { /* preference is best effort */ }
        setShow(value)
        window.dispatchEvent(new CustomEvent(CHANGE, { detail: value }))
    }, [])
    return { onlineMachinesOnly, setOnlineMachinesOnly }
}
