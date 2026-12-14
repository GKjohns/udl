# UDL (Unstructured Data Lab): concept

An investigator's workbench for very large piles of unstructured documents.

A data analyst with a warehouse writes a query, looks at the result, and writes the next query. Each one costs cents and takes seconds, so they can follow their curiosity. An investigator with two million leaked emails, scanned contracts and photos has nothing like that. Search finds the words they already thought of. Reading everything with a large model costs thousands of dollars per question. UDL is an attempt to give the investigator the analyst's loop.

Status: concept and screen mocks. Nothing here runs against a real corpus yet.

## The idea in one paragraph

Treat the corpus as a table whose rows are units of text or image (a page, a message, a thread, a photo). Every question the investigator asks becomes a plan built from a small set of operators. The operators sit on a cost ladder, from free (regex, metadata) to very cheap (a decision model that looks at every unit) to expensive (a large model reading a few hundred survivors, or an agent chasing a lead). The system quotes a price before it runs anything, runs the cheap rungs first, and saves every answer as a column on the table. The corpus gets cheaper to question the more it is questioned.

## Why now: a decision model that costs about $40 per million documents

Until recently the ladder had a missing rung. Regex is free but literal. An LLM understands, but reading a million documents costs real money for one yes/no question. Embeddings sit between, and they are good at "about the same thing" and bad at "does this document claim X".

Jev (TypeSafe AI, `typesafe-ai/jev` on the Vercel AI Gateway) fills that rung. It is a decision model, not a text generator. You send it some state and a set of typed questions, and it returns typed answers with probabilities. It never writes prose.

| Fact | Value | Source |
|---|---|---|
| Price | $0.042 per 1M input tokens, output free | TypeSafe and Vercel model pages |
| Latency | p50 around 175 ms, p95 around 270 ms on a 77-way choice at 8 concurrent | OpenRouter benchmark |
| Question types | choice (up to 255 options), score (2 to 10 levels), boolean, image box | TypeSafe docs |
| Input | text, JSON, PNG and JPEG | TypeSafe docs |
| Context | 64k tokens per request (32k per question) | TypeSafe docs |
| Many questions per request | 144 ms for 1 question, 151 ms for 45 on the same page | TypeSafe demo |
| Accuracy | 81.0% on Banking77 vs 84.4% for a frontier model, at about 1/20 the cost | OpenRouter benchmark |

At roughly 600 tokens per unit, one question over one million units costs about $42. Measured in December 2026: Jev bills about 1.1 times the unit's own tokens plus about 340 tokens of overhead per request, so a 600-token unit is billed as about 1,000 tokens. The overhead is paid once per request however many questions it carries (each extra question adds about 17 tokens), so bundling several questions into one request is the main cost lever: ten questions over a million units cost about $49, not $420. Gateway reporting tags cost extra ($0.000075 per tag per request, more than the tokens of a short unit), so sweeps send none. "Find every post where dogs are discussed, whether or not the word dog appears" becomes something you can afford to ask of everything.

What it is bad at shapes the design as much as what it is good at:

- **It does not count, add, compare dates or follow multi-hop logic.** Code computes those and hands Jev the result in words.
- **Its yes/no probabilities need a tuned threshold.** Every sweep is calibrated against a small hand-labelled sample before it runs in full.
- **Identical calls sometimes disagree** (about 3% flip in our own tests). Answers are cached by unit hash, question hash and model version, and never recomputed.
- **Irrelevant text distracts it.** Units are kept small and the question is asked of the unit, not of a 40-page document.
- **It can be prompt-injected.** An adversarial corpus may contain text written to fool a classifier. High-stakes columns get a second opinion from a different model on a sample.
- **It favours the first option.** Option order is shuffled per call.

## The cost ladder

Every operator belongs to a rung. The planner's job is to answer the question using the lowest rungs that keep recall honest.

| Rung | What runs | Good for | Rough cost per 1M units |
|---|---|---|---|
| 0. Free | SQL over metadata and existing columns, regex, lexical search | dates, senders, file types, exact names, Bates numbers, anything already labelled | cents: priced by bytes scanned, with a daily scan ceiling per corpus |
| 1. Embeddings | vector search, clustering, near-duplicate detection | "more like this", topic maps, candidate generation for pairs | paid once at ingest |
| 2. Sweep | Jev over every unit in a set: boolean, choice or score | "is this about X", "which of these 12 categories", "how hostile is this, 1 to 5", "is there a signature on this page" | about $42 per question for 600-token units, far less per question when several share a request |
| 3. Read | a small LLM extracts structured facts from each survivor | who, what, when, amounts, claims made | dollars per thousand units |
| 4. Investigate | an agent with tools works a hypothesis over a small set and returns findings with citations | "did anyone know before the 14th", contradiction checks, timelines | dollars per run |
| 5. Human | the investigator reads and judges | everything that matters | their time |

