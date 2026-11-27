import { timezones } from './document-import.ts'

const zoneOptions = timezones.map(zone => `<option>${zone}</option>`).join('')

export function renderWorkspacePage(liveConfigured: boolean): string {
  return `<main class="workspace" id="workspace" data-live="${liveConfigured}">
    <header class="ws-top">
      <div class="ws-wrap ws-bar">
        <a class="ws-brand" href="/" aria-label="Payout Gap Check home"><span class="ws-logo" aria-hidden="true"></span>Payout Gap Check</a>
        <nav aria-label="Workspace navigation"><a href="/" aria-current="page">Payments</a><a href="/?judge=1">Try Cedar sample</a><a href="/demo">Interactive demo</a></nav>
        <div class="ws-account">
          <span class="ws-environment">Local · synthetic data</span>
          <button type="button" class="ws-button ws-settings-link" id="ws-open-settings">Preferences</button>
        </div>
      </div>
    </header>
    <div class="ws-wrap ws-content">
      <header class="ws-heading">
        <div><h1>Payment calendar</h1><p>See what’s due and which payments need a closer look.</p></div>
        <div class="ws-heading-actions">
          <button class="ws-button" type="button" id="ws-batch-open">Batch review</button>
          <button class="ws-button" type="button" id="ws-samples">Load sample workspace</button>
          <button class="ws-button ws-button-dark" type="button" id="ws-import"><span aria-hidden="true">＋</span> Upload documents</button>
        </div>
      </header>
      <p class="ws-feedback" id="ws-message" role="status" hidden></p>
      <div class="ws-grid">
        <div class="ws-overview">
        <section class="ws-calendar ws-panel" aria-label="Payment calendar">
          <div class="ws-list-head">
            <h2 id="ws-queue-title">Due soon</h2>
            <div class="ws-switch" role="group" aria-label="View">
              <button type="button" id="ws-view-agenda" aria-pressed="true">Agenda</button>
              <button type="button" id="ws-view-calendar" aria-pressed="false">Calendar</button>
            </div>
          </div>
          <section class="ws-plan-overview" id="ws-plan-overview" aria-label="Cash outlook" hidden>
            <div class="ws-cash-head">
              <div><h3 id="ws-plan-heading" tabindex="-1"></h3><p id="ws-plan-first" aria-live="polite"></p></div>
              <button type="button" class="ws-button ws-button-link" id="ws-gap-day">View date</button>
            </div>
            <div class="ws-cash-suggestion" id="ws-suggestion" hidden>
              <div class="ws-cash-trial">
                <div><p class="ws-cash-label">Proposed change</p><h3 id="ws-suggestion-title"></h3></div>
                <div><p class="ws-cash-label">Largest shortfall after change</p><strong id="ws-suggestion-value"></strong></div>
              </div>
              <p id="ws-suggestion-credit"></p>
              <p>Planning scenario only. Supplier approval required.</p>
            </div>
            <p id="ws-no-suggestion" hidden>No single-bill move reduces the gap on the available bank evidence.</p>
            <div class="ws-cash-actions">
              <div id="ws-calendar-proof"></div>
              <div id="ws-suggestion-proof"></div>
              <button type="button" class="ws-button ws-button-link" id="ws-review-suggestion" hidden>Review proposed change</button>
            </div>
            <p id="ws-plan-scenario" hidden></p>
          </section>
          <div class="ws-account-candidates" id="ws-account-candidates" hidden></div>
          <p id="ws-account-error" class="ws-feedback" role="alert" hidden></p>
          <div class="ws-filters" role="group" aria-label="Filter payments">
            <button type="button" data-ws-filter="all" aria-pressed="true">All</button>
            <button type="button" data-ws-filter="gap" aria-pressed="false">Shortfall</button>
            <button type="button" data-ws-filter="review" aria-pressed="false">Needs review</button>
            <button type="button" data-ws-filter="covered" aria-pressed="false">Covered</button>
          </div>
          <div class="ws-plan-bar">
            <p>Each card checks one bill against the balance.</p>
            <button type="button" class="ws-button" id="ws-shared-open" disabled>Plan payments</button>
          </div>
          <div id="ws-month-view" hidden>
          <div class="ws-cal-head">
            <h2 id="ws-month"></h2>
            <div class="ws-month-controls">
              <button type="button" class="ws-button ws-square" id="ws-prev" aria-label="Previous month">‹</button>
              <button type="button" class="ws-button ws-square" id="ws-next" aria-label="Next month">›</button>
            </div>
          </div>
          <div class="ws-week" aria-hidden="true"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span></div>
          <div class="ws-days" id="ws-days" aria-label="Calendar days"></div>
          </div>
          <div class="ws-agenda">
            <div class="ws-agenda-head" id="ws-agenda-head" hidden><h3 id="ws-agenda-title">Scheduled payments</h3><button type="button" class="ws-button ws-button-link" id="ws-all" aria-pressed="false">All payments</button></div>
            <ul class="ws-agenda-list" id="ws-agenda"></ul>
          </div>
        </section>
        <section class="ws-panel ws-incoming" aria-labelledby="ws-incoming-title">
          <div class="ws-list-head">
            <div><h2 id="ws-incoming-title">Incoming payouts</h2><p>GoCardless Sandbox · EUR</p></div>
            <button class="ws-button" id="ws-incoming-refresh" type="button" hidden>Refresh payouts</button>
          </div>
          <p id="ws-incoming-status" class="ws-incoming-status" role="status">Connect a GoCardless Sandbox token to load your EUR payouts.</p>
          <ul id="ws-incoming-list" class="ws-incoming-list" hidden></ul>
          <button class="ws-button ws-button-link ws-incoming-sample" id="ws-incoming-sample" type="button">Show sample payouts</button>
        </section>
        </div>
        <aside class="ws-panel ws-first" id="ws-first" aria-label="Get started" hidden>
          <h2>Add your first payment</h2>
          <p>Start with a supplier invoice PDF and a bank CSV, or load the sample workspace to try a payment.</p>
          <button class="ws-button ws-button-dark" type="button" id="ws-first-upload">Upload documents</button>
          <a href="/demo">Explore the interactive demo</a>
        </aside>
        <aside class="ws-detail ws-panel" aria-label="Selected payment" id="ws-detail" hidden>
          <div class="ws-card-top">
            <span id="ws-status" class="ws-status"></span>
            <h2 id="ws-supplier"></h2>
            <p id="ws-case"></p>
            <p class="ws-due" id="ws-due"></p>
          </div>
          <dl class="ws-metrics">
            <div><dt>Payment due</dt><dd id="ws-payable">—</dd></div>
            <div><dt>Confirmed bank cash</dt><dd id="ws-cash">—</dd></div>
            <div><dt>Shortfall</dt><dd id="ws-gap">—</dd></div>
          </dl>
          <p class="ws-as-of" id="ws-as-of"></p>
          <section class="ws-change ws-cedar-impact" id="ws-cedar-impact" aria-labelledby="ws-cedar-impact-title" hidden>
            <h3 id="ws-cedar-impact-title">Combined cash impact</h3>
            <p id="ws-cedar-impact-state" role="status"></p>
            <dl class="ws-cedar-values">
              <div><dt id="ws-cedar-before-label"></dt><dd id="ws-cedar-before"></dd></div>
              <div><dt id="ws-cedar-after-label"></dt><dd id="ws-cedar-after"></dd></div>
            </dl>
            <p id="ws-cedar-impact-credit"></p>
            <div class="ws-change-links">
              <div id="ws-cedar-impact-proof"></div>
              <button type="button" class="ws-button ws-button-link" id="ws-cedar-open-replies">Open supplier replies</button>
            </div>
          </section>
          <details class="ws-statement ws-supplier-review" id="ws-supplier-review" hidden>
            <summary>Agree a new deadline</summary>
            <p id="ws-supplier-review-state" tabindex="-1" aria-live="polite"></p>
            <details class="ws-supplier-draft" id="ws-supplier-draft">
              <summary>Draft a note to the supplier</summary>
              <strong id="ws-supplier-subject"></strong>
              <label class="ws-replace">Message<textarea id="ws-supplier-message" rows="4"></textarea></label>
              <button type="button" class="ws-button" id="ws-supplier-copy">Copy draft</button>
              <p id="ws-supplier-copy-status" role="status"></p>
            </details>
            <form id="ws-supplier-reply">
              <div class="ws-inputs" id="ws-supplier-cutoff" hidden>
                <label>Proposed date<input type="date" name="dueDate"></label>
                <label>Proposed time<input type="time" name="dueTime"></label>
              </div>
              <label class="ws-replace">Supplier reply<textarea name="text" rows="3" maxlength="2000" required></textarea></label>
              <div class="ws-supplier-actions">
                <button type="button" class="ws-button ws-button-link" id="ws-supplier-tentative">Try a tentative reply</button>
                <button type="button" class="ws-button ws-button-link" id="ws-supplier-approval">Try a confirmed reply</button>
              </div>
              <label class="ws-consent"><input type="checkbox" name="confirmedSource" required>
                This synthetic reply comes from the selected supplier for this invoice.</label>
              <button type="submit" class="ws-button ws-button-dark" id="ws-supplier-save">Record reply</button>
              <p id="ws-supplier-error" class="ws-feedback" role="alert" hidden></p>
            </form>
            <section class="ws-supplier-finding" id="ws-supplier-finding" aria-label="Agent review" hidden>
              <p id="ws-supplier-finding-note"></p>
              <blockquote id="ws-supplier-finding-quote"></blockquote>
              <p id="ws-supplier-finding-proof"></p>
              <button type="button" class="ws-button ws-button-link" id="ws-supplier-bank">Open bank evidence</button>
              <button type="button" class="ws-button ws-button-dark" id="ws-supplier-apply" hidden>Apply confirmed deadline</button>
              <p id="ws-supplier-apply-error" class="ws-feedback" role="alert" hidden></p>
            </section>
            <ol class="ws-supplier-history" id="ws-supplier-history" hidden aria-label="Supplier replies"></ol>
          </details>
          <section class="ws-change" id="ws-payout-update" aria-label="Payout update" hidden>
            <h3>New payout details are available</h3>
            <p id="ws-payout-update-info"></p>
            <button type="button" class="ws-button ws-button-link" id="ws-apply-payout-update">Apply payout update</button>
            <p class="ws-feedback" id="ws-payout-update-error" role="alert" hidden></p>
          </section>
          <section class="ws-change" id="ws-change" aria-label="What changed" hidden>
            <h3>What changed</h3>
            <p id="ws-change-summary" role="status"></p>
            <p id="ws-change-gap"></p>
            <div class="ws-change-links" id="ws-change-links"></div>
          </section>
          <details class="ws-statement" id="ws-statement-update" hidden>
            <summary id="ws-statement-title">Update bank statement</summary>
            <p id="ws-statement-note"></p>
            <label class="ws-replace">New bank statement (CSV)<input id="ws-replace-file" type="file" accept=".csv,text/csv"></label>
            <label class="ws-consent ws-booked-only"><input id="ws-replace-booked" type="checkbox">
              This CSV has no status column and contains only booked movements.</label>
            <button type="button" class="ws-button ws-button-dark" id="ws-replace-save" disabled>Save new statement</button>
            <div class="ws-revision-example" id="ws-confirmed-sample" hidden>
              <button type="button" class="ws-button" id="ws-use-confirmed">Use sample with booked payout</button>
              <a href="/workspace/example-confirmed-statement.csv" id="ws-confirmed-csv">Download CSV</a>
            </div>
            <p class="ws-feedback" id="ws-statement-error" role="alert" hidden></p>
          </details>
          <section class="ws-trail" id="ws-trail" aria-label="Payment evidence" hidden>
            <h3>Payment evidence</h3><ol id="ws-trail-items"></ol>
          </section>
          <div class="ws-card-actions" id="ws-card-actions"${liveConfigured ? '' : ' hidden'}>
            <button class="ws-button ws-button-dark" type="button" id="ws-run"${liveConfigured ? '' : ' hidden disabled'}>Check with agents <span aria-hidden="true">↗</span></button>
            <button class="ws-button" type="button" id="ws-replay" hidden>Replay agent review <span aria-hidden="true">▷</span></button>
            <p id="ws-run-note"></p>
          </div>
          <details class="ws-local" id="ws-local" hidden>
            <summary>Check coverage locally</summary>
            <form id="ws-check">
              <p>Enter the outstanding amount and due date from the invoice. The bank calculation stays on this computer.</p>
              <button type="button" class="ws-button ws-button-link" id="ws-view-invoice">Open invoice PDF</button>
              <div class="ws-inputs">
                <label>Outstanding amount (EUR)<input name="amount" inputmode="decimal" maxlength="40" placeholder="3,750.00" required></label>
                <label>Due date<input type="date" name="dueDate" required></label>
                <label>Due time (optional)<input type="time" name="dueTime"></label>
              </div>
              <p>Use the time on the invoice. If it gives a date only, coverage is checked at the start of that day.</p>
              <p id="ws-check-zone"></p>
              <p class="ws-feedback" id="ws-check-error" role="alert" hidden></p>
              <button type="submit" class="ws-button ws-button-dark" id="ws-check-save">Calculate and save</button>
            </form>
          </details>
          <section class="ws-evidence" aria-label="Source documents">
            <h3>Source documents</h3><p class="ws-source-note" id="ws-source-note" role="status"></p><ul id="ws-sources"></ul>
            <details class="ws-bank-proof" id="ws-bank-proof" hidden><summary>Bank records used in the calculation</summary><div id="ws-bank-refs"></div></details>
            <details class="ws-update" id="ws-update">
              <summary>Payout sources</summary>
              <div class="ws-provider">
                <label for="ws-payout-provider">Payout provider</label>
                <select id="ws-payout-provider">
                  <option value="stripe">Stripe Sandbox</option><option value="square">Square Sandbox</option>
                  <option value="gocardless">GoCardless Sandbox</option>
                </select>
                <button type="button" class="ws-button" id="ws-fetch-payouts">Load payouts</button>
                <button type="button" class="ws-button ws-button-link" id="ws-square-sample" hidden>Try Square example</button>
                <p id="ws-payout-note" role="status"></p>
                <div id="ws-payout-options" hidden>
                  <label for="ws-payout-list">Payout in EUR</label>
                  <select id="ws-payout-list"></select>
                  <button type="button" class="ws-button" id="ws-save-payout">Attach payout</button>
                </div>
              </div>
              <p class="ws-feedback" id="ws-update-error" role="alert" hidden></p>
            </details>
            <details class="ws-update" id="ws-outgoing">
              <summary>Supplier payment</summary>
              <p id="ws-payment-draft"></p>
              <button type="button" class="ws-button" id="ws-copy-payment" hidden>Copy payment details</button>
              <form id="ws-wise" class="ws-provider">
                <label for="ws-wise-id">Existing Wise Sandbox transfer ID</label>
                <input id="ws-wise-id" name="transferId" type="text" inputmode="numeric" maxlength="16" pattern="[1-9][0-9]{0,15}" required>
                <button type="submit" class="ws-button" id="ws-fetch-wise">Check transfer status</button>
                <button type="button" class="ws-button ws-button-link" id="ws-wise-example">Try Wise example</button>
                <p id="ws-wise-note" role="status"></p>
                <dl id="ws-wise-result" class="ws-provider-result" hidden></dl>
              </form>
            </details>
            <details class="ws-bank-proof" id="ws-report-details" hidden><summary>Export and audit</summary>
              <div><a id="ws-export" download="payment-result.json" hidden>Download result (JSON)</a><a id="ws-report" hidden>Open agent report</a></div>
            </details>
          </section>
        </aside>
      </div>
      <footer class="ws-footer"><a href="/evaluation">Evaluation and evidence</a></footer>
    </div>
    <dialog class="ws-dialog" id="ws-import-dialog">
      <form id="ws-upload">
        <div class="ws-dialog-head"><h2>Upload documents</h2><button type="button" class="ws-button ws-square" data-ws-close aria-label="Close upload">×</button></div>
        <p>Add a EUR supplier invoice and a EUR bank export to the calendar.</p>
        <div class="ws-files">
          <label class="ws-file" data-format="invoice"><span class="ws-file-format">PDF</span><strong>Supplier invoice</strong>
            <small id="ws-invoice-name">Choose or drop a text PDF</small><input type="file" id="ws-invoice" accept=".pdf,application/pdf" aria-label="Supplier invoice PDF">
          </label>
          <label class="ws-file" data-format="statement"><span class="ws-file-format">CSV</span><strong>Bank statement</strong>
            <small id="ws-statement-name">Choose or drop a CSV export</small><input type="file" id="ws-statement" accept=".csv,text/csv" aria-label="Bank statement CSV">
          </label>
        </div>
        <div class="ws-example-actions">
          <button type="button" class="ws-button ws-button-link" id="ws-example">Use synthetic sample files</button>
          <a href="/workspace/example-invoice.pdf">Get PDF</a><a href="/workspace/example-statement.csv">Get CSV</a>
        </div>
        <details class="ws-options"><summary>Payment details and statement options</summary>
          <label class="ws-file ws-addendum"><span class="ws-file-format">PDF</span><strong>Supplier addendum <span>(optional)</span></strong>
            <small id="ws-addendum-name">Choose or drop a text PDF</small><input type="file" id="ws-addendum" accept=".pdf,application/pdf" aria-label="Supplier addendum PDF">
          </label>
          <div class="ws-inputs">
            <label>Supplier <span>(optional)</span><input name="supplier" maxlength="80" autocomplete="off"></label>
            <label>Supplier history<select name="supplierProfileId"><option value="">Create a separate supplier history</option></select></label>
            <label>Payment title <span>(optional)</span><input name="title" maxlength="100" autocomplete="off"></label>
            <label>Planned date <span>(optional)</span><input name="plannedDate" type="date"></label>
            <label>Time zone<select name="timezone">${zoneOptions}</select></label>
            <label>CSV date order<select name="dateOrder"><option value="DMY">Day / month / year</option><option value="MDY">Month / day / year</option></select></label>
          </div>
          <p>Column headers are detected automatically. Enter exact names below if your export uses different labels.</p>
          <div class="ws-inputs">
            <label>Date header<input name="column-date"></label><label>Signed amount header<input name="column-amount"></label>
            <label>Debit header<input name="column-debit"></label><label>Credit header<input name="column-credit"></label>
            <label>Running balance header<input name="column-balance"></label><label>Booking status header<input name="column-status"></label>
            <label>Payout reference header<input name="column-payout"></label>
            <label>Bank transaction ID header<input name="column-transaction"></label>
          </div>
          <p>If the CSV lacks a running balance, enter the EUR balance at the end of the opening date.</p>
          <div class="ws-inputs">
            <label>Opening date<input name="opening-date" type="date"></label>
            <label>Opening balance (EUR)<input name="opening-amount" inputmode="decimal" placeholder="2,000.00"></label>
          </div>
        </details>
        <label class="ws-consent ws-booked-only"><input name="bookedOnly" type="checkbox">
          The CSV has no status column and contains only booked movements.</label>
        <label class="ws-consent"><input name="synthetic" type="checkbox" required> These documents use EUR and contain synthetic data only.</label>
        <p class="ws-feedback" role="alert" id="ws-import-error" hidden></p>
        <button type="button" class="ws-button ws-button-link" id="ws-open-existing" hidden>Open existing payment</button>
        <div class="ws-dialog-actions"><button class="ws-button ws-button-dark" type="submit" id="ws-save">Review documents <span aria-hidden="true">↗</span></button></div>
      </form>
    </dialog>
    <dialog class="ws-dialog" id="ws-shared-dialog" aria-labelledby="ws-shared-heading">
      <form id="ws-shared-form">
        <div class="ws-dialog-head"><h2 id="ws-shared-heading">Payment plan</h2>
          <button type="button" class="ws-button ws-square" data-ws-close aria-label="Close shared cash check">×</button></div>
        <p>Choose two or more unpaid bills checked against the same version of a bank statement.</p>
        <button type="button" class="ws-button ws-button-link" id="ws-plan-example" hidden>Try Alder and Cedar</button>
        <fieldset class="ws-shared-bills"><legend>Unpaid bills to compare</legend><div id="ws-shared-bills"></div></fieldset>
        <label class="ws-consent"><input name="sameAccount" type="checkbox" required>
          These bills are unpaid and draw from the same bank account.</label>
        <div class="ws-dialog-actions"><button class="ws-button ws-button-dark" type="submit" id="ws-shared-submit">Check combined coverage</button></div>
        <p id="ws-shared-error" class="ws-feedback" role="alert" hidden></p>
      </form>
      <section class="ws-shared-result" id="ws-shared-result" aria-labelledby="ws-shared-result-heading" hidden>
        <h3 id="ws-shared-result-heading" aria-live="polite"></h3>
        <p id="ws-shared-observed"></p>
        <div id="ws-shared-proof"></div>
        <ul id="ws-shared-checkpoints"></ul>
      </section>
      <details class="ws-deadline" id="ws-deadline" hidden>
        <summary>Check a different deadline</summary>
        <form id="ws-deadline-form">
          <p>The proposed deadline is used only in this comparison. It needs the supplier’s agreement. A date without a time uses the start of that day.</p>
          <div class="ws-inputs">
            <label>Bill<select name="caseId" required></select></label>
            <label>Proposed date<input name="dueDate" type="date" required></label>
            <label>Proposed time (optional)<input name="dueTime" type="time"></label>
          </div>
          <p id="ws-deadline-original"></p>
          <button type="submit" class="ws-button ws-button-dark" id="ws-deadline-submit">Compare deadlines</button>
          <p id="ws-deadline-error" class="ws-feedback" role="alert" hidden></p>
        </form>
        <section class="ws-shared-result" id="ws-deadline-result" aria-labelledby="ws-deadline-heading" hidden>
          <h3 id="ws-deadline-heading" aria-live="polite"></h3>
          <p id="ws-deadline-summary"></p>
          <p id="ws-deadline-observed"></p>
          <div id="ws-deadline-proof"></div>
        </section>
      </details>
    </dialog>
    <dialog class="ws-dialog ws-batch-dialog" id="ws-batch-dialog" aria-labelledby="ws-batch-title">
      <div class="ws-dialog-head"><h2 id="ws-batch-title">Review supplier replies</h2>
        <button type="button" class="ws-button ws-square" data-ws-close aria-label="Close batch review">×</button></div>
      <div class="ws-switch ws-batch-switch" role="group" aria-label="Batch view">
        <button type="button" id="ws-batch-show-live" aria-pressed="true">My payments</button>
        <button type="button" id="ws-batch-show-demo" aria-pressed="false">Live Polza demo</button>
        <button type="button" id="ws-batch-show-replay" aria-pressed="false">Benchmark replay</button>
      </div>
      <section id="ws-batch-live" aria-label="Review selected payments">
        <p>Check proposed deadlines together. Each payment stays on its current deadline until you apply a verified reply in its card.</p>
        <p id="ws-batch-error" class="ws-feedback" role="status" hidden></p>
        <form id="ws-batch-form">
          <div class="ws-batch-actions">
            <label>Review mode<select name="mode"><option value="adaptive">Adaptive queue</option><option value="one-pair">One pair</option></select></label>
            <button type="button" class="ws-button" id="ws-batch-fill">Fill Cedar &amp; Alder examples</button>
          </div>
          <p id="ws-batch-setup" hidden></p>
          <div id="ws-batch-choices" class="ws-batch-choices"></div>
          <label class="ws-consent"><input name="confirmedSource" type="checkbox" required> These replies are synthetic and match the selected suppliers.</label>
          <div class="ws-dialog-actions"><button type="submit" class="ws-button ws-button-dark" id="ws-batch-submit">Start review</button></div>
        </form>
        <section id="ws-batch-results" class="ws-batch-results" aria-label="Batch progress" hidden></section>
        <button type="button" class="ws-button" id="ws-batch-new" hidden>Review another batch</button>
      </section>
      <section id="ws-batch-demo" aria-label="Live synthetic workload" hidden>
        <p>Check 20 synthetic supplier replies against booked bank evidence. A run uses 40 planned Polza requests.</p>
        <div class="ws-batch-actions">
          <button class="ws-button ws-button-dark" id="ws-demo-start" type="button">Run 20 tasks through Polza</button>
          <button class="ws-button" id="ws-demo-play" type="button" hidden>Replay this run</button>
          <button class="ws-button" id="ws-demo-peak" type="button" hidden>Jump to peak</button>
        </div>
        <p id="ws-demo-status" role="status"></p>
        <p id="ws-demo-clock" class="ws-demo-run-id" hidden></p>
        <div id="ws-demo-trace" class="ws-batch-results" hidden></div>
        <ol id="ws-demo-tasks" class="ws-demo-tasks" aria-label="Invoice reviews over time" hidden></ol>
        <div id="ws-demo-replay-controls" hidden>
          <label class="ws-batch-scrub" for="ws-demo-position">Replay position <output id="ws-demo-position-label"></output></label>
          <input id="ws-demo-position" class="ws-batch-range" type="range" min="0" max="1000" value="0">
        </div>
        <details id="ws-demo-details" class="ws-demo-details" hidden>
          <summary>Technical details</summary>
          <p id="ws-demo-run-id" class="ws-demo-run-id"></p>
          <p id="ws-demo-cost" class="ws-demo-run-id" hidden></p>
        </details>
      </section>
      <section id="ws-batch-replay" aria-label="Recorded benchmark" hidden>
        <p>Replay a saved Polza run on synthetic invoices. Playback makes no model requests.</p>
        <div class="ws-batch-actions">
          <label>Workload<select id="ws-batch-size"><option value="1">1 task</option><option value="5">5 tasks</option><option value="20" selected>20 tasks</option></select></label>
          <label>Trace<select id="ws-batch-mode"><option value="adaptive">Adaptive queue</option><option value="one-pair">One pair</option></select></label>
          <button type="button" class="ws-button ws-button-dark" id="ws-batch-play">Play recorded run</button>
        </div>
        <div id="ws-batch-comparison"></div>
        <div id="ws-batch-trace" class="ws-batch-results"></div>
        <label class="ws-batch-scrub" for="ws-batch-position">Replay position <output id="ws-batch-position-label"></output></label>
        <input id="ws-batch-position" class="ws-batch-range" type="range" min="0" max="1000" value="0">
      </section>
    </dialog>
    <dialog class="ws-dialog" id="ws-settings-dialog" aria-labelledby="ws-settings-heading">
      <form id="ws-settings">
        <div class="ws-dialog-head"><h2 id="ws-settings-heading">Workspace preferences</h2>
          <button type="button" class="ws-button ws-square" data-ws-close aria-label="Close preferences">×</button></div>
        <p>Saved in this browser. Time zone and date order apply to new uploads.</p>
        <div class="ws-inputs">
          <label>Default view<select name="view"><option value="agenda">Agenda</option><option value="calendar">Calendar</option></select></label>
          <label>Time zone<select name="timezone">${zoneOptions}</select></label>
          <label>CSV date order<select name="dateOrder"><option value="DMY">Day / month / year</option><option value="MDY">Month / day / year</option></select></label>
        </div>
        <p id="ws-settings-error" class="ws-feedback" role="alert" hidden></p>
        <div class="ws-dialog-actions"><button class="ws-button ws-button-dark" type="submit">Save preferences</button></div>
      </form>
    </dialog>
    <dialog class="ws-dialog" id="ws-source-dialog">
      <div class="ws-dialog-head"><h2 id="ws-source-title"></h2><button type="button" class="ws-button ws-square" data-ws-close aria-label="Close document">×</button></div>
      <div id="ws-source-content"></div>
    </dialog>
  </main>`
}
