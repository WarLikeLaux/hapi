import { describe, expect, it } from 'vitest'
import { parseWindowsNvmeTemperatures } from './windowsNvmeTemperatures'

describe('parseWindowsNvmeTemperatures', () => {
    it('uses the hottest composite reading with the limit of that same NVMe drive', () => {
        expect(parseWindowsNvmeTemperatures('[{"celsius":44,"limit":80},{"celsius":22,"limit":87},null]')).toEqual({
            ssdTemperatureC: 44, ssdTemperatureLimitC: 80,
        })
    })

    it('accepts a measured zero while ignoring an unreported value', () => {
        expect(parseWindowsNvmeTemperatures('[{"celsius":0,"limit":-32768}]')).toEqual({ ssdTemperatureC: 0 })
    })

    it.each(['', '[]', '[null]', '[{"celsius":-32768},{"celsius":"30"}]', '{"temperature": 42}'])(
        'omits SSD temperature for %j',
        (stdout) => expect(parseWindowsNvmeTemperatures(stdout)).toBeUndefined()
    )
})
