import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createAudit, runAgents } from './agents.ts'
import type { RunMode } from './agents.ts'
import { assess } from './cash.ts'
import { loadCase } from './evidence.ts'
import { describeError, modelConfig } from './polza.ts'
import { summarizePairs } from './benchmark-result.ts'
import type { BenchPair, Benchmark } from './benchmark-result.ts'

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env')
  const config = modelConfig()
  const data = await loadCase('cases/weekend-restock')
  const runId = randomUUID()
  const startedAt = new Date().toISOString()
  const sourceDigest = createHash('sha256').update(JSON.stringify({
    meta: data.meta, sources: [...data.sources.values()],
  })).digest('hex')
  delete process.env.MOZAIK_API_KEY
  delete process.env.MOZAIK_PROJECT_KEY
  process.env.MOZAIK_CREDENTIALS_FILE = join(tmpdir(), `cash-gap-benchmark-${runId}`)
  const output = resolve('out', 'benchmarks', runId)
  await mkdir(output, { recursive: true })
  const pairs: BenchPair[] = []

  for (let number = 1; number <= 3; number++) {
    const modes: RunMode[] = number % 2 ? ['parallel', 'sequential'] : ['sequential', 'parallel']
    const pair: BenchPair = { number, runs: [] }
    pairs.push(pair)
    for (const mode of modes) {
      const audit = createAudit(data.meta.caseId, config.model, mode)
      const start = performance.now()
      try {
        const agents = await runAgents(data, config, audit)
        const assessment = assess(data.bank, data.processor, agents.commitments.obligation, data.meta.asOf)
        const wallMs = performance.now() - start
        audit.status = 'complete'
        pair.runs.push({ mode, wallMs, audit: { ...audit, agents, assessment } })
        console.log(`Pair ${number} · ${mode} · ${(wallMs / 1000).toFixed(3)} s · gap cents ${assessment.gapCents} · overlap ${agents.requestOverlapMs.toFixed(3)} ms`)
      } catch (error) {
        const wallMs = performance.now() - start
        audit.status = 'failed'
        const message = describeError(error).replaceAll(config.apiKey, '[redacted]')
        pair.runs.push({ mode, wallMs, error: message })
        await writeFile(join(output, `failed-${number}-${mode}.json`), JSON.stringify({ ...audit, error: message }, null, 2) + '\n')
        console.error(`Pair ${number} · ${mode} · ${message}`)
      }
    }
  }

  const summary = summarizePairs(pairs)
  const evidence: Benchmark = { runId, caseId: data.meta.caseId, model: config.model, startedAt, sourceDigest, pairs, summary }
  const file = join(output, 'comparison.json')
  await writeFile(file, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' })
  console.log(`Benchmark evidence: ${file}`)
  console.log(JSON.stringify({ ...summary, compared: summary.compared.length }))
  if (summary.incompletePairs || summary.matchedPairs !== pairs.length) process.exitCode = 1
}

main().catch(error => {
  console.error(`Cannot run benchmark: ${describeError(error)}`)
  process.exitCode = 1
})
