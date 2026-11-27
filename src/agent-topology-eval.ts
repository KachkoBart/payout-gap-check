import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { measureAttempts } from './agent-count-eval.ts'
import { createAudit, runAgents } from './agents.ts'
import type { RunMode } from './agents.ts'
import { describeError, modelConfig } from './polza.ts'
import type { ModelTrace } from './polza.ts'
import { currentModel, evaluateFinding, loadQualityCases, summarizeTrials } from './quality-eval.ts'

const casesToRun = ['revised', 'wrong-reference', 'split']
const defaultModels = [currentModel, 'openai/gpt-4.1-nano', 'openai/gpt-4o-mini',
  'anthropic/claude-haiku-4.5', 'google/gemini-2.5-flash-lite', 'deepseek/deepseek-v3.2']
const repeats = 2
const modes = ['one-sequential', 'two-sequential', 'two-parallel'] as const
type Mode = typeof modes[number]
const topology: Record<Mode, { participants: 1 | 2; schedule: RunMode }> = {
  'one-sequential': { participants: 1, schedule: 'sequential' },
  'two-sequential': { participants: 2, schedule: 'sequential' },
  'two-parallel': { participants: 2, schedule: 'parallel' },
}
const orders = [[0, 1, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0], [0, 2, 1], [1, 0, 2]]
type WireRequest = { step: string; bodyHash: string; schemaHash: string }
type Trial = Parameters<typeof summarizeTrials>[0][number] & {
  topology: Mode
  requestOverlapMs: number | null
  wire: WireRequest[]
  attempts: Omit<ModelTrace, 'providerRequestId'>[]
}
type Case = Awaited<ReturnType<typeof loadQualityCases>>['cases'][number]
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const exact = (trial: Trial) => Boolean(trial.finding && Object.values(trial.finding.checks).every(Boolean))

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  if (!sorted.length) return null
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
}

async function run(entry: Case, model: string, repeat: number, mode: Mode): Promise<Trial> {
  const config = modelConfig({ ...process.env, POLZA_MODEL: model })
  const { participants, schedule } = topology[mode]
  const audit = createAudit(entry.id, model, schedule)
  const wire: WireRequest[] = []
  const transport: typeof fetch = (url, options) => {
    const body = String(options?.body)
    const format = JSON.parse(body).response_format.json_schema
    wire.push({ step: format.name, bodyHash: hash(body), schemaHash: hash(JSON.stringify(format.schema)) })
    return fetch(url, options)
  }
  const start = performance.now()
  let finding: Trial['finding'] = null
  let requestOverlapMs: number | null = null
  let error: string | null = null
  try {
    const result = await runAgents(entry.data, config, audit, undefined, { participants, transport })
    finding = evaluateFinding(entry.data, entry.expected, result)
    requestOverlapMs = result.requestOverlapMs
  } catch (failure) {
    error = describeError(failure).replaceAll(config.apiKey, '[redacted]')
  }
  return { caseId: entry.id, split: entry.split, model, repeat, topology: mode,
    runId: audit.runId, wallMs: performance.now() - start, error, finding, requestOverlapMs, wire,
    ...measureAttempts(audit.attempts), attempts: audit.attempts.map(({ providerRequestId, ...attempt }) => attempt) }
}

