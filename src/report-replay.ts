import type { AgentResult, Audit } from './agents.ts'
import type { CaseData } from './evidence.ts'
import { commitmentExcerpts, verificationExcerpts } from './evidence-excerpts.ts'
import type { EvidenceExcerpt } from './evidence-excerpts.ts'

type ReplayDetails = {
  cutoff: string | null
  payable: string | null
  shortfall: string | null
  result: string
  request: string
}

const escape = (text: string) => text.replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
const seconds = (ms: number) => (ms / 1000).toFixed(3) + ' s'

export function renderEvidenceExcerpt({ id, label, lines }: EvidenceExcerpt): string {
  return `<figure class="evidence-excerpt">
    <figcaption><strong>${escape(label)}</strong> <a class="ref" href="#record-${escape(id)}">${escape(id)}</a></figcaption>
    <blockquote>${lines.map(parts => `<p>${parts.map(({ text, highlight }) =>
      highlight ? `<mark>${escape(text)}</mark>` : escape(text)).join('')}</p>`).join('')}</blockquote>
  </figure>`
}

export function renderAgentReplay(data: CaseData, agents: AgentResult, audit: Audit, details: ReplayDetails): string {
  const eventTime = (name: string) => audit.events.find(event => event.event === name)?.atMs
  const handoff = eventTime('cash_gap.verify_receipt')
  const finished = eventTime('cash_gap.verification_published') ?? Math.max(0, ...audit.attempts.map(call => call.endMs))
  const calls = audit.attempts.filter(call => call.ok)
  const supplierCall = calls.find(call => call.role === 'commitments' && call.stage === 'initial')
  const bankCall = calls.find(call => call.role === 'receipts' && call.stage === 'initial')
  const overlapStart = Math.max(supplierCall?.startMs ?? 0, bankCall?.startMs ?? 0)
  const overlapEnd = Math.min(supplierCall?.endMs ?? 0, bankCall?.endMs ?? 0)
  const previewTime = overlapEnd > overlapStart ? (overlapStart + overlapEnd) / 2 : 0
  const { commitments, question, verification } = agents
  const supplierExcerpts = commitmentExcerpts(data, commitments).map(renderEvidenceExcerpt).join('')
  const receiptExcerpts = verificationExcerpts(data, verification).map(renderEvidenceExcerpt).join('')
  const reserveNotice = verification.sources.find(id => id.endsWith(':notice'))
  const incomingRecord = reserveNotice ?? verification.bankId ?? verification.id
  const bankRecord = verification.bankId ?? data.bank.snapshot.id
  const document = (id: string | null | undefined, label: string, quote?: string) => {
    const source = id ? data.sources.get(id) : undefined
    if (!source) return ''
    return `<div class="dossier-record"><a class="ref" href="#record-${escape(source.id)}">${escape(source.id)} <span>↗</span></a>
            <strong>${escape(label)}</strong>${quote ? `<p>${escape(quote)}</p>` : ''}</div>`
  }
  const note = question.memo?.id && data.sources.has(question.memo.id)
    ? document(question.memo.id, 'Internal handover', question.memo.text)
    : ''
  const stages = [
    {
      label: audit.mode === 'sequential' ? 'Sequential review' : 'Parallel review',
      at: 0,
      title: 'Each agent gets a different set of documents',
      content: `<div class="dossier-grid">
        <article class="dossier supplier"><h4>Supplier commitments</h4>
          ${supplierExcerpts}
          <p class="dossier-result">${details.payable && details.cutoff
            ? `<strong>${escape(details.payable)}</strong> due ${escape(details.cutoff)}`
            : 'Supplier terms need more evidence.'}</p></article>
        <article class="dossier bank"><h4>Bank receipts</h4>
          ${document(data.bank.snapshot.id, 'Bank statement')}
          ${receiptExcerpts || document(incomingRecord, reserveNotice ? 'Processor reserve notice' : 'Receipt evidence')}
          <p class="dossier-result">${question.balance ? 'Distinguishes booked movements from pending entries.' : 'Looks for the matching booked bank credit.'}</p></article>
      </div>`,
    },
    ...(handoff === undefined ? [] : [{
      label: 'Question sent',
      at: handoff,
      title: 'The supplier agent asks for bank proof',
      content: `<div class="dossier-grid">
        <article class="dossier supplier"><h4>Supplier commitments</h4>${note || document(commitments.deadlineSource, 'Supplier cutoff')}</article>
        <article class="dossier bank"><h4>Bank receipts</h4>${document(bankRecord, 'Bank evidence to reconcile')}</article>
      </div><div class="agent-message"><div class="message-heading"><span>Supplier commitments <span class="message-arrow" aria-hidden="true">→</span><span class="sr-only"> to </span> Bank receipts</span><time>+${seconds(handoff)}</time></div>
        <blockquote>${escape(details.request)}</blockquote></div>`,
    }]),
    {
      label: 'Result confirmed',
      at: finished,
      title: details.result,
      content: `<div class="dossier-grid">
        <article class="dossier bank"><h4>Bank receipts replies</h4>
          ${receiptExcerpts || document(incomingRecord, 'Receipt evidence')}
          <p class="dossier-result">${escape(verification.reason)}</p></article>
        <article class="dossier supplier"><h4>Payment assessment</h4>
          <p class="decision-amount">${escape(details.shortfall ?? 'Unresolved')}</p>
          <p>Shortfall based on observed bank funds</p>
          ${document(commitments.deadlineSource, 'Supplier cutoff')}</article>
      </div>`,
    },
  ]
  const steps = stages.map((stage, index) => `<button class="scene-button" type="button" data-scene-button
      aria-pressed="${index === 0}">${stage.label}${index ? ` <span>+${seconds(stage.at)}</span>` : ''}</button>`).join('')
  const scenes = stages.map((stage, index) => `<section class="scene" data-scene data-at="${stage.at}"${index ? ' hidden' : ''}>
      <h3 tabindex="-1">${escape(stage.title)}</h3>${stage.content}
    </section>`).join('')
  return `<div class="replay" data-replay data-preview="${previewTime}" data-handoff="${handoff ?? ''}" data-finished="${finished}">
    <div class="replay-controls" data-controls hidden>
      <div class="scene-buttons" role="group" aria-label="Replay steps">${steps}</div>
      <button class="primary-button" type="button" data-play>Play through</button>
    </div>
    <div class="activity" data-activity hidden>
      <div class="activity-header"><strong data-run-status></strong><time data-run-time></time></div>
      <div class="activity-agents">
        <div class="activity-agent" data-agent="commitments"><strong>Supplier commitments</strong><span data-agent-status></span></div>
        <div class="activity-agent" data-agent="receipts"><strong>Bank receipts</strong><span data-agent-status></span></div>
      </div>
      <p>Measured HTTP overlap <strong>${seconds(agents.requestOverlapMs)}</strong></p>
    </div>
    ${calls.map(call => `<span hidden data-call="${escape(call.role)}" data-stage="${escape(call.stage)}" data-start="${call.startMs}" data-end="${call.endMs}"></span>`).join('')}
    <div data-scenes aria-live="polite">${scenes}</div>
  </div>`
}

