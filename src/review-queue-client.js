const endpoint = '/workspace/review-batch'
const demoEndpoint = '/workspace/review-demo'
const seconds = ms => (ms / 1000).toFixed(2) + ' s'

function mountTracePlayer(ws, prefix, label, render) {
  const button = ws(`${prefix}-play`)
  const slider = ws(`${prefix}-position`)
  const time = ws(`${prefix}-position-label`)
  let trial
  let animation
  let renderedPoint

  function pause() {
    cancelAnimationFrame(animation)
    animation = undefined
    button.textContent = label
  }

  function draw(ms) {
    const point = trial.timeline.findLast(item => item.atMs <= ms) ?? trial.timeline[0]
    if (point !== renderedPoint) {
      renderedPoint = point
      render(trial, point, ms)
    }
    slider.value = String(Math.round(ms / trial.elapsedMs * 1000))
    time.textContent = `${seconds(ms)} / ${seconds(trial.elapsedMs)}`
    slider.setAttribute('aria-valuetext', `${seconds(ms)}, ${point.agents} agents active`)
  }

  slider.addEventListener('input', () => {
    pause()
    if (trial) draw(Number(slider.value) / 1000 * trial.elapsedMs)
  })
  button.addEventListener('click', () => {
    if (!trial) return
    if (animation !== undefined) { pause(); return }
    const original = slider.value === '1000' ? 0 : Number(slider.value) / 1000 * trial.elapsedMs
    const begin = performance.now()
    const duration = Math.max(2400, Math.min(8500, trial.elapsedMs))
    button.textContent = 'Pause playback'
    const tick = now => {
      const ms = Math.min(trial.elapsedMs, original + (now - begin) * trial.elapsedMs / duration)
      draw(ms)
      if (ms < trial.elapsedMs) animation = requestAnimationFrame(tick)
      else pause()
    }
    animation = requestAnimationFrame(tick)
  })
  return { pause, peak() {
    if (!trial) return
    pause()
    const point = trial.timeline.find(item => item.agents === trial.peakAgents)
    if (point) draw(point.atMs)
  }, set(recording, atEnd = false) {
    pause()
    trial = recording
    renderedPoint = undefined
    button.disabled = !trial
    slider.disabled = !trial
    if (trial) draw(atEnd ? trial.elapsedMs : 0)
  } }
}

