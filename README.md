# Payout Gap Check

**See which supplier bills you can pay by their deadlines and what to do about a shortfall.** Payout Gap Check turns invoices and bank records into a payment calendar with evidence for each decision.

[For judges](#for-judges) · [Try Cedar](https://kachkobart.github.io/payout-gap-check/judge/) · [Follow the agents](https://kachkobart.github.io/payout-gap-check/judge/#review) · [See the workflow](#demo) · [Run locally](#quickstart) · [Architecture](#architecture) · [Evaluation](#evaluation)

## For judges

The browser demo uses synthetic data and saved Mozaik runs. It opens without a login or an API key.

| Finance track criterion | Where to check it |
| --- | --- |
| Usefulness (30) | In [Cedar](https://kachkobart.github.io/payout-gap-check/judge/#cedar), the calendar shows a €1,575 shortfall across two bills. Try both supplier replies. The tentative reply keeps the deadline at 16:00. Apply the explicit agreement to move it to 16:40 and see the shortfall drop to €1,450. |
| Mozaik concurrency (30) | In [Northstar](https://kachkobart.github.io/payout-gap-check/judge/#review), select **Both agents reading**, then **Question to bank**. Two loops read different documents in parallel, share their findings, and hand off a payout question. In the [batch replay](https://kachkobart.github.io/payout-gap-check/judge/#replay), select **Jump to peak** to see six agents active. [Architecture](#architecture) · [Benchmark](evidence/review-queue/README.md) |
| Reproducibility (25) | [Quickstart](#quickstart) shows how to run the full workspace with `npm ci` and `npm run workspace`. Try the bundled examples without a key. Run `npm run verify` for the type check, tests and HTTP smoke check. |
| Care with financial data (15) | In [Northstar](https://kachkobart.github.io/payout-gap-check/judge/#review), select **Verified result** to see the highlighted invoice fields and bank row `CSV-R5`. Switch to **Payout booked** to see the gap fall from €1,550 to €50. Code checks the booking status and source reference, then calculates in integer cents. [Source files and audit records](evidence/workspace/README.md) |

## What it can do

- **Read invoices and bank evidence.** Import a supplier PDF, an optional addendum and a EUR bank CSV. Open the invoice amount and deadline on the PDF and the matching rows in the statement.
- **Forecast the cash shortfall.** Check one bill or combine unpaid bills on the same account. Count booked cash and see the first deadline the balance cannot cover.
- **Check payout and transfer status.** Match Stripe, Square and GoCardless Sandbox payouts to booked statement entries. Check an existing Wise Sandbox transfer from its payment card.
- **Suggest a later date and draft the request.** Use an observed bank credit to find a deadline that reduces the gap. Edit or copy a draft with the invoice reference and proposed time. After explicit agreement, apply the change and recalculate the calendar. The original invoice and reply history stay available.
- **Run and replay agent checks.** Two Mozaik agents review the invoice and bank records in parallel. For batches of supplier replies, the adaptive queue grows from **one to three pairs** as work remains. Replays show what the agents read, which question they exchanged and which rows supported the outcome. Results can also be exported as JSON or HTML.

**Measured on 20 synthetic reviews:** one pair took **38.22 s**. The adaptive queue reached **six active agents** and took **16.05 s**, with **20/20** correct decisions and bank citations in both modes. [Replay the queue](https://kachkobart.github.io/payout-gap-check/judge/#replay) · [Benchmark evidence](evidence/review-queue/README.md)

## Why it matters

A supplier invoice can come due while the money from a sale is still in transit. One merchant reported that a payout hold kept them from restocking. Even with money in the bank, checking each invoice separately can count the same balance twice. [Merchant account](https://community.shopify.com/t/why-are-my-payouts-on-hold-and-when-will-they-be-released/272989/1)

In the 2025 U.S. Small Business Credit Survey, **50%** of small employer firms reported uneven cash flow. In a separate survey, **52%** of EU enterprises reported problems from late payments in 2024.

![Two independent surveys. Among U.S. small employer firms in 2025, 50% reported uneven cash flow and 54% reported difficulty paying operating expenses. The EU share reporting problems from late payments was 47%, 44%, 42%, 43%, 47% and 52% from 2019 to 2024.](docs/images/cash-flow-survey.png)

*Chart sources* · [Federal Reserve Banks, 2026 Report on Employer Firms, p. 3](https://www.fedsmallbusiness.org/-/media/project/clevelandfedtenant/fsbsite/reports/2026/2026-report-on-employer-firms/2026-report-on-employer-firms.pdf#page=9) · [EU Payment Observatory, 2025 Annual Report, fig. 1](https://single-market-economy.ec.europa.eu/document/download/db1722d8-9cad-40fd-9ad4-f56a907317fa_en?filename=AnnualReport2025_FinalC.pdf#page=14)

## How Payout Gap Check helps

1. **Check what is due.** Read the supplier invoice and use the bank statement to see how much cash is available by the deadline. Open the invoice and supporting bank rows from the result.
2. **See the first shortfall.** Confirm which unpaid bills use the same account. The calendar counts only booked cash and shows when the balance first falls short and whether a later booking could reduce the gap.
3. **Act on a proposed deadline.** If a move helps, the workspace shows the remaining shortfall and prepares an editable note with the invoice reference and proposed time. The user can apply a new deadline after the supplier explicitly agrees.

## Demo

Try the Cedar decision, Northstar agent review and adaptive batch replay in your browser. [Open the public demo](https://kachkobart.github.io/payout-gap-check/judge/)

### 1. Find the shortfall and a possible move

Alder and Cedar share one bank account. Together they are **€1,575 short at 16:00**. The statement records a **€125 credit at 16:40**, so moving Cedar to that time would leave **€1,450** to fund. Open the bank row to see where the proposed time comes from. [Alder and Cedar inputs](evidence/README.md)

![Calendar showing the €1,575 combined shortfall and the effect of moving Cedar to 16:40](docs/images/cash-outlook.png)

### 2. Check which money is available

In the Northstar case, the supplier agent asks whether a **€1,500** payout was booked by the deadline. The bank agent points to row 5, where it is marked pending. Their initial requests overlapped for **2.000 seconds**. The replay highlights the invoice total, deadline and cited row. Switch to the booked version to see the shortfall fall from **€1,550 to €50**. [Replay the evidence](https://kachkobart.github.io/payout-gap-check/judge/#review) · [Northstar inputs and audit pair](evidence/workspace/README.md)

![The supplier agent's question and highlighted bank row 5, marked Pending](docs/images/northstar-handoff.png)

### 3. Draft the request and apply the reply

For Cedar, the workspace prepares a note the merchant can edit or copy.

> Hi Cedar team,
>
> Can we move the payment deadline for invoice CSE-318 to 4:40 pm CET on 30 November 2026?
>
> Thanks

A tentative reply keeps the deadline at 16:00. Apply the explicit agreement to move it to 16:40 and recalculate the calendar. The Cedar card keeps the earlier deadline, updated deadline and booked credit together. [Try both replies](https://kachkobart.github.io/payout-gap-check/judge/#cedar) · [Supplier workflow](docs/SUPPLIER-COMMUNICATION.md)

![Cedar after agreement, with the 16:40 deadline and a recalculated €1,450 shortfall](docs/images/cedar-approval.png)

### 4. Replay the adaptive queue

In the public demo, choose **Jump to peak** to see six agents active in the saved browser run. In a separate benchmark, the same 20 synthetic reviews took **38.22 s with one pair** and **16.05 s with the adaptive queue**. Both modes got all 20 decisions and bank citations right. [Try the replay](https://kachkobart.github.io/payout-gap-check/judge/#replay) · [Benchmark method and recordings](evidence/review-queue/README.md)

![Six agents review three synthetic payments while earlier reviews are ready](docs/images/live-batch-review.png)

## Quickstart

Run these commands from the repository directory with Node.js 24 or newer.

```sh
npm ci
npm run workspace
```

Open the workspace at `http://127.0.0.1:4317/` or use the address shown in the terminal. Installation needs access to npm. The local checks and bundled replays need no API key. In PowerShell use `npm.cmd ci` and `npm.cmd run workspace` if the npm shim is blocked.

1. **Try Cedar in one click.** Choose **Try Cedar sample** in the workspace header. Under **Open supplier replies**, select each synthetic example and use **Record reply** to see how it affects the calendar.
2. **Replay the agents.** Open **Interactive demo** and select **Replay saved run**. Choose the bank reply’s statement row or **Invoice total** to highlight the source.
3. **Run on new documents.** Set `POLZA_API_KEY` in a local `.env`, restart and select **Check with agents** on a synthetic invoice PDF and EUR bank CSV. [Environment example](.env.example) · [File formats and setup](docs/USAGE.md)

[Open Cedar sample locally after starting the workspace](http://127.0.0.1:4317/?judge=1)

## Architecture

```mermaid
flowchart TD
    subgraph Coverage["Invoice coverage"]
        Start["Case starts"] --> Supplier["Supplier agent · PDF and deadline"]
        Start --> Bank["Bank agent · CSV and booked cash"]
        Supplier --> State["Shared Mozaik case state"]
        Bank --> State
        State -->|Was this payout booked by the cutoff?| Followup["Bank agent follow-up"]
        Followup -->|Cited bank row or missing proof| Verify["Source checks + integer-cent calculation"]
    end
    subgraph Replies["Supplier replies"]
        Queue["Adaptive queue · one to three pairs"] --> ReadReply["Supplier reply reviewer"]
        Queue --> ReadBank["Bank deadline reviewer"]
        ReadReply --> Confirm["Verified agreement and bank evidence"]
        ReadBank --> Confirm
    end
    Verify --> Card["Calendar, proposed deadline and supplier draft"]
    Confirm -->|User applies the deadline| Card
```

The two agent loops begin concurrently. The bank follow-up answers the supplier agent's question after both initial findings reach shared state. The code validates source citations and calculates the shortfall in integer cents. A payout link requires a unique booked movement with the same signed amount and exact reference. The card shows how far the statement evidence reaches. [Architecture and event flow](docs/ARCHITECTURE.md)

Download a check as JSON or read it through the local API. The CLI accepts a normalized case directory and writes an HTML report and a full audit. [Integration guide](docs/INTEGRATION.md)

## Payment providers

| Workflow | Supported sources |
| --- | --- |
| Confirm money in the bank | A EUR bank CSV with booked movements |
| Match an incoming payout | Stripe, Square or GoCardless Sandbox with the relevant read permission |
| Check an existing supplier transfer | Wise Sandbox status and recipient amount |
| Prepare payment details | Copy a local draft from checked invoice terms |

Try the booked, pending and bounced GoCardless examples under **Load sample workspace**. The **Incoming payouts** panel requests EUR payout amounts, statuses and bank references when a sandbox token is configured. The health check returned HTTP 200 and the payout list returned HTTP 401 without a token. The list and bank-matching workflow were verified with synthetic responses. Confirmed cash comes from booked bank CSV rows. [Provider setup and verification](docs/USAGE.md#optional-provider-credentials)

## Evaluation

API cost estimates use the Bank of Russia rate on 27 November 2026 of 82.1265 RUB per USD, rounded to four decimal places after conversion. Raw billing remains in the run evidence. [Exchange rate source](https://cbr.ru/eng/currency_base/daily/?UniDbQuery.Posted=True&UniDbQuery.To=27.11.2026)

| Check | Recorded result |
| --- | --- |
| Initial request overlap | **2.000 s** pending and **2.205 s** booked, with distinct agents and loop IDs. [Northstar traces](evidence/workspace/README.md) |
| Parallel versus sequential | **4.856 s** versus **7.160 s** median, with the same validated result in all three pairs on one reserve case. [Paired audits](evidence/benchmark/comparison.json) |
| Model comparison | **12/12** exact for GPT-4.1 Mini and **7/12** for GPT-4.1 Nano. Six synthetic cases, two repeats per model, including two held-out cases. [Protocol and results](evidence/quality/README.md) |
| ETA-only baseline | **2/6** false Covered decisions. [Per-case results](evidence/quality/comparison.json) |

### One analyst or two agents?

We ran the same three synthetic cases twice per configuration on GPT-4.1 Mini through Polza. One analyst received all the records in a single call. The Mozaik pair made two overlapping initial calls and a bank follow-up. Both used the same ledger, evidence validators and expected results.

| Configuration | Exact results | Passed citation check | Rejected results | False Covered | Median wall time (all runs) | Est. cost for 6 runs (USD) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| One analyst, initial prompt | 0/6 | 0/6 | 6 | 0 | 4.644 s | 0.0076 |
| One analyst, clarified prompt | 4/6 | 4/6 | 2 | 0 | 4.667 s | 0.0073 |
| Two agents, Mozaik | **6/6** | **6/6** | **0** | 0 | 4.825 s | 0.0123 |

The initial prompt produced four responses with bracketed citation IDs. Clarifying the format fixed those four rejections. On both attempts at the amended deadline case, the same analyst cited the booked row but still judged payout proof against the invoice total. The validator rejected those answers. The pair cost about 1.7× as much as the clarified one-call run. Its observational median was close, and the follow-up was measured in a separate batch. The pair includes a code-constrained review schema, so this measures the whole workflow. [Protocol, case results and raw measurements](evidence/agent-count/README.md)

### Same checks, one or two agents

In the controlled test, one sequential agent, two sequential agents and two parallel agents used the same three planned requests, evidence, prompt templates, JSON schemas and validators. Each model ran the same three cases twice per mode. Values in each cell follow that order.

| Polza model | Exact results / 6 | Full citation passes / 6 | Median accepted time | Est. cost per six trials (USD) |
| --- | --- | --- | --- | --- |
| GPT-4.1 Mini | **6 · 6 · 6** | 6 · 6 · 6 | 8.066 · 7.906 · 5.611 s | 0.0125 · 0.0122 · 0.0122 |
| GPT-4.1 Nano | 5 · 4 · 5 | 5 · 4 · 5 | 5.636 · 5.550 · 4.127 s | 0.0029 · 0.0025 · 0.0028† |
| GPT-4o mini | 0 · 0 · 0 | 0 · 0 · 0 | — | 0.0015 · 0.0015 · 0.0018† |
| Claude Haiku 4.5 | **6 · 6 · 6** | 6 · 6 · 6 | 6.659 · 6.427 · 4.599 s | 0.0492 · 0.0491 · 0.0492 |
| Gemini 2.5 Flash-Lite | **6 · 6 · 6** | 6 · 6 · 6 | 5.121 · 5.731 · 4.242 s | 0.0032 · 0.0033† · 0.0033 |
| DeepSeek V3.2 | 4 · 3 · 4 | 4 · 3 · 4 | 12.481 · 15.121 · 9.502 s | 0.0050 · 0.0036† · 0.0045 |

With GPT-4.1 Mini, both sequential modes scored 6/6. Running the same two agents in parallel cut wall time in all six exact pairs, with a median paired reduction of **28.6%**. In this sample, scheduling provided a measured speed gain. Adding a second sequential agent provided no observed accuracy gain. The previous section compares a different design with one request.

Claude Haiku 4.5 and Gemini 2.5 Flash-Lite also passed every trial in all three modes. Their median paired gains from parallel scheduling were 27.8% and 30.8% respectively. Gemini had the lowest reported cost and the shortest median parallel time among models that passed every trial. The comparison covers three known cases.

† Reported subtotal. Some aborted or failed requests lacked billing data. Rejected runs can stop before all three planned calls. [Controlled protocol, raw trials and billing](evidence/agent-topology/README.md)

### Adaptive queue for supplier replies

Both modes use two Mozaik reviewers per payment. The adaptive queue starts with one pair and admits up to three, with one open review per supplier. The same GPT-4.1 Mini model, prompts, validators and synthetic inputs ran in both modes through Polza.

| Tasks | One pair | Adaptive queue | Peak active agents, fixed / adaptive | Exact results, both modes |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1.99 s | 2.04 s | 2 / 2 | 1/1 |
| 5 | 9.42 s | 5.97 s | 2 / 5 | 5/5 |
| 20 | 38.22 s | 16.05 s | 2 / 6 | 20/20 |

The 20-task batch finished **2.38× as fast** at about 0.0126 USD per mode. On one task, the two timings were within 0.05 seconds. Each cell is one run. The test used distinct suppliers and measured agreement classification and the cited bank row. [Benchmark method and replay data](evidence/review-queue/README.md)

Run `npm run verify` for TypeScript, automated tests and an HTTP check of the local workspace and bundled replays. [Evidence index](evidence/README.md) · [Audit and retest](docs/AUDIT-RETEST-2026-11-27.md) · [GitHub Actions](.github/workflows/ci.yml)

Built for the JigJoy Agents in Finance track. The examples use synthetic EUR data for operational review. [Track brief](https://build.jigjoy.ai/tracks/finance) · [Security](SECURITY.md) · [GitHub setup](docs/REPOSITORY.md)
