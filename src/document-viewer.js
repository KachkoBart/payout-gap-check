(() => {
  const inlineHost = document.getElementById('desk-source-viewer')
  const dialog = document.getElementById('original-document')
  const cache = new Map()
  const pdfCache = new Map()
  let pdfEngine

  function element(tag, text, className) {
    const item = document.createElement(tag)
    if (text !== undefined) item.textContent = text
    if (className) item.className = className
    return item
  }

  function endpoint(caseId, name) {
    return `/workspace/case/${encodeURIComponent(caseId)}/${name}`
  }

  function remember(map, key, loader) {
    if (!map.has(key)) {
      map.set(key, loader().catch(error => {
        map.delete(key)
        throw error
      }))
    }
    return map.get(key)
  }

  function documents(caseId) {
    return remember(cache, caseId, async () => {
      const response = await fetch(endpoint(caseId, 'documents.json'))
      if (!response.ok) throw new Error('Source documents are unavailable.')
      return response.json()
    })
  }

  function pdfDocument(caseId, tab) {
    return remember(pdfCache, `${caseId}:${tab}`, async () => {
      pdfEngine ??= import('/pdf-engine/pdf.mjs')
      const engine = await pdfEngine
      engine.GlobalWorkerOptions.workerSrc = '/pdf-engine/pdf.worker.mjs'
      const loading = engine.getDocument({
        url: endpoint(caseId, `${tab}.pdf`),
        standardFontDataUrl: '/pdf-engine/standard_fonts/',
        cMapUrl: '/pdf-engine/cmaps/',
        wasmUrl: '/pdf-engine/wasm/',
        useWasm: false, enableXfa: false,
      })
      try {
        return { document: await loading.promise, annotationMode: engine.AnnotationMode.DISABLE }
      } catch (error) {
        await loading.destroy()
        throw error
      }
    })
  }

  function showInside(scroller, item, group = [item]) {
    const outer = scroller.getBoundingClientRect()
    const margin = 16
    const height = scroller.clientHeight
    const boxes = group.map(element => element.getBoundingClientRect())
    let top = Math.min(...boxes.map(box => box.top)) - outer.top
    let bottom = Math.max(...boxes.map(box => box.bottom)) - outer.top
    if (bottom - top > height - margin * 2) {
      const bounds = item.getBoundingClientRect()
      top = bounds.top - outer.top
      bottom = bounds.bottom - outer.top
    }
    if (top < margin) scroller.scrollTop += top - margin
    else if (bottom > height - margin) scroller.scrollTop += bottom - height + margin
  }

  function viewer(host) {
    const control = name => host.querySelector(`[data-sv="${name}"]`)
    const paper = control('paper')
    const overlays = control('marks')
    const sheet = control('pdf-scroll')
    const table = control('csv-scroll')
    const cues = control('cues')
    const note = control('note')
    const status = control('message')
    const lookedUpRows = new Map()
    let caseId = null
    let data
    let activeTab = 'invoice'
    let page = 1
    let selected
    let marks = { invoice: [], addendum: [], statement: [] }
    let inProgress
    let visiblePage
    let scrollToMark = false

    function message(text = '', error = false) {
      status.textContent = text
      status.hidden = !text
      status.dataset.error = error
    }

    function updateTable() {
      const { opening } = data.statement
      const rowId = selected === 'BANK-OPENING' ? opening.rowId : selected
      const evidenceRows = new Set(marks.statement.map(({ id }) => id === 'BANK-OPENING' ? opening.rowId : id))
      for (const [id, { row, button }] of lookedUpRows) {
        row.dataset.cited = evidenceRows.has(id)
        row.dataset.selected = rowId === id
        button.setAttribute('aria-pressed', String(rowId === id))
      }
      note.textContent = opening.note
      note.hidden = selected !== 'BANK-OPENING'
      const target = lookedUpRows.get(rowId)
      if (target && scrollToMark) {
        showInside(table, target.row)
        scrollToMark = false
      }
    }

    function makeTable() {
      const source = element('table', undefined, 'sv-table')
      source.append(element('caption', 'Original column order · select a row to highlight it'))
      const head = source.createTHead().insertRow()
      for (const label of ['Row', ...data.statement.columns]) {
        const field = element('th', label)
        field.scope = 'col'
        head.append(field)
      }
      const body = source.createTBody()
      for (const { id, cells, status: bookingStatus } of data.statement.rows) {
        const row = body.insertRow()
        row.dataset.status = bookingStatus
        row.dataset.reference = id
        const reference = element('th')
        reference.scope = 'row'
        const button = element('button', id, 'sv-row-ref')
        button.type = 'button'
        button.addEventListener('click', event => { event.stopPropagation(); select(id, 'statement') })
        reference.append(button)
        row.append(reference, ...cells.map((value, index) => {
          const cell = element('td', value || '—')
          cell.dataset.fact = /amount|balance|status|credit|debit|posted|booked|date|datum|montant|saldo|betrag|payout|trace/i.test(data.statement.columns[index])
          return cell
        }))
        row.addEventListener('click', () => select(id, 'statement'))
        lookedUpRows.set(id, { row, button })
      }
      table.replaceChildren(source)
    }

    function updateOverlays() {
      overlays.replaceChildren()
      if (visiblePage !== `${activeTab}:${page}`) return
      const recorded = new Map(marks[activeTab].map(({ id, label }) => [id, label]))
      if (selected && !recorded.has(selected)) recorded.set(selected, selected)
      let target
      for (const { id, page: citedPage, box } of data[activeTab].citations) {
        if (citedPage !== page || !recorded.has(id)) continue
        const mark = element('span', undefined, 'sv-mark')
        mark.dataset.reference = id
        mark.dataset.selected = selected === id
        mark.dataset.label = recorded.get(id)
        for (const [property, fraction] of Object.entries(box)) mark.style[property] = `${fraction * 100}%`
        overlays.append(mark)
        if (!target || id === selected) target = mark
      }
      if (target && scrollToMark) {
        showInside(sheet, target, [...overlays.children])
        scrollToMark = false
      }
    }

    async function paintPage() {
      const key = `${activeTab}:${page}`
      if (visiblePage === key || inProgress?.key === key) return
      const job = { caseId, page, tab: activeTab, key }
      inProgress = job
      sheet.hidden = true
      message('Rendering the original PDF…')
      try {
        const { document: pdf, annotationMode } = await pdfDocument(job.caseId, job.tab)
        const source = await pdf.getPage(job.page)
        const unit = source.getViewport({ scale: 1 })
        const viewport = source.getViewport({ scale: Math.min(2.4, 2200 / Math.max(unit.width, unit.height)) })
        const canvas = element('canvas')
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        canvas.setAttribute('aria-label', `${job.tab === 'invoice' ? 'Invoice' : 'Addendum'} page ${job.page}`)
        await source.render({ canvas, viewport, annotationMode }).promise
        if (inProgress !== job || caseId !== job.caseId || page !== job.page || activeTab !== job.tab) return
        paper.querySelector('canvas')?.remove()
        paper.prepend(canvas)
        visiblePage = job.key
        sheet.scrollTop = 0
        sheet.hidden = false
        message()
        updateOverlays()
      } catch (error) {
        if (inProgress === job && activeTab === job.tab) {
          message(error.message || 'Could not display the PDF.', true)
        }
      } finally {
        if (inProgress === job) inProgress = undefined
      }
    }

    function paintCues() {
      const focus = cues.contains(document.activeElement)
      cues.replaceChildren()
      for (const { id, label } of marks[activeTab]) {
        const cue = element('button', activeTab === 'statement' && label === 'Booked statement row' ? `Booked · ${id}` : label)
        cue.type = 'button'
        cue.title = id
        cue.setAttribute('aria-pressed', String(id === selected))
        cue.addEventListener('click', () => select(id, activeTab))
        cues.append(cue)
        if (focus && id === selected) cue.focus({ preventScroll: true })
      }
      cues.hidden = !cues.childElementCount
    }

    function paint() {
      if (!data) return
      if (activeTab === 'addendum' && !data.addendum) activeTab = 'invoice'
      const isPdf = activeTab !== 'statement'
      control('addendum').hidden = !data.addendum
      for (const tab of ['invoice', 'addendum', 'statement']) control(tab).setAttribute('aria-pressed', String(tab === activeTab))
      const name = data.names[`${activeTab}Name`]
      control('filename').textContent = name
      control('filename').title = name
      control('copy').hidden = !selected
      control('copy').textContent = 'Copy source ID'
      table.hidden = isPdf
      control('pages').hidden = !isPdf
      control('pdf-tools').hidden = !isPdf
      note.hidden = true
      if (isPdf) {
        control('original').href = endpoint(caseId, `${activeTab}.pdf`)
        const key = `${activeTab}:${page}`
        control('page-label').textContent = `${page} / ${data[activeTab].pages}`
        control('previous').disabled = page === 1
        control('next').disabled = page === data[activeTab].pages
        sheet.hidden = visiblePage !== key
        if (visiblePage === key) {
          inProgress = undefined
          message()
          updateOverlays()
        } else void paintPage()
      } else {
        inProgress = undefined
        message()
        sheet.hidden = true
        if (!lookedUpRows.size) makeTable()
        updateTable()
      }
      paintCues()
    }

    function select(id, tab) {
      if (activeTab !== tab) page = 1
      activeTab = tab
      selected = id
      const location = tab !== 'statement' ? data?.[tab]?.citations.find(citation => citation.id === id) : undefined
      if (location) page = location.page
      scrollToMark = Boolean(id)
      paint()
    }

    function evidence(tab, list) {
      if (list.length) {
        const previous = marks[tab]
        marks[tab] = Array.from(new Map([...previous, ...list].map(item => [item.id, item])).values())
        if (tab !== 'statement' && tab === activeTab && !selected && !previous.length) {
          const first = data?.[tab]?.citations.find(citation => citation.id === list[0].id)
          if (first) page = first.page
          scrollToMark = true
        }
      } else {
        marks[tab] = []
      }
      paint()
    }

    async function load(id, tab = 'invoice') {
      if (caseId === id && data) return select(undefined, tab)
      caseId = id
      data = undefined
      activeTab = tab
      page = 1
      selected = undefined
      marks = { invoice: [], addendum: [], statement: [] }
      scrollToMark = false
      inProgress = undefined
      visiblePage = undefined
      lookedUpRows.clear()
      table.replaceChildren()
      paper.querySelector('canvas')?.remove()
      overlays.replaceChildren()
      for (const section of [table, sheet, cues, control('addendum'), control('copy'), control('pages'), control('pdf-tools'), note]) section.hidden = true
      control('filename').textContent = ''
      if (!id) return
      message('Loading source documents…')
      try {
        const payload = await documents(id)
        if (caseId !== id) return
        data = payload
        if (activeTab !== 'statement' && scrollToMark) {
          page = data[activeTab]?.citations.find(citation => citation.id === (selected ?? marks[activeTab][0]?.id))?.page ?? 1
        }
        paint()
      } catch (error) {
        if (caseId === id) message(error.message, true)
      }
    }

    for (const tab of ['invoice', 'addendum', 'statement']) control(tab).addEventListener('click', () => select(undefined, tab))
    control('zoom').addEventListener('click', event => {
      const zoomed = event.currentTarget.getAttribute('aria-pressed') !== 'true'
      sheet.dataset.zoomed = String(zoomed)
      event.currentTarget.setAttribute('aria-pressed', String(zoomed))
      event.currentTarget.textContent = zoomed ? 'Fit to panel' : 'Zoom in'
      scrollToMark = Boolean(selected)
      updateOverlays()
    })
    control('copy').addEventListener('click', async () => {
      if (!selected) return
      const id = selected
      try { await navigator.clipboard.writeText(id); if (selected === id) control('copy').textContent = 'Copied' }
      catch { message(`Source ID ${id}`) }
    })
    for (const [action, step] of [['previous', -1], ['next', 1]]) {
      control(action).addEventListener('click', () => {
        if (data?.[activeTab]?.pages && page + step >= 1 && page + step <= data[activeTab].pages) {
          page += step
          selected = undefined
          paint()
        }
      })
    }

    return { load, select, evidence, state: () => ({ caseId, activeTab, selected, marks }) }
  }

  const inline = viewer(inlineHost)
  const modal = viewer(dialog)
  let modalRequest = 0

  function showModal({ caseId, tab, id, marks, runId }) {
    const request = ++modalRequest
    if (!dialog.open) dialog.showModal()
    const ready = modal.load(caseId, tab).then(() => {
      if (request !== modalRequest) return
      modal.evidence('invoice', marks?.invoice ?? [])
      modal.evidence('addendum', marks?.addendum ?? [])
      modal.evidence('statement', marks?.statement ?? [])
      modal.select(id, tab)
    })
    if (!runId) return
    const replay = fetch(`/runs/${encodeURIComponent(runId)}/replay.json`).then(response => response.ok ? response.json() : null)
    void Promise.all([ready, replay]).then(([, recording]) => {
        if (!recording || request !== modalRequest || recording.caseId !== caseId) return
        for (const event of recording.events) {
          if (event.event === 'cash_gap.commitments_published') {
            const excerpts = event.excerpts ?? []
            modal.evidence('invoice', excerpts.filter(({ id }) => id.startsWith('PDF-')))
            modal.evidence('addendum', excerpts.filter(({ id }) => id.startsWith('ADD-')))
          }
          if (event.event === 'cash_gap.verification_published') modal.evidence('statement', (event.excerpts ?? []).filter(({ id }) => id.startsWith('CSV-') || id === 'BANK-OPENING'))
        }
      }).catch(() => { /* The original documents are still available without the saved findings. */ })
  }

  document.addEventListener('documents:case', ({ detail: caseId }) => {
    inlineHost.hidden = !caseId
    if (inline.state().caseId !== caseId) void inline.load(caseId)
  })
  document.addEventListener('documents:evidence', ({ detail: { tab, marks } }) => {
    if (inline.state().caseId) inline.evidence(tab, marks)
  })
  document.addEventListener('documents:focus', ({ detail: { id, tab } }) => {
    inline.select(id, tab)
    inlineHost.scrollIntoView({ block: 'nearest' })
    inlineHost.focus({ preventScroll: true })
  })
  document.addEventListener('documents:modal', ({ detail }) => showModal(detail))
  inlineHost.querySelector('[data-sv="expand"]').addEventListener('click', () => {
    const { caseId, activeTab: tab, selected: id, marks } = inline.state()
    if (caseId) showModal({ caseId, tab, id, marks })
  })
  dialog.addEventListener('close', () => { modalRequest++ })
})()
