import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
    acceptedForRepair, reviewMarkdown, reviewStatus, type ReviewDecision, type ReviewFinding,
    type ReviewReport, type ReviewVote,
} from '@hapi/protocol'
import { ArrowLeft, ArrowRight, Check, Copy, Download, ExternalLink, FileText, RotateCcw, Send } from 'lucide-react'
import type { ApiClient } from '@/api/client'
import { safeCopyToClipboard } from '@/lib/clipboard'
import { useTranslation } from '@/lib/use-translation'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'

const hint = 'text-[var(--app-hint)]'
const edge = 'border-[var(--app-border)]'
const link = 'text-[var(--app-link)]'
const colors = {
    confirmed: 'text-emerald-700 dark:text-emerald-300', pending: hint,
    disputed: 'text-amber-700 dark:text-amber-300', refuted: hint,
}
const severity = {
    P0: 'text-red-600 dark:text-red-300 bg-red-500/10', P1: 'text-orange-700 dark:text-orange-300 bg-orange-500/10',
    P2: 'text-[var(--app-link)] bg-[var(--app-link)]/10', P3: 'text-[var(--app-hint)] bg-[var(--app-subtle-bg)]',
}

function download(report: ReviewReport) {
    const url = URL.createObjectURL(new Blob([reviewMarkdown(report)], { type: 'text/markdown;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `review-${report.project}-v${report.version}.md`
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Evidence({ votes, report }: { votes: ReviewVote[]; report: ReviewReport }) {
    const { t } = useTranslation()
    return votes.map(vote => (
        <div key={vote.reviewer} className={`flex items-baseline gap-4 border-t py-3 ${edge}`}>
            <a className={`flex shrink-0 items-center gap-1 font-semibold ${link}`} target="_blank" rel="noreferrer"
                href={`/sessions/${encodeURIComponent(vote.reviewer)}`}>
                R{report.reviewers.indexOf(vote.reviewer) + 1} <ExternalLink size={12} />
            </a>
            <div>
                <div className={`mb-1 flex gap-5 text-xs ${hint}`}>
                    {(['symptom', 'cause'] as const).map(key => (
                        <span key={key}>{t(`report.${key}`)} · <b className={vote[key] === 'yes' ? colors.confirmed
                            : vote[key] === 'no' ? colors.disputed : hint}>{t(`report.${vote[key]}`)}</b></span>
                    ))}
                </div>
                {vote.evidence}
            </div>
        </div>
    ))
}

function FindingDetails({ item, report }: { item: ReviewFinding; report: ReviewReport }) {
    const { t } = useTranslation()
    return <article className="min-h-0 flex-1 select-text overflow-y-auto px-7 py-5 leading-relaxed [overflow-wrap:anywhere]">
        <div className="flex items-center gap-3 text-xs">
            <span className={`rounded px-2 py-0.5 font-semibold ${severity[item.priority]}`}>{item.priority}</span>
            <span className={hint}>{item.id}</span>
            <code className={link}>{item.location}</code>
        </div>
        <h2 className="mt-2 text-xl font-semibold">{item.title}</h2>
        <div className={`my-4 grid grid-cols-2 divide-x divide-[var(--app-border)] rounded-lg border py-3 ${edge}`}>
            {(['symptom', 'cause'] as const).map(key => {
                const state = reviewStatus(item, key)
                return <div key={key} className="flex flex-wrap items-baseline gap-x-2 px-4">
                    <span className={hint}>{t(`report.${key}`)}</span>
                    {key === 'cause' && !item.cause ? <span>{t('report.noCause')}</span> : <>
                        <b className={colors[state]}>{t(`report.${state}`)}</b>
                        <span className={`ml-auto text-xs ${hint}`} title={t('report.votes')}>
                            {item.votes.filter(vote => vote[key] === 'yes').length} / {report.reviewers.length}
                        </span>
                    </>}
                </div>
            })}
        </div>
        <dl className="grid grid-cols-[minmax(116px,auto)_1fr] items-start gap-x-5 gap-y-3">
            {([['impact', item.impact], ['steps', item.reproduction], ['cause', item.cause],
                ['suggestion', item.recommendation]] as const).map(([field, value]) => value && (
                <div className="contents" key={field}>
                    <dt className={hint}>{t(`report.${field}`)}</dt>
                    <dd className="whitespace-pre-wrap">{value}</dd>
                </div>
            ))}
        </dl>
        <h3 className="mb-2 mt-6 font-semibold">{t('report.evidence')}
            <span className={`ml-3 text-xs font-normal ${hint}`}>{t('report.round')} {item.round}</span>
        </h3>
        {item.note && <p className={`mb-2 ${hint}`}>{item.note}</p>}
        {!item.votes.length && <p className={hint}>{t('report.waiting')}</p>}
        <Evidence votes={item.votes} report={report} />
        {item.previous.map(round => <details key={round.round} className="mt-3">
            <summary className={`cursor-pointer ${link}`}>{t('report.round')} {round.round}</summary>
            {round.note}
            <Evidence votes={round.votes} report={report} />
        </details>)}
    </article>
}

type Props = { api: ApiClient; judgeId: string; onClose: () => void }

export function ReviewReportDialog({ api, judgeId, onClose }: Props) {
    const { t } = useTranslation()
    const cache = useQueryClient()
    const queryKey = ['review-report', judgeId]
    const query = useQuery({
        queryKey, queryFn: () => api.getReviewReport(judgeId), refetchInterval: 3000, retry: false,
    })
    const report = query.data
    const [selected, select] = useState('')
    const [onlyConfirmed, setOnlyConfirmed] = useState(false)
    const [recheck, setRecheck] = useState<string>()
    const [note, setNote] = useState('')
    const [preview, setPreview] = useState<ReviewReport>()
    const [copied, setCopied] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const all = [...(report?.findings ?? [])].sort((a, b) => a.priority.localeCompare(b.priority))
    const confirmed = all.filter(item => reviewStatus(item) === 'confirmed')
    const visible = onlyConfirmed ? confirmed : all
    // Keep the open finding stable when a higher-priority one arrives.
    const item = visible.find(row => row.id === selected) ?? visible[0]
    if (item && selected !== item.id) select(item.id)
    const count = report ? acceptedForRepair(report).length : 0
    const stale = preview && preview.version !== report?.version
    const text = preview ? reviewMarkdown(preview, true) : ''
    const reset = () => {
        setPreview(undefined)
        setRecheck(undefined)
        setNote('')
        setError('')
        setCopied(false)
    }
    const save = async (decision?: ReviewDecision['decision']) => {
        if (!report || busy) return
        setBusy(true)
        setError('')
        try {
            const updated = decision && item
                ? await api.decideReviewFinding(judgeId, { id: item.id, decision, version: report.version,
                    note: decision === 'recheck' ? note : undefined })
                : preview && !stale ? await api.sendReviewFixes(judgeId, preview.version) : null
            if (updated) {
                await cache.cancelQueries({ queryKey })
                cache.setQueryData(queryKey, updated)
                reset()
            }
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e))
            void query.refetch()
        } finally {
            setBusy(false)
        }
    }

    return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
        <DialogContent className="flex h-[min(830px,92dvh)] w-[calc(100vw-40px)] max-w-[1190px] flex-col overflow-hidden p-0 text-sm [font-family:Arial,sans-serif]"
            onOpenAutoFocus={event => event.preventDefault()} closeButtonClassName="top-6 right-5">
            <header className={`flex items-center gap-4 border-b py-4 pl-6 pr-20 ${edge}`}>
                <FileText size={23} className={link} />
                <div className="min-w-0 flex-1">
                    <DialogTitle className="truncate text-xl">{t('report.title')} · {report?.project}</DialogTitle>
                    <DialogDescription className="mt-1 text-xs">
                        {report && <>{t(`report.${report.phase}`)}　·　{t('report.reviewers')} {report.reviewers.length}
                            {report.missing > 0 && `　·　${t('report.missing')} ${report.missing}`}　·　v{report.version}</>}
                    </DialogDescription>
                </div>
                {report && <Button variant="outline" className="gap-2" onClick={() => download(report)}>
                    <Download size={15} />{t('report.download')}
                </Button>}
            </header>
            {(query.isError || error || stale) && <div role="alert" className="flex items-center gap-4 bg-orange-500/10 px-6 py-3">
                {stale ? t('report.stale') : error || t('report.failed')}
                {query.isError && <Button size="sm" variant="outline" onClick={() => void query.refetch()}>{t('report.refresh')}</Button>}
            </div>}
            {query.isPending && <p role="status" className={`m-auto ${hint}`}>{t('report.waiting')}</p>}
            {report && (preview ? <>
                <div className="flex min-h-0 flex-1 flex-col gap-4 px-7 py-5">
                    <p>{t('report.target')}　<a className={link} target="_blank" rel="noreferrer"
                        href={`/sessions/${preview.sourceId}`}>{preview.project} · {preview.sourceId.slice(0, 8)} <ExternalLink size={14} className="inline align-text-top" /></a></p>
                    <pre className={`min-h-0 flex-1 select-text overflow-auto whitespace-pre-wrap rounded-xl border bg-[var(--app-bg)] p-5 text-sm leading-relaxed [overflow-wrap:anywhere] ${edge}`}>{text}</pre>
                </div>
                <footer className={`flex gap-3 border-t px-7 py-4 ${edge}`}>
                    <Button className="mr-auto gap-2" variant="outline" onClick={reset}><ArrowLeft size={16} />{t('report.back')}</Button>
                    <Button variant="outline" className="gap-2" onClick={() => void safeCopyToClipboard(text)
                        .then(() => setCopied(true)).catch(e => setError(String(e)))}>
                        <Copy size={16} />{t(copied ? 'report.copied' : 'report.copy')}
                    </Button>
                    <Button className="gap-2" disabled={busy || stale || query.isError} onClick={() => void save()}>
                        <Send size={16} />{t('report.send')}
                    </Button>
                </footer>
            </> : <>
                <div className="flex min-h-0 flex-1">
                    <aside className={`w-[32%] min-w-[282px] overflow-y-auto border-r bg-[var(--app-bg)] px-3 py-4 ${edge}`}>
                        <div className="mb-4 px-2 leading-relaxed [overflow-wrap:anywhere]">
                            <details className="mb-3">
                                <summary className={`cursor-pointer ${link}`}>{t('report.prompt')}</summary>
                                <p className="mt-2 select-text whitespace-pre-wrap">{report.prompt}</p>
                            </details>
                            <p className="max-h-[22dvh] select-text overflow-y-auto whitespace-pre-wrap">{report.summary || t(report.phase === 'incomplete' ? 'report.incomplete' : 'report.waiting')}</p>
                        </div>
                        <div className={`mb-3 flex gap-1 border-t pt-4 ${edge}`}>
                            {[false, true].map(flag => <button key={String(flag)} aria-pressed={onlyConfirmed === flag}
                                className={`rounded-lg px-3 py-1.5 ${hint} aria-pressed:bg-[var(--app-link)]/15 aria-pressed:text-[var(--app-link)]`}
                                onClick={() => { setOnlyConfirmed(flag); reset() }}>
                                {flag ? t('report.confirmed') : t('report.all')} · {flag ? confirmed.length : all.length}
                            </button>)}
                        </div>
                        {visible.map(row => {
                            const state = reviewStatus(row)
                            return <button key={row.id} aria-current={row.id === item?.id}
                                onClick={() => { select(row.id); reset() }}
                                className="mb-2 block w-full rounded-lg border border-transparent px-3 py-3 text-left hover:bg-[var(--app-subtle-bg)] aria-current:border-[var(--app-link)]/60 aria-current:bg-[var(--app-link)]/10">
                                <span className={`mb-1.5 flex items-center gap-2 text-xs ${hint}`}>
                                    <span className={`rounded px-1.5 py-0.5 font-semibold ${severity[row.priority]}`}>{row.priority}</span>
                                    {row.id}
                                    <span className={`ml-auto ${colors[state]}`}>{t(`report.${state}`)}</span>
                                </span>
                                <span className="block leading-snug [overflow-wrap:anywhere]">{row.title}</span>
                                {(row.sentAt || row.decision !== 'open') && <span className={`mt-1.5 block text-xs ${link}`}>
                                    {row.sentAt ? t('report.sent') : row.decision === 'recheck' ? t('report.rechecking')
                                        : row.decision === 'accepted' ? t('report.accepted') : t('report.deferred')}
                                </span>}
                            </button>
                        })}
                    </aside>
                    <section className="flex min-w-0 flex-1 flex-col">
                        {item ? <>
                            <FindingDetails key={item.id} item={item} report={report} />
                            <div className={`flex items-center gap-2 border-t px-7 py-4 ${edge}`}>
                                {item.sentAt ? <span className={link}>{t('report.sent')}</span>
                                    : recheck === item.id ? <>
                                        <input aria-label={t('report.note')} autoFocus value={note} maxLength={1000} placeholder={t('report.note')}
                                            className={`h-9 min-w-0 flex-1 rounded-lg border bg-[var(--app-bg)] px-3 ${edge}`}
                                            onChange={event => setNote(event.target.value)} />
                                        <Button variant="outline" onClick={reset}>{t('report.cancel')}</Button>
                                        <Button disabled={busy} onClick={() => void save('recheck')}>{t('report.request')}</Button>
                                    </> : <>
                                        {item.decision !== 'accepted' && <Button className="gap-2" disabled={busy || reviewStatus(item) !== 'confirmed'}
                                            onClick={() => void save('accepted')}><Check size={16} />{t('report.accept')}</Button>}
                                        <Button variant="outline" className="gap-2" disabled={busy || item.decision === 'recheck'}
                                            onClick={() => setRecheck(item.id)}><RotateCcw size={14} />{t('report.recheck')}</Button>
                                        {item.decision === 'accepted' || item.decision === 'deferred'
                                            ? <Button variant="outline" disabled={busy} onClick={() => void save('open')}>{t('report.undo')}</Button>
                                            : <Button variant="outline" disabled={busy} onClick={() => void save('deferred')}>{t('report.defer')}</Button>}
                                    </>}
                            </div>
                        </> : <p className={`m-auto ${hint}`}>{t('report.none')}</p>}
                    </section>
                </div>
                <footer className={`flex items-center gap-4 border-t px-6 py-4 ${edge}`}>
                    <p className={`mr-auto text-xs ${hint}`}>
                        {item && reviewStatus(item) !== 'confirmed' ? t('report.threshold') : t('report.hint')}
                    </p>
                    <Button className="h-10 gap-3" disabled={!count || busy || query.isError} onClick={() => { reset(); setPreview(report) }}>
                        {t('report.preview')} · {count} <ArrowRight size={16} />
                    </Button>
                </footer>
            </>)}
        </DialogContent>
    </Dialog>
}
