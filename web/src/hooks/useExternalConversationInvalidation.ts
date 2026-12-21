import { useCallback, useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'

/** Combine nearby SSE updates without postponing refresh indefinitely during a stream. */
export function useExternalConversationInvalidation(): (includeCandidates?: boolean) => void {
    const queryClient = useQueryClient()
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const candidates = useRef(false)

    useEffect(() => () => {
        if (timer.current !== null) clearTimeout(timer.current)
    }, [])

    return useCallback((includeCandidates = false) => {
        candidates.current ||= includeCandidates
        if (timer.current !== null) return
        timer.current = setTimeout(() => {
            timer.current = null
            void queryClient.invalidateQueries({ queryKey: queryKeys.externalConversations })
            if (candidates.current) {
                candidates.current = false
                void queryClient.invalidateQueries({ queryKey: ['messenger-candidates'] })
            }
        }, 50)
    }, [queryClient])
}
