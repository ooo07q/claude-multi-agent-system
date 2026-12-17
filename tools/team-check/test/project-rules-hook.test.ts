import { test } from "node:test";
import assert from "node:assert/strict";
import { withProjectRulesHook } from "../src/project-rules-hook.ts";

const COMMAND = '/usr/bin/python3 "$HOME/.claude/hooks/project_rules.py"';

test("adds a SubagentStart hook and keeps every other setting and hook", () => {
  const before = { agent: "main", hooks: { SessionStart: [{ hooks: [{ type: "command", command: "x" }] }] } };
  const { settings, changed } = withProjectRulesHook(before);
  assert.equal(changed, true);
  assert.equal(settings.agent, "main");
  assert.deepEqual((settings.hooks as Record<string, unknown>).SessionStart, before.hooks.SessionStart);
  assert.deepEqual((settings.hooks as Record<string, unknown>).SubagentStart, [{ hooks: [{ type: "command", command: COMMAND }] }]);
});

test("running it again changes nothing", () => {
  const once = withProjectRulesHook({}).settings;
  const twice = withProjectRulesHook(once);
  assert.equal(twice.changed, false);
  assert.deepEqual(twice.settings, once);
});

test("other SubagentStart hooks stay", () => {
  const mine = { matcher: "x", hooks: [{ type: "command", command: "mine" }] };
  const { settings } = withProjectRulesHook({ hooks: { SubagentStart: [mine] } });
  const list = (settings.hooks as Record<string, unknown[]>).SubagentStart;
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], mine);
});
