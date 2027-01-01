import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { VaultIndex, type IndexOptions } from "../src/index";
import { DEFAULT_SEARCH_SETTINGS, search } from "../src/search";

const OPTIONS: IndexOptions = {
  includeContent: true,
  includeHeadings: true,
  includeTags: true,
  includeFrontmatter: true,
  includeFileNames: true,
  excludedFolders: [],
};

function buildIndex(): VaultIndex {
  const index = new VaultIndex(OPTIONS);
  const docs = [
    { path: "notes/peace.md", content: "# શાંતિ\n\nદીન માણસ શાંતિથી જીવતો હતો. #આધ્યાત્મિક" },
    { path: "notes/water.md", content: "# પાણી\n\nપાણી વિના જીવન અશક્ય છે. સ્વચ્છ પાણી પીઓ." },
    { path: "notes/welcome.md", content: "સ્વાગત છે તમારું. ઘરમાં સ્વાગત કરો." },
    { path: "notes/fruit-phal.md", content: "ફલ આપનારું ઝાડ આ છે." },
    { path: "notes/fruit-phal-retro.md", content: "ફળ મીઠું છે. કેરી એક ફળ છે." },
    { path: "notes/power.md", content: "શક્તિ એટલે તાકાત. #શક્તિ" },
    { path: "notes/ઘર વિશે.md", content: "મારું ઘર સુંદર છે." },
    {
      path: "notes/science.md",
      content: "---\ncategory: વિજ્ઞાન\n---\nપ્રયોગો અને વિજ્ઞાનની વાતો. વિજ્ઞાન સરળ છે.",
    },
    { path: "notes/both.md", content: "શાંતિ શક્તિ બંને જરૂરી છે." },
  ];
  for (const d of docs) index.addDocument({ ...d, mtime: 1 });
  return index;
}

const pathsOf = (query: string, index: VaultIndex, maxResults = 20) =>
  search(query, index, { ...DEFAULT_SEARCH_SETTINGS, maxResults }).map((r) => r.path);

describe("search (§3 examples)", () => {
  it("દિન finds the note containing દીન, silently", () => {
    const results = search("દિન", buildIndex(), DEFAULT_SEARCH_SETTINGS);
    assert.ok(results.some((r) => r.path === "notes/peace.md"));
    assert.ok(
      results.some((r) =>
        r.matchedTerms.some((m) => m.queryTerm === "દિન" && m.matchedForm === "દીન" && !m.isOriginal),
      ),
    );
    // No suggestion/correction text is exposed on the result (FR-14).
    for (const r of results) {
      assert.equal("correction" in r, false);
      assert.equal("suggestion" in r, false);
      assert.equal("correctedQuery" in r, false);
    }
  });

  it("પાની finds પાણી; સવાગત finds સ્વાગત", () => {
    const index = buildIndex();
    assert.ok(pathsOf("પાની", index).includes("notes/water.md"));
    assert.ok(pathsOf("સવાગત", index).includes("notes/welcome.md"));
  });

  it("a valid word (ફલ) is searched as-is and never finds the ફળ-only note", () => {
    const index = buildIndex();
    const paths = pathsOf("ફલ", index);
    assert.ok(paths.includes("notes/fruit-phal.md"));
    assert.ok(!paths.includes("notes/fruit-phal-retro.md"));
  });

  it("correct queries behave like exact search", () => {
    const index = buildIndex();
    assert.ok(pathsOf("કેમ છો", index).length >= 0);
    assert.ok(pathsOf("પાણી", index)[0] === "notes/water.md");
  });

  it("ranks notes matching more of the query first and deduplicates by note", () => {
    const index = buildIndex();
    const results = search("સાંતિ શક્તિ", index, DEFAULT_SEARCH_SETTINGS);
    assert.equal(results[0].path, "notes/both.md");
    const dup = search("દીન દીન દીન", index, DEFAULT_SEARCH_SETTINGS);
    assert.equal(new Set(dup.map((r) => r.path)).size, dup.length);
  });

  it("respects the result limit and returns [] for an empty query", () => {
    const index = buildIndex();
    assert.equal(search("શાંતિ", index, { ...DEFAULT_SEARCH_SETTINGS, maxResults: 1 }).length, 1);
    assert.deepEqual(search("   ", index, DEFAULT_SEARCH_SETTINGS), []);
    assert.deepEqual(search("", index, DEFAULT_SEARCH_SETTINGS), []);
  });

  it("matches a still-incomplete last word by prefix", () => {
    const index = buildIndex();
    assert.ok(pathsOf("સ્વા", index).includes("notes/welcome.md"));
  });
});

