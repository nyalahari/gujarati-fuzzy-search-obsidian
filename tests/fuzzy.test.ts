import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  findCorrections,
  isAcceptableCorrection,
  substitutionCost,
  weightedEditDistance,
  type CandidateCorrection,
} from "../src/fuzzy";
import { VaultIndex } from "../src/index";

const approx = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} !== ${expected}`);

describe("weightedEditDistance (§6.3)", () => {
  it("is 0 for identical words", () => approx(weightedEditDistance("કેમ", "કેમ"), 0));

  it("short/long matra substitution costs 0.3", () => {
    approx(weightedEditDistance("દિન", "દીન"), 0.3);
    approx(weightedEditDistance("દુધ", "દૂધ"), 0.3);
  });

  it("sibilant and dental/retroflex substitutions cost 0.4", () => {
    approx(weightedEditDistance("સક્તિ", "શક્તિ"), 0.4);
    approx(weightedEditDistance("પાની", "પાણી"), 0.4);
    approx(weightedEditDistance("કમલ", "કમળ"), 0.4);
  });

  it("aspiration substitution costs 0.4", () => {
    approx(weightedEditDistance("ગર", "ઘર"), 0.4);
    approx(weightedEditDistance("બાર", "ભાર"), 0.4);
  });

  it("dropping a virama costs 0.4", () => {
    approx(weightedEditDistance("સવાગત", "સ્વાગત"), 0.4);
    approx(weightedEditDistance("પરકાશ", "પ્રકાશ"), 0.4);
    // પકાશ drops the whole conjunct ર્ (ra + virama): 1.0 + 0.4.
    approx(weightedEditDistance("પકાશ", "પ્રકાશ"), 1.4);
  });

  it("dropping an anusvara costs 0.3", () => {
    approx(weightedEditDistance("હુ", "હું"), 0.3);
    approx(weightedEditDistance("મદિર", "મંદિર"), 0.3);
    // મન્દિર writes the nasal as ન્ instead of ં: substitution 1.0 + virama drop 0.4.
    approx(weightedEditDistance("મન્દિર", "મંદિર"), 1.4);
  });

  it("any other substitution/insertion costs 1.0", () => {
    approx(substitutionCost("ે", "ા"), 1.0);
    approx(weightedEditDistance("ઘર", "ઘરા"), 1.0);
    approx(weightedEditDistance("ab", "ac"), 1.0);
  });

  it("adjacent transposition costs 1.0 (Damerau)", () => {
    approx(weightedEditDistance("ab", "ba"), 1.0);
  });
});

function buildIndex(): VaultIndex {
  const index = new VaultIndex({
    includeContent: true,
    includeHeadings: true,
    includeTags: true,
    includeFrontmatter: true,
    includeFileNames: true,
    excludedFolders: [],
  });
  const docs: Array<[string, string]> = [
    ["a.md", "દીન શાંતિ સ્વાગત"],
    ["b.md", "ફલ ફળ શક્તિ ઘર"],
    ["c.md", "દેન દુન પાણી"],
  ];
  for (const [path, content] of docs) index.addDocument({ path, mtime: 1, content });
  return index;
}

describe("findCorrections (§6.4 conservative acceptance)", () => {
  it("finds skeleton-equal corrections", () => {
    const index = buildIndex();
    const forms = findCorrections("દિન", index, { maxVariants: 3, maxWeightedDistance: 1.5 }).map(
      (c) => c.form,
    );
    assert.ok(forms.includes("દીન"), forms.join(","));
    const forms2 = findCorrections("સવાગત", index, {
      maxVariants: 3,
      maxWeightedDistance: 1.5,
    }).map((c) => c.form);
    assert.ok(forms2.includes("સ્વાગત"), forms2.join(","));
  });

  it("never expands a token that is already a valid vault word (rule 1)", () => {
    const index = buildIndex();
    // ફલ is a real word in the vault: it must never be "corrected" to ફળ.
    assert.deepEqual(
      findCorrections("ફલ", index, { maxVariants: 3, maxWeightedDistance: 1.5 }),
      [],
    );
    assert.deepEqual(
      findCorrections("દીન", index, { maxVariants: 3, maxWeightedDistance: 1.5 }),
      [],
    );
  });

  it("rejects candidates beyond the max weighted distance when skeletons differ", () => {
    const index = buildIndex();
    const forms = findCorrections("સવાગત", index, {
      maxVariants: 3,
      maxWeightedDistance: 0.2,
    }).map((c) => c.form);
    assert.deepEqual(forms, []);
  });

  it("caps variants at maxVariants, best candidate first", () => {
    const index = buildIndex();
    const results = findCorrections("દિન", index, {
      maxVariants: 1,
      maxWeightedDistance: 1.5,
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].form, "દીન");
    assert.ok(results[0].distance < 0.5);
    assert.equal(results[0].skeletonEqual, true);
  });

  it("applies the frequency rule when the original has a vault frequency", () => {
    const candidate: CandidateCorrection = {
      form: "દીન",
      distance: 0.3,
      skeletonEqual: true,
      frequency: 2,
      confidence: 1 / 1.3,
    };
    assert.equal(isAcceptableCorrection("દિન", 0, candidate, 1.5), true);
    assert.equal(isAcceptableCorrection("દિન", 5, candidate, 1.5), false); // needs >= 15
    assert.equal(isAcceptableCorrection("દિન", 5, { ...candidate, frequency: 15 }, 1.5), true);
  });
});
