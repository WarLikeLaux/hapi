import { describe, expect, it } from 'vitest'
import { selectMobileSessionHeaderSecondary } from './sessionHeaderMobileMetadata'

describe('selectMobileSessionHeaderSecondary', () => {
    it('prefers the branch over other secondary details', () => {
        expect(selectMobileSessionHeaderSecondary({ branch: true, model: true, updatedAt: true })).toBe('branch')
    })

    it('prioritizes the project label when it is available', () => {
        expect(selectMobileSessionHeaderSecondary({ project: true, updatedAt: true })).toBe('project')
    })

    it('keeps the model ahead of timestamps and worktree information', () => {
        expect(selectMobileSessionHeaderSecondary({ model: true, updatedAt: true, worktree: true })).toBe('model')
    })

    it('uses the next enabled and available detail when the branch is absent', () => {
        expect(selectMobileSessionHeaderSecondary({ lastActive: true, updatedAt: true })).toBe('lastActive')
        expect(selectMobileSessionHeaderSecondary({ fastMode: true, updatedAt: true, createdAt: true, worktree: true })).toBe('fastMode')
        expect(selectMobileSessionHeaderSecondary({ updatedAt: true, createdAt: true, worktree: true })).toBe('createdAt')
        expect(selectMobileSessionHeaderSecondary({ worktree: true, fastMode: true })).toBe('fastMode')
    })

    it('returns no secondary detail when none are available', () => {
        expect(selectMobileSessionHeaderSecondary({})).toBeNull()
    })
})
