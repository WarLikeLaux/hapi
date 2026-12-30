import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MachineFilterBar } from './MachineFilterBar'
import { I18nProvider } from '@/lib/i18n-context'
import { presentMachineHealth } from '@/lib/machineHealth'

const defaultMachines: Parameters<typeof MachineFilterBar>[0]['machines'] = [
    { id: 'machine-1', label: 'Mint', activityCount: 0, healthPresentation: null },
    {
        id: 'machine-2',
        label: 'Teemo',
        activityCount: 2,
        healthPresentation: {
            metrics: [
                { id: 'cpu', shortLabel: 'CPU', percent: 12, tone: 'ok' },
                { id: 'ram', shortLabel: 'RAM', percent: 88, tone: 'warn' },
            ],
            overallTone: 'warn',
            status: 'elevated',
        },
    },
]

function renderBar(props: Partial<Parameters<typeof MachineFilterBar>[0]> = {}) {
    return render(
        <I18nProvider>
            <MachineFilterBar machines={defaultMachines} value={null} onChange={vi.fn()} {...props} />
        </I18nProvider>
    )
}

describe('MachineFilterBar', () => {
    it('renders only the machine toggles and labels their activity counts, including zero', () => {
        renderBar()

        const group = screen.getByRole('group', { name: 'Filter sessions by machine' })
        expect(within(group).getAllByRole('button', { pressed: false })).toEqual([
            within(group).getByRole('button', { name: 'Mint 0 Working + active', pressed: false }),
            within(group).getByRole('button', { name: 'Teemo 2 Working + active', pressed: false }),
        ])
    })

    it('selects a different machine and clears the filter when the pressed machine is toggled', () => {
        const onChange = vi.fn()
        renderBar({ value: 'machine-1', onChange })

        fireEvent.click(screen.getByRole('button', { name: /^Teemo/, pressed: false }))
        fireEvent.click(screen.getByRole('button', { name: /^Mint/, pressed: true }))

        expect(onChange.mock.calls).toEqual([['machine-2'], [null]])
    })

    it('keeps the existing machine capacity tooltip on the same button', () => {
        renderBar()

        const chip = screen.getByRole('button', { name: /^Teemo/ })
        const describedBy = chip.getAttribute('aria-describedby')
        expect(describedBy).toBeTruthy()

        const tooltip = document.getElementById(describedBy!)
        expect(tooltip).toHaveAttribute('role', 'tooltip')
        expect(tooltip).toHaveTextContent('Machine capacity')
        expect(tooltip).toHaveTextContent('CPU')
        expect(tooltip).toHaveTextContent('12%')
        expect(tooltip).toHaveTextContent('Elevated')
        expect(tooltip).not.toHaveTextContent('IO/W')
        expect(tooltip).not.toHaveTextContent('°C')
    })

    it('keeps the machine tooltip in English in a Russian interface', () => {
        const language = vi.spyOn(navigator, 'language', 'get').mockReturnValue('ru')
        try {
            renderBar()
            const chip = screen.getByRole('button', { name: /^Teemo/ })
            const tooltip = document.getElementById(chip.getAttribute('aria-describedby')!)!
            expect(document.documentElement.lang).toBe('ru')
            expect(within(tooltip).getByText('Machine capacity')).toBeInTheDocument()
            expect(within(tooltip).getByText('Elevated')).toBeInTheDocument()
            expect(within(tooltip).getByText('RAM')).toBeInTheDocument()
        } finally {
            language.mockRestore()
        }
    })

    it.each([0, 22.5])('shows %s%% iowait with a proportional meter and help text', (ioWaitPercent) => {
        renderBar({
            machines: [{
                ...defaultMachines[0],
                healthPresentation: presentMachineHealth({ collectedAt: 1, ioWaitPercent })
            }]
        })

        const value = screen.getByText('IO/W').nextElementSibling
        expect(value).toHaveTextContent(`${ioWaitPercent}%`)
        expect(value?.nextElementSibling?.firstChild).toHaveStyle({ width: `${ioWaitPercent}%` })
        expect(screen.getByRole('button', { name: /IO\/W.*every 10s/ })).toBeInTheDocument()
    })

    it('shows disk space in one row while keeping proportional fill', () => {
        const gib = 1024 ** 3
        renderBar({
            machines: [{
                ...defaultMachines[0],
                healthPresentation: presentMachineHealth({
                    collectedAt: 1,
                    diskUsedBytes: 45 * gib,
                    diskTotalBytes: 467 * gib,
                    diskAvailableBytes: 398 * gib
                })
            }]
        })

        const chip = screen.getByRole('button', { name: /^Mint/ })
        const tooltip = document.getElementById(chip.getAttribute('aria-describedby')!)!
        const disk = within(tooltip).getByText('Disk')
        expect(disk.nextElementSibling).toHaveTextContent(/^45 \/ 467 GB$/)
        expect(disk.nextElementSibling?.nextElementSibling?.firstChild).toHaveStyle({ width: '11%' })
        expect(tooltip).not.toHaveTextContent(/11%|used of|free/)
    })

    it.each([
        [74, 84, 4, 'bg-[var(--app-link)]/70', '50%'],
        [75, 85, 8, 'bg-[var(--app-badge-warning-text)]', '100%'],
        [90, 95, 12, 'bg-[var(--app-badge-error-text)]', '100%']
    ])('colors the fills at %i%% capacity, %i%% disk usage, and %i load', (percent, diskPercent, load1m, fillClass, loadWidth) => {
        renderBar({
            machines: [{
                ...defaultMachines[0],
                healthPresentation: presentMachineHealth({
                    collectedAt: 1,
                    cpuPercent: percent,
                    memoryPercent: percent,
                    diskUsedBytes: diskPercent,
                    diskTotalBytes: 100,
                    load1m,
                    cpuCount: 8,
                    cpuTemperatureC: percent * 0.8,
                    cpuTemperatureLimitC: 80,
                    ssdTemperatureC: percent,
                    ssdTemperatureLimitC: 100
                })
            }]
        })

        const chip = screen.getByRole('button', { name: /^Mint/ })
        const tooltip = within(document.getElementById(chip.getAttribute('aria-describedby')!)!)
        for (const label of ['CPU', 'RAM', 'Disk', 'CPU temp', 'SSD temp']) {
            const fill = tooltip.getByText(label, { exact: true })
                .nextElementSibling?.nextElementSibling?.firstChild
            expect(fill).toHaveClass(fillClass)
        }
        const loadValue = tooltip.getByText('Load', { exact: true }).nextElementSibling
        expect(loadValue).toHaveTextContent(`${load1m.toFixed(1)} / 8 CPU`)
        const loadFill = loadValue?.nextElementSibling?.firstChild
        expect(loadFill).toHaveClass(fillClass)
        expect(loadFill).toHaveStyle({ width: loadWidth })
    })

    it('shows only the available temperatures for each machine', () => {
        renderBar({
            machines: [
                { ...defaultMachines[0], healthPresentation: presentMachineHealth({
                    collectedAt: 1, cpuPercent: 12, cpuTemperatureC: 54, cpuTemperatureLimitC: 90,
                    ssdTemperatureC: 38, uptimeSeconds: 6_540
                }) },
                defaultMachines[1]
            ]
        })

        const tooltipFor = (name: RegExp) => {
            const id = screen.getByRole('button', { name }).getAttribute('aria-describedby')
            return document.getElementById(id!)
        }
        const tooltip = tooltipFor(/^Mint/)
        expect(tooltip).not.toHaveTextContent('Healthy')
        expect(tooltip).toHaveTextContent('CPU temp54 / 90 °C')
        expect(tooltip).toHaveTextContent('SSD temp38 °C')
        expect(tooltip).not.toHaveTextContent('RAM temp')
        expect(within(tooltip!).getByText('54 / 90 °C').nextElementSibling?.firstChild).toHaveStyle({ width: '60%' })
        expect(within(tooltip!).getByText('38 °C').nextElementSibling).toBeNull()
        expect(tooltip!.textContent).toMatch(/SSD temp38 °CUptime1h 49m$/)
        expect(tooltipFor(/^Teemo/)).not.toHaveTextContent('°C')
    })
})
