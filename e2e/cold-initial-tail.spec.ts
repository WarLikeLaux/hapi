import { expect, test } from '@playwright/test'

test('cold sessions keep the 50-record fast path when recent exchanges fit', async ({ page }) => {
    await page.goto('/e2e-fixtures/history-load-fixture.html?coldInitial=1&navigationShell=1')
    const viewport = page.locator('.app-scroll-y')
    await expect(viewport).toBeVisible()

    await expect.poll(async () => await page.evaluate(() => window.__probe.requests.length)).toBeGreaterThan(0)
    await expect.poll(async () => await page.evaluate(() => ({
        direction: window.__probe.requests[0]?.direction ?? null,
        limit: window.__probe.requests[0]?.limit ?? null,
        childCount: document.querySelector('.happy-thread-messages')?.childElementCount ?? 0
    }))).toEqual({
        direction: 'latest',
        limit: 50,
        childCount: expect.any(Number)
    })

    await expect(page.getByText('Fixture message 1200', { exact: true })).toBeVisible()

    // The latest page already contains several exchanges.
    await expect.poll(async () => await page.evaluate(
        () => window.__probe.requests.filter((request) => request.direction === 'before').length
    )).toBe(0)

    // Call the same loadMore callback that the top sentinel invokes. The
    // dedicated history-load suite covers pointer and scroll gestures.
    await page.evaluate(() => window.__probe.loadMore())

    await expect.poll(async () => await page.evaluate(() => {
        const older = window.__probe.requests.filter((request) => request.direction === 'before')
        return older[0]?.limit ?? null
    })).toBe(200)
})
