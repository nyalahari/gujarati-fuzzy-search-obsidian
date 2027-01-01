/**
 * Vault indexer + inverted index (spec §8.2, FR-3 / FR-11 / FR-12).
 *
 * For every note we index tokens from five fields — file name, headings,
 * tags, frontmatter values and body text — each with its own occurrence
 * count, so search can weight a title match above a body mention.
 *
 * Data structures (all in-memory, TypeScript only):
 *   postings:       normalized token -> posting (frequency, skeleton, and
 *                   per-note field counts + first body line)
 *   skeletonIndex:  skeleton key    -> tokens sharing that skeleton
 *   deleteIndex:    SymSpell-style 1-delete keys -> tokens
 *   docs:           path -> document record (unique tokens, for fast
 *                   incremental removal on edit/delete/rename)
 *
 * The index serializes to a single JSON cache file in the plugin folder;
 * the delete/skeleton indexes are rebuilt from the postings on load, which
 * keeps the cache small. This module has no Obsidian imports so it can be
 * unit-tested in plain Node.
 */
import type { VocabLookup } from "./fuzzy";
import { skeletonOf, tokenize } from "./normalize";

export const INDEX_CACHE_VERSION = 1;

/** Per-field occurrence counts for one token inside one note. */
export interface PostingEntry {
  path: string;
  title: number;
  heading: number;
  tag: number;
  frontmatter: number;
  body: number;
  /** 0-based line of the first body occurrence, or null if not in body. */
  firstLine: number | null;
}

export interface TokenPosting {
  token: string;
  skeleton: string;
  /** Total occurrences across the whole vault (all fields). */
  frequency: number;
  docs: Map<string, PostingEntry>;
}

export interface DocRecord {
  path: string;
  title: string;
  mtime: number;
  tokens: string[];
}

export interface IndexOptions {
  includeContent: boolean;
  includeHeadings: boolean;
  includeTags: boolean;
  includeFrontmatter: boolean;
  includeFileNames: boolean;
  /** Folder prefixes (relative to vault root) to skip entirely. */
  excludedFolders: string[];
}

export interface IndexableDocument {
  path: string;
  title?: string;
  mtime: number;
  content: string;
  headings?: string[];
  tags?: string[];
  frontmatterValues?: string[];
}

export interface IndexStats {
  notes: number;
  vocabulary: number;
  postings: number;
  totalFrequency: number;
}

interface SerializedIndex {
  version: number;
  builtAt: number;
  docs: Array<{ path: string; title: string; mtime: number; tokens: string[] }>;
  postings: Array<
    [string, number, Array<[string, number, number, number, number, number, number | null]>]
  >;
}

type FieldName = "title" | "heading" | "tag" | "frontmatter" | "body";

function emptyEntry(path: string): PostingEntry {
  return { path, title: 0, heading: 0, tag: 0, frontmatter: 0, body: 0, firstLine: null };
}

function basenameTitle(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.[^/.]+$/, "");
}

/**
 * Split a leading `---` frontmatter block; returns its raw values, the
 * body, and how many lines the block occupies — so body line numbers can
 * be converted back to file line numbers (for open-at-line).
 */
