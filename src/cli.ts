import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { assess } from './cash.ts'
import { loadCase } from './evidence.ts'
import { createAudit, runAgents } from './agents.ts'
import { describeError, modelConfig } from './polza.ts'
import { money, renderReport } from './report.ts'

async function main() {
  const { values } = parseArgs({ options: {
    case: { type: 'string' }, out: { type: 'string' },
    'timeout-ms': { type: 'string' }, help: { type: 'boolean', short: 'h' },
  } })
  if (values.help) {
    console.log('Usage: npm.cmd start -- [--case <directory>] [--out <directory>] [--timeout-ms <ms>]')
    return
  }
  const base = resolve(values.out || 'out')
  const input = resolve(values.case || 'cases/weekend-restock')
  if (existsSync('.env')) process.loadEnvFile('.env')
  const config = modelConfig({
    ...process.env,
    CASH_GAP_REQUEST_TIMEOUT_MS: values['timeout-ms'] ?? process.env.CASH_GAP_REQUEST_TIMEOUT_MS,
  })
  const data = await loadCase(input)
  const audit = createAudit(data.meta.caseId, config.model)
  const output = join(base, `${audit.caseId}-${audit.runId}`)
  await mkdir(output, { recursive: true })
  // Mozaik's cloud SDK can use cached credentials. Keep this CLI process local.
  delete process.env.MOZAIK_API_KEY
  delete process.env.MOZAIK_PROJECT_KEY
  process.env.MOZAIK_CREDENTIALS_FILE = join(output, 'cloud-disabled')
  const file = (name: string) => join(output, name)
  const write = (name: string, value: string) => writeFile(file(name), value, { encoding: 'utf8', flag: 'wx' })
  console.log(`Case ${audit.caseId} | run ${audit.runId} | ${audit.provider} · ${audit.model}`)
  try {
    const agents = await runAgents(data, config, audit)
    const assessment = assess(data.bank, data.processor, agents.commitments.obligation, data.meta.asOf)
    const html = renderReport(data, assessment, agents, audit)
    audit.status = 'complete'
    await write('audit.json', JSON.stringify({ ...audit, agents, assessment }, null, 2) + '\n')
    await write('report.html', html)
    console.log(`Observed bank funds: ${money(assessment.cashCents)}`)
    console.log(assessment.gapCents === null ? 'Dated shortfall: unresolved'
      : `Confirmed-funds shortfall: ${money(assessment.gapCents)} | supplier cutoff ${assessment.due}`)
    console.log(`Two initial model requests overlapped for ${(agents.requestOverlapMs / 1000).toFixed(3)} s; first-to-last token overlap ${(agents.generationOverlapMs / 1000).toFixed(3)} s`)
    console.log(`HTML report: ${file('report.html')}`)
    console.log(`Audit: ${file('audit.json')}`)
  } catch (error) {
    audit.status = 'failed'
    audit.error = describeError(error)
    await write('failure.json', JSON.stringify(audit, null, 2) + '\n')
    console.error(`Run failed: ${audit.error}`)
    console.error(`Failure audit: ${file('failure.json')}`)
    process.exitCode = 1
  }
}

main().catch(error => {
  console.error(`Cannot start case: ${describeError(error)}`)
  process.exitCode = 1
})
