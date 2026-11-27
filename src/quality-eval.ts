import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createAudit, runAgents } from './agents.ts'
import type { AgentResult } from './agents.ts'
import { assess } from './cash.ts'
import type { Payout, Receipt } from './cash.ts'
import { parseFilePayment, readFilePayment } from './document-import.ts'
import { caseDocumentNames, loadCase } from './evidence.ts'
import type { CaseData } from './evidence.ts'
import { describeError, modelConfig } from './polza.ts'

export const currentModel = 'openai/gpt-4.1-mini'
const repeats = 2
const root = new URL('../', import.meta.url)
const evidencePath = 'evidence/quality/'
const samplesPath = 'cases/product-samples/'
const datasetPath = evidencePath + 'expectations.json'
const frozenInputsPath = evidencePath + 'input-sha256.json'
const ratesPath = evidencePath + 'polza-rates.json'
const sampleIndexPath = samplesPath + 'workspace.json'
const runtimePaths = ['src/agents.ts', 'src/cash.ts', 'src/document-import.ts', 'src/evidence.ts',
  'src/findings.ts', 'src/polza.ts', 'src/quality-eval.ts', 'package-lock.json', ratesPath]

type Assessment = ReturnType<typeof assess>
type Expected = {
  status: Assessment['status']
  grossCents: number | null
  advanceCents: number | null
  payableCents: number | null
  cashCents: number
  gapCents: number | null
  due: string | null
  dateOnly: boolean
  invoiceSource: string | null
  deadlineSource: string | null
  advanceSource: string | null
  receiptId: string
  receiptKind: Receipt['kind']
  bankId: string | null
  reviewEvidence: string[][]
}
type Sample = {
  supplier: string; title?: string; plannedDate?: string
  invoice: string; statement: string; addendum?: string; payout?: Payout
}
type Entry = { id: string; split: 'development' | 'holdout'; expected: Expected }
  & ({ sample: string } | { fixture: string } | { files: Sample })
type Dataset = { version: number; frozenOn: string; cases: Entry[] }
type LoadedCase = { id: string; split: Entry['split']; expected: Expected; data: CaseData }
type CatalogRates = {
  observedOn: string
  rubPerMillion: Record<string, { input: number; output: number; source: string }>
}

async function json<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(new URL(file, root), 'utf8')) as T
}

async function digest(file: string) {
  const bytes = await readFile(new URL(file, root))
  const content = file.endsWith('.pdf') ? bytes : bytes.toString('utf8').replaceAll('\r\n', '\n')
  return createHash('sha256').update(content).digest('hex')
}

async function hashes(paths: string[]) {
  return Object.fromEntries(await Promise.all(paths.map(async path => [path, await digest(path)] as const)))
}

async function loadSample(files: Sample, id: string) {
  const names = [files.invoice, files.statement, ...(files.addendum ? [files.addendum] : [])]
  const [invoice, statement, addendum] = await Promise.all(names.map(name => readFile(new URL(samplesPath + name, root))))
  const payment = readFilePayment({
    supplier: files.supplier, title: files.title, plannedDate: files.plannedDate, synthetic: true,
    invoiceName: files.invoice, invoiceBase64: invoice.toString('base64'),
    statementName: files.statement, statement: statement.toString('utf8'),
    ...(addendum ? { addendumName: files.addendum, addendumBase64: addendum.toString('base64') } : {}),
    ...(files.payout ? { payoutSnapshot: {
      source: 'synthetic_fixture', retrievedAt: '2026-11-27T00:00:00Z', payouts: [files.payout],
    } } : {}),
  })
  return parseFilePayment(payment, id)
}

export async function loadQualityCases() {
  const [dataset, frozenInputs, samples] = await Promise.all([
    json<Dataset>(datasetPath), json<Record<string, string>>(frozenInputsPath), json<(Sample & { key: string })[]>(sampleIndexPath),
  ])
  if (dataset.cases.length !== 6 || dataset.cases.filter(row => row.split === 'holdout').length !== 2
    || new Set(dataset.cases.map(row => row.id)).size !== 6) throw new Error('Expected six frozen cases with two holdouts.')
  const cases = await Promise.all(dataset.cases.map(async (entry): Promise<LoadedCase> => {
    if ('fixture' in entry) {
      for (const name of caseDocumentNames) assertFrozen(`cases/${entry.fixture}/${name}`)
      return { ...entry, data: await loadCase(fileURLToPath(new URL(`cases/${entry.fixture}`, root))) }
    }
    const files = 'files' in entry ? entry.files : samples.find(sample => sample.key === entry.sample)
    if (!files) throw new Error(`Unknown workspace sample ${entry.id}`)
    for (const name of [files.invoice, files.statement, files.addendum]) if (name) assertFrozen(samplesPath + name)
    return { ...entry, data: await loadSample(files, entry.id) }
  }))
  assertFrozen(datasetPath)
  assertFrozen(sampleIndexPath)
  const actual = await hashes(Object.keys(frozenInputs))
  for (const [path, hash] of Object.entries(frozenInputs)) {
    if (actual[path] !== hash) throw new Error(`Frozen evaluation input changed: ${path}`)
  }
  return { dataset, frozenInputs, cases }

  function assertFrozen(path: string) {
    if (!Object.hasOwn(frozenInputs, path)) throw new Error(`Evaluation input was not frozen: ${path}`)
  }
}

