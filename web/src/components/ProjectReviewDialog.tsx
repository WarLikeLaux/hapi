import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
    ProjectReviewSchema, REVIEW_SCOPES, reviewInstructions, type ProjectReview, type ProjectReviewResult,
} from '@hapi/protocol'
import { ArrowLeft, ArrowRight, FileText, Languages, Network, RotateCcw } from 'lucide-react'
import type { ApiClient } from '@/api/client'
import { en, ru } from '@/lib/locales'
import { useTranslation } from '@/lib/use-translation'
import { randomId } from '@/lib/randomId'
import { Button } from './ui/button'
import { SelectControl } from './ui/select-control'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { ReviewTeam } from './ReviewTeam'
import { useReviewTeam } from './useReviewTeam'

type Props = {
    api: ApiClient
    sourceId: string
    directory: string
    machineId: string
    onOpen: (judgeId: string) => void
    onClose: () => void
}

const field = 'rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-[var(--app-link)]'
const hint = 'text-xs leading-relaxed text-[var(--app-hint)]'
const templates = ['task', 'diagnosis', 'compatibility', 'load', 'tests', 'blank'] as const
type Template = typeof templates[number]
const selected = 'aria-pressed:border-[var(--app-link)] aria-pressed:bg-[var(--app-link)]/10 aria-pressed:text-[var(--app-link)]'

const languageKey = 'hapi.reviewLanguage'

function readReviewLanguage(): ProjectReview['language'] {
    try {
        return localStorage.getItem(languageKey) === 'en' ? 'en' : 'ru'
    } catch {
        return 'ru'
    }
}

