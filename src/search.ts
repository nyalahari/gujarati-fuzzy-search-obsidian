/**
 * Query expansion, search, merge/dedupe and ranking (spec §6.5,
 * FR-8 / FR-9 / FR-14).
 *
 * The original query is always searched. When a query token is not a
 * known vault word, up to `maxVariants` silently-accepted alternative
 * spellings (see fuzzy.ts) are searched too. All matches merge into one
 * ranked list, deduplicated by note, original matches boosted.
 *
 * A result deliberately carries no "corrected query" text: `matchedForm`
 * records are internal bookkeeping for scoring/highlighting only and the
 * UI never renders them as a suggestion (spec §3).
 */
import { findCorrections, type CandidateCorrection } from "./fuzzy";
import type { PostingEntry, VaultIndex } from "./index";
import { charLength, tokenize } from "./normalize";

export interface SearchSettings {
  /** Max accepted spelling variants per query token (default 3). */
  maxVariants: number;
  /** Max weighted distance for non-skeleton-equal variants (default 1.5). */
  maxWeightedDistance: number;
  /** Max results shown (default 20). */
  maxResults: number;
}

export const DEFAULT_SEARCH_SETTINGS: SearchSettings = {
  maxVariants: 3,
  maxWeightedDistance: 1.5,
  maxResults: 20,
};

/** Field weights for note relevance (a file-name hit beats a body mention). */
export const FIELD_WEIGHTS = {
  title: 6,
  heading: 4,
  tag: 3,
  frontmatter: 2,
  body: 1,
} as const;

export type VariantKind = "original" | "correction" | "prefix";

export interface QueryVariant {
  form: string;
  kind: VariantKind;
  confidence: number;
  distance: number;
  frequency: number;
}

export interface ExpandedTerm {
  token: string;
  variants: QueryVariant[];
}

export interface MatchedTerm {
  queryTerm: string;
  matchedForm: string;
  isOriginal: boolean;
  confidence: number;
  fields: PostingEntry;
  frequency: number;
}

export interface SearchResult {
  path: string;
  title: string;
  score: number;
  matchedTerms: MatchedTerm[];
  /** 0-based line of the best match, for opening/snippet (null if none in body). */
  firstLine: number | null;
  hasOriginalMatch: boolean;
}

/** Prefix fallback limits (last query token only, while still typing). */
const PREFIX_MIN_LENGTH = 2;
const PREFIX_MAX_FORMS = 200;
const PREFIX_MAX_KEPT = 20;
const PREFIX_CONFIDENCE = 0.75;

function correctionVariant(c: CandidateCorrection): QueryVariant {
  return {
    form: c.form,
    kind: "correction",
    confidence: c.confidence,
    distance: c.distance,
    frequency: c.frequency,
  };
}

/**
 * Expand a normalized query into per-token variant lists.
 * - Token already in the vault: original only (never expanded, §6.4 rule 1).
 * - Token not in the vault: original plus accepted corrections.
 * - Last token only, when still incomplete (no exact token, no accepted
 *   correction) and at least 2 characters: vocabulary words having it as a
 *   prefix, so results appear while the user is mid-word. This is plain
 *   prefix matching, not a spelling change.
 */
export function expandQuery(
  queryText: string,
  index: VaultIndex,
  settings: SearchSettings,
): ExpandedTerm[] {
  const tokens = Array.from(new Set(tokenize(queryText)));
  return tokens.map((token, i) => {
    const variants: QueryVariant[] = [
      { form: token, kind: "original", confidence: 1, distance: 0, frequency: index.frequencyOf(token) },
    ];
    if (index.hasToken(token)) return { token, variants };

    const corrections = findCorrections(token, index, {
      maxVariants: settings.maxVariants,
      maxWeightedDistance: settings.maxWeightedDistance,
    });
    for (const c of corrections) variants.push(correctionVariant(c));

    const isLast = i === tokens.length - 1;
    if (
      isLast &&
      corrections.length === 0 &&
      charLength(token) >= PREFIX_MIN_LENGTH
    ) {
      const prefixed = index.prefixTokens(token);
      if (prefixed.length > 0 && prefixed.length <= PREFIX_MAX_FORMS) {
        const byFrequency = prefixed
          .map((form) => ({ form, frequency: index.frequencyOf(form) }))
          .sort((a, b) => b.frequency - a.frequency)
          .slice(0, PREFIX_MAX_KEPT);
        for (const p of byFrequency) {
          variants.push({
            form: p.form,
            kind: "prefix",
            confidence: PREFIX_CONFIDENCE,
            distance: 0,
            frequency: p.frequency,
          });
        }
      }
    }
    return { token, variants };
  });
}

