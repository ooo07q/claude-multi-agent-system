#!/usr/bin/env node
// install-project-rules-hook: copies global/hooks/project_rules.py to ~/.claude/hooks/ and
// adds its SubagentStart entry to ~/.claude/settings.json. Backs up the settings first.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { withProjectRulesHook } from "./project-rules-hook.ts";

const USAGE = `Usage: install-project-rules-hook [--dry-run]

Experts with omitClaudeMd: true skip CLAUDE.md; this hook hands them the project's rule
files when they start (docs/research/token-cost.md 8.9). Copies the script to
~/.claude/hooks/project_rules.py and adds a SubagentStart entry to ~/.claude/settings.json;
every other setting stays. Running it again changes nothing.

  --dry-run  say what would change, write nothing`;

const SCRIPT = join(import.meta.dirname, "..", "..", "..", "global", "hooks", "project_rules.py");
const HOOKS = join(homedir(), ".claude", "hooks");
const SETTINGS = join(homedir(), ".claude", "settings.json");
const BACKUPS = join(homedir(), ".claude", "backups");

function main(): number {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false } } });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const target = join(HOOKS, "project_rules.py");
  const scriptChanged = !existsSync(target) || readFileSync(target, "utf8") !== readFileSync(SCRIPT, "utf8");
  const existing = existsSync(SETTINGS) ? (JSON.parse(readFileSync(SETTINGS, "utf8")) as Record<string, unknown>) : {};
  const { settings, changed } = withProjectRulesHook(existing);
  console.log(`${scriptChanged ? "copy" : "keep"} ${target}`);
  console.log(`${changed ? "add the SubagentStart hook to" : "keep"} ${SETTINGS}`);
  if (values["dry-run"] || (!scriptChanged && !changed)) return 0;

  mkdirSync(HOOKS, { recursive: true });
  if (scriptChanged) copyFileSync(SCRIPT, target);
  if (changed) {
    if (existsSync(SETTINGS)) {
      mkdirSync(BACKUPS, { recursive: true });
      const backup = join(BACKUPS, `settings.json.before-project-rules-hook-${new Date().toISOString().replace(/[:.]/g, "-")}`);
      copyFileSync(SETTINGS, backup);
      console.log(`backup: ${backup}`);
    }
    writeFileSync(SETTINGS, JSON.stringify(settings, null, 2) + "\n");
  }
  console.log("done");
  return 0;
}

try {
  process.exit(main());
} catch (err) {
  console.error(`install-project-rules-hook: ${(err as Error).message}`);
  process.exit(1);
}
