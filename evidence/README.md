# Project evidence

[README](../README.md) · [Architecture](../docs/ARCHITECTURE.md) · [Submission draft](../SUBMISSION.md)

| Claim | Evidence |
| --- | --- |
| The Alder and Cedar amounts total €4,150. The last booked balance by 16:00 is €2,575 on row 4. The €125 credit at 16:40 raises it to €2,700 on row 5 and reduces the projected peak shortfall from €1,575 to €1,450. | [Alder invoice](../cases/product-samples/alder-invoice.pdf) · [Cedar invoice](../cases/product-samples/cedar-equipment-invoice.pdf) · [Bank rows 4–5](../cases/product-samples/alder-bank.csv) · [Automation](../scripts/smoke.mjs) |
| The Northstar shortfall falls from €1,550 to €50 when the €1,500 deposit is booked. | [Pending audit](workspace/pending.json) · [Booked audit](workspace/booked.json) · [PDF, bank files and run guide](workspace/README.md) |
| The initial agent requests overlap by 2.000 s and 2.205 s in the two Northstar recordings. | [Northstar run guide](workspace/README.md) · [How overlap is measured](../docs/ARCHITECTURE.md#what-actually-runs-in-parallel) |
| The same two agents reached the same decision in three parallel/sequential pairs. The median moved from 7.160 s to 4.856 s. | [Raw comparison and per-run audits](benchmark/comparison.json) |
| Mini got 12/12 exact and Nano 7/12 on the frozen six-case set with two repeats. | [Protocol and expected outcomes](quality/README.md) · [All 24 trials](quality/comparison.json) |
| The Mozaik pair got 6/6 exact on three specified cases with two repeats. The clarified one-call GPT-4.1 Mini baseline got 4/6 at a lower total cost. | [Case results, citation checks, runtime and billing](agent-count/README.md) |
| With identical checks, GPT-4.1 Mini, Claude Haiku 4.5 and Gemini 2.5 Flash-Lite passed every trial across all three agent configurations. Parallel scheduling reduced wall time by median paired values of 28.6%, 27.8% and 30.8% respectively. | [Controlled comparison, six models and 108 trials](agent-topology/README.md) |
| Four live supplier-reply reviews kept Cedar and Alder histories separate. Two tentative replies kept 16:00; two explicit confirmations permitted the operator to apply 16:40. | [Polza results and source IDs](supplier-replies/live-polza.json) |
| Documents model business data with synthetic files. | [Case inputs](../cases/product-samples/) · [Format references](OPEN-FORMATS.md) |
| Stripe Sandbox rejected the anonymous key’s payout request. | [Recorded HTTP 403](stripe-sandbox/verification.json) |

The timing and model results are historical measurements under the conditions recorded in each evaluation. The replay and offline checks are reproducible without credentials. See [CONTRIBUTING](../CONTRIBUTING.md) for commands.