Three rules keep the ladder honest.

**Quote before running.** Each plan shows units in, expected units out, and dollars per step. In the build, the quote is per paid step rather than per plan: a step under the corpus's auto-run amount runs on its own, a larger one waits for a click, and so do the fourth paid step after a person's message and any paid step after the agent has read full document text (a planted instruction in a document cannot spend money on its own).

**Sample before sweeping.** A sweep first runs on a few hundred random units. That gives a hit rate, a cost estimate for the full run, and items to label for calibration, for a fraction of a cent.

**Audit what you threw away.** A cheap filter in front of a semantic question can silently destroy recall. An earlier project of mine, Sift, learned this the hard way: a regex pre-filter followed by per-message labelling missed most of what mattered. So every narrowing step samples its own discard pile, runs the next rung on the sample, and reports an estimated miss rate. If the keyword filter is dropping 30% of the true hits, the plan says so and the investigator can skip the filter and pay for the full sweep.

## Columns: answers that stay

A sweep does not return a list. It adds a column to the corpus: `mentions_dogs`, `tone`, `doc_type`, `has_signature`. A column records the question, the unit it was asked of, the model and version, the threshold, the calibration sample and the measured precision and recall.

Later questions reuse columns at rung 0. "Hostile messages about the harbour contract sent in March" might be three existing columns and a date filter, which costs nothing and returns instantly.

Because Jev answers many questions in one request with almost no extra latency, the system queues pending questions and asks them together on one pass over each unit. Whether the unit's tokens are billed once per request or once per question is the first thing to measure. If it is once per request, the tenth column costs a small fraction of the first.

A handful of columns are built at ingest because nearly every investigation wants them: document type, language, has-people-names, is-boilerplate, is-near-duplicate.

## Units

The unit a question is asked of decides whether the answer is any good. A single reply that says "fine, do it" means nothing without the thread around it. A 300-page production is not one document; it is forty documents stapled together.

So the corpus keeps several unit tables over the same underlying content: page, document, message, thread, image. Every operator declares its unit, and sets can be lifted from one to another (messages to their threads, pages to their document).

## Looking at documents together

Some questions are about relationships: two people gave different accounts, a number changed between drafts, a memo contradicts a press release. Comparing everything with everything is quadratic and impossible.

The approach is the one databases use for joins.

1. **Extract claims.** A rung 3 read pulls structured claims out of the relevant set: subject, predicate, value, date, source unit.
2. **Block.** Candidate pairs are generated cheaply: same subject and predicate, shared entities, overlapping time window, embedding neighbours. A million units becomes thousands of pairs, not a trillion.
3. **Judge.** Jev sees both passages and answers "do these conflict?" as a boolean. Thousands of pairs cost cents.
4. **Verify.** An agent reads the survivors in full context and writes up the ones that hold, with both sources cited.

Many inconsistencies fall out of step 1 alone, as a self-join on the claims table where the values differ.

## Where the agent fits

My first attempt at this, RagDAG, had an LLM plan a whole pipeline up front as a static graph and then execute it. It demoed well and was brittle in use: the plan could not react to what it found.

Here the operators are tools and an agent calls them one at a time, looking at each result before choosing the next step. The investigator can also call them directly; the agent is a colleague at the same workbench, not the only way in.

Sub-agents do the reading-heavy work. "Check whether any of these 400 threads show the director knew before the 14th" goes to a sub-agent with its own context. It comes back with a finding, a confidence and citations, and the main conversation never sees the 400 threads.

Static pipelines keep two jobs:

- **Ingest.** OCR, splitting, unit building, embeddings and baseline columns are the same every time and should be a boring, resumable pipeline with per-artifact caches. A rerun costs nothing.
- **Recipes.** Any plan that ran can be saved and replayed. When new documents arrive, saved recipes run on just the new units, so findings stay current.

## Cost as a first-class citizen

- Every operator has an estimator: units times tokens times price.
- Every investigation has a budget and a running total.
- Every result shows what it cost, and cache hits show as $0.
- A ledger records each operation: who or what asked, model, units, tokens, dollars, cache hits.
- The planner is judged on dollars per confirmed finding, not on tokens.

## Evidence

