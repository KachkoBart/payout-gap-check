# One Polza call versus two Mozaik agents

Recorded on 27 November 2026 using `openai/gpt-4.1-mini` through Polza, at temperature 0. We used the same frozen PDF, CSV and synthetic payout records for each case, including a supplier addendum for Revised. Gold answers come from the existing [frozen case set](../quality/expectations.json). These three cases have appeared in prior evaluation, so the sample measures behavior on known cases.

The one-call analyst got all the records and returned invoice terms and a payout review together. The production pair read role-specific views of the same records, then the bank agent answered the supplier agent's cutoff question. Each completed pair used three requests and showed 1.930–2.791 s of overlap between successful initial requests from distinct agents. Both workflows used the same validators for terms and payout review and the same integer-cent ledger. The pair's review schema also restricts the allowed conclusions and bank IDs using ledger evidence. The experiment measures the implementation as a whole. Isolating agent count would require equal prompts, schemas and review steps.

In the first batch, the order of one-call and pair runs alternated over two repeats. The follow-up repeated only the one-call workflow, clarifying bare citation IDs and asking the model to check the named payout amount independently of the invoice total. We retained all trials from both batches.

| Case | Expected | One call, initial | One call, clarified | Two agents |
| --- | --- | --- | --- | --- |
| Revised terms | 16:00 after an authorized addendum. €3,000 due, €3,200 observed cash, no gap. €1,000 payout linked to CSV-R3. | 0/2 accepted. Cited the right row and denied payout proof. | 0/2 accepted. Same payout-proof error. | 2/2 exact. |
| Wrong reference | €350 gap. A booked credit has the right amount and a different payout reference. | 0/2 accepted. Bracketed citation IDs. | 2/2 exact on structured checks. | 2/2 exact. |
| Split settlement | €360 gap. Both booked credits count toward cash. They leave the single-row payout link unresolved. | 0/2 accepted. Bracketed citation IDs. | 2/2 exact on structured checks. | 2/2 exact. |

An exact run passes all five structured checks covering the coverage decision, amounts, deadline, citations and payout proof. A citation pass requires correct source IDs for the invoice, deadline and advance where present, plus the required groups of relevant review evidence. A correct locator can accompany an invalid claim, as in Revised. Rejections count against the six-run denominator. False Covered counts an accepted Covered result where the gold answer disagreed. Explanations remain in the raw records. The exact score applies to structured fields. For example, one clarified response used the wrong denomination in its explanation while returning valid structured fields.

Wall time runs from the start of the case through validation, including failures. Completed-run medians were unavailable for the initial one-call prompt, 5.062 s for the clarified one-call prompt (four cases) and 4.825 s for the pair (six cases). Use the all-run medians in the main README when including rejections. This small sample and the separate follow-up batch give limited evidence about timing differences.

Cost is the sum of Polza's SSE usage charges in rubles. All 30 HTTP requests succeeded, reported billing and used no retries. The initial one-call runs cost ₽0.62386010, the clarified one-call runs ₽0.59868837 and the pair runs ₽1.01073934. Total spend was ₽2.23328781. [Polza usage accounting](https://polza.ai/docs/osobennosti/usage)

## Reproduce

From the repository root, with `POLZA_API_KEY` configured locally:

```powershell
node src/agent-count-eval.ts
node src/agent-count-eval.ts --single-clarified
```

The first command plans 24 Polza requests across 12 case runs. The second plans six additional requests across six case runs. Results go under `out/agent-count/`. The bundled evidence contains synthetic response fields, timing, billing, per-run scores and input hashes. [Initial paired batch](initial.json) · [Clarified one-call follow-up](clarified.json)
