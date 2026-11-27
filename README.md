# Payout Gap Check

**Can you pay the supplier by Friday if your payout is still pending?** Payout Gap Check compares a supplier invoice with booked bank cash. A small shop can see what is due, how much is still to fund and which source rows support that result.

[Open the interactive demo](https://kachkobart.github.io/payout-gap-check/judge/) · [Run locally](#quickstart) · [Architecture](#architecture) · [Four screenshots](#demo) · [Evaluation](#evaluation)

## What you can try

- **Find a safer deadline.** Cedar and Alder share one balance and are €1,575 short at 16:00. The planner finds a booked €125 credit at 16:40 and suggests moving Cedar. The remaining shortfall would be €1,450.
- **Draft the request to the supplier.** The editable note fills in the invoice reference, proposed date, time and zone. Try a tentative reply, then an explicit agreement. Applying the agreement updates the calendar and preserves the original invoice. [Supplier workflow](docs/SUPPLIER-COMMUNICATION.md)
- **Replay the adaptive agents.** Each invoice has two independent Mozaik reviewers. With more work waiting, the queue admits up to three pairs. The same 20 synthetic reviews took **38.22 s with one pair** and **16.05 s with the adaptive queue**, with 20/20 correct decisions and bank citations in both runs. [Raw measurements](evidence/review-queue/README.md)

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

The two agent loops begin concurrently. The bank follow-up answers the supplier agent's question after both initial findings reach shared state. The public sample uses the same planner and draft generator as the workspace and replays a saved Polza run. [Architecture and event flow](docs/ARCHITECTURE.md)

## Supplier draft example

> Hi Cedar team,
>
> Can we move the payment deadline for invoice CSE-318 to 4:40 pm CET on 30 November 2026?
>
> Thanks

The merchant can edit or copy the draft in the payment workspace. [Try the Cedar sample](https://kachkobart.github.io/payout-gap-check/judge/#cedar) · [Supplier workflow](docs/SUPPLIER-COMMUNICATION.md)

## Why it matters

One shop owner reported that a payout hold kept them from restocking. In the 2025 U.S. Small Business Credit Survey, **50%** of small employer firms reported uneven cash flow. In a separate survey, **52%** of EU enterprises reported problems from late payments in 2024. [Merchant account](https://community.shopify.com/t/why-are-my-payouts-on-hold-and-when-will-they-be-released/272989/1)

![Two independent surveys. Among U.S. small employer firms in 2025, 50% reported uneven cash flow and 54% reported difficulty paying operating expenses. The EU share reporting problems from late payments was 47%, 44%, 42%, 43%, 47% and 52% from 2019 to 2024.](docs/images/cash-flow-survey.png)

*Chart sources* · [Federal Reserve Banks, 2026 Report on Employer Firms, p. 3](https://www.fedsmallbusiness.org/-/media/project/clevelandfedtenant/fsbsite/reports/2026/2026-report-on-employer-firms/2026-report-on-employer-firms.pdf#page=9) · [EU Payment Observatory, 2025 Annual Report, fig. 1](https://single-market-economy.ec.europa.eu/document/download/db1722d8-9cad-40fd-9ad4-f56a907317fa_en?filename=AnnualReport2025_FinalC.pdf#page=14)

## Quickstart

Run these commands from the repository directory with Node.js 24 or newer.

```sh
npm ci
npm run workspace
```

Open the workspace at `http://127.0.0.1:4317/` or use the address shown in the terminal. Installation needs access to npm. The local checks and bundled replays need no API key. In PowerShell use `npm.cmd ci` and `npm.cmd run workspace` if the npm shim is blocked.

1. **Try Cedar in one click.** Select **Try Cedar sample** in the workspace header to load the synthetic examples and open Cedar on 30 November. The card compares the current **€1,575** combined shortfall with **€1,450** if Cedar agrees to 16:40. **Open credit row 5** highlights the booked €125.
2. **Recalculate after agreement.** Under **Open supplier replies**, load a tentative example and select **Record reply** to keep 16:00. Load the confirmed example and record it to apply 16:40 and recalculate the calendar. This sample uses a built-in check of the synthetic reply.
3. **Watch the two agents.** Open **Interactive demo** and select **Replay saved run** to see the recorded Mozaik loops overlap. Choose the bank reply’s statement row or **Invoice total** to highlight the source.
4. **Run on new documents.** Set `POLZA_API_KEY` in a local `.env`, restart and select **Check with agents** on a synthetic invoice PDF and EUR bank CSV. [Environment example](.env.example) · [File formats and setup](docs/USAGE.md)

[Open Cedar sample locally after starting the workspace](http://127.0.0.1:4317/?judge=1)

## Demo

All examples use synthetic data. Start with the payment calendar, then open **Interactive demo** to replay the agent checks without an API key. [Quickstart](#quickstart)

### 1. See the combined cash shortfall

Alder and Cedar each appear covered against the same balance. Together they are **€1,575 short at 16:00**. If Cedar moves to 16:40, a booked €125 credit leaves **€1,450** to fund. **Try Cedar sample** opens the calendar on the relevant date with both amounts in the Cedar card. [Alder and Cedar inputs](evidence/README.md)

![Calendar highlighting the €1,575 combined shortfall and proposing a 16:40 move for Cedar based on the €125 booked credit](docs/images/cash-outlook.png)

### 2. Follow the agents to the bank row

In **Northstar · Payout in transit**, the two model requests overlap for **2.000 seconds**. The supplier agent asks about the €1,500 payout. The bank agent cites the pending row in the original CSV. Switch to **Northstar · Payout booked** to see why the shortfall falls from **€1,550 to €50**. [Highlighted invoice PDF](docs/images/northstar-invoice-evidence.png) · [Northstar inputs and audit pair](evidence/workspace/README.md)

![Supplier asks about the €1,500 credit and the bank agent cites highlighted row 5, marked Pending](docs/images/northstar-handoff.png)

### 3. Apply a supplier-confirmed deadline

In **Cedar Studio Equipment**, a tentative reply keeps the deadline at 16:00. Recording the explicit agreement updates it to 16:40 and recalculates the combined shortfall to **€1,450**. The card presents the original and updated values and links to the booked €125. [Supplier workflow and live verification](docs/SUPPLIER-COMMUNICATION.md)

![Cedar shows the confirmed 16:40 deadline and the recalculated combined shortfall of €1,450](docs/images/cedar-approval.png)

### 4. Check peak activity and compare both runs

Open **Interactive demo → Live batch → Jump to peak** to see six agents active in a saved browser run. Under **Batch benchmark**, the same 20 synthetic tasks took **38.22 s** with one pair and **16.05 s** with the adaptive queue, with **20/20** exact outcomes in both modes. With a local Polza key, **Run 20 tasks through Polza** starts a fresh run and saves its timeline. [Benchmark method and recordings](evidence/review-queue/README.md)

![Six agents reviewing three synthetic payments while earlier reviews are ready](docs/images/live-batch-review.png)

## How it works

The supplier and bank agents start separate Mozaik loops from the same event. They publish their findings to shared state, then the bank agent answers a targeted question from the supplier agent about the effective cutoff. The code validates the citations and calculates the shortfall in integer cents. A payout link needs a unique booked movement with an exact signed amount and reference. If the statement ends before the cutoff, the payment card shows how far the bank evidence reaches. [Architecture and event flow](docs/ARCHITECTURE.md) · [Mozaik documentation](https://docs.jigjoy.ai/docs/concurrent-agents)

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

| Check | Recorded result |
| --- | --- |
| Initial request overlap | **2.000 s** pending and **2.205 s** booked, with distinct agents and loop IDs. [Northstar traces](evidence/workspace/README.md) |
| Parallel versus sequential | **4.856 s** versus **7.160 s** median, with the same validated result in all three pairs on one reserve case. [Paired audits](evidence/benchmark/comparison.json) |
| Model comparison | **12/12** exact for GPT-4.1 Mini and **7/12** for GPT-4.1 Nano. Six synthetic cases, two repeats per model, including two held-out cases. [Protocol and results](evidence/quality/README.md) |
| ETA-only baseline | **2/6** false Covered decisions. [Per-case results](evidence/quality/comparison.json) |

### One analyst or two agents?

We ran the same three synthetic cases twice per configuration on GPT-4.1 Mini through Polza. One analyst received all the records in a single call. The Mozaik pair made two overlapping initial calls and a bank follow-up. Both used the same ledger, evidence validators and expected results.

| Configuration | Exact results | Passed citation check | Rejected results | False Covered | Median wall time (all runs) | Polza cost for 6 runs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| One analyst, initial prompt | 0/6 | 0/6 | 6 | 0 | 4.644 s | ₽0.624 |
| One analyst, clarified prompt | 4/6 | 4/6 | 2 | 0 | 4.667 s | ₽0.599 |
| Two agents, Mozaik | **6/6** | **6/6** | **0** | 0 | 4.825 s | ₽1.011 |

The initial prompt produced four responses with bracketed citation IDs. Clarifying the format fixed those four rejections. On both attempts at the amended deadline case, the same analyst cited the booked row but still judged payout proof against the invoice total. The validator rejected those answers. The pair cost about 1.7× as much as the clarified one-call run. Its observational median was close, and the follow-up was measured in a separate batch. The pair includes a code-constrained review schema, so this measures the whole workflow. [Protocol, case results and raw measurements](evidence/agent-count/README.md)

### Same checks, one or two agents

In the controlled test, one sequential agent, two sequential agents and two parallel agents used the same three planned requests, evidence, prompt templates, JSON schemas and validators. Each model ran the same three cases twice per mode. Values in each cell follow that order.

| Polza model | Exact results / 6 | Full citation passes / 6 | Median accepted time | Reported rubles per six trials |
| --- | --- | --- | --- | --- |
| GPT-4.1 Mini | **6 · 6 · 6** | 6 · 6 · 6 | 8.066 · 7.906 · 5.611 s | 1.024 · 1.003 · 1.001 |
| GPT-4.1 Nano | 5 · 4 · 5 | 5 · 4 · 5 | 5.636 · 5.550 · 4.127 s | 0.235 · 0.205 · 0.234† |
| GPT-4o mini | 0 · 0 · 0 | 0 · 0 · 0 | — | 0.124 · 0.125 · 0.145† |
| Claude Haiku 4.5 | **6 · 6 · 6** | 6 · 6 · 6 | 6.659 · 6.427 · 4.599 s | 4.037 · 4.035 · 4.039 |
| Gemini 2.5 Flash-Lite | **6 · 6 · 6** | 6 · 6 · 6 | 5.121 · 5.731 · 4.242 s | 0.261 · 0.268† · 0.269 |
| DeepSeek V3.2 | 4 · 3 · 4 | 4 · 3 · 4 | 12.481 · 15.121 · 9.502 s | 0.408 · 0.297† · 0.367 |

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

The 20-task batch finished **2.38× as fast** at ₽1.03 in each mode. On one task, the two timings were within 0.05 seconds. Each cell is one run. The test used distinct suppliers and measured agreement classification and the cited bank row. [Benchmark method and replay data](evidence/review-queue/README.md)

Run `npm run verify` for TypeScript, automated tests and an HTTP check of the local workspace and bundled replays. [Evidence index](evidence/README.md) · [Audit and retest](docs/AUDIT-RETEST-2026-11-27.md) · [GitHub Actions](.github/workflows/ci.yml)

Built for the JigJoy Agents in Finance track. The examples use synthetic EUR data for operational review. [Track brief](https://build.jigjoy.ai/tracks/finance) · [Security](SECURITY.md) · [GitHub setup](docs/REPOSITORY.md)
