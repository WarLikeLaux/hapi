import { devices, expect, test, type Locator } from '@playwright/test'
import { readFile } from 'node:fs/promises'

function pngSize(bytes: Buffer): { width: number; height: number } {
    expect(bytes.subarray(1, 4).toString()).toBe('PNG')
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

// The dialog now defaults to answer-only mode; tests that exercise the full
// turn (user prompt, attachments, original title) turn the switch off first.
async function showFullTurn(dialog: Locator): Promise<void> {
    const onlyAgentResponse = dialog.getByRole('switch', { name: 'Only agent response' })
    await expect(onlyAgentResponse).toHaveAttribute('aria-checked', 'true')
    await onlyAgentResponse.click()
    await expect(onlyAgentResponse).toHaveAttribute('aria-checked', 'false')
}

for (const { kind, title, viewportWidth, sourceWidth } of [
    { kind: 'long-cell', title: 'fits a full-width table preview on a phone and exports a full-size PNG', viewportWidth: 361 },
    { kind: 'columns', title: 'fits all columns into the phone preview and PNG', viewportWidth: 361 },
    { kind: 'columns', title: 'exports all columns from a narrow desktop chat', viewportWidth: 900, sourceWidth: 440 },
]) {
    test(title, async ({ page }, testInfo) => {
        await page.setViewportSize({ width: viewportWidth, height: 738 })
        await page.goto(`/e2e-fixtures/share-turn-fixture.html?wideTable=${kind}`)
        const source = page.getByTestId('source-turn')
        if (sourceWidth) await source.evaluate((element, width) => { element.style.width = `${width}px` }, sourceWidth)
        await source.locator('tbody tr:last-child td:last-child').evaluate((cell) => {
            const marker = document.createElement('span')
            marker.style.cssText = 'display:block;width:10px;height:6px;margin-left:auto;background:#ff00ff'
            cell.appendChild(marker)
        })
        await page.getByRole('button', { name: 'Open share preview' }).click()

        const dialog = page.getByRole('dialog')
        const preview = dialog.locator('.hapi-share-preview-root')
        const wrapper = dialog.locator('.aui-md-table-wrapper')
        await expect(dialog.getByRole('button', { name: 'Copy', exact: true })).toBeEnabled()
        await expect.poll(() => wrapper.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(Boolean(sourceWidth))
        if (!sourceWidth) {
            const widths = await preview.evaluate((element) => ({
                layout: element.offsetWidth,
                displayed: element.getBoundingClientRect().width
            }))
            expect(widths.layout).toBeGreaterThanOrEqual(960)
            expect(widths.displayed).toBeLessThan(viewportWidth)
        }
        const lastColumn = dialog.getByRole('columnheader', { name: 'State' })
        await lastColumn.scrollIntoViewIfNeeded()
        await expect(lastColumn).toBeInViewport({ ratio: 0.98 })

        const downloadPromise = page.waitForEvent('download')
        await dialog.getByRole('button', { name: 'Download' }).click()
        const path = testInfo.outputPath('wide-table.png')
        await (await downloadPromise).saveAs(path)
        const bytes = await readFile(path)
        if (kind === 'columns') {
            expect(pngSize(bytes).width).toBeGreaterThan((sourceWidth ? sourceWidth + 40 : 960) * 2)
        } else {
            expect(pngSize(bytes).width).toBe(1920)
        }
        const hasBottomRightCell = await page.evaluate(async (base64) => {
            const image = new Image()
            image.src = `data:image/png;base64,${base64}`
            await image.decode()
            const canvas = document.createElement('canvas')
            canvas.width = image.naturalWidth
            canvas.height = image.naturalHeight
            const context = canvas.getContext('2d')
            if (!context) throw new Error('Missing canvas context')
            context.drawImage(image, 0, 0)
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
            return pixels.some((channel, index) => (
                index % 4 === 0 && channel === 255 && pixels[index + 1] === 0 && pixels[index + 2] === 255
            ))
        }, bytes.toString('base64'))
        expect(hasBottomRightCell).toBe(true)
    })
}

for (const viewport of [
    { name: 'desktop', width: 1280, height: 2200, theme: 'light' },
    { name: 'mobile', width: 390, height: 844, theme: 'light' },
    { name: 'mobile-dark', width: 390, height: 844, theme: 'dark' }
]) {
    test(`exports a populated wide PNG on ${viewport.name}`, async ({ page }, testInfo) => {
        let stylesheetRequests = 0
        await page.route('**/share-turn-extra.css', async (route) => {
            stylesheetRequests += 1
            if (stylesheetRequests === 1) {
                await route.fulfill({
                    contentType: 'text/css',
                    headers: { 'cache-control': 'no-store' },
                    body: '.share-turn-network-style{border-left:5px solid rgb(124 58 237);border-radius:14px;background:rgb(124 58 237 / 10%);padding:12px 16px}'
                })
                return
            }
            await route.abort()
        })
        await page.setViewportSize(viewport)
        await page.goto(`/e2e-fixtures/share-turn-fixture.html?theme=${viewport.theme}`)

        await expect(page.getByText('Complex response fixture')).toBeVisible()
        await expect(page.getByText('Excluded tool output')).toBeVisible()
        await expect(page.getByText(/type ExportResult/)).toBeVisible()
        await expect(page.getByTestId('source-turn').locator('.katex')).toHaveCount(4)
        await page.getByTestId('source-turn').screenshot({ path: testInfo.outputPath(`source-${viewport.name}.png`) })
        await page.getByRole('button', { name: 'Open share preview' }).click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await showFullTurn(page.getByRole('dialog'))
        await expect(page.getByRole('dialog').locator('.katex')).toHaveCount(4)
        await expect(page.getByRole('dialog').getByText('Excluded tool output')).toHaveCount(0)
        await expect(page.getByRole('dialog').locator('.happy-message-actions')).toHaveCount(0)
        await expect(page.getByRole('dialog').locator('.hapi-share-hidden-content-spacer')).toHaveCount(1)
        await expect(page.getByRole('dialog').locator('[title="Click to zoom"]')).toHaveCount(2)
        if (viewport.name === 'desktop') {
            const styles = await page.evaluate(() => {
                const source = document.querySelector<HTMLElement>('[data-testid="source-turn"]')
                const preview = document.querySelector<HTMLElement>('[data-hapi-share-body="true"]')
                if (!source || !preview) throw new Error('Missing comparison roots')
                const selectors = ['.happy-user-bubble', 'h2', 'blockquote', 'table', 'pre']
                const properties = ['fontFamily', 'fontSize', 'fontWeight', 'color', 'backgroundColor', 'borderRadius'] as const
                return selectors.map((selector) => {
                    const sourceElement = source.querySelector<HTMLElement>(selector)
                    const previewElement = preview.querySelector<HTMLElement>(selector)
                    if (!sourceElement || !previewElement) throw new Error(`Missing ${selector}`)
                    const sourceStyle = getComputedStyle(sourceElement)
                    const previewStyle = getComputedStyle(previewElement)
                    return properties.map((property) => [sourceStyle[property], previewStyle[property]])
                })
            })
            for (const pairs of styles) {
                for (const [sourceValue, previewValue] of pairs) {
                    expect(previewValue).toBe(sourceValue)
                }
            }
            const mediaGrid = page.getByRole('dialog').locator('.hapi-share-media-grid')
            await expect(mediaGrid).toHaveCSS('display', 'flex')
            const imageTops = await mediaGrid.locator('img').evaluateAll((images) => images.map((image) => image.getBoundingClientRect().top))
            expect(imageTops).toHaveLength(2)
            expect(Math.abs(imageTops[0] - imageTops[1])).toBeLessThan(1)
        }
        const downloadPromise = page.waitForEvent('download')
        await page.getByRole('button', { name: /^(Download|下载)$/ }).click()
        const download = await downloadPromise
        const path = testInfo.outputPath(`share-turn-${viewport.name}.png`)
        await download.saveAs(path)

        const bytes = await readFile(path)
        const size = pngSize(bytes)
        expect(download.suggestedFilename()).toMatch(/^HAPI-Complex HAPI turn-\d{14}\.png$/)
        expect(bytes.byteLength).toBeGreaterThan(80_000)
        expect(size.width).toBe(1920)
        expect(size.height).toBeGreaterThan(1_000)
        expect(stylesheetRequests).toBe(1)
    })
}

test('hides a text-only user fallback by default in answer-only mode and shows it in the full turn', async ({ page }, testInfo) => {
    await page.goto('/e2e-fixtures/share-turn-fixture.html?fallback=user')
    await page.getByRole('button', { name: 'Open share preview' }).click()

    const dialog = page.getByRole('dialog')
    const onlyAgentResponse = dialog.getByRole('switch', { name: 'Only agent response' })
    await expect(onlyAgentResponse).toHaveAttribute('aria-checked', 'true')
    await expect(dialog.getByText(/这个失败不用说吧/)).toHaveCount(0)
    await expect(dialog.getByText('Complex response fixture')).toBeVisible()

    const answerDownloadPromise = page.waitForEvent('download')
    await dialog.getByRole('button', { name: /^(Download|下载)$/ }).click()
    const answerDownload = await answerDownloadPromise
    const answerPath = testInfo.outputPath('answer-only-export.png')
    await answerDownload.saveAs(answerPath)
    const answerSize = pngSize(await readFile(answerPath))
    expect(answerDownload.suggestedFilename()).toMatch(/^HAPI-Agent response-\d{14}\.png$/)
    expect(answerSize.width).toBe(1920)
    expect(answerSize.height).toBeGreaterThan(1_000)

    await onlyAgentResponse.click()
    await expect(onlyAgentResponse).toHaveAttribute('aria-checked', 'false')
    await expect(dialog.getByText(/这个失败不用说吧/)).toBeVisible()
    await expect(dialog.getByText('Complex response fixture')).toBeVisible()
    await dialog.screenshot({ path: testInfo.outputPath('fallback-preview.png') })

    const downloadPromise = page.waitForEvent('download')
    await dialog.getByRole('button', { name: /^(Download|下载)$/ }).click()
    const download = await downloadPromise
    const path = testInfo.outputPath('fallback-export.png')
    await download.saveAs(path)

    const bytes = await readFile(path)
    const size = pngSize(bytes)
    expect(download.suggestedFilename()).toMatch(/^HAPI-Complex HAPI turn-\d{14}\.png$/)
    expect(bytes.byteLength).toBeGreaterThan(80_000)
    expect(size.width).toBe(answerSize.width)
    expect(size.height).toBeGreaterThan(answerSize.height)

    await onlyAgentResponse.click()
    await expect(onlyAgentResponse).toHaveAttribute('aria-checked', 'true')
    await expect(dialog.getByText(/这个失败不用说吧/)).toHaveCount(0)
    await expect(dialog.getByText('Complex response fixture')).toBeVisible()
})

test('keeps a stripped tool-only assistant snapshot out of the export', async ({ page }, testInfo) => {
    await page.goto('/e2e-fixtures/share-turn-fixture.html?toolOnly=assistant')
    await page.getByRole('button', { name: 'Open share preview' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Complex response fixture')).toBeVisible()
    await expect(dialog.getByText('TOOL_ONLY_SECRET_SHOULD_NOT_EXPORT')).toHaveCount(0)

    const downloadPromise = page.waitForEvent('download')
    await dialog.getByRole('button', { name: /^(Download|下载)$/ }).click()
    const download = await downloadPromise
    const path = testInfo.outputPath('tool-only-excluded-export.png')
    await download.saveAs(path)

    const bytes = await readFile(path)
    const size = pngSize(bytes)
    expect(bytes.byteLength).toBeGreaterThan(80_000)
    expect(size.width).toBe(1920)
    expect(size.height).toBeGreaterThan(1_000)
})

test('keeps long inline code aligned when exporting a wrapped message', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 900, height: 844 })
    await page.goto('/e2e-fixtures/share-turn-fixture.html?inlineWrap=1')

    const sourceCode = page.getByTestId('source-turn').locator('.aui-md-code').filter({ hasText: 'useClientLookup: Index 0 out of bounds' }).first()
    await expect(sourceCode).toBeVisible()
    await expect(sourceCode).toHaveCSS('display', 'inline')
    await page.getByTestId('source-turn').screenshot({ path: testInfo.outputPath('inline-source.png') })

    await page.getByRole('button', { name: 'Open share preview' }).click()
    const dialog = page.getByRole('dialog')
    await showFullTurn(dialog)
    const previewCode = dialog.locator('.aui-md-code').filter({ hasText: 'useClientLookup: Index 0 out of bounds' }).first()
    await expect(previewCode).toBeVisible()
    await expect(previewCode).toHaveCSS('display', 'inline')
    await dialog.screenshot({ path: testInfo.outputPath('inline-preview.png') })

    const downloadPromise = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Download' }).click()
    const download = await downloadPromise
    const path = testInfo.outputPath('inline-export.png')
    await download.saveAs(path)
    const bytes = await readFile(path)
    const size = pngSize(bytes)
    expect(size.width).toBe(1730)
    expect(size.height).toBeGreaterThan(1_000)
    expect(bytes).toMatchSnapshot('wrapped-inline-code-export.png', {
        maxDiffPixelRatio: 0.005,
    })
})

test('hides markdown table scrollbars in the shared image export', async ({ page }, testInfo) => {
    await page.goto('/e2e-fixtures/share-turn-fixture.html')

    const sourceTableWrapper = page.getByTestId('source-turn').locator('.aui-md-table-wrapper').first()
    await sourceTableWrapper.evaluate((wrapper) => {
        const table = wrapper.querySelector<HTMLTableElement>('.aui-md-table')
        if (!table) throw new Error('Missing fixture table')
        wrapper.style.width = '420px'
        wrapper.style.height = '250px'
        wrapper.style.overflow = 'auto'
        table.style.width = '900px'
        table.style.height = '900px'
    })
    const sourceMetrics = await sourceTableWrapper.evaluate((wrapper) => ({
        clientWidth: wrapper.clientWidth,
        scrollWidth: wrapper.scrollWidth,
        clientHeight: wrapper.clientHeight,
        scrollHeight: wrapper.scrollHeight,
    }))
    expect(sourceMetrics.scrollWidth).toBeGreaterThan(sourceMetrics.clientWidth)
    expect(sourceMetrics.scrollHeight).toBeGreaterThan(sourceMetrics.clientHeight)

    await page.getByRole('button', { name: 'Open share preview' }).click()
    const exportMetricsPromise = page.waitForFunction(() => {
        const frame = document.querySelector<HTMLIFrameElement>('iframe[aria-hidden="true"]')
        const wrapper = frame?.contentDocument?.querySelector<HTMLElement>('.hapi-share-export-root .aui-md-table-wrapper')
        if (!wrapper) return null
        const style = getComputedStyle(wrapper)
        const scrollbarStyle = getComputedStyle(wrapper, '::-webkit-scrollbar')
        return {
            scrollbarWidth: style.scrollbarWidth,
            webkitScrollbarDisplay: scrollbarStyle.display,
        }
    }, undefined, { timeout: 10_000 })
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('dialog').getByRole('button', { name: 'Download' }).click()

    const exportMetrics = await (await exportMetricsPromise).jsonValue() as {
        scrollbarWidth: string
        webkitScrollbarDisplay: string
    }
    expect(exportMetrics).toEqual({ scrollbarWidth: 'none', webkitScrollbarDisplay: 'none' })

    const download = await downloadPromise
    const path = testInfo.outputPath('table-scroll-hidden.png')
    await download.saveAs(path)
    const bytes = await readFile(path)
    expect(bytes.subarray(1, 4).toString()).toBe('PNG')
    expect(bytes.byteLength).toBeGreaterThan(50_000)
})

test('localizes the share dialog actions in Chinese', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('hapi-lang', 'zh-CN'))
    await page.goto('/e2e-fixtures/share-turn-fixture.html')
    await page.getByRole('button', { name: 'Open share preview' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: '将本轮对话分享为图片' })).toBeVisible()
    await expect(dialog.locator('[data-hapi-share-control="fullscreen"]')).toHaveAttribute('aria-label', '打开全屏预览')
    await expect(dialog.getByText('分享会话', { exact: true })).toHaveCount(0)
    await expect(dialog.getByText('Generated by HAPI', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: '取消' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '复制' }).last()).toBeVisible()
    await expect(dialog.getByRole('button', { name: '分享', exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '下载' })).toBeVisible()
})

