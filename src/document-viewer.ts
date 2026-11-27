export function renderDocumentViewer(expand = false): string {
  return `<div class="source-viewer">
    <header class="sv-header"><h2>Source documents</h2>${expand ? '<button class="sv-icon" type="button" data-sv="expand" aria-label="Expand source viewer" title="Expand source viewer">⤢</button>' : ''}</header>
    <div class="sv-switch" role="group" aria-label="Document type">
      <button type="button" data-sv="invoice" aria-pressed="true">Invoice <span>PDF</span></button>
      <button type="button" data-sv="addendum" aria-pressed="false" hidden>Addendum <span>PDF</span></button>
      <button type="button" data-sv="statement" aria-pressed="false">Statement <span>CSV</span></button>
    </div>
    <div class="sv-file"><span data-sv="filename"></span><button type="button" class="sv-copy" data-sv="copy" hidden>Copy source ID</button><div data-sv="pages" class="sv-pages" hidden>
      <button class="sv-icon" data-sv="previous" type="button" aria-label="Previous PDF page">‹</button>
      <span data-sv="page-label"></span>
      <button class="sv-icon" data-sv="next" type="button" aria-label="Next PDF page">›</button>
    </div></div>
    <div class="sv-pdf-tools" data-sv="pdf-tools" hidden>
      <button type="button" data-sv="zoom" aria-pressed="false">Zoom in</button>
      <a data-sv="original">Download original PDF</a>
    </div>
    <div class="sv-cues" data-sv="cues" aria-label="Cited evidence" hidden></div>
    <p class="sv-message" data-sv="message" role="status" hidden></p>
    <div data-sv="pdf-scroll" class="sv-sheet" tabindex="0" aria-label="Original PDF page" hidden>
      <div class="sv-paper" data-sv="paper"><div class="sv-marks" data-sv="marks"></div></div>
    </div>
    <div data-sv="csv-scroll" class="sv-table-wrap" tabindex="0" aria-label="Original bank statement rows" hidden></div>
    <p data-sv="note" class="sv-note" hidden></p>
  </div>`
}