An investigator's output is a claim someone else can check. Every finding carries the units that support it, the plan that surfaced them and the model versions involved. Findings have a status (lead, corroborated, refuted) and a human owner. Nothing the system says is a finding until a person promotes it.

## What exists already

This builds on four earlier projects.

- **RagDAG / DocPipe** ([ragdag_playground](https://github.com/GKjohns/ragdag_playground)): the operator algebra (filter, classify, extract, cluster, regex, group) and a plan optimiser that swaps LLM calls for regex where it can. Also the home of the Tropicana Island pineapple crisis, a 15-document synthetic corpus with planted contradictions and an answer key.
- **Sift** (private): DocSets, cost tiers, budgets and the unit-of-analysis lesson above.
- **[pdf-corpus-investigator](https://github.com/GKjohns/pdf-corpus-investigator)**: the ingest front end. Rasterise, OCR in parallel, per-page caches, heuristic page typing, section splitting. Proven on a 400-page scanned legal production.
- **Jev in production**: a rules-first cascade that only calls the decision model on unresolved cases, and a label classifier that was right 97 times out of 98 when confidence was at least 0.8.

## The screens

The mocks in this repo use a fictional corpus, the Tropicana Island Papers: 1.2 million units of email, memos, scans and photos from a resort island whose pineapple supply mysteriously collapsed.

1. **Corpus.** Sources, ingest progress, unit counts, columns built so far, money spent.
2. **Investigation.** The main workbench. A question, the plan the agent proposes as a funnel with a price on each step, the result set, and the next question.
3. **Sweep builder.** Write a question, sample 200 units, label a few, pick a threshold against a live precision and recall readout, see the price of the full run.
4. **Evidence.** A unit in context with its column values, the pairs it conflicts with, and the findings it supports.
5. **Ledger.** Every operation and what it cost.

## Open questions

1. ~~How is a multi-question Jev request billed, and what rate limit does a single organisation get?~~ Measured on Enron (December 2026): the unit's text is billed once per request, so 10 questions cost 1.21 times one (about 17 tokens per extra question). The AI Gateway allows 3,000 Jev requests a minute (50 per second); short bursts reach 500 per second and then hit a 429. So a million units takes about six hours whatever the width. Sprint 2 later measured a fixed overhead of about 340 billed tokens per request (one question over a million 600-token units is about $42), which makes the case for asking many questions in one pass stronger still. Repeat calls flipped on 0.8% of 500 units, lower than the 3% seen earlier.
2. How good is Jev on images of scanned pages compared with OCR followed by text? If it is good, some columns can skip OCR entirely.
3. ~~Storage.~~ Decided for v1: the corpus lives as immutable Parquet files in object storage, queried by DuckDB inside the app's serverless functions, with Postgres holding only the control plane. Measured on Enron's 517,401 messages: a regex over every message takes 3.8 seconds, a join of two label columns 0.23 seconds and a single-message lookup 0.06 seconds, once each function keeps one DuckDB instance per corpus warm (a fresh instance per request was 5 to 20 times slower at the tail). The same engine pointed at a folder is the local-first mode for corpora that must not leave a machine. No vector index yet.
4. How small can the calibration sample be before the precision estimate is useless? The published guidance says 100 to 200 labels.
5. Recall audits cost money too. What is the right default sample size for a discard pile? The build uses 400 (about a cent on short units) and asks the whole pile when it is smaller; on the synthetic Kennel Lane fixture a `dog` keyword filter showed a 50% miss rate and a regex over the dog words 0%.
7. Embeddings (rung 1) and images are deferred past v1. Rungs 0, 2 and 4 plus recall audits carry the first version; rung 3 reads are not built.
6. A larger synthetic corpus with an answer key. Fifteen documents test logic; they do not test scale. (The agent finds all eight planted patterns in the 15-document Tropicana fixture for about $0.19 a run, so that eval no longer discriminates.)

## Prior art

- [LOTUS](https://arxiv.org/abs/2407.11418): semantic operators over tables, with cheap proxy models and accuracy guarantees.
- [DocETL](https://arxiv.org/abs/2410.12189): agentic rewriting of LLM document pipelines.
- [Palimpzest](https://arxiv.org/abs/2405.14696): declarative AI workloads with an optimiser trading cost, latency and quality.
- [Sycamore](https://arxiv.org/abs/2409.00847): LLM-powered document ETL with natural-language query planning.
- [FrugalGPT](https://arxiv.org/abs/2305.05176): cascades that escalate from cheap models to expensive ones.

The difference here is the interactive loop and the decision-model rung: an investigator steering, a ledger in view, and a model cheap enough to read everything.
