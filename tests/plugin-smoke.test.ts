import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TFile } from "obsidian";
import GujaratiSearchPlugin from "../src/main";
import { FuzzySearchModal } from "../src/ui";

/**
 * Integration smoke test: constructs the real plugin against a fake
 * in-memory Obsidian app, runs onload (background indexing), then checks
 * search, snippet and open behaviour end to end.
 */

function fakeFile(path: string, mtime = 1): TFile {
  const f = new TFile();
  f.path = path;
  f.stat = { mtime, ctime: mtime, size: 0 };
  return f;
}

describe("plugin smoke test (stubbed Obsidian)", () => {
  it("indexes the fake vault on load and answers typo searches", async () => {
    // Obsidian provides `window`; Node does not.
    (globalThis as unknown as { window: unknown }).window = globalThis;

    const contents: Record<string, string> = {
      "notes/peace.md": "# શાંતિ\n\nદીન માણસ શાંતિથી જીવતો હતો.",
      "notes/water.md": "પાણી વિના જીવન અશક્ય છે.",
    };
    const files = Object.keys(contents).map((p) => fakeFile(p));
    const byPath = new Map(files.map((f) => [f.path, f]));
    const opened: string[] = [];

    const app = {
      vault: {
        getMarkdownFiles: () => files,
        cachedRead: async (f: TFile) => contents[f.path],
        getAbstractFileByPath: (p: string) => byPath.get(p) ?? null,
        on: () => ({}),
        adapter: {
          exists: async () => false,
          read: async () => "",
          write: async () => undefined,
        },
      },
      metadataCache: {
        getFileCache: () => null,
        on: () => ({}),
      },
      workspace: {
        getLeaf: () => ({
          openFile: async (f: TFile) => {
            opened.push(f.path);
          },
          view: null,
        }),
      },
    };

    const plugin = new GujaratiSearchPlugin(app as never, {
      id: "gujarati-fuzzy-search",
      dir: ".obsidian/plugins/gujarati-fuzzy-search",
    } as never);
    await plugin.onload();
    // onload schedules indexing with setTimeout(0); let it run.
    await new Promise((r) => setTimeout(r, 50));

    assert.equal(plugin.isIndexReady(), true);
    assert.ok(plugin.indexStats().notes >= 2);

    const results = plugin.searchNotes("દિન"); // typo for દીન
    assert.ok(results.length > 0, "typo search should find the દીન note");
    assert.equal(results[0].path, "notes/peace.md");

    const snippet = await plugin.resultSnippetLine(results[0]);
    assert.ok(snippet.includes("દીન"), `snippet should contain the in-note text, got: ${snippet}`);

    await plugin.openResult(results[0]);
    assert.deepEqual(opened, ["notes/peace.md"]);

    // The modal class can be constructed against the plugin host surface.
    const modal = new FuzzySearchModal(app as never, plugin);
    assert.ok(modal instanceof FuzzySearchModal);

    plugin.onunload();
  });
});