test('aligns the generated watermark to the bottom right', async ({ page }) => {
    await page.goto('/e2e-fixtures/share-turn-fixture.html')
    await page.getByRole('button', { name: 'Open share preview' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Generated by HAPI', { exact: true })).toHaveCSS('text-align', 'right')
})

test('matches configured session-header metadata in the share preview', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('hapi-session-header-metadata', JSON.stringify({
        showLabels: false,
        agent: false,
        agentIcon: false,
        model: false,
        reasoning: false,
        fastMode: false,
        machine: false,
        lastActive: false,
        createdAt: true,
        updatedAt: true,
        worktree: false,
    })))
    await page.goto('/e2e-fixtures/share-turn-fixture.html')
    await page.getByRole('button', { name: 'Open share preview' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Aug 2, 2026, 10:00 AM', { exact: true })).toBeVisible()
    await expect(dialog.getByText('Aug 2, 2026, 10:30 AM', { exact: true })).toBeVisible()
    await expect(dialog.getByText('Created:', { exact: false })).toHaveCount(0)
    await expect(dialog.getByText('codex', { exact: true })).toHaveCount(0)
    await expect(dialog.getByText('fixture-host', { exact: false })).toHaveCount(0)
    await expect(dialog.getByText('gpt-5.6-sol', { exact: true })).toHaveCount(0)
    await expect(dialog.getByText('feat/share-turn-polish', { exact: false })).toHaveCount(0)
})

test('keeps the Agent icon independent from Agent text in the share preview', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('hapi-session-header-metadata', JSON.stringify({
        showLabels: false,
        agent: false,
        agentIcon: true,
        model: false,
        reasoning: false,
        fastMode: false,
        machine: false,
        lastActive: false,
        createdAt: false,
        updatedAt: false,
        worktree: false,
    })))
    await page.goto('/e2e-fixtures/share-turn-fixture.html')
    await page.getByRole('button', { name: 'Open share preview' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('share-turn-agent-icon')).toHaveCount(1)
    await expect(dialog.getByText('codex', { exact: true })).toHaveCount(0)
})

test('keeps code and image controls interactive in preview', async ({ page }, testInfo) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/e2e-fixtures/share-turn-fixture.html')
    await page.getByRole('button', { name: 'Open share preview' }).click()

    const dialog = page.getByRole('dialog', { name: 'Share turn as image' })
    const wrapButton = dialog.locator('[data-hapi-code-wrap-toggle="true"]').first()
    await expect(wrapButton).toHaveAttribute('aria-pressed', 'false')

    const unwrappedDownloadPromise = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Download' }).click()
    const unwrappedDownload = await unwrappedDownloadPromise
    const unwrappedPath = testInfo.outputPath('interactive-unwrapped.png')
    await unwrappedDownload.saveAs(unwrappedPath)
    const unwrappedSize = pngSize(await readFile(unwrappedPath))

    await wrapButton.click()
    await expect(wrapButton).toHaveAttribute('aria-pressed', 'true')
    await expect(dialog.locator('[data-code-cell]').first()).toHaveCSS('white-space', 'pre-wrap')

    const wrappedDownloadPromise = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Download' }).click()
    const wrappedDownload = await wrappedDownloadPromise
    const wrappedPath = testInfo.outputPath('interactive-wrapped.png')
    await wrappedDownload.saveAs(wrappedPath)
    const wrappedSize = pngSize(await readFile(wrappedPath))
    expect(wrappedSize.height).toBeGreaterThan(unwrappedSize.height)

    const copyButton = dialog.locator('[data-hapi-code-copy="true"]').first()
    await copyButton.click()
    await expect(copyButton).toHaveAttribute('title', 'Copied')
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('type ExportResult')

    await showFullTurn(dialog)
    const previewImage = dialog.locator('[data-image-preview-trigger] img').first()
    const previewImageBox = await previewImage.boundingBox()
    await previewImage.click()
    const imageDialog = page.getByRole('dialog', { name: 'HAPI landscape export fixture' })
    await expect(imageDialog).toBeVisible()
    const lightboxImageBox = await imageDialog.getByRole('img', { name: 'HAPI landscape export fixture' }).boundingBox()
    expect(lightboxImageBox?.width ?? 0).toBeGreaterThan(previewImageBox?.width ?? 0)
    const fitButton = imageDialog.getByTitle('Fit to screen')
    await expect(fitButton).toHaveText('100%')
    await imageDialog.getByRole('img', { name: 'HAPI landscape export fixture' }).hover()
    await page.mouse.wheel(0, -100)
    await expect(fitButton).not.toHaveText('100%')

    await page.keyboard.press('Tab')
    await expect(imageDialog.locator(':focus')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'HAPI landscape export fixture' })).toHaveCount(0)
    await expect(dialog).toBeVisible()
})

