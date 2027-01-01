# Gujarati Fuzzy Search for Obsidian

**ગુજરાતીમાં જોડણીની ભૂલ હોય તો પણ તમારી નોંધ શોધો — Typo-tolerant Gujarati search for Obsidian.**

Type a Gujarati word with a spelling mistake, and this plugin still finds the right notes — for example, typing **દિન** finds notes containing **દીન**, and typing **પાની** finds notes containing **પાણી**.

Important: the plugin **never shows you a corrected spelling**. There is no "did you mean…?" line, ever. You simply see a list of notes, exactly like normal search — the smarter matching happens silently behind the scenes.

Everything runs **inside Obsidian on your own computer**. No internet, no account, no API key, nothing is uploaded anywhere.

---

## Install (copy one folder — no build step)

You need three files: `manifest.json`, `main.js` and `styles.css`. They are already built in this repository.

1. Open your vault folder on your computer (the folder containing your notes).
2. Inside it, open (or create) `.obsidian/plugins/`.
3. Copy this whole plugin folder into it, so the path looks like:

   ```
   YourVault/
     .obsidian/
       plugins/
         gujarati-fuzzy-search/
           manifest.json
           main.js
           styles.css
   ```
   ⚠️ Make sure those three files are **directly inside** `gujarati-fuzzy-search/`. If there is an extra folder inside a folder (`gujarati-fuzzy-search/gujarati-fuzzy-search/manifest.json`), Obsidian will not see the plugin — move the files up one level.
4. In Obsidian, go to **Settings → Community plugins**. If plugins are turned off, switch off "Restricted mode" first, then enable **Gujarati Fuzzy Search**.
5. The first time, the plugin indexes your notes. This takes a few seconds in a large vault; a small message in the status bar (bottom of the window) shows progress. After that, the index updates itself whenever you edit, create, rename or delete a note.

That's it. No account, no setup wizard.

## Use

- Press **`Ctrl+Shift+F`** (Windows/Linux) or **`Cmd+Shift+F`** (Mac), or click the 🔍 ribbon icon, or open the Command Palette (`Ctrl/Cmd+P`) and choose **"Search Gujarati notes (typo-tolerant)"**.
- Start typing your Gujarati word or words. Results appear live: note title, folder path, a snippet with your matching word highlighted, and a match score.
- **`↑` / `↓`** move through results, **`Enter`** opens the note (at the matching line), **`Esc`** closes. Mouse click works too.

### Try these (with the sample vault below)

| You type | Notes containing this will be found |
|---|---|
| દિન | દીન |
| પાની | પાણી |
| સવાગત | સ્વાગત |
| સાંતિ શક્તિ | શાંતિ શક્તિ |
| કેમ છો | કેમ છો (correct spelling — searched exactly as typed) |

One deliberate rule: if you type a word that **already exists in your notes**, it is searched exactly and never "corrected" into a different word. For example, **ફલ** is a real word, so it will never silently turn into **ફળ**. This protects you from wrong "fixes".

## Sample vault (try it in 1 minute)

The `sample-vault/` folder in this repository is a tiny ready-made vault with Gujarati notes.

