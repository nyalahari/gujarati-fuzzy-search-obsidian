/**
 * Synthetic typo generator implementing the Gujarati error model (§7).
 *
 * Given correct vocabulary words it injects 1–2 errors from classes 1–7:
 * matra length, sibilant swap, dental↔retroflex, aspiration swap,
 * dropped/added anusvara, dropped virama in conjuncts, and
 * extra/missing inherent-vowel (ા) length. Class 8 (invisible Unicode)
 * is handled by normalization and class 9 (real-word homophones) is
 * intentionally excluded — generated typos that collide with another
 * vocabulary word are counted separately and skipped.
 *
 * Deterministic: a seeded PRNG makes every evaluation reproducible.
 */
import {
  ANUSVARA,
  ASPIRATION_PAIRS,
  CHANDRABINDU,
  DENTAL_RETROFLEX_PAIRS,
  MATRA_PAIRS,
  NUKTA,
  SIBILANTS,
  VIRAMA,
} from "../src/normalize";

export type ErrorClass =
  | "matra"
  | "sibilant"
  | "dental-retroflex"
  | "aspiration"
  | "anusvara"
  | "virama"
  | "vowel-length";

export interface TypoPair {
  typo: string;
  correct: string;
  /** 1 entry for single-error pairs, 2 for double-error pairs. */
  errorClasses: ErrorClass[];
}

export interface SingleError {
  typo: string;
  errorClass: ErrorClass;
}

/** mulberry32 — small deterministic PRNG. */
export function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const swapFrom = (pairs: ReadonlyArray<readonly [string, string]>, ch: string): string | null => {
  for (const [a, b] of pairs) {
    if (ch === a) return b;
    if (ch === b) return a;
  }
  return null;
};

const otherSibilant = (ch: string): string[] =>
  Array.from(SIBILANTS).filter((s) => s !== ch);

/**
 * All distinct single-error typos obtainable from `word` (one error from
 * §7 classes 1–7). Pure character operations — works on any string.
 */
export function singleErrors(word: string): SingleError[] {
  const chars = Array.from(word);
  const out = new Map<string, ErrorClass>();
  const push = (typo: string, cls: ErrorClass) => {
    if (typo && typo !== word && !out.has(typo)) out.set(typo, cls);
  };

  chars.forEach((ch, i) => {
    const replaced = (replacement: string) =>
      chars.slice(0, i).join("") + replacement + chars.slice(i + 1).join("");
    const deleted = () => chars.slice(0, i).join("") + chars.slice(i + 1).join("");

    // 1. Short/long matra
    const matraOther = swapFrom(MATRA_PAIRS, ch);
    if (matraOther) push(replaced(matraOther), "matra");

    // 2. Sibilant swap (સ/શ/ષ)
    if (SIBILANTS.has(ch)) {
      for (const other of otherSibilant(ch)) push(replaced(other), "sibilant");
    }

    // 3. Dental ↔ retroflex
    const drOther = swapFrom(DENTAL_RETROFLEX_PAIRS, ch);
    if (drOther) push(replaced(drOther), "dental-retroflex");

    // 4. Aspiration swap
    const aspOther = swapFrom(ASPIRATION_PAIRS, ch);
    if (aspOther) push(replaced(aspOther), "aspiration");

    // 5a. Dropped anusvara/chandrabindu
    if (ch === ANUSVARA || ch === CHANDRABINDU) push(deleted(), "anusvara");

    // 6. Dropped virama in a conjunct
    if (ch === VIRAMA) push(deleted(), "virama");

    // 7. Extra/missing ા (U+0ABE): drop a trailing ા, or add ા after a
    //    word-final consonant that carries no vowel sign (ઘર -> ઘરા).
    if (ch === "\u0ABE" && i === chars.length - 1 && chars.length > 2) {
      push(deleted(), "vowel-length");
    }
  });

  // 5b. Added anusvara: after the first vowel-bearing position when the
  //     word currently has no nasal sign (મજામાં from મજામાં — generated
  //     in reverse by dropping; here મંદિર-type words gain/lose it).
  const hasNasal = chars.some((c) => c === ANUSVARA || c === CHANDRABINDU);
  if (!hasNasal && chars.length >= 2) {
    const insertAt = Math.min(2, chars.length);
    push(
      chars.slice(0, insertAt).join("") + ANUSVARA + chars.slice(insertAt).join(""),
      "anusvara",
    );
  }

  // 7b. Appended ા after a final bare consonant (કામ -> કામા direction).
  const last = chars[chars.length - 1];
  const consonantRe = /[\u0A95-\u0AB9]/;
  if (last && consonantRe.test(last) && chars.length >= 2) {
    push(word + "\u0ABE", "vowel-length");
  }

  return Array.from(out.entries(), ([typo, errorClass]) => ({ typo, errorClass }));
}

