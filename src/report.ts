import { toMinor } from './cash.ts'
import type { assess, Receipt } from './cash.ts'
import type { AgentResult, Audit } from './agents.ts'
import type { CaseData } from './evidence.ts'
import { agentReplayScript, renderAgentReplay, renderEvidenceExcerpt, renderRequestTimes } from './report-replay.ts'
import { commitmentExcerpts, verificationExcerpts } from './evidence-excerpts.ts'

type Assessment = ReturnType<typeof assess>
export type ManualReview = {
  caseId: string
  startedAt: string
  completedAt: string
  due: string
  payableCents: number
  cashCents: number
  gapCents: number
  verificationId: string
  verificationConclusion: string
}
const euro = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' })
export const money = (cents: number) => euro.format(cents / 100)
const e = (value: unknown) => String(value).replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)
const time = (value: string | null) => value?.replace('T', ' ').replace(/:00(?=[+Z-])/, '') ?? 'Unknown'
const ms = (value: number) => `${(value / 1000).toFixed(3)} s`
const anchor = (key: string) => `record-${key}`

const receiptLabel: Record<Receipt['kind'], string> = {
  included_in_snapshot: 'Already in bank balance',
  booked_after_snapshot: 'Observed after balance snapshot',
  bank_link_uncertain: 'Bank link needs reconciliation',
  eta_passed: 'ETA passed · no matched bank credit',
  after_cutoff: 'ETA after supplier cutoff',
  estimated_before_cutoff: 'ETA before cutoff · provisional',
  timing_unknown: 'Bank timing unconfirmed',
  unavailable: 'Payout unavailable',
  reserve_release: 'Available at processor only',
  expected_debit: 'Expected bank debit · not yet booked',
}
const reviewLabel: Record<string, string> = {
  processor_only: 'Reserve remains with the processor',
  bank_evidence_present: 'Booked bank credit verified',
  no_bank_proof: 'Booked bank credit unverified',
  nothing_to_verify: 'No transfer needed a second check',
  statement_checked: 'Bank statement reviewed at the supplier cutoff',
}

