const byId = id => document.getElementById(id)
const start = byId('run')
const status = byId('run-status')
const mode = byId('mode')
const runbar = status.closest('.runbar')
const clock = byId('clock')
const cases = byId('case-select')
const player = byId('player')
const recordings = byId('recording')
const replay = byId('replay')
const scrub = byId('scrub')
const reviewStep = byId('seek-review')
const questionStep = byId('seek-question')
const resultStep = byId('seek-result')
const replyStep = byId('seek-reply')
const trailPlay = byId('trail-play')
const trailSpeed = byId('trail-speed')
const liveConfigured = !start.disabled
const transfer = byId('transfer')
const answer = byId('answer')
const decision = byId('decision')
const journal = byId('journal')
const error = byId('error')
const dialog = byId('document')
const roles = ['commitments', 'receipts']
const desk = Object.fromEntries(roles.map(role => {
  const card = byId(role)
  return [role, {
    card, status: card.querySelector('.status'), documents: card.querySelector('.documents'),
    section: card.querySelector('.finding'), finding: card.querySelector('.finding-content'), timing: card.querySelector('.agent-timing'),
  }]
}))
const sources = new Map()
const euro = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' })
const money = cents => euro.format(cents / 100)
const movement = cents => cents > 0 ? `+${money(cents)}` : money(cents)
const seconds = (ms, signed = true) => (signed ? '+' : '') + (ms / 1000).toFixed(3) + ' s'
const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const localDate = (value, dayOnly = true) => {
  if (!value) return 'Unknown'
  const day = new Date(`${value.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(day.getTime())) return value
  const label = dayFormat.format(day)
  const time = value.match(/T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?/)
  return dayOnly || !time ? label : `${label} at ${time[1]}${time[2] ? ` UTC${time[2] === 'Z' ? '' : time[2]}` : ''}`
}
let library = []
let active
let position = 0
let eventIndex = 0
let frame
let selection = 0
let playbackRate = 1
let dateOnly = false
let runData
let commitment
let asked
let receipts
let verification

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text
}

function node(name, text, className) {
  const element = document.createElement(name)
  if (text !== undefined) element.textContent = text
  if (className) element.className = className
  return element
}

function documentEvidence(tab, marks) {
  document.dispatchEvent(new CustomEvent('documents:evidence', { detail: { tab, marks } }))
}

const documentTabs = { 'invoice.pdf': 'invoice', 'addendum.pdf': 'addendum', 'statement.csv': 'statement' }
const recordData = source => {
  if (!source?.file.endsWith('.json')) return {}
  try { return JSON.parse(source.text) } catch { return {} }
}

function sourceLabel(source) {
  const { id, file } = source
  const page = /^(?:PDF|ADD)-P(\d+)-L\d+$/.exec(id)?.[1]
  const row = /^CSV-R(\d+)$/.exec(id)?.[1]
  if (file === 'invoice.pdf') return page ? `PDF · Page ${page}` : 'Supplier invoice'
  if (file === 'addendum.pdf') return page ? `PDF · Addendum p. ${page}` : 'Supplier addendum'
  if (file === 'statement.csv') return row ? `CSV · Row ${row}` : 'Opening balance'
  if (file === 'bank.json') return recordData(source).availableCents !== undefined ? 'Bank balance record' : 'Bank entry'
  if (file === 'processor.json') {
    const record = recordData(source)
    if (record.object !== 'payout' && !Object.hasOwn(record, 'arrival_date')) return 'Processor reserve'
    if (record.source === 'square_sandbox') return 'Square Sandbox payout'
    if (record.source === 'square_fixture') return 'Synthetic Square payout'
    if (record.source === 'gocardless_sandbox') return 'GoCardless Sandbox payout'
    if (record.source === 'gocardless_fixture') return 'Synthetic GoCardless payout'
    if (record.source === 'stripe_sandbox') return 'Stripe Sandbox payout'
    if (record.source === 'saved_stripe_sandbox') return 'Saved Stripe Sandbox payout'
    if (record.source === 'synthetic_fixture') return 'Synthetic payout'
    return 'Processor payout'
  }
  if (file === 'reserve.txt') return 'Reserve notice'
  if (file === 'supplier.txt') {
    if (id === commitment?.invoiceSource) return 'Invoice record'
    if (id === commitment?.advanceSource) return 'Advance record'
    if (id === commitment?.deadlineSource) return 'Supplier terms'
    return 'Supplier record'
  }
  return file
}

function payoutLabel(source) {
  const data = recordData(source)
  const description = typeof data.description === 'string' ? data.description.trim().replace(/[.;].*$/, '') : ''
  if (description) return description
  const amount = Number.isSafeInteger(data.amount) ? money(data.amount) : null
  const date = data.arrival_date ?? data.available_on
  return [sourceLabel(source), amount, date && localDate(date)].filter(Boolean).join(' · ')
}

function citations(container, ids, label) {
  for (const id of new Set(ids)) {
    const source = sources.get(id)
    if (!source) continue
    const title = label ?? sourceLabel(source)
    const tab = documentTabs[source.file]
    const file = runData?.files?.[`${tab}Name`] ?? source.file
    const button = node('button', title, 'source')
    button.type = 'button'
    button.title = `${file} · ${id}`
    button.addEventListener('click', () => {
      if (tab && cases.selectedOptions[0]?.dataset.fileView === 'true') {
        document.dispatchEvent(new CustomEvent('documents:focus', { detail: { id, tab } }))
        return
      }
      byId('source-title').textContent = source.file === 'processor.json' ? payoutLabel(source) : title
      byId('source-id').textContent = id
      byId('source-file').textContent = file
      byId('source-text').textContent = source.text
      byId('copy-status').textContent = ''
      dialog.showModal()
    })
    container.append(button)
  }
}

byId('copy-source').addEventListener('click', async () => {
  const id = byId('source-id')
  try {
    await navigator.clipboard.writeText(id.textContent)
    byId('copy-status').textContent = 'Copied'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(id)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    byId('copy-status').textContent = 'ID selected for copying'
  }
})

function showExcerpts(container, excerpts) {
  for (const { id, label, lines } of excerpts) {
    const figure = node('figure', undefined, 'evidence-excerpt')
    const caption = node('figcaption')
    caption.append(node('strong', label))
    citations(caption, [id])
    const quote = node('blockquote')
    for (const parts of lines) {
      const line = node('p')
      for (const { text, highlight } of parts) {
        line.append(highlight ? node('mark', text) : document.createTextNode(text))
      }
      quote.append(line)
    }
    figure.append(caption, quote)
    container.append(figure)
  }
}

function evidenceTable(container, labels, rows) {
  const table = node('table', undefined, 'evidence-table')
  const head = table.createTHead().insertRow()
  for (const label of [...labels, 'Source']) {
    const cell = node('th', label)
    cell.scope = 'col'
    head.append(cell)
  }
  const body = table.createTBody()
  for (const { values, ids } of rows) {
    const row = body.insertRow()
    for (const value of values) row.insertCell().textContent = value
    const source = row.insertCell()
    citations(source, ids)
    if (!source.childElementCount) source.textContent = '—'
  }
  container.append(table)
}

function log(record, description) {
  const { atMs, event, detail, excerpts = [] } = record
  const item = node('li')
  item.append(node('code', seconds(atMs)), node('span', description))
  const entry = node('details', undefined, 'audit-detail')
  entry.append(node('summary', event))
  if (detail?.reason) entry.append(node('p', detail.reason))
  showExcerpts(entry, excerpts)
  entry.append(node('pre', JSON.stringify(record, null, 2)))
  item.append(entry)
  journal.querySelector('ol').append(item)
  journal.hidden = false
}

function legacyCents(value = '') {
  const parts = /^(-?)(\d+)(?:\.(\d{2}))?$/.exec(value)
  if (!parts) return null
  const cents = (Number(parts[2]) * 100 + Number(parts[3] ?? 0)) * (parts[1] ? -1 : 1)
  return Number.isSafeInteger(cents) ? cents : null
}

function statementRows(ids) {
  const selected = new Set(ids)
  const entries = new Map(runData?.bank?.entries.map(entry => [entry.id, entry]))
  return [...sources.values()].filter(({ id, file }) => file === 'statement.csv' && /^CSV-R\d+$/.test(id) && selected.has(id))
    .map(({ id, text }) => {
      const fields = Object.fromEntries(text.split(' | ').map(field => field.split(/: (.*)/s, 2)))
      const entry = entries.get(id)
      return { id, bookedAt: entry?.bookedAt ?? fields['Booking date'],
        amountCents: entry?.amountCents ?? legacyCents(fields.Amount),
        status: entry?.status ?? fields.Status?.toLowerCase(), balance: legacyCents(fields['Running balance']) }
    }).sort((a, b) => (a.bookedAt ?? '').localeCompare(b.bookedAt ?? ''))
}

function applyMarks(excerpts) {
  for (const tab of Object.values(documentTabs)) {
    const marks = excerpts.filter(({ id }) => documentTabs[sources.get(id)?.file] === tab)
    if (marks.length) documentEvidence(tab, marks)
  }
}

function showCommitment(detail, excerpts) {
  commitment = detail
  dateOnly = Boolean(detail.dateOnly)
  const { finding, section, documents } = desk.commitments
  const { obligation, grossCents, advanceCents, invoiceSource, advanceSource, deadlineSource } = detail
  const rows = obligation.status === 'known' ? [
    { values: ['Invoice total', Number.isSafeInteger(grossCents) ? money(grossCents) : 'Unknown'], ids: [invoiceSource] },
    { values: ['Advance', advanceSource && Number.isSafeInteger(advanceCents) ? money(advanceCents) : 'None documented'], ids: [advanceSource] },
    { values: ['Payment due', money(obligation.payableCents)], ids: obligation.sources.filter(id => id !== deadlineSource) },
    { values: ['Deadline', localDate(obligation.due, dateOnly)], ids: [deadlineSource] },
  ] : [{ values: ['Terms', 'Needs confirmation'], ids: obligation.sources }]
  documents.replaceChildren()
  evidenceTable(finding, ['Term', 'Value'], rows)
  applyMarks(excerpts)
  section.hidden = false
}

function showReceipts(detail) {
  receipts = detail
  const { documents, finding, section } = desk.receipts
  documents.replaceChildren()
  if (detail.statementSources) {
    const anchor = sources.get('BANK-OPENING')?.text.match(/^Opening balance derived from (CSV-R\d+)/)?.[1]
    const rows = statementRows(detail.statementSources).map(row => ({
      values: [localDate(row.bookedAt), row.id === anchor && row.balance !== null
        ? `${money(row.balance)} balance` : row.amountCents === null ? 'See source' : movement(row.amountCents),
      row.status === 'booked' ? 'Booked' : row.status === 'pending' ? 'Pending' : 'See source'], ids: [row.id],
    }))
    if (!rows.length) rows.push({ values: ['—', 'Statement checked', 'See source'], ids: detail.statementSources })
    evidenceTable(finding, ['Date', 'Movement', 'Status'], rows)
  }
  if (detail.claims.length) {
    const rows = detail.claims.map(claim => {
      const source = sources.get(claim.id)
      const data = recordData(source)
      const status = claim.bankId ? 'Booked' : claim.type === 'reserve' ? 'Processor only' : 'Bank credit unverified'
      const amount = Number.isSafeInteger(data.amount) ? money(data.amount) : 'See source'
      return { values: [source ? payoutLabel(source) : 'Receipt', amount, status], ids: [claim.id, claim.bankId] }
    })
    evidenceTable(finding, ['Receipt', 'Amount', 'Status'], rows)
  }
  section.hidden = !finding.childElementCount
}

function handoffQuestion(detail) {
  const { due, balance, id } = detail
  const deadline = due ? localDate(due, dateOnly) : null
  if (balance) return deadline ? `What was booked before the ${deadline} cutoff?` : 'What balance does the bank statement support?'
  if (!id) return 'Which receipts have booked bank evidence?'
  const source = sources.get(id)
  const cents = detail.amountCents ?? recordData(source).amount
  const kind = source && sourceLabel(source) === 'Processor reserve' ? 'reserve' : 'payout'
  const receipt = Number.isSafeInteger(cents) ? `the ${money(cents)} ${kind}` : `this ${kind}`
  const cutoff = !deadline ? '' : dateOnly ? ` before ${deadline} began` : ` by ${deadline}`
  return `Was ${receipt} booked${cutoff}?`
}

function statementProof(ids, assessment) {
  const rows = statementRows(ids)
  const cutoff = asked?.due ? Date.parse(asked.due) : Infinity
  const booked = assessment ? new Set(assessment.bookedIds) : null
  const last = rows.findLast(row => row.status === 'booked' && (booked
    ? booked.has(row.id) : !row.bookedAt || Date.parse(row.bookedAt) <= cutoff))
  return { last, pending: rows.filter(row => row.status === 'pending' && row.amountCents !== null) }
}

function showReply(detail, assessment) {
  answer.replaceChildren(node('h3', 'Bank reply'))
  const list = node('ul')
  function row(value, note, id) {
    const line = node('li')
    const text = node('p')
    text.append(node('strong', value))
    if (note) text.append(node('small', note))
    line.append(text)
    const rowNumber = /^CSV-R(\d+)$/.exec(id)?.[1]
    citations(line, [id], rowNumber ? `Open statement row ${rowNumber}` : undefined)
    list.append(line)
  }
  if (detail.conclusion === 'statement_checked') {
    const { last, pending } = statementProof(detail.sources, assessment)
    const balance = assessment?.cashCents ?? last?.balance
    const id = last?.id ?? (detail.sources.includes('BANK-OPENING') ? 'BANK-OPENING' : detail.sources[0])
    row(Number.isSafeInteger(balance) ? `${money(balance)} confirmed` : 'Booked movements checked',
      last?.bookedAt ? `Last booked row counted · ${localDate(last.bookedAt)}` : 'See the bank evidence', id)
    for (const entry of pending) row(`${money(entry.amountCents)} pending`, 'No booked credit for this row', entry.id)
  } else {
    const receipt = sources.get(detail.id)
    const amount = recordData(receipt).amount
    const label = Number.isSafeInteger(amount) ? money(amount) : 'Receipt'
    if (detail.bankId) row(`${label} matched`, amount < 0 ? 'Booked bank debit' : 'Booked bank credit', detail.bankId)
    else if (detail.conclusion === 'processor_only') row(`${label} in processor balance`, 'No bank credit confirmed', detail.sources.find(id => sources.get(id)?.file === 'reserve.txt') ?? detail.id)
    else {
      row('Bank credit unconfirmed', receipt ? payoutLabel(receipt) : 'See the recorded checks', detail.sources[0])
      for (const entry of statementRows(detail.sources).filter(entry => entry.status === 'pending' && entry.amountCents !== null)) {
        row(`${money(entry.amountCents)} pending`, 'Shown as pending in the bank statement', entry.id)
      }
    }
  }
  answer.append(list)
  answer.hidden = false
}

function showEvent(record) {
  const { event, stage, role, detail, atMs, excerpts = [] } = record
  let description
  if (event === 'cash_gap.evidence_loaded') {
    const card = desk[role]
    const groups = new Map()
    for (const id of detail.sourceIds) {
      const source = sources.get(id)
      if (source && !groups.has(source.file)) groups.set(source.file, id)
    }
    card.documents.replaceChildren()
    for (const [file, id] of groups) {
      const labels = { 'invoice.pdf': 'PDF · Supplier invoice', 'addendum.pdf': 'PDF · Supplier addendum',
        'statement.csv': 'CSV · Bank statement', 'bank.json': 'Bank records', 'processor.json': 'Processor records' }
      citations(card.documents, [id], labels[file])
    }
    card.timing.textContent = `${stage === 'verification' ? 'Evidence reopened' : 'Evidence opened'} at ${seconds(atMs, false)}`
    card.timing.hidden = false
    description = `${role === 'commitments' ? 'Supplier' : 'Bank'} loaded ${detail.sourceIds.length} evidence records`
  }
  if (event === 'cash_gap.commitments_published') {
    showCommitment(detail, excerpts)
    description = 'Supplier published the invoice terms'
  }
  if (event === 'cash_gap.receipts_published') {
    showReceipts(detail)
    description = 'Bank published receipt findings'
  }
  if (event === 'cash_gap.verify_receipt') {
    asked = detail
    byId('handoff-time').textContent = seconds(atMs)
    byId('question').textContent = handoffQuestion(detail)
    citations(byId('memo'), [detail.memo?.id], 'Supplier note')
    transfer.hidden = false
    transfer.classList.add('reveal')
    replyStep.hidden = !active?.events.some(recorded => recorded.event === 'cash_gap.verification_published')
    description = 'Supplier asked Bank for proof'
  }
  if (event === 'cash_gap.verification_published') {
    verification = detail
    showReply(detail, active?.result.assessment)
    applyMarks(excerpts)
    const covered = new Set(excerpts.map(({ id }) => id))
    const csv = statementRows(detail.sources).filter(({ id }) => !covered.has(id))
    if (csv.length) documentEvidence('statement', csv.map(({ id, status }) => ({
      id, label: `${status === 'pending' ? 'Pending' : 'Statement'} row ${id.slice(5)}`, lines: [],
    })))
    replyStep.hidden = true
    description = 'Bank replied with evidence'
  }
  if (description) log(record, description)
}

function showProgress({ events, attempts }, at) {
  events.forEach(showEvent)
  const inFlight = attempts.filter(attempt => at === undefined ? attempt.endMs === 0
    : attempt.startMs <= at && at < attempt.endMs)
  const concurrent = roles.every(role => inFlight.some(attempt => attempt.role === role && attempt.stage === 'initial'))
  runbar.classList.toggle('concurrent', concurrent)
  setText(status, concurrent ? 'Both agents reviewing'
    : !answer.hidden ? 'Validating the payment assessment'
    : !transfer.hidden ? 'Bank receipts is checking the requested evidence'
    : 'Reviewing the source documents')
  for (const role of roles) {
    const { card, status, section, timing } = desk[role]
    const running = inFlight.find(attempt => attempt.role === role)
    card.dataset.active = Boolean(running)
    setText(status, running
      ? running.stage === 'verification' ? 'Checking bank proof'
        : timing.hidden ? 'Starting review' : 'Reviewing evidence'
      : !answer.hidden ? 'Review complete'
      : !transfer.hidden ? role === 'commitments' ? 'Question sent' : 'Question received'
      : section.hidden && active?.mode === 'sequential' && role === 'receipts' && !attempts.some(attempt => attempt.role === role && attempt.startMs <= at)
        ? 'Waiting for supplier review'
        : section.hidden ? timing.hidden ? 'Ready' : 'Evidence opened' : 'Findings published')
  }
}

function showSourceChain(assessment) {
  const chain = byId('source-chain')
  chain.replaceChildren()
  const add = (id, label) => {
    if (!sources.has(id)) return
    const item = node('li')
    if (chain.childElementCount) {
      const arrow = node('span', '→', 'arrow')
      arrow.setAttribute('aria-hidden', 'true')
      item.append(arrow)
    }
    citations(item, [id], label)
    chain.append(item)
  }
  const supplier = commitment?.supplierName || cases.selectedOptions[0]?.dataset.supplier
  const invoice = commitment?.invoiceSource ?? commitment?.obligation.sources[0]
  add(invoice, [sources.get(invoice)?.file === 'invoice.pdf' ? 'PDF · Supplier invoice' : 'Supplier evidence', supplier].filter(Boolean).join(' · '))
  const statement = statementProof(verification?.sources ?? receipts?.statementSources ?? [], assessment)
  const pending = statement.pending[0]
  const receipt = assessment.receipts.find(item => item.id === asked?.id)
    ?? assessment.receipts.find(item => item.bankId) ?? assessment.receipts[0]
  const receiptSource = sources.get(receipt?.id)
  if (receiptSource) {
    const type = sourceLabel(receiptSource)
    const label = payoutLabel(receiptSource)
    add(receiptSource.id, label.startsWith(type) ? label : `${type} · ${label}`)
  }
  else if (pending) add(pending.id, `CSV · Pending settlement · ${money(pending.amountCents)}`)
  const bank = receipt?.bankId ?? statement.last?.id ?? assessment.bookedIds.at(-1)
    ?? runData?.bank?.snapshot.id ?? (sources.has('BANK-OPENING') ? 'BANK-OPENING' : undefined)
    ?? [...sources.values()].find(source => recordData(source).availableCents !== undefined)?.id
  const bankDate = statement.last?.bookedAt
  add(bank, [bankDate ? 'CSV · Bank evidence' : 'Bank evidence', bankDate && localDate(bankDate)].filter(Boolean).join(' · '))
}

function showResult({ runId, mode, assessment, payableCents, overlapMs, tokenOverlapMs, elapsedMs }) {
  status.textContent = mode === 'sequential' ? 'Run complete · sequential review'
    : overlapMs > 0 ? `Run complete · ${seconds(overlapMs, false)} of request overlap` : 'Run complete'
  runbar.classList.remove('concurrent')
  for (const { card, status } of Object.values(desk)) {
    card.dataset.active = false
    status.textContent = 'Review complete'
  }
  clock.textContent = seconds(elapsedMs)
  const complete = assessment.gapCents !== null
  const gap = complete && assessment.gapCents > 0
  const cut = assessment.due
  byId('payable').textContent = Number.isSafeInteger(payableCents) ? money(payableCents) : 'Unknown'
  byId('due-date').textContent = cut ? `${localDate(cut, dateOnly)}${dateOnly ? ' · time unspecified' : ''}` : 'Deadline unconfirmed'
  byId('cash-label').textContent = complete ? 'Confirmed bank cash' : 'Observed bank cash'
  byId('cash').textContent = money(assessment.cashCents)
  byId('cash-date').textContent = cut ? 'Booked funds counted by cutoff' : 'At the last bank observation'
  byId('amount').textContent = assessment.gapCents === null ? 'Unresolved' : money(assessment.gapCents)
  byId('outcome').textContent = complete ? gap ? 'Funding gap' : 'Covered by observed bank funds' : 'Supplier terms unresolved'
  byId('outcome-action').textContent = !complete ? 'Confirm the supplier’s terms to determine the shortfall.'
    : gap ? 'Booked funds fall short. Check for a new bank credit before the deadline.'
    : 'Booked funds cover this invoice. Recheck the bank balance before payment.'
  showSourceChain(assessment)
  byId('run-report').href = `/runs/${runId}/report.html`
  byId('run-audit').href = `/runs/${runId}/audit.json`
  const entry = document.body.dataset.view === 'workspace' ? '/' : '/demo'
  byId('run-link').href = `${entry}?run=${runId}#player`
  byId('audit-links').hidden = false
  decision.dataset.gap = gap
  decision.hidden = false
  if (verification) showReply(verification, assessment)
  const times = [`Duration ${seconds(elapsedMs, false)}`]
  if (Number.isFinite(overlapMs)) times.push(`request overlap ${seconds(overlapMs, false)}`)
  if (Number.isFinite(tokenOverlapMs)) times.push(`response stream overlap ${seconds(tokenOverlapMs, false)}`)
  journal.querySelector('ol').append(node('li', times.join(' · ')))
}

function clearDesk() {
  dateOnly = false
  commitment = undefined
  receipts = undefined
  asked = undefined
  verification = undefined
  runData = undefined
  for (const tab of Object.values(documentTabs)) documentEvidence(tab, [])
  for (const { card, status, documents, section, finding, timing } of Object.values(desk)) {
    status.textContent = 'Ready'
    card.dataset.active = false
    documents.replaceChildren()
    finding.replaceChildren()
    section.hidden = true
    timing.hidden = true
  }
  for (const section of [transfer, answer, decision, error, byId('run-id'), byId('audit-links')]) section.hidden = true
  replyStep.hidden = true
  for (const container of [answer, byId('memo'), journal.querySelector('ol')]) container.replaceChildren()
  sources.clear()
  transfer.classList.remove('reveal')
  runbar.classList.remove('concurrent')
}

function setRun(run) {
  runData = run
  sources.clear()
  run.sources.forEach(source => sources.set(source.id, source))
  byId('run-id').textContent = [run.model, run.runId, run.startedAt && new Date(run.startedAt).toLocaleString()].filter(Boolean).join(' · ')
  byId('run-id').hidden = false
  journal.hidden = false
}

function showLibrary(preferred) {
  recordings.replaceChildren()
  const entries = library.filter(({ caseId }) => caseId === cases.value)
    .sort((a, b) => Number(Boolean(a.benchmark)) - Number(Boolean(b.benchmark)))
  for (const entry of entries) {
    const date = new Date(entry.startedAt).toLocaleString()
    const name = entry.bundled ? 'Bundled run' : entry.benchmark ? `Benchmark · ${entry.mode}` : 'Live run'
    const option = node('option', `${name} · ${date} · ${entry.runId.slice(0, 8)}`)
    option.value = entry.runId
    recordings.append(option)
  }
  if (entries.some(entry => entry.runId === preferred)) recordings.value = preferred
  player.hidden = recordings.options.length === 0
  byId('run-history').hidden = player.hidden
  journal.hidden = player.hidden && !runData
  replay.disabled = player.hidden
  trailPlay.disabled = player.hidden
  replay.textContent = 'Replay saved run'
  for (const control of [reviewStep, questionStep, resultStep]) control.disabled = player.hidden
  scrub.disabled = !active
}

function stopPlayback() {
  if (frame !== undefined) cancelAnimationFrame(frame)
  frame = undefined
  replay.textContent = 'Replay saved run'
  trailPlay.textContent = '▶ Play'
  trailPlay.setAttribute('aria-pressed', 'false')
}

function trailCursor(at = 0, duration) {
  byId('trail-clock').textContent = duration === undefined
    ? seconds(at, false) : `${seconds(at, false)} / ${seconds(duration, false)}`
}

function resetCase() {
  selection++
  stopPlayback()
  clearDesk()
  active = undefined
  journal.open = false
  const { shop, category, records, description, fileView } = cases.selectedOptions[0]?.dataset ?? {}
  start.disabled = !liveConfigured || !cases.value
  document.dispatchEvent(new CustomEvent('documents:case', { detail: fileView === 'true' ? cases.value : null }))
  byId('shop').textContent = shop ?? ''
  byId('case-meta').textContent = category ? `${category} · ${records} synthetic records` : ''
  byId('case-description').textContent = description ?? ''
  mode.textContent = 'DESK'
  reviewStep.querySelector('strong').textContent = 'Parallel review'
  byId('trail-review-note').textContent = 'Both agents open evidence'
  byId('trail-question-note').textContent = 'Follow the question'
  byId('trail-result-note').textContent = 'See the cash calculation'
  for (const step of [reviewStep, questionStep, resultStep]) step.removeAttribute('aria-current')
  trailCursor()
  clock.textContent = seconds(0)
  for (const role of roles) desk[role].status.textContent = 'Ready'
  showLibrary()
  status.textContent = player.hidden ? (liveConfigured ? 'Ready for a live run' : 'Configure Polza to run this case')
    : 'A saved run is ready to replay'
}

function loadPlayback(recording, render) {
  active = recording
  scrub.max = recording.result.elapsedMs
  if (render) {
    clearDesk()
    setRun(recording)
    position = 0
    eventIndex = 0
  } else {
    position = recording.result.elapsedMs
    eventIndex = recording.events.length
  }
  showLibrary(recording.runId)
  reviewStep.querySelector('strong').textContent = recording.mode === 'sequential' ? 'First review' : 'Parallel review'
  byId('trail-review-note').textContent = recording.mode === 'sequential' ? 'One request at a time'
    : `${seconds(recording.result.overlapMs, false)} of request overlap`
  const handoff = recording.events.find(event => event.event === 'cash_gap.verify_receipt')
  byId('trail-question-note').textContent = handoff ? `Question at ${seconds(handoff.atMs, false)}` : 'No handoff recorded'
  byId('trail-result-note').textContent = `Decision at ${seconds(recording.result.elapsedMs, false)}`
  trailCursor(position, recording.result.elapsedMs)
  scrub.value = position
  questionStep.disabled = !recording.events.some(event => event.event === 'cash_gap.verify_receipt')
}

async function fetchPlayback() {
  const expected = ++selection
  const runId = recordings.value
  if (active?.runId === runId) return active
  replay.disabled = true
  trailPlay.disabled = true
  try {
    const response = await fetch(`/runs/${runId}/replay.json`)
    if (!response.ok) throw new Error('The saved run could not be loaded.')
    const tape = await response.json()
    if (expected !== selection) return
    loadPlayback(tape, true)
    return tape
  } catch (failure) {
    if (expected === selection) {
      error.textContent = failure.message
      error.hidden = false
    }
  } finally {
    if (expected === selection) {
      replay.disabled = player.hidden
      trailPlay.disabled = player.hidden
    }
  }
}

function drawReplay(at, revealResult = true) {
  if (at < position || (!revealResult && !decision.hidden)) {
    clearDesk()
    setRun(active)
    eventIndex = 0
  }
  const end = active.result.elapsedMs
  const first = eventIndex
  while (eventIndex < active.events.length && active.events[eventIndex].atMs <= at) eventIndex++
  if (decision.hidden) {
    showProgress({ events: active.events.slice(first, eventIndex), attempts: active.attempts }, at)
    if (at >= end && revealResult) showResult(active.result)
  }
  position = at
  scrub.value = at
  clock.textContent = seconds(at)
  trailCursor(at, end)
  markChapter(!decision.hidden ? resultStep : !transfer.hidden ? questionStep : reviewStep)
}

function markChapter(chapter) {
  for (const step of [reviewStep, questionStep, resultStep]) {
    if (step === chapter) step.setAttribute('aria-current', 'step')
    else step.removeAttribute('aria-current')
  }
}

cases.addEventListener('change', () => {
  resetCase()
  if (document.body.dataset.view === 'demo' && recordings.value) void showSavedResult()
})
recordings.addEventListener('change', async () => {
  stopPlayback()
  if (await fetchPlayback()) seek(active.result.elapsedMs)
})

function seek(at, revealResult = true) {
  stopPlayback()
  mode.textContent = active.mode === 'sequential' ? 'REPLAY · SEQUENTIAL' : 'REPLAY'
  drawReplay(at, revealResult)
}

scrub.addEventListener('input', () => seek(Number(scrub.value)))
reviewStep.addEventListener('click', async () => {
  const tape = await fetchPlayback()
  if (!tape) return
  const initial = tape.attempts.filter(attempt => attempt.stage === 'initial' && attempt.ok)
  const from = Math.max(...initial.map(attempt => attempt.startMs))
  const to = Math.min(...initial.map(attempt => attempt.endMs))
  const first = initial[0]
  seek(initial.length > 1 && to > from ? (from + to) / 2 : first ? (first.startMs + first.endMs) / 2 : 0)
})
questionStep.addEventListener('click', async () => {
  const tape = await fetchPlayback()
  const handoff = tape?.events.find(event => event.event === 'cash_gap.verify_receipt')
  if (handoff) {
    seek(handoff.atMs)
    transfer.scrollIntoView({ block: 'nearest' })
  }
})
replyStep.addEventListener('click', () => {
  const reply = active?.events.find(event => event.event === 'cash_gap.verification_published')
  if (reply) {
    seek(reply.atMs, false)
    markChapter(questionStep)
    answer.scrollIntoView({ block: 'nearest' })
    answer.focus({ preventScroll: true })
  }
})
resultStep.addEventListener('click', async () => {
  const tape = await fetchPlayback()
  if (tape) {
    seek(tape.result.elapsedMs)
    decision.scrollIntoView({ block: 'nearest' })
  }
})

async function play() {
  if (frame !== undefined) return stopPlayback()
  const tape = await fetchPlayback()
  if (!tape) return
  const end = tape.result.elapsedMs
  if (position >= end) drawReplay(0)
  mode.textContent = tape.mode === 'sequential' ? 'REPLAY · SEQUENTIAL' : 'REPLAY'
  replay.textContent = 'Pause replay'
  trailPlay.textContent = 'Ⅱ Pause'
  trailPlay.setAttribute('aria-pressed', 'true')
  const started = performance.now()
  const from = position
  function tick(time) {
    drawReplay(Math.min(end, from + (time - started) * playbackRate))
    if (position < end) frame = requestAnimationFrame(tick)
    else stopPlayback()
  }
  frame = requestAnimationFrame(tick)
}

replay.addEventListener('click', play)
trailPlay.addEventListener('click', play)
trailSpeed.addEventListener('click', () => {
  const resume = frame !== undefined
  stopPlayback()
  playbackRate = playbackRate === 0.5 ? 1 : playbackRate === 1 ? 2 : 0.5
  trailSpeed.textContent = `${playbackRate}×`
  trailSpeed.setAttribute('aria-label', `Playback speed: ${playbackRate} times`)
  if (resume) void play()
})
document.addEventListener('workspace:open-desk', async ({ detail: { payment, live } }) => {
  const view = byId('desk-view')
  if (!view || cases.disabled || (live && !liveConfigured)) return
  if (![...cases.options].some(option => option.value === payment.caseId)) {
    const option = node('option', payment.title)
    option.value = payment.caseId
    Object.assign(option.dataset, {
      shop: payment.shop, category: payment.category, records: payment.recordCount, description: payment.description,
      fileView: Boolean(payment.files), supplier: payment.supplier ?? '',
    })
    cases.append(option)
  }
  cases.value = payment.caseId
  resetCase()
  view.hidden = false
  view.scrollIntoView({ block: 'start' })
  byId('desk-heading').focus({ preventScroll: true })
  if (live) {
    start.click()
    return
  }
  const requestedSelection = selection
  await libraryReady
  if (cases.disabled || cases.value !== payment.caseId) return
  // The initial library load can reset an idle case before playback starts.
  if (selection > requestedSelection + 1 || active) return
  showLibrary(payment.agentRunId)
  if (!recordings.value) {
    error.textContent = 'The saved recording could not be listed. Refresh the workspace and try again.'
    error.hidden = false
    return
  }
  player.scrollIntoView({ block: 'start' })
  byId('trail-heading').focus({ preventScroll: true })
  await play()
})

start.addEventListener('click', async () => {
  selection++
  stopPlayback()
  active = undefined
  clearDesk()
  start.disabled = true
  cases.disabled = true
  document.dispatchEvent(new CustomEvent('workspace:run-state', { detail: true }))
  replay.disabled = true
  player.hidden = true
  mode.textContent = 'LIVE'
  status.textContent = 'Starting both agents'
  const started = performance.now()
  const timer = setInterval(() => { clock.textContent = seconds(performance.now() - started) }, 80)
  try {
    const response = await fetch(`/run/${cases.value}`, {
      method: 'POST', headers: { 'x-demo-session': document.querySelector('meta[name="demo-session"]').content },
    })
    if (!response.ok || !response.body) throw new Error(await response.text() || 'The local demo did not return a stream.')
    let pending = ''
    let completed = false
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (pending + chunk).split('\n')
      pending = lines.pop()
      for (const line of lines) {
        const message = JSON.parse(line)
        if (message.kind === 'start') {
          setRun(message)
        } else if (message.kind === 'progress') showProgress(message)
        else if (message.kind === 'complete') {
          clearInterval(timer)
          const { recording, saved } = message
          library.unshift(recording)
          showResult(recording.result)
          loadPlayback(recording, false)
          document.dispatchEvent(new CustomEvent('workspace:assessment', { detail: recording.caseId }))
          if (!saved) {
            error.textContent = 'Replay is available for this session. The local file could not be saved.'
            error.hidden = false
          }
          completed = true
        } else if (message.kind === 'error') throw new Error(message.message)
      }
    }
    if (!completed) throw new Error('The connection ended before the assessment. Run both agents again.')
  } catch (failure) {
    status.textContent = 'Run stopped'
    runbar.classList.remove('concurrent')
    for (const { card, status } of Object.values(desk)) {
      card.dataset.active = false
      status.textContent = 'Stopped'
    }
    error.textContent = failure.message
    error.hidden = false
    showLibrary()
  } finally {
    clearInterval(timer)
    start.disabled = !liveConfigured
    cases.disabled = false
    document.dispatchEvent(new CustomEvent('workspace:run-state', { detail: false }))
  }
})