test('remembers the fullscreen preference across share dialog openings', async ({ page }) => {
    await page.goto('/e2e-fixtures/share-turn-fixture.html')

    const openPreview = page.getByRole('button', { name: 'Open share preview' })
    await openPreview.click()
    let dialog = page.getByRole('dialog', { name: 'Share turn as image' })
    const fullscreenButton = dialog.locator('[data-hapi-share-control="fullscreen"]')
    await expect(fullscreenButton).toHaveAttribute('aria-label', 'Open full-screen preview')

    await fullscreenButton.click()
    await expect(fullscreenButton).toHaveAttribute('aria-label', 'Exit full-screen preview')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('hapi-share-preview-fullscreen'))).toBe('true')

    await dialog.locator('button[aria-label="Close"]').click()
    await expect(dialog).toHaveCount(0)
    await page.reload()
    await openPreview.click()
    dialog = page.getByRole('dialog', { name: 'Share turn as image' })
    await expect(dialog.locator('[data-hapi-share-control="fullscreen"]')).toHaveAttribute('aria-label', 'Exit full-screen preview')

    await dialog.locator('[data-hapi-share-control="fullscreen"]').click()
    await expect(dialog.locator('[data-hapi-share-control="fullscreen"]')).toHaveAttribute('aria-label', 'Open full-screen preview')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('hapi-share-preview-fullscreen'))).toBe('false')

    await dialog.locator('button[aria-label="Close"]').click()
    await expect(dialog).toHaveCount(0)
    await page.reload()
    await openPreview.click()
    await expect(page.getByRole('dialog', { name: 'Share turn as image' }).locator('[data-hapi-share-control="fullscreen"]'))
        .toHaveAttribute('aria-label', 'Open full-screen preview')
})

