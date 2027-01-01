/**
 * Search modal (spec §8.3, FR-1 / FR-2 / FR-10 / FR-14).
 *
 * Shows an input and a live, ranked, keyboard-navigable list of notes:
 * title, path, snippet with the matched text highlighted, and score.
 *
 * Results only: this component never renders an alternative spelling,
 * a suggestion line, or anything derived from them. The optional neutral
 * note (§3.7) is off by default and reveals no particular spelling.
 */
import { Modal, type App } from "obsidian";
import type { SearchResult } from "./search";
import { normalizeText, toGujaratiDigits } from "./normalize";

export interface SearchHost {
  searchNotes(query: string): SearchResult[];
  /** Raw note line to show as the snippet for a result (already truncated). */
  resultSnippetLine(result: SearchResult): Promise<string>;
  openResult(result: SearchResult): Promise<void>;
  isIndexReady(): boolean;
  showSimilarSpellingsNote(): boolean;
}

const NEUTRAL_NOTE =
  "સરખી જોડણીના પરિણામો સામેલ છે · Results include similar spellings.";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Highlight matched forms inside an already-escaped snippet line. */
function highlightSnippet(rawLine: string, result: SearchResult): string {
  let html = escapeHtml(rawLine);
  const forms = new Set<string>();
  for (const m of result.matchedTerms) {
    forms.add(m.matchedForm);
    forms.add(toGujaratiDigits(m.matchedForm));
  }
  // Longest first so longer forms win over their prefixes.
  const sorted = Array.from(forms).sort((a, b) => b.length - a.length);
  for (const form of sorted) {
    if (!form) continue;
    if (!normalizeText(rawLine).includes(form) && !rawLine.includes(form)) continue;
    const re = new RegExp(escapeRegExp(escapeHtml(form)), "gi");
    html = html.replace(re, (match) => `<mark>${match}</mark>`);
  }
  return html;
}

const SCROLL_INTO_VIEW_OPTIONS: ScrollIntoViewOptions = { block: "nearest" };

export class FuzzySearchModal extends Modal {
  private readonly host: SearchHost;
  private inputEl!: HTMLInputElement;
  private resultsEl!: HTMLElement;
  private noteEl!: HTMLElement;
  private results: SearchResult[] = [];
  private selectedIndex = 0;
  private debounceTimer: number | null = null;
  private searchSeq = 0;

  constructor(app: App, host: SearchHost) {
    super(app);
    this.host = host;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("gfs-modal");

    const inputWrap = contentEl.createDiv({ cls: "gfs-input-wrap" });
    this.inputEl = inputWrap.createEl("input", {
      cls: "gfs-input",
      attr: {
        type: "text",
        placeholder: "શોધો… Search Gujarati notes — spelling mistakes are OK",
        "aria-label": "Search Gujarati notes",
      },
    }) as HTMLInputElement;

    this.noteEl = contentEl.createDiv({ cls: "gfs-neutral-note" });
    this.noteEl.style.display = "none";

    this.resultsEl = contentEl.createDiv({ cls: "gfs-results" });
    this.renderStatus(
      this.host.isIndexReady()
        ? "Start typing to search. ↓ ↑ to move · Enter to open · Esc to close"
        : "Indexing your notes… one moment, then you can search.",
    );

    this.inputEl.addEventListener("input", () => {
      if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
      this.debounceTimer = window.setTimeout(() => this.runSearch(), 80);
    });
    this.inputEl.addEventListener("keydown", (ev) => this.onInputKeydown(ev));

    this.inputEl.focus();
  }

  onClose(): void {
    if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
    this.searchSeq++;
    this.contentEl.empty();
  }

  private onInputKeydown(ev: KeyboardEvent): void {
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      this.moveSelection(1);
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      this.moveSelection(-1);
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      const result = this.results[this.selectedIndex];
      if (result) {
        void this.host.openResult(result).then(() => this.close());
      }
    }
    // Escape is handled by Modal itself.
  }

  private moveSelection(delta: number): void {
    if (this.results.length === 0) return;
    this.selectedIndex = Math.min(
      this.results.length - 1,
      Math.max(0, this.selectedIndex + delta),
    );
    this.refreshSelection();
  }

  private refreshSelection(): void {
    const items = this.resultsEl.querySelectorAll(".gfs-result");
    items.forEach((el, i) => {
      const active = i === this.selectedIndex;
      el.classList.toggle("is-active", active);
      el.setAttr("aria-selected", active ? "true" : "false");
      if (active) el.scrollIntoView(SCROLL_INTO_VIEW_OPTIONS);
    });
  }

  private renderStatus(text: string): void {
    this.resultsEl.empty();
    this.resultsEl.createDiv({ cls: "gfs-status", text });
  }

  private runSearch(): void {
    const seq = ++this.searchSeq;
    const query = this.inputEl.value.trim();
    if (!query) {
      this.results = [];
      this.selectedIndex = 0;
      this.noteEl.style.display = "none";
      this.renderStatus(
        this.host.isIndexReady()
          ? "Start typing to search. ↓ ↑ to move · Enter to open · Esc to close"
          : "Indexing your notes… one moment, then you can search.",
      );
      return;
    }
    this.results = this.host.searchNotes(query);
    this.selectedIndex = 0;
    this.renderResults(seq);
  }

  private renderResults(seq: number): void {
    this.resultsEl.empty();

    const showNote =
      this.host.showSimilarSpellingsNote() &&
      this.results.length > 0 &&
      this.results.some((r) => r.matchedTerms.some((m) => !m.isOriginal));
    this.noteEl.style.display = showNote ? "" : "none";
    if (showNote) this.noteEl.setText(NEUTRAL_NOTE);

    if (this.results.length === 0) {
      this.renderStatus(
        this.host.isIndexReady()
          ? "કોઈ પરિણામ નથી · No notes match. Try fewer words, or rebuild the index in settings."
          : "Indexing your notes… one moment, then you can search.",
      );
      return;
    }

    this.results.forEach((result, i) => {
      const item = this.resultsEl.createDiv({
        cls: "gfs-result" + (i === this.selectedIndex ? " is-active" : ""),
        attr: { role: "option", "aria-selected": i === this.selectedIndex ? "true" : "false" },
      });
      const header = item.createDiv({ cls: "gfs-result-head" });
      header.createSpan({ cls: "gfs-result-title", text: result.title });
      header.createSpan({
        cls: "gfs-result-score",
        text: result.score.toFixed(2),
        attr: { title: "Match score" },
      });
      item.createDiv({ cls: "gfs-result-path", text: result.path });
      const snippetEl = item.createDiv({ cls: "gfs-result-snippet" });

      item.addEventListener("click", () => {
        void this.host.openResult(result).then(() => this.close());
      });
      item.addEventListener("mouseenter", () => {
        this.selectedIndex = i;
        this.refreshSelection();
      });

      // Snippets load async (they read the note); guard with the sequence
      // number so a slower earlier search cannot paint over a newer one.
      void this.host.resultSnippetLine(result).then((line) => {
        if (seq !== this.searchSeq || !snippetEl.isConnected) return;
        snippetEl.innerHTML = line ? highlightSnippet(line, result) : "";
      }).catch(() => undefined);
    });
  }
}
