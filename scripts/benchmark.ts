/**
 * Scale benchmark (spec §5 targets) — run with `npm run benchmark`.
 *
 * Generates a synthetic vault of N notes (default 10,000) whose text is
 * assembled from the evaluation vocabulary plus common suffixes, builds
 * the real VaultIndex, then times typo queries through the real search.
 * Numbers depend on the machine; the point is the order of magnitude.
 *
 * Usage: npm run benchmark -- 10000   (note count, optional)
 */
import { VaultIndex } from "../src/index";
import { search } from "../src/search";
import { EVALUATION_VOCABULARY } from "./vocabulary";
import { generateTypoPairs, seededRng } from "./typo-generator";

const noteCount = Math.max(100, Number(process.argv[2] ?? 10000) || 10000);
const WORDS_PER_NOTE = 120;
const SUFFIXES = ["", "માં", "નું", "ને", "થી", "નો", "ની", "એ", "ો", ""]; // token variety

function main(): void {
  const rng = seededRng(1234);
  const vocab = Array.from(new Set(EVALUATION_VOCABULARY));
  const documents = [];
  for (let n = 0; n < noteCount; n++) {
    const words: string[] = [];
    for (let w = 0; w < WORDS_PER_NOTE; w++) {
      const base = vocab[Math.floor(rng() * vocab.length)];
      const suffix = SUFFIXES[Math.floor(rng() * SUFFIXES.length)];
      words.push(base + suffix);
    }
    documents.push({
      path: `notes/note-${n}.md`,
      mtime: 1700000000000 + n,
      content: `# નોંધ ${n}\n\n${words.join(" ")}`,
    });
  }

  const index = new VaultIndex({
    includeContent: true,
    includeHeadings: true,
    includeTags: true,
    includeFrontmatter: true,
    includeFileNames: true,
    excludedFolders: [],
  });

  const buildStart = performance.now();
  index.rebuildFromDocuments(documents);
  const buildMs = performance.now() - buildStart;
  const stats = index.stats();
  const heapMb = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);

  // Queries: 100 correct words + 100 single-error typos of vocabulary words.
  const { pairs } = generateTypoPairs(vocab, { seed: 99, count: 100, twoErrorFraction: 0 });
  const queries = [
    ...vocab.slice(0, 100),
    ...pairs.map((p) => p.typo),
  ];
  const latencies: number[] = [];
  let hits = 0;
  for (const q of queries) {
    const t0 = performance.now();
    const results = search(q, index, { maxVariants: 3, maxWeightedDistance: 1.5, maxResults: 20 });
    latencies.push(performance.now() - t0);
    if (results.length > 0) hits++;
  }
  latencies.sort((a, b) => a - b);
  const at = (p: number) => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))];
  const avg = latencies.reduce((a, b) => a + b, 0) / latencies.length;

  console.log(`Notes:              ${noteCount.toLocaleString()}`);
  console.log(`Vocabulary tokens:  ${stats.vocabulary.toLocaleString()}`);
  console.log(`Token occurrences:  ${stats.totalFrequency.toLocaleString()}`);
  console.log(`Index build time:   ${(buildMs / 1000).toFixed(2)} s`);
  console.log(`Heap used (approx): ${heapMb} MB`);
  console.log(`Queries returned:   ${hits}/${queries.length}`);
  console.log(
    `Query latency:      avg ${avg.toFixed(2)} ms · p95 ${at(95).toFixed(2)} ms · max ${at(100).toFixed(2)} ms`,
  );
}

main();
