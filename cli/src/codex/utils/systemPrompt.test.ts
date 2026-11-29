import { describe, expect, it } from 'vitest'
import { TITLE_INSTRUCTION } from './systemPrompt'

describe('Codex title instruction', () => {
    it('points long-running sessions to the title tool and preserves protected titles', () => {
        expect(TITLE_INSTRUCTION).toContain('functions.hapi__change_title')
        expect(TITLE_INSTRUCTION).toContain('concise Russian title')
        expect(TITLE_INSTRUCTION).toContain('Preserve user-set and pinned titles')
    })
})
