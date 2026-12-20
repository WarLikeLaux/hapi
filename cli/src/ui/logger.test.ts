import { afterEach, expect, it, vi } from 'vitest'
import { logger } from './logger'

afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
})

it('skips large JSON inspection entirely outside debug mode', () => {
    vi.stubEnv('DEBUG', undefined)
    const timestamp = vi.spyOn(logger, 'localTimezoneTimestamp')
    const read = vi.fn()
    logger.debugLargeJson('event', { get payload() { return read() } })
    expect(read).not.toHaveBeenCalled()
    expect(timestamp).not.toHaveBeenCalled()
})
