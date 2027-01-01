/**
 * Gujarati Fuzzy Search — Obsidian plugin entry point (spec §8).
 *
 * - Command + ribbon icon + Mod+Shift+F open the search modal.
 * - The vault index (see index.ts) is built from a local JSON cache when
 *   present, otherwise built fresh, then kept up to date incrementally
 *   from vault create/modify/delete/rename and metadata changes.
 * - No network access, no telemetry, no external APIs — everything runs
 *   inside Obsidian on this device (FR-15).
 */
import {
  MarkdownView,
  Notice,
  Plugin,
  TAbstractFile,
  TFile,
  type FrontMatterCache,
} from "obsidian";
import { VaultIndex, type IndexStats } from "./index";
import { normalizeText } from "./normalize";
import { search as runSearch, type SearchResult } from "./search";
import {
  DEFAULT_SETTINGS,
  GujaratiSearchSettingTab,
  type GujaratiSearchSettings,
  type SettingsHost,
} from "./settings";
import { FuzzySearchModal, type SearchHost } from "./ui";

const INDEX_CACHE_FILENAME = "index-cache.json";
const UPDATE_DEBOUNCE_MS = 400;
const PERSIST_DEBOUNCE_MS = 1500;

export default class GujaratiSearchPlugin extends Plugin implements SettingsHost, SearchHost {
  settings: GujaratiSearchSettings = { ...DEFAULT_SETTINGS };
  settingsLoaded = false;

  private readonly index: VaultIndex = new VaultIndex({
    includeContent: true,
    includeHeadings: true,
    includeTags: true,
    includeFrontmatter: true,
    includeFileNames: true,
    excludedFolders: [],
  });
  private indexReady = false;
  private builtAt: number | null = null;
  private statusBarEl: HTMLElement | null = null;
  private readonly pendingPaths = new Set<string>();
  private updateTimer: number | null = null;
  private persistTimer: number | null = null;
  private indexing = false;

  // -- Lifecycle -------------------------------------------------------------

  async onload(): Promise<void> {
    await this.loadSettings();
    this.syncIndexOptions();
    this.settingsLoaded = true;

    this.addSettingTab(new GujaratiSearchSettingTab(this.app, this));

    this.addCommand({
      id: "open-gujarati-fuzzy-search",
      name: "Search Gujarati notes (typo-tolerant)",
      hotkeys: [{ modifiers: ["Mod", "Shift"], key: "f" }],
      callback: () => this.openSearch(),
    });
    this.addRibbonIcon("search", "Gujarati Fuzzy Search", () => this.openSearch());
    this.statusBarEl = this.addStatusBarItem();

    this.registerVaultEvents();

    if (this.settings.indexOnStartup) {
      // Let the UI finish loading first; indexing happens in the background.
      window.setTimeout(() => void this.initializeIndex(), 0);
    } else {
      this.setStatus("");
    }
  }

  onunload(): void {
    if (this.updateTimer !== null) window.clearTimeout(this.updateTimer);
    if (this.persistTimer !== null) window.clearTimeout(this.persistTimer);
    void this.persistIndexNow();
  }

