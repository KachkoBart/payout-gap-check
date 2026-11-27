import { mountReviewQueue } from './review-queue-client.js'

const ws = id => document.getElementById(`ws-${id}`)
const workspace = document.getElementById('workspace')
const judgeSample = new URLSearchParams(location.search).get('judge') === '1'
const sessionHeader = document.querySelector('meta[name="demo-session"]').content
const currency = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' })
const shortMoney = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', notation: 'compact' })
const dayName = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' })
const monthName = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const outcomes = { gap: 'Shortfall', covered: 'Covered', unknown: 'Needs evidence', new: 'Ready to review' }
const payoutOrigins = {
  stripe_sandbox: 'Stripe Sandbox', saved_stripe_sandbox: 'Saved Stripe Sandbox snapshot',
  square_sandbox: 'Square Sandbox', square_fixture: 'Synthetic Square example', synthetic_fixture: 'Synthetic fixture',
  gocardless_sandbox: 'GoCardless Sandbox', gocardless_fixture: 'Synthetic GoCardless example',
}
const payoutProviderNames = { stripe: 'Stripe', square: 'Square', gocardless: 'GoCardless' }
const incomingStatuses = { pending: 'Pending', paid: 'Sent to bank', failed: 'Bounced' }
const filenames = {
  'supplier.txt': 'Supplier correspondence',
  'bank.json': 'Bank statement',
  'processor.json': 'Payout details',
  'reserve.txt': 'Reserve notice',
  'invoice.pdf': 'Supplier invoice',
  'addendum.pdf': 'Supplier addendum',
  'statement.csv': 'Bank statement',
}
const upload = ws('upload')
const uploadDialog = ws('import-dialog')
const sourceDialog = ws('source-dialog')
const fields = upload.elements
const settings = ws('settings')
const settingsDialog = ws('settings-dialog')
const settingsKey = 'payout-gap.workspace-preferences'
let preferences = { view: 'agenda', timezone: fields.timezone.value, dateOrder: fields.dateOrder.value }
try {
  const saved = JSON.parse(localStorage.getItem(settingsKey))
  for (const name of Object.keys(preferences)) {
    if ([...settings.elements[name].options].some(option => option.value === saved?.[name])) preferences[name] = saved[name]
  }
} catch {}
const sourceCache = new Map()
let payments = []
let selected = null
const localNow = new Date()
let day = new Date(+localNow - localNow.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
let month = day.slice(0, 7)
let all = false
let view = preferences.view
let filter = 'all'
let loaded = false
const files = { invoice: null, statement: null, addendum: null }
let uploading = false
let checking = false
let loadingExample = false
let running = false
let focusedSources = null
let sourceRequest = 0
let updating = false
let incomingMode
let incomingListing
let activePlan
let calendarPlans = []
let cedarImpact
let accountCandidates = []
let firstIndividualPlan
let outlook
let importConflict

const date = stamp => new Date(`${stamp}T00:00:00Z`)
const iso = value => value.toISOString().slice(0, 10)
const money = value => value == null ? '—' : currency.format(value / 100)
const at = stamp => `${stamp.slice(0, 10)} · ${stamp.slice(11, 16)} UTC${stamp.endsWith('Z') ? '+00:00' : stamp.slice(-6)}`

function element(tag, value) {
  const node = document.createElement(tag)
  if (value !== undefined) node.textContent = value
  return node
}

async function get(path) {
  const response = await fetch(path)
  if (!response.ok) throw new Error(await response.text())
  return response.json()
}

async function post(path, payload) {
  const response = await fetch(path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-demo-session': sessionHeader },
    body: JSON.stringify(payload),
  })
  if (!response.ok) throw new Error(await response.text())
  return response.json()
}

async function providerGet(path) {
  const response = await fetch(path, { headers: { 'x-demo-session': sessionHeader } })
  if (!response.ok) throw new Error(await response.text())
  return response.json()
}

function feedback(id, text = '', error = false) {
  const label = ws(id)
  label.textContent = text
  label.hidden = !text
  label.dataset.error = error
}

function status(node, payment) {
  const value = payment.result?.status ?? 'new'
  node.className = 'ws-status'
  node.dataset.status = value
  const possibleDebit = payment.result?.receipts?.some(receipt => receipt.kind === 'expected_debit')
  const beforeCutoff = payment.result?.due && Date.parse(payment.asOf) < Date.parse(payment.result.due)
  node.textContent = value === 'covered' && possibleDebit ? 'Check expected debit'
    : value === 'covered' && beforeCutoff ? 'Covered as observed'
      : value === 'gap' && beforeCutoff ? 'Shortfall as observed' : outcomes[value]
  if (value === 'covered' && hasCombinedShortfall(payment)) node.textContent = 'Covered individually'
}

function hasCombinedShortfall(payment) {
  const first = outlook?.result.firstShortfall
  return first && outlook.caseIds.length > 1 && outlook.caseIds.includes(payment.caseId) && Date.parse(payment.result.due) <= Date.parse(first.due)
}

function paintCalendar(focusDay) {
  const first = date(`${month}-01`)
  const after = new Date(+first)
  after.setUTCMonth(after.getUTCMonth() + 1)
  const cursor = new Date(+first)
  cursor.setUTCDate(1 - (first.getUTCDay() + 6) % 7)
  ws('month').textContent = monthName.format(first)
  const monthDays = []
  const byDay = Map.groupBy(payments, payment => payment.date)
  do {
    const stamp = iso(cursor)
    const entries = byDay.get(stamp) ?? []
    const button = element('button')
    button.type = 'button'
    button.className = 'ws-day'
    button.dataset.date = stamp
    button.dataset.outside = !stamp.startsWith(month)
    const planGap = outlook?.result.firstShortfall
    const combinedGap = outlook?.caseIds.length > 1 && planGap?.due.slice(0, 10) === stamp
    const hasGap = combinedGap || entries.some(entry => entry.result?.status === 'gap')
    button.dataset.gap = hasGap
    button.setAttribute('aria-pressed', String(!all && day === stamp))
    button.setAttribute('aria-label', `${dayName.format(cursor)}, ${entries.length} ${entries.length === 1 ? 'payment' : 'payments'}${combinedGap ? `, ${money(planGap.gapCents)} combined shortfall` : hasGap ? ', shortfall' : ''}`)
    button.append(element('span', String(cursor.getUTCDate())))
    if (entries.length) {
      const known = entries.filter(entry => entry.result?.payableCents != null)
      const total = known.reduce((sum, entry) => sum + entry.result.payableCents, 0)
      button.append(element('small', combinedGap ? `−${shortMoney.format(planGap.gapCents / 100)}`
        : known.length === entries.length ? shortMoney.format(total / 100) : `${entries.length} due`))
    }
    button.addEventListener('click', () => {
      day = stamp
      month = stamp.slice(0, 7)
      all = false
      paint(stamp)
    })
    monthDays.push(button)
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  } while (+cursor < +after || cursor.getUTCDay() !== 1)
  ws('days').replaceChildren(...monthDays)
  if (focusDay) monthDays.find(button => button.dataset.date === focusDay)?.focus()
}

function paintAgenda(entries) {
  ws('agenda-title').textContent = all ? 'All payments' : dayName.format(date(day)).replace(/ \d{4}$/, '')
  ws('all').setAttribute('aria-pressed', String(all))
  const list = ws('agenda')
  list.replaceChildren()
  let group = ''
  for (const payment of entries) {
    const nextGroup = payment.date ? dayName.format(date(payment.date)).replace(/ \d{4}$/, '') : 'No confirmed date'
    if ((view === 'agenda' || all) && nextGroup !== group) {
      const heading = element('li', nextGroup)
      heading.className = 'ws-date-group'
      list.append(heading)
      group = nextGroup
    }
    const item = element('li')
    const button = element('button')
    button.type = 'button'
    button.className = 'ws-payment'
    button.setAttribute('aria-pressed', String(selected === payment.caseId))
    const summary = element('span')
    const detail = payment.result?.payableCents == null ? payment.title : `${payment.title} · ${money(payment.result.payableCents)} due`
    summary.append(element('strong', payment.supplier), element('small', detail))
    const pill = element('span')
    status(pill, payment)
    button.append(summary, pill)
    button.addEventListener('click', () => {
      selected = payment.caseId
      for (const entry of list.querySelectorAll('button')) entry.setAttribute('aria-pressed', String(entry === button))
      paintDetail(payment)
      if (matchMedia('(max-width: 820px)').matches) ws('detail').scrollIntoView({ block: 'start' })
    })
    item.append(button)
    list.append(item)
  }
  if (!entries.length) {
    const empty = element('li', payments.length ? 'No payments match this view.' : 'Your calendar is empty.')
    empty.className = 'ws-empty'
    list.append(empty)
  }
}