async function showSavedResult() {
  const recording = await fetchPlayback()
  if (recording) seek(recording.result.elapsedMs)
}

resetCase()
if (location.hash === '#comparison') location.replace('/evaluation')
const libraryReady = fetch('/recordings.json').then(response => {
  if (!response.ok) throw new Error('Recorded runs are unavailable')
  return response.json()
}).then(entries => {
  const known = new Set(library.map(entry => entry.runId))
  library.push(...entries.filter(entry => !known.has(entry.runId)))
  if (cases.disabled || active) return
  const demo = document.body.dataset.view === 'demo'
  const fromLink = new URLSearchParams(location.search).get('run')
  const entry = fromLink && library.find(item => item.runId === fromLink && [...cases.options].some(option => option.value === item.caseId))
  if (entry) cases.value = entry.caseId
  resetCase()
  if (!demo && !entry) return
  if (!demo) byId('desk-view').hidden = false
  showLibrary(entry?.runId ?? document.body.dataset.sampleRun)
  if (entry && location.hash === '#player') {
    player.scrollIntoView({ block: 'start' })
    void play()
  } else if (recordings.value) void showSavedResult()
}).catch(() => {
  error.textContent = 'Saved recordings could not be listed. Live runs are still available with a configured key.'
  error.hidden = false
})
