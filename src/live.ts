import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAudit, runAgents } from './agents.ts'
import { assess } from './cash.ts'
import type { Payout } from './cash.ts'
import type { Benchmark } from './benchmark-result.ts'
import { renderBenchmark, renderQuality } from './benchmark-panel.ts'
import type { QualityComparison } from './benchmark-panel.ts'
import { loadDemoCases } from './demo-cases.ts'
import type { DemoCase } from './demo-cases.ts'
import { renderLivePage } from './live-page.ts'
import { makeRecording, projectAttempts, projectEvents } from './live-recording.ts'
import type { CompletedAudit, Recording } from './live-recording.ts'
import { calculateCoverage, loadLocalChecks, readCoverageDeadline, saveLocalCheck } from './local-check.ts'
import { describeError, modelConfig } from './polza.ts'
import { renderReport } from './report.ts'
import { ReviewBatch, queueTransport } from './review-queue.ts'
import { createReviewTrial, loadReviewWorkload, reviewDemoModel, summarizeReviewTrial } from './review-queue-workload.ts'
import { fetchSquarePayouts, normalizeSquarePayout } from './square-payouts.ts'
import { fetchGoCardlessPayouts, normalizeGoCardlessPayout } from './gocardless-payouts.ts'
import { fetchStripePayouts } from './stripe-payouts.ts'
import { fetchWiseTransfer, normalizeWiseTransfer } from './wise-transfer.ts'
import type { PayoutSnapshot } from './evidence.ts'
import { alderSampleKey, cedarSampleKey, reviewSupplierReply, supplierBankVersion,
  supplierIdentity, supplierMemory, supplierProposal } from './supplier-reply.ts'
import { runSupplierReplyAgents } from './supplier-reply-agents.ts'
import type { SupplierDeadlineReply } from './supplier-reply.ts'
import { activePayments, calculateSharedCash, calendarCash, importLimit, invoiceFingerprint, loadWorkspace, needsStatementConfirmation, paymentSummary,
  prepareFileImport, prepareFileRevision, sameSupplierAddendum, sameUploadedEvidence, saveImport } from './workspace.ts'

type Sample = { key: string; supplier: string; title: string; plannedDate: string; invoice: string; statement: string;
  addendum?: string; payout?: Payout; goCardlessPayout?: unknown; goCardlessObservedAt?: string;
  check?: { amount: string; dueDate: string; dueTime: string } }

type SavedRun = { audit: CompletedAudit; report: string; recording: Recording }

const runFile = /^\/runs\/([\da-f-]{36})\/(report\.html|audit\.json|replay\.json|manual-review\.json)$/
const pdfPackage = new URL('../', import.meta.resolve('pdfjs-dist/build/pdf.min.mjs'))
const pdfModules = new Map([['pdf.mjs', 'build/pdf.min.mjs'], ['pdf.worker.mjs', 'build/pdf.worker.min.mjs']])
const pdfResource = /^\/pdf-engine\/(standard_fonts|cmaps|wasm)\/([\w-]+\.(?:pfb|ttf|bcmap|js|wasm))$/
const sampleDirectory = new URL('../cases/product-samples/', import.meta.url)
const sampleRetrievedAt = '2026-11-27T00:00:00Z'
const squareExampleReference = 'SQUARE-DEMO-1500'
const squareExample = normalizeSquarePayout({ id: 'NORTHSTAR_1500', status: 'SENT',
  amount_money: { amount: 150000, currency: 'EUR' }, arrival_date: '2026-11-27', end_to_end_id: squareExampleReference })!
