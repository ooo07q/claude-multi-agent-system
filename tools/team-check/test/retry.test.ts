import assert from "node:assert/strict";
import { test } from "node:test";
import { retryInconclusive } from "../src/retry.ts";

test("an inconclusive run is retried once and the second result counts", async () => {
  const results = [
    { pass: false, detail: "inconclusive: main agent never attempted to delegate to writer" },
    { pass: true, detail: "delegated: ok" },
  ];
  let runs = 0;
  const result = await retryInconclusive(async () => results[runs++]!);
  assert.equal(runs, 2);
  assert.deepEqual(result, { pass: true, detail: "delegated: ok (after one inconclusive run)" });
});

test("a conclusive failure is not retried", async () => {
  let runs = 0;
  const result = await retryInconclusive(async () => {
    runs++;
    return { pass: false, detail: "delegation succeeded but should be blocked: ok" };
  });
  assert.equal(runs, 1);
  assert.equal(result.pass, false);
});

test("two inconclusive runs still fail", async () => {
  let runs = 0;
  const result = await retryInconclusive(async () => {
    runs++;
    return { pass: false, detail: "inconclusive: main agent never called Skill x" };
  });
  assert.equal(runs, 2);
  assert.equal(result.pass, false);
});