test('keeps the phone canvas centered and the fork controls usable in fullscreen', async ({ browser }) => {
    const context = await browser.newContext({ ...devices['iPhone 13'] })
    const page = await context.newPage()
    try {
        await page.goto('/e2e-fixtures/share-turn-fixture.html')
        await page.getByRole('button', { name: 'Open share preview' }).click()
        const dialog = page.getByRole('dialog')
        const toggle = dialog.locator('[data-hapi-share-control="fullscreen"]')
        for (const full of [false, true]) {
            if (full) await toggle.click()
            await expect(toggle).toHaveAttribute('aria-label', full ? 'Exit full-screen preview' : 'Open full-screen preview')
            await expect(dialog.getByRole('switch', { name: 'Only agent response' })).toBeInViewport()
            await expect(dialog.getByRole('button', { name: 'Download' })).toBeInViewport()
            const gaps = await dialog.locator('.hapi-share-preview-scroll').evaluate((scroll) => {
                const canvas = scroll.querySelector('.hapi-share-preview-root')!.getBoundingClientRect()
                const bounds = scroll.getBoundingClientRect()
                return [canvas.left - bounds.left, bounds.right - canvas.right]
            })
            expect(Math.abs(gaps[0] - gaps[1])).toBeLessThan(1)
        }
        await expect(dialog).toHaveCSS('width', '390px')
        await showFullTurn(dialog)
    } finally {
        await context.close()
    }
})

