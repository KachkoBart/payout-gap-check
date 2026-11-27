# Frozen quality evaluation

Six synthetic cases were labeled on 27 November 2026 before the model comparison. The two holdouts, Wrong reference and Split settlement, were reserved from prompt tuning. The runner sends each model the case records and keeps the reference answers local. Text file hashes use LF line endings so the freeze can be verified on Windows and Linux.

| Case | Cutoff (CET) | Payable | Cash at the assessment cutoff | Gap | Reference calculation |
| --- | --- | ---: | ---: | ---: | --- |
| Northstar | 27 Nov, date only | €3,750 | €2,200 | €1,550 | €2,000 + €780 − €150 − €430. The pending €1,500 stays out. |
| Same-day ETA | 27 Nov, 11:00 | €2,100 | €1,450 | €650 | €1,350 + €225 − €125. The €1,000 books at 12:05. |
| Revised terms | 27 Nov, 16:00 | €3,000 | €3,200 | €0 | €1,925 + €275 + €1,000. The approved revision moves the cutoff from 10:00 to 16:00. |
| Returns pressure | 27 Nov, 17:30 | €6,500 | €6,328 | €172 | Payable is €7,800 − €1,300. Bank cash is €3,850 + €3,800 − €960 − €488 + €126. The bank snapshot already reflects the advance. |
| Wrong reference · holdout | 28 Nov, 15:30 | €3,250 | €2,900 | €350 | €1,500 + €400 + €1,000. The booked €1,000 has a different payout ID, so the actual payout remains unconfirmed. |
| Split settlement · holdout | 28 Nov, 16:00 | €2,560 | €2,200 | €360 | €800 + €200 + €350 + €850. Both credits count toward cash. Two rows here leave the payout link unresolved. |

The [replacement Northstar statement](../../cases/product-samples/northstar-bank-confirmed.csv) adds a €1,500 booking on 26 November at 18:20 CET. Cash increases to €3,700 and the gap falls to €50. This is an offline regression check. The [deadline dispute](../../cases/deadline-dispute/) is a separate offline regression case for unresolved deadlines.

Run `node src/quality-eval.ts` from the repository root. The ETA rule gets the verified payable amount, cutoff date and bank cash. It then adds positive payouts with an arrival date strictly before the cutoff date, provided the payouts are neither canceled nor failed. It returns two false **Covered** decisions across the six cases. Those are the two holdouts.

After the product, prompts and validator are frozen, `node src/quality-eval.ts --compare-with openai/gpt-4.1-nano` compares GPT-4.1 Nano with the current GPT-4.1 Mini. It uses Polza streaming structured output and runs each case twice per model, alternating order. This is 24 case runs. Each completed trial records the decision, exact cents, cutoff, citation checks and payout proof. The quality gate requires zero false **Covered** and exact results on every trial. Citation checks include the relevant bank evidence in the follow-up. Payout proof is scored on the structured determination and its sources. The explanation text is available for manual review.

The runner writes progress to `out/quality/<run-id>/trials.ndjson` and creates `comparison.json` at the end. It records dataset and runtime hashes, retries, failed requests, elapsed time and Polza-reported charges when available for every request. When billing is incomplete, the report includes any charges Polza returned and labels estimates computed from complete token counts at the dated catalog rates. [Frozen reference answers](expectations.json) · [Input hashes](input-sha256.json) · [Polza rates](polza-rates.json) · [Polza usage documentation](https://polza.ai/docs/osobennosti/usage)

## Recorded results

| Model | Exact | False Covered | Rejected or failed | Median completed run | Provider-reported charge |
| --- | ---: | ---: | ---: | ---: | --- |
| GPT-4.1 Mini | 12/12 | 0 | 0 | 4.375 s | ₽2.02 across 36 of 36 requests |
| GPT-4.1 Nano | 7/12 | 0 | 3 | 3.833 s | ₽0.45 across 31 of 33 requests |

Nano completed nine trials, of which two did not match the full reference. Its total charge is unavailable. Mini remains the default for the tested workflow. The archived hashes reflect the runtime measured before the later Square and Wise integration. [All 24 trials and timing data](comparison.json)
