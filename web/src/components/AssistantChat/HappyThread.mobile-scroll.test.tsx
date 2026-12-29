import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ComponentProps, PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/lib/i18n-context'

vi.mock('@/hooks/queries/useMachines', () => ({
    useMachines: () => ({ machines: [] })
}))

vi.mock('@assistant-ui/react', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@assistant-ui/react')>()
    return {
        ...actual,
        useAuiState: (selector: (state: unknown) => unknown) => selector({
            thread: { extras: undefined }
        }),
        unstable_useThreadMessageIds: () => [],
        ThreadPrimitive: {
            ...actual.ThreadPrimitive,
            Root: ({ children, className }: PropsWithChildren<{ className?: string }>) => (
                <div className={className}>{children}</div>
            ),
            Viewport: ({ children }: PropsWithChildren) => children,
            Messages: () => null
        }
    }
})

import { HappyThread } from '@/components/AssistantChat/HappyThread'
import type { ApiClient } from '@/api/client'
import type { Session } from '@/types/api'

const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo')
const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
const originalResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
let resizeCallbacks: Array<() => void> = []

class TestResizeObserver {
    constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(() => callback([], this as unknown as ResizeObserver))
    }

    observe() {}

    disconnect() {}
}

function renderThread(onViewModeChange = vi.fn(), unseenCount = 0) {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } }
    })
    const renderHappyThread = (forceScrollToken: number, overrides?: Partial<ComponentProps<typeof HappyThread>>) => (
        <QueryClientProvider client={queryClient}>
            <I18nProvider>
                <HappyThread
                    api={{ getHubSettings: vi.fn().mockResolvedValue({ sessionSummaryContract: false, sessionSummaryInChat: false }) } as unknown as ApiClient}
                    session={{ metadata: {} } as Session}
                    sessionId="mobile-scroll-session"
                    metadata={null}
                    disabled={false}
                    onRefresh={vi.fn()}
                    onViewModeChange={onViewModeChange}
                    isSyncingTail={false}
                    messagesWarning={null}
                    hasMoreMessages={false}
                    isLoadingMoreMessages={false}
                    onLoadMore={vi.fn().mockResolvedValue({ status: 'exhausted' })}
                    onCancelLoadMore={vi.fn()}
                    unseenCount={unseenCount}
                    rawMessagesCount={1}
                    normalizedMessagesCount={1}
                    messagesVersion={1}
                    historyVersion={0}
                    forceScrollToken={forceScrollToken}
                    outlineOpen={false}
                    outlineItems={[]}
                    onOutlineOpenChange={vi.fn()}
                    {...overrides}
                />
            </I18nProvider>
        </QueryClientProvider>
    )
    const result = render(renderHappyThread(0))
    const viewport = result.container.querySelector<HTMLElement>('.chat-scroll-y')
    if (!viewport) {
        throw new Error('Chat viewport was not rendered')
    }
    Object.defineProperties(viewport, {
        scrollHeight: { configurable: true, value: 1_232 },
        clientHeight: { configurable: true, value: 530 }
    })
    act(() => {
        vi.advanceTimersByTime(0)
    })
    return {
        ...result,
        viewport,
        onViewModeChange,
        rerenderThread: (forceScrollToken: number, overrides?: Partial<ComponentProps<typeof HappyThread>>) =>
            result.rerender(renderHappyThread(forceScrollToken, overrides))
    }
}

beforeEach(() => {
    vi.useFakeTimers()
    resizeCallbacks = []
    Object.defineProperty(globalThis, 'ResizeObserver', {
        configurable: true,
        value: TestResizeObserver
    })
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
        configurable: true,
        writable: true,
        value(this: HTMLElement, options: ScrollToOptions | number, y?: number) {
            const requestedTop = typeof options === 'number' ? y ?? 0 : options.top ?? 0
            const maxScrollTop = Math.max(0, this.scrollHeight - this.clientHeight)
            this.scrollTop = Math.min(Math.max(0, requestedTop), maxScrollTop)
        }
    })
})