/** Apply one random applicable error; returns null when none applies. */
export function applyRandomError(
  word: string,
  rng: () => number,
): { typo: string; errorClass: ErrorClass } | null {
  const options = singleErrors(word);
  if (options.length === 0) return null;
  return options[Math.floor(rng() * options.length)];
}

export interface GenerateOptions {
  seed: number;
  /** Target number of non-colliding pairs. */
  count: number;
  /** Fraction of pairs receiving a second error (default 0.3). */
  twoErrorFraction?: number;
  /** Extra safety bound on attempted draws (default count * 200). */
  maxAttempts?: number;
}

export interface GeneratedTypos {
  pairs: TypoPair[];
  /** Pool entries skipped because the typo is itself a vocabulary word. */
  collisionsSkipped: number;
  singleErrorCount: number;
  doubleErrorCount: number;
}

/**
 * Generate `count` (typo → correct) pairs from `vocabulary`.
 * Deterministic for a given seed. Typos that collide with any vocabulary
 * word are excluded (real-word homophones are out of scope for v1, §7.9)
 * and counted in `collisionsSkipped`.
 */
export function generateTypoPairs(
  vocabulary: readonly string[],
  options: GenerateOptions,
): GeneratedTypos {
  const rng = seededRng(options.seed);
  const vocabSet = new Set(vocabulary);
  const twoErrorFraction = options.twoErrorFraction ?? 0.3;
  const maxAttempts = options.maxAttempts ?? options.count * 200;

  const pairs: TypoPair[] = [];
  const seen = new Set<string>();
  let singleErrorCount = 0;
  let doubleErrorCount = 0;

  // Precompute single-error pools per word (words are short; this is fast).
  const pools = vocabulary.map((word) => ({ word, errors: singleErrors(word) }));
  const usable = pools.filter((p) => p.errors.length > 0);
  // Pool-wide count of generated typos that are themselves real vocabulary
  // words (§7.9 homophones) — all of these are excluded from evaluation.
  const poolCollisions = pools.reduce(
    (sum, p) => sum + p.errors.filter((e) => vocabSet.has(e.typo)).length,
    0,
  );

  let attempts = 0;
  while (pairs.length < options.count && attempts < maxAttempts) {
    attempts++;
    const { word, errors } = usable[Math.floor(rng() * usable.length)];
    const first = errors[Math.floor(rng() * errors.length)];

    let typo = first.typo;
    const classes: ErrorClass[] = [first.errorClass];
    if (rng() < twoErrorFraction) {
      const second = applyRandomError(typo, rng);
      if (second && second.typo !== typo) {
        typo = second.typo;
        classes.push(second.errorClass);
      }
    }
    if (typo === word) continue;
    if (vocabSet.has(typo)) {
      continue; // counted pool-wide in poolCollisions
    }
    const key = word + "\u0000" + typo;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({ typo, correct: word, errorClasses: classes });
    if (classes.length === 2) doubleErrorCount++;
    else singleErrorCount++;
  }

  // Suppress "unused" warnings for imported constants kept for parity
  // with the error model documentation (nukta is class 8, handled by
  // normalization rather than generation).
  void NUKTA;
  void VIRAMA;

  return { pairs, collisionsSkipped: poolCollisions, singleErrorCount, doubleErrorCount };
}
