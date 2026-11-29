import { describe, expect, it } from 'vitest'
import { DISPLAY_IMAGE_PROMPT_CURSOR } from './displayImagePrompt'

describe('Cursor image display prompt', () => {
    it('sends local images to the user without feeding them back to the model', () => {
        expect(DISPLAY_IMAGE_PROMPT_CURSOR).toContain('"display_image"')
        expect(DISPLAY_IMAGE_PROMPT_CURSOR).toContain('absolute filesystem path')
        expect(DISPLAY_IMAGE_PROMPT_CURSOR).toContain('sends the image to the human user')
        expect(DISPLAY_IMAGE_PROMPT_CURSOR).toContain('does not provide image input to the model')
    })
})
