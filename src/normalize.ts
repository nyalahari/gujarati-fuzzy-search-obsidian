/**
 * Gujarati normalization, tokenization and the "skeleton" key (spec §6.2, FR-4/FR-5).
 *
 * Normalization is deliberately conservative: it only removes *invisible /
 * encoding* variation (ZWJ/ZWNJ, nukta, danda style, digit script). It does
 * NOT fold matras, sibilants etc. into one another — that lossy folding lives
 * in the skeleton key, which is only used to *find candidates*, never to
 * replace the word that is actually in the vault.
 *
 * All Gujarati code points below are written as \u escapes so the exact
 * characters are unambiguous in review. A trailing comment shows the glyph.
 */

// ---------------------------------------------------------------------------
// Character classes (Gujarati block U+0A80–U+0AFF)
// ---------------------------------------------------------------------------

/** Virama (્) — joins consonants into conjuncts, e.g. સ્વા in સ્વાગત. */
export const VIRAMA = "\u0ACD";
/** Anusvara (ં) and chandrabindu (ઁ). */
export const ANUSVARA = "\u0A82";
export const CHANDRABINDU = "\u0A81";
/** Nukta sign (઼) used in e.g. ફ઼. */
export const NUKTA = "\u0ABC";

/** Short/long matra pairs that are commonly confused (spec §6.3). */
export const MATRA_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["\u0ABF", "\u0AC0"], // િ ↔ ી
  ["\u0AC1", "\u0AC2"], // ુ ↔ ૂ
  ["\u0AC7", "\u0AC8"], // ે ↔ ૈ
  ["\u0ACB", "\u0ACC"], // ો ↔ ૌ
];

/** Sibilants સ / શ / ષ. */
export const SIBILANTS: ReadonlySet<string> = new Set([
  "\u0AB8", // સ
  "\u0AB6", // શ
  "\u0AB7", // ષ
]);

/** Dental ↔ retroflex pairs ન/ણ, લ/ળ, ત/ટ, દ/ડ. */
export const DENTAL_RETROFLEX_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["\u0AA8", "\u0AA3"], // ન ↔ ણ
  ["\u0AB2", "\u0AB3"], // લ ↔ ળ
  ["\u0AA4", "\u0A9F"], // ત ↔ ટ
  ["\u0AA6", "\u0AA1"], // દ ↔ ડ
];

/** Aspiration pairs ક/ખ, ગ/ઘ, ચ/છ, જ/ઝ, પ/ફ, બ/ભ, દ/ધ, ત/થ, ડ/ઢ. */
export const ASPIRATION_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["\u0A95", "\u0A96"], // ક ↔ ખ
  ["\u0A97", "\u0A98"], // ગ ↔ ઘ
  ["\u0A9A", "\u0A9B"], // ચ ↔ છ
  ["\u0A9C", "\u0A9D"], // જ ↔ ઝ
  ["\u0AAA", "\u0AAB"], // પ ↔ ફ
  ["\u0AAC", "\u0AAD"], // બ ↔ ભ
  ["\u0AA6", "\u0AA7"], // દ ↔ ધ
  ["\u0AA4", "\u0AA5"], // ત ↔ થ
  ["\u0AA1", "\u0AA2"], // ડ ↔ ઢ
];

// ---------------------------------------------------------------------------
// Normalization (FR-4)
// ---------------------------------------------------------------------------

const INVISIBLE_RE = /[\u200B\u200C\u200D\uFEFF]/g; // ZWSP, ZWNJ, ZWJ, BOM
const DANDA_RE = /[\u0964\u0965]/g; // । ॥ -> |
const GUJARATI_DIGIT_RE = /[\u0AE6-\u0AEF]/g; // ૦-૯ -> 0-9

/**
 * Normalize text coming from a query or from a note:
 *  - Unicode NFC canonicalization
 *  - remove ZWJ / ZWNJ / ZWSP / BOM (invisible characters around viramas are
 *    a very common cause of "identical-looking" Gujarati words not matching)
 *  - fold nukta (remove U+0ABC, so ફ઼ and ફ compare equal)
 *  - unify danda (।, ॥) with the ASCII pipe |
 *  - unify Gujarati digits (૦–૯) with ASCII digits (0-9)
 *
 * Letter distinctions (matra length, સ/શ/ષ, ન/ણ, …) are preserved here;
 * they are folded only in {@link skeletonOf}.
 */
