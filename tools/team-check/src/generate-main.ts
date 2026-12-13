#!/usr/bin/env node
// Writes a main agent file from main-agent-tools.txt plus the given delegates.

import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { renderMainAgentFile, TOOL_LIST_PATH } from "./main-agent-file.ts";

const USAGE = `Usage: generate-main --delegates a,b,Explore [--out PATH] [--tool-list PATH]

  --delegates a,b   experts this main agent may call, added to the Agent(...) of the tool list
  --out PATH        write the file there (e.g. .claude/agents/main.md); default: stdout
  --tool-list PATH  default: main-agent-tools.txt next to this package`;

const { values } = parseArgs({
  options: {
    delegates: { type: "string", default: "" },
    out: { type: "string" },
    "tool-list": { type: "string", default: TOOL_LIST_PATH },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(USAGE);
} else {
  const delegates = values.delegates.split(",").map((s) => s.trim()).filter(Boolean);
  const file = renderMainAgentFile(readFileSync(values["tool-list"], "utf8"), delegates);
  if (values.out) writeFileSync(values.out, file);
  else process.stdout.write(file);
}
