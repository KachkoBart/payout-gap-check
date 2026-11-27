import { existsSync } from 'node:fs'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { describeError, modelConfig } from './polza.ts'
import { createReviewTrial, loadReviewWorkload, reviewDemoModel, summarizeReviewTrial } from './review-queue-workload.ts'

async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' }, help: { type: 'boolean', short: 'h' } } })
  if (values.help) {
    console.log('node src/review-queue-benchmark.ts [--out <new directory>] — 104 planned real Polza requests on synthetic data')
    return
  }
  if (!process.env.POLZA_API_KEY && existsSync('.env')) process.loadEnvFile('.env')
  const config = modelConfig({ ...process.env, POLZA_MODEL: reviewDemoModel })
  const tasks = await loadReviewWorkload()
  const startedAt = new Date().toISOString()
  const destination = resolve(values.out ?? join('out', 'review-queue', startedAt.replaceAll(/[:.]/g, '-')))
  await mkdir(dirname(destination), { recursive: true })
  await mkdir(destination)
  delete process.env.MOZAIK_API_KEY
  delete process.env.MOZAIK_PROJECT_KEY
  process.env.MOZAIK_CREDENTIALS_FILE = join(destination, 'cloud-disabled')
  const trials = []
  for (const count of [1, 5, 20]) {
    for (const maxPairs of count === 5 ? [3, 1] : [1, 3]) {
      const mode = maxPairs === 1 ? 'one-pair' : 'adaptive'
      const state = await createReviewTrial(tasks.slice(0, count), maxPairs, config).finish()
      const trial = summarizeReviewTrial(state)
      trials.push(trial)
      await appendFile(join(destination, 'runs.ndjson'), JSON.stringify(trial) + '\n')
      console.log(`${count} · ${mode} · ${trial.exact}/${count} exact · ${(trial.elapsedMs / 1000).toFixed(2)} s · peak ${trial.peakAgents}`)
      if (state.tasks.some(task => /Polza HTTP (401|402)\b/.test(task.error ?? ''))) throw new Error('Polza access or billing was rejected; partial runs are saved.')
    }
  }
  const path = join(destination, 'comparison.json')
  await writeFile(path, JSON.stringify({ version: 1, model: config.model, startedAt, trials }, null, 2) + '\n', { flag: 'wx' })
  console.log(path)
}

main().catch(error => { console.error(describeError(error)); process.exitCode = 1 })
