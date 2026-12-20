import { isObject } from '@hapi/protocol'
import type { RecoverDisplayedMediaRequest } from '@hapi/protocol/apiTypes'
import type { StoredMessage } from '../store/types'

function agentData(value: unknown) {
    if (!isObject(value) || value.role !== 'agent' || !isObject(value.meta) || value.meta.sentFrom !== 'cli') return
    const content = value.content
    if (isObject(content) && isObject(content.data)) return content.data
    return undefined
}

// Internal view_image inspections are never shown as chat attachments. MCP
// already uploads before publishing. Other agent tool results may still live
// only in the CLI's bounded in-memory cache until the first browser opens them.
export function pendingGeneratedMediaId(content: unknown): string | undefined {
    const data = agentData(content)
    if (data?.type !== 'generated-image' || typeof data.imageId !== 'string') return
    if (isObject(data.source) && (data.source.ingress === 'mcp' || data.source.toolName === 'view_image')) return
    return data.imageId
}

// An image id alone is not proof of an original path. Resolve the old MCP
// publication from the session's own contiguous call, attachment and receipt,
// even if they fell on different pages in the browser.
export function displayedMediaSource(
    rows: StoredMessage[], messageId: string, imageId: string, cwd: string
): (RecoverDisplayedMediaRequest & { fileName: string }) | undefined {
    const [before, target, after] = rows
    if (!before || !target || !after || target.id !== messageId
        || before.sessionId !== target.sessionId || after.sessionId !== target.sessionId
        || before.seq + 1 !== target.seq || after.seq !== target.seq + 1) return
    const call = agentData(before.content)
    const media = agentData(target.content)
    const result = agentData(after.content)
    if (media?.type !== 'generated-image' || media.imageId !== imageId
        || !isObject(media.source) || media.source.ingress !== 'mcp'
        || typeof media.fileName !== 'string' || typeof media.mimeType !== 'string'
        || !/^(image|audio|video)\//.test(media.mimeType)) return
    const tool = media.source.toolName
    if (tool !== 'display_image' && tool !== 'display_video' && tool !== 'display_media') return
    if (call?.type !== 'tool-call' || call.name !== 'mcp__hapi__' + tool
        || typeof call.callId !== 'string' || !call.callId || !isObject(call.input) || typeof call.input.path !== 'string'
        || result?.type !== 'tool-call-result' || result.callId !== call.callId || result.is_error !== false
        || !isObject(result.output) || !Array.isArray(result.output.content)
        || result.output.content[0]?.text !== 'Displayed ' + tool.slice(8) + ': ' + media.fileName) return
    return {
        sessionId: target.sessionId, cwd, path: call.input.path, displayedAt: target.createdAt,
        tool, mimeType: media.mimeType, fileName: media.fileName,
    }
}
