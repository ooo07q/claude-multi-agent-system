import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEvents } from "../src/judge.ts";
import { skillCheckAfterApply } from "../src/build-team-events.ts";

// The confirmation session of build-team: Bash calls to team.ts and their output.
const bash = (id: string, command: string) =>
  JSON.stringify({ type: "assistant", message: { id: `m-${id}`, content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
const output = (id: string, text: string) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
const TEAM = 'node "/skills/build-team/team.ts"';
const applied = [bash("a", `${TEAM} apply . < spec.json`), output("a", "已寫入 4 個檔")];
const passed = "node cli.ts . --agent main --allow web-expert\nPASS  on allowlist, delegates: web-expert\nall 5 checks passed\n";

test("a check that passed after apply can be reused", () => {
  const events = parseEvents([...applied, bash("c", `${TEAM} check .`), output("c", passed)].join("\n"));
  assert.equal(skillCheckAfterApply(events), true);
});

test("a skill that never ran check leaves the checker to run it", () => {
  assert.equal(skillCheckAfterApply(parseEvents(applied.join("\n"))), false);
});

test("a check run before apply says nothing about the written team", () => {
  const events = parseEvents([bash("c", `${TEAM} check .`), output("c", passed), ...applied].join("\n"));
  assert.equal(skillCheckAfterApply(events), false);
});

test("a check that failed after apply is not reused", () => {
  const failed = "FAIL  on allowlist, delegates: web-expert\n1 of 5 checks failed\n";
  const events = parseEvents([...applied, bash("c", `${TEAM} check .`), output("c", failed)].join("\n"));
  assert.equal(skillCheckAfterApply(events), false);
});

test("an apply that did not write leaves nothing to reuse", () => {
  const events = parseEvents([bash("a", `${TEAM} apply . < spec.json`), output("a", "規格無效"), bash("c", `${TEAM} check .`), output("c", passed)].join("\n"));
  assert.equal(skillCheckAfterApply(events), false);
});
