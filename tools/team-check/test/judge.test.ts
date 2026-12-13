import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEvents, judgeDelegation } from "../src/judge.ts";

// Recorded from a real `claude -p --output-format stream-json` run where the
// main agent's allowlist is Agent(alpha): alpha succeeded, beta was blocked.
const recorded = parseEvents(
  readFileSync(new URL("./fixtures/alpha-ok-beta-blocked.jsonl", import.meta.url), "utf8"),
);

test("an expert on the allowlist that delegates successfully passes the allowed check", () => {
  const result = judgeDelegation(recorded, "alpha", "allowed");
  assert.equal(result.pass, true);
});

test("an expert off the allowlist that the harness rejects passes the blocked check", () => {
  const result = judgeDelegation(recorded, "beta", "blocked");
  assert.equal(result.pass, true);
});

test("an expert expected to be blocked but delegated successfully fails", () => {
  const result = judgeDelegation(recorded, "alpha", "blocked");
  assert.equal(result.pass, false);
});

test("a run where the main agent never attempted the delegation fails as inconclusive", () => {
  const noAttempt = parseEvents(
    [
      '{"type":"assistant","message":{"content":[{"type":"text","text":"beta is not available to me."}]}}',
      '{"type":"result","subtype":"success","num_turns":1}',
    ].join("\n"),
  );
  for (const expectation of ["allowed", "blocked"] as const) {
    const result = judgeDelegation(noAttempt, "beta", expectation);
    assert.equal(result.pass, false);
    assert.match(result.detail, /never attempted/);
  }
});

test("a blocked check reports the harness's rejection message", () => {
  const result = judgeDelegation(recorded, "beta", "blocked");
  assert.match(result.detail, /Agent type 'beta' not found/);
});

test("an allowed check reports the expert's own reply", () => {
  const result = judgeDelegation(recorded, "alpha", "allowed");
  assert.match(result.detail, /^delegated: alpha ok/);
});

test("only Agent tool calls count as delegation attempts", () => {
  const otherTool = parseEvents(
    [
      '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Read","input":{"subagent_type":"beta"}}]}}',
      '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":true,"content":"File not found"}]}}',
    ].join("\n"),
  );
  const result = judgeDelegation(otherTool, "beta", "blocked");
  assert.equal(result.pass, false);
  assert.match(result.detail, /never attempted/);
});

test("a run that used any model other than Haiku fails, even if the delegation succeeded", () => {
  const withSonnet = recorded.map((e) =>
    e.type === "result"
      ? { ...e, modelUsage: { "claude-haiku-5-5": {}, "claude-sonnet-5-5": {} } }
      : e,
  );
  const result = judgeDelegation(withSonnet, "alpha", "allowed");
  assert.equal(result.pass, false);
  assert.match(result.detail, /claude-sonnet-5-5/);
});
