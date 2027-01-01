import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReviewDecision, ReviewFinding, ReviewReport } from '@hapi/protocol'
import type { ApiClient } from '@/api/client'
import { safeCopyToClipboard } from '@/lib/clipboard'
import { ReviewReportDialog } from './ReviewReportDialog'

vi.mock('@/lib/clipboard', () => ({ safeCopyToClipboard: vi.fn() }))
vi.mock('@/lib/use-translation', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}))
afterEach(cleanup)

function setup() {
    const item: ReviewFinding = {
        id: 'BUG-01', priority: 'P1', title: 'Двойная запись', location: 'db.ts:42',
        impact: 'Появляется копия', reproduction: 'Повторить запрос', cause: 'Таймаут',
        round: 1, previous: [], decision: 'open', votes: [
            { reviewer: 'a', symptom: 'yes', cause: 'yes', evidence: 'две строки после таймаута', at: 1 },
            { reviewer: 'b', symptom: 'yes', cause: 'no', evidence: 'две строки без таймаута', at: 2 },
        ],
    }
    const report: ReviewReport = {
        version: 5, judgeId: 'judge', reviewers: ['a', 'b'], sourceId: 'source', summary: 'Идёт проверка',
        phase: 'checking', updatedAt: 1, prompt: 'Проверить БД', project: 'demo', language: 'ru',
        groupId: 'group', missing: 0, findings: [item, { ...item, id: 'BUG-02', title: 'Ещё проверяем', votes: [] }],
    }
    const decide = vi.fn(async (_id: string, input: ReviewDecision) => ({
        ...report, version: 6, findings: [{ ...item, decision: input.decision }, report.findings[1]],
    }))
    const send = vi.fn().mockResolvedValue({ ...report, version: 7 })
    const api = {
        getReviewReport: async () => report, decideReviewFinding: decide, sendReviewFixes: send,
    } as unknown as ApiClient
    const cache = new QueryClient()
    render(<QueryClientProvider client={cache}>
        <ReviewReportDialog api={api} judgeId="judge" onClose={vi.fn()} />
    </QueryClientProvider>)
    return { cache, report, decide, send }
}

async function preview() {
    fireEvent.click(await screen.findByText('report.accept'))
    fireEvent.click(await screen.findByText('report.preview · 1'))
    return await screen.findByText('report.send') as HTMLButtonElement
}

describe('review report', () => {
    it('copies the preview without sending the repair request', async () => {
        vi.mocked(safeCopyToClipboard).mockResolvedValueOnce(undefined)
        const { send } = setup()
        await preview()
        fireEvent.click(screen.getByText('report.copy'))
        await screen.findByText('report.copied')
        expect(safeCopyToClipboard).toHaveBeenCalledWith(document.querySelector('pre')!.textContent)
        expect(send).not.toHaveBeenCalled()
    })

    it('keeps acceptance separate from sending and includes disputed cause status in the Russian brief', async () => {
        const { send, decide } = setup()
        const button = await preview()
        expect(decide).toHaveBeenCalledWith('judge', { decision: 'accepted', id: 'BUG-01', version: 5 })
        expect(send).not.toHaveBeenCalled()
        const text = document.querySelector('pre')!.textContent
        expect(text).toContain('Причина · Спорно')
        expect(text).not.toContain('BUG-02')
        fireEvent.click(button)
        await waitFor(() => expect(send).toHaveBeenCalledWith('judge', 6))
    })

    it('disables stale previews when newer evidence arrives', async () => {
        const { cache, report, send } = setup()
        const button = await preview()
        cache.setQueryData(['review-report', 'judge'], { ...report, version: 7 })
        await screen.findByText('report.stale')
        expect(button.disabled).toBe(true)
        expect(send).not.toHaveBeenCalled()
    })

    it('keeps pending findings out of acceptance and passes a recheck note for the selected item', async () => {
        const { decide } = setup()
        fireEvent.click(await screen.findByText('Ещё проверяем'))
        expect((screen.getByText('report.accept') as HTMLButtonElement).disabled).toBe(true)
        fireEvent.click(screen.getByText('report.recheck'))
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Сверь время' } })
        fireEvent.click(screen.getByText('report.request'))
        await waitFor(() => expect(decide).toHaveBeenCalledWith('judge', {
            id: 'BUG-02', version: 5, decision: 'recheck', note: 'Сверь время',
        }))
    })
})
