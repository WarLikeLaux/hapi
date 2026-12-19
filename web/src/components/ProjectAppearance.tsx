import { renderProjectIcon } from '@/components/projectIcon'
import { useRef, useState } from 'react'
import { ProjectAvatarSchema, type ProjectPreference } from '@hapi/protocol/apiTypes'
import { useTranslation } from '@/lib/use-translation'
import { CheckIcon } from '@/components/icons'
import { PROJECT_LABEL_HUES, SessionProjectBadge } from '@/components/SessionRowSummary'

type AppearancePatch = Pick<ProjectPreference, 'avatarDataUrl' | 'colorHue'>

async function thumbnail(file: File): Promise<string> {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
        throw new Error('Unsupported image')
    }
    const image = await createImageBitmap(file)
    try {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 80
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Canvas unavailable')
        const side = Math.min(image.width, image.height)
        context.imageSmoothingQuality = 'high'
        context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 80, 80)
        return ProjectAvatarSchema.parse(canvas.toDataURL('image/png'))
    } finally {
        image.close()
    }
}

export function ProjectAppearance({ project, label, disabled, inMenu, onChange }: {
    inMenu?: boolean
    project: ProjectPreference
    label: string
    disabled?: boolean
    onChange: (patch: AppearancePatch) => Promise<boolean>
}) {
    const { t } = useTranslation()
    const input = useRef<HTMLInputElement>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const upload = t(project.avatarDataUrl ? 'project.replaceAvatar' : 'project.uploadAvatar')

    async function change(patch: AppearancePatch, file?: File) {
        setBusy(true)
        setError(null)
        try {
            if (file) {
                try {
                    patch = { avatarDataUrl: await thumbnail(file) }
                } catch {
                    setError(t('project.invalidAvatar'))
                    return
                }
            }
            if (!await onChange(patch)) setError(t('newSession.projects.error'))
        } catch {
            setError(t('newSession.projects.error'))
        } finally {
            setBusy(false)
        }
    }

    return <fieldset disabled={disabled || busy} className="mx-2 mb-1.5 min-w-0 border-b border-[var(--app-divider)] py-2 text-sm disabled:opacity-60">
        <div className="flex items-center gap-2">
            {renderProjectIcon(project.path, project.avatarDataUrl, 'size-9 shrink-0')}
            <input ref={input} hidden type="file" accept="image/png,image/jpeg,image/webp" aria-label={upload}
                onChange={event => {
                    const file = event.currentTarget.files?.[0]
                    event.currentTarget.value = ''
                    if (file) void change({}, file)
                }} />
            <button type="button" role={inMenu ? 'menuitem' : undefined} className="min-h-9 rounded px-1 text-[var(--app-link)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--app-link)]" onClick={() => input.current?.click()}>{upload}</button>
            {project.avatarDataUrl ? <button type="button" className="ml-auto min-h-9 text-red-500 hover:underline"
                onClick={() => void change({ avatarDataUrl: null })}>{t('project.removeAvatar')}</button> : null}
        </div>
        <div className="mt-1 flex items-center gap-2 text-xs">
            <span className="shrink-0 text-[var(--app-hint)]">{t('project.color')}</span>
            <SessionProjectBadge label={label} path={project.path} colorHue={project.colorHue}
                testId="project-color-preview" className="min-w-0" />
            <button type="button" className="ml-auto min-h-8 shrink-0 text-[var(--app-link)] disabled:text-[var(--app-hint)]"
                disabled={project.colorHue == null} onClick={() => void change({ colorHue: null })}>{t('project.auto')}</button>
        </div>
        <div className="grid grid-cols-6" role="group" aria-label={t('project.color')}>
            {PROJECT_LABEL_HUES.map((hue, index) => (
                <button key={hue} type="button" aria-pressed={project.colorHue === hue}
                    aria-label={t('project.swatch', { n: index + 1 })}
                    className="flex h-9 items-center justify-center rounded-full hover:bg-[var(--app-secondary-bg)]"
                    onClick={() => void change({ colorHue: hue })}>
                    <span className="flex size-6 items-center justify-center rounded-full text-black" style={{ backgroundColor: `hsl(${hue} 78% 66%)` }}>
                        {project.colorHue === hue ? <CheckIcon className="size-4" /> : null}
                    </span>
                </button>
            ))}
        </div>
        {error ? <p role="alert" className="text-xs text-red-500">{error}</p> : null}
    </fieldset>
}
