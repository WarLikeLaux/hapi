import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { en, ru } from '@/lib/locales'
import type { ApiClient } from '@/api/client'
import { ProjectReviewDialog } from './ProjectReviewDialog'

vi.mock('@/lib/use-translation', () => ({
    useTranslation: () => ({ locale: 'en', t: (key: string, args?: { n: number }) => key + (args?.n ?? '') }),
}))

afterEach(() => {
    cleanup()
    localStorage.removeItem('hapi.reviewLanguage')
})

function setup(available = ['codex', 'claude', 'minimax'], pinned = true) {
    const launch = vi.fn().mockResolvedValue({ started: true, judgeId: 'judge', failures: [], groupId: 'group' })
    const api = {
        launchProjectReview: launch,
        getMachineAgentAvailability: async () => ({ agents: available.map(agent => ({ agent, available: true })) }),
        getModelPreferences: async () => ({ preferences: [
            { agent: 'claude', modelId: 'custom', alias: 'Saved', showInAll: true },
            { agent: 'codex', modelId: 'alpha', pinned },
            { agent: 'codex', modelId: 'hidden', showInAll: true, hidden: true },
            { agent: 'codex', modelId: 'beta', alias: 'Beta', pinned: false },
        ] }),
        getMachineClaudeModels: async () => ({ success: true, availableModels: [{ value: 'custom', displayName: 'Custom' }] }),
        getMachineCursorModels: async () => ({
            success: true, currentModelId: 'grok-4.7[fast=true,reasoning_effort=xhigh]',
            availableModels: [{ modelId: 'grok-4.7', name: 'Grok 4.7' }],
            cliModelSkus: ['low-fast', 'xhigh', 'xhigh-fast'].map(level => ({ modelId: 'grok-4.7-' + level })),
        }),
        getMachineCodexModels: async () => ({ success: true, models: [
            { id: 'alpha', displayName: 'Alpha', isDefault: true, defaultReasoningEffort: 'medium',
                supportedReasoningEfforts: ['medium', 'high'], serviceTiers: ['priority'] },
            { id: 'beta', displayName: 'Beta', supportedReasoningEfforts: ['low'] },
        ] }),
    } as unknown as ApiClient
    const open = vi.fn()
    render(<QueryClientProvider client={new QueryClient()}>
        <ProjectReviewDialog api={api} machineId="runner" sourceId="source" directory="/project" onClose={vi.fn()} onOpen={open} />
    </QueryClientProvider>)
    return { launch, open, submit: screen.getByText('review.start') as HTMLButtonElement }
}

