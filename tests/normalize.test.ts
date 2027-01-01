import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeText, skeletonOf, tokenize } from "../src/normalize";

describe("normalizeText", () => {
  it("unifies Gujarati digits with ASCII digits", () => {
    assert.equal(normalizeText("૧૨૩"), "123");
    assert.equal(normalizeText("સને ૨૦૨૪"), "સને 2024");
  });

  it("unifies danda with |", () => {
    assert.equal(normalizeText("વાક્ય।"), "વાક્ય|");
    assert.equal(normalizeText("અંત॥"), "અંત|");
  });

  it("removes ZWJ/ZWNJ so conjuncts compare equal", () => {
    assert.equal(normalizeText("સ્વા\u200Dગત"), "સ્વાગત");
    assert.equal(normalizeText("ક\u200C્ષમા"), "ક્ષમા");
  });

  it("folds nukta", () => {
    assert.equal(normalizeText("ફ\u0ABC"), "ફ");
  });

  it("preserves matra and letter distinctions (those fold only in the skeleton)", () => {
    assert.notEqual(normalizeText("દિન"), normalizeText("દીન"));
    assert.notEqual(normalizeText("પાની"), normalizeText("પાણી"));
  });
});

describe("skeletonOf", () => {
  it("folds short/long matras", () => {
    assert.equal(skeletonOf("દિન"), skeletonOf("દીન"));
    assert.equal(skeletonOf("મિઠું"), skeletonOf("મીઠું"));
    assert.equal(skeletonOf("હેયું"), skeletonOf("હૈયું"));
    assert.equal(skeletonOf("ગોરવ"), skeletonOf("ગૌરવ"));
  });

  it("folds sibilants સ/શ/ષ", () => {
    assert.equal(skeletonOf("સક્તિ"), skeletonOf("શક્તિ"));
    assert.equal(skeletonOf("વિશેશ"), skeletonOf("વિશેષ"));
  });

  it("folds dental/retroflex pairs", () => {
    assert.equal(skeletonOf("પાની"), skeletonOf("પાણી"));
    assert.equal(skeletonOf("કમલ"), skeletonOf("કમળ"));
  });

  it("folds aspiration pairs", () => {
    assert.equal(skeletonOf("ગર"), skeletonOf("ઘર"));
    assert.equal(skeletonOf("પૂલ"), skeletonOf("ફૂલ"));
  });

  it("folds anusvara/chandrabindu to ~ and keeps virama", () => {
    assert.ok(skeletonOf("મંદિર").includes("~"));
    assert.ok(skeletonOf("સ્વાગત").includes("\u0ACD"));
    assert.notEqual(skeletonOf("સ્વાગત"), skeletonOf("સવાગત"));
  });
});

describe("tokenize", () => {
  it("keeps Gujarati words intact including combining marks", () => {
    assert.deepEqual(tokenize("સ્વાગત કેમ છો"), ["સ્વાગત", "કેમ", "છો"]);
  });

  it("splits on punctuation and danda", () => {
    assert.deepEqual(tokenize("પાણી પીઓ। મિત્રો!"), ["પાણી", "પીઓ", "મિત્રો"]);
  });
});
