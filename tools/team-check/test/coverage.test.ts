import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { judgeToolCoverage, parseEvents } from "../src/judge.ts";

const fixture = (name: string) =>
  parseEvents(readFileSync(new URL(`./fixtures/${name}.jsonl`, import.meta.url), "utf8"));

const baseline = fixture("baseline-no-agent");

test("fails and names every tool the main agent lost", () => {
  const r = judgeToolCoverage(baseline, fixture("agent-read-and-docs-only"));
  assert.equal(r.pass, false);
  for (const tool of ["Bash", "Edit", "Write", "Skill", "ToolSearch", "WebSearch", "Task"]) {
    assert.match(r.detail, new RegExp(`\\b${tool}\\b`));
  }
  assert.doesNotMatch(r.detail, /\bRead\b|mcp__claude_ai_Claude_Docs__batch/);
});

test("passes when the main agent keeps every baseline tool", () => {
  const r = judgeToolCoverage(baseline, baseline);
  assert.equal(r.pass, true);
  assert.match(r.detail, /34 baseline tools/);
});

test("fails as inconclusive when a run has no init event", () => {
  const r = judgeToolCoverage(baseline, []);
  assert.equal(r.pass, false);
  assert.match(r.detail, /inconclusive/);
});

test("blames a server that was not connected in the main run instead of the tool list", () => {
  const init = baseline.find((e) => e.subtype === "init")!;
  const notConnected = [{
    ...init,
    tools: (init.tools as string[]).filter((t) => !t.startsWith("mcp__claude_ai_Claude_Docs__")),
    mcp_servers: [{ name: "rea", status: "disabled" }, { name: "claude.ai Claude Docs", status: "pending" }],
  }];
  const r = judgeToolCoverage(baseline, notConnected);
  assert.equal(r.pass, false);
  assert.match(r.detail, /inconclusive: MCP server "claude.ai Claude Docs" was pending in the main agent run/);
  assert.doesNotMatch(r.detail, /missing/);
});