export function mountReviewQueue({ ws, element, get, post, feedback, liveConfigured, getPayments, loadSamples, refreshPayments, openPayment }) {
  const dialog = ws('batch-dialog')
  const form = ws('batch-form')
  const choices = ws('batch-choices')
  const results = ws('batch-results')
  const setup = ws('batch-setup')
  const submit = ws('batch-submit')
  const newBatch = ws('batch-new')
  const demoStart = ws('demo-start')
  let view = 'live'
  let fields = []
  let batch
  let dismissedBatch
  let refreshedBatch
  let polling = false
  let recording
  let pollTimer
  let demoPollTimer
  let demoRequest
  let demoBusy = false
  let replayId
  const comparisonPlayer = mountTracePlayer(ws, 'batch', 'Play recorded run', (trial, point, ms) =>
    paintProgress(ws('batch-trace'), point, trial.maxPairs, trial.peakAgents, ms >= trial.elapsedMs))
  const demoPlayer = mountTracePlayer(ws, 'demo', 'Replay this run', (trial, point, ms) => {
    paintProgress(ws('demo-trace'), point, trial.maxPairs, trial.peakAgents, ms >= trial.elapsedMs)
    paintDemoTasks(trial, ms)
  })

  function switchView(next) {
    view = next
    for (const tab of ['live', 'demo', 'replay']) {
      ws(`batch-${tab}`).hidden = next !== tab
      ws(`batch-show-${tab}`).setAttribute('aria-pressed', String(next === tab))
    }
    if (next !== 'replay') comparisonPlayer.pause()
    if (next !== 'demo') demoPlayer.pause()
  }

  async function loadChoices(withExamples = false) {
    let payments = await getPayments()
    if (withExamples && !payments.some(item => item.sampleKey === 'shared-cash-equipment' && item.deadlineNegotiation)) {
      payments = await loadSamples()
    }
    const eligible = payments.filter(payment => payment.result?.due && payment.deadlineNegotiation)
    setup.textContent = !liveConfigured ? 'Configure the Polza key to start a live review, or open Benchmark replay.'
      : eligible.length ? '' : 'Load the sample workspace or check an uploaded invoice to add payments here.'
    setup.hidden = !setup.textContent
    choices.replaceChildren()
    fields = eligible.map(payment => {
      const proposal = payment.deadlineNegotiation
      const row = element('fieldset')
      const toggle = element('label')
      const checkbox = element('input')
      checkbox.type = 'checkbox'
      toggle.append(checkbox, element('strong', payment.supplier), element('small', proposal.invoice))
      const edit = element('div')
      edit.className = 'ws-batch-edit'
      const date = element('input')
      const time = element('input')
      const reply = element('textarea')
      date.type = 'date'
      time.type = 'time'
      const suggested = Date.parse(proposal.proposedDue) > Date.parse(payment.result.due) ? proposal.proposedDue : ''
      date.value = suggested.slice(0, 10)
      time.value = suggested.slice(11, 16)
      reply.rows = 2
      reply.maxLength = 2000
      const dates = element('div')
      dates.className = 'ws-inputs'
      for (const [parent, name, input] of [[dates, 'Proposed date', date], [dates, 'Proposed time', time], [edit, 'Supplier reply', reply]]) {
        const label = element('label', name)
        label.append(input)
        parent.append(label)
      }
      edit.prepend(dates)
      edit.append(element('small', `Times in ${payment.timezone}`))
      const toggleEdit = () => {
        edit.hidden = !checkbox.checked
        for (const input of [date, time, reply]) input.required = checkbox.checked
        submit.disabled = !liveConfigured || !fields.some(item => item.checkbox.checked)
      }
      checkbox.addEventListener('change', toggleEdit)
      edit.hidden = true
      row.append(toggle, edit)
      choices.append(row)
      return { payment, checkbox, date, time, reply, toggleEdit }
    })
    submit.disabled = true
    if (withExamples) {
      const [cedar, alder] = await Promise.all([get('/workspace/cedar-replies.json'), get('/workspace/alder-replies.json')])
      for (const field of fields) {
        if (!field.date.value || !field.time.value) continue
        const sample = field.payment.sampleKey === 'shared-cash-equipment' ? cedar.approval
          : field.payment.sampleKey === 'gocardless-booked' ? alder.proposal : ''
        if (!sample) continue
        field.reply.value = sample
        field.checkbox.checked = true
        field.toggleEdit()
      }
    }
  }

  function paintProgress(container, point, maxPairs, peak, complete) {
    const header = element('div')
    header.className = 'ws-batch-progress-head'
    const title = element('div')
    const count = element('strong', String(point.agents))
    title.append(count, element('span', ' agents active'))
    header.append(title, element('span', point.paused ? ' API cooldown'
      : complete ? `Peak ${peak} agents` : `Capacity ${point.capacity * 2} agents`))
    const pairs = element('div')
    pairs.className = 'ws-batch-pairs'
    pairs.setAttribute('aria-hidden', 'true')
    for (let i = 0; i < maxPairs; i++) {
      const pair = element('div')
      pair.className = 'ws-batch-pair'
      for (const offset of [0, 1]) {
        const slot = element('span')
        slot.dataset.active = String(i * 2 + offset < point.agents)
        pair.append(slot)
      }
      pairs.append(pair)
    }
    const counts = element('ul')
    counts.className = 'ws-batch-counts'
    for (const [label, count] of [['Queued', point.waiting], ['Reviewing', point.running], ['Ready', point.ready], ['Failed', point.failed]]) {
      const value = element('li')
      value.append(element('b', String(count)), ' ', label)
      counts.append(value)
    }
    container.replaceChildren(header, pairs, counts)
  }

  function paintBatch(state) {
    const point = state.timeline.at(-1)
    const focused = document.activeElement?.dataset.batchResult
    paintProgress(results, point, state.maxPairs, state.peakAgents, state.complete)
    const list = element('ul')
    list.className = 'ws-batch-task-list'
    for (const task of state.tasks) {
      const row = element('li')
      const title = element('div')
      const note = task.error || (task.result?.outcome === 'verified' ? 'Reply verified · ready to apply'
        : task.status === 'ready' ? 'No verified agreement · deadline stays' : task.status === 'running' ? 'Reviewing' : 'Queued')
      title.append(element('b', task.label), element('small', note))
      row.append(title)
      if (task.result?.caseId) {
        const button = element('button', 'Open payment')
        button.type = 'button'
        button.className = 'ws-button'
        button.dataset.batchResult = task.id
        button.addEventListener('click', async () => {
          try {
            dialog.close()
            await openPayment(task.result.caseId)
          } catch (error) {
            dialog.showModal()
            feedback('batch-error', error.message, true)
          }
        })
        row.append(button)
      }
      list.append(row)
    }
    results.append(list)
    results.hidden = false
    form.hidden = true
    newBatch.hidden = !state.complete
    if (focused) results.querySelector(`[data-batch-result="${CSS.escape(focused)}"]`)?.focus()
  }

  async function poll() {
    clearTimeout(pollTimer)
    if (polling || (!dialog.open && (!batch || batch.complete))) return
    polling = true
    try {
      batch = await get(endpoint)
      if (batch && batch.id !== dismissedBatch) {
        if (dialog.open) paintBatch(batch)
        if (!batch.complete) pollTimer = setTimeout(poll, 350)
        else {
          feedback('batch-error', `${batch.ready} ready${batch.failed ? ` · ${batch.failed} failed` : ''}.`)
          if (batch.id !== refreshedBatch) {
            await refreshPayments()
            refreshedBatch = batch.id
          }
        }
      }
    } catch (error) { feedback('batch-error', error.message, true) }
    finally { polling = false }
  }

  function paintDemoTasks(trial, ms) {
    ws('demo-tasks').replaceChildren(...trial.tasks.map(task => {
      const finished = task.finishedMs !== null && task.finishedMs <= ms
      const started = task.startedMs !== null && task.startedMs <= ms
      const status = finished ? task.status : started ? 'running' : 'queued'
      const note = status === 'ready' ? task.result?.outcome === 'verified' ? 'Agreement verified' : 'Original deadline'
        : { queued: 'Queued', running: 'Reviewing', failed: 'Review failed' }[status]
      const row = element('li')
      row.dataset.state = status
      const caption = element('small', note)
      if (status === 'ready' && task.result?.bankId) caption.append(element('span', ` · ${task.result.bankId}`))
      if (status === 'failed') caption.title = task.error || note
      row.append(element('strong', task.label), caption)
      return row
    }))
  }

  function paintDemo(run) {
    const trace = ws('demo-trace')
    const tasks = ws('demo-tasks')
    const trial = run?.trial
    const ready = trial?.complete && !run.saving
    const status = ws('demo-status')
    const cost = ws('demo-cost')
    const note = !liveConfigured ? 'Set POLZA_API_KEY for live inference. Saved runs can still be replayed.' : ''
    demoStart.disabled = !liveConfigured || demoBusy || Boolean(run?.saving)
    ws('demo-play').hidden = !ready
    ws('demo-peak').hidden = !ready
    ws('demo-replay-controls').hidden = !ready
    ws('demo-clock').hidden = !run?.saving
    ws('demo-details').hidden = !trial
    const hasReportedCost = ready && trial.billedTasks === trial.count
    cost.hidden = !hasReportedCost
    cost.textContent = hasReportedCost ? `Reported API cost: ₽${trial.reportedCostRub.toFixed(2)}` : ''
    trace.hidden = tasks.hidden = !trial
    if (!trial) {
      status.textContent = note
      ws('demo-run-id').textContent = ''
      return
    }
    ws('demo-run-id').textContent = `${new Date(run.startedAt).toLocaleString()} · Run ${run.id.slice(0, 8)}`
    if (ready) {
      const location = run.bundled ? 'Bundled Polza recording.' : run.saved ? 'Saved locally.' : 'Available until the server restarts.'
      status.textContent = `${trial.exact}/${trial.count} matched the expected outcome · ${seconds(trial.elapsedMs)}. ${location}`
      if (replayId !== run.id) {
        replayId = run.id
        demoPlayer.set(trial, true)
      }
    } else {
      const message = trial.complete ? 'Saving this run…' : 'Live · reviewing synthetic invoices'
      if (status.textContent !== message) status.textContent = message
      ws('demo-clock').textContent = `${Math.max(0, Math.floor((Date.now() - Date.parse(run.startedAt)) / 1000))} s elapsed`
      paintProgress(trace, trial.timeline.at(-1), trial.maxPairs, trial.peakAgents, false)
      paintDemoTasks(trial, trial.elapsedMs)
    }
  }

  async function pollDemo() {
    clearTimeout(demoPollTimer)
    if (!dialog.open || view !== 'demo' || demoBusy || demoRequest) return
    demoRequest = get(demoEndpoint)
    try {
      const run = await demoRequest
      if (dialog.open && view === 'demo' && !demoBusy) {
        paintDemo(run)
        if (run?.saving) demoPollTimer = setTimeout(pollDemo, 220)
      }
    } catch (error) { ws('demo-status').textContent = error.message }
    finally { demoRequest = undefined }
  }

  async function showComparison() {
    switchView('replay')
    comparisonPlayer.pause()
    const comparison = ws('batch-comparison')
    try {
      recording ??= await get('/workspace/review-benchmark.json')
      const matches = recording.trials.filter(item => item.count === Number(ws('batch-size').value))
      const baseline = matches.find(item => item.mode === 'one-pair')
      const adaptive = matches.find(item => item.mode === 'adaptive')
      const trial = ws('batch-mode').value === 'adaptive' ? adaptive : baseline
      const cards = element('div')
      cards.className = 'ws-batch-comparison'
      const largest = Math.max(baseline.elapsedMs, adaptive.elapsedMs)
      for (const [label, row] of [['One pair', baseline], ['Adaptive queue', adaptive]]) {
        const card = element('div')
        card.className = 'ws-batch-card'
        card.dataset.selected = String(row === trial)
        const meter = element('meter')
        meter.max = largest
        meter.value = row.elapsedMs
        meter.setAttribute('aria-label', `${label} elapsed time`)
        card.append(element('span', label), element('strong', seconds(row.elapsedMs)), meter,
          element('small', `Peak ${row.peakAgents} agents · ${row.exact}/${row.count} correct`))
        cards.append(card)
      }
      comparison.replaceChildren(cards)
      comparisonPlayer.set(trial)
    } catch {
      comparison.textContent = 'No benchmark recording is available in this checkout.'
      comparisonPlayer.set(null)
    }
  }

  async function open(tab) {
    if (!dialog.open) dialog.showModal()
    if (tab === 'replay') await showComparison()
    else switchView(tab)
    if (tab === 'demo') void pollDemo()
    if (!batch) await loadChoices()
    await poll()
  }

  ws('batch-open').addEventListener('click', () => void open(liveConfigured ? 'live' : 'replay').catch(error => feedback('batch-error', error.message, true)))
  ws('batch-show-live').addEventListener('click', () => switchView('live'))
  ws('batch-show-demo').addEventListener('click', () => { switchView('demo'); void pollDemo() })
  ws('demo-peak').addEventListener('click', () => demoPlayer.peak())
  demoStart.disabled = !liveConfigured
  demoStart.addEventListener('click', async () => {
    if (demoStart.disabled || demoBusy) return
    demoBusy = true
    demoStart.disabled = true
    demoPlayer.pause()
    ws('demo-details').open = false
    for (const id of ['demo-play', 'demo-peak', 'demo-replay-controls']) ws(id).hidden = true
    ws('demo-status').textContent = 'Preparing 20 synthetic invoices…'
    try { paintDemo(await post(demoEndpoint, {})) }
    catch (error) { ws('demo-status').textContent = error.message }
    finally {
      demoBusy = false
      demoPollTimer = setTimeout(pollDemo, 220)
    }
  })
  for (const [id, event] of [['batch-show-replay', 'click'], ['batch-size', 'change'], ['batch-mode', 'change']]) {
    ws(id).addEventListener(event, () => void showComparison())
  }
  ws('batch-fill').addEventListener('click', async event => {
    const button = event.currentTarget
    button.disabled = true
    try { await loadChoices(true) }
    catch (error) { feedback('batch-error', error.message, true) }
    finally { button.disabled = false }
  })
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (submit.disabled) return
    submit.disabled = true
    feedback('batch-error')
    try {
      const tasks = fields.filter(field => field.checkbox.checked).map(({ payment, date, time, reply }) =>
        ({ caseId: payment.caseId, dueDate: date.value, dueTime: time.value, text: reply.value }))
      batch = await post(endpoint, { confirmedSource: form.elements.confirmedSource.checked, mode: form.elements.mode.value, tasks })
      paintBatch(batch)
      void poll()
    } catch (error) {
      feedback('batch-error', error.message, true)
      submit.disabled = false
    }
  })
  newBatch.addEventListener('click', async () => {
    newBatch.disabled = true
    try {
      await loadChoices()
      dismissedBatch = batch?.id
      batch = null
      results.hidden = true
      newBatch.hidden = true
      form.hidden = false
      form.elements.confirmedSource.checked = false
      feedback('batch-error')
    } catch (error) { feedback('batch-error', error.message, true) }
    finally { newBatch.disabled = false }
  })
  dialog.addEventListener('close', () => { comparisonPlayer.pause(); demoPlayer.pause() })
  const requested = new URLSearchParams(location.search).get('batch')
  if (requested === 'replay' || requested === 'live') void open(requested === 'live' ? 'demo' : 'replay')
    .catch(error => feedback('batch-error', error.message, true))
}
