import { test } from "node:test";
import assert from "node:assert/strict";
import { transcriptUsage } from "../src/transcript-usage.ts";

// The shape of ~/.claude/projects/<project>/<session>/subagents/agent-*.jsonl in
// Claude Code 2.1.332: user lines (the brief, harness reminders, tool results)
// and one assistant line per model call, each with message.usage.
const usage = (input: number, created: number, read: number, output: number) => ({
  input_tokens: input,
  cache_creation_input_tokens: created,
  cache_read_input_tokens: read,
  output_tokens: output,
});
const transcript = [
  { type: "user", message: { role: "user", content: "brief" } },
  { type: "user", isMeta: true, message: { role: "user", content: "<system-reminder>…</system-reminder>" } },
  { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "ok" }], usage: usage(2, 21203, 0, 247) } },
  { type: "user", message: { role: "user", content: [{ type: "tool_result", content: "file" }] } },
  { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "done" }], usage: usage(1, 500, 21203, 90) } },
]
  .map((l) => JSON.stringify(l))
  .join("\n");

test("the expert's starting context is the first model call's input, cached or not", () => {
  assert.equal(transcriptUsage(transcript).firstTurnInput, 2 + 21203 + 0);
});

test("the whole run adds up every model call and counts them", () => {
  assert.deepEqual(transcriptUsage(transcript), {
    firstTurnInput: 21205,
    calls: 2,
    input: 3,
    cacheCreation: 21703,
    cacheRead: 21203,
    output: 337,
  });
});

test("a model call recorded as several lines (one per content block) is counted once", () => {
  const split = [
    { type: "assistant", message: { id: "msg_1", content: [{ type: "text", text: "reading" }], usage: usage(2, 9000, 0, 40) } },
    { type: "assistant", message: { id: "msg_1", content: [{ type: "tool_use", name: "Read" }], usage: usage(2, 9000, 0, 40) } },
    { type: "user", message: { content: [{ type: "tool_result", content: "x" }] } },
    { type: "assistant", message: { id: "msg_2", content: [{ type: "text", text: "done" }], usage: usage(1, 100, 9000, 10) } },
  ]
    .map((l) => JSON.stringify(l))
    .join("\n");
  assert.deepEqual(transcriptUsage(split), {
    firstTurnInput: 9002,
    calls: 2,
    input: 3,
    cacheCreation: 9100,
    cacheRead: 9000,
    output: 50,
  });
});

test("a transcript with no model call yet has no starting context", () => {
  const onlyBrief = JSON.stringify({ type: "user", message: { role: "user", content: "brief" } });
  assert.equal(transcriptUsage(onlyBrief).firstTurnInput, undefined);
  assert.equal(transcriptUsage(onlyBrief).calls, 0);
});