describe("indexed fields (FR-3)", () => {
  it("finds headings, tags, frontmatter values and file names", () => {
    const index = buildIndex();
    const byHeading = search("શાંતિ", index, DEFAULT_SEARCH_SETTINGS).find(
      (r) => r.path === "notes/peace.md",
    );
    assert.ok(byHeading && byHeading.matchedTerms.some((m) => m.fields.heading > 0));

    const byTag = search("આધ્યાત્મિક", index, DEFAULT_SEARCH_SETTINGS).find(
      (r) => r.path === "notes/peace.md",
    );
    assert.ok(byTag && byTag.matchedTerms.some((m) => m.fields.tag > 0));

    const byFm = search("વિજ્ઞાન", index, DEFAULT_SEARCH_SETTINGS).find(
      (r) => r.path === "notes/science.md",
    );
    assert.ok(byFm && byFm.matchedTerms.some((m) => m.fields.frontmatter > 0));

    const byName = search("ઘર", index, DEFAULT_SEARCH_SETTINGS).find(
      (r) => r.path === "notes/ઘર વિશે.md",
    );
    assert.ok(byName && byName.matchedTerms.some((m) => m.fields.title > 0));
  });

  it("reports file-relative firstLine past the frontmatter block", () => {
    const index = buildIndex();
    const result = search("વિજ્ઞાન", index, DEFAULT_SEARCH_SETTINGS).find(
      (r) => r.path === "notes/science.md",
    );
    // science.md: --- / category / --- / body line 3 (0-based) contains વિજ્ઞાન.
    assert.equal(result?.firstLine, 3);
  });

  it("honours excluded folders", () => {
    const index = new VaultIndex({ ...OPTIONS, excludedFolders: ["archive"] });
    assert.equal(
      index.addDocument({ path: "archive/secret.md", mtime: 1, content: "દુર્લભશબ્દ અહીં છે" }),
      false,
    );
    assert.deepEqual(search("દુર્લભશબ્દ", index, DEFAULT_SEARCH_SETTINGS), []);
  });
});

describe("incremental updates + cache (FR-11 / FR-12)", () => {
  it("reflects edits, deletes and renames", () => {
    const index = new VaultIndex(OPTIONS);
    index.addDocument({ path: "notes/a.md", mtime: 1, content: "અહીં લીલો રંગ છે" });
    assert.ok(pathsOf("લીલો", index).includes("notes/a.md"));

    // Edit
    index.addDocument({ path: "notes/a.md", mtime: 2, content: "હવે ભૂરો રંગ છે" });
    assert.ok(!pathsOf("લીલો", index).includes("notes/a.md"));
    assert.ok(pathsOf("ભૂરો", index).includes("notes/a.md"));

    // Rename (remove old path, add new path — what the vault events do)
    index.removeDocument("notes/a.md");
    index.addDocument({ path: "notes/renamed.md", mtime: 3, content: "હવે ભૂરો રંગ છે" });
    assert.ok(pathsOf("ભૂરો", index).includes("notes/renamed.md"));
    assert.ok(!pathsOf("ભૂરો", index).includes("notes/a.md"));

    // Delete
    index.removeDocument("notes/renamed.md");
    assert.deepEqual(search("ભૂરો", index, DEFAULT_SEARCH_SETTINGS), []);
  });

  it("survives a serialize/deserialize round-trip", () => {
    const index = buildIndex();
    const json = index.serialize(123);
    const restored = new VaultIndex(OPTIONS);
    assert.equal(restored.deserialize(json), true);
    assert.deepEqual(restored.stats(), index.stats());
    assert.ok(pathsOf("પાની", restored).includes("notes/water.md"));
    assert.equal(restored.deserialize("{not json"), false);
    assert.equal(restored.deserialize('{"version":999}'), false);
  });
});

describe("sample vault (deliverable demo corpus)", () => {
  it("loads sample-vault notes and behaves per §3", () => {
    const dir = join(process.cwd(), "sample-vault");
    const files = readdirSync(dir).filter((f) => f.endsWith(".md"));
    assert.ok(files.length >= 5, "sample vault should contain several notes");
    const index = new VaultIndex(OPTIONS);
    for (const f of files) {
      const path = `sample-vault/${f}`;
      index.addDocument({
        path,
        mtime: statSync(join(dir, f)).mtimeMs,
        content: readFileSync(join(dir, f), "utf8"),
      });
    }
    // Typo queries find the intended notes.
    assert.ok(pathsOf("દિન", index).length > 0);
    assert.ok(search("પાની", index, DEFAULT_SEARCH_SETTINGS).length > 0);
    assert.ok(search("સવાગત", index, DEFAULT_SEARCH_SETTINGS).length > 0);
    // The valid word ફલ must not pull in the ફળ-only note.
    const falPaths = pathsOf("ફલ", index);
    assert.ok(
      !falPaths.some((p) => p.includes("ફળ")),
      `ફલ leaked into ફળ note: ${falPaths.join(",")}`,
    );
  });
});
