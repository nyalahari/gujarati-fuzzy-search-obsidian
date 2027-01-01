/**
 * Weighted Damerau–Levenshtein distance and conservative candidate
 * corrections (spec §6.3 / §6.4, FR-6 / FR-7).
 *
 * Candidate generation combines three cheap lookups over the vault
 * vocabulary, then reranks with the weighted distance:
 *   1. the skeleton bucket (words that differ only by folded letters),
 *   2. a SymSpell-style 1-delete index (catches inserted/dropped virama,
 *      anusvara, schwa, transpositions and single substitutions),
 *   3. for small vocabularies only, a full scan fallback when 1+2 found
 *      nothing acceptable (keeps recall on small vaults without paying
 *      O(vocabulary) on every keystroke in a 100k-note vault).
 *
 * Nothing in this module ever decides what to *show* the user — it only
 * returns internal candidate forms with confidences. The results list in
 * the UI contains notes only (spec §3).
 */
import {
  ANUSVARA,
  ASPIRATION_PAIRS,
  CHANDRABINDU,
  DENTAL_RETROFLEX_PAIRS,
  MATRA_PAIRS,
  SIBILANTS,
  VIRAMA,
  charLength,
  skeletonOf,
} from "./normalize";

// ---------------------------------------------------------------------------
// Weighted edit distance (§6.3)
// ---------------------------------------------------------------------------

function pairSetKey(a: string, b: string): string {
  return a < b ? a + "|" + b : b + "|" + a;
}

const MATRA_PAIR_KEYS = new Set(MATRA_PAIRS.map(([a, b]) => pairSetKey(a, b)));
const NASAL_PAIR_KEY = pairSetKey(ANUSVARA, CHANDRABINDU);
const DENTAL_RETROFLEX_KEYS = new Set(
  DENTAL_RETROFLEX_PAIRS.map(([a, b]) => pairSetKey(a, b)),
);
const ASPIRATION_KEYS = new Set(
  ASPIRATION_PAIRS.map(([a, b]) => pairSetKey(a, b)),
);

/** Cost of substituting character `a` for character `b` (§6.3 table). */
export function substitutionCost(a: string, b: string): number {
  if (a === b) return 0;
  const key = pairSetKey(a, b);
  if (MATRA_PAIR_KEYS.has(key)) return 0.3; // short/long matra
  if (key === NASAL_PAIR_KEY) return 0.3; // anusvara ↔ chandrabindu
  if (SIBILANTS.has(a) && SIBILANTS.has(b)) return 0.4; // સ/શ/ષ
  if (DENTAL_RETROFLEX_KEYS.has(key)) return 0.4; // ન/ણ લ/ળ ત/ટ દ/ડ
  if (ASPIRATION_KEYS.has(key)) return 0.4; // ક/ખ ગ/ઘ ચ/છ જ/ઝ પ/ફ બ/ભ દ/ધ ત/થ ડ/ઢ
  return 1.0;
}

/** Cost of inserting or deleting one character (§6.3 table). */
export function insertionDeletionCost(ch: string): number {
  if (ch === VIRAMA) return 0.4; // add/drop virama in a conjunct
  if (ch === ANUSVARA || ch === CHANDRABINDU) return 0.3; // add/drop nasal
  return 1.0;
}

/**
 * Weighted Damerau–Levenshtein (optimal string alignment): an adjacent
 * transposition costs 1.0, insertions/deletions follow
 * {@link insertionDeletionCost}, substitutions follow
 * {@link substitutionCost}. Operates on Unicode code points.
 */
