#!/usr/bin/env node
// install-status: is what global/README.md "安裝" put in ~/.claude still the same as this repo?
// The repo is the source; ~/.claude holds copies, and a copy goes stale silently whenever
// the source changes and nobody reinstalls. Read-only: it reports and prints the fix.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { installDispatchBlock } from "./dispatch-block.ts";
import { renderMainAgentFile, TOOL_LIST_PATH } from "./main-agent-file.ts";
import { hasProjectRulesHook } from "./project-rules-hook.ts";

export const REPO = join(import.meta.dirname, "..", "..", "..");
/** The delegates global/README.md installs main.md with. */
export const MAIN_DELEGATES = ["writer", "researcher", "reviewer", "Explore", "Plan", "claude-code-guide", "statusline-setup"];
const AGENTS = ["writer", "researcher", "reviewer"];
const HOOK_FILES = ["read_only_bash.py", "read-only.sb", "read-only.env", "project_rules.py"];

export type Status = { item: string; state: "ok" | "stale" | "missing"; fix?: string };

function read(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

function copy(item: string, source: string, target: string, fix: string): Status {
  const installed = read(target);
  if (installed === undefined) return { item, state: "missing", fix };
  return installed === readFileSync(source, "utf8") ? { item, state: "ok" } : { item, state: "stale", fix };
}

/** Every installed piece compared with its source in `repo`. */
export function installStatus(repo: string = REPO, home: string = homedir()): Status[] {
  const claude = join(home, ".claude");
  const out: Status[] = [];
  for (const name of AGENTS) {
    out.push(copy(`agents/${name}.md`, join(repo, "global", "agents", `${name}.md`), join(claude, "agents", `${name}.md`), `cp global/agents/${name}.md ~/.claude/agents/`));
  }
  for (const name of HOOK_FILES) {
    const fix = name === "project_rules.py" ? "node tools/team-check/src/install-project-rules-hook.ts" : `cp global/hooks/${name} ~/.claude/hooks/`;
    out.push(copy(`hooks/${name}`, join(repo, "global", "hooks", name), join(claude, "hooks", name), fix));
  }

  const mainFix = `node tools/team-check/src/generate-main.ts --delegates ${MAIN_DELEGATES.join(",")} --out ~/.claude/agents/main.md`;
  const main = read(join(claude, "agents", "main.md"));
  const wanted = renderMainAgentFile(readFileSync(join(repo, "tools", "team-check", "main-agent-tools.txt"), "utf8"), MAIN_DELEGATES);
  out.push(main === undefined ? { item: "agents/main.md", state: "missing", fix: mainFix } : main === wanted ? { item: "agents/main.md", state: "ok" } : { item: "agents/main.md", state: "stale", fix: mainFix });

  const dispatchFix = "node tools/team-check/src/install-dispatch.ts";
  const claudeMd = read(join(claude, "CLAUDE.md"));
  let dispatch: Status;
  if (claudeMd === undefined || !claudeMd.includes("team-dispatch:start")) dispatch = { item: "CLAUDE.md dispatch block", state: "missing", fix: dispatchFix };
  else {
    try {
      dispatch = installDispatchBlock(claudeMd, readFileSync(join(repo, "global", "CLAUDE.md"), "utf8")) === claudeMd
        ? { item: "CLAUDE.md dispatch block", state: "ok" }
        : { item: "CLAUDE.md dispatch block", state: "stale", fix: dispatchFix };
    } catch {
      dispatch = { item: "CLAUDE.md dispatch block", state: "stale", fix: "fix the team-dispatch markers in ~/.claude/CLAUDE.md by hand, then " + dispatchFix };
    }
  }
  out.push(dispatch);

  const settings = read(join(claude, "settings.json"));
  const hooked = settings !== undefined && hasProjectRulesHook(JSON.parse(settings) as Record<string, unknown>);
  out.push(hooked ? { item: "settings.json SubagentStart hook", state: "ok" } : { item: "settings.json SubagentStart hook", state: "missing", fix: "node tools/team-check/src/install-project-rules-hook.ts" });

  const link = join(claude, "skills", "build-team");
  const linkFix = `ln -sfn "$PWD/global/skills/build-team" ~/.claude/skills/build-team`;
  if (!existsSync(link)) out.push({ item: "skills/build-team", state: "missing", fix: linkFix });
  else out.push(realpathSync(link) === realpathSync(join(repo, "global", "skills", "build-team")) ? { item: "skills/build-team", state: "ok" } : { item: "skills/build-team", state: "stale", fix: linkFix });
  return out;
}

const USAGE = `Usage: install-status

Compares what is installed in ~/.claude with its source in this repo (global/README.md
"安裝") and prints ok, stale or missing for each piece, with the command that fixes it.
Run the fixes from the repo root. Writes nothing. Exit 0 when everything is ok, 1 otherwise.`;

if (import.meta.main) {
  const { values } = parseArgs({ options: { help: { type: "boolean", short: "h", default: false } } });
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  const status = installStatus();
  for (const s of status) console.log(`${s.state.padEnd(7)} ${s.item}${s.fix ? `\n        fix: ${s.fix}` : ""}`);
  process.exit(status.every((s) => s.state === "ok") ? 0 : 1);
}
