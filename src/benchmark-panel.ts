import type { Benchmark } from './benchmark-result.ts'
import { money } from './report.ts'

const seconds = (value: number) => (value / 1000).toFixed(3) + ' s'
const escape = (text: string) => text.replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)

export function renderBenchmark(benchmark: Benchmark): string {
  const { summary, pairs } = benchmark
  const { parallelMs, sequentialMs, reductionPct, matchedPairs, fasterPairs } = summary
  const phaseGap = pairs.flatMap(pair => pair.runs).find(run => 'audit' in run)
  const assessment = phaseGap && 'audit' in phaseGap ? phaseGap.audit.assessment : null
  const equal = matchedPairs === pairs.length
  const paired = summary.compared.length
  const measured = equal && reductionPct !== null
  const magnitude = measured ? `${Math.abs(reductionPct).toFixed(1)}%` : '—'
  const verdict = !measured ? 'Comparison incomplete or decisions differ'
    : reductionPct > 0 ? 'Less time to the same decision'
    : reductionPct < 0 ? 'More time to the same decision' : 'Identical median time'
  const replay = (id: string, label: string, number: number) => `<a class="benchmark-replay" href="/demo?run=${encodeURIComponent(id)}#player"
    aria-label="Replay pair ${number} ${label}">Replay</a>`
  const results = summary.compared.map(pair => `<tr>
    <th scope="row">${pair.number} <span>${escape(pair.order[0])} first</span></th>
    <td><strong>${seconds(pair.sequentialMs)}</strong> ${replay(pair.sequentialId, 'sequential', pair.number)}</td>
    <td><strong>${seconds(pair.parallelMs)}</strong> ${replay(pair.parallelId, 'parallel', pair.number)}</td>
    <td>${pair.matchingDecision ? 'Matched' : 'Different'}</td></tr>`).join('')
  return `<section class="benchmark" id="comparison" aria-labelledby="comparison-title">
    <div class="benchmark-heading"><h2 id="comparison-title">Parallel vs sequential</h2>
    <p>Same two Mozaik agents · The reserve trap · ${escape(benchmark.model)} via Polza AI</p></div>
    <div class="benchmark-results">
      <div class="benchmark-verdict"><strong>${magnitude}</strong><p>${escape(verdict)}</p></div>
      <div class="benchmark-metrics">
        <dl><div><dt>Sequential median</dt><dd>${sequentialMs === null ? '—' : seconds(sequentialMs)}</dd></div>
          <div><dt>Parallel median</dt><dd>${parallelMs === null ? '—' : seconds(parallelMs)}</dd></div></dl>
        <p><mark>${matchedPairs} of ${pairs.length} matched</mark>
          ${equal && assessment?.gapCents != null ? ` · ${escape(money(assessment.gapCents))} shortfall` : ''}</p>
      </div>
    </div>
    <div class="benchmark-table"><table><thead><tr><th scope="col">Pair</th><th scope="col">Sequential</th><th scope="col">Parallel</th><th scope="col">Decision</th></tr></thead>
      <tbody>${results}</tbody></table></div>
    <div class="benchmark-foot"><p>Parallel was faster with a matching result in ${fasterPairs} of ${paired} completed pairs.
      Timed through the validated decision. Run order alternated.${summary.incompletePairs ? ` ${summary.incompletePairs} incomplete pair(s) remain in the audit.` : ''}</p>
      <a href="/benchmark/comparison.json">Raw timing and agent audits</a></div>
  </section>`
}

export type QualityComparison = {
  freezeIntact: boolean;
  repeats: number;
  baseline: { falseCovered: boolean }[];
  summary: Record<string, {
    trials: number; complete: number; exact: number; errors: number; falseCovered: number;
    medianCompletedMs: number | null; providerCostRub: number | null; providerCostRubReported: number;
    billedRequests: number; requests: number; passesQualityGate: boolean;
  }>;
}

export function renderQuality(comparison: QualityComparison): string {
  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 4, maximumFractionDigits: 4 })
  const usd = (rubles: number) => dollars.format(rubles / 82.1265)
  const rows = Object.entries(comparison.summary).map(([model, result]) => {
    const cost = result.providerCostRub !== null ? `${usd(result.providerCostRub)} · complete usage`
      : `${usd(result.providerCostRubReported)} subtotal · ${result.billedRequests}/${result.requests} requests`
    return `<tr><th scope="row">${escape(model)}</th><td><strong>${result.exact}/${result.trials}</strong></td>
      <td>${result.falseCovered}</td><td>${result.errors}</td>
      <td>${result.medianCompletedMs === null ? '—' : seconds(result.medianCompletedMs)}</td><td>${cost}</td></tr>`
  }).join('')
  return `<section class="benchmark" id="quality" aria-labelledby="quality-title">
    <div class="benchmark-heading"><h2 id="quality-title">Model quality on frozen cases</h2>
      <p>${comparison.baseline.length} synthetic cases · ${comparison.repeats} repeats per model · includes two held-out cases</p></div>
    <div class="benchmark-table"><table><thead><tr><th scope="col">Polza model</th><th scope="col">Exact</th><th scope="col">False covered</th>
      <th scope="col">Rejected or failed</th><th scope="col">Median completion</th><th scope="col">Estimated cost (USD)</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="benchmark-foot"><p>Exact includes matching amounts, cutoff and bank evidence. Median uses completed trials. The simple ETA rule yielded
    ${comparison.baseline.filter(result => result.falseCovered).length} false positives across ${comparison.baseline.length} cases.
    USD estimates use the <a href="https://cbr.ru/eng/currency_base/daily/?UniDbQuery.Posted=True&amp;UniDbQuery.To=27.11.2026">27 November 2026 reference rate</a>.</p>
    <a href="/quality/comparison.json">Open case results, source hashes and usage</a></div>
  </section>`
}
