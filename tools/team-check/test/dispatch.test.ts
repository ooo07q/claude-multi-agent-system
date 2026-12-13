import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEvents, judgeDispatch } from "../src/judge.ts";

// Recorded from a real run without the dispatch rules: the project's team has
// web-expert, the injected jev line said "general-purpose, model haiku", and the
// main agent followed the line. The expert's own tool calls are in the stream too.
const toGeneralPurpose = parseEvents(
  readFileSync(new URL("./fixtures/dispatch-region-to-general-purpose.jsonl", import.meta.url), "utf8"),
);

test("work sent to general-purpose while a responsible expert exists fails", () => {
  const result = judgeDispatch(toGeneralPurpose, { delegateTo: "web-expert", model: "haiku" });
  assert.equal(result.pass, false);
  assert.match(result.detail, /general-purpose/);
});

function mainAgentDelegates(input: Record<string, string | undefined>) {
  return parseEvents(
    [
      JSON.stringify({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "t1", name: "Agent", input }] } }),
      JSON.stringify({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "done" }] } }),
      '{"type":"result","subtype":"success","num_turns":2}',
    ].join("\n"),
  );
}

test("work sent to the responsible expert with the suggested model passes", () => {
  const events = mainAgentDelegates({ subagent_type: "web-expert", model: "haiku", prompt: "…" });
  const result = judgeDispatch(events, { delegateTo: "web-expert", model: "haiku" });
  assert.equal(result.pass, true);
});

test("work sent to the responsible expert without the suggested model fails", () => {
  for (const input of [{ subagent_type: "web-expert", prompt: "…" }, { subagent_type: "web-expert", model: "sonnet", prompt: "…" }]) {
    const result = judgeDispatch(mainAgentDelegates(input), { delegateTo: "web-expert", model: "haiku" });
    assert.equal(result.pass, false);
    assert.match(result.detail, /model/);
  }
});

function mainAgentCalls(...tools: string[]) {
  return parseEvents(
    [
      ...tools.flatMap((name, i) => [
        JSON.stringify({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: `t${i}`, name, input: { file_path: "web/profile.tsx" } }] } }),
        JSON.stringify({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: `t${i}`, content: "…" }] } }),
      ]),
      '{"type":"result","subtype":"success","num_turns":2}',
    ].join("\n"),
  );
}

const mainAgentWorksAlone = () => mainAgentCalls("Read", "Write");

test("a request the main agent keeps when it should delegate fails", () => {
  const result = judgeDispatch(mainAgentWorksAlone(), { delegateTo: "web-expert", model: "haiku" });
  assert.equal(result.pass, false);
  assert.match(result.detail, /did not delegate/);
});

test("a sequential request the main agent does itself passes the keep check", () => {
  const result = judgeDispatch(mainAgentWorksAlone(), { delegateTo: null });
  assert.equal(result.pass, true);
});

test("a sequential request the main agent hands off fails the keep check", () => {
  const events = mainAgentDelegates({ subagent_type: "api-expert", prompt: "…" });
  const result = judgeDispatch(events, { delegateTo: null });
  assert.equal(result.pass, false);
  assert.match(result.detail, /api-expert/);
});

test("a run where the main agent neither delegated nor wrote anything fails the keep check", () => {
  const result = judgeDispatch(mainAgentCalls("Read"), { delegateTo: null });
  assert.equal(result.pass, false);
  assert.match(result.detail, /never wrote/);
});
