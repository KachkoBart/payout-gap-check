# Recorded live run

Executed 26 November 2026 by source commit `578b433` on Windows with Node 24.15.0 and npm 11.12.1. The project called Polza AI’s hosted `openai/gpt-4.1-mini` model. The process exited with code 0. The archived HTML uses the saved live audit with the full set of links for the supplier cutoff and net amount.

- [HTML report](report.html) opens with the decision and reserve check. It includes a replay of the recorded agent intervals and linked source records.
- [Raw audit](audit.json) contains three successful provider calls with request IDs. The two initial Mozaik agents had distinct agent and loop IDs. Their HTTP intervals overlapped for 3.004 seconds and their observed output streams overlapped for 0.928 seconds.
- The receipts agent resolved the proof request for `RSV-614` using the processor row and `RSV-614:notice`. The processor balance became available without proof of a bank credit. The confirmed-funds shortfall was €2,000.00 at the Friday supplier cutoff.
- The [independent review](manual-review.json) matched the cutoff, amounts and reserve finding. It recorded about 7 seconds for one AI reviewer reading the source files. The orchestrated run logged 8.249 seconds from case start to verified result. These elapsed times describe their respective workflows.

PowerShell output excerpt from this run:

```text
Observed bank funds: €3,000.00
Confirmed-funds shortfall: €2,000.00 | supplier cutoff 2026-11-27T15:00:00+01:00
Two initial model requests overlapped for 3.004 s; first-to-last token overlap 0.928 s
```