function toggleRun() {
  const available = workspace.dataset.live === 'true'
  const unconfirmed = ws('detail').dataset.statementNeedsConfirmation === 'true'
  ws('run').disabled = running || updating || checking || !available || unconfirmed
  ws('replay').disabled = running
  ws('check-save').disabled = updating || running || checking
  ws('apply-payout-update').disabled = updating || running || checking
  ws('replace-save').disabled = updating || running || checking || !ws('replace-file').files.length
  ws('use-confirmed').disabled = updating || running || checking
  ws('card-actions').hidden = !available && ws('replay').hidden
  ws('run-note').hidden = !available
  ws('run-note').textContent = unconfirmed ? 'Confirm the booking statuses on the bank statement first.'
    : running ? 'The agents are checking your documents.'
    : 'Find the invoice amount and deadline and check which bank deposits count.'
}

function canRecheck(result) {
  return result?.payableCents > 0 && result.due != null
}

function paintChange(payment) {
  const { result, previousResult: prior } = payment
  ws('change').hidden = !prior
  if (!prior) return
  const summary = ws('change-summary')
  const gap = ws('change-gap')
  const links = ws('change-links')
  links.replaceChildren()
  const comparable = result?.due && prior.due === result.due && prior.payableCents === result.payableCents
  const difference = comparable ? result.cashCents - prior.cashCents : 0
  const confirmed = comparable ? result.receipts.find(receipt => receipt.bankId && receipt.amountCents > 0
    && prior.receipts.some(old => old.id === receipt.id && !old.bankId)) : null
  summary.textContent = !result ? 'New sources are ready. Check coverage to see the updated result.'
    : confirmed ? `The new statement confirms a ${money(confirmed.amountCents)} payout.`
      : comparable && difference !== 0 ? `Confirmed cash ${difference > 0 ? 'increased' : 'decreased'} by ${money(Math.abs(difference))}.`
        : comparable ? 'Confirmed cash is unchanged.' : 'The source versions use different or unconfirmed payment terms.'
  gap.textContent = prior.gapCents != null ? `Previous shortfall ${money(prior.gapCents)}.` : ''
  if (comparable && prior.gapCents != null && result.gapCents != null) {
    const current = money(result.gapCents)
    const previous = money(prior.gapCents)
    if (result.gapCents === prior.gapCents) gap.textContent = `Shortfall unchanged at ${current}.`
    else if (result.gapCents === 0) gap.textContent = `Booked funds now cover the payment. The previous shortfall was ${previous}.`
    else gap.textContent = `${current} still to fund, ${result.gapCents < prior.gapCents ? 'down' : 'up'} from ${previous}.`
  }
  if (confirmed) {
    const row = element('button', 'Open confirmed bank row')
    row.type = 'button'
    row.className = 'ws-button ws-button-link'
    row.addEventListener('click', () => openDocument(payment, 'statement', confirmed.bankId))
    links.append(row)
  }
  const statement = element('button', 'Previous statement')
  statement.type = 'button'
  statement.className = 'ws-button ws-button-link'
  statement.addEventListener('click', () => openDocument({ caseId: prior.caseId, agentRunId: prior.runId }, 'statement'))
  links.append(statement)
  if (prior.runId) {
    const replay = element('a', 'Previous review')
    replay.href = `/?run=${encodeURIComponent(prior.runId)}#player`
    links.append(replay)
  }
}

function openSource(file, records, filename) {
  ws('source-title').textContent = filenames[file] ?? file
  ws('source-content').replaceChildren(element('p', filename ?? file), ...records.map(record => {
    const card = element('article')
    const id = element('code', record.id)
    const copy = element('button', 'Copy source ID')
    copy.type = 'button'
    copy.className = 'ws-button ws-button-link'
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(record.id); copy.textContent = 'Copied' }
      catch { copy.textContent = 'Select the ID to copy it' }
    })
    card.append(id, copy, element('pre', record.text))
    return card
  }))
  sourceDialog.showModal()
}

async function showSources(payment) {
  const { caseId, files: names } = payment
  const request = ++sourceRequest
  focusedSources = caseId
  const list = ws('sources')
  list.replaceChildren()
  ws('source-note').textContent = 'Loading source records…'
  try {
    if (!sourceCache.has(caseId)) {
      const payload = await get(`/workspace/case/${encodeURIComponent(caseId)}.json`)
      sourceCache.set(caseId, Map.groupBy(payload.sources, source => source.file))
    }
    if (request !== sourceRequest) return
    ws('source-note').textContent = ''
    const byFile = sourceCache.get(caseId)
    for (const [file, title] of Object.entries(filenames)) {
      const records = byFile.get(file)
      if (!records?.length) continue
      const item = element('li')
      const button = element('button')
      button.type = 'button'
      button.className = 'ws-source'
      button.dataset.file = file
      const arrow = element('span', '↗')
      arrow.setAttribute('aria-hidden', 'true')
      button.append(element('strong', title), element('small', `${records.length} ${records.length === 1 ? 'record' : 'records'}`), arrow)
      const filename = file === 'invoice.pdf' ? names?.invoiceName : file === 'addendum.pdf' ? names?.addendumName
        : file === 'statement.csv' ? names?.statementName : undefined
      if (filename) button.title = filename
      button.addEventListener('click', () => {
        const tab = file === 'invoice.pdf' ? 'invoice' : file === 'addendum.pdf' ? 'addendum' : file === 'statement.csv' ? 'statement' : null
        if (tab) {
          const current = payments.find(entry => entry.caseId === caseId)
          document.dispatchEvent(new CustomEvent('documents:modal', { detail: { caseId, tab, runId: current?.agentRunId } }))
        } else openSource(file, records, filename)
      })
      item.append(button)
      list.append(item)
    }
  } catch (error) {
    if (request !== sourceRequest) return
    focusedSources = null
    ws('source-note').textContent = error.message || 'Could not open source documents.'
  }
}

function paintTrail(payment) {
  const { result, payoutSnapshot } = payment
  const payout = payoutSnapshot?.payouts[0]
  const receipt = result?.receipts?.find(item => item.id === payout?.id)
  const list = ws('trail-items')
  list.replaceChildren()
  ws('trail').hidden = !(result || payout)
  function step(title, value, link, action) {
    const item = element('li')
    const text = element('div')
    text.append(element('strong', title), element('small', value))
    item.append(text)
    if (action) {
      const button = element('button', link)
      button.type = 'button'
      button.addEventListener('click', action)
      item.append(button)
    }
    list.append(item)
  }
  if (payment.files) step('Supplier invoice', result?.payableCents == null ? payment.supplier : money(result.payableCents),
    'Open PDF', () => openDocument(payment, 'invoice', result?.invoiceSource))
  if (payout) {
    const origin = payoutOrigins[payoutSnapshot.source]
    const payoutStatus = { paid: 'Sent by processor', in_transit: 'In transit', pending: 'Pending', failed: 'Failed', canceled: 'Canceled' }[payout.status]
    step('Payout', `${money(payout.amount)} · Processor status: ${payoutStatus} · ${origin}`, 'View payout',
      () => ws('sources').querySelector('[data-file="processor.json"]')?.click())
  }
  if (receipt?.bankId) step('Bank booking confirmed', 'An exact reference and amount match a booked movement.',
    'Open bank row', () => openDocument(payment, 'statement', receipt.bankId))
  else if (payout && result) {
    const reasons = {
      after_cutoff: 'The expected arrival is after the due date.',
      unavailable: payout.failureCode ? `The payout is unavailable · ${payout.failureCode}` : 'The payout is unavailable.',
      expected_debit: 'The expected debit has not been booked.',
      bank_link_uncertain: 'The bank entries do not establish a unique match.',
    }
    step('Bank booking unconfirmed', reasons[receipt?.kind] ?? 'There is no matched booking by the cutoff. Check for an updated CSV.',
      'Open statement', () => openDocument(payment, 'statement'))
  } else if (result && payment.files) step('Bank statement', money(result.cashCents), 'Open statement', () => openDocument(payment, 'statement'))
}

