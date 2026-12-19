import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { getProjectLabelHue } from '@/components/SessionRowSummary'
import { defaultProjectPreference, projectKey } from './useCreateSessionProjects'
import { DirectorySection, MachineProjectShortcuts } from './DirectorySection'

vi.mock('@/lib/use-translation', () => ({
    useTranslation: () => ({ t: (key: string) => key })
}))

describe('DirectorySection', () => {
    it('stretches the Browse button to the directory input height', () => {
        render(
            <DirectorySection
                directory=""
                suggestions={[]}
                selectedIndex={0}
                isDisabled={false}
                workPaths={[]}
                recentPaths={[]}
                showShortcutHint
                onDirectoryChange={vi.fn()}
                onDirectoryFocus={vi.fn()}
                onDirectoryBlur={vi.fn()}
                onDirectoryKeyDown={vi.fn()}
                onSuggestionSelect={vi.fn()}
                onPathClick={vi.fn()}
                onChooseFolder={vi.fn()}
            />
        )

        expect(screen.getByRole('button', { name: 'newSession.browse' })).toHaveClass('self-stretch')
        expect(screen.getByRole('textbox', { name: 'newSession.directory' }))
            .toHaveAccessibleDescription('newSession.noProjectShortcuts')
    })

    it.each([
        { path: 'C:\\Users\\Ananovo\\Downloads\\Agent\\Hapi', label: 'Hapi' },
        { path: '/home/shandori/code/hapi', label: 'hapi' },
    ])('shows only $label while preserving $path on click', ({ path, label }) => {
        const onPathClick = vi.fn()

        render(
            <DirectorySection
                directory=""
                suggestions={[]}
                selectedIndex={0}
                isDisabled={false}
                workPaths={[]}
                recentPaths={[path]}
                onDirectoryChange={vi.fn()}
                onDirectoryFocus={vi.fn()}
                onDirectoryBlur={vi.fn()}
                onDirectoryKeyDown={vi.fn()}
                onSuggestionSelect={vi.fn()}
                onPathClick={onPathClick}
            />
        )

        const recentPath = screen.getByRole('button', { name: path })
        expect(recentPath.textContent).toBe(label)
        expect(recentPath).toHaveAttribute('title', path)

        fireEvent.click(recentPath)
        expect(onPathClick).toHaveBeenCalledWith(path)
    })

    it('matches exact folder names across machines, ignoring aliases and parent directories', () => {
        const working = [
            { path: 'C:\\code\\HOMELAB\\', alias: 'desk', icon: 'mini-pc' },
            { path: '/code/masik', alias: null, icon: 'cat' },
            { path: '/code/hapi', alias: null, icon: null },
            { path: '/code/workspace', alias: 'hq', icon: 'layers' },
            { path: '/code/canary-hub', alias: null, icon: 'bird' },
            { path: '/code/health/demo', alias: 'health', icon: null },
        ].map(({ path, alias, icon }) => ({
            ...defaultProjectPreference('m', path), alias, icon, key: projectKey('m', path),
            host: 'Host', activity: 0, status: 'available' as const,
        }))
        render(<MachineProjectShortcuts working={working} recent={[]} preferences={working}
            checking={false} isDisabled={false} machineId="m" directory="" onSelect={vi.fn()} />)
        for (const { path, icon } of working) {
            const chip = screen.getByRole('button', { name: path + ' · Host' })
            if (icon) expect(chip.querySelector('.lucide-' + icon)).toHaveAttribute('aria-hidden', 'true')
            else expect(chip.querySelector('svg, img, [style*="mask"]')).toBeNull()
        }
    })

    it('shows saved avatars on the three Teletype shortcuts and preserves selection by machine and path', () => {
        const base = '/home/warlikelaux/code/teletypeapp-api'
        const avatarDataUrl = 'data:image/png;base64,test'
        const project = (host: string, path: string, alias: string) => ({
            ...defaultProjectPreference(host, path), alias, host, key: projectKey(host, path),
            activity: 0, status: 'available' as const,
        })
        const teletype = [
            project('R3', base, 'rem'),
            project('R3', base + '-php8', 'ram'),
            project('R3', base + '-php86', 'php86'),
        ].map(item => ({ ...item, avatarDataUrl }))
        const working = [...teletype, project('Other', base, 'rem')]
        const onSelect = vi.fn()
        render(<MachineProjectShortcuts working={working} recent={[]} preferences={working}
            checking={false} isDisabled={false} machineId="R3" directory="" onSelect={onSelect} />)

        for (const { path, alias } of teletype) {
            const chip = screen.getByRole('button', { name: path + ' · R3' })
            expect(chip).toHaveTextContent(alias)
            expect(chip.querySelector('img')).toHaveAttribute('src', avatarDataUrl)
            expect(chip.style.getPropertyValue('--session-project-bg')).toContain(`hsl(${getProjectLabelHue(path)} `)
            fireEvent.click(chip)
            expect(onSelect).toHaveBeenLastCalledWith('R3', path)
        }
        expect(screen.getByRole('button', { name: base + ' · Other' }).querySelector('img')).toBeNull()
    })

    it('colors recent path chips with the same project hue as the session list', () => {
        const path = '/home/user/code/hapi'
        const hue = getProjectLabelHue(path)

        render(
            <DirectorySection
                directory=""
                suggestions={[]}
                selectedIndex={0}
                isDisabled={false}
                workPaths={[]}
                recentPaths={[path]}
                onDirectoryChange={vi.fn()}
                onDirectoryFocus={vi.fn()}
                onDirectoryBlur={vi.fn()}
                onDirectoryKeyDown={vi.fn()}
                onSuggestionSelect={vi.fn()}
                onPathClick={vi.fn()}
            />
        )

        const recentPath = screen.getByRole('button', { name: path })
        const style = recentPath.getAttribute('style') ?? ''
        expect(style).toContain(`hsl(${hue} 78% 27%)`)
        expect(style).toContain(`hsl(${hue} 68% 30%)`)
    })

    it('renders separate Working and Recent rows with their own labels', () => {
        const workPath = '/code/corp-api'
        const recentPath = '/code/side-thing'

        render(
            <DirectorySection
                directory=""
                suggestions={[]}
                selectedIndex={0}
                isDisabled={false}
                workPaths={[workPath]}
                recentPaths={[recentPath]}
                onDirectoryChange={vi.fn()}
                onDirectoryFocus={vi.fn()}
                onDirectoryBlur={vi.fn()}
                onDirectoryKeyDown={vi.fn()}
                onSuggestionSelect={vi.fn()}
                onPathClick={vi.fn()}
            />
        )

        expect(screen.getByRole('button', { name: workPath })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: recentPath })).toBeInTheDocument()
        expect(screen.getByText('newSession.working:')).toBeInTheDocument()
        expect(screen.getByText('newSession.recent:')).toBeInTheDocument()
    })

    it('hides a row when its list is empty', () => {
        render(
            <DirectorySection
                directory=""
                suggestions={[]}
                selectedIndex={0}
                isDisabled={false}
                workPaths={[]}
                recentPaths={['/code/x']}
                onDirectoryChange={vi.fn()}
                onDirectoryFocus={vi.fn()}
                onDirectoryBlur={vi.fn()}
                onDirectoryKeyDown={vi.fn()}
                onSuggestionSelect={vi.fn()}
                onPathClick={vi.fn()}
            />
        )

        expect(screen.queryByText('newSession.working:')).not.toBeInTheDocument()
        expect(screen.getByText('newSession.recent:')).toBeInTheDocument()
    })
})
