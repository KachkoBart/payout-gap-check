# Controlled comparison of one and two Mozaik agents

The comparison uses Revised terms, Wrong reference and Split settlement, with two repeats per model and topology. The frozen inputs and answers are the same as in the earlier one-call comparison. All requests use temperature 0 through Polza. [One-call comparison](../agent-count/README.md)

| Topology | Active Mozaik agents | Initial scheduling |
| --- | ---: | --- |
| One agent, sequential | 1 | Supplier terms, then bank evidence |
| Two agents, sequential | 2 | Supplier agent, then bank agent |
| Two agents, parallel | 2 | Both initial requests start together |

All three use the same role-scoped evidence, three planned model requests, prompt templates, strict JSON schemas and validators. The third request checks the named payout at the cutoff identified by the earlier steps. Its input includes the actual bank finding from that trial, so the template and validation stay fixed while the content can vary. The model does not receive the participant count. The one-agent mode reuses a single actual Mozaik agent across three loops. The two-agent modes give the bank agent the second and third steps.

Each case, model and repeat is a block containing all three topologies. We use all six orders within each model and run one block member at a time. Concurrency is limited to the simultaneous initial requests inside a parallel trial. The two sequential modes isolate the effect of using different participants. The two two-agent modes isolate scheduling. Validation can reject a trial early, so a rejected trial can issue fewer than its three planned requests.

OpenAI ran in the first batch. Anthropic, Google and DeepSeek ran in the follow-up batch with the same runtime, prompts and validation. The runner change added model selection and kept the request construction fixed. Timing across models is descriptive because the two batches ran at different times.

An exact result passes the frozen answer checks for coverage, amounts, deadline, citations and payout proof. Citation accuracy is reported as the number of trials passing the full citation check out of all six attempted trials in each cell. A rejected result never counts as exact. False Covered counts an accepted but wrong Covered decision. Free-text explanations are retained for inspection.

Wall time includes model calls and validation. Median reduction for paired comparisons is the median of the per-case, per-repeat percentage changes where both runs were exact. Provider cost is the sum of actual charges reported by Polza in streaming usage. If a request has missing billing, the report retains the known subtotal and reports the number of requests covered by it. [Polza usage accounting](https://polza.ai/docs/osobennosti/usage)

## OpenAI batch

- GPT-4.1 Mini passed all 18 trials. Changing the participant count while keeping sequential execution yielded 6/6 in each mode. Parallel execution shortened every exact pair against two sequential agents, with a median paired reduction of 28.6% and a median initial-request overlap of 2.568 s.
- GPT-4.1 Nano passed 5/6, 4/6 and 5/6. All four rejections occurred on Split settlement and cited invalid IDs for uncertain invoice terms. The parallel mode was faster in all four exact pairs against two sequential agents, with a 26.5% median paired reduction.
- GPT-4o mini passed 0/18. The validator rejected 16 trials for supplier-name source IDs and two for timestamp formatting. Requests aborted after another step failed can lack billing.

The OpenAI trace contains 54 trials, 125 started requests and ₽4.09648737 of reported charges over 119 requests. No accepted result falsely reported Covered. [OpenAI trial data](openai.json)

## Anthropic, Google and DeepSeek batch

- Claude Haiku 4.5 passed all 18 trials. Parallel was faster in five of six exact pairs against two sequential agents, with a 27.8% median paired reduction and 2.139 s median initial-request overlap. [Polza model](https://polza.ai/models/anthropic/claude-haiku-4.5)
- Gemini 2.5 Flash-Lite passed all 18 trials. Parallel was faster in all six exact pairs, with a 30.8% median paired reduction and 1.302 s median overlap. One sequential request was retried and had no billing field. Gemini's six parallel trials had complete billing and cost ₽0.268502. [Polza model](https://polza.ai/models/google/gemini-2.5-flash-lite)
- DeepSeek V3.2 passed 4/6, 3/6 and 4/6. All seven rejections cited invalid IDs for uncertain invoice terms. Both exact parallel/sequential pairs were faster in parallel, with a 60.2% median reduction on those two pairs. [Polza model](https://polza.ai/models/deepseek/deepseek-v3.2)

This batch contains 54 trials, 152 started requests and ₽13.97932389 of reported charges over 150 requests. No accepted result falsely reported Covered. Both batches together contain 108 trials and ₽18.07581126 in reported charges for 269 of 277 started requests. The billing gap covers aborted and failed requests. [Anthropic, Google and DeepSeek trial data](multivendor.json)

The initial request bodies match across topologies in all 36 model/case/step groups. The response schema fingerprints match within all observed model/case/step groups, including follow-up requests. The offline test also compares full request bodies at each step when intermediate answers are fixed. [Topology regression test](../../tests/agent-topology.test.ts)

## Reproduce

Run from the repository root with `POLZA_API_KEY` configured locally.

```powershell
node src/agent-topology-eval.ts
```

Each selected model adds 18 trials and 54 planned Polza requests. With no model specified, the command selects all six tested models. Pass one or more `--model <provider/model>` options to reproduce a subset. It writes one trial at a time to `out/agent-topology/`, followed by a combined report. The request fingerprints let readers compare the exact initial request bodies and response schemas without storing authorization headers.
