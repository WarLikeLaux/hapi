import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SelectControl } from './select-control'

describe('SelectControl', () => {
    it('replaces the native arrow with an inset decorative chevron', () => {
        render(
            <SelectControl aria-label="Machine" defaultValue="local">
                <option value="local">Local</option>
            </SelectControl>
        )

        const select = screen.getByRole('combobox', { name: 'Machine' })
        const chevron = select.nextElementSibling

        expect(select).toHaveClass('appearance-none', 'pr-10')
        expect(chevron).toHaveAttribute('aria-hidden', 'true')
        expect(chevron).toHaveClass('pointer-events-none', 'right-3')
    })

    it('keeps the compact chevron clear of the value and preserves disabled options', () => {
        render(
            <SelectControl compact aria-label="Speed" defaultValue="ultrafast" className="px-1">
                <option value="standard" disabled>Standard</option>
                <option value="ultrafast">Ultrafast</option>
            </SelectControl>
        )

        const select = screen.getByRole('combobox', { name: 'Speed' })
        expect(select).toHaveClass('app-select', 'appearance-none', 'pr-5', 'h-8')
        expect(select.nextElementSibling).toHaveClass('right-1', 'pointer-events-none')
        expect(select).toHaveDisplayValue('Ultrafast')
        expect(screen.getByRole('option', { name: 'Standard' })).toBeDisabled()
    })

    it('preserves native select behavior and wrapper sizing classes', () => {
        const onChange = vi.fn()

        render(
            <SelectControl
                aria-label="Language"
                containerClassName="max-w-[55%]"
                defaultValue="en"
                onChange={onChange}
            >
                <option value="en">English</option>
                <option value="zh">Chinese</option>
            </SelectControl>
        )

        const select = screen.getByRole('combobox', { name: 'Language' })
        expect(select.parentElement).toHaveClass('max-w-[55%]')

        fireEvent.change(select, { target: { value: 'zh' } })
        expect(onChange).toHaveBeenCalledOnce()
        expect(select).toHaveValue('zh')
    })
})
