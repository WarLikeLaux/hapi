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
        expect(tooltip).not.toHaveTextContent('°C')
    })

    it('shows only the available temperatures for each machine', () => {
        renderBar({
            machines: [
                { ...defaultMachines[0], healthPresentation: presentMachineHealth({
                    collectedAt: 1, cpuPercent: 12, cpuTemperatureC: 54, cpuTemperatureLimitC: 90, ssdTemperatureC: 38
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
        expect(tooltipFor(/^Teemo/)).not.toHaveTextContent('°C')
    })
})