afterEach(() => {
    cleanup()
    vi.clearAllTimers()
    vi.useRealTimers()
    if (originalScrollTo) {
        Object.defineProperty(HTMLElement.prototype, 'scrollTo', originalScrollTo)
    } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
    }
    if (originalScrollIntoView) {
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView)
    } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    }
    if (originalResizeObserver) {
        Object.defineProperty(globalThis, 'ResizeObserver', originalResizeObserver)
    } else {
        Reflect.deleteProperty(globalThis, 'ResizeObserver')
    }
})

describe('mobile initial scroll settling', () => {
    it('bottom-aligns a short initial message window while older history loads', () => {
        const { container } = renderThread()
        const content = container.querySelector('.chat-scroll-content')

        expect(content).toHaveClass('min-h-full', 'flex', 'flex-col', 'justify-end')
    })

    it('does not reopen the live tail when the browser clamps a shortened history window', () => {
        const { viewport, onViewModeChange, rerenderThread } = renderThread()
        fireEvent.wheel(viewport, { deltaY: -120 })
        viewport.scrollTop = 500
        fireEvent.scroll(viewport)
        expect(onViewModeChange).toHaveBeenLastCalledWith('history')

        rerenderThread(0, { readingHistory: true, hasNewerMessages: true })
        Object.defineProperty(viewport, 'scrollHeight', { value: viewport.clientHeight })
        viewport.scrollTop = 0
        fireEvent.scroll(viewport)
        expect(onViewModeChange).toHaveBeenLastCalledWith('history')

        Object.defineProperty(viewport, 'scrollHeight', { value: viewport.clientHeight + 200 })
        rerenderThread(0, { readingHistory: true, hasNewerMessages: true, messagesVersion: 2 })
        expect(viewport.scrollTop).toBe(0)

        rerenderThread(1, { readingHistory: true, hasNewerMessages: true })
        expect(onViewModeChange).toHaveBeenLastCalledWith('tail')
    })

    it.each([false, true])('remembers an upward gesture during sync unless reversed=%s', async (reverse) => {
        const { viewport, rerenderThread } = renderThread()
        Object.defineProperty(viewport, 'scrollHeight', { value: viewport.clientHeight })
        viewport.scrollTop = 0
        const onLoadMore = vi.fn().mockResolvedValue({ kind: 'stopped', reason: 'exhausted' })
        const props = { hasMoreMessages: true, onLoadMore }
        rerenderThread(0, { ...props, isSyncingTail: true })
        fireEvent.wheel(viewport, { deltaY: -120 })
        if (reverse) fireEvent.wheel(viewport, { deltaY: 120 })
        expect(onLoadMore).not.toHaveBeenCalled()
        rerenderThread(0, props)
        expect(onLoadMore).toHaveBeenCalledTimes(reverse ? 0 : 1)
    })

    it.each(['wheel', 'touch'])('continues a %s past folded pages until there is room to scroll up', async (gesture) => {
        const { viewport, rerenderThread } = renderThread()
        Object.defineProperty(viewport, 'scrollHeight', { value: viewport.clientHeight })
        viewport.scrollTop = 0
        let historyVersion = 0
        const onLoadMore = vi.fn(async () => ({
            kind: 'applied' as const, historyVersion: ++historyVersion, hasMore: true, addedRenderableCount: 1
        }))
        const props = { hasMoreMessages: true, messagesResourceBudgetReached: true, onLoadMore }
        rerenderThread(0, props)
        await act(async () => {
            if (gesture === 'wheel') {
                fireEvent.wheel(viewport, { deltaY: -120 })
            } else {
                fireEvent.touchStart(viewport, { touches: [{ clientY: 100 }] })
                fireEvent.touchMove(viewport, { touches: [{ clientY: 190 }] })
                fireEvent.touchEnd(viewport)
            }
        })
        expect(onLoadMore).toHaveBeenCalledTimes(1)
        const history = { ...props, readingHistory: true, hasNewerMessages: true }
        rerenderThread(0, { ...history, historyVersion: 1 })
        await act(() => vi.advanceTimersByTimeAsync(100))
        expect(onLoadMore).toHaveBeenCalledTimes(2)

        Object.defineProperty(viewport, 'scrollHeight', { value: viewport.clientHeight + 320 })
        rerenderThread(0, { ...history, historyVersion: 2 })
        await act(() => vi.advanceTimersByTimeAsync(100))
        expect(viewport.scrollTop).toBe(320)
        expect(onLoadMore).toHaveBeenCalledTimes(2)
    })

    it('checks the final keyboard position before clearing intent at scrollend', () => {
        const { container, viewport } = renderThread()
        const sentinel = container.querySelector('.chat-scroll-content > [aria-hidden="true"]')!
        vi.spyOn(sentinel, 'getBoundingClientRect').mockImplementation(() => ({
            top: -viewport.scrollTop,
            bottom: 1 - viewport.scrollTop
        } as DOMRect))
        fireEvent.keyDown(viewport, { key: 'Home' })
        fireEvent.keyUp(viewport, { key: 'Home' })
        act(() => {
            vi.advanceTimersByTime(1_000)
        })
        viewport.scrollTop = 0
        fireEvent(viewport, new Event('scrollend'))
        act(() => {
            vi.advanceTimersByTime(1_800)
        })
        expect(viewport.scrollTop).toBe(0)
    })

    it.each([false, true])('keeps delayed keyboard intent only until scrollend (ended=%s)', (ended) => {
        const { container, viewport, onViewModeChange } = renderThread()
        const sentinel = container.querySelector('.chat-scroll-content > [aria-hidden="true"]')!
        vi.spyOn(sentinel, 'getBoundingClientRect').mockImplementation(() => ({
            top: -viewport.scrollTop,
            bottom: 1 - viewport.scrollTop
        } as DOMRect))

        fireEvent.keyDown(viewport, { key: 'Home' })
        fireEvent.keyUp(viewport, { key: 'Home' })
        act(() => {
            vi.advanceTimersByTime(1_000)
        })
        if (ended) fireEvent(viewport, new Event('scrollend'))
        viewport.scrollTop = 520
        fireEvent.scroll(viewport)
        act(() => {
            vi.advanceTimersByTime(1_800)
        })

        expect(viewport.scrollTop).toBe(ended ? 702 : 520)
        if (!ended) expect(onViewModeChange).toHaveBeenLastCalledWith('history')
    })

    it('does not snap back after pointer cancellation ends a touch swipe', () => {
        const { viewport, onViewModeChange } = renderThread()
        expect(viewport.scrollTop).toBe(702)

        const pointerDown = new Event('pointerdown', { bubbles: true })
        Object.defineProperties(pointerDown, {
            button: { value: 0 },
            pointerType: { value: 'touch' }
        })
        fireEvent(viewport, pointerDown)
        const pointerCancel = new Event('pointercancel', { bubbles: true })
        Object.defineProperty(pointerCancel, 'pointerType', { value: 'touch' })
        fireEvent(viewport, pointerCancel)

        viewport.scrollTop = 520
        fireEvent.scroll(viewport)
        act(() => {
            vi.advanceTimersByTime(1_800)
        })

        expect(viewport.scrollTop).toBe(520)
        expect(onViewModeChange).toHaveBeenLastCalledWith('history')
    })

    it('keeps settling for non-explicit non-zero layout movement', () => {
        const { viewport, onViewModeChange } = renderThread()

        viewport.scrollTop = 520
        fireEvent.scroll(viewport)
        act(() => {
            vi.advanceTimersByTime(1_800)
        })

        expect(viewport.scrollTop).toBe(702)
        expect(onViewModeChange).not.toHaveBeenCalledWith('history')
    })

    it('does not snap back after a window-captured native scrollbar drag', () => {
        const { viewport, onViewModeChange } = renderThread()
        vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            right: 320,
            bottom: 600
        } as DOMRect)

        fireEvent.mouseDown(window, { button: 0, clientX: 319, clientY: 200 })
        viewport.scrollTop = 520
        fireEvent.scroll(viewport)
        fireEvent.mouseUp(window)
        act(() => {
            vi.advanceTimersByTime(1_800)
        })

        expect(viewport.scrollTop).toBe(520)
        expect(onViewModeChange).toHaveBeenLastCalledWith('history')
    })

    it('ignores captured mouse input outside the chat viewport', () => {
        const { viewport, onViewModeChange } = renderThread()
        vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            right: 320,
            bottom: 600
        } as DOMRect)

        fireEvent.mouseDown(window, { button: 0, clientX: 400, clientY: 200 })
        viewport.scrollTop = 520
        fireEvent.scroll(viewport)
        fireEvent.mouseUp(window)
        act(() => {
            vi.advanceTimersByTime(1_800)
        })

        expect(viewport.scrollTop).toBe(702)
        expect(onViewModeChange).not.toHaveBeenCalledWith('history')
    })

    it('keeps settling after the runtime resets the viewport to the exact top', () => {
        const { viewport, onViewModeChange } = renderThread()

        viewport.scrollTop = 0
        fireEvent.scroll(viewport)
        act(() => {
            vi.advanceTimersByTime(1_800)
        })

        expect(viewport.scrollTop).toBe(702)
        expect(onViewModeChange).not.toHaveBeenCalledWith('history')
    })

    it('recovers an unexpected upward jump after initial settling ends', () => {
        const { container, viewport, onViewModeChange } = renderThread()
        const sentinel = container.querySelector('.chat-scroll-content > [aria-hidden="true"]')!
        // Simulate a layout-driven upward jump that leaves the preload sentinel
        // well above the viewport, which is what real browsers do when content
        // shifts up without a user gesture.
        vi.spyOn(sentinel, 'getBoundingClientRect').mockImplementation(() => ({
            top: -viewport.scrollTop - 500,
            bottom: -viewport.scrollTop - 500 + 1
        } as DOMRect))
        act(() => {
            vi.advanceTimersByTime(1_801)
        })

        viewport.scrollTop = 520
        fireEvent.scroll(viewport)

        expect(viewport.scrollTop).toBe(702)
        expect(onViewModeChange).not.toHaveBeenCalledWith('history')
    })

    it('treats an upward wheel over a nested scroll area as explicit intent', () => {
        const { viewport, onViewModeChange } = renderThread()
        act(() => {
            vi.advanceTimersByTime(1_801)
        })

        const nested = document.createElement('div')
        nested.setAttribute('data-hapi-nested-scroll', 'true')
        viewport.appendChild(nested)
        fireEvent.wheel(nested, { deltaY: -100 })

        // Native chaining moves the chat once the nested area tops out.
        viewport.scrollTop = 520
        fireEvent.scroll(viewport)

        expect(viewport.scrollTop).toBe(520)
        expect(onViewModeChange).toHaveBeenLastCalledWith('history')
    })

    it.each([702, 701.5])('keeps gentle upward wheel steps after following the tail at %s', (start) => {
        const { viewport, onViewModeChange } = renderThread()
        act(() => { vi.advanceTimersByTime(2_000) })
        if (start < 702) {
            fireEvent.wheel(viewport, { deltaY: -102 })
            viewport.scrollTop = 600
            fireEvent.scroll(viewport)
            viewport.scrollTop = start
            fireEvent.scroll(viewport)
        }
        for (let step = 0; step < 10; step++) {
            fireEvent.wheel(viewport, { deltaY: -0.5 })
            viewport.scrollTop -= 0.5
            fireEvent.scroll(viewport)
        }
        expect(viewport.scrollTop).toBe(start - 5)
        expect(onViewModeChange).toHaveBeenLastCalledWith('history')
    })

    it('still allows an explicit upward gesture after initial settling ends', () => {
        const { viewport, onViewModeChange } = renderThread()
        act(() => {
            vi.advanceTimersByTime(1_801)
        })

        const pointerDown = new Event('pointerdown', { bubbles: true })
        Object.defineProperties(pointerDown, {
            button: { value: 0 },
            pointerType: { value: 'mouse' }
        })
        fireEvent(viewport, pointerDown)
        viewport.scrollTop = 520
        fireEvent.scroll(viewport)

        expect(viewport.scrollTop).toBe(520)
        expect(onViewModeChange).toHaveBeenLastCalledWith('history')
    })
})

