import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { MachineQuotaSnapshot } from '@hapi/protocol/quotas'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useAppContext } from '@/lib/app-context'
import { I18nProvider } from '@/lib/i18n-context'
import { QuotaLimitsModal } from './QuotaLimitsModal'

vi.mock('@/lib/app-context', () => ({ useAppContext: vi.fn() }))

const now = Math.floor(Date.now() / 1000)
const quota = (source: string, usedPercent: number, measuredAt = now) => ({
    source, usedPercent, measuredAt, resetsAt: null
})

function showLimits(...snapshots: (Partial<MachineQuotaSnapshot> & { machineId: string })[]) {
    localStorage.setItem('hapi-lang', 'en')
    const quotas: MachineQuotaSnapshot[] = snapshots.map(snapshot => ({
        displayName: snapshot.machineId, online: true, receivedAt: Date.now(), capturedAt: now,
        quotas: [], unavailable: [], ...snapshot,
    }))
    const api = { getQuotas: async () => ({ quotas }) }
    vi.mocked(useAppContext).mockReturnValue({ api } as unknown as ReturnType<typeof useAppContext>)
    render(
        <QueryClientProvider client={new QueryClient()}>
            <I18nProvider><QuotaLimitsModal isOpen onClose={vi.fn()} /></I18nProvider>
        </QueryClientProvider>
    )
}

it('shows one Cursor row with the newest measurement, even when an older reading arrived later', async () => {
    showLimits(
        { machineId: 'R3', quotas: [quota('cursor:monthly', 55, now - 60), quota('codex:weekly', 34)] },
        { machineId: 'LENOVO', receivedAt: Date.now() - 500, quotas: [quota('cursor:monthly', 0), quota('codex:5h', 12)] },
    )
    expect(await screen.findByText('Cursor · month')).toBeInTheDocument()
    expect(screen.getByText('0% used')).toBeInTheDocument()
    expect(screen.queryByText('55% used')).toBeNull()
    expect(screen.getByText('Codex · week')).toBeInTheDocument()
    expect(screen.getByText('Codex · 5h')).toBeInTheDocument()
    expect(screen.queryByText(/R3|LENOVO/)).toBeNull()
})

it('preserves independent accounts, flags offline data and shows errors only for missing sources', async () => {
    showLimits(
        { machineId: 'R3', online: false, quotas: [quota('agy:a:weekly', 17), quota('cursor:monthly', 23)] },
        { machineId: 'LENOVO', quotas: [quota('agy:b:weekly', 20)], unavailable: [
            { source: 'cursor:monthly', reason: 'auth_expired' },
            { source: 'codex:weekly', reason: 'auth_expired' },
        ] },
    )
    expect(await screen.findByText('23% used')).toBeInTheDocument()
    expect(screen.getByText('17% used')).toBeInTheDocument()
    expect(screen.getByText('20% used')).toBeInTheDocument()
    expect(screen.getAllByText('Runner offline')).toHaveLength(2)
    expect(screen.getByText('Authentication expired')).toBeInTheDocument()
})

it('keeps the newest Cursor cycle and shows OpenCode week before month across runners', async () => {
    showLimits(
        { machineId: 'R3', quotas: [quota('cursor:monthly', 51, now - 60)],
            unavailable: [{ source: 'opencode', reason: 'auth_expired' }] },
        { machineId: 'LENOVO', quotas: [quota('opencode:monthly', 22), quota('cursor:weekly', 7), quota('opencode:weekly', 46)] },
    )
    await screen.findByText('Cursor · week')
    expect(screen.getAllByText(/^(Cursor|OpenCode Go) ·/).map(label => label.parentElement?.textContent)).toEqual([
        'OpenCode Go · week46% used',
        'OpenCode Go · month22% used',
        'Cursor · week7% used',
    ])
    expect(screen.queryByText('API key expired')).toBeNull()
})
