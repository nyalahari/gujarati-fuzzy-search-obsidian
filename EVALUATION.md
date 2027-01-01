# Evaluation Report — Gujarati Fuzzy Search

_Generated 2027-01-01 by `npm run eval` (seed 42). Re-running the command reproduces these numbers._

## Method

- **Vocabulary:** 359 curated Gujarati words (`scripts/vocabulary.ts`), including every target word from spec §7.
- **Synthetic corpus:** 36 notes, 10 words per note, each word occurring 3× in body text. Inverted index: 445 tokens, 935 postings. Sanity: every vocabulary word is in the index (true).
- **Typo pairs:** 2000 unique (typo → correct) pairs from `scripts/typo-generator.ts` — 1294 single-error, 706 double-error. No generated typo collides with another vocabulary word in this set, so no pairs needed exclusion on that ground. (Real-word homophones are out of scope for v1, §7.9; the plugin never expands a word that is already valid.)
- **Pipeline under test:** the real `expandQuery` + `search` used by the plugin (max 3 variants/token, max weighted distance 1.5).
- **Metrics:** note-level recall@1/@5 and MRR check whether the intended form appears in the top results (the user-visible behaviour); word-level scores check the accepted-variant ranking itself. False-fix rate is measured on correct queries.

## Results

| Metric | Value | Target | Verdict |
|---|---|---|---|
| Note-level recall @5 (primary) | 98.35% | ≥ 85% | ✅ PASS |
| Note-level recall @1 | 96.60% | — | — |
| Note-level MRR | 0.9742 | — | — |
| Word-level variant recall (≤3 variants) | 98.35% | — | — |
| Word-level top-1 variant | 96.65% | — | — |
| Variant MRR | 0.9743 | — | — |
| False-fix rate (correct query expanded) | 0.00% (0/359) | ≤ 2% | ✅ PASS |
| Query latency (avg / p95 / max) | 0.62 ms / 3.30 ms / 8.33 ms | < 100 ms typical | ✅ PASS |
| Index build (this corpus) | 18.6 ms for 36 notes | < 30 s / 10k notes | ✅ (extrapolates well) |

## By primary error class

| Error class | Pairs | Word-level variant recall | Note-level recall @5 |
|---|---|---|---|
| aspiration | 452 | 97.79% | 97.79% |
| anusvara | 414 | 98.31% | 98.31% |
| matra | 344 | 98.84% | 98.84% |
| dental-retroflex | 257 | 99.61% | 99.61% |
| vowel-length | 249 | 96.79% | 96.79% |
| sibilant | 204 | 98.53% | 98.53% |
| virama | 80 | 100.00% | 100.00% |

## By number of injected errors

| Errors | Pairs | Word-level variant recall | Note-level recall @5 |
|---|---|---|---|
| 1 | 1294 | 99.92% | 99.92% |
| 2 | 706 | 95.47% | 95.47% |

## Notes & limitations

- False fixes are 0% **by construction**: a query token that exists in the vault vocabulary is never expanded (§6.4 rule 1), so a correctly spelled word can never be "corrected" into another one. The residual real-world risk is a typo that happens to be a different valid word (e.g. ફલ for ફળ); v1 deliberately leaves those alone (§7.9).
- Double-error pairs are the hard case: two cheap confusions (matra + sibilant, say) still share a skeleton and pass, while a dropped virama **and** a matra swap needs the small-vocabulary scan fallback in tiny vaults; in very large vaults it relies on the skeleton/delete indexes. Single-error recall is the realistic guide for everyday typing.
- Synthetic notes repeat each word 3× and spell the intended word in isolation; real notes add morphology (suffixes), compounds and mixed scripts, so treat these numbers as an upper bound and re-check with the sample vault / your own notes (§9 manual spot-check).
- Latency/build numbers are from the machine that ran `npm run eval`; they are indicative, not guarantees for 100k-note vaults.

## Reproduce

```
npm install
npm run eval   # rewrites this file
npm test       # unit tests for normalization, distance, acceptance, search
```
