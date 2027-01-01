import type { Database } from 'bun:sqlite'
import { reviewStatus, type ReviewDecision, type ReviewReport, type ReviewUpdate, type ReviewVerdict } from '@hapi/protocol'

export const REVIEW_REPORTS_SQL = `
    CREATE TABLE IF NOT EXISTS review_reports (
        judge_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
        data TEXT NOT NULL
    )
`

export class ReviewReportStore {
    constructor(private readonly db: Database) {}

    create(input: Omit<ReviewReport, 'version' | 'updatedAt' | 'phase' | 'summary' | 'findings'>) {
        const report: ReviewReport = {
            ...input, updatedAt: Date.now(), version: 1, phase: input.reviewers.length < 2 ? 'incomplete' : 'investigating', summary: '', findings: [],
        }
        this.db.query('INSERT OR IGNORE INTO review_reports (judge_id, data) VALUES (?, ?)')
            .run(report.judgeId, JSON.stringify(report))
    }

    get(judgeId: string): ReviewReport | null {
        const row = this.db.query('SELECT data FROM review_reports WHERE judge_id = ?').get(judgeId) as { data: string } | null
        return row ? JSON.parse(row.data) as ReviewReport : null
    }

    private change(judgeId: string, version: number | undefined, edit: (report: ReviewReport) => boolean) {
        return this.db.transaction(() => {
            const report = this.get(judgeId)
            if (!report) throw new Error('Review report not found')
            if (version !== undefined && version !== report.version) throw new Error('Report changed. Refresh and retry.')
            if (edit(report)) {
                report.version++
                report.updatedAt = Date.now()
                this.db.query('UPDATE review_reports SET data = ? WHERE judge_id = ?').run(JSON.stringify(report), judgeId)
            }
            return report
        })()
    }

    // Only the judge can publish claims. Changing the claim under existing evidence
    // would transfer votes or user approval to a different defect.
    publish(judgeId: string, update: ReviewUpdate) {
        if (!update.version) throw new Error('Read review_report first and supply its version.')
        return this.change(judgeId, update.version, report => {
            for (const claim of update.findings ?? []) {
                const item = report.findings.find(row => row.id === claim.id)
                if (!item) {
                    if (report.findings.length >= 100) throw new Error('Report is full')
                    report.findings.push({ ...claim, votes: [], previous: [], round: 1, decision: 'open' })
                    continue
                }
                if (claim.title !== item.title || claim.location !== item.location || claim.impact !== item.impact
                    || claim.reproduction !== item.reproduction || claim.cause !== item.cause
                    || claim.recommendation !== item.recommendation || claim.priority !== item.priority) {
                    throw new Error('Use a new ID for a different claim or cause.')
                }
            }
            if (update.summary !== undefined) report.summary = update.summary
            if (update.phase) report.phase = update.phase
            if (report.phase === 'complete' && (report.reviewers.length < 2 || !report.summary || report.findings.some(item =>
                item.votes.length < 2 || item.decision === 'recheck'))) {
                throw new Error('Provide a summary and collect two responses per claim, or mark incomplete.')
            }
            return true
        })
    }

    // Only the hub's settled child reply supplies identity and evidence. No judge-
    // supplied reviewer IDs, chat quotes, duplicate ballots or votes from old rounds.
    recordReply(judgeId: string, reviewer: string, text: string, at: number) {
        if (!text.includes('HAPI_VOTE') || !this.get(judgeId)) return
        this.change(judgeId, undefined, report => {
            if (!report.reviewers.includes(reviewer)) return false
            let changed = false
            for (const line of text.split('\n')) {
                const match = /^HAPI_VOTE (BUG-\d{2,4})@(\d+) (yes|no|unsure) (yes|no|unsure) (.{8,2000})$/u.exec(line.trim())
                if (!match) continue
                const [, id, round, symptom, cause, evidence] = match
                const item = report.findings.find(row => row.id === id && row.round === Number(round))
                if (!item || item.sentAt || evidence.trim().length < 8) continue
                // Source and separate justifications are required even when a check is inconclusive.
                const fields = evidence.split('|').map(field => field.trim())
                if (fields.length !== 3 || fields.some(field => !field || /^\{.*\}$/.test(field))) continue
                const proof = fields.join(' · ')
                const previous = item.votes.find(vote => vote.reviewer === reviewer)
                if (previous && previous.at >= at) continue
                // A verbatim copy is not independent evidence. Request a distinct check.
                if (symptom === 'yes' && item.votes.some(vote =>
                    vote.reviewer !== reviewer && vote.symptom === 'yes' && vote.evidence === proof)) continue
                const vote = { reviewer, at, symptom: symptom as ReviewVerdict,
                    cause: item.cause && symptom === 'yes' ? cause as ReviewVerdict : 'unsure' as const, evidence: proof }
                item.votes = [...item.votes.filter(row => row.reviewer !== reviewer), vote]
                if (item.decision === 'recheck' && item.votes.length >= 2) item.decision = 'open'
                if (item.decision === 'accepted' && reviewStatus(item) !== 'confirmed') item.decision = 'open'
                if (report.phase === 'complete' || report.phase === 'incomplete') report.phase = 'checking'
                changed = true
            }
            return changed
        })
    }

    decide(judgeId: string, change: ReviewDecision) {
        return this.change(judgeId, change.version, report => {
            const item = report.findings.find(row => row.id === change.id)
            if (!item || item.sentAt) throw new Error('Finding unavailable')
            if (change.decision === 'accepted' && reviewStatus(item) !== 'confirmed') throw new Error('Not confirmed')
            if (change.decision === 'recheck') {
                item.previous.push({ round: item.round, votes: item.votes, note: change.note })
                item.round++
                item.votes = []
                report.phase = 'checking'
            }
            item.decision = change.decision
            item.note = change.note
            return true
        })
    }

    rollbackRecheck(before: ReviewReport, version: number) {
        this.change(before.judgeId, undefined, current => {
            if (current.version !== version) return false
            current.phase = before.phase
            current.findings = before.findings
            return true
        })
    }

    markSent(judgeId: string, ids: string[]) {
        return this.change(judgeId, undefined, report => {
            for (const item of report.findings) if (ids.includes(item.id)) item.sentAt = Date.now()
            return true
        })
    }
}
