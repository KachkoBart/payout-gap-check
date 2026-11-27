import type { DemoCase } from './demo-cases.ts'
import { renderDocumentViewer } from './document-viewer.ts'
import { renderWorkspacePage } from './workspace-page.ts'

const escape = (value: string) => value.replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)

function agent(role: string, title: string, task: string): string {
  return `<section class="agent" id="${role}" aria-labelledby="${role}-title">
    <div class="agent-head"><div><span class="agent-role">${role === 'commitments' ? 'Accounts payable' : 'Bank reconciliation'}</span>
    <h2 id="${role}-title">${title}</h2></div><span class="status">Ready</span></div>
    <p class="task">${task}</p>
    <p class="agent-timing" hidden></p>
    <div class="documents" aria-label="Documents opened"></div>
    <div class="finding" hidden><div class="finding-content"></div></div>
  </section>`
}

export function renderLivePage(cases: DemoCase[], session: string, liveConfigured: boolean, comparison = '',
  view: 'workspace' | 'demo' | 'evaluation' = 'demo', sampleRun = ''): string {
  const workspace = view === 'workspace'
  const evaluation = view === 'evaluation'
  const options = cases.map(entry => `<option value="${escape(entry.caseId)}"
    data-shop="${escape(entry.shop)}" data-category="${escape(entry.category)}"
    data-supplier="${escape(entry.supplier)}"
    data-records="${entry.recordCount}" data-description="${escape(entry.description)}"
    data-file-view="${Boolean(entry.data.fileView)}">${escape(entry.title)}</option>`).join('')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0b3034">
<meta name="demo-session" content="${session}">
<title>${workspace ? 'Payments' : evaluation ? 'Evaluation' : 'Demo'} · Payout Gap Check</title>
${evaluation ? '' : `<link rel="stylesheet" href="/document-viewer.css">
<script src="/document-viewer.js" defer></script>
<script src="/live-client.js" defer></script>`}
${workspace ? '<link rel="stylesheet" href="/workspace.css"><script type="module" src="/workspace-client.js"></script>' : ''}
<style>
:root{color-scheme:light;--ink:#102b30;--muted:#4c6567;--line:#c3d4ce;--paper:#fffef9;--wash:#e7efe9;--mint:#9be8bb;--night:#0b3034;--amber:#fae59f;--display:Bahnschrift,"Segoe UI Variable Display",system-ui,sans-serif;--text:"Segoe UI Variable Text",system-ui,sans-serif;--mono:Consolas,monospace}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--wash);color:var(--ink);font:15px/1.5 var(--text)}
button,select,a{font:inherit}a{color:#175b4c;text-underline-offset:3px}
button,select{cursor:pointer;color:inherit}button:disabled,select:disabled{cursor:default;opacity:.53}
:focus-visible{outline:3px solid #bb781e;outline-offset:3px}
.wrap{max-width:1220px;margin:auto;padding-inline:clamp(16px,4vw,52px)}
.shell{background:var(--night);color:#f2f9f1;border-bottom:1px solid #426b60}
.mast,.title-row,.runbar,.agent-head,.transfer-head,.drawer-head{display:flex;align-items:center;justify-content:space-between;gap:14px}
.mast{padding-block:13px;border-bottom:1px solid #477066;font-size:13px;font-weight:700}.mast a{color:#d2efe0}
.mast nav{display:flex;gap:12px;flex-wrap:wrap}
.brand{letter-spacing:.025em}.brand::before{content:"";display:inline-block;width:10px;height:10px;margin-right:8px;transform:rotate(45deg);background:var(--mint)}
.title-row{align-items:end;padding:17px 0 22px}
h1,h2,h3,p{margin:0}h1,h2{font-family:var(--display);font-weight:650;line-height:1.1}
h1{font-size:clamp(38px,6vw,68px);letter-spacing:-.055em}h2{font-size:clamp(24px,3.4vw,34px);letter-spacing:-.035em}
h3{font-size:14px}.task,.run-id{color:var(--muted)}.subtitle{margin-top:5px;color:#c6e0d6}
.case-picker{padding:12px 16px;background:#174346;border:1px solid #567d71;border-radius:12px;width:min(370px,100%)}
.case-picker label,.replay-choice label,.agent-role{display:block;font-size:11px;font-weight:800;letter-spacing:.07em;text-transform:uppercase}
.case-picker label{color:#c6e0d6}.case-picker select{margin-top:4px;width:100%;background:#174346;color:white;padding:4px 22px 4px 0;border:0;font-weight:700}
main.wrap,#desk-view>div.wrap{padding-top:15px;padding-bottom:30px}
.brief{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:18px;margin-bottom:12px;padding:13px 15px;border:1px solid var(--line);border-radius:13px;background:var(--paper)}
.case-meta{color:#315b52;font:700 12px/1.4 var(--mono);margin-bottom:4px}.case-description{max-width:70ch;color:var(--ink)}
.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.primary,.secondary,.segment,.close{border:1px solid transparent;border-radius:7px;padding:8px 13px;font-weight:750;white-space:nowrap}
.primary,.close{background:var(--night);color:white}.secondary{background:#dff4e5;color:#143e32;border-color:#9cc8ac}
.primary:hover,.close:hover{background:#205358}.secondary:hover,.segment[aria-current="step"]{background:#c9e9d4}
.runbar{background:var(--night);color:#f2f9f1;padding:10px 14px;border:1px solid var(--night);border-radius:9px;margin-bottom:9px;font-weight:650;flex-wrap:wrap}
.runbar.concurrent{background:#174c42;border-color:#2a6b58}.runbar code,.time{font-family:var(--mono);white-space:nowrap;font-variant-numeric:tabular-nums}
.mode{color:var(--mint);font:700 12px var(--mono);margin-right:9px}
.runbar.concurrent .mode::before{content:"●";margin-right:6px;animation:glow 1.2s ease-in-out infinite alternate}
@keyframes glow{from{opacity:.5}to{opacity:1}}
.player{--trail-ink:#f1f6e9;--trail-muted:#b3ccbd;color:var(--trail-ink);background:#14352f;border:1px solid #315247;border-radius:16px;padding:clamp(14px,3vw,25px);margin:14px 0;box-shadow:0 14px 30px #1b35221c}
.trail-head,.trail-controls,.trail-footer{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.trail-head h2{font-size:clamp(25px,3.5vw,34px);letter-spacing:-.043em}
.trail-controls{justify-content:start}
.trail-button{min-height:42px;padding:7px 12px;background:#213f37;color:var(--trail-ink);border:1px solid #638677;border-radius:7px;font-weight:750}
.trail-button:hover{background:#3b5f51}.trail-button-main{background:#ccedd0;color:#173d30;border-color:#ccedd0}.trail-button-main:hover{background:#e3f4db}
.trail-chapters{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin:12px 0 8px}
.trail-stage{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:2px 9px;min-height:57px;text-align:left;padding:8px 11px;background:#24443b;color:var(--trail-ink);border:1px solid #4f7161;border-radius:9px;min-width:0}
.trail-stage:hover{background:#315447}.trail-stage[aria-current="step"]{background:#d8eed4;border-color:#d8eed4;color:#173f31;box-shadow:inset 0 -3px #8bc3a0}
.trail-stage strong{font-size:14px}.trail-stage small{grid-column:2;color:var(--trail-muted);font-size:12px}.trail-stage[aria-current="step"] small{color:#365d49}
.trail-icon{align-self:start;grid-row:span 2;display:grid;place-items:center;width:28px;height:28px;border:1px solid #789886;border-radius:7px;font:750 15px/1 var(--mono)}.trail-stage[aria-current="step"] .trail-icon{border-color:#8ab399;color:#215941}
.trail-footer{justify-content:end;color:var(--trail-muted);margin-top:3px}.trail-footer code{font:12px var(--mono);white-space:nowrap}
.player input{display:block;width:100%;margin:0;height:22px;accent-color:#b8e6bf;cursor:pointer}
.reply-jump{margin:7px 0 2px;border:1px solid #628d76;background:#eff8e9;color:#174838;border-radius:6px;padding:6px 10px;font-weight:700}
.desk{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;align-items:start}
.agent,.decision,.journal{background:var(--paper);padding:13px 15px;border:1px solid var(--line);border-radius:10px;min-width:0}
.agent{border-top:3px solid #91a9a3;transition:border-color .25s,box-shadow .25s}
.agent[data-active="true"]{border-top-color:#16745c;box-shadow:0 3px 14px #173e291e}.agent-role{color:#3c6a5a;margin-bottom:3px}
.task{margin:5px 0 7px}.status{background:var(--wash);border-radius:4px;padding:3px 8px;font-size:12px;font-weight:700;text-align:center}
.agent-timing{margin-bottom:6px;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}
.agent[data-active="true"] .status{background:#dbf6e5;color:#115642}
.documents{display:flex;flex-wrap:wrap;gap:4px 5px}
.source{min-height:27px;padding:3px 6px;border:1px solid #b6ccc4;background:#edf5ef;color:#175a49;border-radius:4px;font:600 12px/1.35 var(--text);text-align:left;overflow-wrap:anywhere}
.source:hover{background:#d7ece1}.finding{margin-top:9px;border-top:1px solid var(--line);padding-top:7px}
.evidence-table{width:100%;border-collapse:collapse;text-align:left;font-size:13px;font-variant-numeric:tabular-nums}
.evidence-table th,.evidence-table td{vertical-align:top;padding:5px 4px;border-bottom:1px solid #dce6df}
.evidence-table thead th{color:var(--muted);font-size:12px;font-weight:700}
.evidence-table td .source+.source{margin-top:3px}
.evidence-table+.evidence-table{margin-top:8px}
.evidence-excerpt{margin:5px 0;padding:4px 0 4px 9px;border-left:2px solid #b4a168}
.evidence-excerpt figcaption{display:flex;gap:7px;align-items:center;flex-wrap:wrap;font-size:12px}
.evidence-excerpt blockquote,.transfer .evidence-excerpt blockquote{font:inherit;margin:2px 0 0}
.evidence-excerpt mark{background:var(--amber);color:#302812;padding:0 .12em;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.transfer{margin-bottom:10px;background:#d5eade;border:1px solid #91b5a2;border-radius:10px;padding:11px 14px}
.transfer-head{color:#164a3a;font-weight:750;flex-wrap:wrap}
.transfer-head time{font:12px var(--mono)}
.route{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.arrow{color:#0f694e;font-size:19px;line-height:1}
.transfer.reveal .arrow{animation:pass .65s ease-out}
@keyframes pass{0%{transform:translateX(-7px);opacity:.1}65%{transform:translateX(5px)}100%{transform:translateX(0);opacity:1}}
.transfer #question{margin:4px 0;font:600 clamp(18px,3vw,22px)/1.3 var(--text)}
.answer{margin-top:7px;padding-top:6px;border-top:1px solid #91b5a2}
.answer ul{list-style:none;margin:3px 0 0;padding:0}
.answer li{display:flex;gap:4px 10px;flex-wrap:wrap;align-items:baseline;padding:4px 0}
.answer li p{flex:1 1 65%;min-width:0}
.answer li small{display:block;color:#365c50;font-size:12px}
.decision{margin-bottom:10px;padding:12px 15px;border-top:3px solid #81a797}
.decision[data-gap="true"]{border-top-color:#bd7661}
.result-figures{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:0}
.result-figures div{min-width:0;padding:2px 12px}
.result-figures div:first-child{padding-left:0}
.result-figures div+div{border-left:1px solid var(--line)}
.result-figures dt{font-size:13px;font-weight:700}
.result-figures .figure-value{margin:3px 0;font:650 clamp(24px,4vw,46px)/1 var(--display);letter-spacing:-.04em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.result-figures .figure-note{margin:0;font-size:12px;color:var(--muted)}
.decision[data-gap="true"] output{color:#902d25}
.outcome-action{margin-top:9px}
.source-chain{display:flex;align-items:stretch;flex-wrap:wrap;gap:5px 8px;list-style:none;margin:8px 0 0;padding:0}
.source-chain li{display:flex;align-items:center;gap:8px}
.source-chain .source{padding:5px 8px}
.source-chain .arrow{font-size:15px}
.journal{margin-top:10px}.journal summary{cursor:pointer;font-weight:700}.journal ol{padding-left:0;list-style:none;margin:7px 0 0}
.journal li{border-top:1px solid var(--line);padding:4px 0;overflow-wrap:anywhere}.journal code{margin-right:8px}
.run-id{margin:8px 0;overflow-wrap:anywhere;font-size:12px}
.audit-controls,.audit-controls nav{display:flex;align-items:baseline;flex-wrap:wrap;gap:5px 12px}
.audit-controls{margin-top:8px}.audit-controls label{margin-right:6px}.audit-controls select{max-width:100%}
.journal h3{margin-top:9px}.audit-detail p{margin:5px 0}
.demo-footer{margin-top:14px;font-size:13px}
#copy-status{margin-left:5px}
.benchmark{scroll-margin-top:16px;margin-top:15px;background:var(--paper);border:1px solid var(--line);border-radius:13px;overflow:hidden}
.benchmark-heading{padding:17px clamp(14px,3vw,27px) 13px}
.benchmark-heading h2{font-size:clamp(32px,5vw,52px)}.benchmark-heading p{margin-top:4px;color:var(--muted);font-size:14px}
.benchmark-results{display:grid;grid-template-columns:1.08fr 1fr;gap:1px;background:var(--line);border-block:1px solid var(--line)}
.benchmark-verdict,.benchmark-metrics{padding:clamp(17px,3.5vw,30px)}
.benchmark-verdict{background:#103b3b;color:#f4faf3}
.benchmark-verdict strong{display:block;letter-spacing:-.065em;font:650 clamp(54px,8vw,104px)/.92 var(--display);font-variant-numeric:tabular-nums}
.benchmark-verdict p{margin-top:9px;font:600 clamp(20px,3.2vw,32px)/1.15 var(--text);text-wrap:balance}
.benchmark-verdict p::after{content:"";display:block;background:var(--mint);height:3px;width:46px;margin-top:13px}
.benchmark-metrics{background:#f4f6ec}.benchmark-metrics dl{margin:0 0 10px}
.benchmark-metrics dl div{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:5px 0;border-bottom:1px solid #a9c3b6}
.benchmark-metrics dt{font-weight:650}.benchmark-metrics dd{margin:0;background:#e5ebe2;padding:4px 9px;border-radius:5px;white-space:nowrap;
  font:650 clamp(23px,4.2vw,39px)/1.1 var(--display);font-variant-numeric:tabular-nums}
.benchmark-metrics dl div:last-child dd{background:#a4e0b7}.benchmark-metrics mark{background:var(--amber);color:#302812;padding:2px 5px;border-radius:3px}
.benchmark-table{overflow-x:auto;padding:13px clamp(9px,2.3vw,24px) 0}
.benchmark table{width:100%;font-variant-numeric:tabular-nums;border-collapse:collapse}
.benchmark thead{background:#dceae0}.benchmark th,.benchmark td{border-bottom:1px solid var(--line);padding:8px 9px;text-align:left}
.benchmark th span{color:#4c6567;font-size:12px;font-weight:500}
.benchmark td strong{white-space:nowrap}.benchmark-replay{display:inline-block;margin-left:5px;font-weight:700}
.benchmark-foot{display:flex;flex-wrap:wrap;justify-content:space-between;padding:12px clamp(14px,3vw,27px);gap:4px;font-size:13px}
.benchmark-foot p{color:var(--muted)}#player{scroll-margin-top:16px}
.evaluation-notes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:15px 0}
.evaluation-notes article{padding:14px 16px;background:var(--paper);border:1px solid var(--line);border-radius:10px}
.evaluation-notes h2{font-size:23px;margin-bottom:4px}.evaluation-notes a{display:inline-block;margin-top:7px;font-size:13px;font-weight:700}
.error{padding:8px 13px;background:#f9e7e3;color:#761d1b;border:1px solid #bb675a;margin:8px 0;overflow-wrap:anywhere}
dialog{max-width:min(620px,calc(100vw - 24px));width:100%;padding:20px;border:1px solid var(--line);border-radius:9px;background:var(--paper);color:var(--ink)}
dialog::backdrop{background:#102b3bb0}dialog p{color:var(--muted);margin:4px 0}pre{font:13px/1.6 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere;margin:14px 0 0}
@media(max-width:740px){.title-row{align-items:start;flex-direction:column}.brief,.desk{grid-template-columns:1fr}.brief{gap:9px}}
@media(max-width:540px){.mast,.agent-head{flex-wrap:wrap}.trail-chapters{gap:5px}.trail-stage{grid-template-columns:1fr;padding:7px;min-height:105px}.trail-stage small{grid-column:1}.trail-icon{grid-row:auto;width:24px;height:24px}.trail-stage strong{font-size:12px}}
@media(max-width:470px){.result-figures div{padding-inline:6px}.result-figures dt,.result-figures .figure-note{font-size:11px}.result-figures .figure-value{font-size:21px}.evidence-table th,.evidence-table td{padding-inline:3px}}
@media(max-width:640px){.benchmark-results,.evaluation-notes{grid-template-columns:1fr}.benchmark-replay{display:block;margin:2px 0 0;min-height:34px}}
@media(max-width:430px){.benchmark th span{display:block}.benchmark th,.benchmark td{padding-inline:5px}}
@media(prefers-reduced-motion:reduce){*,*::before{animation:none!important;transition:none!important}}
</style>
</head>
<body data-view="${view}" data-sample-run="${escape(sampleRun)}">
${evaluation ? `<header class="shell"><div class="wrap">
  <div class="mast"><span class="brand">Payout Gap Check</span><nav aria-label="Project navigation"><a href="/">Payment workspace</a><a href="/demo">Interactive demo</a><a href="/evaluation" aria-current="page">Evaluation</a></nav></div>
  <div class="title-row"><div><h1>Evaluation</h1><p class="subtitle">Synthetic cases, source checks and measured agent runs.</p></div></div>
</div></header>
<main class="wrap">
  <div class="evaluation-notes">
    <article><h2>Independent document check</h2><p>The reserve case has a separate source-by-source review for the amount, cutoff and account balance.</p><a href="/recorded/report.html#manual-review">Read the review in the report</a></article>
    <article><h2>Decision agreement</h2><p>Matched decisions in the paired runs check repeatability on this scenario. Accuracy on other invoices depends on their evidence.</p><a href="/demo?run=${escape(sampleRun)}#player">Inspect the PDF and CSV demo</a></article>
  </div>
  ${comparison || '<p>The benchmark results are unavailable in this copy.</p>'}
</main>` : `
${workspace ? renderWorkspacePage(liveConfigured) + '<section id="desk-view" aria-label="Agent desk" hidden>' : ''}
<header class="shell"><div class="wrap">
  <div class="mast"><span class="brand">Payout Gap Check</span><nav aria-label="Project navigation">
    <a href="${workspace ? '#workspace' : '/'}">Payment workspace</a>
    <a href="/demo"${workspace ? '' : ' aria-current="page"'}>Interactive demo</a><a href="/evaluation">Evaluation</a>${workspace ? '' : '<a href="/?batch=live">Live batch</a><a href="/?batch=replay">Batch benchmark</a>'}</nav></div>
  <div class="title-row"><div><h1 id="desk-heading" tabindex="-1">${workspace ? 'Agent activity' : 'Interactive demo'}</h1><p class="subtitle" id="shop"></p></div>
    <div class="case-picker"><label for="case-select">Case library</label><select id="case-select">${options}</select></div>
  </div>
</div></header>
<${workspace ? 'div' : 'main'} class="wrap">
  <section class="brief" aria-label="Selected case"><div><p class="case-meta" id="case-meta"></p><p class="case-description" id="case-description"></p></div>
    <div class="actions"><button type="button" class="primary" id="run"${liveConfigured ? '' : ' disabled'}>Run both agents</button>
    <button type="button" class="secondary" id="replay" disabled>Replay saved run</button></div>
  </section>
  <section class="decision" id="decision" hidden aria-label="Payment assessment">
    <dl class="result-figures">
      <div><dt>Payment due</dt><dd class="figure-value" id="payable"></dd><dd class="figure-note" id="due-date"></dd></div>
      <div><dt id="cash-label">Confirmed bank cash</dt><dd class="figure-value" id="cash"></dd><dd class="figure-note" id="cash-date"></dd></div>
      <div><dt>Shortfall</dt><dd class="figure-value"><output id="amount"></output></dd><dd class="figure-note" id="outcome"></dd></div>
    </dl>
    <p id="outcome-action" class="outcome-action"></p>
    <ol id="source-chain" class="source-chain" aria-label="Sources for this decision"></ol>
  </section>
  <div class="runbar"><span><span class="mode" id="mode">DESK</span><span id="run-status" role="status">Ready</span></span><code id="clock">+0.000 s</code></div>
  <section class="player" id="player" hidden aria-labelledby="trail-heading">
    <div class="trail-head">
      <div><h2 id="trail-heading" tabindex="-1">Agent replay</h2></div>
      <div class="trail-controls"><button class="trail-button trail-button-main" type="button" id="trail-play">▶ Play</button>
        <button class="trail-button" type="button" id="trail-speed" aria-label="Playback speed: 1 times">1×</button></div>
    </div>
    <div class="trail-chapters" role="group" aria-label="Jump to a recorded moment">
      <button type="button" class="trail-stage" id="seek-review" aria-labelledby="trail-review-title" aria-describedby="trail-review-note"><span class="trail-icon" aria-hidden="true">∥</span><strong id="trail-review-title">Parallel review</strong><small id="trail-review-note">Both agents open evidence</small></button>
      <button type="button" class="trail-stage" id="seek-question" aria-labelledby="trail-question-title" aria-describedby="trail-question-note"><span class="trail-icon" aria-hidden="true">↗</span><strong id="trail-question-title">Handoff</strong><small id="trail-question-note">Follow the question</small></button>
      <button type="button" class="trail-stage" id="seek-result" aria-labelledby="trail-result-title" aria-describedby="trail-result-note"><span class="trail-icon" aria-hidden="true">✓</span><strong id="trail-result-title">Outcome</strong><small id="trail-result-note">See the cash calculation</small></button>
    </div>
    <input type="range" id="scrub" min="0" max="0" value="0" step="any" aria-label="Replay time" disabled>
    <div class="trail-footer"><code id="trail-clock">0.00 s</code></div>
  </section>
  <p class="error" id="error" role="alert" hidden></p>
  <div class="source-layout">
  <div class="sv-flow">
  <section class="transfer" id="transfer" hidden aria-label="Agent handoff">
    <div class="transfer-head"><span class="route"><span>Supplier</span> <span class="arrow" aria-hidden="true">→</span> <span>Bank</span></span><time id="handoff-time"></time></div>
    <p id="question"></p><div id="memo"></div><button class="reply-jump" id="seek-reply" type="button" hidden>Jump to bank reply</button><div class="answer" id="answer" tabindex="-1" hidden></div>
  </section>
  <div class="desk">
    ${agent('commitments', 'Supplier commitments', 'Invoice amount, adjustments and payment deadline')}
    ${agent('receipts', 'Bank receipts', 'Booked movements and payout evidence')}
  </div>
  </div>
  <aside id="desk-source-viewer" class="sv-lane" aria-label="Source document viewer" tabindex="-1" hidden>${renderDocumentViewer(true)}</aside>
  </div>
  <details class="journal" id="journal" hidden><summary>Technical audit</summary>
    <div class="audit-controls">
      <div id="run-history"><label for="recording">Saved run</label><select id="recording"></select></div>
      <nav id="audit-links" aria-label="Run exports" hidden><a id="run-link">Open this replay</a><a id="run-report">Full report</a><a id="run-audit">Audit JSON</a></nav>
    </div>
    <p class="run-id" id="run-id" hidden></p>
    <h3>Event log</h3><ol></ol>
  </details>
  ${workspace ? '' : '<footer class="demo-footer"><a href="/evaluation">Evaluation and source checks</a></footer>'}
</${workspace ? 'div' : 'main'}>${workspace ? '</section>' : ''}
  <dialog id="document" aria-labelledby="source-title"><div class="drawer-head"><h2 id="source-title"></h2><form method="dialog"><button class="close">Close</button></form></div>
    <p id="source-file"></p><p><code id="source-id"></code> <button class="source" id="copy-source" type="button">Copy source ID</button><span id="copy-status" role="status"></span></p><pre id="source-text"></pre></dialog>
  <dialog id="original-document" class="sv-dialog" aria-label="Original source document">
    <form method="dialog" class="sv-close"><button class="sv-icon" aria-label="Close source viewer" title="Close source viewer">×</button></form>
    ${renderDocumentViewer()}
  </dialog>
`}</body></html>`
}