1. In Obsidian: **Open folder as vault** → choose `sample-vault/`.
2. Trust the author when asked, then enable this plugin if Obsidian asks (copy the plugin folder into `sample-vault/.obsidian/plugins/` as above, or simply open your main vault's plugin folder the same way).
3. Press `Ctrl/Cmd+Shift+F` and try the examples in the table above.

## Settings (optional)

Open **Settings → Gujarati Fuzzy Search** if you want to adjust anything. Defaults are good for most people:

- **Maximum spelling variants / distance** — how adventurous the silent matching is. Lower = stricter.
- **Maximum results** — how many notes are shown (default 20).
- **“Similar spellings included” note** — off by default. If on, results show one neutral line ("સરખી જોડણીના પરિણામો સામેલ છે"). It never reveals any particular spelling.
- **Excluded folders** — folders (one per line) whose notes are not indexed, e.g. `Archive`.
- **What to index** — note text, headings, tags, frontmatter values and file names can each be turned on/off. All on is recommended.
- **Rebuild index** — re-reads every note. Use this if something looks wrong. You can also delete the file `index-cache.json` inside the plugin folder; it will be recreated.

## Troubleshooting

| Problem | What to try |
|---|---|
| Plugin not listed after copying | Check the three files are directly inside `.obsidian/plugins/gujarati-fuzzy-search/` (no extra nested folder), then restart Obsidian or toggle the plugin off/on. |
| `Ctrl/Cmd+Shift+F` does nothing | Another plugin or Obsidian itself may use that shortcut. Change it in **Settings → Hotkeys** → search "Gujarati" → assign your own keys. You can always use the Command Palette or the 🔍 icon. |
| No results for a word you know is in a note | Wait a few seconds after editing (the index updates automatically), check the folder is not in **Excluded folders**, then press **Rebuild index** in settings. |
| A newly created note is not found yet | Give it a moment — indexing is debounced. Reopening Obsidian also catches everything up. |
| Results look "too clever" / wrong notes appear | Lower **Maximum spelling distance** in settings, or rebuild the index. Correctly spelled words are never changed, so first check the word really is spelled as you think. |
| Very large vault feels slow | Exclude folders you don't need to search (patterns, archives, attachments). The index cache lives in the plugin folder (`index-cache.json`). |

## Privacy & offline

- No network requests, no telemetry, no external services — ever. The code contains no HTTP calls.
- Your notes and the search index stay in your vault / plugin folder on your device.

## Limitations (v1)

- Gujarati script only. Romanised Gujarati ("Gujlish", e.g. `kem cho`) and other languages are not handled.
- Matching is word-based: type whole words (a half-typed last word does work by prefix while you type).
- Real-word mistakes are **not** changed: if your typo is itself a real Gujarati word (ફલ for ફળ, બાર for ભાર…), it is searched as-is. This is intentional and conservative.

## For developers

```bash
npm install
npm run build     # bundles src/ → main.js (the file Obsidian loads)
npm run dev       # same, with watch rebuilds
npm test          # unit tests: normalization, weighted distance, acceptance rules, search, typo generator
npm run eval      # synthetic evaluation → EVALUATION.md (2,000 typo pairs)
npm run benchmark # 10,000-note synthetic vault: build time + query latency
npm run typecheck
```

### How it works (one paragraph)

Query and notes are normalised (Unicode NFC, invisible ZWJ/ZWNJ removed, nukta folded, danda unified, Gujarati digits → ASCII). A "skeleton key" folds confusable Gujarati letters (િ/ી, સ/શ/ષ, ન/ણ, aspiration pairs…). When a query word is **not** already in your vault, candidates are gathered from the same-skeleton bucket and a delete-index, reranked with a Gujarati-weighted edit distance (matra swaps 0.3, sibilant/dental/aspiration/virama 0.4, others 1.0), and only high-confidence forms (skeleton equal or distance ≤ 1.5, at most 3) are searched — silently. All matches merge into one ranked, de-duplicated list: original spellings first. See `src/normalize.ts`, `src/fuzzy.ts`, `src/index.ts`, `src/search.ts`.

### Measured quality (synthetic, reproducible — see `EVALUATION.md`)

- **Recall@5: 98.35%** on 2,000 generated typos (statement of the primary metric: recall); single-error typos 99.92%.
- **False-fix rate: 0.00%** — correct words are never expanded, by construction.
- **Speed:** 10,000-note synthetic vault (1.26M tokens) indexes in ~1.6 s; queries average ~1 ms. Machine-dependent — run `npm run benchmark` yourself.

### Project layout

```
manifest.json / main.js / styles.css   ← the installable plugin (copy these)
src/                                    ← TypeScript source
  main.ts        plugin class, commands/hotkey, vault events, cache
  index.ts       indexer + inverted index (content/headings/tags/frontmatter/names)
  normalize.ts   Gujarati normalization + skeleton map
  fuzzy.ts       weighted Damerau–Levenshtein + conservative acceptance
  search.ts      expansion, merge/dedupe, ranking
  ui.ts          search modal (results only — no suggestions, ever)
  settings.ts    settings tab
sample-vault/                           ← demo vault of Gujarati notes
scripts/                               ← evaluation, typo generator, benchmark
tests/                                 ← unit tests
EVALUATION.md                           ← generated evaluation report
```

## License

MIT — free to use, modify and share.