export function weightedEditDistance(a: string, b: string): number {
  const s = Array.from(a);
  const t = Array.from(b);
  const n = s.length;
  const m = t.length;
  if (n === 0) return t.reduce((sum, ch) => sum + insertionDeletionCost(ch), 0);
  if (m === 0) return s.reduce((sum, ch) => sum + insertionDeletionCost(ch), 0);

  // dp[i][j] = distance between s[0..i) and t[0..j)
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );
  for (let i = 1; i <= n; i++) dp[i][0] = dp[i - 1][0] + insertionDeletionCost(s[i - 1]);
  for (let j = 1; j <= m; j++) dp[0][j] = dp[0][j - 1] + insertionDeletionCost(t[j - 1]);

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const substitute = dp[i - 1][j - 1] + substitutionCost(s[i - 1], t[j - 1]);
      const del = dp[i - 1][j] + insertionDeletionCost(s[i - 1]);
      const ins = dp[i][j - 1] + insertionDeletionCost(t[j - 1]);
      let best = Math.min(substitute, del, ins);
      // Adjacent transposition (Damerau), cost 1.0.
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + 1.0);
      }
      dp[i][j] = best;
    }
  }
  return dp[n][m];
}

// ---------------------------------------------------------------------------
// Vocabulary lookup (implemented by VaultIndex in index.ts)
// ---------------------------------------------------------------------------

export interface VocabLookup {
  hasToken(token: string): boolean;
  frequencyOf(token: string): number;
  tokensWithSkeleton(skeleton: string): Iterable<string>;
  tokensWithDeleteKey(key: string): Iterable<string>;
  allTokens(): Iterable<string>;
  readonly vocabularySize: number;
}

// ---------------------------------------------------------------------------
// Candidate corrections (§6.4 — conservative acceptance)
// ---------------------------------------------------------------------------

export interface CorrectionOptions {
  /** Max accepted variants per query token (default 3). */
  maxVariants: number;
  /** Max weighted distance when skeletons differ (default 1.5). */
  maxWeightedDistance: number;
  /**
   * Vocabulary size at or below which a full-scan fallback is allowed when
   * the skeleton/delete lookups found nothing acceptable. Default 20,000.
   * Small vaults get the extra recall; large vaults stay fast.
   */
  scanFallbackThreshold?: number;
}

export const DEFAULT_SCAN_FALLBACK_THRESHOLD = 20000;
/** Query tokens shorter than this are never expanded (too ambiguous). */
export const MIN_CORRECTION_TOKEN_LENGTH = 2;
/** Absolute length-difference guard used to skip hopeless DP computations. */
const MAX_LENGTH_DIFF = 4;

export interface CandidateCorrection {
  /** Vault vocabulary form (internal — never rendered as a suggestion). */
  form: string;
  distance: number;
  skeletonEqual: boolean;
  frequency: number;
  /** 0..1 confidence used by the result ranking (§6.5): 1 / (1 + distance). */
  confidence: number;
}

function allOneDeletes(token: string): string[] {
  const chars = Array.from(token);
  const out: string[] = [];
  for (let i = 0; i < chars.length; i++) {
    out.push(chars.slice(0, i).concat(chars.slice(i + 1)).join(""));
  }
  return out;
}

/**
 * Conservative acceptance test for one candidate (§6.4 rules 2–4).
 * Rule 1 ("query token is a valid vault word ⇒ never expand") is enforced
 * by {@link findCorrections} before any candidate is considered, and rule
 * 4 ("candidate frequency ≥ 3× the original's") is evaluated here against
 * the original token's vault frequency — which is 0 whenever rule 1 has
 * passed, so the check passes vacuously for genuine typos, and would only
 * bite if rule 1 were ever relaxed.
 */
export function isAcceptableCorrection(
  queryToken: string,
  queryFrequency: number,
  candidate: CandidateCorrection,
  maxWeightedDistance: number,
): boolean {
  if (candidate.form === queryToken) return false; // rule 2: must differ? (same form is the original itself)
  if (!candidate.skeletonEqual && candidate.distance > maxWeightedDistance + 1e-9) {
    return false; // rule 3
  }
  if (queryFrequency > 0 && candidate.frequency < 3 * queryFrequency) {
    return false; // rule 4
  }
  return true;
}