export function etaBaseline({ data, expected }: LoadedCase) {
  if (expected.due === null || expected.payableCents === null) return 'unknown'
  const cutoffDate = expected.due.slice(0, 10)
  const estimated = data.processor.payouts.filter(payout =>
    payout.amount > 0 && payout.arrival_date && payout.arrival_date < cutoffDate
    && !['canceled', 'failed'].includes(payout.status))
  const etaCash = estimated.reduce((cash, payout) => cash + payout.amount, expected.cashCents)
  return etaCash >= expected.payableCents ? 'covered' : 'gap'
}

export function evaluateFinding(data: CaseData, expected: Expected, agents: AgentResult) {
  const { commitments: terms, verification } = agents
  const assessment = assess(data.bank, data.processor, terms.obligation, data.meta.asOf)
  const payableCents = terms.obligation.status === 'known' ? terms.obligation.payableCents : null
  const receipt = assessment.receipts.find(row => row.id === expected.receiptId)
  const citations = {
    invoice: terms.invoiceSource, cutoff: terms.deadlineSource, advance: terms.advanceSource,
    review: verification.sources,
  }
  const checks = {
    decision: assessment.status === expected.status,
    amounts: terms.grossCents === expected.grossCents && terms.advanceCents === expected.advanceCents
      && payableCents === expected.payableCents && assessment.cashCents === expected.cashCents
      && assessment.gapCents === expected.gapCents,
    deadline: assessment.due === expected.due && Boolean(terms.dateOnly) === expected.dateOnly,
    citations: citations.invoice === expected.invoiceSource && citations.cutoff === expected.deadlineSource
      && citations.advance === expected.advanceSource && citations.review.every(id => data.sources.has(id))
      && expected.reviewEvidence.every(group => group.some(id => citations.review.includes(id))),
    payoutProof: receipt?.kind === expected.receiptKind && receipt.bankId === expected.bankId
      && verification.id === expected.receiptId && verification.bankId === expected.bankId
      && verification.conclusion === (expected.bankId ? 'bank_evidence_present' : 'no_bank_proof'),
  }
  return {
    checks, expectedStatus: expected.status, actualStatus: assessment.status,
    falseCovered: assessment.status === 'covered' && expected.status !== 'covered',
    grossCents: terms.grossCents, advanceCents: terms.advanceCents,
    payableCents, cashCents: assessment.cashCents, gapCents: assessment.gapCents, due: assessment.due,
    dateOnly: Boolean(terms.dateOnly), receipt, verification, citations,
  }
}

type Trial = {
  caseId: string; split: Entry['split']; repeat: number; model: string; wallMs: number; runId: string
  retries: number; failedRequests: number; requests: number; providerCostRub: number | null
  billedRequests: number; providerCostRubReported: number
  inputTokens: number | null; outputTokens: number | null
  finding: ReturnType<typeof evaluateFinding> | null; error: string | null
}

