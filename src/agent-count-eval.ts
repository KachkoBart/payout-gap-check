import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createAudit, runAgents } from './agents.ts'
import type { AgentResult } from './agents.ts'
import { toText } from './evidence.ts'
import type { CaseData } from './evidence.ts'
import { fileCommitmentSchema, validateCommitment, validateReview } from './findings.ts'
import type { Question } from './findings.ts'
import { describeError, modelConfig, requestModel } from './polza.ts'
import type { ModelConfig, ModelTrace } from './polza.ts'
import { currentModel, evaluateFinding, loadQualityCases, summarizeTrials } from './quality-eval.ts'

const caseIds = ['revised', 'wrong-reference', 'split']
const modes = ['single', 'pair'] as const
const repeats = 2
type Mode = typeof modes[number]
type Trial = Parameters<typeof summarizeTrials>[0][number] & {
  mode: Mode
  requestOverlapMs: number | null
  attempts: Omit<ModelTrace, 'providerRequestId'>[]
}

const singleInstruction = `You are the single analyst for this synthetic supplier payment case. Use only the included evidence and record IDs.
In terms, report the active gross invoice amount in integer EUR cents, any explicitly credited advance, and the active supplier cutoff.
Use a changed deadline only if the addendum explicitly authorizes a change for this invoice. Return unknown and cite the conflicting records
if amount or deadline cannot be established. Use local ISO date and time with seconds and explicit offset. For a date without time use local midnight.
Cite the printed supplier name with its line ID or set both supplier fields to null. Use 0 and null advanceSource when no advance is documented.
Set memoSource and challengedId to null. Leave uncertainties empty for known terms.
In review, check the named payout against the determined cutoff and the statement observation time. A bank link requires exactly one observed
booked row with the exact payout ID or explicit bank reference and the full signed amount, by both times when a cutoff is known.
Equal amounts or nearby dates without the matching reference do not qualify. Multiple rows that add up to the amount cannot form a single link.
For a confirmed link report bank_evidence_present and cite the matched row. Otherwise report no_bank_proof and null bankId. Cite the exact rows
needed to support the determination, including same-amount rows with another reference or all parts of an apparent split when present.
Report evidence only. The shared ledger will calculate available cash and the shortfall.`

const clarifiedInstruction = `Use bare record IDs in every source field: write PDF-P1-L6 or CSV-R3 with no surrounding brackets.
Judge payment proof for the named payout independently of invoice coverage. Compare the bank movement with the stated payout amount.
A matching booked movement for that amount can prove the payout even when the invoice total differs.
In review.sources cite same-amount booked rows with a different reference when present and explain why they do not match.`

function onlyPayout(data: CaseData) {
  const { payouts, reserves } = data.processor
  if (!data.files || payouts.length !== 1 || reserves.length) throw new Error('Expected one payout and a PDF/CSV case.')
  return payouts[0]
}

export function validateSingleAnswer(data: CaseData, answer: { terms: unknown; review: unknown }): AgentResult {
  const commitments = validateCommitment(answer.terms, data)
  const payout = onlyPayout(data)
  const question: Question = { id: payout.id, amountCents: payout.amount, memo: null,
    due: commitments.obligation.status === 'known' ? commitments.obligation.due : null }
  return { commitments, question, verification: validateReview(answer.review, data, question),
    receipts: { claims: [], reason: 'Bank evidence is in the combined review.' }, requestOverlapMs: 0, generationOverlapMs: 0 }
}

async function runSingle(data: CaseData, config: ModelConfig, attempts: ModelTrace[], clock: () => number,
  runId: string, clarified: boolean) {
  const payout = onlyPayout(data)
  const reviewFields = {
    id: { enum: [payout.id] }, conclusion: { enum: ['bank_evidence_present', 'no_bank_proof'] },
    bankId: { type: ['string', 'null'] }, sources: { type: 'array', items: { type: 'string' } },
    reason: { type: 'string', minLength: 1 },
  }
  const schema = { type: 'object', required: ['terms', 'review'], additionalProperties: false, properties: {
    terms: fileCommitmentSchema,
    review: { type: 'object', properties: reviewFields, required: Object.keys(reviewFields), additionalProperties: false },
  } }
  const { timezone, asOf, shop } = data.meta
  const evidence = toText(data.sources.values())
  const answer = await requestModel(config, {
    role: 'commitments', stage: 'initial', agentId: 'single-analyst', loopId: runId,
    system: clarified ? `${singleInstruction}\n${clarifiedInstruction}` : singleInstruction, schema,
    prompt: `Synthetic store: ${shop}; local zone: ${timezone}; observed as of: ${asOf}.
Numeric date order is ${data.files!.dateOrder}. Local offset at statement observation is ${asOf.slice(19)}.
Check payout ${payout.id} (${payout.amount} EUR cents).

${evidence}`,
  }, attempts, clock)
  return validateSingleAnswer(data, JSON.parse(answer))
}

