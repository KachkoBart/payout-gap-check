# Independent review

Three reviewers checked source commit `578b433` on 26 November 2026. The recorded HTML and later presentation changes add citation links and leave the finance and inference code unchanged.

## Windows reproduction

A clean local clone passed `npm.cmd ci`, `npm.cmd run typecheck` and all 15 tests. Its live Polza run returned €2,000.00 of confirmed-funds shortfall, with 3.855 seconds of HTTP overlap. The [recorded main run](live-polza/report.html) captured both 3.004 seconds of HTTP overlap and 0.928 seconds of output-stream overlap. The clean clone’s response streams arrived sequentially.

The clean clone exited with code 1 when no key was configured. A separate invalid-key run returned Polza HTTP 401, saved a failure audit and exited with code 1.

## Held-out synthetic pair

The financial reviewer built this pair and recorded the expected values before the frozen source processed either case. Polza received the case documents. The expected values were opened after both live runs.

| Case | Observed cash | Due by 18 Sep 2026, 16:45 CEST | Confirmed-funds shortfall |
| --- | ---: | ---: | ---: |
| [Unconfirmed credit](../cases/holdout/label-supply-sept-unknown) | €3,191.92 | €4,386.25 | €1,194.33 |
| [Observed bank credit](../cases/holdout/label-supply-sept-credit) | €4,403.06 | €4,386.25 | €0.00 |

The reviewer independently calculated €5,128.60 invoice total less €742.35 advance. The paired case adds booked entry `BK-KS-27` for €1,211.14. The resulting €16.81 headroom reconciles to the cent. Both runs excluded the processor-only reserve and left the same-date, same-amount lookalike bank link unconfirmed.

To reproduce one case, use `npm.cmd start -- --case .\cases\holdout\label-supply-sept-unknown` or substitute `label-supply-sept-credit`.

## Internal score

| JigJoy criterion | Points | Basis |
| --- | ---: | --- |
| Finance use case | 28/30 | Two independently prepared cases matched the expected payment decision to the cent. A manual time-savings benchmark is still missing. |
| Mozaik concurrency and cross-checks | 29/30 | Independent loops overlap, share the case and resolve a bank-proof request. |
| Reproducibility | 24/25 | Clean Windows reproduction and verified error paths. A fresh live run needs Polza access and a key. |
| Source provenance | 15/15 | Finance reviewer validated amounts, dates, exact evidence IDs and report targets. |
| Total | 96/100 | Internal estimate based on the three reviews. |

[Official rubric](https://build.jigjoy.ai/tracks/finance)
