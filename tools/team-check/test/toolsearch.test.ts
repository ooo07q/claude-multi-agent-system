import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { heldServerPrefixes, judgeToolSearch, parseEvents } from "../src/judge.ts";

const fixture = (name: string) =>
  parseEvents(readFileSync(new URL(`./fixtures/${name}.jsonl`, import.meta.url), "utf8"));

test("passes when ToolSearch loads every hidden tool asked for", () => {
  const r = judgeToolSearch(fixture("toolsearch-loads-workflow-listagents"), ["Workflow", "ListAgents"]);
  assert.equal(r.pass, true, r.detail);
});

test("fails and names the hidden tools ToolSearch did not load", () => {
  const r = judgeToolSearch(fixture("toolsearch-loads-workflow-listagents"), ["Workflow", "ScheduleWakeup"]);
  assert.equal(r.pass, false);
  assert.match(r.detail, /ScheduleWakeup/);
  assert.doesNotMatch(r.detail, /Workflow/);
});

test("a server prefix passes when ToolSearch loads any tool of that held server", () => {
  const r = judgeToolSearch(fixture("toolsearch-loads-rea"), ["mcp__rea__"]);
  assert.equal(r.pass, true, r.detail);
});

test("fails as inconclusive when ToolSearch was never called", () => {
  // Recorded with tools: Read, ToolSearch: nothing hidden is reachable, so the model gets no ToolSearch.
  const r = judgeToolSearch(fixture("toolsearch-tools-not-listed"), ["Workflow"]);
  assert.equal(r.pass, false);
  assert.match(r.detail, /inconclusive/);
});

test("held servers map to the tool-name prefix Claude Code gives their tools", () => {
  const init = { type: "system", subtype: "init", tools: [], mcp_servers: [
    { name: "rea", status: "disabled" },
    { name: "claude.ai Claude Docs", status: "disabled" },
    { name: "live", status: "connected" },
  ] };
  assert.deepEqual(heldServerPrefixes([init]), ["mcp__rea__", "mcp__claude_ai_Claude_Docs__"]);
});
