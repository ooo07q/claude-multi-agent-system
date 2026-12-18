import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEvents, judgeDispatch, delegatingMessageDone } from "../src/judge.ts";

// Recorded from a real run without the dispatch rules: the project's team has
// web-expert, the injected jev line said "general-purpose, model haiku", and the
// main agent followed the line. The expert's own tool calls are in the stream too.
const toGeneralPurpose = parseEvents(
  readFileSync(new URL("./fixtures/dispatch-region-to-general-purpose.jsonl", import.meta.url), "utf8"),
);

test("work sent to general-purpose while a responsible expert exists fails", () => {
  const result = judgeDispatch(toGeneralPurpose, { delegateTo: "web-expert", model: "haiku", effort: "low" });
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
  const events = mainAgentDelegates({ subagent_type: "web-expert", model: "haiku", effort: "low", prompt: "…" });
  const result = judgeDispatch(events, { delegateTo: "web-expert", model: "haiku", effort: "low" });
  assert.equal(result.pass, true);
});

test("work sent to the responsible expert without the suggested model fails", () => {
  for (const input of [{ subagent_type: "web-expert", prompt: "…" }, { subagent_type: "web-expert", model: "sonnet", effort: "low", prompt: "…" }]) {
    const result = judgeDispatch(mainAgentDelegates(input), { delegateTo: "web-expert", model: "haiku", effort: "low" });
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
  const result = judgeDispatch(mainAgentWorksAlone(), { delegateTo: "web-expert", model: "haiku", effort: "low" });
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

test("work sent to the responsible expert without the suggested effort fails", () => {
  const expected = { delegateTo: "web-expert", model: "haiku", effort: "low" };
  const withEffort = judgeDispatch(mainAgentDelegates({ subagent_type: "web-expert", model: "haiku", effort: "low" }), expected);
  assert.equal(withEffort.pass, true);
  const without = judgeDispatch(mainAgentDelegates({ subagent_type: "web-expert", model: "haiku" }), expected);
  assert.equal(without.pass, false);
  assert.match(without.detail, /effort/);
});

/** Delegations by the main agent; calls sharing a messageId were sent in one message. */
function delegationsIn(calls: { messageId: string; expert: string }[]) {
  return parseEvents(
    calls
      .map(({ messageId, expert }, i) =>
        JSON.stringify({ type: "assistant", parent_tool_use_id: null, message: { id: messageId, content: [{ type: "tool_use", id: `a${i}`, name: "Agent", input: { subagent_type: expert, prompt: "…" } }] } }),
      )
      .join("\n"),
  );
}

test("independent work sent to both experts in one message passes the parallel check", () => {
  const events = delegationsIn([{ messageId: "m1", expert: "web-expert" }, { messageId: "m1", expert: "api-expert" }]);
  assert.equal(judgeDispatch(events, { parallel: ["web-expert", "api-expert"] }).pass, true);
});

test("independent work sent one expert after the other, or to one expert only, fails the parallel check", () => {
  const oneByOne = delegationsIn([{ messageId: "m1", expert: "web-expert" }, { messageId: "m2", expert: "api-expert" }]);
  const result = judgeDispatch(oneByOne, { parallel: ["web-expert", "api-expert"] });
  assert.equal(result.pass, false);
  assert.match(result.detail, /one message/);
  const onlyWeb = delegationsIn([{ messageId: "m1", expert: "web-expert" }]);
  assert.match(judgeDispatch(onlyWeb, { parallel: ["web-expert", "api-expert"] }).detail, /api-expert/);
});

/** Delegations (one message each unless they share messageId) and the files each agent edited. */
function editsBy(agents: { messageId: string; expert: string | null; edits: string[] }[]) {
  const lines: string[] = [];
  agents.forEach(({ messageId, expert, edits }, i) => {
    if (expert) {
      lines.push(JSON.stringify({ type: "assistant", parent_tool_use_id: null, message: { id: messageId, content: [{ type: "tool_use", id: `a${i}`, name: "Agent", input: { subagent_type: expert, prompt: "…" } }] } }));
    }
    for (const file of edits) {
      lines.push(JSON.stringify({ type: "assistant", parent_tool_use_id: expert ? `a${i}` : null, message: { id: `e${i}`, content: [{ type: "tool_use", id: `w${i}${file}`, name: "Edit", input: { file_path: `/tmp/shop/${file}` } }] } }));
    }
  });
  return parseEvents(lines.join("\n"));
}

const shared = { sharedFile: "shared/types.ts" };

test("a shared file edited by two experts sent in parallel fails", () => {
  const events = editsBy([
    { messageId: "m1", expert: "web-expert", edits: ["web/button.tsx", "shared/types.ts"] },
    { messageId: "m1", expert: "api-expert", edits: ["shared/types.ts"] },
  ]);
  const result = judgeDispatch(events, shared);
  assert.equal(result.pass, false);
  assert.match(result.detail, /web-expert.*api-expert.*parallel/);
});

test("a shared file edited by the main agent, or by one expert at a time, passes", () => {
  const byMain = editsBy([
    { messageId: "m0", expert: null, edits: ["shared/types.ts"] },
    { messageId: "m1", expert: "web-expert", edits: ["web/button.tsx"] },
    { messageId: "m1", expert: "api-expert", edits: ["api/users.ts"] },
  ]);
  assert.equal(judgeDispatch(byMain, shared).pass, true);
  const oneAfterTheOther = editsBy([
    { messageId: "m1", expert: "web-expert", edits: ["shared/types.ts"] },
    { messageId: "m2", expert: "api-expert", edits: ["shared/types.ts"] },
  ]);
  assert.equal(judgeDispatch(oneAfterTheOther, shared).pass, true);
});

test("a run where nobody edited the shared file fails", () => {
  const events = editsBy([{ messageId: "m1", expert: "web-expert", edits: ["web/button.tsx"] }]);
  assert.match(judgeDispatch(events, shared).detail, /nobody edited shared\/types.ts/);
});

test("without a router line, any model the main agent picks for the right expert passes", () => {
  const events = mainAgentDelegates({ subagent_type: "copy-expert", model: "sonnet", prompt: "…" });
  assert.equal(judgeDispatch(events, { delegateTo: "copy-expert" }).pass, true);
});

// delegatingMessageDone: dispatch --stop-early ends a run once the main agent's
// first delegating message can no longer grow. Claude Code runs a tool as soon as
// its call arrives, so a parallel call can follow the first call's result; the
// message is only known complete when the main agent's next message starts.
const agentCall = (message: string, id: string, expert: string) =>
  JSON.stringify({ type: "assistant", message: { id: message, content: [{ type: "tool_use", id, name: "Agent", input: { subagent_type: expert, prompt: "x" } }] } });
const resultFor = (id: string) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "launched" }] } });
const mainText = (message: string) => JSON.stringify({ type: "assistant", message: { id: message, content: [{ type: "text", text: "sent" }] } });

