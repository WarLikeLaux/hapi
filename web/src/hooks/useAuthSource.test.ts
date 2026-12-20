import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useAuthSource } from './useAuthSource'

const BASE = 'https://hub.example.com'
const TOKEN_KEY = `hapi_access_token::${BASE}`
describe('useAuthSource Cloudflare Access', () => {
    beforeEach(() => localStorage.clear())
    afterEach(() => localStorage.clear())

    it('tries Cloudflare Access silently on the page origin when no credential is stored', () => {
        const { result } = renderHook(() => useAuthSource(window.location.origin))
        expect(result.current.authSource).toEqual({ type: 'cloudflareAccess' })
        expect(result.current.isLoading).toBe(false)
    })

    it('does not probe a hub on another origin, which never receives the Access cookie', () => {
        const { result } = renderHook(() => useAuthSource(BASE))
        expect(result.current.authSource).toBeNull()
        expect(result.current.isLoading).toBe(false)
    })

    it('prefers a stored access token and does not retry after sign-out', () => {
        localStorage.setItem(TOKEN_KEY, 'saved')
        const { result } = renderHook(() => useAuthSource(BASE))
        expect(result.current.authSource).toEqual({ type: 'accessToken', token: 'saved' })

        act(() => result.current.clearAuth())
        expect(result.current.authSource).toBeNull()
    })
})