describe('cached re-entry first frame', () => {
    function renderCacheReentryThread(initial: {
        isSyncingTail: boolean
        cachedTailFirstFrame?: boolean
        isCatchingUpFromCache?: boolean
    }) {
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } }
        })
        let props = {
            isSyncingTail: initial.isSyncingTail,
            isCatchingUpFromCache: initial.isCatchingUpFromCache ?? false,
            cachedTailFirstFrame: initial.cachedTailFirstFrame ?? false
        }
        const renderHappyThread = () => (
            <QueryClientProvider client={queryClient}>
                <I18nProvider>
                    <HappyThread
                        api={{ getHubSettings: vi.fn().mockResolvedValue({ sessionSummaryContract: false, sessionSummaryInChat: false }) } as unknown as ApiClient}
                        session={{ metadata: {} } as Session}
                        sessionId="cache-reentry-session"
                        metadata={null}
                        disabled={false}
                        onRefresh={vi.fn()}
                        onViewModeChange={vi.fn()}
                        isSyncingTail={props.isSyncingTail}
                        isCatchingUpFromCache={props.isCatchingUpFromCache}
                        cachedTailFirstFrame={props.cachedTailFirstFrame}
                        messagesWarning={null}
                        hasMoreMessages={false}
                        isLoadingMoreMessages={false}
                        onLoadMore={vi.fn().mockResolvedValue({ status: 'exhausted' })}
                        onCancelLoadMore={vi.fn()}
                        unseenCount={0}
                        rawMessagesCount={1}
                        normalizedMessagesCount={1}
                        messagesVersion={1}
                        historyVersion={0}
                        forceScrollToken={0}
                        outlineOpen={false}
                        outlineItems={[]}
                        onOutlineOpenChange={vi.fn()}
                    />
                </I18nProvider>
            </QueryClientProvider>
        )
        const result = render(renderHappyThread())
        const viewport = result.container.querySelector<HTMLElement>('.chat-scroll-y')
        if (!viewport) {
            throw new Error('Chat viewport was not rendered')
        }
        Object.defineProperties(viewport, {
            scrollHeight: { configurable: true, value: 1_232 },
            clientHeight: { configurable: true, value: 530 }
        })
        act(() => {
            vi.advanceTimersByTime(0)
        })
        return {
            ...result,
            viewport,
            rerenderThread: (next: Partial<typeof props> = {}) => {
                props = { ...props, ...next }
                result.rerender(renderHappyThread())
            }
        }
    }

    it('lands the first frame at the bottom of a hydrated tail window while the sync is still in flight', () => {
        const { viewport } = renderCacheReentryThread({
            // The composed isSyncingTail stays true until the authoritative
            // latest-page fetch settles (~350-450ms network leg) and never
            // flips in this test: the bottom scroll must not depend on it.
            isSyncingTail: true,
            cachedTailFirstFrame: true,
            isCatchingUpFromCache: true
        })

        act(() => {
            vi.advanceTimersByTime(1_800)
        })

        expect(viewport.scrollTop).toBe(viewport.scrollHeight - viewport.clientHeight)
        expect(viewport.scrollTop).toBe(702)
    })

    it('keeps the settle-first gate for windows without the cached-tail signal', () => {
        const { viewport } = renderCacheReentryThread({
            isSyncingTail: true
        })

        act(() => {
            vi.advanceTimersByTime(3_000)
        })

        // Cold window / retained history window: no rows have been committed
        // to the tail yet, so the viewport must stay parked until the sync
        // settles instead of painting an arbitrary position first.
        expect(viewport.scrollTop).toBe(0)
    })

    it('scrolls to the bottom only once the sync settles without the fast path', () => {
        const { viewport, rerenderThread } = renderCacheReentryThread({
            isSyncingTail: true
        })

        act(() => {
            vi.advanceTimersByTime(3_000)
        })
        expect(viewport.scrollTop).toBe(0)

        // The authoritative fetch settles -> the original gate passes and the
        // initial bottom scroll commits.
        rerenderThread({ isSyncingTail: false })
        act(() => {
            vi.advanceTimersByTime(0)
        })
        expect(viewport.scrollTop).toBe(702)
    })
})

