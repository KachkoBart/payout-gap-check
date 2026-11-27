import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { loadCase } from './evidence.ts'
import { renderReport } from './report.ts'
import type { ManualReview } from './report.ts'
import type { AgentResult, Audit } from './agents.ts'
import type { assess } from './cash.ts'

const directory = new URL('../evidence/live-polza/', import.meta.url)
const read = (file: string) => readFile(new URL(file, directory), 'utf8')
const [data, auditJson, reviewJson] = await Promise.all([
  loadCase(fileURLToPath(new URL('../cases/weekend-restock/', import.meta.url))),
  read('audit.json'),
  read('manual-review.json'),
])
const audit = JSON.parse(auditJson) as Audit & { agents: AgentResult; assessment: ReturnType<typeof assess> }
const review = JSON.parse(reviewJson) as ManualReview
if (audit.status !== 'complete' || audit.caseId !== data.meta.caseId || review.caseId !== data.meta.caseId) {
  throw new Error('The recorded run and independent review must describe the demo case')
}
const destination = new URL('report.html', directory)
await writeFile(destination, renderReport(data, audit.assessment, audit.agents, audit, review), 'utf8')
console.log(`Recorded demo: ${fileURLToPath(destination)}`)
