import { mountSourceReview } from './review.js'

const $ = id => document.getElementById(id)
const money = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 0 })
const euro = cents => money.format(cents / 100)
const time = timestamp => timestamp.slice(11, 16) + ' CET'
const seconds = ms => (ms / 1000).toFixed(2) + ' s'
const source = 'https://github.com/KachkoBart/payout-gap-check/blob/main/cases/product-samples/'

function node(tag, text) {
  const element = document.createElement(tag)
  if (text !== undefined) element.textContent = text
  return element
}

function mountDecision({ plan, proposal, replies }) {
  const { before, after, bills, credit } = plan
  const replyButtons = []
  let chosen = null
  let applied = false
  $('invoice-ref').textContent = proposal.invoice
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(`${after.due.slice(0, 10)}T12:00:00Z`))
  $('statement').href = source + encodeURIComponent(credit.statement)
  for (const [label, value] of [['Source row', credit.id], ['Booked at', time(credit.bookedAt)],
    ['Amount', euro(credit.amountCents)], ['Status', 'Booked']]) {
    const row = node('div')
    row.append(node('dt', label), node('dd', value))
    $('bank-record').append(row)
  }
  $('open-credit').addEventListener('click', () => $('bank').showModal())

  function paint() {
    const result = applied ? after : before
    $('gap').textContent = euro(result.gapCents)
    $('deadline').textContent = time(result.due)
    $('move-title').textContent = applied ? 'Confirmed deadline' : 'Suggested deadline'
    const move = applied ? "Cedar's invoice is now due at" : 'Move Cedar to'
    $('suggestion').textContent = `${move} ${time(after.due)} on ${date}. A booked ${euro(credit.amountCents)} credit reduces the shortfall to ${euro(after.gapCents)}.`
    $('decision').textContent = applied ? 'Agreement applied. The calendar has been recalculated.'
      : chosen?.applies ? 'Cedar confirmed the new time. Apply it to update the calendar.'
      : chosen ? 'This reply leaves the original deadline and shortfall in place.'
      : 'Both invoices are due before the booked credit arrives.'
    $('reply').hidden = !chosen
    $('reply').textContent = chosen?.text ?? ''
    $('apply').hidden = applied || !chosen?.applies
    for (const [index, button] of replyButtons.entries()) {
      button.disabled = applied
      button.setAttribute('aria-pressed', String(chosen === replies[index]))
    }
    $('bills').replaceChildren(...bills.map(bill => {
      const row = node('tr')
      const description = node('td', bill.supplier)
      const documentLink = node('a', 'Open invoice PDF')
      documentLink.href = source + encodeURIComponent(bill.invoice)
      documentLink.target = '_blank'
      documentLink.rel = 'noopener noreferrer'
      const caption = node('small')
      caption.append(documentLink)
      description.append(caption)
      const deadline = applied && bill.suggested ? after.due : bill.due
      row.append(description, node('td', time(deadline)), node('td', euro(bill.payableCents)))
      return row
    }))
  }

  for (const reply of replies) {
    const button = node('button', `Try ${reply.label.toLowerCase()}`)
    button.type = 'button'
    button.className = 'secondary'
    button.addEventListener('click', () => { chosen = reply; paint() })
    replyButtons.push(button)
    $('reply-actions').append(button)
  }
  $('prepare').addEventListener('click', () => {
    $('conversation').hidden = false
    $('prepare').textContent = 'Edit supplier draft'
    $('draft').focus()
  })
  $('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('draft').value)
      $('copy-status').textContent = 'Draft copied.'
    } catch {
      $('draft').select()
      $('copy-status').textContent = 'Draft selected for copying.'
    }
  })
  $('apply').addEventListener('click', () => {
    if (chosen?.applies) {
      applied = true
      paint()
      $('reset').focus()
    }
  })
  $('reset').addEventListener('click', () => {
    chosen = null
    applied = false
    $('draft').value = proposal.draft
    $('copy-status').textContent = ''
    paint()
  })
  $('draft').value = proposal.draft
  paint()
}