test('downloads generated files from share preview controls', async ({ page }, testInfo) => {
    await page.goto('/e2e-fixtures/share-turn-fixture.html?generatedFile=1')
    await page.getByRole('button', { name: 'Open share preview' }).click()

    const dialog = page.getByRole('dialog')
    const prepareButton = dialog.getByRole('button', { name: 'Prepare download', exact: true })
    await expect(prepareButton).toBeVisible()

    await prepareButton.click()
    const downloadLink = dialog.locator('[data-hapi-generated-media-download="true"]')
    await expect(downloadLink).toHaveText('Download fixture-export.zip')
    await expect(downloadLink).toHaveAttribute('href', /^blob:/)

    const downloadPromise = page.waitForEvent('download', { timeout: 5_000 })
    await downloadLink.click()
    const download = await downloadPromise
    const path = testInfo.outputPath('generated-file-preview.zip')
    await download.saveAs(path)
    expect(download.suggestedFilename()).toBe('fixture-export.zip')
    expect(await readFile(path)).toEqual(Buffer.from('preview generated file'))
})

test('downloads loaded generated files after the preview strips the original blob URL', async ({ page }, testInfo) => {
    await page.goto('/e2e-fixtures/share-turn-fixture.html?generatedFile=1&generatedFileState=loaded')
    await page.getByRole('button', { name: 'Open share preview' }).click()

    const dialog = page.getByRole('dialog')
    const downloadLink = dialog.locator('[data-hapi-generated-media-download="true"]')
    await expect(downloadLink).toHaveText('Download fixture-export.zip')
    await expect(downloadLink.locator('xpath=ancestor::*[@data-hapi-generated-media-id][1]')).toHaveAttribute('data-hapi-generated-media-loaded', 'true')
    await expect(downloadLink).not.toHaveAttribute('href')
    await expect(downloadLink).toHaveAttribute('role', 'button')
    await expect(downloadLink).toHaveAttribute('tabindex', '0')
    await expect(downloadLink).toHaveCSS('cursor', 'pointer')

    await dialog.focus()
    let linkFocused = false
    for (let index = 0; index < 32; index += 1) {
        await page.keyboard.press('Tab')
        linkFocused = await downloadLink.evaluate((element) => document.activeElement === element)
        if (linkFocused) break
    }
    expect(linkFocused).toBe(true)

    const downloadPromise = page.waitForEvent('download', { timeout: 5_000 }).catch(() => null)
    await page.keyboard.press('Enter')
    const download = await downloadPromise
    expect(download).not.toBeNull()
    if (!download) throw new Error('Expected generated file download')

    const path = testInfo.outputPath('loaded-generated-file-preview.zip')
    await download.saveAs(path)
    expect(download.suggestedFilename()).toBe('fixture-export.zip')
    expect(await readFile(path)).toEqual(Buffer.from('preview generated file'))
})