function contrast(trials: Trial[], left: Mode, right: Mode) {
  const matched = trials.filter(trial => trial.topology === left).flatMap(baseline => {
    const compared = trials.find(trial => trial.topology === right && trial.caseId === baseline.caseId && trial.repeat === baseline.repeat)
    return compared ? [{ caseId: baseline.caseId, repeat: baseline.repeat, bothExact: exact(baseline) && exact(compared),
      leftExact: exact(baseline), rightExact: exact(compared), leftMs: baseline.wallMs, rightMs: compared.wallMs }] : []
  })
  const comparable = matched.filter(pair => pair.bothExact)
  return { matched, exactPairs: comparable.length,
    rightFaster: comparable.filter(pair => pair.rightMs < pair.leftMs).length,
    medianReductionPct: median(comparable.map(pair => 100 * (pair.leftMs - pair.rightMs) / pair.leftMs)) }
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    model: { type: 'string', multiple: true } } })
  if (values.help) {
    console.log('node src/agent-topology-eval.ts [--model <provider/model> ...] [--out <new directory>]')
    console.log('Three cases and two repeats per topology. 54 planned requests per selected model.')
    console.log('Without --model, runs all six built-in Polza models.')
    return
  }
  if (!process.env.POLZA_API_KEY && existsSync('.env')) process.loadEnvFile('.env')
  const models = [...new Set(values.model ?? defaultModels)]
  for (const model of models) {
    if (!model.trim()) throw new Error('Pass a non-empty Polza provider/model ID to --model.')
    modelConfig({ ...process.env, POLZA_MODEL: model })
  }
  const { cases, frozenInputs } = await loadQualityCases()
  const dataset = casesToRun.map(id => {
    const entry = cases.find(row => row.id === id)
    if (!entry) throw new Error(`Missing frozen case ${id}`)
    return entry
  })
  const startedAt = new Date().toISOString()
  const output = resolve(values.out ?? join('out', 'agent-topology', startedAt.replaceAll(/[:.]/g, '-')))
  await mkdir(dirname(output), { recursive: true })
  await mkdir(output)
  delete process.env.MOZAIK_API_KEY
  delete process.env.MOZAIK_PROJECT_KEY
  process.env.MOZAIK_CREDENTIALS_FILE = join(output, 'cloud-disabled')
  const runtimeFiles = ['agent-topology-eval.ts', 'agent-count-eval.ts', 'quality-eval.ts', 'agents.ts',
    'cash.ts', 'evidence.ts', 'document-import.ts', 'findings.ts', 'polza.ts', '../package-lock.json']
  const runtimeHashes = Object.fromEntries(await Promise.all(runtimeFiles.map(async file =>
    [file, hash((await readFile(new URL(file, import.meta.url), 'utf8')).replaceAll('\r\n', '\n'))])))
  const trials: Trial[] = []
  const totalTrials = models.length * repeats * dataset.length * modes.length
  for (let repeat = 1; repeat <= repeats; repeat++) {
    for (const [index, entry] of dataset.entries()) {
      const block = (repeat - 1) * dataset.length + index
      for (const [modelIndex, model] of models.entries()) {
        for (const position of orders[(block + modelIndex) % orders.length]) {
          const mode = modes[position]
          const trial = await run(entry, model, repeat, mode)
          trials.push(trial)
          await appendFile(join(output, 'trials.ndjson'), JSON.stringify(trial) + '\n')
          console.log(`${trials.length}/${totalTrials} · ${model} · ${entry.id} · ${mode} · ${trial.error ?? (exact(trial) ? 'exact' : 'mismatch')}`)
          if (trial.error && /Polza HTTP (401|402)\b/.test(trial.error)) {
            throw new Error('Polza rejected access or billing. Partial trials are in trials.ndjson.')
          }
        }
      }
    }
  }
  const summary = Object.fromEntries(models.map(model => {
    const modelTrials = trials.filter(trial => trial.model === model)
    const results = Object.fromEntries(modes.map(mode => {
      const group = modelTrials.filter(trial => trial.topology === mode)
      return [mode, { ...summarizeTrials(group), medianAllMs: median(group.map(trial => trial.wallMs)),
        wrongDecisions: group.filter(trial => trial.finding?.checks.decision === false).length,
        medianOverlapMs: median(group.flatMap(trial => trial.requestOverlapMs === null ? [] : [trial.requestOverlapMs])) }]
    }))
    return [model, { results, identity: contrast(modelTrials, 'one-sequential', 'two-sequential'),
      concurrency: contrast(modelTrials, 'two-sequential', 'two-parallel') }]
  }))
  const report = { version: 1, startedAt, endedAt: new Date().toISOString(), models, repeats,
    cases: dataset.map(({ id, split, expected }) => ({ id, split, expected })), frozenInputs, runtimeHashes, summary, trials }
  await writeFile(join(output, 'comparison.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  console.log(join(output, 'comparison.json'))
}

main().catch(error => { console.error(describeError(error)); process.exitCode = 1 })
