import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateTypoPairs, seededRng, singleErrors } from "../scripts/typo-generator";

const has = (word: string, typo: string, cls?: string) =>
  singleErrors(word).some((e) => e.typo === typo && (cls === undefined || e.errorClass === cls));

describe("singleErrors (§7 error classes)", () => {
  it("class 1: matra length", () => {
    assert.ok(has("દીન", "દિન", "matra"));
    assert.ok(has("મીઠું", "મિઠું", "matra"));
    assert.ok(has("દૂધ", "દુધ", "matra"));
  });

  it("class 2: sibilant swap", () => {
    assert.ok(has("સપનું", "શપનું", "sibilant"));
    assert.ok(has("શિક્ષક", "સિક્ષક", "sibilant"));
  });

  it("class 3: dental↔retroflex", () => {
    assert.ok(has("પાણી", "પાની", "dental-retroflex"));
    assert.ok(has("વાણી", "વાની", "dental-retroflex"));
    assert.ok(has("કમળ", "કમલ", "dental-retroflex"));
  });

  it("class 4: aspiration swap", () => {
    assert.ok(has("ઘર", "ગર", "aspiration"));
    assert.ok(has("ફૂલ", "પૂલ", "aspiration"));
    assert.ok(has("છોકરો", "ચોકરો", "aspiration"));
  });

  it("class 5: dropped/added anusvara", () => {
    assert.ok(has("હું", "હુ", "anusvara"));
    assert.ok(has("મંદિર", "મન્દિર", "anusvara") || has("મંદિર", "મદિર", "anusvara"));
  });

  it("class 6: dropped virama in conjuncts", () => {
    assert.ok(has("સ્વાગત", "સવાગત", "virama"));
    assert.ok(has("પ્રકાશ", "પરકાશ", "virama"));
    assert.ok(singleErrors("વૃક્ષ").some((e) => e.errorClass === "virama"));
  });

  it("class 7: extra/missing inherent vowel length", () => {
    assert.ok(has("ઘર", "ઘરા", "vowel-length"));
    assert.ok(has("કામ", "કામા", "vowel-length"));
  });
});

describe("generateTypoPairs", () => {
  const vocab = ["દીન", "શક્તિ", "પાણી", "સ્વાગત", "ઘર", "મંદિર", "પ્રકાશ", "ફળ", "ફલ"];

  it("produces deterministic, non-colliding pairs", () => {
    const a = generateTypoPairs(vocab, { seed: 7, count: 60 });
    const b = generateTypoPairs(vocab, { seed: 7, count: 60 });
    assert.deepEqual(a.pairs, b.pairs);
    assert.ok(a.pairs.length > 0);
    for (const p of a.pairs) {
      assert.ok(vocab.includes(p.correct));
      assert.notEqual(p.typo, p.correct);
      assert.ok(!vocab.includes(p.typo), `typo ${p.typo} collides with a real word`);
    }
  });

  it("seededRng is reproducible", () => {
    const r1 = seededRng(42);
    const r2 = seededRng(42);
    assert.deepEqual([r1(), r1(), r1()], [r2(), r2(), r2()]);
  });
});