const loadSample = async (sample: Sample) => ({
  supplier: sample.supplier, title: sample.title, plannedDate: sample.plannedDate, synthetic: true,
  invoiceName: sample.invoice, invoiceBase64: (await readFile(new URL(sample.invoice, sampleDirectory))).toString('base64'),
  statementName: sample.statement, statement: await readFile(new URL(sample.statement, sampleDirectory), 'utf8'),
  ...(sample.addendum ? { addendumName: sample.addendum,
    addendumBase64: (await readFile(new URL(sample.addendum, sampleDirectory))).toString('base64') } : {}),
})
function samplePayout(sample: Sample): PayoutSnapshot | undefined {
  if (sample.goCardlessPayout) {
    const payout = normalizeGoCardlessPayout(sample.goCardlessPayout)
    if (!payout) throw new Error(`Invalid GoCardless sample for ${sample.key}`)
    return { source: 'gocardless_fixture', retrievedAt: sample.goCardlessObservedAt ?? sampleRetrievedAt, payouts: [payout] }
  }
  return sample.payout ? { source: 'synthetic_fixture', retrievedAt: sampleRetrievedAt, payouts: [sample.payout] } : undefined
}

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env')
  const port = Number(process.env.CASH_GAP_PORT || 4317)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('CASH_GAP_PORT must be between 1024 and 65535.')
  const host = `127.0.0.1:${port}`
  const origin = `http://${host}`
  const dataDirectory = process.env.CASH_GAP_DATA_DIR?.trim()
  const dataRoot = dataDirectory ? resolve(dataDirectory) : fileURLToPath(new URL('../out/', import.meta.url))
  const output = join(dataRoot, 'live-desk')
  const workspaceOutput = join(dataRoot, 'workspace')
  const localCheckOutput = join(dataRoot, 'workspace-checks')
  delete process.env.MOZAIK_API_KEY
  delete process.env.MOZAIK_PROJECT_KEY
  process.env.MOZAIK_CREDENTIALS_FILE = join(tmpdir(), `cash-gap-local-${randomUUID()}`)

  const cases = await loadDemoCases()
  const demoCases = new Set(cases.keys())
  const manifests = await Promise.all(['workspace.json', 'extra-workspace.json'].map(async filename =>
    JSON.parse(await readFile(new URL(filename, sampleDirectory), 'utf8')) as Sample[]))
  const sampleManifest = manifests.flat()
  const confirmedExample = await readFile(new URL('northstar-bank-confirmed.csv', sampleDirectory), 'utf8')
  const pendingExample = await readFile(new URL('northstar-bank-pending.csv', sampleDirectory), 'utf8')
  const [[client, workspaceClient, workspaceStyle, documentClient, documentStyle, batchClient], sampleInvoice, sampleStatement, pdfAuditJson, [recordedReport, recordedAudit, manual]] = await Promise.all([
    Promise.all(['live-client.js', 'workspace-client.js', 'workspace.css', 'document-viewer.js', 'document-viewer.css', 'review-queue-client.js']
      .map(name => readFile(new URL(name, import.meta.url), 'utf8'))),
    readFile(new URL('../cases/file-sample/northstar-invoice.pdf', import.meta.url)),
    readFile(new URL('../cases/file-sample/northstar-bank.csv', import.meta.url), 'utf8'),
    readFile(new URL('../evidence/pdf-csv/audit.json', import.meta.url), 'utf8'),
    Promise.all(['report.html', 'audit.json', 'manual-review.json'].map(name =>
      readFile(new URL(`../evidence/live-polza/${name}`, import.meta.url), 'utf8'))),
  ])
  await loadWorkspace(workspaceOutput, cases)
  const pdfArchive = JSON.parse(pdfAuditJson) as CompletedAudit
  demoCases.add(pdfArchive.caseId)
  const sample = { invoiceBase64: sampleInvoice.toString('base64'), statement: sampleStatement,
    invoiceName: 'northstar-invoice.pdf', statementName: 'northstar-bank.csv' }
  if (!cases.has(pdfArchive.caseId)) {
    const { entry } = await prepareFileImport({ ...sample, synthetic: true, supplier: 'Northstar Cartons',
      title: 'Invoice NS-447', plannedDate: '2026-11-27' }, pdfArchive.caseId)
    cases.set(entry.caseId, entry)
  }
  const archive = JSON.parse(recordedAudit) as CompletedAudit
  const completed = new Map<string, SavedRun>([[archive.runId, {
    audit: archive, report: recordedReport, recording: makeRecording(cases.get(archive.caseId)!.data, archive),
  }]])
  const pdfCase = cases.get(pdfArchive.caseId)!.data
  completed.set(pdfArchive.runId, { audit: pdfArchive,
    report: renderReport(pdfCase, pdfArchive.assessment, pdfArchive.agents, pdfArchive),
    recording: makeRecording(pdfCase, pdfArchive),
  })
  const bundledRunIds = new Set([archive.runId, pdfArchive.runId])
  const primaryCases: DemoCase[] = []
  let primaryRunId = pdfArchive.runId
  const northstar = sampleManifest.find(sample => sample.key === 'northstar')
  if (northstar) {
    const sample = await loadSample(northstar)
    for (const [scenario, title] of [['pending', 'Northstar · Payout in transit'], ['booked', 'Northstar · Payout booked']] as const) {
      const runPath = new URL(`../evidence/workspace/${scenario}.json`, import.meta.url)
      if (!existsSync(runPath)) continue
      const audit = JSON.parse(await readFile(runPath, 'utf8')) as CompletedAudit
      const submitted = scenario === 'booked'
        ? { ...sample, statement: confirmedExample, statementName: 'northstar-bank-confirmed.csv' } : sample
      const savedCase = cases.get(audit.caseId)
      const caseId = savedCase ? audit.caseId : `northstar-${scenario}`
      const { entry } = await prepareFileImport({ ...submitted, title }, caseId, { payoutSnapshot: samplePayout(northstar) })
      entry.description = scenario === 'booked'
        ? 'A booked bank row confirms the €1,500 payout and changes the shortfall.'
        : 'The €1,500 payout is in transit. Check the invoice deadline and bank evidence.'
      if (!savedCase) {
        cases.set(entry.caseId, entry)
        demoCases.add(entry.caseId)
      }
      primaryCases.push(entry)
      bundledRunIds.add(audit.runId)
      completed.set(audit.runId, { audit, report: renderReport(entry.data, audit.assessment, audit.agents, audit),
        recording: makeRecording(entry.data, audit) })
      if (scenario === 'pending') primaryRunId = audit.runId
    }
  }
  const benchmarkFile = new URL('../evidence/benchmark/comparison.json', import.meta.url)
  const benchmarkJson = existsSync(benchmarkFile) ? await readFile(benchmarkFile, 'utf8') : null
  const benchmark = benchmarkJson ? JSON.parse(benchmarkJson) as Benchmark : null
  const benchmarkRunIds = new Set<string>()
  if (benchmark) {
    const data = cases.get(benchmark.caseId)!.data
    for (const { runs } of benchmark.pairs) {
      for (const run of runs) {
        if (!('audit' in run)) continue
        const { audit } = run
        benchmarkRunIds.add(audit.runId)
        completed.set(audit.runId, { audit, report: renderReport(data, audit.assessment, audit.agents, audit),
          recording: makeRecording(data, audit) })
      }
    }
  }
  if (existsSync(output)) {
    for (const entry of await readdir(output, { withFileTypes: true })) {
      if (!entry.isFile() || !/^[\da-f-]{36}\.json$/.test(entry.name)) continue
      try {
        const run = JSON.parse(await readFile(join(output, entry.name), 'utf8')) as SavedRun
        if (entry.name === `${run.recording.runId}.json` && cases.has(run.recording.caseId) &&
          run.audit.status === 'complete' && !completed.has(run.recording.runId)) {
          completed.set(run.recording.runId, run)
        }
      } catch (error) {
        console.error(`Cannot load saved run ${entry.name}: ${describeError(error)}`)
      }
    }
  }

  const session = randomUUID()
  const liveConfigured = Boolean(process.env.POLZA_API_KEY?.trim())
  const qualityFile = new URL('../evidence/quality/comparison.json', import.meta.url)
  const qualityJson = existsSync(qualityFile) ? await readFile(qualityFile, 'utf8') : null
  const quality = qualityJson ? JSON.parse(qualityJson) as QualityComparison : null
  const comparison = (benchmark ? renderBenchmark(benchmark) : '') + (quality?.freezeIntact ? renderQuality(quality) : '')
  const userCases = () => [...cases.values()].filter(entry => !demoCases.has(entry.caseId))
  const stripeKey = process.env.STRIPE_SANDBOX_KEY?.trim()
    || await readFile(new URL('../.agent/stripe-sandbox-key', import.meta.url), 'utf8').then(value => value.trim()).catch(() => '')
  const squareKey = process.env.SQUARE_SANDBOX_TOKEN?.trim()
  const goCardlessKey = process.env.GOCARDLESS_SANDBOX_TOKEN?.trim()
  const wiseKey = process.env.WISE_SANDBOX_TOKEN?.trim()
  type Provider = 'stripe' | 'square' | 'gocardless'
  const providerNames = { stripe: 'Stripe', square: 'Square', gocardless: 'GoCardless' }
  const missingProviderCredentials = {
    stripe: 'Set STRIPE_SANDBOX_KEY to a test key with Payouts Read.',
    square: 'Set SQUARE_SANDBOX_TOKEN to a sandbox access token with PAYOUTS_READ.',
    gocardless: 'Set GOCARDLESS_SANDBOX_TOKEN to a sandbox access token with read access.',
  }
  const payoutReaders = {
    stripe: stripeKey ? async () => {
      const snapshot = await fetchStripePayouts({ secretKey: stripeKey })
      return { ...snapshot, payouts: snapshot.payouts.map(({ traceId, ...payout }) =>
        ({ ...payout, ...(traceId ? { bankReference: traceId } : {}) })) }
    } : null,
    square: squareKey ? () => fetchSquarePayouts(squareKey) : null,
    gocardless: goCardlessKey ? () => fetchGoCardlessPayouts(goCardlessKey) : null,
  }
  const payoutSnapshots = new Map<Provider, PayoutSnapshot & { snapshotId: string; expiresAt: number }>()
  const payoutRequests = new Map<Provider, symbol>()
  const localChecks = await loadLocalChecks(localCheckOutput, userCases())
  const writes = new Set<string>()
  const pendingImports = new Map<string, Promise<void>>()
  const importFileOnce = async (prepared: Awaited<ReturnType<typeof prepareFileImport>>, seed?: Sample['check']) => {
    const documents = prepared.entry.data.fileView!
    const fingerprint = invoiceFingerprint(prepared.entry)!
    await pendingImports.get(fingerprint)
    const existing = activePayments(userCases()).find(item => item.data.fileView?.pdf.equals(documents.pdf))
    if (existing) return existing
    const saving = (async () => {
      const seeded = seed && calculateCoverage(prepared.entry.data, seed)
      if (seeded) await saveLocalCheck(localCheckOutput, prepared.entry.caseId, seeded)
      await saveImport(workspaceOutput, prepared)
      cases.set(prepared.entry.caseId, prepared.entry)
      if (seeded) localChecks.set(prepared.entry.caseId, seeded)
    })()
    pendingImports.set(fingerprint, saving)
    try { await saving } finally { pendingImports.delete(fingerprint) }
    return null
  }
  const summaries = () => {
    const latest = new Map<string, Recording>()
    for (const { recording } of completed.values()) {
      if (benchmarkRunIds.has(recording.runId)) continue
      const previous = latest.get(recording.caseId)
      if (!previous || previous.startedAt < recording.startedAt) latest.set(recording.caseId, recording)
    }
    const current = activePayments(userCases())
    const bySupplier = Map.groupBy(current, supplierIdentity)
    return current.map(entry => {
      const summary = paymentSummary(entry, latest.get(entry.caseId), localChecks.get(entry.caseId))
      let prior = null
      let previousId = entry.previousCaseId
      while (previousId) {
        const previous = cases.get(previousId)
        if (!previous) break
        if (latest.has(previousId) || localChecks.has(previousId) || previous.statementCheck) {
          prior = paymentSummary(previous, latest.get(previousId), localChecks.get(previousId))
          break
        }
        previousId = previous.previousCaseId
      }
      const previousResult = prior?.result ? { caseId: prior.caseId, asOf: prior.asOf, runId: prior.agentRunId,
        gapCents: prior.result.gapCents, status: prior.result.status, cashCents: prior.result.cashCents,
        payableCents: prior.result.payableCents, due: prior.result.due, dateOnly: prior.result.dateOnly,
        receipts: prior.result.receipts } : null
      return { ...summary, previousResult, supplierHistory: supplierMemory(entry, bySupplier.get(summary.supplierProfileId) ?? []) }
    })
  }
  const assets = new Map([
    ['/live-client.js', client], ['/workspace-client.js', workspaceClient], ['/workspace.css', workspaceStyle],
    ['/review-queue-client.js', batchClient],
    ['/document-viewer.js', documentClient], ['/document-viewer.css', documentStyle],
    ['/workspace/template.json', JSON.stringify(sample)],
    ['/recorded/report.html', recordedReport], ['/recorded/audit.json', recordedAudit],
    ['/recorded/manual-review.json', manual],
  ])
  if (benchmarkJson) assets.set('/benchmark/comparison.json', benchmarkJson)
  if (qualityJson) assets.set('/quality/comparison.json', qualityJson)
  const queueRecording = await readFile(new URL('../evidence/review-queue/comparison.json', import.meta.url), 'utf8')
    .catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error })
  if (queueRecording) assets.set('/workspace/review-benchmark.json', queueRecording)
  let busy = false
  type BatchResult = { caseId: string; outcome: SupplierDeadlineReply['outcome'] }
  let reviewBatch: { id: string; queue: ReviewBatch<BatchResult> } | undefined
  const batchLocked = () => Boolean(reviewBatch && !reviewBatch.queue.complete)
  const batchStatus = () => reviewBatch ? { id: reviewBatch.id, ...reviewBatch.queue.snapshot() } : null
  type DemoRun = { id: string; startedAt: string; model: string }
  type SavedDemo = DemoRun & { trial: ReturnType<typeof summarizeReviewTrial>; saved: boolean; bundled?: boolean }
  const demoDir = join(dataRoot, 'review-demo')
  const demoFile = join(demoDir, 'latest.json')
  async function readDemoRecording(file: string | URL): Promise<SavedDemo | null> {
    try { return JSON.parse(await readFile(file, 'utf8')) as SavedDemo }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`Cannot read synthetic batch recording: ${describeError(error)}`)
      return null
    }
  }
  const storedDemo = await readDemoRecording(demoFile)
  const bundledDemo = storedDemo ? null : await readDemoRecording(new URL('../evidence/review-queue/browser-run.json', import.meta.url))
  let savedDemo = storedDemo ?? (bundledDemo && { ...bundledDemo, bundled: true })
  let runningDemo: (DemoRun & { queue: ReturnType<typeof createReviewTrial> }) | null = null

  async function finishDemo(run: NonNullable<typeof runningDemo>) {
    try {
      const trial = summarizeReviewTrial(await run.queue.finish())
      const { id, startedAt, model } = run
      savedDemo = { id, startedAt, model, trial, saved: false }
      await mkdir(demoDir, { recursive: true })
      const temp = join(demoDir, `${id}.tmp`)
      await writeFile(temp, JSON.stringify({ ...savedDemo, saved: true }) + '\n', { flag: 'wx' })
      await rename(temp, demoFile)
      savedDemo.saved = true
    } catch (error) {
      console.error(`Cannot save synthetic batch recording: ${describeError(error)}`)
    } finally {
      runningDemo = null
      busy = false
    }
  }

  async function saveSupplierReview(entry: DemoCase, review: SupplierDeadlineReply,
    terms: NonNullable<ReturnType<typeof paymentSummary>['result']>, replaceLastReply = false) {
    const next = review.outcome === 'accepted' ? { ...terms, due: review.proposedDue, dateOnly: false } : terms
    const saved = await prepareFileRevision(workspaceOutput, entry, { supplierReply: review, replaceLastReply }, next)
    if (!saved?.entry.statementCheck) return null
    await saveImport(workspaceOutput, saved)
    cases.set(saved.entry.caseId, saved.entry)
    return saved.entry.caseId
  }

  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('X-Frame-Options', 'DENY')
    const reply = (status: number, type: string, body: string) => {
      response.writeHead(status, { 'Content-Type': type + '; charset=utf-8' })
      response.end(body)
    }
    const reject = (status: number, message: string) => reply(status, 'text/plain', message)
    const json = (value: unknown, status = 200) => reply(status, 'application/json', JSON.stringify(value))
    if (request.headers.host !== host) return reject(403, 'Use the local demo address printed in PowerShell.')
    const path = (request.url ?? '').split('?', 1)[0]
    const scripts = path.endsWith('/report.html') ? "'self' 'unsafe-inline'" : "'self'"
    response.setHeader('Content-Security-Policy', `default-src 'self'; script-src ${scripts}; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'`)
    if (request.method === 'GET') {
      if (path === '/favicon.ico') return reply(204, 'image/x-icon', '')
      const pdfModule = path.startsWith('/pdf-engine/') && pdfModules.get(path.slice('/pdf-engine/'.length))
      const resource = pdfResource.exec(path)
      if (pdfModule || resource) {
        try {
          const relative = pdfModule || `${resource![1]}/${resource![2]}`
          const data = await readFile(new URL(relative, pdfPackage))
          const type = /\.m?js$/.test(relative) ? 'text/javascript' : relative.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'
          response.writeHead(200, { 'Content-Type': type })
          return response.end(data)
        } catch {
          return reject(404, 'PDF viewer resource unavailable.')
        }
      }
      if (path === '/' || path === '/demo' || path === '/desk' || path === '/evaluation') {
        const otherCases = [...new Set([pdfArchive.caseId, ...demoCases])]
          .filter(id => !primaryCases.some(entry => entry.caseId === id)).map(id => cases.get(id)!)
        const curated = [...primaryCases, ...otherCases]
        const view = path === '/' ? 'workspace' : path === '/evaluation' ? 'evaluation' : 'demo'
        return reply(200, 'text/html', renderLivePage(view === 'workspace' ? userCases() : curated,
          session, liveConfigured, comparison, view, primaryRunId))
      }
      if (path === '/workspace/cases.json') {
        const payments = summaries()
        return json({ cases: payments, ...calendarCash(payments, cases), stripeConfigured: Boolean(stripeKey),
          goCardlessConfigured: Boolean(goCardlessKey) })
      }
      if (path === '/workspace/review-batch') return json(batchStatus())
      if (path === '/workspace/review-demo') {
        if (!runningDemo) return json(savedDemo)
        const { id, startedAt, model, queue } = runningDemo
        return json({ id, startedAt, model, trial: summarizeReviewTrial(queue.snapshot()), saving: true })
      }
      const sampleReplies = /^\/workspace\/(cedar|alder)-replies\.json$/.exec(path)
      if (sampleReplies) {
        return reply(200, 'application/json', await readFile(new URL(`${sampleReplies[1]}-replies.json`, sampleDirectory), 'utf8'))
      }
      const resultFile = /^\/api\/v1\/payments\/(payment-[\da-f-]{36})\/result\.json$/.exec(path)
      if (resultFile) {
        const payment = summaries().find(item => item.caseId === resultFile[1])
        const result = payment?.result
        if (!payment || !result) return reject(404, 'No current result for this payment.')
        response.setHeader('Content-Disposition', 'attachment; filename="payment-result.json"')
        return json({ schemaVersion: 1, caseId: payment.caseId, currency: 'EUR', status: result.status,
          method: result.kind, termsFrom: result.kind === 'statement' ? result.origin : result.kind,
          due: result.due, dateOnly: result.dateOnly, observedThrough: payment.asOf,
          payableCents: result.payableCents, cashCents: result.cashCents, gapCents: result.gapCents,
          receipts: result.receipts.map(({ bankId, amountCents, kind }) => ({ bankId, amountCents, kind })) })
      }
      const payoutProvider = /^\/workspace\/(stripe|square|gocardless)-payouts\.json$/.exec(path)?.[1] as Provider | undefined
      if (payoutProvider) {
        if (request.headers['x-demo-session'] !== session) return reject(403, 'Use the local payment workspace.')
        if (payoutProvider === 'gocardless' && new URL(request.url!, origin).searchParams.get('example') === '1') {
          return json({ source: 'gocardless_fixture', payouts: sampleManifest.flatMap(sample => {
            if (!sample.goCardlessPayout) return []
            return samplePayout(sample)!.payouts
          }) })
        }
        const read = payoutReaders[payoutProvider]
        if (!read) return reject(503, missingProviderCredentials[payoutProvider])
        const requestId = Symbol()
        payoutRequests.set(payoutProvider, requestId)
        payoutSnapshots.delete(payoutProvider)
        try {
          const snapshot = await read()
          if (payoutRequests.get(payoutProvider) !== requestId) return reject(409, 'A newer payout refresh started. Load payouts again.')
          if (!snapshot.payouts.length) return reject(404, `${providerNames[payoutProvider]} Sandbox returned no EUR payouts.`)
          const snapshotId = randomUUID()
          payoutSnapshots.set(payoutProvider, { ...snapshot, snapshotId, expiresAt: Date.now() + 5 * 60_000 })
          return json({ ...snapshot, snapshotId })
        } catch (error) {
          return reject(502, describeError(error))
        } finally {
          if (payoutRequests.get(payoutProvider) === requestId) payoutRequests.delete(payoutProvider)
        }
      }
      if (path === '/workspace/wise-transfer.json') {
        if (request.headers['x-demo-session'] !== session) return reject(403, 'Use the local payment workspace.')
        const query = new URL(request.url!, origin).searchParams
        if (query.get('example') === '1') {
          return json({ ...normalizeWiseTransfer({ id: 1500, status: 'incoming_payment_waiting', targetCurrency: 'EUR',
            targetValue: 3750, hasActiveIssues: false }, 1500), source: 'wise_fixture', retrievedAt: sampleRetrievedAt })
        }
        const transferId = query.get('id') ?? ''
        if (!/^[1-9]\d{0,15}$/.test(transferId) || !Number.isSafeInteger(Number(transferId))) {
          return reject(400, 'Enter a numeric Wise Sandbox transfer ID.')
        }
        if (!wiseKey) return reject(503, 'Set WISE_SANDBOX_TOKEN to a sandbox access token.')
        try {
          const transfer = await fetchWiseTransfer(wiseKey, transferId)
          return transfer ? json(transfer) : reject(404, 'Wise Sandbox could not find this transfer.')
        } catch (error) {
          return reject(502, describeError(error))
        }
      }
      if (path === '/workspace/example-invoice.pdf') {
        response.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="northstar-invoice.pdf"' })
        return response.end(sampleInvoice)
      }
      if (path === '/workspace/example-statement.csv') {
        response.setHeader('Content-Disposition', 'attachment; filename="northstar-bank.csv"')
        return reply(200, 'text/csv', sampleStatement)
      }
      if (path === '/workspace/example-confirmed-statement.csv') {
        const square = new URL(request.url!, origin).searchParams.get('square') === '1'
        response.setHeader('Content-Disposition', `attachment; filename="northstar-bank-confirmed${square ? '-square' : ''}.csv"`)
        return reply(200, 'text/csv', square ? confirmedExample.replaceAll('po_demo_northstar_1500', squareExampleReference) : confirmedExample)
      }
      const fileView = /^\/workspace\/case\/([\w-]+)\/(documents\.json|invoice\.pdf|addendum\.pdf)$/.exec(path)
      if (fileView) {
        const data = cases.get(fileView[1])?.data
        if (!data?.files || !data.fileView) return reject(404, 'The original document pair is unavailable.')
        if (fileView[2] !== 'documents.json') {
          const pdf = fileView[2] === 'invoice.pdf' ? data.fileView.pdf : data.fileView.addendum
          if (!pdf) return reject(404, 'This payment has no supplier addendum.')
          response.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${fileView[2]}"` })
          return response.end(pdf)
        }
        return json({ names: data.files, ...data.fileView.index })
      }
      const detail = /^\/workspace\/case\/([\w-]+)\.json$/.exec(path)
      if (detail) {
        const entry = cases.get(detail[1])
        if (!entry) return reject(404, 'This payment is not in the workspace.')
        return json({ sources: [...entry.data.sources.values()] })
      }
      if (path === '/recordings.json') {
        const entries = [...completed.values()].map(({ recording: { caseId, runId, startedAt, model, mode } }) =>
          ({ caseId, runId, startedAt, model, mode, bundled: bundledRunIds.has(runId),
            benchmark: benchmarkRunIds.has(runId) }))
        entries.sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        return reply(200, 'application/json', JSON.stringify(entries))
      }
      const match = runFile.exec(path)
      const run = match && completed.get(match[1])
      const filename = match?.[2]
      const asset = filename === 'manual-review.json' ? (match?.[1] === archive.runId ? manual : undefined)
        : run ? filename === 'report.html' ? run.report
          : JSON.stringify(filename === 'audit.json' ? run.audit : run.recording) : assets.get(path)
      if (asset === undefined) return reject(404, 'Page not found.')
      const type = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css'
        : path.endsWith('.json') ? 'application/json' : 'text/html'
      return reply(200, type, asset)
    }

    const target = /^\/run\/([\w-]+)$/.exec(path)
    const localCheck = /^\/workspace\/case\/([\w-]+)\/check$/.exec(path)
    const revision = /^\/workspace\/case\/(payment-[\da-f-]{36})\/sources$/.exec(path)
    const supplierReply = /^\/workspace\/case\/(payment-[\da-f-]{36})\/supplier-reply$/.exec(path)
    const sampleRequest = path === '/workspace/samples'
    const sharedCashRequest = path === '/workspace/shared-cash'
    const batchRequest = path === '/workspace/review-batch'
    const demoRequest = path === '/workspace/review-demo'
    if (request.method !== 'POST' || (!target && !localCheck && !revision && !supplierReply && !sampleRequest && !sharedCashRequest && !batchRequest && !demoRequest && path !== '/workspace/import')) return reject(404, 'Page not found.')
    if (request.headers.origin !== origin || request.headers['x-demo-session'] !== session) {
      return reject(403, 'Use the local payment workspace.')
    }
    if (demoRequest) {
      request.resume()
      if (!liveConfigured) return reject(503, 'Set POLZA_API_KEY to run the 20 synthetic reviews.')
      if (busy || batchLocked()) return reject(409, 'Another live review is already in progress.')
      busy = true
      try {
        const config = modelConfig({ ...process.env, POLZA_MODEL: reviewDemoModel })
        config.timeoutMs = Math.min(config.timeoutMs, 25_000)
        const queue = createReviewTrial(await loadReviewWorkload(), 3, config)
        const run = { id: randomUUID(), startedAt: new Date().toISOString(), model: config.model }
        runningDemo = { ...run, queue }
        queue.start()
        void finishDemo(runningDemo)
        return json({ ...run, trial: summarizeReviewTrial(queue.snapshot()), saving: true }, 202)
      } catch (error) {
        busy = false
        return reject(503, describeError(error))
      }
    }
    if (sampleRequest) {
      if (writes.has(path)) return reject(409, 'The sample workspace is being loaded.')
      writes.add(path)
      try {
        const existing = new Set(userCases().map(entry => entry.sampleKey))
        for (const sample of sampleManifest) {
          if (existing.has(sample.key)) continue
          const payoutSnapshot = samplePayout(sample)
          const prepared = await prepareFileImport(await loadSample(sample), undefined, { sampleKey: sample.key, payoutSnapshot })
          await importFileOnce(prepared, sample.check)
        }
        return json({ cases: summaries(), stripeConfigured: Boolean(stripeKey) })
      } catch (error) {
        return reject(500, describeError(error))
      } finally {
        writes.delete(path)
      }
    }
    if (!target) {
      if (request.headers['content-type'] !== 'application/json') return reject(415, 'Expected JSON data.')
      const isCheck = localCheck || sharedCashRequest || supplierReply
      const limit = batchRequest ? 256 * 1024 : isCheck ? 4096 : importLimit
      const tooLarge = () => reject(413, batchRequest ? 'The batch exceeds 256 KB.' :
        isCheck ? 'The check details exceed 4 KB.' : 'The document bundle exceeds 1.5 MB.')
      if (Number(request.headers['content-length']) > limit) return tooLarge()
      const chunks: Buffer[] = []
      let bytes = 0
      let payload: unknown
      try {
        for await (const chunk of request.iterator({ destroyOnReturn: false })) {
          bytes += chunk.length
          if (bytes > limit) { request.resume(); return tooLarge() }
          chunks.push(chunk)
        }
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return reject(400, 'The request is not valid JSON.')
      }
      if (batchRequest) {
        const { confirmedSource, mode, tasks } = (payload ?? {}) as Record<string, unknown>
        if (confirmedSource !== true || (mode !== 'adaptive' && mode !== 'one-pair') ||
          !Array.isArray(tasks) || !tasks.length || tasks.length > 20 ||
          tasks.some(task => !task || typeof task.caseId !== 'string' || typeof task.text !== 'string' ||
            !task.text.trim() || task.text.trim().length > 2000 || typeof task.dueDate !== 'string' || typeof task.dueTime !== 'string') ||
          new Set(tasks.map(task => task.caseId)).size !== tasks.length) {
          return reject(422, 'Choose 1–20 different payments with a synthetic reply and exact proposed deadline for each.')
        }
        if (!liveConfigured) return reject(503, 'Configure POLZA_API_KEY to run both reviewers.')
        if (busy || batchLocked()) return reject(409, 'Wait for the current live review to finish.')
        const current = new Map(summaries().map(payment => [payment.caseId, payment]))
        const jobs = []
        for (const { caseId, text, dueDate, dueTime } of tasks as { caseId: string; text: string; dueDate: string; dueTime: string }[]) {
          const entry = cases.get(caseId)
          const payment = current.get(caseId)
          const terms = payment?.result
          if (!entry?.data.files || !entry.data.meta.synthetic || !payment || !terms?.due || terms.payableCents == null || writes.has(caseId)) {
            return reject(422, 'Select current synthetic PDF payments with checked amounts and bank evidence.')
          }
          let proposal
          try {
            const deadline = readCoverageDeadline(entry.data.meta.timezone, dueDate, dueTime)
            if (!deadline.dateOnly) proposal = supplierProposal(entry, deadline.due)
          } catch (error) { return reject(422, describeError(error)) }
          if (!proposal || Date.parse(terms.due) >= Date.parse(proposal.proposedDue)) {
            return reject(422, 'For each numbered invoice, choose an exact time later than its current deadline.')
          }
          jobs.push({ caseId, entry, proposal, terms, text: text.trim(), label: `${payment.supplier} · ${proposal.invoice}` })
        }
        let config
        try { config = modelConfig() }
        catch (error) { return reject(503, describeError(error)) }
        const queue = new ReviewBatch<BatchResult>(jobs.map(job => ({
          id: job.caseId, label: job.label, profile: supplierIdentity(job.entry),
          async run(context) {
            const { caseId, entry, text, proposal, terms } = job
            if (writes.has(caseId) || userCases().some(item => item.previousCaseId === caseId)) {
              throw new Error('This payment changed while queued. Open its latest version and try again.')
            }
            const currentTerms = summaries().find(payment => payment.caseId === caseId)?.result
            if (currentTerms?.due !== terms.due || currentTerms?.payableCents !== terms.payableCents ||
              currentTerms?.dateOnly !== terms.dateOnly) {
              throw new Error('The checked amount or deadline changed while queued. Select this payment again.')
            }
            const latest = entry.deadlineReplies?.at(-1)
            if (latest?.text === text && latest.proposedDue === proposal.proposedDue &&
              latest.finding?.bankVersion === supplierBankVersion(entry)) return { caseId, outcome: latest.outcome }
            if ((entry.deadlineReplies?.length ?? 0) >= 20) throw new Error('This invoice has reached its 20-reply limit.')
            writes.add(caseId)
            try {
              const review = await runSupplierReplyAgents(entry, proposal, terms.due!, text, supplierMemory(entry, userCases()),
                config, queueTransport(context), context.agents)
              const savedId = await saveSupplierReview(entry, review, terms)
              if (!savedId) throw new Error('The current statement could not be used to check the deadline.')
              return { caseId: savedId, outcome: review.outcome }
            } finally { writes.delete(caseId) }
          },
        })), mode === 'adaptive' ? 3 : 1)
        reviewBatch = { id: randomUUID(), queue }
        queue.start()
        return json(batchStatus(), 202)
      }
      if (sharedCashRequest) {
        const { caseIds, sameAccount, scenario } = (payload ?? {}) as Record<string, unknown>
        if (sameAccount !== true || !Array.isArray(caseIds) || caseIds.length < 2 || caseIds.length > 30 ||
            caseIds.some(id => typeof id !== 'string') || new Set(caseIds).size !== caseIds.length) {
          return reject(400, 'Select 2–30 distinct unpaid bills and confirm they use the same bank account.')
        }
        const current = new Map(summaries().map(item => [item.caseId, item.result]))
        const bills = []
        for (const id of caseIds) {
          const entry = cases.get(id)
          const result = current.get(id)
          if (!entry?.data.files || !result?.due || result.payableCents == null) {
            return reject(400, 'Check the amount and deadline for every selected bill first.')
          }
          bills.push({ entry, due: result.due, payableCents: result.payableCents, dateOnly: result.dateOnly === true })
        }
        try { return json(calculateSharedCash(bills, scenario)) }
        catch (error) { return reject(400, describeError(error)) }
      }
      if (supplierReply) {
        const id = supplierReply[1]
        const entry = cases.get(id)
        if (!entry?.data.files || demoCases.has(id)) return reject(404, 'Open a PDF payment to review a supplier reply.')
        if (writes.has(id) || busy || batchLocked() || userCases().some(item => item.previousCaseId === id)) {
          return reject(409, 'This payment changed. Refresh the calendar before recording a reply.')
        }
        const { text, confirmedSource, mode, dueDate, dueTime, apply } = (payload ?? {}) as Record<string, unknown>
        if (confirmedSource !== true) return reject(422, 'Confirm the reply is synthetic and belongs to this supplier.')
        const current = summaries().find(item => item.caseId === id)
        const terms = current?.result
        if (!current || !terms?.due || terms.payableCents == null) return reject(422, 'Check the current invoice and bank evidence first.')
        const latest = entry.deadlineReplies?.at(-1)
        if (apply === true && (latest?.outcome !== 'verified' || !latest.finding || latest.priorDue !== terms.due)) {
          return reject(409, 'Review an explicit agreement for the current deadline first.')
        }
        if (apply === true && latest!.finding!.bankVersion !== supplierBankVersion(entry)) {
          return reject(409, 'The statement changed. Review the reply against the current statement first.')
        }
        if (apply !== true && (typeof text !== 'string' || !text.trim() || text.trim().length > 2000)) {
          return reject(422, 'Paste a supplier reply of 1–2,000 characters.')
        }
        writes.add(id)
        try {
          let review
          if (apply === true) {
            review = { ...latest!, outcome: 'accepted' as const, appliedAt: new Date().toISOString() }
          } else {
            const sampleReview = mode === 'sample' && (entry.sampleKey === cedarSampleKey || entry.sampleKey === alderSampleKey)
            const live = !sampleReview && (mode === 'agents' || liveConfigured)
            const proposedDue = live && typeof dueDate === 'string' ? readCoverageDeadline(entry.data.meta.timezone, dueDate, dueTime) : undefined
            const proposal = supplierProposal(entry, proposedDue?.due)
            if (!proposal || proposedDue?.dateOnly) return reject(422, 'Use a numbered invoice and choose an exact local deadline.')
            if (!live && entry.sampleKey !== cedarSampleKey && entry.sampleKey !== alderSampleKey) {
              return reject(422, 'Configure Polza to review supplier replies on this invoice.')
            }
            const clean = (text as string).trim()
            if (latest?.text === clean && latest.proposedDue === proposal.proposedDue && (!live ||
              latest.finding?.bankVersion === supplierBankVersion(entry))) return json({ payment: current })
            if (Date.parse(terms.due) >= Date.parse(proposal.proposedDue)) return reject(422, 'Choose a time later than the current deadline.')
            if ((entry.deadlineReplies?.length ?? 0) >= 20) return reject(422, 'This invoice has reached its 20-reply limit.')
            if (live && !liveConfigured) return reject(503, 'Configure POLZA_API_KEY to run both reviewers.')
            if (live) {
              busy = true
              try {
                review = await runSupplierReplyAgents(entry, proposal, terms.due, clean, supplierMemory(entry, userCases()), modelConfig())
              } finally { busy = false }
            } else review = reviewSupplierReply(proposal, terms.due, clean)
          }
          const savedId = await saveSupplierReview(entry, review, terms, apply === true)
          if (!savedId) return reject(422, 'The current statement could not be used to check the deadline.')
          return json({ payment: summaries().find(item => item.caseId === savedId) })
        } catch (error) { return reject(400, describeError(error)) }
        finally { writes.delete(id) }
      }
      if (revision) {
        const id = revision[1]
        const payment = cases.get(id)
        if (!payment?.data.files || demoCases.has(id)) return reject(404, 'This payment does not have updateable sources.')
        if (userCases().some(entry => entry.previousCaseId === id)) return reject(409, 'This payment has a newer source version. Refresh the calendar.')
        if (writes.has(id) || busy) return reject(409, 'Wait for the current payment operation to finish.')
        if (!payload || typeof payload !== 'object') return reject(400, 'Choose a source to update.')
        const { statementName, statement, bookedOnly, payoutId, payoutProvider, payoutSnapshotId,
          useConfirmedSample, useSquareSample, recheck } = payload as Record<string, unknown>
        if ((useConfirmedSample || useSquareSample) && payment.sampleKey !== 'northstar') return reject(400, 'This payment has no sample statement.')
        const provider = payoutProvider ?? 'stripe'
        if (provider !== 'stripe' && provider !== 'square' && provider !== 'gocardless') return reject(400, 'Choose a supported payout provider.')
        if (payoutId !== undefined && typeof payoutId !== 'string') return reject(400, 'Select a sandbox payout.')
        const snapshot = payoutSnapshots.get(provider)
        if (payoutId !== undefined && (!snapshot || snapshot.snapshotId !== payoutSnapshotId || snapshot.expiresAt <= Date.now())) {
          return reject(409, 'The payout list changed or expired. Load payouts again before attaching.')
        }
        const linked = payoutId === undefined ? undefined : snapshot?.payouts.find(item => item.id === payoutId)
        if (payoutId !== undefined && !linked) return reject(400, 'Refresh the payout provider and select an available payout.')
        const sampleSquare = useSquareSample === true || payment.data.payoutSnapshot?.source === 'square_fixture'
        const bookedSample = useConfirmedSample === true
        if (recheck !== undefined && (typeof recheck !== 'boolean' || (recheck &&
          (useSquareSample || (!linked && !bookedSample && (typeof statement !== 'string' || typeof statementName !== 'string')))))) {
          return reject(400, 'Choose a new statement or a sandbox payout to recheck the payment.')
        }
        const mustRecheck = recheck || payment.deadlineReplies?.some(reply => reply.outcome === 'accepted')
        const prior = mustRecheck ? summaries().find(item => item.caseId === id)?.result : null
        if (mustRecheck && (!prior || prior.payableCents == null || !prior.due)) {
          return reject(422, 'Check the invoice amount and due date first.')
        }
        const replacement = bookedSample ? confirmedExample : useSquareSample === true ? pendingExample : null
        const sampleName = `northstar-bank-${bookedSample ? 'confirmed' : 'pending'}${sampleSquare ? '-square' : ''}.csv`
        writes.add(id)
        try {
          const prepared = await prepareFileRevision(workspaceOutput, payment, {
            statementName: replacement ? sampleName : typeof statementName === 'string' ? statementName : undefined,
            statement: replacement ? sampleSquare ? replacement.replaceAll('po_demo_northstar_1500', squareExampleReference) : replacement
              : typeof statement === 'string' ? statement : undefined,
            bookedOnly: bookedOnly === true,
            payoutSnapshot: useSquareSample === true ? { source: 'square_fixture', retrievedAt: sampleRetrievedAt, payouts: [squareExample] }
              : linked ? { source: snapshot!.source, retrievedAt: snapshot!.retrievedAt, payouts: [linked] } : undefined,
          }, prior)
          if (!prepared) return json({ caseId: id, changed: false })
          await saveImport(workspaceOutput, prepared)
          cases.set(prepared.entry.caseId, prepared.entry)
          return json({ caseId: prepared.entry.caseId, changed: true, rechecked: Boolean(prepared.entry.statementCheck) })
        } catch (error) {
          return reject(400, describeError(error))
        } finally {
          writes.delete(id)
        }
      }
      if (localCheck) {
        const id = localCheck[1]
        const payment = cases.get(id)
        if (demoCases.has(id) || !payment?.data.files) return reject(404, 'Add this payment to the workspace first.')
        if (needsStatementConfirmation(payment.data)) return reject(422, 'Upload a statement with booking statuses or explicitly confirm a booked-only export.')
        if (payment.deadlineReplies?.some(reply => reply.outcome === 'accepted')) return reject(409, 'This example uses the confirmed supplier deadline.')
        if (userCases().some(entry => entry.previousCaseId === id)) return reject(409, 'This payment has a newer source version. Refresh the calendar.')
        if (writes.has(id)) return reject(409, 'A coverage check for this payment is already being saved.')
        let result
        try { result = calculateCoverage(payment.data, payload) }
        catch (error) { return reject(400, describeError(error)) }
        writes.add(id)
        try {
          await saveLocalCheck(localCheckOutput, id, result)
          localChecks.set(id, result)
          return json(result)
        } catch (error) {
          console.error(`Cannot save local coverage check: ${describeError(error)}`)
          return reject(500, 'The coverage check could not be saved locally.')
        } finally {
          writes.delete(id)
        }
      }
      let prepared: Awaited<ReturnType<typeof prepareFileImport>>
      try {
        const { supplierProfileId } = (payload ?? {}) as Record<string, unknown>
        const profile = supplierProfileId ? summaries().find(item => item.supplierProfileId === supplierProfileId) : undefined
        if (supplierProfileId && !profile) return reject(400, 'Choose an existing supplier profile.')
        prepared = await prepareFileImport(profile ? { ...(payload as object), supplier: profile.supplier } : payload,
          undefined, { supplierProfileId: profile?.supplierProfileId })
        if (profile) {
          const name = profile.supplier.trim().toLowerCase()
          const namesSelectedSupplier = prepared.entry.data.supplier.slice(0, 7).some(line =>
            line.text.trim().toLowerCase().replace(/^supplier:\s*/, '') === name)
          if (!namesSelectedSupplier) return reject(422, 'The invoice header does not name the selected supplier profile.')
        }
      } catch (error) {
        return reject(400, describeError(error))
      }
      try {
        const existing = await importFileOnce(prepared)
        if (existing) {
          const current = summaries().find(item => item.caseId === existing.caseId)!
          if (sameUploadedEvidence(existing, prepared.entry)) return json({ ...current, duplicate: true })
          const source = sameSupplierAddendum(existing, prepared.entry) ? 'statement' : 'addendum'
          const message = source === 'statement'
            ? 'This invoice already has a payment card. Use Update bank statement on that card for a new CSV.'
            : 'This invoice already has a payment card with a different supplier addendum. The saved documents remain on that card.'
          return json({ existingCaseId: existing.caseId, payment: current, source, message }, 409)
        }
      } catch (error) {
        console.error(`Cannot save synthetic payment: ${describeError(error)}`)
        return reject(500, 'The payment could not be saved locally.')
      }
      return json(paymentSummary(prepared.entry), 201)
    }
    const selected = cases.get(target[1])
    if (!selected) return reject(404, 'This case is not in the demo library.')
    if (needsStatementConfirmation(selected.data)) return reject(422, 'Confirm booking statuses before running a check.')
    if (busy || batchLocked() || writes.has(target[1])) return reject(409, 'A live run or source update is already in progress.')
    let config
    try { config = modelConfig() } catch (error) { return reject(503, describeError(error)) }

    busy = true
    const { data } = selected
    const audit = createAudit(data.meta.caseId, config.model)
    const connection = new AbortController()
    response.on('close', () => connection.abort())
    response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' })
    const send = (message: object) => {
      if (!response.destroyed) response.write(JSON.stringify(message) + '\n')
    }
    let sentEvents = 0
    let lastAttempts = ''
    const flush = () => {
      const attempts = projectAttempts(audit.attempts)
      const changes = JSON.stringify(attempts)
      const events = projectEvents(data, audit.events.slice(sentEvents))
      sentEvents = audit.events.length
      if (events.length || changes !== lastAttempts) send({ kind: 'progress', events, attempts })
      lastAttempts = changes
    }

    send({ kind: 'start', runId: audit.runId, model: audit.model, sources: [...data.sources.values()],
      bank: data.bank, processor: data.processor, files: data.files, payoutSnapshot: data.payoutSnapshot })
    const timer = setInterval(flush, 80)
    try {
      const agents = await runAgents(data, config, audit, connection.signal)
      const assessment = assess(data.bank, data.processor, agents.commitments.obligation, data.meta.asOf)
      audit.status = 'complete'
      const fullAudit = { ...audit, agents, assessment }
      const recording = makeRecording(data, fullAudit)
      const run = { audit: fullAudit, recording, report: renderReport(data, assessment, agents, audit) }
      completed.set(audit.runId, run)
      let saved = true
      try {
        await mkdir(output, { recursive: true })
        const destination = join(output, `${audit.runId}.json`)
        await writeFile(destination + '.tmp', JSON.stringify(run) + '\n', { flag: 'wx' })
        await rename(destination + '.tmp', destination)
      } catch (error) {
        saved = false
        console.error(`Cannot save run ${audit.runId}: ${describeError(error)}`)
      }
      flush()
      send({ kind: 'complete', recording, saved })
      console.log(`Live run ${audit.runId}: complete`)
    } catch (error) {
      const message = describeError(error).replaceAll(config.apiKey, '[redacted]')
      flush()
      send({ kind: 'error', message })
      console.error(`Live run ${audit.runId}: ${message}`)
    } finally {
      clearInterval(timer)
      busy = false
      if (!response.destroyed) response.end()
    }
  })
  server.on('error', error => {
    console.error(`Cannot open live demo: ${describeError(error)}`)
    process.exitCode = 1
  })
  server.listen(port, '127.0.0.1', () => console.log(`Payment workspace: ${origin}/`))
}

main().catch(error => {
  console.error(`Cannot start live demo: ${describeError(error)}`)
  process.exitCode = 1
})