test('preserves the desktop source width but keeps mobile export width stable', async ({ page }, testInfo) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 5 })
    })
    await page.setViewportSize({ width: 1440, height: 1600 })
    await page.goto('/e2e-fixtures/share-turn-fixture.html?wide=1')
    const sourceWidth = await page.getByTestId('source-turn').evaluate((element) => element.getBoundingClientRect().width)
    expect(sourceWidth).toBe(1080)
    await page.getByRole('button', { name: 'Open share preview' }).click()

    const preview = page.getByRole('dialog').locator('.hapi-share-preview-root')
    const previewWidth = await preview.evaluate((element) => element.getBoundingClientRect().width)
    expect(previewWidth).toBeGreaterThan(650)
    expect(previewWidth).toBeLessThanOrEqual(720)
    const inlineCode = preview.locator('.aui-md-code').last()
    await expect(inlineCode).toHaveCSS('display', 'inline')

    const desktopDownloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download' }).click()
    const desktopDownload = await desktopDownloadPromise
    const desktopPath = testInfo.outputPath('source-width-desktop.png')
    await desktopDownload.saveAs(desktopPath)
    expect(pngSize(await readFile(desktopPath)).width).toBe(2240)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await page.getByRole('button', { name: 'Open share preview' }).click()
    const mobileDownloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download' }).click()
    const mobileDownload = await mobileDownloadPromise
    const mobilePath = testInfo.outputPath('source-width-mobile.png')
    await mobileDownload.saveAs(mobilePath)
    expect(pngSize(await readFile(mobilePath)).width).toBe(1920)
})

