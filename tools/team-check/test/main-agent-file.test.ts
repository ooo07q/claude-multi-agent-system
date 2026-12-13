import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMainAgentFile } from "../src/main-agent-file.ts";

const TOOL_LIST = `# comment lines and blank lines are ignored

Read, Edit
Bash   # trailing comments too
mcp__rea
Agent(general-purpose, web-fetch)
`;

test("renders a main agent file whose prompt is empty", () => {
  assert.equal(
    renderMainAgentFile(TOOL_LIST, ["writer", "Explore"]),
    [
      "---",
      "name: main",
      "description: Main agent. Empty prompt keeps the default Claude Code system prompt; tools only limits tools and experts.",
      "tools: Read, Edit, Bash, mcp__rea, Agent(general-purpose, web-fetch, writer, Explore)",
      "---",
      "",
    ].join("\n"),
  );
});

test("does not repeat a delegate already in the tool list", () => {
  const file = renderMainAgentFile(TOOL_LIST, ["general-purpose", "writer"]);
  assert.match(file, /Agent\(general-purpose, web-fetch, writer\)\n/);
});

test("a tool list without Agent(...) still gets the requested delegates", () => {
  const file = renderMainAgentFile("Read\n", ["writer"]);
  assert.match(file, /^tools: Read, Agent\(writer\)$/m);
});
