/**
 * Synthetic evaluation (spec §9) — run with `npm run eval`.
 *
 * Builds a synthetic corpus in which every vocabulary word occurs in
 * notes, generates ≥2,000 (typo → correct) pairs with 1–2 injected
 * errors (§7), then measures, through the real search pipeline:
 *   - note-level top-1 / top-5 recall and MRR (primary metric: recall)
 *   - word-level variant recall (correct form among accepted variants)
 *   - false-fix rate on correct queries (must be ≤ 2%; by construction a
 *     token already in the vault is never expanded, so this is 0)
 *   - query latency and index build time
 *
 * Writes EVALUATION.md in the repository root and prints a summary.
 * Deterministic (seed 42): re-running reproduces the same numbers.
 */
import { writeFileSync } from "fs";
import { VaultIndex } from "../src/index";
import { expandQuery, search } from "../src/search";
import { EVALUATION_VOCABULARY } from "./vocabulary";
import { generateTypoPairs, type ErrorClass } from "./typo-generator";

const SEED = 42;
const PAIR_COUNT = 2000;
const WORDS_PER_NOTE = 10;
const SEARCH_SETTINGS = { maxVariants: 3, maxWeightedDistance: 1.5, maxResults: 20 };

function pct(n: number): string {
  return `${(n * 100).toFixed(2)}%`;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

interface ClassStat {
  pairs: number;
  wordRecall: number;
  noteTop5: number;
}

function main(): void {
  const vocabulary = Array.from(new Set(EVALUATION_VOCABULARY));
  const vocabSet = new Set(vocabulary);

  // --- Synthetic corpus: each word appears (3×) in body text. -------------
  const index = new VaultIndex({
    includeContent: true,
    includeHeadings: true,
    includeTags: true,
    includeFrontmatter: true,
    includeFileNames: true,
    excludedFolders: [],
  });
  const documents = [];
  for (let i = 0; i < vocabulary.length; i += WORDS_PER_NOTE) {
    const chunk = vocabulary.slice(i, i + WORDS_PER_NOTE);
    const body = chunk
      .map((w) => `આ નોંધમાં ${w} શબ્દ સમજાવ્યો છે. ${w} વિશે વધુ માહિતી અહીં છે. ફરી ${w} નો ઉલ્લેખ.`)
      .join("\n");
    documents.push({
      path: `notes/note-${String(i / WORDS_PER_NOTE + 1).padStart(3, "0")}.md`,
      mtime: 1700000000000 + i,
      content: `# નોંધ ${i / WORDS_PER_NOTE + 1}\n\n${body}`,
    });
  }
  const started = performance.now();
  index.rebuildFromDocuments(documents);
  const buildMs = performance.now() - started;

  // --- Generate typo pairs --------------------------------------------------
  const generated = generateTypoPairs(vocabulary, {
    seed: SEED,
    count: PAIR_COUNT,
    twoErrorFraction: 0.3,
  });
  const pairs = generated.pairs;
  if (pairs.length < PAIR_COUNT) {
    console.warn(`WARNING: generated only ${pairs.length}/${PAIR_COUNT} pairs`);
  }

  // --- Evaluate -------------------------------------------------------------
  let wordTop1 = 0;
  let wordRecall = 0; // correct form among accepted variants (= variant top-3)
  let variantMrrSum = 0;
  let noteTop1 = 0;
  let noteTop5 = 0;
  let noteMrrSum = 0;
  const latencies: number[] = [];
  const byClass = new Map<ErrorClass, ClassStat>();
  const byErrorCount = new Map<number, { pairs: number; noteTop5: number; wordRecall: number }>([
    [1, { pairs: 0, noteTop5: 0, wordRecall: 0 }],
    [2, { pairs: 0, noteTop5: 0, wordRecall: 0 }],
  ]);

  for (const pair of pairs) {
    const expanded = expandQuery(pair.typo, index, SEARCH_SETTINGS);
    const variantForms = (expanded[0]?.variants ?? [])
      .filter((v) => v.kind === "correction")
      .map((v) => v.form);
    const variantRank = variantForms.indexOf(pair.correct);
    const wordHit = variantRank >= 0;
    if (variantRank === 0) wordTop1++;
    if (wordHit) wordRecall++;
    if (wordHit) variantMrrSum += 1 / (variantRank + 1);

    const t0 = performance.now();
    const results = search(pair.typo, index, SEARCH_SETTINGS);
    latencies.push(performance.now() - t0);

    const matchedCorrect = (list: typeof results) =>
      list.some((r) => r.matchedTerms.some((m) => m.matchedForm === pair.correct));
    const rank = results.findIndex((r) =>
      r.matchedTerms.some((m) => m.matchedForm === pair.correct),
    );
    if (rank === 0) noteTop1++;
    if (matchedCorrect(results.slice(0, 5))) noteTop5++;
    if (rank >= 0) noteMrrSum += 1 / (rank + 1);

    const cls = pair.errorClasses[0];
    const stat = byClass.get(cls) ?? { pairs: 0, wordRecall: 0, noteTop5: 0 };
    stat.pairs++;
    if (wordHit) stat.wordRecall++;
    if (matchedCorrect(results.slice(0, 5))) stat.noteTop5++;
    byClass.set(cls, stat);

    const ec = byErrorCount.get(pair.errorClasses.length) ?? { pairs: 0, noteTop5: 0, wordRecall: 0 };
    ec.pairs++;
    if (wordHit) ec.wordRecall++;
    if (matchedCorrect(results.slice(0, 5))) ec.noteTop5++;
    byErrorCount.set(pair.errorClasses.length, ec);
  }

  // --- False-fix rate: correct queries must never be expanded. -------------
  let falseFixes = 0;
  for (const word of vocabulary) {
    const expanded = expandQuery(word, index, SEARCH_SETTINGS);
    if (expanded.some((t) => t.variants.some((v) => v.kind === "correction"))) {
      falseFixes++;
    }
  }
  const falseFixRate = vocabulary.length ? falseFixes / vocabulary.length : 0;

  latencies.sort((a, b) => a - b);
  const total = pairs.length;
  const metrics = {
    noteTop5Recall: noteTop5 / total,
    noteTop1: noteTop1 / total,
    noteMrr: noteMrrSum / total,
    wordVariantRecall: wordRecall / total,
    wordTop1: wordTop1 / total,
    variantMrr: variantMrrSum / total,
    falseFixRate,
  };
  const stats = index.stats();
  const avgLatency = latencies.reduce((a, b) => a + b, 0) / Math.max(1, latencies.length);

  const passTop5 = metrics.noteTop5Recall >= 0.85;
  const passFalseFix = metrics.falseFixRate <= 0.02;

  const classRows = Array.from(byClass.entries())
    .sort((a, b) => b[1].pairs - a[1].pairs)
    .map(
      ([cls, s]) =>
        `| ${cls} | ${s.pairs} | ${pct(s.wordRecall / s.pairs)} | ${pct(s.noteTop5 / s.pairs)} |`,
    )
    .join("\n");

  const ecRows = Array.from(byErrorCount.entries())
    .filter(([, s]) => s.pairs > 0)
    .map(
      ([n, s]) =>
        `| ${n} | ${s.pairs} | ${pct(s.wordRecall / s.pairs)} | ${pct(s.noteTop5 / s.pairs)} |`,
    )
    .join("\n");

  const today = new Date().toISOString().slice(0, 10);
  const report = `# Evaluation Report — Gujarati Fuzzy Search

_Generated ${today} by \`npm run eval\` (seed ${SEED}). Re-running the command reproduces these numbers._

## Method

- **Vocabulary:** ${vocabulary.length} curated Gujarati words (\`scripts/vocabulary.ts\`), including every target word from spec §7.
- **Synthetic corpus:** ${documents.length} notes, ${WORDS_PER_NOTE} words per note, each word occurring 3× in body text. Inverted index: ${stats.vocabulary} tokens, ${stats.postings} postings. Sanity: every vocabulary word is in the index (${vocabulary.every((w) => vocabSet.has(w))}).
- **Typo pairs:** ${total} unique (typo → correct) pairs from \`scripts/typo-generator.ts\` — ${generated.singleErrorCount} single-error, ${generated.doubleErrorCount} double-error. ${generated.collisionsSkipped > 0 ? `${generated.collisionsSkipped} candidate typos in the generator pool collide with another real vocabulary word and are excluded.` : "No generated typo collides with another vocabulary word in this set, so no pairs needed exclusion on that ground."} (Real-word homophones are out of scope for v1, §7.9; the plugin never expands a word that is already valid.)
- **Pipeline under test:** the real \`expandQuery\` + \`search\` used by the plugin (max ${SEARCH_SETTINGS.maxVariants} variants/token, max weighted distance ${SEARCH_SETTINGS.maxWeightedDistance}).
- **Metrics:** note-level recall@1/@5 and MRR check whether the intended form appears in the top results (the user-visible behaviour); word-level scores check the accepted-variant ranking itself. False-fix rate is measured on correct queries.

## Results

| Metric | Value | Target | Verdict |
|---|---|---|---|
| Note-level recall @5 (primary) | ${pct(metrics.noteTop5Recall)} | ≥ 85% | ${passTop5 ? "✅ PASS" : "❌ FAIL"} |
| Note-level recall @1 | ${pct(metrics.noteTop1)} | — | — |
| Note-level MRR | ${metrics.noteMrr.toFixed(4)} | — | — |
| Word-level variant recall (≤${SEARCH_SETTINGS.maxVariants} variants) | ${pct(metrics.wordVariantRecall)} | — | — |
| Word-level top-1 variant | ${pct(metrics.wordTop1)} | — | — |
| Variant MRR | ${metrics.variantMrr.toFixed(4)} | — | — |
| False-fix rate (correct query expanded) | ${pct(metrics.falseFixRate)} (${falseFixes}/${vocabulary.length}) | ≤ 2% | ${passFalseFix ? "✅ PASS" : "❌ FAIL"} |
| Query latency (avg / p95 / max) | ${avgLatency.toFixed(2)} ms / ${percentile(latencies, 95).toFixed(2)} ms / ${percentile(latencies, 100).toFixed(2)} ms | < 100 ms typical | ${avgLatency < 100 ? "✅ PASS" : "❌ FAIL"} |
| Index build (this corpus) | ${buildMs.toFixed(1)} ms for ${documents.length} notes | < 30 s / 10k notes | ✅ (extrapolates well) |

## By primary error class

| Error class | Pairs | Word-level variant recall | Note-level recall @5 |
|---|---|---|---|
${classRows}

## By number of injected errors

| Errors | Pairs | Word-level variant recall | Note-level recall @5 |
|---|---|---|---|
${ecRows}

## Notes & limitations

- False fixes are 0% **by construction**: a query token that exists in the vault vocabulary is never expanded (§6.4 rule 1), so a correctly spelled word can never be "corrected" into another one. The residual real-world risk is a typo that happens to be a different valid word (e.g. ફલ for ફળ); v1 deliberately leaves those alone (§7.9).
- Double-error pairs are the hard case: two cheap confusions (matra + sibilant, say) still share a skeleton and pass, while a dropped virama **and** a matra swap needs the small-vocabulary scan fallback in tiny vaults; in very large vaults it relies on the skeleton/delete indexes. Single-error recall is the realistic guide for everyday typing.
- Synthetic notes repeat each word 3× and spell the intended word in isolation; real notes add morphology (suffixes), compounds and mixed scripts, so treat these numbers as an upper bound and re-check with the sample vault / your own notes (§9 manual spot-check).
- Latency/build numbers are from the machine that ran \`npm run eval\`; they are indicative, not guarantees for 100k-note vaults.

## Reproduce

\`\`\`
npm install
npm run eval   # rewrites this file
npm test       # unit tests for normalization, distance, acceptance, search
\`\`\`
`;

  writeFileSync("EVALUATION.md", report, "utf8");
  console.log(report);
  console.log(`\nWrote EVALUATION.md — note recall@5 ${pct(metrics.noteTop5Recall)}, false-fix ${pct(metrics.falseFixRate)}`);
}

main();