export function splitFrontmatter(
  content: string,
): { values: string[]; body: string; bodyLineOffset: number } {
  const match = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)\r?\n?/.exec(content);
  if (!match) return { values: [], body: content, bodyLineOffset: 0 };
  const values: string[] = [];
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("- ")) {
      const item = line.slice(2).trim().replace(/^["']|["']$/g, "");
      if (item) values.push(item);
      continue;
    }
    const kv = /^[\p{L}\p{N}_-]+:\s*(.*)$/u.exec(line);
    if (kv) {
      const value = kv[1].trim();
      if (value.startsWith("[") && value.endsWith("]")) {
        for (const part of value.slice(1, -1).split(",")) {
          const item = part.trim().replace(/^["']|["']$/g, "");
          if (item) values.push(item);
        }
      } else if (value) {
        values.push(value.replace(/^["']|["']$/g, ""));
      }
    }
  }
  return {
    values,
    body: content.slice(match[0].length),
    bodyLineOffset: match[0].split("\n").length - 1,
  };
}

export class VaultIndex implements VocabLookup {
  readonly options: IndexOptions;
  readonly docs = new Map<string, DocRecord>();
  readonly postings = new Map<string, TokenPosting>();
  private readonly skeletonIndex = new Map<string, Set<string>>();
  private readonly deleteIndex = new Map<string, Set<string>>();
  private sortedTokensCache: string[] | null = null;

  constructor(options: IndexOptions) {
    this.options = options;
  }

  // -- VocabLookup -----------------------------------------------------------
  get vocabularySize(): number {
    return this.postings.size;
  }

  hasToken(token: string): boolean {
    return this.postings.has(token);
  }

  frequencyOf(token: string): number {
    return this.postings.get(token)?.frequency ?? 0;
  }

  postingOf(token: string): TokenPosting | undefined {
    return this.postings.get(token);
  }

  tokensWithSkeleton(skeleton: string): Iterable<string> {
    return this.skeletonIndex.get(skeleton) ?? [];
  }

  tokensWithDeleteKey(key: string): Iterable<string> {
    return this.deleteIndex.get(key) ?? [];
  }

  allTokens(): Iterable<string> {
    return this.postings.keys();
  }

  docOf(path: string): DocRecord | undefined {
    return this.docs.get(path);
  }

  stats(): IndexStats {
    let postings = 0;
    let totalFrequency = 0;
    for (const posting of this.postings.values()) {
      postings += posting.docs.size;
      totalFrequency += posting.frequency;
    }
    return { notes: this.docs.size, vocabulary: this.postings.size, postings, totalFrequency };
  }

  // -- Option helpers --------------------------------------------------------

  isExcluded(path: string): boolean {
    const normalized = path.replace(/\\/g, "/");
    for (const raw of this.options.excludedFolders) {
      const folder = raw.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").trim();
      if (!folder) continue;
      if (normalized === folder || normalized.startsWith(folder + "/")) return true;
    }
    return false;
  }

  // -- Index maintenance -----------------------------------------------------

  private indexTokenKeys(token: string): void {
    const skeleton = skeletonOf(token);
    let bucket = this.skeletonIndex.get(skeleton);
    if (!bucket) {
      bucket = new Set();
      this.skeletonIndex.set(skeleton, bucket);
    }
    bucket.add(token);

    // The token itself plus every 1-delete (SymSpell-style).
    const chars = Array.from(token);
    this.addDeleteKey(token, token);
    for (let i = 0; i < chars.length; i++) {
      const key = chars.slice(0, i).concat(chars.slice(i + 1)).join("");
      this.addDeleteKey(key, token);
    }
    this.sortedTokensCache = null;
  }

  private addDeleteKey(key: string, token: string): void {
    let set = this.deleteIndex.get(key);
    if (!set) {
      set = new Set();
      this.deleteIndex.set(key, set);
    }
    set.add(token);
  }

  private deindexTokenKeys(token: string, skeleton: string): void {
    const bucket = this.skeletonIndex.get(skeleton);
    if (bucket) {
      bucket.delete(token);
      if (bucket.size === 0) this.skeletonIndex.delete(skeleton);
    }
    const chars = Array.from(token);
    const keys = new Set<string>([token]);
    for (let i = 0; i < chars.length; i++) {
      keys.add(chars.slice(0, i).concat(chars.slice(i + 1)).join(""));
    }
    for (const key of keys) {
      const set = this.deleteIndex.get(key);
      if (set) {
        set.delete(token);
        if (set.size === 0) this.deleteIndex.delete(key);
      }
    }
    this.sortedTokensCache = null;
  }

  /**
   * Add (or replace) one note. Headings/tags/frontmatter are derived from
   * the raw content unless the caller supplies metadata-derived values
   * (the Obsidian plugin does, from metadataCache).
   */
  addDocument(input: IndexableDocument): boolean {
    if (this.isExcluded(input.path)) return false;
    if (this.docs.has(input.path)) this.removeDocument(input.path);

    const title = input.title ?? basenameTitle(input.path);
    const { values: fmFromContent, body, bodyLineOffset } = splitFrontmatter(input.content);
    const frontmatterValues = [...fmFromContent, ...(input.frontmatterValues ?? [])];

    const headings =
      input.headings ??
      Array.from(body.matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm), (m) => m[1]);

    let tags = input.tags;
    if (!tags) {
      tags = [];
      for (const m of body.matchAll(/(?:^|\s)#([\p{L}\p{M}][\p{L}\p{M}\p{N}_\-/]*)/gu)) {
        tags.push(m[1]);
      }
    }

    const perToken = new Map<string, PostingEntry>();
    const entryFor = (token: string): PostingEntry => {
      let entry = perToken.get(token);
      if (!entry) {
        entry = emptyEntry(input.path);
        perToken.set(token, entry);
      }
      return entry;
    };
    const addText = (text: string, field: FieldName): void => {
      for (const token of tokenize(text)) entryFor(token)[field] += 1;
    };

    if (this.options.includeFileNames) addText(title, "title");
    if (this.options.includeHeadings) addText(headings.join("\n"), "heading");
    if (this.options.includeTags) addText(tags.join("\n"), "tag");
    if (this.options.includeFrontmatter) addText(frontmatterValues.join("\n"), "frontmatter");

    if (this.options.includeContent) {
      const lines = body.split(/\r?\n/);
      for (let lineNo = 0; lineNo < lines.length; lineNo++) {
        for (const token of tokenize(lines[lineNo])) {
          const entry = entryFor(token);
          entry.body += 1;
          if (entry.firstLine === null) entry.firstLine = lineNo + bodyLineOffset;
        }
      }
    }

    const docTokens: string[] = [];
    for (const [token, entry] of perToken) {
      docTokens.push(token);
      let posting = this.postings.get(token);
      if (!posting) {
        posting = { token, skeleton: skeletonOf(token), frequency: 0, docs: new Map() };
        this.postings.set(token, posting);
        this.indexTokenKeys(token);
      }
      posting.docs.set(input.path, entry);
      posting.frequency +=
        entry.title + entry.heading + entry.tag + entry.frontmatter + entry.body;
    }

    this.docs.set(input.path, { path: input.path, title, mtime: input.mtime, tokens: docTokens });
    return true;
  }

  removeDocument(path: string): boolean {
    const doc = this.docs.get(path);
    if (!doc) return false;
    for (const token of doc.tokens) {
      const posting = this.postings.get(token);
      if (!posting) continue;
      const entry = posting.docs.get(path);
      if (entry) {
        posting.frequency -=
          entry.title + entry.heading + entry.tag + entry.frontmatter + entry.body;
        posting.docs.delete(path);
      }
      if (posting.docs.size === 0) {
        this.postings.delete(token);
        this.deindexTokenKeys(token, posting.skeleton);
      }
    }
    this.docs.delete(path);
    return true;
  }

  clear(): void {
    this.docs.clear();
    this.postings.clear();
    this.skeletonIndex.clear();
    this.deleteIndex.clear();
    this.sortedTokensCache = null;
  }

  /** Replace the whole index. Used by the manual "Rebuild index" action. */
  rebuildFromDocuments(documents: Iterable<IndexableDocument>): IndexStats {
    this.clear();
    for (const doc of documents) this.addDocument(doc);
    return this.stats();
  }

  /** Sorted vocabulary (cached) — enables binary-search prefix ranges. */
  private sortedTokens(): string[] {
    if (!this.sortedTokensCache) {
      this.sortedTokensCache = Array.from(this.postings.keys()).sort();
    }
    return this.sortedTokensCache;
  }

  /** All vocabulary tokens starting with `prefix` (code-point order). */
  prefixTokens(prefix: string): string[] {
    const sorted = this.sortedTokens();
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < prefix) lo = mid + 1;
      else hi = mid;
    }
    const out: string[] = [];
    for (let i = lo; i < sorted.length && sorted[i].startsWith(prefix); i++) {
      out.push(sorted[i]);
    }
    return out;
  }

  // -- Persistence (FR-12) ---------------------------------------------------

  serialize(builtAt: number): string {
    const data: SerializedIndex = {
      version: INDEX_CACHE_VERSION,
      builtAt,
      docs: Array.from(this.docs.values(), (d) => ({
        path: d.path,
        title: d.title,
        mtime: d.mtime,
        tokens: d.tokens,
      })),
      postings: Array.from(this.postings.values(), (p): SerializedIndex["postings"][number] => [
        p.token,
        p.frequency,
        Array.from(p.docs.values(), (e) =>
          [e.path, e.title, e.heading, e.tag, e.frontmatter, e.body, e.firstLine] as [
            string, number, number, number, number, number, number | null,
          ],
        ),
      ]),
    };
    return JSON.stringify(data);
  }

  /** Restore from {@link serialize} output. Returns false on bad/stale data. */
  deserialize(json: string): boolean {
    let data: SerializedIndex;
    try {
      data = JSON.parse(json) as SerializedIndex;
    } catch {
      return false;
    }
    if (!data || data.version !== INDEX_CACHE_VERSION || !Array.isArray(data.docs) || !Array.isArray(data.postings)) {
      return false;
    }
    this.clear();
    for (const doc of data.docs) {
      this.docs.set(doc.path, { path: doc.path, title: doc.title, mtime: doc.mtime, tokens: doc.tokens });
    }
    for (const [token, frequency, entries] of data.postings) {
      const posting: TokenPosting = {
        token,
        skeleton: skeletonOf(token),
        frequency,
        docs: new Map(),
      };
      for (const [path, title, heading, tag, frontmatter, body, firstLine] of entries) {
        posting.docs.set(path, { path, title, heading, tag, frontmatter, body, firstLine });
      }
      this.postings.set(token, posting);
      this.indexTokenKeys(token);
    }
    return true;
  }
}