interface Accumulator {
  path: string;
  title: string;
  rawRelevance: number;
  matchedTerms: MatchedTerm[];
  termsMatched: Set<string>;
  maxFrequency: number;
  firstLine: number | null;
  hasOriginalMatch: boolean;
}

function fieldContribution(entry: PostingEntry): number {
  // log-saturated counts: the 1st mention counts most, repeats add little.
  const sat = (n: number) => (n > 0 ? 1 + Math.log(n) : 0);
  return (
    FIELD_WEIGHTS.title * sat(entry.title) +
    FIELD_WEIGHTS.heading * sat(entry.heading) +
    FIELD_WEIGHTS.tag * sat(entry.tag) +
    FIELD_WEIGHTS.frontmatter * sat(entry.frontmatter) +
    FIELD_WEIGHTS.body * sat(entry.body)
  );
}

/**
 * Search original + accepted variants, merge, dedupe by note and rank:
 *   score = 0.60 * note_relevance + 0.25 * variant_confidence
 *         + 0.15 * log-frequency score                (§6.5)
 * where note_relevance is the saturating field-weighted relevance
 *   1 - exp(-raw / 12), scaled by query-term coverage, and the frequency
 * term is log-frequency normalized to 0..1 so the §6.5 weights stay
 * meaningful. Variant confidence is 1.0 for the original spelling and
 * 1/(1+distance) for accepted alternatives.
 */
export function search(
  queryText: string,
  index: VaultIndex,
  settings: SearchSettings,
): SearchResult[] {
  const expanded = expandQuery(queryText, index, settings);
  if (expanded.length === 0) return [];

  const accs = new Map<string, Accumulator>();
  for (const term of expanded) {
    for (const variant of term.variants) {
      const posting = index.postingOf(variant.form);
      if (!posting) continue;
      const isOriginal = variant.kind !== "correction";
      for (const entry of posting.docs.values()) {
        let acc = accs.get(entry.path);
        if (!acc) {
          acc = {
            path: entry.path,
            title: index.docOf(entry.path)?.title ?? entry.path,
            rawRelevance: 0,
            matchedTerms: [],
            termsMatched: new Set(),
            maxFrequency: 0,
            firstLine: null,
            hasOriginalMatch: false,
          };
          accs.set(entry.path, acc);
        }
        acc.rawRelevance += fieldContribution(entry);
        acc.termsMatched.add(term.token);
        acc.maxFrequency = Math.max(acc.maxFrequency, posting.frequency);
        if (isOriginal) acc.hasOriginalMatch = true;
        if (entry.firstLine !== null && (acc.firstLine === null || entry.firstLine < acc.firstLine)) {
          acc.firstLine = entry.firstLine;
        }
        acc.matchedTerms.push({
          queryTerm: term.token,
          matchedForm: variant.form,
          isOriginal,
          confidence: variant.confidence,
          fields: entry,
          frequency: posting.frequency,
        });
      }
    }
  }

  const totalTerms = expanded.length;
  const results: SearchResult[] = Array.from(accs.values(), (acc) => {
    const coverage = acc.termsMatched.size / totalTerms;
    const noteRelevance = (1 - Math.exp(-acc.rawRelevance / 12)) * (0.5 + 0.5 * coverage);
    // Best confidence per query term, averaged over ALL query terms
    // (an unmatched term contributes 0, so a note matching every word —
    // even via an accepted variant — outranks one matching a single word).
    const bestPerTerm = new Map<string, number>();
    for (const m of acc.matchedTerms) {
      bestPerTerm.set(m.queryTerm, Math.max(bestPerTerm.get(m.queryTerm) ?? 0, m.confidence));
    }
    const confidence =
      Array.from(bestPerTerm.values()).reduce((a, b) => a + b, 0) / totalTerms;
    const freqScore = Math.min(1, Math.log(acc.maxFrequency + 1) / Math.log(1000));
    const score = 0.6 * noteRelevance + 0.25 * confidence + 0.15 * freqScore;
    return {
      path: acc.path,
      title: acc.title,
      score: Math.round(score * 10000) / 10000,
      matchedTerms: acc.matchedTerms,
      firstLine: acc.firstLine,
      hasOriginalMatch: acc.hasOriginalMatch,
    };
  });

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.hasOriginalMatch !== b.hasOriginalMatch) return a.hasOriginalMatch ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  return results.slice(0, Math.max(0, Math.floor(settings.maxResults)));
}