test('exports the same full-size table PNG on phone and desktop at the same layout width', async ({ page }) => {
    const exports: Buffer[] = []
    for (const width of [361, 1120]) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto('/e2e-fixtures/share-turn-fixture.html?wideTable=long-cell')
        await page.getByRole('button', { name: 'Open share preview' }).click()
        const dialog = page.getByRole('dialog')
        const downloadPromise = page.waitForEvent('download')
        await dialog.getByRole('button', { name: 'Download' }).click()
        const path = await (await downloadPromise).path()
        exports.push(await readFile(path))
    }

    const [phone, desktop] = exports
    expect(pngSize(phone).width).toBe(1920)
    expect(phone.equals(desktop)).toBe(true)
})

test('keeps a landscape touch device on the fixed mobile export path', async ({ page }, testInfo) => {
    await page.addInitScript(() => {
        const nativeMatchMedia = window.matchMedia.bind(window)
        window.matchMedia = (query: string) => {
            if (query !== '(pointer: coarse)') return nativeMatchMedia(query)
            return {
                matches: true,
                media: query,
                onchange: null,
                addListener: () => undefined,
                removeListener: () => undefined,
                addEventListener: () => undefined,
                removeEventListener: () => undefined,
                dispatchEvent: () => false,
            }
        }
    })
    await page.setViewportSize({ width: 844, height: 390 })
    await page.goto('/e2e-fixtures/share-turn-fixture.html?wide=1')
    await page.getByRole('button', { name: 'Open share preview' }).click()

    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download' }).click()
    const download = await downloadPromise
    const path = testInfo.outputPath('landscape-touch-mobile.png')
    await download.saveAs(path)
    expect(pngSize(await readFile(path)).width).toBe(1920)
})