describe('explicit tail scrolling', () => {
    it('renders the unread count inside the compact bottom control', () => {
        const { container } = renderThread(vi.fn(), 7)
        const button = container.querySelector<HTMLButtonElement>('button[aria-label*="7"]')

        expect(button).not.toBeNull()
        expect(button).toHaveClass('rounded-full', 'h-6', 'w-6')
        expect(button).toHaveClass('bg-[var(--app-button)]', 'text-[var(--app-button-text)]')
        expect(button?.querySelector('span')).toHaveClass('translate-y-px')
        expect(button?.textContent).toContain('7')
    })

    it('uses the same smooth end-alignment scroll as outline navigation', () => {
        const scrollIntoView = vi.fn()
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
            configurable: true,
            writable: true,
            value: scrollIntoView
        })
        const { rerenderThread } = renderThread()

        rerenderThread(1)

        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'end', behavior: 'smooth' })
    })

    it('retargets the smooth tail jump when content grows during the animation', () => {
        const scrollIntoView = vi.fn()
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
            configurable: true,
            writable: true,
            value: scrollIntoView
        })
        const { rerenderThread } = renderThread()

        rerenderThread(1)
        expect(scrollIntoView).toHaveBeenCalledTimes(1)

        act(() => {
            resizeCallbacks.at(-1)?.()
        })

        expect(scrollIntoView).toHaveBeenCalledTimes(2)
        expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'end', behavior: 'smooth' })
    })

    it('stays in tail mode through smooth-scroll progress and content growth', () => {
        const { viewport, onViewModeChange, rerenderThread } = renderThread()
        act(() => {
            vi.advanceTimersByTime(1_800)
        })

        const pointerDown = new Event('pointerdown', { bubbles: true })
        Object.defineProperties(pointerDown, {
            button: { value: 0 },
            pointerType: { value: 'mouse' }
        })
        fireEvent(viewport, pointerDown)
        viewport.scrollTop = 400
        fireEvent.scroll(viewport)
        expect(onViewModeChange).toHaveBeenLastCalledWith('history')

        Object.defineProperty(viewport, 'scrollTo', {
            configurable: true,
            value: vi.fn()
        })
        onViewModeChange.mockClear()
        rerenderThread(1)
        expect(onViewModeChange).toHaveBeenLastCalledWith('tail')

        viewport.scrollTop = 500
        fireEvent.scroll(viewport)
        Object.defineProperty(viewport, 'scrollHeight', { configurable: true, value: 1_400 })
        viewport.scrollTop = 650
        fireEvent.scroll(viewport)

        expect(onViewModeChange).not.toHaveBeenCalledWith('history')

        viewport.scrollTop = 870
        fireEvent.scroll(viewport)
        expect(onViewModeChange).not.toHaveBeenCalledWith('history')
    })
})