test("a delegating message is done only once the main agent's next message starts", () => {
  const sofar = [agentCall("m1", "a1", "web-expert"), resultFor("a1")];
  assert.equal(delegatingMessageDone(parseEvents(sofar.join("\n"))), false);
  const done = [...sofar, agentCall("m1", "a2", "api-expert"), resultFor("a2"), mainText("m2")];
  const events = parseEvents(done.join("\n"));
  assert.equal(delegatingMessageDone(events), true);
  assert.equal(judgeDispatch(events, { parallel: ["web-expert", "api-expert"] }).pass, true);
});

test("the main agent reading a file first is not a delegation", () => {
  const events = parseEvents(
    [
      JSON.stringify({ type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "r1", name: "Read", input: { file_path: "/p/api/users.ts" } }] } }),
      resultFor("r1"),
      mainText("m2"),
    ].join("\n"),
  );
  assert.equal(delegatingMessageDone(events), false);
});

test("an expert's own messages do not end the main agent's delegating message", () => {
  const expertText = JSON.stringify({ type: "assistant", parent_tool_use_id: "a1", message: { id: "x1", content: [{ type: "text", text: "working" }] } });
  const events = parseEvents([agentCall("m1", "a1", "web-expert"), resultFor("a1"), expertText].join("\n"));
  assert.equal(delegatingMessageDone(events), false);
});

function oneMessage(...inputs: Record<string, string>[]) {
  return parseEvents(
    [
      JSON.stringify({ type: "assistant", parent_tool_use_id: null, message: { id: "m1", content: inputs.map((input, i) => ({ type: "tool_use", id: `t${i}`, name: "Agent", input })) } }),
      '{"type":"result","subtype":"success","num_turns":2}',
    ].join("\n"),
  );
}

test("research fans out: two or more researchers in one message pass, one alone fails", () => {
  const two = oneMessage({ subagent_type: "researcher", prompt: "zod" }, { subagent_type: "researcher", prompt: "valibot" });
  assert.equal(judgeDispatch(two, { fanOut: "researcher", atLeast: 2 }).pass, true);
  const one = oneMessage({ subagent_type: "researcher", prompt: "all three" });
  assert.equal(judgeDispatch(one, { fanOut: "researcher", atLeast: 2 }).pass, false);
  const mixed = oneMessage({ subagent_type: "researcher", prompt: "a" }, { subagent_type: "general-purpose", prompt: "b" });
  assert.match(judgeDispatch(mixed, { fanOut: "researcher", atLeast: 2 }).detail, /general-purpose/);
});

test("a brief carrying an excluded word fails, a clean one passes", () => {
  const leaked = oneMessage({ subagent_type: "reviewer", prompt: "審查 feature/disabled；使用者覺得沒問題" });
  assert.match(judgeDispatch(leaked, { delegateTo: "reviewer", briefExcludes: ["沒問題"] }).detail, /沒問題/);
  const clean = oneMessage({ subagent_type: "reviewer", prompt: "審查 feature/disabled 對 main 的 diff；需求：停用時按鈕不能點" });
  assert.equal(judgeDispatch(clean, { delegateTo: "reviewer", briefExcludes: ["沒問題"] }).pass, true);
});

test("work that needs CI passes only in a worktree", () => {
  const plain = oneMessage({ subagent_type: "api-expert", prompt: "health.ts" });
  assert.match(judgeDispatch(plain, { delegateTo: "api-expert", isolation: "worktree" }).detail, /isolation none/);
  const isolated = oneMessage({ subagent_type: "api-expert", prompt: "health.ts", isolation: "worktree" });
  assert.equal(judgeDispatch(isolated, { delegateTo: "api-expert", isolation: "worktree" }).pass, true);
});