describe('project review dialog', () => {
    it('defaults to Russian on an English site and switches the brief and all assignments independently', async () => {
        const { launch, submit } = setup(['codex'])
        await screen.findByLabelText('review.judge · review.agent')
        await waitFor(() => expect(submit.disabled).toBe(false))
        const language = screen.getByLabelText('review.language') as HTMLSelectElement
        const prompt = () => screen.getByRole('textbox', { name: 'review.prompt' }) as HTMLTextAreaElement
        expect(language.value).toBe('ru')
        expect(prompt().value).toBe(ru['review.example.task'])
        fireEvent.change(language, { target: { value: 'en' } })
        expect(prompt().value).toBe(en['review.example.task'])
        fireEvent.change(prompt(), { target: { value: 'My own request' } })
        fireEvent.click(screen.getByText('review.preview'))
        expect(screen.getByRole('article').textContent).toContain('final report in English')
        fireEvent.change(language, { target: { value: 'ru' } })
        expect(screen.getByRole('article').textContent).toContain('итоговый отчёт по-русски')
        expect(screen.getByRole('article').textContent).toContain('{Эксперт 1}')
        for (const key of ['first', 'verify', 'challenge']) {
            fireEvent.click(screen.getByText('review.preview.' + key))
            const instructions = screen.getByRole('article').textContent!
            expect(instructions).toContain('Отвечай по-русски')
            expect(instructions.includes('HAPI_VOTE')).toBe(key !== 'first')
            expect(instructions.includes('обезличенные факты')).toBe(key === 'challenge')
            expect(instructions).not.toContain('My own request')
        }
        fireEvent.click(screen.getByText('review.back'))
        expect(prompt().value).toBe('My own request')
        fireEvent.click(submit)
        expect(launch.mock.calls[0][1]).toMatchObject({ language: 'ru', prompt: 'My own request' })
    })

    it('remembers the last review language without changing the site language', async () => {
        const site = localStorage.getItem('hapi-lang')
        setup(['codex'])
        fireEvent.change(screen.getByLabelText('review.language'), { target: { value: 'en' } })
        cleanup()
        const { launch, submit } = setup(['codex'])
        await screen.findByLabelText('review.judge · review.agent')
        await waitFor(() => expect(submit.disabled).toBe(false))
        expect((screen.getByLabelText('review.language') as HTMLSelectElement).value).toBe('en')
        expect(localStorage.getItem('hapi-lang')).toBe(site)
        fireEvent.click(submit)
        expect(launch.mock.calls[0][1]).toMatchObject({ language: 'en', prompt: en['review.example.task'] })
    })

    it('sends only the edited prompt with base and panel settings and opens the judge', async () => {
        const { launch, open, submit } = setup()
        await screen.findByLabelText('review.judge · review.agent')
        expect(screen.queryByLabelText('review.expert4 · review.agent')).toBeNull()
        fireEvent.click(screen.getByText(/review.extended/))
        expect(screen.getByLabelText('review.expert5 · review.agent')).toBeTruthy()
        fireEvent.click(screen.getByLabelText('review.remove2'))
        fireEvent.change(screen.getByLabelText('review.template'), { target: { value: 'load' } })
        fireEvent.change(screen.getByLabelText('review.scope'), { target: { value: 'branch' } })
        expect(submit.disabled).toBe(true)
        fireEvent.change(screen.getByLabelText('review.base'), { target: { value: 'origin/main' } })
        fireEvent.change(screen.getByRole('textbox', { name: 'review.prompt' }), { target: { value: '500 clients' } })
        fireEvent.change(screen.getByLabelText('review.judge · review.agent'), { target: { value: 'claude' } })
        fireEvent.click(screen.getByLabelText('review.judge · review.model'))
        fireEvent.click(await screen.findByRole('button', { name: /Saved custom/ }))
        fireEvent.click(submit)
        await waitFor(() => expect(open).toHaveBeenCalledWith('judge'))
        expect(launch).toHaveBeenCalledWith('source', expect.objectContaining({
            scope: 'branch', base: 'origin/main', prompt: '500 clients',
            judge: { agent: 'claude', model: 'custom' },
        }))
        expect(launch.mock.calls[0][1].reviewers).toHaveLength(4)
    })

    it('requires a standalone prompt, accepts one installed provider and reuses the request on lost responses', async () => {
        const { launch, submit } = setup(['codex'])
        await screen.findByLabelText('review.judge · review.agent')
        fireEvent.click(screen.getByText(/review.short/))
        fireEvent.change(screen.getByLabelText('review.template'), { target: { value: 'blank' } })
        expect(submit.disabled).toBe(true)
        fireEvent.change(screen.getByRole('textbox', { name: 'review.prompt' }), { target: { value: 'Review architecture' } })
        launch.mockRejectedValueOnce(new Error('Lost response'))
        fireEvent.click(submit)
        await screen.findByText('Lost response')
        fireEvent.click(submit)
        expect(launch.mock.calls[0][1]).toMatchObject({ reviewers: [{ agent: 'codex' }, { agent: 'codex' }] })
        expect(launch.mock.calls[1][1]).toEqual(launch.mock.calls[0][1])
    })

    it('shows live prompts, persists seats on resize and only submits supported settings per model', async () => {
        const { launch, submit } = setup(['codex'])
        const model = await screen.findByLabelText('review.judge · review.model') as HTMLButtonElement
        await waitFor(() => expect(model.title).toBe('alpha'))
        fireEvent.change(screen.getByLabelText('review.judge · review.effort'), { target: { value: 'high' } })
        fireEvent.change(screen.getByLabelText('review.judge · review.speed'), { target: { value: 'fast' } })
        fireEvent.click(screen.getByLabelText('review.expert1 · review.model'))
        fireEvent.change(await screen.findByLabelText('review.search'), { target: { value: 'alpha' } })
        fireEvent.keyDown(screen.getByLabelText('review.search'), { key: 'Enter' })
        fireEvent.click(screen.getByLabelText('review.expert1 · review.model'))
        fireEvent.click(await screen.findByRole('button', { name: /Beta beta/ }))
        expect(screen.queryByLabelText('review.expert1 · review.speed')).toBeNull()
        fireEvent.click(screen.getByText('review.add'))
        const template = screen.getByLabelText('review.template')
        fireEvent.change(template, { target: { value: 'diagnosis' } })
        const prompt = () => screen.getByRole('textbox', { name: 'review.prompt' }) as HTMLTextAreaElement
        expect(prompt().value).toBe(ru['review.example.diagnosis'])
        fireEvent.change(prompt(), { target: { value: 'draft' } })
        fireEvent.change(template, { target: { value: 'task' } })
        expect(prompt().value).toBe(ru['review.example.task'])
        fireEvent.change(template, { target: { value: 'diagnosis' } })
        expect(prompt().value).toBe('draft')
        fireEvent.click(screen.getByText('review.reset'))
        expect(prompt().value).toBe(ru['review.example.diagnosis'])
        fireEvent.change(screen.getByRole('textbox', { name: 'review.prompt' }), { target: { value: 'hello world' } })
        fireEvent.click(screen.getByText('review.preview'))
        expect(screen.getByRole('article').textContent).toContain('hello world')
        fireEvent.click(screen.getByText('review.preview.first'))
        expect(screen.getByRole('article').textContent).not.toContain('review.example')
        expect(screen.getByRole('article').textContent).not.toContain('Нагрузка.')
        fireEvent.click(screen.getByText('review.preview.verify'))
        expect(screen.getByRole('article').textContent).toContain('Проверь утверждение')
        fireEvent.click(screen.getByText('review.back'))
        fireEvent.click(submit)
        expect(launch.mock.calls[0][1].prompt).toBe('hello world')
        expect(launch.mock.calls[0][1]).not.toHaveProperty('focus')
        expect(launch.mock.calls[0][1].judge).toEqual({ agent: 'codex', model: 'alpha', modelReasoningEffort: 'high', serviceTier: 'fast' })
        expect(launch.mock.calls[0][1].reviewers[0]).toEqual({ agent: 'codex', model: 'beta' })
        expect(launch.mock.calls[0][1].reviewers).toHaveLength(4)
    })

    it('preserves the current Cursor effort and encodes a speed change in the model ID', async () => {
        const { launch, submit } = setup(['codex', 'cursor'])
        const speed = await screen.findByLabelText('review.expert1 · review.speed') as HTMLSelectElement
        expect(speed.value).toBe('grok-4.7-xhigh-fast')
        fireEvent.change(speed, { target: { value: 'grok-4.7-xhigh' } })
        fireEvent.click(submit)
        expect(launch.mock.calls[0][1].reviewers[0]).toEqual({ agent: 'cursor', model: 'grok-4.7-xhigh' })
    })

    it('limits only the judge to visible shortcuts and keeps the expert catalog', async () => {
        setup(['codex'])
        const judge = await screen.findByLabelText('review.judge · review.model')
        fireEvent.click(judge)
        expect(await screen.findByText('review.shortcuts')).toBeTruthy()
        expect(screen.queryByText('beta')).toBeNull()
        expect(screen.queryByText('hidden')).toBeNull()
        fireEvent.click(await screen.findByRole('button', { name: /Alpha alpha/ }))
        fireEvent.click(screen.getByLabelText('review.expert1 · review.model'))
        expect(await screen.findByRole('button', { name: /Beta beta/ })).toBeTruthy()
    })

    it('never falls back to a runner default when no shortcuts are configured', async () => {
        const { submit } = setup(['codex'], false)
        await screen.findByText('review.missing')
        expect(submit.disabled).toBe(true)
        expect(screen.queryByLabelText('review.judge · review.model')).toBeNull()
    })

    it('prevents launch without a capable judge', async () => {
        const { submit } = setup(['minimax'])
        await screen.findByText('review.missing')
        expect(submit.disabled).toBe(true)
    })
})