describe('tail following survives layout-driven movement', () => {
    it('re-pins to the tail when content grows without a user gesture', () => {
        const { viewport, onViewModeChange } = renderThread()
        act(() => {
            vi.advanceTimersByTime(1_800)
        })
        expect(viewport.scrollTop).toBe(702)

        // Streaming assistant output grows the transcript while the viewport
        // sits still, so distanceFromBottom increases without any scroll input.
        Object.defineProperty(viewport, 'scrollHeight', { configurable: true, value: 1_400 })
        fireEvent.scroll(viewport)
        act(() => {
            vi.advanceTimersByTime(0)
        })

        expect(viewport.scrollTop).toBe(870)
        expect(onViewModeChange).not.toHaveBeenCalledWith('history')
    })

    it('re-pins to the tail when the mobile keyboard shrinks the viewport', () => {
        const { viewport, onViewModeChange } = renderThread()
        act(() => {
            vi.advanceTimersByTime(1_800)
        })
        expect(viewport.scrollTop).toBe(702)

        // Opening the keyboard shortens the visual viewport; the browser
        // reports a scroll without any upward gesture from the user.
        Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: 400 })
        fireEvent.scroll(viewport)
        act(() => {
            vi.advanceTimersByTime(0)
        })

        expect(viewport.scrollTop).toBe(832)
        expect(onViewModeChange).not.toHaveBeenCalledWith('history')
    })
})