export function renderRequestTimes(audit: Audit): string {
  const rows = audit.attempts.filter(call => call.ok).map(call => {
    const role = call.role === 'commitments' ? 'Supplier commitments' : 'Bank receipts'
    const tokenInterval = call.firstTokenMs === null || call.lastTokenMs === null
      ? 'Unavailable' : `${seconds(call.firstTokenMs)} – ${seconds(call.lastTokenMs)}`
    return `<tr><th scope="row">${role} · ${escape(call.stage)}</th>
        <td>${seconds(call.startMs)} – ${seconds(call.endMs)}</td><td>${tokenInterval}</td></tr>`
  }).join('')
  return `<div class="scroll" tabindex="0" role="region" aria-label="Recorded request times">
    <table><thead><tr><th scope="col">Agent</th><th scope="col">HTTP request</th><th scope="col">Response tokens</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`
}

export const agentReplayScript = `<script>
(() => {
  const replay = document.querySelector('[data-replay]');
  const buttons = [...replay.querySelectorAll('[data-scene-button]')];
  const scenes = [...replay.querySelectorAll('[data-scene]')];
  const times = scenes.map(scene => Number(scene.dataset.at));
  const play = replay.querySelector('[data-play]');
  const now = replay.querySelector('[data-run-time]');
  const runStatus = replay.querySelector('[data-run-status]');
  const agents = [...replay.querySelectorAll('[data-agent]')].map(element => ({
    role: element.dataset.agent,
    element,
    status: element.querySelector('[data-agent-status]'),
  }));
  const calls = [...replay.querySelectorAll('[data-call]')].map(({ dataset }) => ({
    role: dataset.call, stage: dataset.stage, start: Number(dataset.start), end: Number(dataset.end),
  }));
  const preview = Number(replay.dataset.preview);
  const handoff = replay.dataset.handoff === '' ? Infinity : Number(replay.dataset.handoff);
  const finished = Number(replay.dataset.finished);
  let frame;
  let visibleScene = 0;

  replay.querySelector('[data-controls]').hidden = false;
  replay.querySelector('[data-activity]').hidden = false;
  function show(index) {
    if (visibleScene === index) return;
    visibleScene = index;
    for (const [i, scene] of scenes.entries()) {
      scene.hidden = i !== index;
      buttons[i].setAttribute('aria-pressed', String(i === index));
    }
  }
  function text(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }
  function render(at) {
    show(times.findLastIndex(time => time <= at));
    let activeCount = 0;
    for (const { role, element, status } of agents) {
      const active = calls.find(call => call.role === role && call.start <= at && at < call.end);
      const completedInitial = calls.some(call => call.role === role && call.stage === 'initial' && call.end <= at);
      element.classList.toggle('is-active', Boolean(active));
      if (active) activeCount++;
      const label = active ? (active.stage === 'verification' ? 'Verifying bank credit' : 'Review in progress')
        : at >= finished ? 'Finding recorded'
        : role === 'commitments' && at >= handoff ? 'Question sent'
        : role === 'receipts' && at >= handoff ? 'Question received'
        : completedInitial ? 'Initial review complete' : 'Ready';
      text(status, label);
    }
    text(runStatus, at >= finished ? 'Verification complete' : at >= handoff ? 'Checking bank proof'
      : activeCount === 2 ? 'Both agents active' : 'Initial document review');
    text(now, '+' + (at / 1000).toFixed(3) + ' s');
  }
  function stop() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    play.textContent = 'Play through';
  }
  buttons.forEach((button, index) => button.addEventListener('click', () => { stop(); render(index ? times[index] : preview); }));
  play.addEventListener('click', () => {
    if (frame !== undefined) { stop(); return; }
    play.textContent = 'Pause';
    const started = performance.now();
    function tick(now) {
      const position = Math.min(finished, now - started);
      render(position);
      if (position >= finished) stop();
      else frame = requestAnimationFrame(tick);
    }
    render(0);
    frame = requestAnimationFrame(tick);
  });
  render(preview);
})();
</script>`