test('allows three or more attachments to wrap instead of shrinking into one row', async ({ page }) => {
    await page.goto('/e2e-fixtures/share-turn-fixture.html')
    await page.getByTestId('source-turn').evaluate((source) => {
        const grid = source.querySelector<HTMLElement>('.hapi-share-media-grid')
        const firstAttachment = grid?.querySelector<HTMLButtonElement>('button')
        if (!grid || !firstAttachment) throw new Error('Missing attachment fixture')
        grid.appendChild(firstAttachment.cloneNode(true))
        grid.dataset.hapiImageCount = '3'
    })
    await page.getByRole('button', { name: 'Open share preview' }).click()
    await showFullTurn(page.getByRole('dialog'))

    const mediaGrid = page.getByRole('dialog').locator('.hapi-share-media-grid')
    await expect(mediaGrid).toHaveCSS('flex-wrap', 'wrap')
    await expect(mediaGrid.locator(':scope > button')).toHaveCount(3)
})

test('copies the full-size PNG from the phone dialog with click activation', async ({ page }) => {
    await page.setViewportSize({ width: 361, height: 738 })
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.addInitScript(() => {
        const write = navigator.clipboard.write.bind(navigator.clipboard)
        Object.defineProperty(navigator.clipboard, 'write', {
            configurable: true,
            value: (items: ClipboardItem[]) => {
                document.documentElement.dataset.copyActivation = String(navigator.userActivation.isActive)
                return write(items)
            }
        })
    })
    await page.goto('/e2e-fixtures/share-turn-fixture.html?wideTable=long-cell')
    await page.getByRole('button', { name: 'Open share preview' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Download', exact: true })).toBeVisible()
    await expect(dialog.getByRole('switch', { name: 'Only agent response' })).toHaveAttribute('aria-checked', 'true')

    await dialog.getByRole('button', { name: 'Copy', exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Copied', exact: true })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-copy-activation', 'true')

    const png = await page.evaluate(async () => {
        const [item] = await navigator.clipboard.read()
        const blob = await item.getType('image/png')
        return Array.from(new Uint8Array(await blob.slice(0, 24).arrayBuffer()))
    })
    expect(pngSize(Buffer.from(png)).width).toBe(1920)
})
