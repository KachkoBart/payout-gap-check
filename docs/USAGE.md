# Using the payment workspace

[Quickstart](../README.md#quickstart) · [Architecture](ARCHITECTURE.md) · [Evidence](../evidence/README.md)

## Import and check a payment

1. Open the local address printed by `npm run workspace`. Use **Upload documents** to add the invoice and bank export. You can also choose **Load sample workspace** and select Northstar Cartons, Montrose Papers or Bracken Print Works.
2. Use **Check coverage locally** to enter the outstanding amount and cutoff. Use **Check with agents** to extract and verify those fields from documents with an optional Polza key.
3. Use **Update statement and recheck** to upload a new CSV from the same account. The workspace reuses the checked invoice amount and cutoff, recalculates coverage locally, and links the confirmed payout row and the previous statement when available. Until you check the invoice terms, the action is **Update bank statement**.
4. Open **Supplier payment** to copy a draft after the invoice has been checked. Check beneficiary details separately before using the draft in a payment provider.

Use synthetic data. A date-only invoice cutoff uses the start of the day. A date-only bank row uses end of day. If the statement ends before the cutoff, the card reports the observation date. Coverage is an operational cash check for one EUR account per payment.

| Input | Requirements |
| --- | --- |
| Invoice PDF | Selectable text, up to 512 KB. Include the currency, amount and payment terms. |
| Optional PDF addendum | Selectable text, up to 512 KB. Include explicit approval for any revised cutoff. |
| Bank CSV | UTF-8, up to 64 KB. Comma, semicolon and tab separators are supported. Supply booking date, signed amount or debit and credit columns, and running balances or an opening balance. Include a status column if entries can be pending. |
| Optional payout proof | Put an exact provider payout ID or supported bank reference in its own column. Use **Statement options** to map unfamiliar headers. An exact reference and signed amount must resolve to one booked movement. |

Imported documents, versioned checks and live audit output are stored under `out/`. Set `CASH_GAP_DATA_DIR` before starting to keep a separate workspace on disk. **Preferences** remembers the default view, time zone and CSV date order in this browser. Time zone and date order apply to new uploads. Replacement CSVs use the original import's mapping and opening balance. If a replacement is invalid, the previous statement and result remain on the card. [Sample documents](../cases/product-samples/) · [Public format references](../evidence/OPEN-FORMATS.md)

Uploading the same invoice PDF and matching statement again opens the existing card, even under different filenames. For a different statement, open that card and use its bank update action. A different addendum triggers a separate notice and preserves the saved documents.

If a CSV has no status column, confirm in the upload form that the specific file contains only booked movements. Saved statusless statements from older versions remain viewable and require confirmation before a new coverage result. Upload the statement again with the confirmation or supply an export with booking statuses. The parser rejects ambiguous or nonexistent local times around daylight saving changes. A CSV can specify the offset for a repeated hour. Confirm a clear cutoff from the invoice for manual checks.

If the CSV contains entries with identical fields, include a unique bank transaction ID for each movement. The importer recognizes `Transaction ID` and also accepts a custom header under **Statement options**. Repeated IDs in booked rows are rejected. A bank transaction ID identifies a movement. A payout reference links a processor record to that movement.

## Make a payment plan

Each payment card checks one bill. Choose **Plan payments** in the calendar for two to thirty unpaid bills using the same bank account and statement version. Check the invoice terms on each bill first, select them and confirm the account. The calendar shows the first shortfall. The plan lists cumulative amounts due and confirmed bank cash at each cutoff. Open a bank row to inspect the statement.

For a key-free example, load the sample workspace. The cash outlook shows that Alder and Cedar have €4,150 due at 16:00 on 30 November. The statement supports €2,575 at that time, leaving €1,575 to fund. Choose **View date** to highlight the affected day. For uploaded bills with identical statement evidence, confirm that they are unpaid and use one account before the calendar combines them.

The app tests single-bill moves at times supported by later booked credits. It picks the lowest peak shortfall, then the shortest postponement, then the smaller bill. Here it proposes Cedar at 16:40, when a €125 credit reduces the shortfall to €1,450. **Open credit row 5** highlights that booking. **Review proposed change** compares the proposal with Cedar's original 16:00 deadline. You can also enter another time manually. The statement ends at 16:40. A manual time outside the observed period reuses the last observed balance and shows that limit. A change of deadline requires supplier approval. [Calendar screenshot](images/cash-outlook.png)

## Optional provider credentials

Set only the credentials you need in a git-ignored `.env` next to `package.json`. Start from [the example](../.env.example) and restart the workspace after editing it.

| Feature | Variable | In the payment card |
| --- | --- | --- |
| Polza model access | `POLZA_API_KEY` | **Check with agents** sends extracted synthetic records for inference. Optionally set `POLZA_MODEL` to a compatible structured-output streaming model. |
| Stripe Sandbox payout list | `STRIPE_SANDBOX_KEY` with Payouts Read | **Payout sources → Payout provider → Stripe Sandbox → Load payouts**. Attach one EUR payout. |
| Square Sandbox payout list | `SQUARE_SANDBOX_TOKEN` with PAYOUTS_READ | **Payout sources → Payout provider → Square Sandbox → Load payouts**. Attach one EUR payout. A Square `end_to_end_id` can match the bank CSV. |
| GoCardless Sandbox payouts | `GOCARDLESS_SANDBOX_TOKEN` with read access | **Incoming payouts** loads automatically when you open the workspace. Use **Refresh payouts** to read again. On a payment card, use **Payout sources → GoCardless Sandbox → Load payouts** to attach an individual payout. |
| Wise Sandbox transfer status | `WISE_SANDBOX_TOKEN` with access to the test transfer | **Supplier payment → Check transfer status**. Enter an existing numeric transfer ID. The card shows the provider’s status, reported issues and recipient amount. |

The payment integrations read sandbox records. Wise status informs the supplier payment card. The bank CSV supplies confirmed cash. The anonymous Stripe request returned HTTP 403. Square and Wise were tested against example responses, and their sandbox hosts returned HTTP 401 without credentials. [Stripe connectivity check](../evidence/stripe-sandbox/verification.json) · [Stripe payouts](https://docs.stripe.com/api/payouts/object) · [Square payouts](https://developer.squareup.com/reference/square/payouts-api/list-payouts) · [Wise transfers](https://docs.wise.com/api-reference/transfer/transferget)

GoCardless is useful for shops collecting membership fees, subscriptions or invoices by direct debit. The adapter reads domestic EUR net amounts in cents plus the expected date and exact bank reference. `paid` means GoCardless sent the payout. The app matches it to a unique booked bank row before marking the payout confirmed. The list covers payouts created in the last 90 days and marks partial results if it reaches the page limit. Refreshing can show a change to an attached payout. Use **Apply payout update** on the payment card to save it and recheck coverage. If a list changes or expires while you select a payout, reload it before attaching.

The provider's health check returned HTTP 200 on 27 November 2026. The EUR listing returned HTTP 401 without an access token. The browser workflow and payout parsing were tested with synthetic responses. [GoCardless payout API](https://docs.gocardless.com/docs/api-reference/payout) · [GoCardless sandbox setup](https://docs.gocardless.com/docs/developer-resources/testing-and-sandbox)

For a key-free provider walkthrough, open Northstar and choose **Payout sources → Square Sandbox → Try Square example**. Check the €3,750 invoice due on 27 November 2026. Choose **Update statement and recheck → Use sample with booked payout** to see the exact Square reference on the €1,500 credit. **Supplier payment → Try Wise example** shows a synthetic €3,750 transfer awaiting funding.

## GoCardless sample walkthrough

Choose **Load sample workspace**. **Incoming payouts** shows three clearly labelled synthetic records if no GoCardless token is configured. Choose **Open payment** beside a payout to see the associated invoice, bank evidence and calculated result. [Payout panel screenshot](images/gocardless-payouts.png)

| Payment | Payout | Result |
| --- | ---: | --- |
| Alder Membership Print | €1,375 sent | Matches bank row 3. The €2,460 invoice is covered by €2,575 in cash at the cutoff. |
| Juniper Workshop Materials | €1,250 pending | Excluded from cash. €1,080 still to fund on the statement provided. |
| Stonebridge Kiln Services | €600 bounced | Excluded from cash. A separate later credit falls after cutoff. €235 short. |
| Linden Candle Supply | €1,200 split across two bank credits | Both booked credits enter the balance. The payout remains unmatched as a single booking. |
| Harbor Loom Supplies | €1,000 with a different bank reference | The booked credit enters bank cash. The pending payout remains unconfirmed. |

The additional cases ship with pre-entered invoice terms and source PDFs and CSVs. [Sample manifest and files](../cases/product-samples/)

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Workspace port is occupied | Set `CASH_GAP_PORT` in the shell before starting the app. For PowerShell use `$env:CASH_GAP_PORT = '4339'`. Open the address printed in the terminal. |
| PDF has no selectable text | Export a text PDF from the invoicing system. |
| CSV headers are unfamiliar | Map the date, signed amount or debit/credit, running balance, and status in **Statement options**. |
| Live button is disabled | Restart after setting a Polza key, or open **Interactive demo** for a saved run. |
| Provider denies access | Check that the token is for the sandbox and has the relevant read permission. The sample workflow remains available locally. |
