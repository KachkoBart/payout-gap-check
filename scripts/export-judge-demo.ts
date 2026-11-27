import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { calculateCoverage } from '../src/local-check.ts'
import { alderSampleKey, cedarSampleKey, reviewSupplierReply, supplierProposal } from '../src/supplier-reply.ts'
import { calculateSharedCash, prepareFileImport } from '../src/workspace.ts'

type Sample = { key: string; supplier: string; invoice: string; statement: string; plannedDate: string;
  check?: { amount: string; dueDate: string; dueTime: string } }

const source = new URL('../cases/product-samples/', import.meta.url)
const evidence = new URL('../evidence/review-queue/', import.meta.url)

export async function buildJudgeDemo() {
  const [manifest, sampleReplies, browserRun, benchmark] = await Promise.all([
    readFile(new URL('extra-workspace.json', source), 'utf8').then(text => JSON.parse(text) as Sample[]),
    readFile(new URL('cedar-replies.json', source), 'utf8').then(text => JSON.parse(text) as { proposal: string; approval: string }),
    readFile(new URL('browser-run.json', evidence), 'utf8').then(text => JSON.parse(text) as { trial: {
      elapsedMs: number; peakAgents: number; exact: number; count: number;
      timeline: { atMs: number; agents: number; capacity: number; running: number; waiting: number; ready: number; failed: number }[]
    } }),
    readFile(new URL('comparison.json', evidence), 'utf8').then(text => JSON.parse(text) as {
      trials: { count: number; mode: string; elapsedMs: number; peakAgents: number; exact: number }[]
    }),
  ])
  const bills = await Promise.all([alderSampleKey, cedarSampleKey].map(async key => {
    const sample = manifest.find(item => item.key === key)
    if (!sample?.check) throw Error(`Missing verified fixture for ${key}`)
    const [invoice, statement] = await Promise.all([
      readFile(new URL(sample.invoice, source)),
      readFile(new URL(sample.statement, source), 'utf8'),
    ])
    const { entry } = await prepareFileImport({ supplier: sample.supplier, title: sample.supplier,
      plannedDate: sample.plannedDate, synthetic: true, invoiceName: sample.invoice,
      invoiceBase64: invoice.toString('base64'), statementName: sample.statement, statement }, key, { sampleKey: key })
    const coverage = calculateCoverage(entry.data, sample.check)
    return { entry, invoice: sample.invoice, statement: sample.statement,
      due: coverage.due, payableCents: coverage.payableCents, dateOnly: coverage.dateOnly }
  }))
  const [, cedar] = bills
  const before = calculateSharedCash(bills)
  const move = before.suggestion
  if (!move || move.caseId !== cedar.entry.caseId) throw Error('The bank evidence no longer supports moving Cedar.')
  const proposal = supplierProposal(cedar.entry, move.proposedDue)
  if (!proposal) throw Error('The Cedar invoice has no documented proposal.')
  const after = calculateSharedCash(bills.map(bill => bill === cedar ? { ...bill, due: move.proposedDue } : bill))
  const credit = cedar.entry.data.bank.entries.find(row => row.id === move.credit.id)
  if (!credit || credit.status !== 'booked' || after.gapCents !== move.gapCents) throw Error('Could not verify the booked credit.')

  const { elapsedMs, peakAgents, exact, count, timeline } = browserRun.trial
  return {
    plan: {
      before: { due: cedar.due, gapCents: before.gapCents },
      after: { due: move.proposedDue, gapCents: after.gapCents },
      bills: bills.map(bill => ({ supplier: bill.entry.supplier, payableCents: bill.payableCents,
        due: bill.due, invoice: bill.invoice, suggested: bill === cedar })),
      credit: { id: credit.id, bookedAt: credit.bookedAt, amountCents: credit.amountCents, status: credit.status, statement: cedar.statement },
    },
    proposal,
    replies: [
      { label: 'Tentative reply', text: sampleReplies.proposal },
      { label: 'Confirmed reply', text: sampleReplies.approval },
    ].map(reply => ({ ...reply, applies: reviewSupplierReply(proposal, cedar.due, reply.text).outcome === 'accepted' })),
    replay: { elapsedMs, peakAgents, exact, count,
      timeline: timeline.map(({ atMs, agents, capacity, running, waiting, ready, failed }) =>
        ({ atMs, agents, capacity, running, waiting, ready, failed })) },
    comparison: benchmark.trials.filter(trial => trial.count === 20).map(({ mode, elapsedMs, peakAgents, exact }) =>
      ({ mode, elapsedMs, peakAgents, exact })),
  }
}

if (import.meta.main) {
  const folder = new URL('../docs/judge/', import.meta.url)
  await mkdir(folder, { recursive: true })
  await writeFile(new URL('scenario.json', folder), JSON.stringify(await buildJudgeDemo()) + '\n')
}