export function renderReport(data: CaseData, assessment: Assessment, agents: AgentResult, audit: Audit, manual?: ManualReview): string {
  const { meta, bank, sources } = data
  const { commitments, question, verification } = agents
  const { obligation } = commitments
  function cite(keys: (string | null)[]) {
    return [...new Set(keys)].filter((key): key is string => key !== null && sources.has(key))
      .map(key => `<a class="ref" href="#${e(anchor(key))}" title="${e(sources.get(key)!.file)}">${e(key)}</a>`).join(' ')
  }

  function amountRow(name: string, amount: number, links: (string | null)[]) {
    return `<tr><th scope="row">${e(name)}</th><td>${cite(links)}</td><td class="money">${e(money(amount))}</td></tr>`
  }

  const status = assessment.status === 'covered' ? 'Covered by observed funds'
    : assessment.status === 'gap' ? 'Short on observed bank funds' : 'Supplier terms unresolved'
  const primaryValue = assessment.gapCents === null ? 'Unresolved' : money(assessment.gapCents)
  const dueDisplay = obligation.status === 'known' ? commitments.dateOnly ? `${obligation.due.slice(0, 10)} · time unspecified` : new Intl.DateTimeFormat('en-GB', {
    timeZone: meta.timezone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(obligation.due)) : null
  const coverage = obligation.status === 'known' && obligation.payableCents > 0
    ? Math.min(100, Math.max(0, assessment.cashCents / obligation.payableCents * 100)) : 0
  const reserveNotice = verification.conclusion === 'processor_only' && verification.id
    ? sources.get(`${verification.id}:notice`) : undefined
  const supplierEvidence = commitmentExcerpts(data, commitments).map(renderEvidenceExcerpt).join('')
  const reserveEvidence = verificationExcerpts(data, verification).map(renderEvidenceExcerpt).join('')
  const memoQuote = question.id && question.memo?.text.split(/(?<=[.!?])\s+(?=[A-Z])/).find(line => line.includes(question.id!))
  const challengeTitle = question.balance ? 'What cash does the bank statement support?' : reserveNotice ? 'Can the shop count the reserve?' : 'Can the shop count this receipt?'
  const requestText = question.balance ? 'Which booked bank movements can count by the supplier cutoff?'
    : question.id ? `Can ${question.id} be verified in the bank by the supplier cutoff?`
    : 'Is there a specific receipt that still needs bank proof?'
  const conditional = assessment.receipts.filter(row => row.kind === 'estimated_before_cutoff')
  const conditionalCents = conditional.reduce((sum, row) => toMinor(sum + row.amountCents), 0)
  const sameOrUnknown = assessment.receipts.filter(row => ['timing_unknown', 'bank_link_uncertain', 'eta_passed'].includes(row.kind))
  const forecast = assessment.gapCents === null ? 'Resolve the supplier cutoff and amount before estimating a dated shortfall.'
    : assessment.gapCents === 0 ? 'The observed balance covers this invoice. Recheck other spending and bank availability at payment time.'
      : conditional.length ? `If all listed pre-cutoff estimates post in time, the modeled shortfall is ${money(Math.max(0, assessment.gapCents - conditionalCents))}.`
        : sameOrUnknown.length ? 'One or more transfers have unresolved bank timing. Check the exact booking time before relying on them.'
          : 'No payout in this export is shown as reaching the bank by the supplier cutoff. Verify with your bank before committing the payment.'
  const ledger = [
    amountRow(`Bank available · ${time(bank.snapshot.at)}`, bank.snapshot.availableCents, [bank.snapshot.id]),
    ...assessment.bookedIds.map(id => {
      const row = bank.entries.find(item => item.id === id)!
      return amountRow(`Booked movement · ${time(row.bookedAt)}`, row.amountCents, [id])
    }),
    amountRow('Observed bank funds', assessment.cashCents, [bank.snapshot.id, ...assessment.bookedIds]),
    ...(obligation.status === 'known' ? [
      amountRow('Original invoice total', commitments.grossCents!, [commitments.invoiceSource]),
      ...(commitments.advanceCents ? [amountRow('Less supplier advance', -commitments.advanceCents, [commitments.advanceSource])] : []),
      amountRow('Net amount due', obligation.payableCents, obligation.sources),
    ] : []),
  ].join('')

  const items = [
    ...assessment.receipts.map(row => ({
      date: row.date,
      label: receiptLabel[row.kind],
      amount: money(row.amountCents),
      keys: [row.id, row.bankId, ...(sources.has(`${row.id}:notice`) ? [`${row.id}:notice`] : [])],
      cutoff: false,
    })),
    ...(obligation.status === 'known' ? [{
      date: obligation.due, label: 'Supplier payment cutoff', amount: money(obligation.payableCents),
      keys: obligation.sources, cutoff: true,
    }] : []),
  ].sort((a, b) => (a.date ?? '\uffff').localeCompare(b.date ?? '\uffff'))
  const timeline = items.map(row => `<li class="${row.cutoff ? 'deadline' : ''}"><div><time>${e(time(row.date))}</time>
    <strong>${e(row.label)}</strong></div><div class="tl-value"><span>${e(row.amount)}</span>${cite(row.keys)}</div></li>`).join('')

  const loops = audit.attempts.filter(call => call.ok).map(call => `<li>${e(call.role)} · ${e(call.stage)}
    <br>agent <code>${e(call.agentId)}</code><br>loop <code>${e(call.loopId)}</code></li>`).join('')
  const events = audit.events.map(row => `<tr><td>${e(ms(row.atMs))}</td><td>${e(row.event)}</td>
    <td>${e(row.role ?? 'coordinator')}${row.stage ? ` · ${e(row.stage)}` : ''}</td></tr>`).join('')
  const bankEntries = new Map(bank.entries.map(row => [row.id, row]))
  const payouts = new Map(data.processor.payouts.map(row => [row.id, row]))
  const reserves = new Map(data.processor.reserves.map(row => [row.id, row]))
  const documents = [...sources.values()].map(record => {
    const entry = bankEntries.get(record.id)
    const payout = payouts.get(record.id)
    const reserve = reserves.get(record.id)
    const format = record.file === 'bank.json' ? 'Bank statement'
      : record.file === 'processor.json' ? 'Processor export'
        : record.file === 'reserve.txt' ? 'Processor notice'
          : record.id === commitments.invoiceSource ? 'Supplier invoice'
            : record.id === commitments.deadlineSource ? 'Supplier terms' : 'Supplier document'
    const fields = record.id === bank.snapshot.id ? [
      ['Available bank balance', money(bank.snapshot.availableCents)], ['Snapshot time', time(bank.snapshot.at)],
    ] : entry ? [
      ['Amount', money(entry.amountCents)], ['Booking time', time(entry.bookedAt)],
      ['Bank status', entry.status], ['Payout reference', entry.payoutId ?? 'Unavailable'],
    ] : payout ? [
      ['Payout amount', money(payout.amount)], ['Expected bank arrival', time(payout.arrival_date)], ['Processor status', payout.status],
    ] : reserve ? [
      ['Reserve amount', money(reserve.amount)], ['Available at the processor', time(reserve.available_on)],
    ] : []
    const content = fields.length
      ? `<dl class="record-fields">${fields.map(([label, value]) => `<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`).join('')}</dl>
         <details><summary>Original JSON record</summary><pre>${e(record.text)}</pre></details>`
      : `<blockquote class="record-letter">${e(record.text)}</blockquote>`
    return `<section class="record" id="${e(anchor(record.id))}">
      <h3>${e(format)} <code>${e(record.id)}</code></h3><p class="caption">${e(record.file)}</p>
      ${content}
    </section>`
  }).join('')
  const comparison = manual?.caseId === data.meta.caseId ? renderComparison(manual) : ''

  function renderComparison(review: ManualReview) {
    const started = audit.events.find(event => event.event === 'cash_gap.case_started')?.atMs
    const verified = audit.events.find(event => event.event === 'cash_gap.verification_published')?.atMs
    const workflowTime = started === undefined || verified === undefined ? 'Unavailable' : ms(verified - started)
    const reviewTime = (Date.parse(review.completedAt) - Date.parse(review.startedAt)) / 1000
    const agrees = obligation.status === 'known' && obligation.payableCents === review.payableCents
      && Date.parse(obligation.due) === Date.parse(review.due) && assessment.cashCents === review.cashCents
      && assessment.gapCents === review.gapCents && verification.id === review.verificationId
      && verification.conclusion === review.verificationConclusion
    const rows = [
      ['Supplier cutoff', time(review.due), time(assessment.due)],
      ['Net amount due', money(review.payableCents), obligation.status === 'known' ? money(obligation.payableCents) : 'Unresolved'],
      ['Observed bank funds', money(review.cashCents), money(assessment.cashCents)],
      ['Confirmed shortfall', money(review.gapCents), primaryValue],
      ['Bank proof', reviewLabel[review.verificationConclusion] ?? review.verificationConclusion,
        reviewLabel[verification.conclusion] ?? verification.conclusion],
      ['Recorded elapsed time', `About ${reviewTime} s`, workflowTime],
    ].map(row => `<tr><th scope="row">${e(row[0])}</th><td>${e(row[1])}</td><td>${e(row[2])}</td></tr>`).join('')
    return `<section class="card wide" id="manual-review"><div class="section-heading"><h2>Independent document review</h2>
      <p class="result-label">${agrees ? 'Same cutoff, amounts and bank-proof conclusion' : 'Differences need review'}</p></div>
      <div class="scroll" tabindex="0" role="region" aria-label="Document review results"><table class="comparison-table"><thead><tr>
      <th scope="col">Check</th><th scope="col">AI reviewer, manual reading</th><th scope="col">Mozaik workflow</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="caption">The independent reviewer read the original files and reconciled the figures without the application. Its one walkthrough uses a whole-second clock and includes file reading. The Mozaik timer runs from case start to verified result. Neither figure measures a human accountant’s time.</p>
      <p class="caption"><a href="manual-review.json">Open the independent review record</a> · ${cite([...obligation.sources, bank.snapshot.id, ...assessment.bookedIds, ...verification.sources])}</p>
    </section>`
  }

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${e(meta.shop)} · Payout Gap Check</title>
<style>
:root{color-scheme:light;--ink:#172c3c;--muted:#405966;--paper:#f0f6f6;--line:#c6d6d8;--blue:#174d64;--accent:#983b29;--teal:#006d64}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.55 "Segoe UI Variable Text",system-ui,sans-serif;--display:Bahnschrift,"Segoe UI Variable Display",system-ui,sans-serif}
header,main,footer{width:min(1120px,calc(100% - 40px));margin:auto}header{padding:24px 0 14px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
header strong{letter-spacing:.02em}header span,.sub,.ids,.record span,small{color:var(--muted)}main{padding:24px 0 12px}h1,h2,h3,p{margin:0}h1,h2{font-family:var(--display);font-weight:650}
.lead{display:grid;grid-template-columns:1fr 1fr;background:#fff;border:1px solid var(--line);border-top:5px solid var(--blue)}
.lead>div{min-width:0;padding:clamp(16px,3vw,30px)}
.lead>div+div{border-left:1px solid var(--line);background:#f8fbfb}
.lead h1{font-size:clamp(2.35rem,6vw,4.75rem);line-height:1.03;letter-spacing:-.04em;margin:5px 0 8px}
.lead.gap h1{color:var(--accent)}
.cover-bar{display:flex;height:10px;background:#eed8d1;border-radius:8px;overflow:hidden;margin:13px 0 7px}
.cover-bar span{width:var(--coverage);background:var(--teal)}
.cover-labels,.section-heading{display:flex;flex-wrap:wrap;justify-content:space-between;gap:5px 16px;align-items:baseline}
.cover-labels strong{font-variant-numeric:tabular-nums}
.hero-actions,.replay-controls{display:flex;align-items:center;flex-wrap:wrap;gap:8px 13px;margin-top:13px}
.primary-button,.text-button{padding:7px 12px;border:1px solid var(--blue);border-radius:5px;font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
.primary-button{color:#fff;background:var(--blue)}
.primary-button:hover{background:var(--ink);color:#fff}
.text-button{color:var(--blue);background:transparent}
.text-button:hover{background:#e4eeee}
.proof-step{padding:7px 0 7px 12px;border-left:2px solid var(--line)}
.proof-step+.proof-step{border-left-color:var(--teal);margin-top:6px}
.proof-step p{margin:2px 0}
.proof-step h3{font-size:.88rem;color:var(--blue)}
.hero-evidence{margin:13px 0 9px}
.evidence-excerpt{margin:7px 0 0;padding:4px 0 4px 10px;border-left:2px solid #adbaad;min-width:0}
.evidence-excerpt figcaption{font-size:.79rem;color:var(--muted);margin:0 0 3px}
.evidence-excerpt blockquote{margin:0;font-size:.94rem;color:var(--ink);overflow-wrap:anywhere}
.evidence-excerpt blockquote p{margin:2px 0}
.evidence-excerpt mark{background:#f8e7a0;color:#292512;box-decoration-break:clone;-webkit-box-decoration-break:clone;padding:0 .1em}
.caption,.result-label{font-size:.88rem;color:var(--muted)}
.result-label{font-weight:600}
.comparison-table{font-variant-numeric:tabular-nums}
.sub{font-size:.92rem}.forecast{margin-top:8px;max-width:48ch}.grid{display:grid;grid-template-columns:1.08fr 1fr;gap:16px;margin:16px 0}
.card{background:#fff;border:1px solid var(--line);padding:clamp(15px,2.5vw,25px);min-width:0}.wide{margin:16px 0}h2{font-size:1.65rem;margin:0 0 12px}h3{font-size:1rem}
.scroll{overflow:auto}table{border-collapse:collapse;width:100%;text-align:left;font-size:.92rem}th,td{padding:9px 6px;border-bottom:1px solid #deeaec;vertical-align:top}thead th{color:var(--muted);font-size:.8rem}tbody th{font-weight:500}
.money,.tl-value span{font-weight:650;white-space:nowrap;text-align:right;font-variant-numeric:tabular-nums}
a.ref{display:inline-block;color:#104c68;font:12px/1.4 Consolas,monospace;text-decoration:underline;text-underline-offset:3px;margin:2px 4px 2px 0;overflow-wrap:anywhere}a:focus-visible,summary:focus-visible{outline:2px solid var(--teal);outline-offset:3px}
.timeline{margin:0;padding:0 0 0 15px;list-style:none;border-left:2px solid var(--line)}.timeline li{position:relative;display:grid;grid-template-columns:1fr auto;gap:8px;padding:8px 0 12px}
.timeline li::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--blue);position:absolute;left:-20px;top:16px}.timeline time,.timeline strong,.tl-value span{display:block}.timeline time{color:var(--muted);font-size:.82rem}
.timeline .deadline{border-top:2px dashed var(--accent);border-bottom:2px dashed var(--accent)}.timeline .deadline::before{background:var(--accent)}.timeline .deadline strong{color:var(--accent)}.tl-value{text-align:right}
.replay{margin:6px 0 14px}
.replay-controls{justify-content:space-between;margin:0 0 14px}
.replay-controls[hidden],.scene[hidden]{display:none}
.scene-buttons{display:flex;gap:6px;flex-wrap:wrap}
.scene-button{border:1px solid var(--line);padding:7px 12px;background:#fff;color:var(--ink);font:inherit;cursor:pointer;border-radius:5px}
.scene-button[aria-pressed=true]{background:#e4eef3;border-color:#55798a;font-weight:600}
.scene-button:hover{border-color:var(--blue)}
.scene-button span{font:500 .74rem Consolas,monospace;color:var(--muted)}
.activity[hidden]{display:none}
.activity{margin-bottom:10px;background:#edf5f6;border:1px solid #c7dbe2;padding:10px 12px;border-radius:6px}
.activity-header{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:7px}
.activity-header time,.message-heading time{font:600 .81rem Consolas,monospace;font-variant-numeric:tabular-nums;white-space:nowrap}
.activity-agents{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
.activity-agent{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px;border:1px solid #c7dbe2;background:#fff;padding:5px 8px;border-radius:4px}
.activity-agent strong{font-size:.82rem}
.activity-agent span{display:inline-flex;align-items:center;gap:5px;color:var(--muted);font-size:.78rem}
.activity-agent span::before{content:"";width:7px;height:7px;border-radius:50%;background:#7d929b}
.activity-agent.is-active{background:#e1f5ec;border-color:#86b9ac}
.activity-agent.is-active span::before{background:#007762;box-shadow:0 0 0 2px #c2e4d7}
.activity p{margin:5px 0 0;font-size:.79rem;color:var(--muted)}
.scene{background:#132e40;padding:clamp(13px,2.4vw,25px);color:#f5f9fb;border-radius:7px}
.scene h3{font:650 clamp(1.15rem,2.2vw,1.7rem)/1.22 var(--display);margin:0 0 12px}
.dossier-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.dossier{min-width:0;background:#fafdfd;color:var(--ink);border-radius:5px;border-top:4px solid #6f9caf;padding:12px 15px}
.dossier.bank{border-color:#4eaaa0}
.dossier h4{font-size:.89rem;color:var(--blue);margin:0 0 7px}
.dossier-record{display:grid;grid-template-columns:auto 1fr;align-items:baseline;gap:3px 9px;padding:5px 0;border-bottom:1px solid #d8e5e8}
.dossier-record strong,.dossier-record p,.dossier-result,.agent-message{font-size:.9rem}
.dossier-record p{grid-column:1/-1;color:var(--muted);overflow-wrap:anywhere}
.dossier-result{margin:7px 0 0}
.decision-amount{font:650 clamp(2rem,5vw,3.8rem)/1.08 var(--display);font-variant-numeric:tabular-nums;margin:3px 0 7px}
.agent-message{margin-top:11px;border-left:3px solid #76c9bb;background:#22475b;padding:9px 12px}
.agent-message div{font-weight:650;color:#d6efe9}
.message-heading{display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:6px}
.message-arrow{display:inline-block}
.scene:not([hidden]) .message-arrow{animation:sent .48s ease-out}
@keyframes sent{from{transform:translateX(-6px);opacity:.4}to{transform:none;opacity:1}}
@media(prefers-reduced-motion:reduce){.scene:not([hidden]) .message-arrow{animation:none}}
.agent-message blockquote{margin:4px 0 0}
.agent-message span{padding:0 4px}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.skip{position:absolute;left:12px;top:8px;transform:translateY(-180%);z-index:3}
.skip:focus{transform:none}
button:focus-visible,input:focus-visible,.scroll:focus-visible{outline:2px solid var(--teal);outline-offset:3px}
[id]{scroll-margin-top:12px}
.loop-ids{margin:8px 0;padding-inline-start:20px}
.loop-ids li+li{margin-top:7px}
.ids{font-size:.75rem;overflow-wrap:anywhere}hr{border:0;border-bottom:1px solid var(--line);margin:16px 0}summary{cursor:pointer;font-weight:600;color:var(--blue)}details{border-top:1px solid var(--line);padding-top:10px}
.record{border:1px solid var(--line);border-left:3px solid var(--blue);margin-top:12px;padding:12px 15px;scroll-margin-top:16px;min-width:0;background:#f8fbfb}
.record:target{outline:2px solid var(--teal);outline-offset:4px}
.record h3 code{font-size:.79rem;font-weight:500;color:var(--muted);margin-left:4px;overflow-wrap:anywhere}
.record-letter{margin:7px 0 0;max-width:80ch;overflow-wrap:anywhere}
.record-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:7px 12px;margin:7px 0 9px}
.record-fields dt{font-size:.81rem;color:var(--muted)}
.record-fields dd{margin:0;font-weight:600;overflow-wrap:anywhere}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.82rem;margin:6px 0 0}footer{border-top:1px solid var(--line);padding:12px 0 24px;overflow-wrap:anywhere}
@media(max-width:770px){.lead,.grid{grid-template-columns:1fr}.lead>div+div{border-left:0;border-top:1px solid var(--line)}header,main,footer{width:calc(100% - 24px)}}
@media(max-width:460px){header{padding-top:12px}main{padding-top:12px}.lead>div{padding:14px}.lead h2{font-size:1.4rem;margin-bottom:4px}.proof-step{padding-block:4px}.cover-labels{font-size:.82rem}.hero-actions a{padding:5px 8px;font-size:.85rem}.caption{font-size:.81rem}}
@media(max-width:630px){.dossier-grid{grid-template-columns:1fr}.scene-button{font-size:.88rem;padding:6px 8px}}
</style></head>
<body>
<a class="skip primary-button" href="#main">Skip to report</a>
<header><strong>Payout Gap Check</strong><span>${e(meta.shop)} · Synthetic case</span></header>
<main id="main">
  <section class="lead ${e(assessment.status)}">
    <div>
      <p class="sub">${e(status)}</p><h1>${e(primaryValue)}</h1>
      <p>${dueDisplay ? `Due <strong>${e(dueDisplay)}</strong> · ${e(meta.timezone)}` : 'Supplier amount or cutoff needs evidence'}</p>
      ${obligation.status === 'known' ? `<div class="cover-bar" style="--coverage:${coverage.toFixed(2)}%" aria-hidden="true"><span></span></div>
      <div class="cover-labels"><span><strong>${e(money(assessment.cashCents))}</strong> in bank</span><span><strong>${e(money(obligation.payableCents))}</strong> due</span></div>` : `<p><strong>${e(money(assessment.cashCents))}</strong> in bank</p>`}
      ${supplierEvidence ? `<div class="hero-evidence" aria-label="Highlighted supplier evidence">${supplierEvidence}</div>` : ''}
      <div class="hero-actions"><a class="primary-button" href="#agent-run">See the agents at work</a><a class="text-button" href="#source-records">Open documents</a><a class="text-button" href="http://127.0.0.1:4317/" title="Start the local server with npm.cmd run live">Open live agent desk</a></div>
    </div>
    <div>
      <h2>${e(challengeTitle)}</h2>
      <div class="proof-step"><h3>Supplier commitments asks</h3><p>${e(requestText)}</p>
        ${memoQuote ? `<p class="caption">${e(memoQuote)}</p>` : ''}${cite([question.memo?.id ?? null])}</div>
      <div class="proof-step"><h3>Bank receipts checks the source</h3><p><strong>${e(reviewLabel[verification.conclusion] ?? verification.conclusion)}</strong></p>
        ${reserveEvidence || `<p class="caption">${e(verification.reason)}</p>${cite(verification.sources)}`}
      </div>
    </div>
  </section>
  <section class="card wide" id="agent-run">
    <div class="section-heading"><h2>How the two agents worked</h2><p class="caption">Recorded Polza run · ${e(audit.model)}</p></div>
    ${renderAgentReplay(data, agents, audit, {
      cutoff: dueDisplay,
      payable: obligation.status === 'known' ? money(obligation.payableCents) : null,
      shortfall: assessment.gapCents === null ? null : primaryValue,
      result: reviewLabel[verification.conclusion] ?? verification.conclusion,
      request: requestText,
    })}
    <details><summary>Recorded timings, loop IDs and events</summary>
      <p>${audit.mode === 'sequential' ? 'Initial requests ran one at a time.'
        : `Initial requests overlapped by <strong>${ms(agents.requestOverlapMs)}</strong>.`}
        ${agents.generationOverlapMs > 0 ? `The response streams overlapped by <strong>${ms(agents.generationOverlapMs)}</strong>.` : 'The response streams arrived sequentially.'}</p>
      ${renderRequestTimes(audit)}
      <ul class="ids loop-ids">${loops}</ul>
      <div class="scroll" tabindex="0" role="region" aria-label="Mozaik event chronology"><table><thead><tr><th scope="col">Elapsed</th><th scope="col">Event</th><th scope="col">Agent</th></tr></thead><tbody>${events}</tbody></table></div></details>
    <p class="caption"><a href="audit.json">Open the run audit</a></p>
  </section>
  <div class="grid"><section class="card" id="cash-and-invoice"><h2>Cash and invoice</h2><div class="scroll"><table>
    <thead><tr><th scope="col">Item</th><th scope="col">Evidence</th><th scope="col" class="money">Amount</th></tr></thead>
    <tbody>${ledger}</tbody></table></div><p class="sub">${e(commitments.reason)}</p></section>
  <section class="card"><h2>Settlement calendar</h2><ol class="timeline">${timeline || '<li>No dated settlement records</li>'}</ol>
    <p class="forecast">${e(forecast)}</p>${conditional.length ? `
    <p class="sub">Provisional pre-cutoff payouts ${e(money(conditionalCents))} ${cite(conditional.map(row => row.id))}</p>` : ''}${sameOrUnknown.length ? `
    <p class="sub">${cite(sameOrUnknown.map(row => row.id))}</p>` : ''}
    <p class="caption">Observed through ${e(time(meta.asOf))} · ${e(meta.currency)}</p></section></div>
${comparison}
  <section class="card wide" id="source-records"><h2>Source records</h2>${documents}</section>
</main><footer><small>Synthetic operational cash assessment. This report is not financial advice. No payment was initiated. Run ${e(audit.runId)} · ${e(audit.startedAt)}</small></footer>
${agentReplayScript}
</body></html>`
}
