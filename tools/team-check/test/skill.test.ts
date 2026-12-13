import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { judgeSkill, parseEvents } from "../src/judge.ts";

const fixture = (name: string) =>
  parseEvents(readFileSync(new URL(`./fixtures/${name}.jsonl`, import.meta.url), "utf8"));

test("passes when the skill launches", () => {
  const r = judgeSkill(fixture("skill-jev-effort-low-ok"), "jev-effort-low");
  assert.equal(r.pass, true, r.detail);
  assert.match(r.detail, /Launching skill: jev-effort-low/);
});

test("fails with the harness error when the skill cannot be loaded", () => {
  const r = judgeSkill(fixture("skill-unknown"), "no-such-skill-xyz");
  assert.equal(r.pass, false);
  assert.match(r.detail, /Unknown skill: no-such-skill-xyz/);
});

test("fails as inconclusive when Skill was never called (tool not listed)", () => {
  const r = judgeSkill(fixture("skill-tool-not-listed"), "jev-effort-low");
  assert.equal(r.pass, false);
  assert.match(r.detail, /inconclusive/);
});