export function normalizeText(input: string): string {
  return input
    .normalize("NFC")
    .replace(INVISIBLE_RE, "")
    .replace(new RegExp(NUKTA, "g"), "")
    .replace(DANDA_RE, "|")
    .replace(GUJARATI_DIGIT_RE, (ch) =>
      String(ch.charCodeAt(0) - 0x0ae6),
    );
}

/** ASCII → Gujarati digits (used only to *find* a match in raw note text for highlighting). */
export function toGujaratiDigits(input: string): string {
  return input.replace(/[0-9]/g, (d) =>
    String.fromCharCode(0x0ae6 + (d.charCodeAt(0) - 0x30)),
  );
}

// ---------------------------------------------------------------------------
// Skeleton key (FR-5, spec §6.2)
// ---------------------------------------------------------------------------

/**
 * Fold-together map from spec §6.2. Aspirated counterparts ધ (U+0AA7) → d,
 * થ (U+0AA5) → t and ઢ (U+0AA2) → d are included as well, because §6.3
 * treats દ/ધ, ત/થ and ડ/ઢ as the same cheap confusion class as the other
 * aspiration pairs; folding them here keeps skeleton equality consistent
 * with the weighted-distance table.
 */
export const SKELETON_MAP: ReadonlyMap<string, string> = new Map<string, string>([
  // Matras: short/long folds
  ["\u0ABF", "i"], ["\u0AC0", "i"], // િ ી
  ["\u0AC1", "u"], ["\u0AC2", "u"], // ુ ૂ
  ["\u0AC7", "e"], ["\u0AC8", "e"], // ે ૈ
  ["\u0ACB", "o"], ["\u0ACC", "o"], // ો ૌ
  // Sibilants -> s
  ["\u0AB8", "s"], ["\u0AB6", "s"], ["\u0AB7", "s"], // સ શ ષ
  // Dental/retroflex pairs
  ["\u0AA8", "n"], ["\u0AA3", "n"], // ન ણ
  ["\u0AB2", "l"], ["\u0AB3", "l"], // લ ળ
  ["\u0AA4", "t"], ["\u0A9F", "t"], ["\u0AA5", "t"], // ત ટ થ
  ["\u0AA6", "d"], ["\u0AA1", "d"], ["\u0AA7", "d"], ["\u0AA2", "d"], // દ ડ ધ ઢ
  // Aspiration pairs
  ["\u0A95", "k"], ["\u0A96", "k"], // ક ખ
  ["\u0A97", "g"], ["\u0A98", "g"], // ગ ઘ
  ["\u0A9A", "c"], ["\u0A9B", "c"], // ચ છ
  ["\u0A9C", "j"], ["\u0A9D", "j"], // જ ઝ
  ["\u0AAA", "p"], ["\u0AAB", "p"], // પ ફ
  ["\u0AAC", "b"], ["\u0AAD", "b"], // બ ભ
  // Nasals: anusvara / chandrabindu
  ["\u0A82", "~"], ["\u0A81", "~"], // ં ઁ
]);

/**
 * Skeleton key of an already-normalized token: fold every character in
 * {@link SKELETON_MAP}; keep virama and all other marks unchanged (spec
 * §6.2). Latin letters are lower-cased so skeletons compare consistently.
 *
 * Two words share a skeleton when they differ only by the classic Gujarati
 * confusions (matra length, sibilants, dental/retroflex, aspiration,
 * anusvara sign). Skeleton equality is one of the two acceptance signals
 * in the conservative rules (§6.4).
 */
export function skeletonOf(normalizedToken: string): string {
  let out = "";
  for (const ch of normalizedToken) {
    const folded = SKELETON_MAP.get(ch);
    out += folded !== undefined ? folded : ch.toLowerCase();
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tokenization
// ---------------------------------------------------------------------------

/**
 * A token is a run of Unicode letters/marks/numbers. Marks (\p{M}) must be
 * included because Gujarati matras and the virama are combining marks —
 * splitting on them would shred every Gujarati word. The text is normalized
 * first and lower-cased (only affects Latin letters).
 */
const TOKEN_RE = /[\p{L}\p{M}\p{N}]+/gu;

export function tokenize(text: string): string[] {
  const normalized = normalizeText(text).toLowerCase();
  const matches = normalized.match(TOKEN_RE);
  return matches ?? [];
}

/** True when the token contains at least one Gujarati-block character. */
export function containsGujarati(token: string): boolean {
  return /[\u0A80-\u0AFF]/.test(token);
}

/** Number of Unicode code points (Gujarati characters are BMP, but combining marks count separately — matching how edit distance sees them). */
export function charLength(token: string): number {
  return Array.from(token).length;
}