function paintDetail(payment) {
  ws('detail').hidden = !payment
  paintPayoutUpdate(payment)
  if (!payment) return
  const result = payment.result
  const changed = ws('detail').dataset.case !== payment.caseId
  ws('detail').dataset.case = payment.caseId
  paintCedarImpact(payment)
  paintSupplierReview(payment, changed)
  ws('detail').dataset.statementNeedsConfirmation = Boolean(payment.statementNeedsConfirmation)
  status(ws('status'), payment)
  ws('supplier').textContent = payment.supplier
  ws('case').textContent = payment.title
  const manual = result?.kind === 'local' || (result?.kind === 'statement' && result.origin === 'local')
  const supplierConfirmed = payment.deadlineReplies?.some(reply => reply.outcome === 'accepted')
  const dueLabel = supplierConfirmed ? 'Supplier-confirmed deadline' : manual ? 'Entered due date' : 'Verified due date'
  ws('due').textContent = result?.dateOnly ? `${dueLabel} · ${result.due.slice(0, 10)} · time unspecified`
    : result?.due ? `${dueLabel} · ${at(result.due)}`
    : result ? 'Cutoff unresolved' : payment.plannedDate ? `Planned · ${payment.plannedDate}` : 'No planned date'
  ws('payable').textContent = money(result?.payableCents)
  ws('cash').textContent = money(result?.cashCents)
  ws('gap').textContent = money(result?.gapCents)
  ws('gap').dataset.status = result?.status ?? 'new'
  const checkType = supplierConfirmed ? 'Coverage rechecked at the supplier-confirmed deadline'
    : result?.kind === 'statement' ? 'Coverage rechecked with the same invoice terms'
    : manual ? 'Local check · manually entered terms' : 'Agent review · source-checked terms'
  const uncoveredPeriod = result?.due && Date.parse(payment.asOf) < Date.parse(result.due)
  ws('as-of').textContent = result
    ? `${checkType}. Bank evidence through ${at(payment.asOf)}.${uncoveredPeriod ? ' The statement ends before the payment cutoff.' : ''}${result.dateOnly ? ' The calculation uses the start of the due date.' : ''}`
    : payment.statementNeedsConfirmation
      ? 'This saved statement needs confirmation before its cash can be used. Update the bank statement below.'
      : 'Check coverage to see the amount due, observed cash and shortfall.'
  paintChange(payment)
  const recalculate = canRecheck(result)
  ws('statement-update').hidden = !payment.files
  ws('statement-title').textContent = recalculate ? 'Update statement and recheck' : 'Update bank statement'
  ws('statement-note').textContent = recalculate ? 'Use a newer export from the same account. The amount and due date carry over.'
    : 'Use a newer export from the same account. Check invoice terms after saving it.'
  ws('replace-save').textContent = recalculate ? 'Save and recheck' : 'Save new statement'
  ws('replay').hidden = !payment.agentRunId
  ws('report-details').hidden = !(payment.agentRunId || result)
  ws('report').hidden = !payment.agentRunId
  ws('export').hidden = !result
  if (result) ws('export').href = `/api/v1/payments/${encodeURIComponent(payment.caseId)}/result.json`
  if (payment.agentRunId) ws('report').href = `/runs/${payment.agentRunId}/report.html`
  ws('update').hidden = !payment.files
  const provider = payment.payoutSnapshot?.source
  ws('confirmed-sample').hidden = payment.sampleKey !== 'northstar' || !['synthetic_fixture', 'square_fixture'].includes(provider)
    || Boolean(payment.files?.statementName.startsWith('northstar-bank-confirmed'))
  ws('confirmed-csv').href = `/workspace/example-confirmed-statement.csv${provider === 'square_fixture' ? '?square=1' : ''}`
  ws('outgoing').hidden = !payment.files
  const draftAvailable = result?.payableCents != null && result.due
  ws('copy-payment').hidden = !draftAvailable
  ws('payment-draft').textContent = draftAvailable
    ? `Draft · ${payment.supplier} · ${money(result.payableCents)} · ${result.dateOnly ? result.due.slice(0, 10) : at(result.due)}`
    : 'Check the invoice terms to prepare payment details.'
  ws('local').hidden = !payment.files || payment.statementNeedsConfirmation || supplierConfirmed
  const form = ws('check')
  if (changed) {
    form.reset()
    const fields = form.elements
    fields.amount.value = result?.input?.amount ?? ''
    fields.dueDate.value = result?.input?.dueDate ?? payment.plannedDate ?? ''
    fields.dueTime.value = result?.input?.dueTime ?? ''
    ws('local').open = workspace.dataset.live !== 'true' && !result
    ws('bank-proof').open = false
    ws('update').open = false
    ws('statement-update').open = false
    ws('replace-file').value = ''
    ws('replace-booked').checked = false
    ws('replace-save').disabled = true
    ws('payout-options').hidden = true
    ws('payout-list').dataset.snapshot = ''
    ws('payout-note').textContent = ''
    const activeProvider = provider?.split('_', 1)[0]
    ws('payout-provider').value = payoutProviderNames[activeProvider] ? activeProvider : 'stripe'
    ws('outgoing').open = false
    ws('copy-payment').textContent = 'Copy payment details'
    ws('wise').reset()
    ws('wise-result').hidden = true
    ws('wise-note').textContent = ''
    feedback('update-error')
    feedback('statement-error')
    feedback('check-error')
    feedback('payout-update-error')
  }
  ws('square-sample').hidden = payment.sampleKey !== 'northstar' || ws('payout-provider').value !== 'square' || provider === 'square_fixture'
  ws('check-zone').textContent = `Time zone · ${payment.timezone}`
  const bankRefs = payment.files ? result?.bankSources ?? [] : []
  ws('bank-proof').hidden = bankRefs.length === 0
  ws('bank-refs').replaceChildren(...bankRefs.map(id => {
    const button = element('button', id === 'BANK-OPENING' ? 'Opening balance' : `Statement row ${id.replace('CSV-R', '')}`)
    button.type = 'button'
    button.className = 'ws-button'
    button.title = id
    button.addEventListener('click', () => openDocument(payment, 'statement', id))
    return button
  }))
  paintTrail(payment)
  toggleRun()
  if (focusedSources !== payment.caseId) void showSources(payment)
}

function paint(focusDay) {
  ws('first').hidden = Boolean(payments.length) || !loaded
  ws('shared-open').disabled = payments.filter(item => item.files && canRecheck(item.result)).length < 2
  paintPlanOverview()
  const ordered = view === 'agenda' || all ? [...payments].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'))
    : payments.filter(payment => payment.date === day)
  const entries = ordered.filter(payment => filter === 'all' || (filter === 'review'
    ? !payment.result || payment.result.status === 'unknown' : payment.result?.status === filter ||
        (filter === 'gap' && hasCombinedShortfall(payment))))
  if (!entries.some(payment => payment.caseId === selected)) selected = entries[0]?.caseId ?? null
  ws('month-view').hidden = view !== 'calendar'
  ws('agenda-head').hidden = view !== 'calendar'
  ws('queue-title').textContent = view === 'agenda' ? 'Due soon' : 'Calendar'
  for (const option of workspace.querySelectorAll('[data-ws-filter]')) option.setAttribute('aria-pressed', String(option.dataset.wsFilter === filter))
  if (view === 'calendar') paintCalendar(focusDay)
  paintAgenda(entries)
  paintDetail(entries.find(payment => payment.caseId === selected))
}

function moveMonth(amount) {
  const next = date(`${month}-01`)
  next.setUTCMonth(next.getUTCMonth() + amount)
  if (next.getUTCFullYear() < 1000 || next.getUTCFullYear() > 9998) return
  day = payments.find(payment => payment.date?.startsWith(iso(next).slice(0, 7)))?.date ?? iso(next)
  month = day.slice(0, 7)
  all = false
  paint()
}

async function refresh(moveFor) {
  const bundle = await get('/workspace/cases.json')
  const selectedRoot = payments.find(payment => payment.caseId === selected)?.rootCaseId
  payments = bundle.cases
  if (selectedRoot && !moveFor) selected = payments.find(payment => payment.rootCaseId === selectedRoot)?.caseId ?? selected
  const profileId = fields.supplierProfileId.value
  const profiles = new Map(payments.map(payment => [payment.supplierProfileId, payment]))
  const byName = Map.groupBy(profiles.values(), payment => payment.supplier)
  fields.supplierProfileId.replaceChildren(new Option('Create a separate supplier history', ''),
    ...[...profiles].map(([id, payment]) => new Option(byName.get(payment.supplier).length === 1 ? payment.supplier
      : `${payment.supplier} · ${payment.deadlineNegotiation?.invoice ?? id.slice(-8)}`, id)))
  if (profiles.has(profileId)) fields.supplierProfileId.value = profileId
  calendarPlans = bundle.calendarPlans
  cedarImpact = bundle.cedarImpact
  accountCandidates = bundle.accountCandidates
  firstIndividualPlan = bundle.firstIndividualPlan
  ws('incoming-refresh').hidden = !bundle.goCardlessConfigured
  if (!incomingMode) {
    if (bundle.goCardlessConfigured && !judgeSample) void loadIncoming(false)
    else if (payments.some(payment => payment.payoutSnapshot?.source === 'gocardless_fixture')) void loadIncoming(true)
  }
  if (!loaded) {
    loaded = true
    all = payments.length > 0 && !payments.some(payment => payment.date === day)
  }
  if (moveFor && selected === moveFor && !all) {
    const checked = payments.find(payment => payment.caseId === moveFor)
    if (checked?.date) {
      day = checked.date
      month = day.slice(0, 7)
    } else all = true
  }
  paint()
}