function median(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function sumComplete(values: (number | null | undefined)[]) {
  return values.length && values.every(value => typeof value === 'number')
    ? (values as number[]).reduce((total, value) => total + value, 0) : null
}

export function summarizeTrials(trials: Trial[]) {
  const passed = (name: keyof NonNullable<Trial['finding']>['checks']) =>
    trials.filter(trial => trial.finding?.checks[name]).length
  const complete = trials.filter(trial => trial.finding)
  const falseCovered = complete.filter(trial => trial.finding?.falseCovered).length
  const exact = complete.filter(trial => Object.values(trial.finding!.checks).every(Boolean)).length
  return {
    trials: trials.length, complete: complete.length, exact, falseCovered,
    amountsCorrect: passed('amounts'), deadlinesCorrect: passed('deadline'), validCitations: passed('citations'),
    payoutProofCorrect: passed('payoutProof'), errors: trials.length - complete.length,
    requests: trials.reduce((count, trial) => count + trial.requests, 0),
    retries: trials.reduce((count, trial) => count + trial.retries, 0),
    failedRequests: trials.reduce((count, trial) => count + trial.failedRequests, 0),
    medianCompletedMs: complete.length ? median(complete.map(trial => trial.wallMs)) : null,
    providerCostRub: sumComplete(trials.map(trial => trial.providerCostRub)),
    billedRequests: trials.reduce((count, trial) => count + trial.billedRequests, 0),
    providerCostRubReported: trials.reduce((total, trial) => total + trial.providerCostRubReported, 0),
    inputTokens: sumComplete(trials.map(trial => trial.inputTokens)),
    outputTokens: sumComplete(trials.map(trial => trial.outputTokens)),
    passesQualityGate: trials.length > 0 && falseCovered === 0 && exact === trials.length,
  }
}

async function compare(cases: LoadedCase[], candidate: string, output: string) {
  const models = [currentModel, candidate]
  if (candidate === currentModel) throw new Error('Choose a different Polza model for comparison.')
  if (existsSync('.env')) process.loadEnvFile('.env')
  const configs = new Map(models.map(model => [model, modelConfig({ ...process.env, POLZA_MODEL: model })]))
  delete process.env.MOZAIK_API_KEY
  delete process.env.MOZAIK_PROJECT_KEY
  process.env.MOZAIK_CREDENTIALS_FILE = join(output, 'cloud-disabled')
  const trials: Trial[] = []
  for (let repeat = 1; repeat <= repeats; repeat++) {
    for (const [index, entry] of cases.entries()) {
      const order = (index + repeat) % 2 ? models : models.slice().reverse()
      for (const model of order) {
        const config = configs.get(model)!
        const audit = createAudit(entry.id, model)
        const started = performance.now()
        let finding: Trial['finding'] = null
        let error: string | null = null
        try {
          finding = evaluateFinding(entry.data, entry.expected, await runAgents(entry.data, config, audit))
        } catch (failure) {
          error = describeError(failure).replaceAll(config.apiKey, '[redacted]')
        }
        const trial: Trial = {
          caseId: entry.id, split: entry.split, repeat, model, wallMs: performance.now() - started, runId: audit.runId,
          finding, error, requests: audit.attempts.length,
          retries: audit.attempts.filter(attempt => attempt.attempt > 1).length,
          failedRequests: audit.attempts.filter(attempt => !attempt.ok).length,
          providerCostRub: sumComplete(audit.attempts.map(attempt => attempt.costRub)),
          billedRequests: audit.attempts.filter(attempt => typeof attempt.costRub === 'number').length,
          providerCostRubReported: audit.attempts.reduce((total, attempt) => total + (attempt.costRub ?? 0), 0),
          inputTokens: sumComplete(audit.attempts.map(attempt => attempt.inputTokens)),
          outputTokens: sumComplete(audit.attempts.map(attempt => attempt.outputTokens)),
        }
        trials.push(trial)
        await appendFile(join(output, 'trials.ndjson'), JSON.stringify(trial) + '\n')
        const result = error ?? (finding && Object.values(finding.checks).every(Boolean) ? 'exact' : 'mismatch')
        console.log(`Repeat ${repeat} · ${entry.id} · ${model} · ${result}`)
      }
    }
  }
  return { trials, summary: Object.fromEntries(models.map(model =>
    [model, summarizeTrials(trials.filter(trial => trial.model === model))])) }
}

async function main() {
  const { values } = parseArgs({ options: {
    'compare-with': { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean', short: 'h' },
  } })
  if (values.help) {
    console.log('Usage: node src/quality-eval.ts [--compare-with <cheaper-provider/model>] [--out <directory>]')
    console.log('Without --compare-with, only the local ETA baseline runs. Live mode makes 24 case runs.')
    return
  }
  const { dataset, frozenInputs, cases } = await loadQualityCases()
  const baseline = cases.map(entry => {
    const status = etaBaseline(entry)
    return { caseId: entry.id, split: entry.split, expectedStatus: entry.expected.status, status,
      falseCovered: status === 'covered' && entry.expected.status !== 'covered' }
  })
  if (!values['compare-with']) {
    console.log(JSON.stringify({ dataset: dataset.version, baseline }, null, 2))
    return
  }
  const startedAt = new Date().toISOString()
  const output = resolve(values.out ?? 'out/quality', randomUUID())
  const [runtimeHashes, catalogRates] = await Promise.all([hashes(runtimePaths), json<CatalogRates>(ratesPath)])
  await mkdir(output, { recursive: true })
  console.log(`Evaluation output: ${output}`)
  const result = await compare(cases, values['compare-with'], output)
  const finalHashes = await hashes([...runtimePaths, ...Object.keys(frozenInputs)])
  const freezeIntact = Object.entries({ ...runtimeHashes, ...frozenInputs }).every(([path, hash]) =>
    finalHashes[path] === hash)
  const pricing = Object.fromEntries(Object.entries(result.summary).map(([model, summary]) => {
    const rates = catalogRates.rubPerMillion[model]
    const estimate = rates && summary.inputTokens !== null && summary.outputTokens !== null && summary.providerCostRub === null
      ? (rates.input * summary.inputTokens + rates.output * summary.outputTokens) / 1_000_000 : null
    return [model, { rates: rates ?? null, estimatedRubAtCatalogRates: estimate }]
  }))
  const report = {
    startedAt, datasetVersion: dataset.version, frozenOn: dataset.frozenOn, repeats, runtimeHashes,
    frozenInputs, freezeIntact, baseline, summary: result.summary, trials: result.trials,
    pricing: { observedOn: catalogRates.observedOn, currency: 'RUB', models: pricing },
  }
  await writeFile(join(output, 'comparison.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  console.log(JSON.stringify({ freezeIntact, summary: result.summary }, null, 2))
  if (!freezeIntact || Object.values(result.summary).some(summary => !summary.passesQualityGate)) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(`Cannot run quality evaluation: ${describeError(error)}`)
    process.exitCode = 1
  })
}
