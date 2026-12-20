import { isObject } from '@hapi/protocol'
import type { ThreadAssistantMessagePart } from '@assistant-ui/react'
import type { VisibleChatBlock } from '@/chat/toolGroups'
import { playableMimeType } from './generatedInlineMedia'
import { resolveMarkdownFileLink } from './markdown-file-assets'

export type MediaReference = { fileName: string; mimeType: string; path: string; remote?: boolean }

export function resolveMedia(raw: string, workspacePath?: string | null, mime?: string, name?: string): MediaReference | null {
    const target = resolveMarkdownFileLink('.hapi-chat.md', raw, { workspacePath })
    if (target.kind !== 'local' && target.kind !== 'remote') return null
    const remote = target.kind === 'remote'
    const path = remote ? target.href : target.path
    let fileName = path.split(/[?#]/)[0].split(/[/\\]/).pop() ?? ''
    if (remote) {
        try {
            const url = new URL(path, 'https://localhost')
            if (url.username || url.password) return null
            fileName = decodeURIComponent(url.pathname.split('/').pop() ?? '')
        } catch { return null }
    }
    fileName = name || fileName
    if (!mime && /^\.[^.]+$/.test(fileName)) return null
    const mimeType = playableMimeType(fileName, mime)
    return mimeType ? { path, remote, fileName, mimeType } : null
}

// Leave the original prose and links intact. Pick the destination rather than
// the label, and skip fenced source examples entirely.
export function textMedia(text: string, workspacePath?: string | null): MediaReference[] {
    const media = new Map<string, MediaReference>()
    const tokens = /\x60{3}[\s\S]*?(?:\x60{3}|$)|~~~[\s\S]*?(?:~~~|$)|!?\[[^\[\]\n]*\]\(<?([^>\n)]+)>?\)|\x60([^\x60\n]+)\x60|"([^"\n]+)"|(?<![^\s(<"'«])([^\s<>"'«»\x60]+)/g
    for (const match of text.matchAll(tokens)) {
        const value = match[1] ?? match[2] ?? match[3] ?? match[4]?.replace(/[.,;:!?)}\]]+$/, '').replace(/^\*+|\*+$/g, '')
        if (!value || !value.includes('.')) continue
        const ref = resolveMedia(value, workspacePath)
        if (ref) media.set(ref.path, ref)
    }
    return [...media.values()]
}

// Tool cards can be grouped or moved into Show work. Surface returned files
// outside that disclosure, without scanning commands, arguments or logs.
export function assistantMedia(parts: readonly ThreadAssistantMessagePart[], workspacePath?: string | null) {
    const refs = new Map<string, MediaReference>()
    const displayed = new Set<string>()
    const add = (ref: MediaReference | null) => { if (ref) refs.set(ref.path, ref) }
    function result(value: unknown) {
        if (Array.isArray(value)) return value.forEach(result)
        if (typeof value === 'string') {
            if (!/^Displayed (?:media|audio|video): /.test(value)) textMedia(value, workspacePath).forEach(add)
            return
        }
        if (!isObject(value)) return
        const path = value.path ?? value.filePath ?? value.url ?? value.uri
        const mime = typeof value.mimeType === 'string' ? value.mimeType : undefined
        const filename = value.fileName ?? value.filename ?? value.name
        const name = typeof filename === 'string' ? filename : undefined
        const data = value.data ?? value.blob
        if (typeof data === 'string' && mime && /^(audio|video)\/[\w.+-]+$/i.test(mime) && /^[a-z0-9+/]+=*$/i.test(data)) {
            add({ path: `data:${mime};base64,${data}`, fileName: name ?? mime, mimeType: mime.toLowerCase(), remote: true })
        } else if (typeof path === 'string') {
            add(resolveMedia(path, workspacePath, mime, name))
        }
        if (value.type === 'text') result(value.text)
        if (value.content) result(value.content)
        if (value.resource) result(value.resource)
        if (value.files) result(value.files)
    }
    for (const part of parts) {
        if (part.type === 'text') textMedia(part.text, workspacePath).forEach(add)
        if (part.type !== 'tool-call') continue
        const block = part.artifact as VisibleChatBlock | undefined
        if (block?.kind === 'generated-image') displayed.add(block.fileName)
        else if (block?.kind === 'tool-group') {
            for (const { tool } of block.tools) if (tool.state === 'completed') result(tool.result)
        } else if (!part.isError) result(part.result)
    }
    return [...refs.values()].filter(ref => ref.remote || !displayed.has(ref.path))
}