export function ProjectReviewDialog({ api, machineId, directory, sourceId, onOpen, onClose }: Props) {
    const { t } = useTranslation()
    const [language, setLanguage] = useState<ProjectReview['language']>(readReviewLanguage)
    const prompts = language === 'ru' ? ru : en
    const changeLanguage = (value: string) => {
        const next = value === 'en' ? 'en' : 'ru'
        setLanguage(next)
        try {
            localStorage.setItem(languageKey, next)
        } catch {
            // The selection still applies to this review when storage is disabled.
        }
    }
    const client = useQueryClient()
    const team = useReviewTeam(api, machineId, directory)
    const [judge, ...reviewers] = team.rows.map(row => row.seat)
    const [preview, setPreview] = useState<keyof ReturnType<typeof reviewInstructions> | null>(null)
    const [scope, setScope] = useState<ProjectReview['scope']>('task')
    const [base, setBase] = useState('')
    const [template, setTemplate] = useState<Template>('task')
    const [drafts, setDrafts] = useState<Partial<Record<Template, string>>>({})
    const example = template === 'blank' ? '' : prompts[`review.example.${template}`]
    const prompt = drafts[template] ?? example
    const [pending, setPending] = useState(false)
    const [result, setResult] = useState<ProjectReviewResult>()
    const [error, setError] = useState('')
    const request = useRef<{ settings: string; id: string } | null>(null)
    const active = useRef(true)
    useEffect(() => {
        active.current = true
        return () => { active.current = false }
    }, [])

    const start = async () => {
        if (!judge || pending) return
        const options = {
            judge, reviewers, prompt, scope, base: scope === 'branch' ? base.trim() : undefined,
            language,
        }
        const settings = JSON.stringify(options)
        if (request.current?.settings !== settings) request.current = { settings, id: randomId() }
        const input = ProjectReviewSchema.safeParse({ ...options, requestId: request.current.id })
        if (!input.success) {
            setError(t('review.invalid'))
            return
        }
        setPending(true)
        setError('')
        try {
            const response = await api.launchProjectReview(sourceId, input.data)
            if (!active.current) return
            if (response.started && response.judgeId && !response.failures.length) onOpen(response.judgeId)
            else setResult(response)
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason))
        } finally {
            void client.invalidateQueries({ queryKey: ['session-groups'] })
            void client.invalidateQueries({ queryKey: ['sessions'] })
            setPending(false)
        }
    }

    const disabled = pending || !judge || Boolean(team.error) || team.invalid || team.loadingModels
        || !prompt.trim() || (scope === 'branch' && !base.trim())
    const instructions = preview && reviewInstructions({
        language, scope, base: base.trim(), prompt: prompt.trim(),
    }, sourceId, reviewers.map((_, i) => '{' + prompts['review.expert'].replace('{n}', String(i + 1)) + '}'))

    return <Dialog open onOpenChange={open => { if (!open && !pending) onClose() }}>
        <DialogContent className="flex max-h-[92dvh] w-[calc(100vw-40px)] max-w-[1230px] flex-col overflow-hidden p-0 [font-family:Arial,sans-serif] text-sm"
            onOpenAutoFocus={event => event.preventDefault()} closeButtonClassName="top-6 right-5">
            <DialogHeader className="shrink-0 flex-row items-center gap-3 space-y-0 border-b border-[var(--app-border)] px-6 py-4 pr-20">
                <Network className="size-6 shrink-0 text-[var(--app-link)]" />
                <div className="min-w-0">
                    <DialogTitle className="text-xl">{t('review.title')}</DialogTitle>
                    <DialogDescription className="mt-1 truncate font-mono text-xs" title={directory}>{directory}</DialogDescription>
                </div>
                <label className="ml-auto flex shrink-0 items-center gap-2.5 text-[13px] text-[var(--app-hint)]">
                    <Languages aria-hidden className="size-4" />
                    {t('review.language')}
                    <SelectControl containerClassName="ml-1 w-32" className="pl-4"
                        value={language} disabled={pending || Boolean(result)}
                        onChange={event => changeLanguage(event.target.value)}>
                        <option lang="ru" value="ru">Русский</option>
                        <option lang="en" value="en">English</option>
                    </SelectControl>
                </label>
            </DialogHeader>
            <form className="flex min-h-0 flex-col" onSubmit={event => { event.preventDefault(); if (!disabled) void start() }}>
                {preview && instructions ? <div className="grid h-[680px] min-h-0 grid-cols-[252px_minmax(0,1fr)]">
                    <nav className="space-y-2 overflow-auto border-r border-[var(--app-border)] p-5">
                        {(['judge', 'first', 'verify', 'challenge'] as const).map(key =>
                            <button key={key} type="button" onClick={() => setPreview(key)} aria-pressed={preview === key}
                                className={`w-full rounded-lg border border-transparent px-3 py-2.5 text-left font-medium hover:bg-[var(--app-subtle-bg)] ${selected}`}>
                                {t('review.preview.' + key)}
                            </button>)}
                        <p className={`${hint} px-3 pt-2`}>{t('review.preview.hint')}</p>
                    </nav>
                    <article key={preview + language} lang={language} tabIndex={0} className="overflow-y-auto overscroll-contain px-8 py-5 text-[15px] leading-[1.5] [overflow-wrap:anywhere]">
                        {instructions[preview].split('\n\n').map((block, i) => {
                            if (block.startsWith('HAPI_VOTE ')) {
                                return <code key={i} className="block rounded-lg bg-[var(--app-bg)] px-4 py-3 text-[13px] text-[var(--app-link)]">{block}</code>
                            }
                            const [title, ...lines] = block.split('\n')
                            const section = /^\d+\. /.test(title) && lines.length
                            return <p key={i} className="mb-3 whitespace-pre-wrap">
                                {section ? <><strong className="block text-[var(--app-link)]">{title}</strong>{lines.join('\n')}</> : block}
                            </p>
                        })}
                    </article>
                </div> : <fieldset disabled={pending || Boolean(result)}
                    className="grid min-h-0 min-w-0 grid-cols-[33%_minmax(0,1fr)] min-[1024px]:grid-cols-[35%_minmax(0,1fr)] overflow-y-auto overscroll-contain">
                    <section className="flex min-w-0 flex-col gap-5 border-r border-[var(--app-border)] p-4 min-[1150px]:p-6">
                        <div className="space-y-2">
                            <label htmlFor="review-scope" className="block text-base font-semibold">{t('review.scope')}</label>
                            <SelectControl id="review-scope" value={scope}
                                onChange={event => setScope(event.target.value as ProjectReview['scope'])}>
                                {REVIEW_SCOPES.map(key => <option key={key} value={key}>{t('review.' + key)}</option>)}
                            </SelectControl>
                            {scope === 'branch' && <input className={`${field} h-10 w-full`} aria-label={t('review.base')}
                                placeholder={t('review.base')} value={base} maxLength={256} onChange={event => setBase(event.target.value)} />}
                        </div>
                        <div className="space-y-2">
                            <label htmlFor="review-template" className="block font-semibold">{t('review.template')}</label>
                            <SelectControl id="review-template" value={template}
                                onChange={event => setTemplate(event.target.value as Template)}>
                                {templates.map(key => <option key={key} value={key}>{t('review.template.' + key)}</option>)}
                            </SelectControl>
                        </div>
                        <div className="flex flex-1 flex-col gap-2">
                            <div className="flex items-center justify-between">
                                <label htmlFor="review-prompt" className="font-semibold">{t('review.prompt')}</label>
                                {template !== 'blank' && prompt !== example && <button type="button"
                                    onClick={() => setDrafts({ ...drafts, [template]: undefined })}
                                    className="flex items-center gap-1 text-xs text-[var(--app-link)] hover:underline">
                                    <RotateCcw className="size-3" />{t('review.reset')}
                                </button>}
                            </div>
                            <textarea lang={language} key={template} id="review-prompt" value={prompt} maxLength={12000} required
                                className={`${field} min-h-56 flex-1 resize-y py-2.5 leading-relaxed`}
                                onChange={event => setDrafts({ ...drafts, [template]: event.target.value === example ? undefined : event.target.value })}
                                placeholder={prompts['review.required']} />
                            <div className={`${hint} flex items-start justify-between gap-2`}>
                                <span>{t('review.editable')}</span>
                                <span className="shrink-0 tabular-nums">{prompt.length} / 12 000</span>
                            </div>
                        </div>
                    </section>
                    <ReviewTeam team={team} />
                </fieldset>}
                <div className="flex shrink-0 items-center gap-4 border-t border-[var(--app-border)] px-6 py-4">
                    <Button type="button" variant="outline" className="h-10 gap-2" onClick={() => setPreview(preview ? null : 'judge')}>
                        {preview ? <ArrowLeft className="size-4" /> : <FileText className="size-4" />}
                        {t(preview ? 'review.back' : 'review.preview')}
                    </Button>
                    <div className="ml-auto min-w-0">
                        {error && <p role="alert" className="max-h-24 overflow-auto break-words">{error}</p>}
                        {result && <>
                            <p role="status">{t(result.started ? 'review.partial' : 'review.failed')}</p>
                            <p className={`${hint} max-h-24 overflow-auto break-words`}>{result.failures.join(' · ')}</p>
                        </>}
                    </div>
                    {result ? result.judgeId && <Button type="button" onClick={() => onOpen(result.judgeId!)}>{t('review.open')}</Button>
                        : <Button type="submit" className="h-10 gap-3 px-5" disabled={disabled}>
                            {t(pending ? 'review.starting' : team.loadingModels ? 'review.modelsLoading' : 'review.start')}<ArrowRight className="size-4" />
                        </Button>}
                </div>
            </form>
        </DialogContent>
    </Dialog>
}