async function loadIncoming(sample) {
  const refreshButton = ws('incoming-refresh')
  const sampleButton = ws('incoming-sample')
  const status = ws('incoming-status')
  const list = ws('incoming-list')
  incomingMode = sample ? 'sample' : 'sandbox'
  incomingListing = undefined
  paintPayoutUpdate(payments.find(item => item.caseId === selected))
  refreshButton.disabled = true
  sampleButton.disabled = true
  list.hidden = true
  list.replaceChildren()
  status.textContent = sample ? 'Loading synthetic payouts…' : 'Loading GoCardless Sandbox payouts…'
  try {
    const snapshot = await providerGet(`/workspace/gocardless-payouts.json${sample ? '?example=1' : ''}`)
    if (!sample) incomingListing = snapshot
    for (const payout of snapshot.payouts.slice(0, 8)) {
      const item = element('li')
      const details = element('div')
      details.append(element('strong', money(payout.amount)),
        element('small', `${incomingStatuses[payout.status]} · ${payout.arrival_date ?? 'No expected date'}`),
        element('small', payout.bankReference ?? payout.id))
      item.append(details)
      if (sample && payments.some(payment => payment.payoutSnapshot?.payouts[0]?.id === payout.id)) {
        const open = element('button', 'Open payment')
        open.type = 'button'
        open.className = 'ws-button ws-button-link'
        open.setAttribute('aria-label', `Open payment for ${payout.bankReference ?? payout.id}`)
        open.addEventListener('click', () => {
          const related = payments.find(payment => payment.payoutSnapshot?.payouts[0]?.id === payout.id)
          if (!related) return
          selected = related.caseId
          filter = 'all'
          if (related.date) { day = related.date; month = day.slice(0, 7) } else all = true
          paint()
          ws('detail').scrollIntoView({ block: 'start' })
        })
        item.append(open)
      }
      list.append(item)
    }
    list.hidden = false
    const count = snapshot.payouts.length
    const loadedFrom = sample ? 'Synthetic sample payouts' : `Sandbox payouts · fetched ${at(snapshot.retrievedAt)}`
    const scope = payoutHistoryScope(snapshot.coverage)
    status.textContent = `${loadedFrom} · ${Math.min(count, 8)}${count > 8 ? ` of ${count}` : ''} shown. ${scope} Bank cash comes from your statement.`
  } catch (error) {
    status.textContent = error.message
  } finally {
    refreshButton.disabled = false
    sampleButton.disabled = false
    paintPayoutUpdate(payments.find(item => item.caseId === selected))
  }
}

function payoutHistoryScope(coverage) {
  if (!coverage) return ''
  return `Created ${coverage.createdFrom.slice(0, 10)} to ${coverage.createdThrough.slice(0, 10)} (UTC).${coverage.truncated ? ' Partial results. The page limit was reached.' : ''}`
}

function paintPayoutUpdate(payment) {
  const snapshot = payment?.payoutSnapshot
  const saved = snapshot?.source === 'gocardless_sandbox' ? snapshot.payouts[0] : undefined
  const latest = saved && incomingListing?.payouts.find(item => item.id === saved.id)
  const notification = ws('payout-update')
  notification.hidden = !latest || ['amount', 'status', 'arrival_date', 'bankReference'].every(field => latest[field] === saved[field])
  if (notification.hidden) return
  const describe = item => `${money(item.amount)} · ${incomingStatuses[item.status]} · ${item.arrival_date ?? 'No expected date'}${item.bankReference ? ` · ${item.bankReference}` : ''}`
  ws('payout-update-info').textContent = `Saved ${at(snapshot.retrievedAt)} · ${describe(saved)}. Latest · ${describe(latest)}.`
  ws('apply-payout-update').dataset.payoutId = latest.id
}

ws('apply-payout-update').addEventListener('click', () => {
  if (incomingListing) void updateSources({
    payoutId: ws('apply-payout-update').dataset.payoutId,
    payoutProvider: 'gocardless', payoutSnapshotId: incomingListing.snapshotId,
  }, false, 'payout-update-error')
})

ws('incoming-refresh').addEventListener('click', () => loadIncoming(false))
ws('incoming-sample').addEventListener('click', () => loadIncoming(true))

async function updateSources(changes, isStatement = false, alert = isStatement ? 'statement-error' : 'update-error') {
  if (!selected || updating || running || checking) return
  const paymentId = selected
  const recheck = (isStatement || changes.payoutId !== undefined) && canRecheck(payments.find(item => item.caseId === paymentId)?.result)
  updating = true
  toggleRun()
  feedback(alert)
  try {
    const response = await post(`/workspace/case/${encodeURIComponent(paymentId)}/sources`, { ...changes, recheck })
    if (selected === paymentId) {
      selected = response.caseId
      filter = 'all'
    }
    await refresh(response.caseId)
    feedback('message', response.rechecked ? isStatement ? 'Bank statement updated. Coverage recalculated.' : 'Payout attached. Coverage recalculated.'
      : response.changed ? 'Sources updated. Check this payment to see the result.' : 'These sources are already attached.')
    if (response.rechecked && selected === response.caseId && !ws('change').hidden) {
      ws('change-summary').tabIndex = -1
      ws('change-summary').focus()
    }
  } catch (error) {
    const message = isStatement && /exact CSV headers|CSV column .* was not found/.test(error.message)
      ? 'The new statement uses different columns. Export it with the same headers as the previous statement.'
      : error.message
    feedback(selected === paymentId ? alert : 'message', message, true)
  } finally {
    updating = false
    toggleRun()
  }
}

function setView(value, render = true) {
  view = value
  ws('view-agenda').setAttribute('aria-pressed', String(view === 'agenda'))
  ws('view-calendar').setAttribute('aria-pressed', String(view === 'calendar'))
  if (render) paint()
}

function openDesk(live) {
  const payment = payments.find(item => item.caseId === selected)
  if (payment && !running) {
    document.dispatchEvent(new CustomEvent('workspace:open-desk', { detail: { payment, live } }))
  }
}

function openDocument(payment, tab, id) {
  document.dispatchEvent(new CustomEvent('documents:modal', { detail: { caseId: payment.caseId, tab, id, runId: payment.agentRunId } }))
}

