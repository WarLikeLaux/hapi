import { beforeEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { DEFAULT_SESSION_HEADER_METADATA, parseSessionHeaderMetadata, useSessionHeaderMetadata } from './useSessionHeaderMetadata'

describe('parseSessionHeaderMetadata', () => {
    beforeEach(() => localStorage.clear())

    it('shows both machine and branch by default', () => {
        expect(parseSessionHeaderMetadata(null)).toEqual(DEFAULT_SESSION_HEADER_METADATA)
        expect(DEFAULT_SESSION_HEADER_METADATA).toMatchObject({
            showLabels: true,
            agent: true,
            agentIcon: true,
            project: true,
            model: true,
            reasoning: true,
            fastMode: true,
            branch: true,
            machine: true,
            lastActive: true,
            createdAt: false,
            updatedAt: false,
            worktree: true,
        })
    })

    it('merges stored booleans with defaults for forward compatibility', () => {
        expect(parseSessionHeaderMetadata(JSON.stringify({ showLabels: false, agentIcon: false, reasoning: false, createdAt: true, model: 'nope' }))).toEqual({
            ...DEFAULT_SESSION_HEADER_METADATA,
            showLabels: false,
            agentIcon: false,
            reasoning: false,
            createdAt: true,
        })
    })

    it('requires an explicit machine preference in shared previews', () => {
        expect(parseSessionHeaderMetadata(null, true).machine).toBe(false)
        expect(parseSessionHeaderMetadata(JSON.stringify({ machine: true }), true).machine).toBe(false)
        expect(parseSessionHeaderMetadata(JSON.stringify({ branch: true, machine: true }), true).machine).toBe(true)
    })

    it('persists machine visibility independently of other setting changes', () => {
        const { result } = renderHook(() => useSessionHeaderMetadata())
        act(() => result.current.setPreference('reasoning', false))
        expect(parseSessionHeaderMetadata(localStorage.getItem('hapi-session-header-metadata'), true).machine).toBe(false)
        act(() => result.current.setPreference('machine', false))
        expect(result.current.preferences.machine).toBe(false)
        act(() => result.current.setPreference('machine', true))
        expect(parseSessionHeaderMetadata(localStorage.getItem('hapi-session-header-metadata'), true).machine).toBe(true)
    })

    it('migrates the previous Agent visibility choice to the icon preference', () => {
        expect(parseSessionHeaderMetadata(JSON.stringify({ agent: false }))).toMatchObject({
            agent: false,
            agentIcon: false,
        })
        expect(parseSessionHeaderMetadata(JSON.stringify({ agent: true }))).toMatchObject({
            agent: true,
            agentIcon: true,
        })
    })

    it('ignores invalid stored values', () => {
        expect(parseSessionHeaderMetadata('{')).toEqual(DEFAULT_SESSION_HEADER_METADATA)
        expect(parseSessionHeaderMetadata('[]')).toEqual(DEFAULT_SESSION_HEADER_METADATA)
    })
})
