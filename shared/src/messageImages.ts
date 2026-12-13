const MESSAGE_IMAGE_PREFIX = 'hapi-message-image:'

export function makeMessageImageReference(messageId: string, index: number): string {
    return `${MESSAGE_IMAGE_PREFIX}${encodeURIComponent(messageId)}:${index}`
}

export function parseMessageImageReference(reference: string): { messageId: string; index: number } | null {
    if (!reference.startsWith(MESSAGE_IMAGE_PREFIX)) return null
    const match = /^([^:]+):(\d+)$/.exec(reference.slice(MESSAGE_IMAGE_PREFIX.length))
    if (!match) return null
    try {
        const index = Number(match[2])
        return Number.isSafeInteger(index) ? { messageId: decodeURIComponent(match[1]), index } : null
    } catch {
        return null
    }
}
