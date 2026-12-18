/**
 * Tests for the evaluation harness support code (eval/lib, eval/kawarith).
 *
 * These guard the parts that could silently corrupt a reported result: the
 * metric arithmetic, the "negatives must be counted" dataset rule, the baseline
 * being a genuine substring matcher, and the hydrator contract that lets real
 * Kawarith text be plugged in without touching any caller.
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { analyzeBaseline } from "../eval/lib/baseline";
import { loadDataset } from "../eval/lib/dataset";
import { cohenKappa, emptyCounts, macroF1, score } from "../eval/lib/metrics";
import { fileHydrator, unavailableHydrator, xApiHydrator } from "../eval/kawarith/hydrate";

const tmp = (name: string, body: string) => {
  const dir = mkdtempSync(join(tmpdir(), "sahm-eval-"));
  const path = join(dir, name);
  writeFileSync(path, body, "utf8");
  return path;
};

describe("eval metrics", () => {
  it("precision, recall and F1 follow the standard definitions", () => {
    const s = score({ tp: 8, fp: 2, fn: 4, tn: 50 });
    assert.equal(s.precision, 0.8);
    assert.ok(Math.abs(s.recall - 2 / 3) < 1e-9);
    assert.ok(Math.abs(s.f1 - 0.72727272) < 1e-6);
  });

  it("a category with no predictions and no gold scores zero rather than dividing by zero", () => {
    const s = score(emptyCounts());
    assert.deepEqual(s, { precision: 0, recall: 0, f1: 0 });
  });

  it("macro-F1 excludes categories the dataset never exercises", () => {
    // Second category has zero support and must not drag the mean toward zero.
    const m = macroF1([
      { tp: 1, fp: 0, fn: 0, tn: 0 },
      { tp: 0, fp: 3, fn: 0, tn: 0 },
    ]);
    assert.equal(m.categories, 1);
    assert.equal(m.value, 1);
  });

  it("macro-F1 is n/a when nothing has support", () => {
    assert.ok(Number.isNaN(macroF1([emptyCounts()]).value));
  });

  it("Cohen's kappa is 0 at chance, 1 at perfect agreement", () => {
    assert.equal(cohenKappa(10, 0, 0, 10), 1);
    // 25/25/25/25 is exactly chance agreement for two annotators saying yes half the time.
    assert.equal(cohenKappa(25, 25, 25, 25), 0);
    assert.ok(cohenKappa(20, 5, 5, 20) > 0);
  });
});

describe("eval dataset loading", () => {
  const map = tmp("map.json", JSON.stringify({ flooding: "flooding", none: "none" }));

  it('counts an explicit "none" row as a true negative instead of skipping it', () => {
    const data = tmp(
      "d.jsonl",
      [
        JSON.stringify({ id: "a", text: "فيضان", labels: ["flooding"] }),
        JSON.stringify({ id: "b", text: "مرحبا", labels: ["none"] }),
      ].join("\n"),
    );
    const { rows, skipped } = loadDataset(data, map);
    assert.equal(skipped, 0);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].gold.size, 0);
  });

  it("skips and reports a row whose labels are all unmapped, never silently scoring it", () => {
    const data = tmp("d.jsonl", JSON.stringify({ id: "a", text: "x", labels: ["opinions_and_criticism"] }));
    const { rows, skipped, skippedLabels } = loadDataset(data, map);
    assert.equal(rows.length, 0);
    assert.equal(skipped, 1);
    assert.equal(skippedLabels.get("opinions_and_criticism"), 1);
  });

  it("treats missing text as empty rather than throwing, so un-hydrated rows load", () => {
    const data = tmp("d.jsonl", JSON.stringify({ id: "a", text: null, labels: ["flooding"] }));
    const { rows } = loadDataset(data, map);
    assert.equal(rows[0].text, "");
  });

  it("rejects a label map pointing at a category that does not exist", () => {
    const bad = tmp("bad.json", JSON.stringify({ flooding: "tsunami" }));
    const data = tmp("d.jsonl", JSON.stringify({ id: "a", text: "x", labels: ["flooding"] }));
    assert.throws(() => loadDataset(data, bad), /unknown signal "tsunami"/);
  });
});

describe("eval baseline", () => {
  it("matches raw substrings, including inside unrelated words", () => {
    // "نارنج" (bitter orange) contains "نار" — the false positive the real module avoids.
    assert.deepEqual(analyzeBaseline("نارنج وليمون").signals, ["fire"]);
  });

  it("misses spelling variants that normalisation would fold together", () => {
    assert.deepEqual(analyzeBaseline("إصابة في الرأس").signals, ["injury"]);
    assert.deepEqual(analyzeBaseline("اصابة في الراس").signals, []);
  });

  it("empty and null text give no signal and never throw", () => {
    assert.deepEqual(analyzeBaseline("").signals, []);
    assert.deepEqual(analyzeBaseline(null).signals, []);
    assert.deepEqual(analyzeBaseline(undefined).signals, []);
  });
});

describe("kawarith hydrators", () => {
  it("the default resolves nothing, so a run without credentials cannot fabricate text", async () => {
    const out = await unavailableHydrator.hydrate(["1", "2"]);
    assert.equal(out.size, 0);
  });

  it("the file hydrator returns only requested ids that actually have text", async () => {
    const path = tmp(
      "h.jsonl",
      [
        JSON.stringify({ id: "1", text: "فيضان في الحي" }),
        JSON.stringify({ id: "2", text: "   " }),
        JSON.stringify({ id: "3", text: "حريق" }),
      ].join("\n"),
    );
    const out = await fileHydrator(path).hydrate(["1", "2"]);
    assert.deepEqual([...out.entries()], [["1", "فيضان في الحي"]]);
  });

  it("the X API hydrator batches at 100 ids and keeps unresolved ids absent", async () => {
    const requested: string[][] = [];
    const stub: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const ids = url.searchParams.get("ids")!.split(",");
      requested.push(ids);
      // Mimic the API omitting deleted tweets: only echo back every other id.
      const data = ids.filter((_, i) => i % 2 === 0).map((id) => ({ id, text: `tweet ${id}` }));
      return new Response(JSON.stringify({ data }), { status: 200 });
    };

    const ids = Array.from({ length: 250 }, (_, i) => String(i));
    const out = await xApiHydrator("token", stub).hydrate(ids);

    assert.deepEqual(requested.map((b) => b.length), [100, 100, 50]);
    assert.equal(out.size, 125);
    assert.equal(out.get("0"), "tweet 0");
    assert.ok(!out.has("1"));
  });

  it("the X API hydrator surfaces an auth failure instead of returning empty text", async () => {
    const stub: typeof fetch = async () => new Response("Unauthorized", { status: 401 });
    await assert.rejects(() => xApiHydrator("bad", stub).hydrate(["1"]), /X API 401/);
  });
});