function mountReplay({ replay, comparison }) {
  for (const run of comparison) {
    const card = node('div')
    card.append(node('span', run.mode === 'one-pair' ? 'One pair' : 'Adaptive queue'),
      node('strong', seconds(run.elapsedMs)), node('small', `Peak ${run.peakAgents} agents · ${run.exact}/${replay.count} correct`))
    $('comparison').append(card)
  }
  const dots = Array.from({ length: replay.peakAgents }, () => node('li'))
  $('agent-pairs').append(...dots)
  const capacities = [...new Set(replay.timeline.map(point => point.capacity))].map(capacity => {
    const label = node('li', `${capacity} ${capacity === 1 ? 'pair' : 'pairs'} · up to ${2 * capacity} agents`)
    $('queue-capacity').append(label)
    return { capacity, label }
  })
  const tasks = replay.tasks.map(task => {
    const tile = node('li')
    const description = node('small')
    tile.append(node('strong', task.label), description)
    $('queue-tasks').append(tile)
    return { task, tile, description }
  })
  const position = $('position')
  position.max = Math.ceil(replay.elapsedMs)
  let frame

  function draw(ms) {
    const point = replay.timeline.findLast(item => item.atMs <= ms) ?? replay.timeline[0]
    $('active-agents').textContent = point.agents
    $('queue-counts').textContent = `${point.waiting} queued · ${point.running} reviewing · ${point.ready} ready · ${point.failed} failed`
    dots.forEach((dot, index) => { dot.dataset.active = String(index < point.agents) })
    for (const { capacity, label } of capacities) label.setAttribute('aria-current', capacity === point.capacity ? 'step' : 'false')
    for (const { task, tile, description } of tasks) {
      const finished = task.finishedMs !== null && task.finishedMs <= ms
      const started = task.startedMs !== null && task.startedMs <= ms
      const state = finished ? task.status : started ? 'working' : 'queued'
      if (tile.dataset.state === state) continue
      tile.dataset.state = state
      const outcome = task.outcome === 'verified' ? 'Agreement verified' : 'Deadline unchanged'
      description.textContent = state === 'ready' ? `${outcome} · ${task.bankId}`
        : state === 'working' ? 'Reply and bank review' : state === 'failed' ? 'Review failed' : 'Queued'
    }
    position.value = Math.min(position.max, Math.round(ms))
    position.setAttribute('aria-valuetext', `${seconds(ms)}, ${point.agents} agents active`)
    $('position-label').textContent = `${seconds(ms)} / ${seconds(replay.elapsedMs)}`
  }
  function stop() {
    cancelAnimationFrame(frame)
    frame = undefined
    $('play').textContent = 'Replay saved run'
  }
  function peak() {
    stop()
    draw(replay.timeline.find(point => point.agents === replay.peakAgents).atMs)
  }
  $('peak').addEventListener('click', peak)
  position.addEventListener('input', () => { stop(); draw(Number(position.value)) })
  $('play').addEventListener('click', () => {
    if (frame !== undefined) { stop(); return }
    const start = performance.now()
    $('play').textContent = 'Pause replay'
    const tick = now => {
      const ms = Math.min(replay.elapsedMs, (now - start) * 2)
      draw(ms)
      if (ms < replay.elapsedMs) frame = requestAnimationFrame(tick)
      else stop()
    }
    frame = requestAnimationFrame(tick)
  })
  peak()
}

try {
  const response = await fetch(new URL('./scenario.json?v=agent-evidence', import.meta.url))
  if (!response.ok) throw Error('The sample could not be loaded.')
  const fixture = await response.json()
  mountDecision(fixture)
  mountSourceReview(fixture.northstar, source)
  mountReplay(fixture)
  $('load-status').hidden = true
  $('demo').hidden = false
  const section = location.hash.slice(1)
  if (['cedar', 'review', 'replay'].includes(section)) requestAnimationFrame(() => $(section).scrollIntoView())
} catch {
  $('load-status').textContent = 'The sample could not be loaded. Reload or run the workspace from GitHub.'
}