ws('prev').addEventListener('click', () => moveMonth(-1))
ws('next').addEventListener('click', () => moveMonth(1))
ws('all').addEventListener('click', () => { all = !all; paint() })
ws('view-agenda').addEventListener('click', () => setView('agenda'))
ws('view-calendar').addEventListener('click', () => {
  const payment = payments.find(item => item.caseId === selected)
  if (payment?.date) { day = payment.date; month = day.slice(0, 7); all = false }
  else all = true
  setView('calendar')
})
for (const button of workspace.querySelectorAll('[data-ws-filter]')) {
  button.addEventListener('click', () => {
    filter = button.dataset.wsFilter
    paint()
  })
}
ws('samples').addEventListener('click', async () => {
  ws('samples').disabled = true
  try {
    const bundle = await post('/workspace/samples', {})
    selected = bundle.cases.find(item => item.sampleKey === 'northstar')?.caseId ?? selected
    filter = 'all'
    setView('agenda', false)
    await refresh()
    if (incomingMode === 'sample' && !ws('incoming-sample').disabled) void loadIncoming(true)
    feedback('message', 'Sample payments are ready. Start with Northstar Cartons.')
  } catch (error) {
    feedback('message', error.message, true)
  } finally {
    ws('samples').disabled = false
  }
})
ws('replace-file').addEventListener('change', () => {
  ws('replace-booked').checked = false
  toggleRun()
})
ws('replace-save').addEventListener('click', async () => {
  const caseId = selected
  const file = ws('replace-file').files[0]
  const bookedOnly = ws('replace-booked').checked
  if (file?.size > 64 * 1024) return feedback('statement-error', 'Choose a CSV export up to 64 KB.', true)
  if (file) {
    try {
      const statement = await file.text()
      if (caseId === selected && ws('replace-file').files[0] === file) {
        await updateSources({ statementName: file.name, statement, bookedOnly }, true)
      }
    }
    catch (error) { feedback('statement-error', error.message, true) }
  }
})
ws('use-confirmed').addEventListener('click', () => updateSources({ useConfirmedSample: true }, true))
ws('payout-provider').addEventListener('change', () => {
  ws('payout-options').hidden = true
  ws('payout-list').dataset.snapshot = ''
  ws('payout-note').textContent = ''
  const payment = payments.find(item => item.caseId === selected)
  if (payment) paintDetail(payment)
})
ws('square-sample').addEventListener('click', () => updateSources({ useSquareSample: true }))
ws('fetch-payouts').addEventListener('click', async () => {
  const id = selected
  const provider = ws('payout-provider').value
  const name = payoutProviderNames[provider]
  const visible = () => selected === id && ws('payout-provider').value === provider
  ws('fetch-payouts').disabled = true
  ws('payout-options').hidden = true
  feedback('update-error')
  ws('payout-note').textContent = `Reading ${name} Sandbox payouts…`
  try {
    const snapshot = await providerGet(`/workspace/${provider}-payouts.json`)
    if (!visible()) return
    ws('payout-list').replaceChildren(...snapshot.payouts.map(payout => {
      const option = element('option', `${money(payout.amount)} · ${payout.arrival_date ?? 'No ETA'} · ${payout.status.replace('_', ' ')} · …${payout.id.slice(-6)}`)
      option.value = payout.id
      return option
    }))
    ws('payout-list').dataset.snapshot = snapshot.snapshotId
    ws('payout-note').textContent = `${name} Sandbox · fetched ${at(snapshot.retrievedAt)}. ${payoutHistoryScope(snapshot.coverage)}`
    ws('payout-options').hidden = false
  } catch (error) {
    if (visible()) ws('payout-note').textContent = error.message
  } finally {
    ws('fetch-payouts').disabled = false
  }
})
ws('save-payout').addEventListener('click', () => updateSources({
  payoutId: ws('payout-list').value, payoutProvider: ws('payout-provider').value,
  payoutSnapshotId: ws('payout-list').dataset.snapshot,
}))
ws('copy-payment').addEventListener('click', async () => {
  const payment = payments.find(item => item.caseId === selected)
  if (!payment?.result?.due || payment.result.payableCents == null) return
  const summary = `${ws('payment-draft').textContent}\nSource: ${payment.files.invoiceName}\nReview beneficiary details before entering the draft in your payment provider.`
  try {
    await navigator.clipboard.writeText(summary)
    if (payment.caseId === selected) ws('copy-payment').textContent = 'Copied'
  } catch {
    feedback('message', 'Copy the payment details directly from the card.', true)
  }
})
async function checkWise(example = false) {
  const id = selected
  ws('fetch-wise').disabled = ws('wise-example').disabled = true
  ws('wise-result').hidden = true
  ws('wise-note').textContent = example ? 'Opening a synthetic example…' : 'Reading Wise Sandbox transfer…'
  try {
    const query = example ? 'example=1' : `id=${encodeURIComponent(ws('wise-id').value)}`
    const transfer = await providerGet(`/workspace/wise-transfer.json?${query}`)
    if (selected !== id) return
    const statuses = {
      incoming_payment_waiting: 'Waiting for funding', incoming_payment_initiated: 'Funding initiated',
      processing: 'Processing', funds_converted: 'Funds converted', outgoing_payment_sent: 'Sent to recipient bank',
      cancelled: 'Cancelled', funds_refunded: 'Refunded', bounced_back: 'Returned by recipient bank',
    }
    ws('wise-result').replaceChildren(...[
      ['Transfer', String(transfer.id)],
      ['Status reported', statuses[transfer.status] ?? transfer.status.replaceAll('_', ' ')],
      ['Recipient amount', money(transfer.targetCents)],
      ['Transfer issue', transfer.hasActiveIssues ? 'Reported by Wise' : 'None reported'],
    ].map(([name, value]) => {
      const row = element('div')
      row.append(element('dt', name), element('dd', value))
      return row
    }))
    const payable = payments.find(item => item.caseId === id)?.result?.payableCents
    const amountNote = payable == null ? '' : transfer.targetCents === payable ? ' Amount matches the invoice.' : ' Amount differs from the invoice.'
    ws('wise-note').textContent = `${example ? 'Synthetic Wise example' : `Wise Sandbox · fetched ${at(transfer.retrievedAt)}`}.${amountNote} Check the recipient separately.`
    ws('wise-result').hidden = false
  } catch (error) {
    if (selected === id) ws('wise-note').textContent = error.message
  } finally {
    ws('fetch-wise').disabled = ws('wise-example').disabled = false
  }
}
ws('wise').addEventListener('submit', event => { event.preventDefault(); void checkWise() })
ws('wise-example').addEventListener('click', () => checkWise(true))
ws('run').addEventListener('click', () => openDesk(true))
ws('replay').addEventListener('click', () => openDesk(false))
document.addEventListener('workspace:run-state', event => { running = event.detail; toggleRun() })
document.addEventListener('workspace:assessment', event => {
  void refresh(event.detail).catch(error => feedback('message', error.message, true))
})
function openUpload() {
  fields.timezone.value = preferences.timezone
  fields.dateOrder.value = preferences.dateOrder
  uploadDialog.showModal()
}
ws('import').addEventListener('click', openUpload)
ws('first-upload').addEventListener('click', openUpload)
ws('open-settings').addEventListener('click', () => {
  for (const [name, value] of Object.entries(preferences)) settings.elements[name].value = value
  settingsDialog.showModal()
})
settings.addEventListener('submit', event => {
  event.preventDefault()
  const next = Object.fromEntries(new FormData(settings))
  try { localStorage.setItem(settingsKey, JSON.stringify(next)) }
  catch { return feedback('settings-error', 'This browser does not allow saving preferences. Enable local storage and try again.', true) }
  preferences = next
  feedback('settings-error')
  setView(preferences.view)
  settingsDialog.close()
})
ws('view-invoice').addEventListener('click', () => {
  const payment = payments.find(item => item.caseId === selected)
  if (payment?.files) openDocument(payment, 'invoice')
})
ws('check').addEventListener('submit', async event => {
  event.preventDefault()
  if (checking || running || updating || !selected) return
  const caseId = selected
  const fields = event.currentTarget.elements
  checking = true
  toggleRun()
  feedback('check-error')
  try {
    const response = await fetch(`/workspace/case/${encodeURIComponent(caseId)}/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-demo-session': sessionHeader },
      body: JSON.stringify({ amount: fields.amount.value, dueDate: fields.dueDate.value, dueTime: fields.dueTime.value }),
    })
    if (!response.ok) throw new Error(await response.text())
    const result = await response.json()
    if (selected === caseId) {
      ws('local').open = false
      day = result.due.slice(0, 10)
      month = day.slice(0, 7)
      all = false
    }
    await refresh()
    feedback('message', 'Coverage check saved.')
  } catch (error) {
    feedback(selected === caseId ? 'check-error' : 'message', error.message, true)
  } finally {
    checking = false
    toggleRun()
  }
})
for (const close of workspace.querySelectorAll('[data-ws-close]')) {
  close.addEventListener('click', () => close.closest('dialog').close())
}
uploadDialog.addEventListener('close', () => {
  if (uploading) return
  resetUpload()
})

function assignFile(kind, file) {
  if (kind === 'statement') fields.bookedOnly.checked = false
  importConflict = undefined
  ws('open-existing').hidden = true
  files[kind] = file
  const label = ws(`${kind}-name`)
  label.textContent = file?.name ?? (kind === 'statement' ? 'Choose or drop a CSV export' : 'Choose or drop a text PDF')
  label.closest('label').dataset.selected = Boolean(file)
}

function resetUpload() {
  upload.reset()
  assignFile('invoice', null)
  assignFile('statement', null)
  assignFile('addendum', null)
  feedback('import-error')
}

for (const kind of ['invoice', 'statement', 'addendum']) {
  const input = ws(kind)
  const drop = input.closest('label')
  input.addEventListener('change', () => {
    assignFile(kind, input.files[0] ?? null)
    feedback('import-error')
  })
  drop.addEventListener('dragover', event => { event.preventDefault(); drop.dataset.dragging = true })
  drop.addEventListener('dragleave', () => { drop.dataset.dragging = false })
  drop.addEventListener('drop', event => {
    event.preventDefault()
    drop.dataset.dragging = false
    const file = event.dataTransfer.files[0]
    if (!file) return
    input.value = ''
    assignFile(kind, file)
    feedback('import-error')
  })
}

ws('example').addEventListener('click', async () => {
  loadingExample = true
  ws('example').disabled = true
  ws('save').disabled = true
  try {
    const sample = await get('/workspace/template.json')
    if (!uploadDialog.open) return
    ws('invoice').value = ''
    ws('statement').value = ''
    ws('addendum').value = ''
    assignFile('invoice', { name: sample.invoiceName, base64: sample.invoiceBase64 })
    assignFile('statement', { name: sample.statementName, contents: sample.statement })
    assignFile('addendum', null)
    fields.supplier.value ||= 'Northstar Cartons'
    fields.title.value ||= 'Invoice NS-447'
    fields.plannedDate.value ||= '2026-11-27'
    feedback('import-error')
  } catch (error) {
    feedback('import-error', error.message, true)
  } finally {
    loadingExample = false
    ws('example').disabled = false
    ws('save').disabled = uploading
  }
})

function asBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => resolve(reader.result.split(',')[1]), { once: true })
    reader.addEventListener('error', () => reject(new Error('Could not read the invoice.')), { once: true })
    reader.readAsDataURL(file)
  })
}

upload.addEventListener('submit', async event => {
  event.preventDefault()
  if (uploading || loadingExample) return
  uploading = true
  ws('save').disabled = true
  feedback('import-error')
  try {
    const { invoice, statement, addendum } = files
    const bookedOnly = fields.bookedOnly.checked
    if (!invoice?.name.toLowerCase().endsWith('.pdf') || !statement?.name.toLowerCase().endsWith('.csv')) {
      throw new Error('Choose one PDF invoice and one CSV bank statement.')
    }
    if (addendum && !addendum.name.toLowerCase().endsWith('.pdf')) throw new Error('Choose a text PDF for the supplier addendum.')
    if (invoice.size > 512 * 1024 || addendum?.size > 512 * 1024 || statement.size > 64 * 1024) throw new Error('Use PDFs up to 512 KB each and a CSV up to 64 KB.')
    const [invoiceBase64, statementText, addendumBase64] = await Promise.all([
      invoice.base64 ?? asBase64(invoice), statement.contents ?? statement.text(), addendum ? asBase64(addendum) : undefined,
    ])
    const columns = Object.fromEntries(['date', 'amount', 'debit', 'credit', 'balance', 'status', 'payout', 'transaction']
      .map(key => [key, fields.namedItem(`column-${key}`).value.trim()]))
    const response = await fetch('/workspace/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-demo-session': sessionHeader },
      body: JSON.stringify({ format: 'pdf-csv', supplier: fields.supplier.value, supplierProfileId: fields.supplierProfileId.value, title: fields.title.value,
        plannedDate: fields.plannedDate.value, synthetic: fields.synthetic.checked, bookedOnly,
        timezone: fields.timezone.value, dateOrder: fields.dateOrder.value, columns,
        opening: { date: fields.namedItem('opening-date').value, amount: fields.namedItem('opening-amount').value },
        invoiceName: invoice.name, invoiceBase64, statementName: statement.name, statement: statementText,
        ...(addendum ? { addendumName: addendum.name, addendumBase64 } : {}) }),
    })
    if (response.status === 409) {
      importConflict = await response.json()
      feedback('import-error', importConflict.message, true)
      ws('open-existing').hidden = false
      return
    }
    if (!response.ok) throw new Error(await response.text())
    const payment = await response.json()
    uploading = false
    showImportedPayment(payment, payment.duplicate ? 'These documents are already attached. Opened the existing payment.'
      : 'Documents ready. Open the invoice and check coverage from the payment card.')
  } catch (error) {
    feedback(uploadDialog.open ? 'import-error' : 'message', error.message, true)
  } finally {
    uploading = false
    ws('save').disabled = false
  }
})

function showImportedPayment(payment, message) {
  payments = payments.filter(item => item.rootCaseId !== payment.rootCaseId)
  payments.push(payment)
  selected = payment.caseId
  filter = 'all'
  setView('agenda', false)
  all = !payment.date
  if (payment.date) {
    day = payment.date
    month = day.slice(0, 7)
  }
  paint()
  feedback('message', message)
  if (uploadDialog.open) uploadDialog.close()
  else resetUpload()
  if (matchMedia('(max-width: 820px)').matches) ws('detail').scrollIntoView({ block: 'start' })
}

ws('open-existing').addEventListener('click', () => {
  if (!importConflict) return
  const { payment, source, message } = importConflict
  showImportedPayment(payment, message)
  if (source === 'statement') {
    ws('statement-update').open = true
    ws('statement-title').focus()
  }
})

const sharedForm = ws('shared-form')
const deadlineForm = ws('deadline-form')
const planExamples = new Set(['gocardless-booked', 'shared-cash-equipment'])
const supplierForm = ws('supplier-reply')
const liveSupplierReview = workspace.dataset.live === 'true' && !judgeSample
const replySamples = { 'shared-cash-equipment': 'cedar', 'gocardless-booked': 'alder' }

function paintCedarImpact(payment) {
  const impact = cedarImpact
  const panel = ws('cedar-impact')
  panel.hidden = impact?.caseId !== payment.caseId
  if (panel.hidden) return
  ws('cedar-impact-state').textContent = impact.applied
    ? 'Supplier agreement applied. The calendar has been recalculated.'
    : 'Proposed change. The calendar keeps the current deadline until Cedar agrees.'
  ws('cedar-before-label').textContent = `${impact.applied ? 'Before' : 'Current'} · ${impact.originalDue.slice(11, 16)}`
  ws('cedar-after-label').textContent = `${impact.applied ? 'After' : 'If agreed'} · ${impact.proposedDue.slice(11, 16)}`
  ws('cedar-before').textContent = money(impact.beforeGapCents)
  ws('cedar-after').textContent = money(impact.afterGapCents)
  ws('cedar-impact-credit').textContent = `${money(impact.credit.amountCents)} booked by the new deadline.`
  putPlanProof('cedar-impact-proof', impact, impact.credit.id)
  ws('cedar-open-replies').textContent = impact.applied ? 'View supplier replies' : 'Open supplier replies'
}

ws('cedar-open-replies').addEventListener('click', () => {
  ws('supplier-review').open = true
  ws('supplier-review-state').focus()
})

function paintSupplierReview(payment, changed) {
  const proposal = payment.deadlineNegotiation
  const panel = ws('supplier-review')
  const sample = replySamples[payment.sampleKey]
  const canReadReply = liveSupplierReview || Boolean(sample)
  panel.hidden = !proposal || !payment.result?.due || (!canReadReply && !payment.supplierHistory?.length)
  if (panel.hidden) return
  const replies = payment.deadlineReplies
  const latest = replies.at(-1)
  const agreed = replies.some(reply => reply.outcome === 'accepted')
  ws('supplier-draft').hidden = agreed
  supplierForm.hidden = agreed || !canReadReply
  ws('supplier-cutoff').hidden = !liveSupplierReview
  supplierForm.elements.dueDate.required = liveSupplierReview
  supplierForm.elements.dueTime.required = liveSupplierReview
  ws('supplier-tentative').parentElement.hidden = !sample
  ws('supplier-save').textContent = liveSupplierReview ? 'Review with two agents' : 'Record reply'
  ws('supplier-review-state').textContent = agreed
    ? `Supplier agreed. Payment due ${at(payment.result.due)}.`
    : latest?.outcome === 'verified' ? `Explicit agreement found for ${at(latest.proposedDue)}. Review the evidence before applying.`
    : latest ? `Reply saved. The current deadline is still ${at(payment.result.due)}.`
    : `Invoice ${proposal.invoice} · Current deadline ${at(payment.result.due)} · Proposed ${at(proposal.proposedDue)}`
  if (changed) {
    panel.open = Boolean(latest)
    supplierForm.reset()
    supplierForm.elements.dueDate.value = (latest?.proposedDue ?? proposal.proposedDue).slice(0, 10)
    supplierForm.elements.dueTime.value = (latest?.proposedDue ?? proposal.proposedDue).slice(11, 16)
    feedback('supplier-error')
    feedback('supplier-apply-error')
    ws('supplier-subject').textContent = `Invoice ${proposal.invoice} — payment deadline`
    ws('supplier-message').value = proposal.draft
    ws('supplier-copy-status').textContent = ''
  }
  const finding = latest?.finding
  ws('supplier-finding').hidden = !finding
  ws('supplier-apply').hidden = latest?.outcome !== 'verified'
  if (finding) {
    ws('supplier-finding-note').textContent = finding.reason
    ws('supplier-finding-quote').textContent = finding.quote ?? ''
    ws('supplier-finding-quote').hidden = !finding.quote
    const historyLabel = finding.memoryCount === 1 ? 'reply' : 'replies'
    ws('supplier-finding-proof').textContent = `Requests overlapped ${(finding.requestOverlapMs / 1000).toFixed(2)} s · ${finding.memoryCount} earlier ${historyLabel} from this supplier · Bank evidence through ${at(finding.observedThrough)}`
    ws('supplier-bank').onclick = () => openDocument(payment, 'statement', finding.bankId)
  }
  const memory = payment.supplierHistory ?? replies
  const history = ws('supplier-history')
  history.hidden = memory.length === 0
  history.replaceChildren(...memory.slice().reverse().map(reply => {
    const item = element('li')
    const accepted = reply.outcome === 'accepted'
    const label = accepted ? 'Deadline confirmed' : reply.outcome === 'verified' ? 'Agreement awaiting review' : 'Reply did not confirm the new time'
    item.append(element('strong', `${reply.invoice} · ${label}`),
      element('p', accepted ? `${at(reply.priorDue)} → ${at(reply.proposedDue)}` : `Deadline kept · ${at(reply.priorDue)}`),
      element('blockquote', reply.text))
    return item
  }))
}

ws('supplier-copy').addEventListener('click', async () => {
  const status = ws('supplier-copy-status')
  try {
    await navigator.clipboard.writeText(ws('supplier-subject').textContent + '\n\n' + ws('supplier-message').value)
    status.textContent = 'Draft copied.'
  } catch { status.textContent = 'Select the draft text to copy it.' }
})
supplierForm.elements.text.addEventListener('input', () => { supplierForm.elements.confirmedSource.checked = false })
for (const [id, sample] of [['supplier-tentative', 'proposal'], ['supplier-approval', 'approval']]) {
  ws(id).addEventListener('click', async () => {
    const caseId = selected
    const key = replySamples[payments.find(item => item.caseId === caseId)?.sampleKey]
    if (!key) return
    try {
      const examples = await get(`/workspace/${key}-replies.json`)
      if (selected !== caseId) return
      supplierForm.elements.text.value = examples[sample]
      supplierForm.elements.confirmedSource.checked = true
      supplierForm.elements.text.focus()
    } catch (error) { feedback('supplier-error', error.message, true) }
  })
}
supplierForm.addEventListener('submit', async event => {
  event.preventDefault()
  await submitSupplierReply({ text: supplierForm.elements.text.value,
    confirmedSource: supplierForm.elements.confirmedSource.checked, mode: judgeSample ? 'sample' : liveSupplierReview ? 'agents' : 'local',
    dueDate: supplierForm.elements.dueDate.value, dueTime: supplierForm.elements.dueTime.value })
})
ws('supplier-apply').addEventListener('click', () => submitSupplierReply({ apply: true, confirmedSource: true }))

async function submitSupplierReply(payload) {
  if (!selected || updating || checking || running) return
  const caseId = selected
  updating = true
  ws('supplier-save').disabled = true
  ws('supplier-apply').disabled = true
  toggleRun()
  const alert = payload.apply ? 'supplier-apply-error' : 'supplier-error'
  feedback(alert)
  if (payload.mode === 'agents') ws('supplier-review-state').textContent = 'Supplier and bank reviewers are checking the reply.'
  try {
    const { payment } = await post(`/workspace/case/${encodeURIComponent(caseId)}/supplier-reply`, payload)
    if (selected === caseId) {
      selected = payment.caseId
      filter = 'all'
    }
    await refresh(payment.caseId)
    if (selected === payment.caseId) {
      ws('supplier-review').open = true
      supplierForm.elements.text.value = ''
      supplierForm.elements.confirmedSource.checked = false
      ws('supplier-review-state').focus()
    }
  } catch (error) {
    if (selected === caseId) paintSupplierReview(payments.find(item => item.caseId === caseId), false)
    feedback(selected === caseId ? alert : 'message', error.message, true)
  }
  finally {
    updating = false
    ws('supplier-save').disabled = false
    ws('supplier-apply').disabled = false
    toggleRun()
  }
}

function planSelectionKey(caseIds) {
  return JSON.stringify(caseIds.map(caseId => {
    const payment = payments.find(item => item.caseId === caseId)
    return payment && [caseId, payment.result?.due, payment.result?.dateOnly, payment.result?.payableCents, payment.asOf]
  }))
}

function paintPlanOverview() {
  if (activePlan && activePlan.key !== planSelectionKey(activePlan.caseIds)) activePlan = undefined
  outlook = activePlan ?? calendarPlans.find(plan => plan.result.firstShortfall) ?? firstIndividualPlan
  const unconfirmed = accountCandidates.filter(ids => !activePlan || ids.some(id => !activePlan.caseIds.includes(id)))
  ws('account-candidates').hidden = !unconfirmed.length
  ws('account-candidates').replaceChildren(...unconfirmed.map(caseIds => {
    const row = element('div')
    const names = caseIds.map(id => payments.find(payment => payment.caseId === id)?.supplier).filter(Boolean)
    row.append(element('p', `${names.join(' and ')} share the same statement evidence.`))
    const button = element('button', 'Confirm these unpaid bills use one account')
    button.type = 'button'
    button.className = 'ws-button'
    button.addEventListener('click', async () => {
      const key = planSelectionKey(caseIds)
      button.disabled = true
      feedback('account-error')
      try {
        const result = await post('/workspace/shared-cash', { caseIds, sameAccount: true })
        if (key === planSelectionKey(caseIds)) {
          activePlan = { key, caseIds, result }
          paint()
          ws('plan-heading').focus()
        }
      } catch (error) { feedback('account-error', error.message, true) }
      finally { button.disabled = false }
    })
    row.append(button)
    return row
  }))
  ws('plan-overview').hidden = !outlook
  if (!outlook) return
  const { result, caseIds } = outlook
  const first = result.firstShortfall
  const suggestion = result.suggestion
  const names = caseIds.map(id => payments.find(payment => payment.caseId === id)?.supplier).filter(Boolean)
  ws('plan-heading').textContent = first ? `${money(first.gapCents)} first shortfall` : 'No shortfall found in this plan'
  ws('plan-first').textContent = `${first ? `${planCutoff(first)} · ` : ''}${names.join(' + ')}${caseIds.length > 1 ? ' combined' : ''}. Bank evidence through ${at(result.observedThrough)}.`
  ws('gap-day').hidden = !first
  ws('suggestion').hidden = !suggestion
  ws('review-suggestion').hidden = !suggestion || caseIds.length < 2
  if (suggestion) {
    const supplier = payments.find(item => item.caseId === suggestion.caseId)?.supplier
    const timing = suggestion.proposedDue.slice(0, 10) === suggestion.originalDue.slice(0, 10)
      ? `${suggestion.proposedDue.slice(11, 16)} that day` : at(suggestion.proposedDue)
    ws('suggestion-title').textContent = `Move ${supplier} to ${timing}`
    ws('suggestion-value').textContent = money(suggestion.gapCents)
    ws('suggestion-credit').textContent = `${money(suggestion.credit.amountCents)} booked at ${at(suggestion.credit.bookedAt)}.`
  }
  ws('no-suggestion').hidden = Boolean(suggestion) || !first
  putPlanProof('calendar-proof', result)
  putPlanProof('suggestion-proof', suggestion, suggestion?.credit.id)
  ws('plan-scenario').hidden = !result.scenario
  ws('plan-scenario').textContent = result.scenario ? `Compared deadline. ${firstShortfallText(result.scenario)}` : ''
}

function firstShortfallText(result) {
  const first = result.firstShortfall
  return first ? `First shortfall · ${money(first.gapCents)} at ${planCutoff(first)}`
    : 'No shortfall on the available bank evidence'
}

function planCutoff(item) {
  return `${at(item.due)}${item.assumedDayStart ? ' (day start assumed)' : ''}`
}

function putPlanProof(id, result, creditId) {
  const proof = ws(id)
  proof.replaceChildren()
  const bankId = creditId ?? (result?.firstShortfall ?? result?.checkpoints.at(-1))?.bankId
  if (!bankId) return
  const label = bankId === 'BANK-OPENING' ? 'Open opening balance' : `Open ${creditId ? 'credit' : 'bank'} row ${bankId.replace('CSV-R', '')}`
  const button = element('button', label)
  button.type = 'button'
  button.className = 'ws-button ws-button-link'
  button.addEventListener('click', () => openDocument({ caseId: result.bankCaseId }, 'statement', bankId))
  proof.append(button)
}

function updateProposedFields() {
  const bill = payments.find(item => item.caseId === deadlineForm.elements.caseId.value)
  const due = bill?.result?.due
  ws('deadline-original').textContent = due ? `Current payment deadline · ${planCutoff({ due, assumedDayStart: bill.result.dateOnly })}.` : ''
  deadlineForm.elements.dueDate.value = due?.slice(0, 10) ?? ''
  deadlineForm.elements.dueTime.value = bill?.result?.dateOnly ? '' : due?.slice(11, 16) ?? ''
}

function paintScenario(result) {
  const trial = result.scenario
  ws('deadline-result').hidden = !trial
  if (!trial) return
  const shift = result.firstShortfall && trial.firstShortfall &&
    Date.parse(result.firstShortfall.due) !== Date.parse(trial.firstShortfall.due)
  ws('deadline-heading').textContent = firstShortfallText(trial)
  ws('deadline-summary').textContent = `Largest shortfall ${money(result.gapCents)} → ${money(trial.gapCents)}.${shift ? ' The first shortfall moves to a different deadline.' : ''}`
  ws('deadline-observed').textContent = trial.checkpoints.some(item => item.observedBeforeCutoff)
    ? `Bank evidence through ${at(trial.observedThrough)}. Later movements are outside this statement.`
    : `Bank evidence through ${at(trial.observedThrough)}.`
  putPlanProof('deadline-proof', trial)
}

function paintSharedResult(plan) {
  const { result, caseIds } = plan
  ws('shared-result-heading').textContent = firstShortfallText(result)
  ws('shared-observed').textContent = `Bank evidence through ${at(result.observedThrough)}.`
  ws('shared-checkpoints').replaceChildren(...result.checkpoints.map(item => element('li',
    `${planCutoff(item)} · ${money(item.payableCents)} due in total · ${money(item.cashCents)} bank cash · ${money(item.gapCents)} shortfall${item.observedBeforeCutoff ? ' · statement ends earlier' : ''}`)))
  putPlanProof('shared-proof', result)
  ws('shared-result').hidden = false
  ws('deadline').hidden = false
  deadlineForm.elements.caseId.replaceChildren(...caseIds.map(caseId => {
    const bill = payments.find(item => item.caseId === caseId)
    const option = element('option', bill.supplier)
    option.value = caseId
    return option
  }))
  if (result.scenario) deadlineForm.elements.caseId.value = result.scenario.caseId
  updateProposedFields()
  if (plan.proposal) {
    deadlineForm.elements.dueDate.value = plan.proposal.dueDate
    deadlineForm.elements.dueTime.value = plan.proposal.dueTime
  }
  paintScenario(result)
}

function clearSharedResult() {
  ws('shared-result').hidden = true
  ws('deadline').hidden = true
  ws('deadline').open = false
  feedback('shared-error')
  feedback('deadline-error')
}

function openPaymentPlan() {
  sharedForm.reset()
  clearSharedResult()
  const candidates = payments.filter(item => item.files && canRecheck(item.result))
    .sort((left, right) => Date.parse(left.result.due) - Date.parse(right.result.due) || left.supplier.localeCompare(right.supplier))
  const content = candidates.map(item => {
    const label = element('label')
    const checkbox = element('input')
    checkbox.type = 'checkbox'
    checkbox.name = 'caseIds'
    checkbox.value = item.caseId
    checkbox.checked = activePlan?.caseIds.includes(item.caseId) ?? false
    label.className = 'ws-consent'
    label.append(checkbox, element('span', `${item.supplier} · ${money(item.result.payableCents)} · ${item.result.due.slice(0, 10)}`))
    return label
  })
  ws('plan-example').hidden = candidates.filter(item => planExamples.has(item.sampleKey)).length !== 2
  ws('shared-bills').replaceChildren(...(content.length ? content : [element('p', 'Check at least two bills in the calendar first.')]))
  if (activePlan) {
    sharedForm.elements.sameAccount.checked = true
    paintSharedResult(activePlan)
    ws('deadline').open = Boolean(activePlan.result.scenario)
  }
  ws('shared-dialog').showModal()
}

ws('shared-open').addEventListener('click', openPaymentPlan)
ws('gap-day').addEventListener('click', () => {
  const due = outlook?.result.firstShortfall?.due
  if (!due) return
  day = due.slice(0, 10)
  month = day.slice(0, 7)
  all = false
  filter = 'all'
  setView('calendar', false)
  paint(day)
})
ws('review-suggestion').addEventListener('click', () => {
  const { caseIds, result } = outlook
  const trial = result.suggestion
  const { proposedDue, caseId } = trial
  activePlan = { caseIds, key: planSelectionKey(caseIds), result: { ...result, scenario: trial },
    proposal: { caseId, dueDate: proposedDue.slice(0, 10), dueTime: proposedDue.slice(11, 16) } }
  paintPlanOverview()
  openPaymentPlan()
})

ws('plan-example').addEventListener('click', () => {
  clearSharedResult()
  const exampleIds = new Set(payments.filter(item => planExamples.has(item.sampleKey)).map(item => item.caseId))
  for (const checkbox of sharedForm.querySelectorAll('[name="caseIds"]')) checkbox.checked = exampleIds.has(checkbox.value)
  sharedForm.elements.sameAccount.checked = true
  sharedForm.requestSubmit()
})
sharedForm.addEventListener('change', clearSharedResult)

sharedForm.addEventListener('submit', async event => {
  event.preventDefault()
  const form = new FormData(sharedForm)
  const caseIds = form.getAll('caseIds')
  clearSharedResult()
  ws('shared-submit').disabled = true
  try {
    const result = await post('/workspace/shared-cash', { caseIds, sameAccount: form.has('sameAccount') })
    const current = new FormData(sharedForm)
    if (!current.has('sameAccount') || JSON.stringify(current.getAll('caseIds')) !== JSON.stringify(caseIds)) {
      throw new Error('Selection changed. Check the selected bills again.')
    }
    activePlan = { caseIds, key: planSelectionKey(caseIds), result }
    paintSharedResult(activePlan)
    paint()
  } catch (error) {
    feedback('shared-error', error.message, true)
  } finally {
    ws('shared-submit').disabled = false
  }
})

deadlineForm.elements.caseId.addEventListener('change', updateProposedFields)
deadlineForm.addEventListener('change', () => {
  ws('deadline-result').hidden = true
  feedback('deadline-error')
})
deadlineForm.addEventListener('submit', async event => {
  event.preventDefault()
  const plan = activePlan
  if (!plan || ws('shared-result').hidden) return
  const scenario = Object.fromEntries(new FormData(deadlineForm))
  ws('deadline-submit').disabled = true
  ws('deadline-result').hidden = true
  feedback('deadline-error')
  try {
    const result = await post('/workspace/shared-cash', { caseIds: plan.caseIds, sameAccount: true, scenario })
    if (activePlan !== plan || ws('shared-result').hidden ||
      JSON.stringify(Object.fromEntries(new FormData(deadlineForm))) !== JSON.stringify(scenario)) return
    activePlan = { ...plan, result, proposal: scenario }
    paintScenario(result)
    paint()
  } catch (error) {
    feedback('deadline-error', error.message, true)
  } finally {
    ws('deadline-submit').disabled = false
  }
})

setView(view, false)
const loadingPayments = refresh().catch(error => feedback('message', error.message || 'Could not load the payment calendar.', true))
if (judgeSample) void loadingPayments.then(async () => {
  if (!cedarImpact) {
    await post('/workspace/samples', {})
    await refresh()
  }
  const cedar = payments.find(payment => payment.caseId === cedarImpact?.caseId)
  if (!cedar?.date) throw new Error('The Cedar sample is unavailable with the current workspace data.')
  selected = cedar.caseId
  day = cedar.date
  month = day.slice(0, 7)
  all = false
  filter = 'all'
  setView('calendar')
}).catch(error => feedback('message', error.message, true))
mountReviewQueue({ ws, element, get, post, feedback, liveConfigured: workspace.dataset.live === 'true',
  getPayments: async () => { await loadingPayments; return payments },
  async loadSamples() { await post('/workspace/samples', {}); await refresh(); return payments },
  refreshPayments: refresh,
  async openPayment(caseId) {
    await refresh()
    const payment = payments.find(item => item.caseId === caseId)
    if (!payment) throw new Error('This result has a newer version. Open its current payment from the calendar.')
    selected = caseId
    filter = 'all'
    if (payment.date) {
      day = payment.date
      month = day.slice(0, 7)
    }
    paint()
    ws('supplier-review').open = true
    ws('supplier-review-state').focus()
  },
})