  // -- Settings (SettingsHost) ----------------------------------------------

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as Partial<GujaratiSearchSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(loaded ?? {}) };
  }

  async updateSettings(patch: Partial<GujaratiSearchSettings>): Promise<void> {
    this.settings = { ...this.settings, ...patch };
    this.syncIndexOptions();
    await this.saveData(this.settings);
  }

  private syncIndexOptions(): void {
    const o = this.index.options;
    o.includeContent = this.settings.includeContent;
    o.includeHeadings = this.settings.includeHeadings;
    o.includeTags = this.settings.includeTags;
    o.includeFrontmatter = this.settings.includeFrontmatter;
    o.includeFileNames = this.settings.includeFileNames;
    o.excludedFolders = [...this.settings.excludedFolders];
  }

  // -- Index lifecycle --------------------------------------------------------

  indexStats(): IndexStats {
    return this.index.stats();
  }

  indexBuiltAt(): number | null {
    return this.builtAt;
  }

  private cachePath(): string {
    const dir = this.manifest.dir ?? `.obsidian/plugins/${this.manifest.id}`;
    return `${dir}/${INDEX_CACHE_FILENAME}`;
  }

  private async initializeIndex(): Promise<void> {
    if (this.indexing) return;
    this.indexing = true;
    this.setStatus("Indexing Gujarati notes…");
    try {
      const loaded = await this.loadIndexCache();
      if (loaded) {
        // Cache present: only add/update/remove what changed since.
        await this.syncWithVault();
      } else {
        await this.buildIndexFromVault();
      }
      this.indexReady = true;
      this.builtAt = Date.now();
      this.setStatus("");
      this.schedulePersist();
    } catch (err) {
      console.error("Gujarati Fuzzy Search: indexing failed", err);
      this.setStatus("Indexing failed — open plugin settings to rebuild");
    } finally {
      this.indexing = false;
    }
  }

  async rebuildIndex(): Promise<IndexStats> {
    this.setStatus("Rebuilding index…");
    const started = Date.now();
    try {
      await this.buildIndexFromVault();
      this.indexReady = true;
      this.builtAt = Date.now();
      await this.persistIndexNow();
      const stats = this.index.stats();
      new Notice(
        `Gujarati Fuzzy Search index rebuilt: ${stats.notes} notes in ${(
          (Date.now() - started) /
          1000
        ).toFixed(1)}s`,
      );
      return stats;
    } finally {
      this.setStatus("");
    }
  }

  private async loadIndexCache(): Promise<boolean> {
    try {
      const path = this.cachePath();
      if (!(await this.app.vault.adapter.exists(path))) return false;
      const json = await this.app.vault.adapter.read(path);
      // Options may have changed since the cache was written; cached counts
      // for now-disabled fields are simply ignored by search weighting
      // only if zero — safest is to reload and let sync fix membership,
      // but field-scope changes are handled by an automatic rebuild from
      // the settings tab, which rewrites the cache.
      return this.index.deserialize(json);
    } catch (err) {
      console.warn("Gujarati Fuzzy Search: ignoring unreadable index cache", err);
      return false;
    }
  }

  private schedulePersist(): void {
    if (this.persistTimer !== null) window.clearTimeout(this.persistTimer);
    this.persistTimer = window.setTimeout(() => void this.persistIndexNow(), PERSIST_DEBOUNCE_MS);
  }

  private async persistIndexNow(): Promise<void> {
    if (this.index.stats().notes === 0) return;
    try {
      await this.app.vault.adapter.write(this.cachePath(), this.index.serialize(Date.now()));
    } catch (err) {
      console.warn("Gujarati Fuzzy Search: could not save index cache", err);
    }
  }

  private metadataFor(file: TFile): {
    headings?: string[];
    tags?: string[];
    frontmatterValues?: string[];
  } {
    const cache = this.app.metadataCache.getFileCache(file);
    if (!cache) return {};
    const headings = cache.headings?.map((h) => h.heading);
    const tags: string[] = [];
    for (const t of cache.tags ?? []) tags.push(t.tag.replace(/^#/, ""));
    const fmValues: string[] = [];
    const collect = (value: unknown): void => {
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        fmValues.push(String(value));
      } else if (Array.isArray(value)) {
        value.forEach(collect);
      }
    };
    const fm: FrontMatterCache | undefined = cache.frontmatter;
    if (fm) {
      for (const [key, value] of Object.entries(fm)) {
        if (key !== "position") collect(value);
      }
      const fmTags = fm["tags"] ?? fm["tag"];
      if (Array.isArray(fmTags)) {
        for (const t of fmTags) if (typeof t === "string") tags.push(t.replace(/^#/, ""));
      } else if (typeof fmTags === "string") {
        tags.push(fmTags.replace(/^#/, ""));
      }
    }
    return {
      ...(headings && headings.length ? { headings } : {}),
      ...(tags.length ? { tags } : {}),
      ...(fmValues.length ? { frontmatterValues: fmValues } : {}),
    };
  }

  private async readIndexable(file: TFile) {
    const content = await this.app.vault.cachedRead(file);
    return {
      path: file.path,
      mtime: file.stat.mtime,
      content,
      ...this.metadataFor(file),
    };
  }

  private async buildIndexFromVault(): Promise<void> {
    const files = this.app.vault.getMarkdownFiles().filter((f) => !this.index.isExcluded(f.path));
    const documents = await Promise.all(files.map((f) => this.readIndexable(f)));
    this.index.rebuildFromDocuments(documents);
  }

  /** After loading the cache, reconcile it with the vault's current files. */
  private async syncWithVault(): Promise<void> {
    const files = this.app.vault.getMarkdownFiles();
    const paths = new Set(files.map((f) => f.path));
    for (const path of Array.from(this.index.docs.keys())) {
      if (!paths.has(path)) this.index.removeDocument(path);
    }
    const changed = files.filter((f) => {
      const doc = this.index.docOf(f.path);
      return !doc || doc.mtime !== f.stat.mtime;
    });
    for (const file of changed) {
      if (this.index.isExcluded(file.path)) {
        this.index.removeDocument(file.path);
        continue;
      }
      this.index.addDocument(await this.readIndexable(file));
    }
    // Notes in newly excluded folders.
    for (const path of Array.from(this.index.docs.keys())) {
      if (this.index.isExcluded(path)) this.index.removeDocument(path);
    }
  }

  // -- Incremental updates (FR-11) --------------------------------------------

  private registerVaultEvents(): void {
    const queue = (file: TAbstractFile | string) => {
      const path = typeof file === "string" ? file : file.path;
      this.pendingPaths.add(path);
      this.schedulePendingFlush();
    };
    this.registerEvent(this.app.vault.on("create", queue));
    this.registerEvent(this.app.vault.on("modify", queue));
    this.registerEvent(this.app.vault.on("delete", queue));
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.index.removeDocument(oldPath);
        this.pendingPaths.add(file.path);
        this.schedulePendingFlush();
      }),
    );
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        if (file instanceof TFile) queue(file);
      }),
    );
  }

  private schedulePendingFlush(): void {
    if (this.updateTimer !== null) window.clearTimeout(this.updateTimer);
    this.updateTimer = window.setTimeout(() => void this.flushPending(), UPDATE_DEBOUNCE_MS);
  }

  private async flushPending(): Promise<void> {
    this.updateTimer = null;
    const paths = Array.from(this.pendingPaths);
    this.pendingPaths.clear();
    if (paths.length === 0) return;
    if (this.indexing) {
      // Re-queue: the initial build/sync will finish first.
      for (const p of paths) this.pendingPaths.add(p);
      this.schedulePendingFlush();
      return;
    }
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile) || file.extension !== "md") {
        this.index.removeDocument(path);
        continue;
      }
      if (this.index.isExcluded(path)) {
        this.index.removeDocument(path);
        continue;
      }
      this.index.addDocument(await this.readIndexable(file));
    }
    if (paths.length > 0) this.schedulePersist();
  }

  // -- Search (SearchHost) ------------------------------------------------------

  isIndexReady(): boolean {
    return this.indexReady;
  }

  showSimilarSpellingsNote(): boolean {
    return this.settings.showSimilarSpellingsNote;
  }

  searchNotes(query: string): SearchResult[] {
    return runSearch(query, this.index, {
      maxVariants: this.settings.maxVariants,
      maxWeightedDistance: this.settings.maxWeightedDistance,
      maxResults: this.settings.maxResults,
    });
  }

  async resultSnippetLine(result: SearchResult): Promise<string> {
    const file = this.app.vault.getAbstractFileByPath(result.path);
    if (!(file instanceof TFile)) return "";
    const content = await this.app.vault.cachedRead(file);
    const lines = content.split(/\r?\n/);
    const forms = result.matchedTerms.map((m) => m.matchedForm);

    const lineMatches = (line: string): boolean => {
      const normalized = normalizeText(line).toLowerCase();
      return forms.some((f) => normalized.includes(f));
    };
    if (result.firstLine !== null && lines[result.firstLine] !== undefined && lineMatches(lines[result.firstLine])) {
      return truncate(lines[result.firstLine]);
    }
    for (const line of lines) {
      if (lineMatches(line)) return truncate(line);
    }
    return truncate(lines.find((l) => l.trim().length > 0) ?? "");
  }

  async openResult(result: SearchResult): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(result.path);
    if (!(file instanceof TFile)) return;
    const leaf = this.app.workspace.getLeaf();
    await leaf.openFile(file);
    if (result.firstLine !== null) {
      const view = leaf.view;
      if (view instanceof MarkdownView) {
        try {
          view.editor.setCursor({ line: result.firstLine, ch: 0 });
          view.editor.scrollIntoView(
            { from: { line: result.firstLine, ch: 0 }, to: { line: result.firstLine, ch: 0 } },
            true,
          );
        } catch {
          // Opening the note at the top is still a fine fallback.
        }
      }
    }
  }

  private openSearch(): void {
    new FuzzySearchModal(this.app, this).open();
  }

  private setStatus(text: string): void {
    if (this.statusBarEl) this.statusBarEl.setText(text);
  }
}

function truncate(line: string, max = 180): string {
  const clean = line.replace(/[#>*`\-]+/g, " ").replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max - 1) + "…" : clean;
}
