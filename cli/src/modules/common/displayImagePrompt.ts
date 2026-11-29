import { trimIdent } from '@/utils/trimIdent';

export function buildDisplayMediaInstruction(toolPrefix: string): string {
    return `Show files by absolute path: ${toolPrefix}display_image, ${toolPrefix}display_video, ${toolPrefix}display_media.`;
}

export const DISPLAY_IMAGE_PROMPT_CURSOR = trimIdent(`
    When you create or find a local image file that the human user should see, call the tool "display_image" with the absolute filesystem path so HAPI can show it inline.
    Supply a short, meaningful title describing each image in the title argument, using context you actually know; do not invent details.
    This tool sends the image to the human user for inline display in HAPI. It is not an image-reading or image-understanding tool: it does not provide image input to the model and cannot be used to read, inspect, or analyze image contents.
`);

export const DISPLAY_VIDEO_PROMPT_CURSOR = trimIdent(`
    When you create or find a local mp4 or webm recording the user should see, call the tool "display_video" with the absolute filesystem path so HAPI can show it inline.
`);

export const DISPLAY_MEDIA_PROMPT_CURSOR = trimIdent(`
    When you create or find a local audio file or other non-image file that the user should receive, call the tool "display_media" with the absolute filesystem path so HAPI can show a player or download card.
`);
