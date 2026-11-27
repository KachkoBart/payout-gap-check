# Use Payout Gap Check in another workflow

[Quickstart](../README.md#quickstart) · [File formats](USAGE.md#import-and-check-a-payment) · [Architecture](ARCHITECTURE.md)

| If you want to… | Use… |
| --- | --- |
| Check one supplier invoice PDF against a bank CSV | [The workspace](../README.md#quickstart). Upload both files and open the payment. |
| Read a result from a script before connecting a model | The bundled Northstar audit below. |
| Read a checked payment from a running workspace | Download its JSON result or use the read-only local API. |
| Run agents from a script on a new normalized case | `npm start` with a case directory and a Polza key. |
| Share the output with someone who only needs to view it | The HTML report. Open it in a browser. |

## Read a result without a key

From the repository root in PowerShell:

```powershell
$run = Get-Content -Raw evidence/workspace/booked.json | ConvertFrom-Json
$run.assessment | Select-Object status, due, cashCents, gapCents
$run.assessment.receipts | Select-Object amountCents, bankId
```

This Northstar run returns `gap`, `370000` confirmed cents, `5000` shortfall cents and `CSV-R5` as the source for the `150000`-cent receipt. The original JSON stores `due` with the UTC offset. Follow the receipt's `bankId` to the original record. [Recorded sample and source files](../evidence/workspace/README.md)

Read `assessment.status` before branching on `gapCents`. A null gap means the check could not establish a dated shortfall. Use `attempts`, `events` and `agents` for traceability. Pin a revision if another program consumes the audit format.

## Read the current result from the workspace

On the payment card, open **Export and audit → Download result (JSON)**. A local script can use the link's payment ID:

```powershell
$origin = 'http://127.0.0.1:4317'
$caseId = 'payment-REPLACE-WITH-THE-ID-IN-THE-DOWNLOAD-LINK'
$result = Invoke-RestMethod "$origin/api/v1/payments/$caseId/result.json"
$result | Select-Object schemaVersion, status, due, observedThrough, cashCents, gapCents
```

Use the loopback address printed at startup. The API serves current payment results and returns HTTP 404 for unchecked or replaced payments. `schemaVersion` is `1`. Amounts use EUR cents. `observedThrough` records the last booked movement in the statement. Compare it with `due` before treating the gap as final. A null gap means the invoice terms are unresolved. `method` identifies the check and `termsFrom` shows where the amount and cutoff came from. Receipts list amounts, reconciliation outcomes and matching bank row IDs. The response omits document content and credentials.

## Run a new case from a script

Install dependencies with `npm ci`, and set `POLZA_API_KEY` in a local `.env`. Start from the [environment example](../.env.example) and the [normalized weekend-restock case](../cases/weekend-restock/). The workspace handles PDF and CSV uploads. The CLI reads the case directory format.

```powershell
npm.cmd start -- --case cases/weekend-restock --out out/integration
```

A completed run writes `out/integration/<case-id>-<run-id>/audit.json` and `report.html`. When agent execution fails, the command exits nonzero and writes `failure.json` in that run directory. Failures during input or configuration setup exit nonzero before a run directory is created. Use the exit code and the audit's `status` when automating the next step.

## Reuse the walkthroughs

Keep the media alongside your documentation and use a relative path from the Markdown file. For a still preview, use [the calendar](images/workspace.png) or [the replay](images/agent-review.png).

```markdown
![Check a supplier payment in the calendar](docs/images/northstar-user-tour.gif)
![See how two agents verify the payout](docs/images/northstar-replay.gif)
```