export function measureAttempts(attempts: Pick<ModelTrace, 'costRub' | 'inputTokens' | 'outputTokens' | 'attempt' | 'ok'>[]) {
  function sum(field: 'costRub' | 'inputTokens' | 'outputTokens') {
    const values = attempts.map(attempt => attempt[field])
    return values.length && values.every(value => typeof value === 'number')
      ? values.reduce((total, value) => total + value, 0) : null
  }
  const billed = attempts.flatMap(attempt => typeof attempt.costRub === 'number' ? [attempt.costRub] : [])
  return {
    requests: attempts.length, retries: attempts.filter(attempt => attempt.attempt > 1).length,
    failedRequests: attempts.filter(attempt => !attempt.ok).length, billedRequests: billed.length,
    providerCostRubReported: billed.reduce((total, cost) => total + cost, 0), providerCostRub: sum('costRub'),
    inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'),
  }
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    'single-clarified': { type: 'boolean' } } })
  if (values.help) {
    console.log('node src/agent-count-eval.ts [--out <new directory>] [--single-clarified]')
    console.log('Polza live comparison on three frozen cases, two repeats per mode, 24 planned requests.')
    console.log('--single-clarified runs only the clarified one-call baseline, 6 planned requests.')
    return
  }
  if (!process.env.POLZA_API_KEY && existsSync('.env')) process.loadEnvFile('.env')
  const config = modelConfig({ ...process.env, POLZA_MODEL: currentModel })
  const clarified = values['single-clarified'] === true
  const runModes = clarified ? ['single'] as const : modes
  const { cases, frozenInputs } = await loadQualityCases()
  const dataset = caseIds.map(id => {
    const entry = cases.find(item => item.id === id)
    if (!entry) throw new Error(`Missing frozen case ${id}`)
    onlyPayout(entry.data)
    return entry
  })
  const startedAt = new Date().toISOString()
  const output = resolve(values.out ?? join('out', 'agent-count', startedAt.replaceAll(/[:.]/g, '-')))
  await mkdir(dirname(output), { recursive: true })
  await mkdir(output)
  delete process.env.MOZAIK_API_KEY
  delete process.env.MOZAIK_PROJECT_KEY
  process.env.MOZAIK_CREDENTIALS_FILE = join(output, 'cloud-disabled')
  const runtimeFiles = ['agent-count-eval.ts', 'quality-eval.ts', 'agents.ts', 'cash.ts',
    'evidence.ts', 'document-import.ts', 'findings.ts', 'polza.ts', '../package-lock.json']
  const runtimeHashes = Object.fromEntries(await Promise.all(runtimeFiles.map(async file => {
    const code = await readFile(new URL(file, import.meta.url), 'utf8')
    return [file, createHash('sha256').update(code.replaceAll('\r\n', '\n')).digest('hex')]
  })))
  const trials: Trial[] = []
  for (let repeat = 1; repeat <= repeats; repeat++) {
    for (const [index, entry] of dataset.entries()) {
      const order = (index + repeat) % 2 ? runModes : [...runModes].reverse()
      for (const mode of order) {
        const runId = randomUUID()
        const audit = createAudit(entry.id, currentModel)
        const start = performance.now()
        const clock = () => performance.now() - start
        let finding: Trial['finding'] = null
        let requestOverlapMs: number | null = null
        let error: string | null = null
        try {
          const result = mode === 'single' ? await runSingle(entry.data, config, audit.attempts, clock, runId, clarified)
            : await runAgents(entry.data, config, audit)
          requestOverlapMs = result.requestOverlapMs
          finding = evaluateFinding(entry.data, entry.expected, result)
        } catch (failure) {
          error = describeError(failure).replaceAll(config.apiKey, '[redacted]')
        }
        const trial: Trial = { caseId: entry.id, split: entry.split, mode, repeat, model: currentModel,
          wallMs: clock(), runId: mode === 'pair' ? audit.runId : runId, requestOverlapMs, finding, error,
          ...measureAttempts(audit.attempts), attempts: audit.attempts.map(({ providerRequestId, ...attempt }) => attempt) }
        trials.push(trial)
        await appendFile(join(output, 'trials.ndjson'), JSON.stringify(trial) + '\n')
        const result = error ?? (finding && Object.values(finding.checks).every(Boolean) ? 'exact' : 'mismatch')
        console.log(`Repeat ${repeat} · ${entry.id} · ${mode} · ${result}`)
        if (error && /Polza HTTP (401|402|403)\b/.test(error)) throw new Error('Polza rejected access or billing. Comparison stopped.')
      }
    }
  }
  const summary = Object.fromEntries(runModes.map(mode => {
    const results = trials.filter(trial => trial.mode === mode)
    const times = results.map(trial => trial.wallMs).sort((left, right) => left - right)
    const medianAllMs = (times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2
    return [mode, { ...summarizeTrials(results), medianAllMs,
      wrongDecisions: results.filter(trial => trial.finding?.checks.decision === false).length }]
  }))
  const report = { version: 1, startedAt, endedAt: new Date().toISOString(), model: currentModel,
    singlePrompt: clarified ? 'clarified' : 'initial',
    cases: dataset.map(({ id, split, expected }) => ({ id, split, expected })), repeats, frozenInputs, runtimeHashes, summary, trials }
  await writeFile(join(output, 'comparison.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  console.log(JSON.stringify(summary, null, 2))
  console.log(join(output, 'comparison.json'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(describeError(error)); process.exitCode = 1 })
}
