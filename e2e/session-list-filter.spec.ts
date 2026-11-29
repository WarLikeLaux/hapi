import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block' })

for (const width of [1280, 393, 320]) {
    test(`combines working and draft filters at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 320 ? 568 : 844 })
        await page.goto('/e2e-fixtures/session-list-filter-fixture.html')

        const working = page.getByRole('button', { name: 'Working only', exact: true })
        const drafts = page.getByRole('button', { name: 'With drafts only', exact: true })
        await expect(working).toBeInViewport({ ratio: 1 })
        await expect(drafts).toBeInViewport({ ratio: 1 })
        await expect(page.getByRole('button', { name: /Reviewed draft/ })).toBeVisible()

        await working.click()
        await expect(working).toHaveAttribute('aria-pressed', 'true')
        await expect(page.getByRole('button', { name: /Unread without draft/ })).toBeVisible()
        await expect(page.getByRole('button', { name: /Reviewed draft/ })).toHaveCount(0)

        await drafts.click()
        await expect(drafts).toHaveAttribute('aria-pressed', 'true')
        await expect(page.getByRole('button', { name: /HAPI filter integration/ })).toBeVisible()
        await expect(page.getByRole('button', { name: /Unread without draft/ })).toHaveCount(0)

        await drafts.click()
        await working.click()
        await expect(page.getByRole('button', { name: /Reviewed draft/ })).toBeVisible()
        await expect(page.getByRole('button', { name: /Unread without draft/ })).toBeVisible()
    })
}

test('shows localized filters and keeps the selected session visible', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 844 })
    await page.goto('/e2e-fixtures/session-list-filter-fixture.html?lang=zh-CN')

    const selected = page.getByRole('button', { name: /Reviewed draft/ })
    await selected.click()
    const working = page.getByRole('button', { name: '工作中', exact: true })
    await working.click()
    await expect(working).toHaveAttribute('aria-pressed', 'true')
    await expect(selected).toBeVisible()
    await expect(page.getByRole('button', { name: /Older draft/ })).toHaveCount(0)
})
