# UDL: Unstructured Data Lab

An investigator's workbench for very large piles of unstructured documents.

An analyst with a data warehouse can ask a question, look at the answer and ask the next one, for cents each. UDL is an attempt to give an investigator the same loop over millions of emails, scans and photos: a small set of operators on a cost ladder, a price quoted before anything runs, and a decision model cheap enough to look at every document.

**Status: concept and screen mocks.** Nothing here runs against a real corpus yet.

- [CONCEPT.md](CONCEPT.md) is the full write-up: the cost ladder, where a decision model like Jev fits, columns, units, cross-document comparison, and where agents do and don't belong.
- The Nuxt app in this repo is five mocked screens with hard-coded data from a fictional corpus, the Tropicana Island Papers.

## Screens

| Route | Screen |
|---|---|
| `/` | Corpus: sources, ingest, unit tables, columns built so far |
| `/investigation` | The workbench: question, plan as a priced funnel, results |
| `/sweeps/new` | Sweep builder: sample, label, pick a threshold, see the price |
| `/evidence` | A unit in context, its conflicts and the findings it supports |
| `/ledger` | Every operation and what it cost |

## Run the mocks

```bash
npm install
npm run dev
```

Then open http://localhost:3200.

Built with Nuxt 4 and Nuxt UI.
