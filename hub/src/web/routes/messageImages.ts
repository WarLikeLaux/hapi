import { makeMessageImageReference, type DecryptedMessage } from '@hapi/protocol'

const inlineImage = /^data:(image\/[a-z0-9][a-z0-9.+-]*);base64,/i
const imageUrlFields = new Set(['previewUrl', 'url', 'image_url'])

function visitImageUrls(
    value: unknown,
    visit: (value: string, mimeType: string, payloadOffset: number) => string
): unknown {
    if (Array.isArray(value)) {
        return value.map(item => visitImageUrls(item, visit))
    }
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(Object.entries(value).map(([key, child]) => {
        if (typeof child === 'string') {
            const match = imageUrlFields.has(key) ? inlineImage.exec(child) : null
            return [key, match ? visit(child, match[1].toLowerCase(), match[0].length) : child]
        }
        return [key, visitImageUrls(child, visit)]
    }))
}

export function referenceMessageImages(message: DecryptedMessage): DecryptedMessage {
    let count = 0
    const content = visitImageUrls(message.content, () => makeMessageImageReference(message.id, count++))
    return count ? { ...message, content } : message
}

export function readMessageImage(content: unknown, index: number): { mimeType: string; data: string } | null {
    let currentIndex = 0
    let image: { mimeType: string; data: string } | null = null
    visitImageUrls(content, (value, mimeType, offset) => {
        if (currentIndex++ === index) image = { mimeType, data: value.slice(offset) }
        return value
    })
    return image
}
