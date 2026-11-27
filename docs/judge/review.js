const $ = id => document.getElementById(id)
const currency = new Intl.NumberFormat('en-IE', {
  style: 'currency', currency: 'EUR', minimumFractionDigits: 0,
})
const euro = cents => currency.format(cents / 100)
const elapsed = ms => (ms / 1000).toFixed(3) + ' s'
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
})
const calendarDay = timestamp => dateFormat.format(new Date(timestamp.slice(0, 10) + 'T12:00:00Z'))

function write(element, value) {
  if (element.textContent !== value) element.textContent = value
}

export function mountSourceReview(northstar, source) {
  const slider = $('review-position')
  const controls = ['review-parallel', 'review-question', 'review-outcome']
  const versions = ['pending', 'booked']
  let run
  let animation
  let row

  function stop() {
    cancelAnimationFrame(animation)
    animation = undefined
    write($('review-play'), 'Play agent review')
  }

  function draw(position) {
    const ms = Math.min(position, run.result.elapsedMs)
    const done = ms >= run.bankAtMs
    const asked = ms >= run.question.atMs
    const invoiceReady = ms >= run.invoiceAtMs
    const active = (role, stage) => run.attempts.some(attempt =>
      attempt.role === role && attempt.stage === stage && attempt.startMs <= ms && ms < attempt.endMs)
    const supplierActive = active('commitments', 'initial')
    const bankActive = active('receipts', 'initial') || active('receipts', 'verification')
    const bankRead = run.attempts.some(attempt =>
      attempt.role === 'receipts' && attempt.stage === 'initial' && attempt.endMs <= ms)
    $('review-supplier').dataset.active = supplierActive
    $('review-bank').dataset.active = bankActive
    write($('supplier-work'), invoiceReady ? 'Invoice amount and deadline checked.'
      : supplierActive ? 'Reading the supplier PDF for amount and deadline.' : 'Waiting for the invoice review to start.')
    write($('bank-work'), done ? run.result.booked ? 'Matched the booked credit by amount and reference.' : 'The cited row is pending.'
      : asked ? 'Checking the payout against the invoice cutoff.'
      : bankRead ? 'Initial bank review complete. Waiting for the invoice cutoff.'
      : bankActive ? 'Reading the bank CSV and payout record.' : 'Waiting for the bank review to start.')
    const amount = euro(run.question.amountCents)
    write($('review-question-text'), asked ? `Supplier asks · Was the ${amount} payout booked by the start of ${calendarDay(run.result.due)}?`
      : 'The supplier agent checks the invoice while the bank agent reads the statement.')
    $('review-answer').hidden = !done
    if (done) write($('review-answer'),
      `Bank answer · ${run.bankRowId} ${run.result.booked ? 'confirms the booked credit' : 'shows the credit is still pending'}.`)
    $('invoice-overlays').hidden = !invoiceReady
    $('invoice-citations').hidden = !invoiceReady
    row.dataset.cited = done
    write($('review-bank-note'), done ? run.bankFinding
      : asked ? 'The bank reviewer is matching the amount and payout reference to the statement.'
      : 'The original row order is preserved.')
    $('review-verdict').hidden = !done
    slider.value = Math.round(ms)
    slider.setAttribute('aria-valuetext', elapsed(ms))
    write($('review-clock'), `${elapsed(ms)} / ${elapsed(run.result.elapsedMs)} · ${elapsed(run.result.overlapMs)} overlap`)
    const chapter = done ? 2 : asked ? 1 : 0
    controls.forEach((id, index) => $(id).setAttribute('aria-pressed', String(index === chapter)))
  }

  function select(key) {
    stop()
    run = northstar.runs.find(item => item.key === key)
    for (const version of versions) $(`review-${version}`).setAttribute('aria-pressed', String(version === key))
    $('review-pdf-link').href = source + encodeURIComponent(northstar.invoice)
    $('review-csv-link').href = source + encodeURIComponent(run.statement)
    $('invoice-overlays').replaceChildren()
    $('invoice-citations').replaceChildren()
    for (const { label, text, box } of run.invoiceMarks) {
      const overlay = document.createElement('span')
      overlay.className = 'invoice-highlight'
      for (const [property, fraction] of Object.entries(box)) overlay.style[property] = `${fraction * 100}%`
      $('invoice-overlays').append(overlay)
      const citation = document.createElement('li')
      const mark = document.createElement('mark')
      mark.textContent = text
      citation.append(`${label} · `, mark)
      $('invoice-citations').append(citation)
    }
    $('review-bank-rows').replaceChildren(...run.rows.map(sourceRow => {
      const { id, date, description, amount, currency, status } = sourceRow
      const element = document.createElement('tr')
      for (const value of [id, `${date} · ${description}`, `${amount} ${currency}`, status]) {
        const cell = document.createElement('td')
        cell.textContent = value
        element.append(cell)
      }
      if (id === run.bankRowId) row = element
      return element
    }))
    slider.max = Math.ceil(run.result.elapsedMs)
    write($('review-payable'), euro(run.result.payableCents))
    write($('review-cash'), euro(run.result.cashCents))
    write($('review-gap'), euro(run.result.gapCents))
    draw(run.result.elapsedMs)
  }

  const jump = time => { stop(); draw(time) }
  for (const version of versions) $(`review-${version}`).addEventListener('click', () => select(version))
  $('review-parallel').addEventListener('click', () => {
    const start = Math.max(...run.attempts.filter(attempt => attempt.stage === 'initial').map(attempt => attempt.startMs))
    jump(start + Math.min(100, run.result.overlapMs / 2))
  })
  $('review-question').addEventListener('click', () => {
    const followup = run.attempts.find(attempt => attempt.stage === 'verification')
    jump(followup ? followup.startMs + Math.min(50, (followup.endMs - followup.startMs) / 2) : run.question.atMs)
  })
  $('review-outcome').addEventListener('click', () => jump(run.result.elapsedMs))
  slider.addEventListener('input', () => jump(Number(slider.value)))
  $('review-play').addEventListener('click', () => {
    if (animation !== undefined) { stop(); return }
    const start = performance.now()
    write($('review-play'), 'Pause agent review')
    const tick = now => {
      const ms = (now - start) * 0.65
      draw(ms)
      if (ms < run.result.elapsedMs) animation = requestAnimationFrame(tick)
      else stop()
    }
    animation = requestAnimationFrame(tick)
  })
  select('pending')
}
