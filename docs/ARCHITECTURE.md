# Architecture

[Quickstart](../README.md#quickstart) · [Usage](USAGE.md) · [Evidence](../evidence/README.md)

Payout Gap Check runs as a local Node.js workspace. It imports a supplier PDF, an optional PDF addendum and a EUR bank CSV. A payment version can also hold one payout record from Stripe, Square or GoCardless Sandbox. The GoCardless list loads on workspace startup when configured. Wise transfer status is a separate lookup on the payment card.

```mermaid
flowchart LR
    PDF["Invoice PDF and optional addendum"] --> S["Supplier commitments"]
    CSV["Bank CSV and optional processor payout"] --> B["Bank receipts"]
    Start["Case started"] --> S
    Start --> B
    S --> State["Shared Mozaik case state"]
    B --> State
    State -->|Payout question and cutoff| Check["Bank agent follow-up"]
    Check -->|Exact bank row or missing proof| State
    State --> Cash["Validate evidence and calculate integer cents"]
    Cash --> Out["Payment card, replay and audit"]
```

## What actually runs in parallel

The case event starts two separate `runLoop` calls. Each Mozaik agent invokes its assigned evidence tool and makes a live model request through the Polza runner. The supplier agent finds the invoice amount and effective cutoff. The bank agent reviews the statement, pending entries and any processor record. They publish typed findings into shared `CaseState`. The supplier agent then sends a question about booking before that cutoff. A follow-up loop for the bank agent answers with a cited bank row or leaves the payout unresolved.

The two initial requests may overlap. The follow-up depends on both findings. The recorded overlap is the intersection of two successful initial request intervals with distinct agent and loop IDs. The audit also records provider attempts and observed token-stream intervals. Replays display recorded events and outcome locally. [Implementation](../src/agents.ts) · [Mozaik concurrent agents](https://docs.jigjoy.ai/docs/concurrent-agents) · [Northstar event proof](../evidence/workspace/README.md)

| Event | What changes |
| --- | --- |
| `cash_gap.case_started` | Supplier and bank agents begin their initial loops. |
| `cash_gap.commitments_published` | The invoice finding enters shared state with citations. |
| `cash_gap.receipts_published` | The bank and payout findings enter shared state. |
| `cash_gap.verify_receipt` | The supplier requests proof at the effective cutoff. |
| `cash_gap.verification_published` | The bank agent returns the checked link or reason it remains unresolved. |

## What the code verifies

- An invoice claim must cite the supplied records and support its amount and cutoff. An explicitly unapproved proposal leaves the cutoff unresolved.
- A payout link requires a unique booked movement with the same signed EUR amount and an exact reference. Expected payout dates and processor status are supporting context. The bank snapshot and observed bookings determine available cash.
- Calculations use integer cents. The latest time considered is the earlier of the cutoff and the statement observation. Each payment is assessed against its own statement. The calendar displays these checks per payment.
- Replacing a source creates a new local version. The older result remains linked to the documents it used. When evidence is inconclusive, the card shows what needs clarification.

## Public interactive sample

The public page loads synthetic fixture data. The exporter runs the workspace planner on the Cedar and Alder inputs, calls the supplier draft generator and checks both sample replies. For Northstar, the browser uses recorded request intervals and the actual Mozaik handoff and verification events. The colored PDF marks use the document index coordinates, and the CSV highlight uses the cited row ID. The queue shows recorded capacity, reviewing invoices and finished outcomes. [Public demo](https://kachkobart.github.io/payout-gap-check/judge/) · [Exporter](../scripts/export-judge-demo.ts)

Regenerate the fixture with `node scripts/export-judge-demo.ts`. The Northstar page image is a rendering of the original synthetic PDF. Rebuild it with `pdftoppm -r 115 -png -singlefile cases/product-samples/northstar-invoice.pdf docs/judge/northstar-invoice`.

## Repository map

| Path | Purpose |
| --- | --- |
| [`src/live.ts`](../src/live.ts) and [`src/workspace.ts`](../src/workspace.ts) | Local server, payment cards, source versions and published replay routes |
| [`src/document-import.ts`](../src/document-import.ts) | PDF lines and highlights, CSV fields and normalized payout evidence |
| [`src/agents.ts`](../src/agents.ts), [`src/findings.ts`](../src/findings.ts), [`src/cash.ts`](../src/cash.ts) | Mozaik loops, evidence contracts and deterministic calculation |
| [`src/polza.ts`](../src/polza.ts), [Stripe](../src/stripe-payouts.ts), [Square](../src/square-payouts.ts), [Wise](../src/wise-transfer.ts) | External API adapters |
| [`src/live-recording.ts`](../src/live-recording.ts), [`src/live-client.js`](../src/live-client.js) | Recorded events, live playback and evidence view |
| [`cases/`](../cases/), [`evidence/`](../evidence/), [`tests/`](../tests/) | Synthetic inputs, recorded results and automated checks |
