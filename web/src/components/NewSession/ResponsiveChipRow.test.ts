import { describe, expect, it } from 'vitest'
import { chipLayout } from './ResponsiveChipRow'

describe('responsive project and model chips', () => {
    it('reserves the ellipsis on the last row only when another option is hidden', () => {
        const widths = [80, 90, 75, 96, 65]
        expect(chipLayout(widths, 190, 8, 32, 2)).toEqual({ count: 3, promote: false })
        expect(chipLayout(widths.slice(0, 4), 190, 8, 32, 2)).toEqual({ count: 4, promote: false })
        expect(chipLayout(widths, 190, 8, 32, 1)).toEqual({ count: 1, promote: false })
        expect(chipLayout(widths, 438, 8, 32, 1)).toEqual({ count: 5, promote: false })
    })

    it('accounts for the selected model width and preserves order if already visible', () => {
        const widths = [80, 70, 90, 160]
        expect(chipLayout(widths, 250, 8, 32, 1, 1)).toEqual({ count: 2, promote: false })
        expect(chipLayout(widths, 250, 8, 32, 1, 3)).toEqual({ count: 1, promote: true })
        expect(chipLayout(widths, 180, 8, 32, 2, 3)).toEqual({ count: 2, promote: true })
        expect(chipLayout(widths, 135, 8, 32, 1, 3)).toEqual({ count: 1, promote: true })
    })
})
