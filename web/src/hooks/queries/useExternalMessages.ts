import { useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ExternalMessagesResponse } from '@hapi/protocol/messengers'
import type { ApiClient } from '@/api/client'
import { queryKeys } from '@/lib/query-keys'

const INITIAL_SIZE = 10
const PAGE_SIZE = 30

export function useExternalMessages(api: ApiClient | null, conversationId: string) {
    const client = useQueryClient()
    const queryKey = queryKeys.externalMessages(conversationId)
    // The pane is keyed by conversation. Keep the flat snapshot used by sends,
    // reactions and playback, refreshing the expanded window on SSE updates.
    const size = useRef(INITIAL_SIZE)
    const snapshot = useQuery({
        queryKey,
        queryFn: () => size.current === INITIAL_SIZE
            ? api!.getExternalMessages(conversationId)
            : api!.getExternalMessages(conversationId, { limit: size.current }),
        // A previous visit may have expanded the shared cache.
        select: data => data.messages.length > size.current
            ? { ...data, messages: data.messages.slice(-size.current), hasOlder: true }
            : data,
        enabled: Boolean(api),
        refetchOnMount: 'always'
    })
    const older = useMutation({
        mutationFn: (before: string) => api!.getExternalMessages(conversationId, {
            before, limit: PAGE_SIZE, markRead: false, refresh: false
        }),
        onSuccess: (page, before) => {
            client.setQueryData<ExternalMessagesResponse>(queryKey, current => {
                if (!current || current.messages[0]?.providerMessageId !== before) return current
                const messages = [...page.messages, ...current.messages]
                size.current = Math.min(100, Math.max(INITIAL_SIZE, messages.length))
                const participants = new Map([...page.participants, ...current.participants].map(item => [item.id, item]))
                return { messages, participants: [...participants.values()], hasOlder: page.hasOlder }
            })
            // A concurrent refresh may still be fetching the smaller window.
            if (client.isFetching({ queryKey })) void client.invalidateQueries({ queryKey })
        }
    })
    const loadOlder = () => {
        const before = snapshot.data?.messages[0]?.providerMessageId
        if (!before || !snapshot.data?.hasOlder || older.isPending || snapshot.isFetching) return
        older.mutate(before)
    }
    return { ...snapshot, loadOlder, loadingOlder: older.isPending, olderFailed: older.isError }
}
