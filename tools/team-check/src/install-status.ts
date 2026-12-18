#!/usr/bin/env node
// install-status: is what global/README.md "安裝" put in ~/.claude still the same as this repo?
// The repo is the source; ~/.claude holds copies, and a copy goes stale silently whenever
// the source changes and nobody reinstalls. Read-only: it reports and prints the fix.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { installDispatchBlock } from "./dispatch-block.ts";
import { renderMainAgentFile } from "./main-agent-file.ts";
import { hasProjectRulesHook } from "./project-rules-hook.ts";

export const REPO = join(import.meta.dirname, "..", "..", "..");
/** What global/README.md installs: the delegates main.md lists, the expert files, the hook files. */
export const MAIN_DELEGATES = ["writer", "researcher", "reviewer", "Explore", "Plan", "claude-code-guide", "statusline-setup"];
export const AGENTS = ["writer", "researcher", "reviewer"];
const HOOK_RULES_INSTALL = "node tools/team-check/src/install-project-rules-hook.ts";
/** Each hook file with the command that installs it. */
export const HOOK_FILES: Record<string, string> = {
  "read_only_bash.py": "cp global/hooks/read_only_bash.py ~/.claude/hooks/",
  "read-only.sb": "cp global/hooks/read-only.sb ~/.claude/hooks/",
  "read-only.env": "cp global/hooks/read-only.env ~/.claude/hooks/",
  "project_rules.py": HOOK_RULES_INSTALL,
};
/** The item names installStatus reports, so callers and tests match on these, not on typed strings. */
export const ITEMS = {
  agent: (name: string) => `agents/${name}.md`,
  hook: (name: string) => `hooks/${name}`,
  main: "agents/main.md",
  dispatch: "CLAUDE.md dispatch block",
  settings: "settings.json SubagentStart hook",
  waitForExperts: "settings.json env CLAUDE_CODE_FORK_SUBAGENT=0",
  skill: "skills/build-team",
};

export type State = "ok" | "stale" | "missing";
export type Status = { item: string; state: State; fix?: string };

const status = (item: string, state: State, fix: string): Status => (state === "ok" ? { item, state } : { item, state, fix });

function read(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

/** ok when the installed text equals `wanted`, stale when it differs, missing when absent. */
function compare(installed: string | undefined, wanted: string): State {
  return installed === undefined ? "missing" : installed === wanted ? "ok" : "stale";
}

function dispatchState(claudeMd: string | undefined, source: string): State {
  if (claudeMd === undefined || !claudeMd.includes("team-dispatch:start")) return "missing";
  try {
    return installDispatchBlock(claudeMd, source) === claudeMd ? "ok" : "stale";
  } catch {
    return "stale"; // markers broken: install-dispatch refuses and says how to fix them
  }
}

function settingsState(text: string | undefined): State {
  if (text === undefined) return "missing";
  try {
    return hasProjectRulesHook(JSON.parse(text) as Record<string, unknown>) ? "ok" : "missing";
  } catch {
    return "stale"; // not valid JSON: Claude Code would not read it either
  }
}

/** Fork mode off is what lets interactive sessions wait for an expert (run_in_background: false). */
function waitForExpertsState(text: string | undefined): State {
  if (text === undefined) return "missing";
  try {
    const env = (JSON.parse(text) as { env?: Record<string, unknown> }).env;
    return env?.CLAUDE_CODE_FORK_SUBAGENT === "0" ? "ok" : "missing";
  } catch {
    return "stale";
  }
}

/** Every installed piece compared with its source in `repo`. */
export function installStatus(repo: string = REPO, home: string = homedir()): Status[] {
  const claude = join(home, ".claude");
  const source = (...p: string[]) => readFileSync(join(repo, ...p), "utf8");
  const out: Status[] = [];
  for (const name of AGENTS) {
    out.push(status(ITEMS.agent(name), compare(read(join(claude, "agents", `${name}.md`)), source("global", "agents", `${name}.md`)), `cp global/agents/${name}.md ~/.claude/agents/`));
  }
  for (const [name, fix] of Object.entries(HOOK_FILES)) {
    out.push(status(ITEMS.hook(name), compare(read(join(claude, "hooks", name)), source("global", "hooks", name)), fix));
  }
  const main = renderMainAgentFile(source("tools", "team-check", "main-agent-tools.txt"), MAIN_DELEGATES);
  out.push(status(ITEMS.main, compare(read(join(claude, "agents", "main.md")), main), `node tools/team-check/src/generate-main.ts --delegates ${MAIN_DELEGATES.join(",")} --out ~/.claude/agents/main.md`));
  out.push(status(ITEMS.dispatch, dispatchState(read(join(claude, "CLAUDE.md")), source("global", "CLAUDE.md")), "node tools/team-check/src/install-dispatch.ts"));
  const settings = read(join(claude, "settings.json"));
  out.push(status(ITEMS.settings, settingsState(settings), HOOK_RULES_INSTALL));
  out.push(status(ITEMS.waitForExperts, waitForExpertsState(settings), `add "CLAUDE_CODE_FORK_SUBAGENT": "0" to "env" in ~/.claude/settings.json (global/README.md)`));
  const link = join(claude, "skills", "build-team");
  const linkState: State = !existsSync(link) ? "missing" : realpathSync(link) === realpathSync(join(repo, "global", "skills", "build-team")) ? "ok" : "stale";
  out.push(status(ITEMS.skill, linkState, `ln -sfn "$PWD/global/skills/build-team" ~/.claude/skills/build-team`));
  return out;
}

const USAGE = `Usage: install-status

Compares what is installed in ~/.claude with its source in this repo (global/README.md
"安裝", main.md with the delegates listed there) and prints ok, stale or missing for each
piece, with the command that fixes it. Run the fixes from the repo root. Writes nothing.
Exit 0 when everything is ok, 1 otherwise.`;

if (import.meta.main) {
  const { values } = parseArgs({ options: { help: { type: "boolean", short: "h", default: false } } });
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  const all = installStatus();
  for (const s of all) console.log(`${s.state.padEnd(7)} ${s.item}${s.fix ? `\n        fix: ${s.fix}` : ""}`);
  process.exit(all.every((s) => s.state === "ok") ? 0 : 1);
}
