# Eval results

One row per run. Re-run an eval after a prompt, question or model change and compare. Full numbers are in the linked JSON.

| Date | Eval | Subject | Result | Cost | File |
|---|---|---|---|---|---|
| 2026-12-14 | sweep-accuracy | techcorp actionRequired (action_required, message, n=43) | P 0.64, R 0.91, AUC 0.68; 20 labels: readout inside truth interval P yes, R no | $0.0086 (column) | [sweep-accuracy-techcorp-action_required-2026-12-14.json](results/sweep-accuracy-techcorp-action_required-2026-12-14.json) |
| 2026-12-14 | jev-vs-llm | techcorp-action: message, n=43, openai/gpt-6-luna | agree 0.88, Jev flip 0.00; accuracy Jev 0.67, LLM 0.60 | Jev $0.0008, LLM $0.0020 (untagged) | [jev-vs-llm-techcorp-action-2026-12-14.json](results/jev-vs-llm-techcorp-action-2026-12-14.json) |
| 2026-12-14 | reconcile-gateway | Enron full boolean sweep, threads (225,411), 20:00-22:00 UTC | ledger $13.5776 vs gateway $13.5878 (-0.075%); tokens -0.075%; pass at 2% | $13.58 | [reconcile-gateway-enron-sweep-2026-12-14.json](results/reconcile-gateway-enron-sweep-2026-12-14.json) |
| 2026-12-14 | agent-tropicana | tropicana, 3 preset questions × 3 runs, approve all | median 8/8 surfaced (runs 8, 8, 8) | $0.58 total, $0.19 per run | [agent-tropicana-2026-12-14.json](results/agent-tropicana-2026-12-14.json) |
