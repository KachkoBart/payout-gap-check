# Northstar workspace audit pair

These are two live Polza runs of the same invoice in the payment workspace. Each run used both Mozaik agents and a targeted bank verification. The invoice, payout fixture and bank CSVs are synthetic.

| Source version | Confirmed cash | Shortfall | Payout proof | Request overlap |
| --- | ---: | ---: | --- | ---: |
| [Pending](pending.json) | €2,200 | €1,550 | No matching booked row | 2.000 s |
| [Booked](booked.json) | €3,700 | €50 | CSV-R5, €1,500 | 2.205 s |

Both use the [Northstar invoice](../../cases/product-samples/northstar-invoice.pdf) and the same fictional payout ID. The second [bank CSV](../../cases/product-samples/northstar-bank-confirmed.csv) confirms the arrival at 18:20 CET on 26 November. The [first bank CSV](../../cases/product-samples/northstar-bank-pending.csv) has a pending row. Both replays are accessible from the demo case library without sending a new request. The raw audits retain the original workspace case and run IDs.

## Verify the pending run by hand

Open [pending.json](pending.json) and look at the two successful `initial` attempts. Their `agentId` and `loopId` values differ. The times below are seconds from the start of the recorded run, rounded to three decimals.

| Recorded action | Time |
| --- | --- |
| Supplier model request | 0.002 to 2.006 s |
| Bank model request | 0.006 to 2.425 s |
| Supplier asks for booked bank proof | 2.425 s |
| Bank verification published | 4.289 s |

The unrounded intersection of the two initial request intervals is 1.999958 s. The follow-up checks `po_demo_northstar_1500` against the supplier cutoff. Its reply cites the provider record and pending `CSV-R5` and leaves the bank link unconfirmed. The booked run links the same payout to `CSV-R5` in the new statement version. [How the runtime correlates these events](../../docs/ARCHITECTURE.md#what-actually-runs-in-parallel)
