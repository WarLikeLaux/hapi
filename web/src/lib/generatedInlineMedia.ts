export function isInlineVideoMimeType(mimeType: string | null | undefined): boolean {
    return typeof mimeType === 'string' && mimeType.startsWith('video/')
}

export function isInlineAudioMimeType(mimeType: string | null | undefined): boolean {
    return typeof mimeType === 'string' && mimeType.startsWith('audio/')
}

export function isInlineImageMimeType(mimeType: string | null | undefined): boolean {
    return mimeType == null || mimeType.startsWith('image/')
}

export function imageDisplayCaption(fileName: string): string {
    return fileName.replace(/\.(?:png|jpe?g|gif|webp|avif|svg|bmp)$/i, '') || fileName
}

export type InlineMediaLabelKey =
    | 'media.displayed.video'
    | 'media.displayed.audio'
    | 'media.displayed.image'
    | 'media.displayed.file'

export function inlineMediaLabelKey(mimeType: string | null | undefined): InlineMediaLabelKey {
    if (isInlineVideoMimeType(mimeType)) return 'media.displayed.video'
    if (isInlineAudioMimeType(mimeType)) return 'media.displayed.audio'
    if (isInlineImageMimeType(mimeType)) return 'media.displayed.image'
    return 'media.displayed.file'
}

export const playableMimeTypes = new Map(Object.entries({
    mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac',
    oga: 'audio/ogg', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
    weba: 'audio/webm', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    m4v: 'video/mp4', ogv: 'video/ogg', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
    mpeg: 'video/mpeg', mpg: 'video/mpeg', '3gp': 'video/3gpp',
}))

export function playableMimeType(fileName: string, mimeType?: string | null): string | undefined {
    const mime = mimeType?.split(';')[0].trim().toLowerCase()
    if (mime && (isInlineAudioMimeType(mime) || isInlineVideoMimeType(mime))) return mime
    if (mime && mime !== 'application/octet-stream' && mime !== 'application/ogg') return
    const extension = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]
    return extension ? playableMimeTypes.get(extension.toLowerCase()) : undefined
}
