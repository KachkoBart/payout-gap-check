import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const fixtures = new URL('../evidence/workspace/', import.meta.url)
const entry = fileURLToPath(new URL('../src/live.ts', import.meta.url))

async function availablePort() {
  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const { port } = socket.address()
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()))
  return port
}

async function checkWorkspace(withProvider = false, supplierReplies = false) {
  const port = await availablePort()
  const origin = `http://127.0.0.1:${port}`
  const cwd = await mkdtemp(join(tmpdir(), 'payout-workspace-smoke-'))
  const env = { ...process.env, CASH_GAP_PORT: String(port), CASH_GAP_DATA_DIR: join(cwd, 'data') }
  for (const name of ['POLZA_API_KEY', 'STRIPE_SANDBOX_KEY', 'SQUARE_SANDBOX_TOKEN', 'GOCARDLESS_SANDBOX_TOKEN', 'WISE_SANDBOX_TOKEN']) delete env[name]
  if (withProvider) {
    env.GOCARDLESS_SANDBOX_TOKEN = 'synthetic-provider-test'
    await writeFile(join(cwd, 'provider-fixture.mjs'), `
      const fetchOriginal = globalThis.fetch
      let request = 0
      globalThis.fetch = (input, options) => {
        const url = new URL(input)
        if (url.origin !== 'https://api-sandbox.gocardless.com') return fetchOriginal(input, options)
        if (url.pathname !== '/payouts' || options.method !== 'GET') throw Error('Unexpected upstream request')
        request++
        if (request === 3) return Promise.resolve(new Response(null, { status: 503 }))
        return Promise.resolve(Response.json({ payouts: [{ id: 'POAUDIT1', amount: request === 1 ? 137500 : 142500,
          currency: 'EUR', status: 'paid', reference: 'GC-DEMO-ALDER-1375', arrival_date: '2026-11-30' }],
          meta: { cursors: { after: null } } }))
      }
    `)
  }
  const server = spawn(process.execPath, [...(withProvider ? ['--import', './provider-fixture.mjs'] : []), entry], { cwd, env, windowsHide: true })
  const exited = new Promise(resolve => server.once('close', resolve))
  let startupLog = ''
  let startupError
  server.on('error', error => { startupError = error })
  for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { startupLog = (startupLog + chunk).slice(-4000) })

  async function get(path) {
    const result = await fetch(origin + path, { signal: AbortSignal.timeout(3000) })
    assert.equal(result.status, 200, `Expected HTTP 200 for ${path}`)
    return result
  }

  try {
    for (let attempt = 0; !startupLog.includes('Payment workspace:') && attempt < 100; attempt++) {
      if (startupError || server.exitCode !== null) break
      await delay(100)
    }
    if (startupError) throw startupError
    assert.match(startupLog, /Payment workspace:/, 'Workspace server did not start')
    const workspace = await (await get('/')).text()
    assert.match(workspace, /Payment calendar/)
    assert.match(workspace, /Batch review/)
    const session = /<meta name="demo-session" content="([^"]+)"/.exec(workspace)?.[1]
    assert(session)
    async function post(path, body, expected = 200) {
      const result = await fetch(origin + path, {
        method: 'POST', signal: AbortSignal.timeout(3000),
        headers: { origin, 'content-type': 'application/json', 'x-demo-session': session },
        body: JSON.stringify(body),
      })
      assert.equal(result.status, expected, path)
      return result
    }
    if (supplierReplies) {
      const { cases } = await (await post('/workspace/samples', {})).json()
      const cedar = cases.find(item => item.sampleKey === 'shared-cash-equipment')
      const { cedarImpact: preview } = await (await get('/workspace/cases.json')).json()
      assert.deepEqual([preview.caseId, preview.beforeGapCents, preview.afterGapCents, preview.applied],
        [cedar.caseId, 157500, 145000, false])
      assert.equal(preview.credit.id, 'CSV-R5')
      assert.match(await (await get('/?judge=1')).text(), /Combined cash impact/)
      const replyFixture = new URL('../cases/product-samples/cedar-replies.json', import.meta.url)
      const { proposal, approval } = JSON.parse(await readFile(replyFixture, 'utf8'))
      assert.equal(await (await get('/workspace/review-batch')).json(), null)
      const demo = await (await get('/workspace/review-demo')).json()
      assert.equal(demo?.bundled, true)
      assert.equal(demo.trial.exact, 20)
      assert.equal(demo.trial.peakAgents, 6)
      await post('/workspace/review-demo', {}, 503)
      const queueTask = { caseId: cedar.caseId, dueDate: '2026-11-30', dueTime: '16:40', text: approval }
      await post('/workspace/review-batch', { confirmedSource: true, mode: 'adaptive', tasks: [queueTask, queueTask] }, 422)
      await post('/workspace/review-batch', { confirmedSource: true, mode: 'adaptive', tasks: [queueTask] }, 503)
      const { trials } = await (await get('/workspace/review-benchmark.json')).json()
      assert.equal(trials.length, 6)
      assert.equal(trials.find(trial => trial.count === 20 && trial.mode === 'adaptive').peakAgents, 6)
      const reply = (id, text, status = 200, confirmedSource = true) => post(
        `/workspace/case/${id}/supplier-reply`, { text, confirmedSource }, status)
      await reply(cedar.caseId, approval, 422, false)
      const pending = await (await reply(cedar.caseId, proposal)).json()
      assert.equal(pending.payment.result.due, '2026-11-30T16:00:00+01:00')
      assert.equal(pending.payment.deadlineReplies[0].outcome, 'unconfirmed')
      assert.equal((await (await get('/workspace/cases.json')).json()).cedarImpact.applied, false)
      await reply(cedar.caseId, approval, 409)
      const bad = await (await reply(pending.payment.caseId, approval.replace('CSE-318', 'CSE-319'))).json()
      assert.equal(bad.payment.result.due, '2026-11-30T16:00:00+01:00')
      const conditional = await (await reply(bad.payment.caseId, approval + ' Only if dispatch can confirm.')).json()
      assert.equal(conditional.payment.result.due, '2026-11-30T16:00:00+01:00')
      const accepted = await (await reply(conditional.payment.caseId, approval)).json()
      assert.equal(accepted.payment.result.due, '2026-11-30T16:40:00+01:00')
      assert.equal(accepted.payment.deadlineReplies.at(-1).outcome, 'accepted')
      const current = await (await get('/workspace/cases.json')).json()
      assert.deepEqual([current.cedarImpact.caseId, current.cedarImpact.beforeGapCents, current.cedarImpact.afterGapCents,
        current.cedarImpact.applied], [accepted.payment.caseId, 157500, 145000, true])
      assert.equal(current.cedarImpact.proposedDue, accepted.payment.result.due)
      assert.equal(current.cases.find(row => row.caseId === accepted.payment.caseId).deadlineReplies.length, 4)
      const duplicate = await (await reply(accepted.payment.caseId, approval)).json()
      assert.equal(duplicate.payment.caseId, accepted.payment.caseId)
      await post(`/workspace/case/${accepted.payment.caseId}/check`, { amount: '1690.00', dueDate: '2026-11-30', dueTime: '16:00' }, 409)
      const invoice = await get(`/workspace/case/${accepted.payment.caseId}/invoice.pdf`)
      const originalInvoice = await readFile(new URL('../cases/product-samples/cedar-equipment-invoice.pdf', import.meta.url))
      assert.deepEqual(Buffer.from(await invoice.arrayBuffer()), originalInvoice)
      const linkedInvoice = Buffer.from(originalInvoice.toString('latin1').replaceAll('CSE-318', 'CSE-319'), 'latin1')
      assert(linkedInvoice.includes('CSE-319'))
      const linked = { synthetic: true, invoiceName: 'cedar-second-invoice.pdf', invoiceBase64: linkedInvoice.toString('base64'),
        statementName: 'alder-bank.csv', statement: await readFile(new URL('../cases/product-samples/alder-bank.csv', import.meta.url), 'utf8') }
      const alder = cases.find(item => item.sampleKey === 'gocardless-booked')
      await post('/workspace/import', { ...linked, supplierProfileId: alder.supplierProfileId }, 422)
      const imported = await (await post('/workspace/import', { ...linked, supplierProfileId: cedar.supplierProfileId }, 201)).json()
      const all = (await (await get('/workspace/cases.json')).json()).cases
      assert.equal(all.find(row => row.caseId === imported.caseId).supplierHistory.length, 4)
      assert.deepEqual(all.find(row => row.caseId === alder.caseId).supplierHistory, [])
      assert.equal(current.calendarPlans[0].result.firstShortfall.gapCents, 145000)
      assert.equal(current.calendarPlans[0].result.firstShortfall.bankId, 'CSV-R5')
      console.log('Cedar supplier replies, versioned deadline and combined cash calculation passed.')
      return
    }
    if (withProvider) {
      const folder = new URL('../cases/product-samples/', import.meta.url)
      const previouslyImported = await (await post('/workspace/import', { synthetic: true, supplier: 'Cedar Studio Equipment',
        invoiceName: 'cedar-copy.pdf', invoiceBase64: (await readFile(new URL('cedar-equipment-invoice.pdf', folder))).toString('base64'),
        statementName: 'same-bank.csv', statement: await readFile(new URL('alder-bank.csv', folder), 'utf8'),
      }, 201)).json()
      const { cases } = await (await post('/workspace/samples', {})).json()
      assert.equal(cases.length, 9)
      assert.deepEqual(cases.filter(item => item.supplier === 'Cedar Studio Equipment').map(item => item.caseId), [previouslyImported.caseId])
      const alder = cases.find(item => item.sampleKey === 'gocardless-booked')
      const load = () => fetch(origin + '/workspace/gocardless-payouts.json', { headers: { 'x-demo-session': session } })
      const seen = await (await load()).json()
      const newer = await (await load()).json()
      const attach = (snapshot, status) => post(`/workspace/case/${alder.caseId}/sources`, {
        payoutId: snapshot.payouts[0].id, payoutProvider: 'gocardless', payoutSnapshotId: snapshot.snapshotId, recheck: true,
      }, status)
      assert.notEqual(seen.snapshotId, newer.snapshotId)
      await attach(seen, 409)
      assert.equal((await load()).status, 502)
      await attach(newer, 409)
      const current = await (await load()).json()
      const attached = await (await attach(current, 200)).json()
      const state = (await (await get('/workspace/cases.json')).json()).cases.find(item => item.caseId === attached.caseId)
      assert.equal(state.payoutSnapshot.payouts[0].amount, 142500)
      assert.equal(state.result.cashCents, 257500)
      console.log('Versioned payout attachment rejects changed or unavailable provider listings.')
      return
    }
    assert.match(await (await get('/demo')).text(), /Northstar · Payout in transit/)
    const evaluation = await (await get('/evaluation')).text()
    assert.match(evaluation, /Model quality on frozen cases/)
    assert.match(evaluation, /Estimated cost \(USD\)/)
    assert.doesNotMatch(evaluation, /₽/)
    const recordings = await (await get('/recordings.json')).json()

    for (const [file, gap, bankId] of [['pending.json', 155000, null], ['booked.json', 5000, 'CSV-R5']]) {
      const audit = JSON.parse(await readFile(new URL(file, fixtures), 'utf8'))
      assert(recordings.some(item => item.runId === audit.runId && item.bundled))
      const replay = await (await get(`/runs/${audit.runId}/replay.json`)).json()
      assert.equal(replay.result.assessment.gapCents, gap)
      assert.equal(replay.result.assessment.receipts[0].bankId, bankId)
      assert(replay.result.overlapMs > 0)
      const pdf = await (await get(`/workspace/case/${replay.caseId}/invoice.pdf`)).arrayBuffer()
      assert.equal(Buffer.from(pdf).subarray(0, 5).toString(), '%PDF-')
    }
    const { cases } = await (await post('/workspace/samples', {})).json()
    assert.equal(cases.length, 9)
    const goCardless = '/workspace/gocardless-payouts.json'
    assert.equal((await fetch(origin + goCardless)).status, 403)
    const providerHeaders = { 'x-demo-session': session }
    assert.equal((await fetch(origin + goCardless, { headers: providerHeaders })).status, 503)
    const sampleResponse = await fetch(origin + goCardless + '?example=1', { headers: providerHeaders })
    assert.equal(sampleResponse.status, 200)
    const samplePayouts = await sampleResponse.json()
    assert.equal(samplePayouts.source, 'gocardless_fixture')
    assert.deepEqual(samplePayouts.payouts.map(item => item.amount), [137500, 125000, 60000])
    for (const [key, gap, bankId] of [['gocardless-booked', 0, 'CSV-R3'],
      ['gocardless-pending', 108000, null], ['gocardless-bounced', 23500, null],
      ['split', 36000, null], ['wrong-reference', 35000, null]]) {
      const payment = cases.find(item => item.sampleKey === key)
      assert.equal(payment.result.gapCents, gap, key)
      assert.equal(payment.result.receipts[0].bankId, bankId, key)
    }
    assert.equal((await (await post('/workspace/samples', {})).json()).cases.length, cases.length)
    const firstBill = cases.find(item => item.sampleKey === 'gocardless-booked')
    const sharedExample = cases.find(item => item.sampleKey === 'shared-cash-equipment')
    const sampleCombined = await (await post('/workspace/shared-cash',
      { caseIds: [firstBill.caseId, sharedExample.caseId], sameAccount: true })).json()
    assert.equal(sampleCombined.gapCents, 157500)
    assert.equal(sampleCombined.firstShortfall.due, '2026-11-30T16:00:00+01:00')
    assert.equal(sampleCombined.firstShortfall.bankId, 'CSV-R4')
    const { calendarPlans } = await (await get('/workspace/cases.json')).json()
    assert.equal(calendarPlans.length, 1)
    const automatic = calendarPlans[0]
    assert.deepEqual(new Set(automatic.caseIds), new Set([firstBill.caseId, sharedExample.caseId]))
    assert.equal(automatic.result.firstShortfall.gapCents, 157500)
    const suggestion = automatic.result.suggestion
    assert.equal(suggestion.caseId, sharedExample.caseId)
    assert.equal(suggestion.proposedDue, '2026-11-30T16:40:00+01:00')
    assert.equal(suggestion.gapCents, 145000)
    assert.equal(suggestion.credit.id, 'CSV-R5')
    assert.equal(suggestion.credit.amountCents, 12500)
    const planRequest = { caseIds: [firstBill.caseId, sharedExample.caseId], sameAccount: true }
    const scenario = { caseId: sharedExample.caseId, dueDate: '2026-11-30', dueTime: '17:00' }
    const compared = await (await post('/workspace/shared-cash', { ...planRequest, scenario })).json()
    assert.equal(compared.firstShortfall.gapCents, 157500)
    assert.equal(compared.scenario.firstShortfall.due, '2026-11-30T17:00:00+01:00')
    assert.equal(compared.scenario.firstShortfall.gapCents, 145000)
    assert.equal(compared.scenario.firstShortfall.bankId, 'CSV-R5')
    assert.equal(compared.scenario.firstShortfall.observedBeforeCutoff, true)
    const dateOnlyPlan = await (await post('/workspace/shared-cash', { ...planRequest,
      scenario: { ...scenario, dueDate: '2026-12-01', dueTime: '' } })).json()
    assert.equal(dateOnlyPlan.scenario.firstShortfall.assumedDayStart, true)
    await post('/workspace/shared-cash', { ...planRequest, scenario: { ...scenario, caseId: 'another-case' } }, 400)
    const unchangedBill = (await (await get('/workspace/cases.json')).json()).cases.find(item => item.caseId === sharedExample.caseId)
    assert.equal(unchangedBill.result.due, '2026-11-30T16:00:00+01:00')
    const folder = new URL('../cases/product-samples/', import.meta.url)
    const alderStatement = await readFile(new URL('alder-bank.csv', folder), 'utf8')
    const upload = { synthetic: true, supplier: 'Another unpaid supplier',
      invoiceName: 'invoice.pdf', invoiceBase64: (await readFile(new URL('alder-invoice.pdf', folder))).toString('base64'),
      statementName: 'same-account.csv', statement: alderStatement,
    }
    const duplicate = await (await post('/workspace/import', { ...upload, invoiceName: 'copy.pdf', statementName: 'renamed.csv' }, 200)).json()
    assert.equal(duplicate.caseId, firstBill.caseId)
    assert.equal(duplicate.duplicate, true)
    assert.equal(duplicate.result.payableCents, 246000)
    const changedUpload = { ...upload, statement: alderStatement.replace('demo-alder-02', 'different-transaction-id') }
    const needsUpdate = await (await post('/workspace/import', changedUpload, 409)).json()
    assert.equal(needsUpdate.existingCaseId, firstBill.caseId)
    assert.equal(needsUpdate.source, 'statement')
    const addendum = await (await readFile(new URL('revised-addendum.pdf', folder))).toString('base64')
    const conflictingAddendum = await (await post('/workspace/import',
      { ...upload, addendumName: 'addendum.pdf', addendumBase64: addendum }, 409)).json()
    assert.equal(conflictingAddendum.source, 'addendum')
    assert.equal(conflictingAddendum.existingCaseId, firstBill.caseId)
    const sameStatement = await (await post(`/workspace/case/${firstBill.caseId}/sources`,
      { statementName: 'renamed.csv', statement: alderStatement, recheck: true })).json()
    assert.deepEqual(sameStatement, { caseId: firstBill.caseId, changed: false })
    assert.equal((await (await get('/workspace/cases.json')).json()).cases.length, 9)
    const secondBill = sharedExample
    const terms = { amount: '2000.00', dueDate: '2026-11-30', dueTime: '16:00' }
    for (const item of [firstBill, secondBill]) await post(`/workspace/case/${item.caseId}/check`, terms)
    const shared = { caseIds: [firstBill.caseId, secondBill.caseId], sameAccount: true }
    await post('/workspace/shared-cash', { ...shared, sameAccount: false }, 400)
    await post('/workspace/shared-cash', { ...shared, caseIds: [firstBill.caseId, firstBill.caseId] }, 400)
    const different = cases.find(item => item.sampleKey === 'gocardless-bounced')
    await post('/workspace/shared-cash', { ...shared, caseIds: [firstBill.caseId, different.caseId] }, 400)
    const combined = await (await post('/workspace/shared-cash', shared)).json()
    assert.equal(combined.gapCents, 142500)
    assert.equal(combined.checkpoints[0].payableCents, 400000)
    assert.equal(combined.checkpoints[0].cashCents, 257500)
    const independentPdf = Buffer.concat([Buffer.from(upload.invoiceBase64, 'base64'), Buffer.from('\n% independent synthetic test invoice\n')])
      .toString('base64')
    const independent = { ...changedUpload, invoiceBase64: independentPdf }
    const imports = await Promise.all([201, 200].map(async () => fetch(origin + '/workspace/import', {
      method: 'POST', signal: AbortSignal.timeout(3000),
      headers: { origin, 'content-type': 'application/json', 'x-demo-session': session },
      body: JSON.stringify(independent),
    })))
    assert.deepEqual(imports.map(reply => reply.status).sort(), [200, 201])
    const changedStatement = await imports.find(reply => reply.status === 201).json()
    await post(`/workspace/case/${changedStatement.caseId}/check`, terms)
    await post('/workspace/shared-cash', { ...shared, caseIds: [firstBill.caseId, changedStatement.caseId] }, 400)
    await post(`/workspace/case/${firstBill.caseId}/check`, { ...terms, dueTime: '09:00' })
    await post(`/workspace/case/${secondBill.caseId}/check`, { ...terms, dueTime: '11:00', amount: '150.00' })
    const deadlines = await (await post('/workspace/shared-cash', { ...shared, caseIds: [...shared.caseIds].reverse() })).json()
    assert.equal(deadlines.gapCents, 72000)
    assert.deepEqual(deadlines.checkpoints.map(item => [item.payableCents, item.cashCents, item.gapCents]),
      [[200000, 128000, 72000], [215000, 265500, 0]])
    const coveredWithDelay = await (await post('/workspace/shared-cash', { ...shared,
      scenario: { caseId: firstBill.caseId, dueDate: '2026-11-30', dueTime: '11:00' } })).json()
    assert.equal(coveredWithDelay.firstShortfall.gapCents, 72000)
    assert.equal(coveredWithDelay.scenario.firstShortfall, null)
    assert.equal(coveredWithDelay.suggestion.proposedDue, '2026-11-30T10:15:00+01:00')
    assert.equal(coveredWithDelay.suggestion.gapCents, 0)
    const furtherInvoice = name => Buffer.concat([Buffer.from(upload.invoiceBase64, 'base64'), Buffer.from(`\n% ${name}\n`)]).toString('base64')
    const anotherBill = await (await post('/workspace/import', { ...upload, invoiceBase64: furtherInvoice('same statement'),
      supplier: 'Synthetic additional bill' }, 201)).json()
    await post(`/workspace/case/${anotherBill.caseId}/check`, terms)
    const manualCalendar = await (await get('/workspace/cases.json')).json()
    assert.equal(manualCalendar.calendarPlans.length, 0)
    assert(manualCalendar.accountCandidates.some(ids => ids.includes(anotherBill.caseId) && ids.length === 3))
    const pendingStatement = alderStatement.replace('125.00,EUR,2700.00,Booked', '125.00,EUR,,Pending')
    const pendingBills = []
    for (const name of ['Pending credit A', 'Pending credit B']) {
      const item = await (await post('/workspace/import', { ...upload, supplier: name,
        invoiceBase64: furtherInvoice(name), statement: pendingStatement }, 201)).json()
      await post(`/workspace/case/${item.caseId}/check`, terms)
      pendingBills.push(item.caseId)
    }
    const unbooked = await (await post('/workspace/shared-cash', { caseIds: pendingBills, sameAccount: true })).json()
    assert.equal(unbooked.suggestion, null)
    assert.equal(unbooked.firstShortfall.gapCents, 142500)
    const payment = cases.find(item => item.sampleKey === 'northstar')
    const base = `/workspace/case/${payment.caseId}`
    await post(base + '/sources', { useConfirmedSample: true, recheck: true }, 422)
    await post(base + '/check', { amount: '3750.00', dueDate: '2026-11-27', dueTime: '' })
    const deltaOnly = 'Date,Amount,Balance,Status\n2026-11-27 14:00,100.00,3800.00,Booked'
    const invalid = await post(base + '/sources', { statementName: 'delta.csv', statement: deltaOnly, recheck: true }, 400)
    assert.match(await invalid.text(), /starts after the invoice cutoff/)
    const activeAfterError = (await (await get('/workspace/cases.json')).json()).cases.find(item => item.sampleKey === 'northstar')
    assert.equal(activeAfterError.caseId, payment.caseId)
    assert.equal(activeAfterError.result.gapCents, 155000)
    const revision = await (await post(base + '/sources', { useConfirmedSample: true, recheck: true })).json()
    assert.equal(revision.rechecked, true)
    await post(base + '/sources', { useConfirmedSample: true, recheck: true }, 409)
    const older = await readFile(new URL('../cases/product-samples/northstar-bank-pending.csv', import.meta.url), 'utf8')
    const olderReply = await post(`/workspace/case/${revision.caseId}/sources`,
      { statementName: 'older.csv', statement: older, recheck: true }, 400)
    assert.match(await olderReply.text(), /ends before the current one/)
    const exported = await (await get(`/api/v1/payments/${revision.caseId}/result.json`)).json()
    assert.equal(exported.schemaVersion, 1)
    assert.equal(exported.method, 'statement')
    assert.equal(exported.termsFrom, 'local')
    assert.equal(exported.gapCents, 5000)
    assert.equal(exported.cashCents, 370000)
    assert.equal(exported.receipts[0].bankId, 'CSV-R5')
    assert(Date.parse(exported.observedThrough) < Date.parse(exported.due))
    assert.equal('files' in exported, false)
    console.log('Offline workspace, nine sample payments, shared cash, GoCardless fixtures, recorded replays, statement recheck and JSON export passed.')
  } catch (error) {
    if (startupLog) console.error(startupLog.trim())
    throw error
  } finally {
    server.kill()
    await exited
    await rm(cwd, { recursive: true, force: true })
  }
}

await checkWorkspace()
await checkWorkspace(true)
await checkWorkspace(false, true)
