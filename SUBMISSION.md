# Payout Gap Check · submission draft

## Submission form

| Field | Value |
| --- | --- |
| Project name | Payout Gap Check |
| Contact email | Use the address used to register |
| Team name | Leave blank for a solo entry |
| Track | Agents in Finance |
| Repository URL | https://github.com/KachkoBart/payout-gap-check |
| Live deployment URL | Optional. Add a public deployment URL if available. |
| Demo or video URL | Leave blank for this submission. The README contains the screenshot walkthrough and instructions for opening the local demo. |
| Rules checkbox | Review and accept the rules in the form before submitting |

### What does it do?

Payout Gap Check helps small online merchants see whether booked cash will cover their supplier bills by the time they are due. Upload an invoice PDF and a bank CSV to find the first shortfall on the payment calendar and open the source lines behind it. If moving a bill would help, the app shows the remaining gap and checks the supplier’s reply before the user can apply a new deadline.

### How do the agents run concurrently?

Two Mozaik loops start on the same case event. Supplier Commitments verifies the invoice amount and deadline while Bank Receipts reads the statement and payout evidence. They publish findings to shared case state. The supplier loop then asks the bank loop about the payout at the effective cutoff. Code checks the signed amount, booking status and source reference before calculating the balance in cents.

For independent supplier replies, the queue admits up to three reviewer pairs. In a measured Polza run, 20 synthetic reviews finished in 16.05 seconds with a peak of six active agents, versus 38.22 seconds with one pair. Both modes matched the expected agreement decision and bank row on all 20 tasks.

[Northstar pending](evidence/workspace/pending.json) · [Northstar booked](evidence/workspace/booked.json) · [Batch measurements](evidence/review-queue/comparison.json)

### Screenshots

Upload these four PNGs in order. Each is below the 5 MB limit.

1. [Cash outlook](docs/images/cash-outlook.png). Cedar and Alder each look covered against the same balance. Together they are €1,575 short at 16:00. The proposed Cedar move to 16:40 would leave €1,450 to fund.
2. [Agent handoff with highlighted bank row](docs/images/northstar-handoff.png). In the Northstar case, the supplier agent asks whether the €1,500 payout has cleared. The bank agent cites row 5, where the original statement marks the credit as pending.
3. [Supplier approval and recalculation](docs/images/cedar-approval.png). After the explicit agreement, Cedar's deadline is 16:40 and the combined shortfall is €1,450. The card keeps the original amount and links the booked credit.
4. [Batch replay at peak activity](docs/images/live-batch-review.png). Three independent payments are being reviewed by six agents while earlier results are already available. The screenshot is from the saved browser run.

## Verify from the repository

Start the workspace with the [README quickstart](README.md#quickstart). Choose **Try Cedar sample** to open the calendar on the shortfall and try both supplier replies. Then open **Interactive demo**, keep **Northstar · Payout in transit** selected, and choose **Parallel review** followed by **Outcome**. Open statement row 5, then switch to **Northstar · Payout booked** to see the shortfall fall from €1,550 to €50. Open **Batch benchmark**, select **20 tasks** and compare the two recorded runs. The bundled recordings use synthetic data and replay without provider credentials.

Clean-install check on Windows with Node 24.15.0 and npm 11.12.1. The local candidate installed with `npm ci` and passed TypeScript, 62 automated tests and the HTTP smoke checks without provider credentials.

[Run it from README](README.md) · [Finance track](https://build.jigjoy.ai/tracks/finance) · [Official submission form](https://jigjoy.ai/submit)