function scoreCandidate(
  queryToken: string,
  querySkeleton: string,
  form: string,
  frequency: number,
): CandidateCorrection | null {
  if (Math.abs(charLength(form) - charLength(queryToken)) > MAX_LENGTH_DIFF) {
    return null;
  }
  const distance = weightedEditDistance(queryToken, form);
  return {
    form,
    distance,
    skeletonEqual: skeletonOf(form) === querySkeleton,
    frequency,
    confidence: 1 / (1 + distance),
  };
}

/**
 * Find accepted corrections for one normalized query token.
 *
 * Returns at most `maxVariants` candidates, best first (weighted distance,
 * skeleton equality, then vault frequency). Returns [] when the token is
 * already a valid vault word (rule 1 — this is what stops ફલ from ever
 * being "corrected" to ફળ) or when nothing passes the conservative rules.
 */
export function findCorrections(
  queryToken: string,
  vocab: VocabLookup,
  options: CorrectionOptions,
): CandidateCorrection[] {
  const maxVariants = Math.max(0, Math.floor(options.maxVariants));
  if (maxVariants === 0) return [];
  if (charLength(queryToken) < MIN_CORRECTION_TOKEN_LENGTH) return [];
  // §6.4 rule 1: a token that already occurs in the vault is a valid word
  // for our purposes — never expand it.
  if (vocab.hasToken(queryToken)) return [];

  const querySkeleton = skeletonOf(queryToken);
  const queryFrequency = vocab.frequencyOf(queryToken); // 0 in practice (see above)

  const seen = new Set<string>();
  const consider = (form: string, sink: CandidateCorrection[]): void => {
    if (form === queryToken || seen.has(form)) return;
    seen.add(form);
    const scored = scoreCandidate(queryToken, querySkeleton, form, vocab.frequencyOf(form));
    if (scored !== null) sink.push(scored);
  };

  // 1) Skeleton bucket.
  const candidates: CandidateCorrection[] = [];
  for (const form of vocab.tokensWithSkeleton(querySkeleton)) {
    consider(form, candidates);
  }
  // 2) SymSpell-style 1-delete index: looking up the query itself and each
  //    of its 1-deletions reaches vocabulary words at edit distance 1 in
  //    either direction (insertion, deletion, substitution, transposition).
  const deleteKeys = new Set<string>([queryToken, ...allOneDeletes(queryToken)]);
  for (const key of deleteKeys) {
    for (const form of vocab.tokensWithDeleteKey(key)) {
      consider(form, candidates);
    }
  }

  let accepted = candidates.filter((c) =>
    isAcceptableCorrection(queryToken, queryFrequency, c, options.maxWeightedDistance),
  );

  // 3) Small-vocabulary scan fallback: multi-error typos (e.g. dropped
  //    virama *and* a matra swap) can miss both indexes above. Only pay
  //    O(vocabulary) when the vocabulary is small and nothing passed yet.
  const threshold = options.scanFallbackThreshold ?? DEFAULT_SCAN_FALLBACK_THRESHOLD;
  if (accepted.length === 0 && vocab.vocabularySize <= threshold) {
    const scanned: CandidateCorrection[] = [];
    for (const form of vocab.allTokens()) {
      if (seen.has(form)) continue;
      seen.add(form);
      const scored = scoreCandidate(queryToken, querySkeleton, form, vocab.frequencyOf(form));
      if (scored !== null) scanned.push(scored);
    }
    accepted = scanned.filter((c) =>
      isAcceptableCorrection(queryToken, queryFrequency, c, options.maxWeightedDistance),
    );
  }

  accepted.sort((a, b) => {
    if (a.distance !== b.distance) return a.distance - b.distance;
    if (a.skeletonEqual !== b.skeletonEqual) return a.skeletonEqual ? -1 : 1;
    return b.frequency - a.frequency;
  });
  return accepted.slice(0, maxVariants);
}
