#!/usr/bin/env node
// install-dispatch: puts global/CLAUDE.md (the dispatch rules) into
// ~/.claude/CLAUDE.md, replacing only the team-dispatch block. Backs up first.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { installDispatchBlock } from "./dispatch-block.ts";

const USAGE = `Usage: install-dispatch [--dry-run]

Replaces the team-dispatch block of ~/.claude/CLAUDE.md with global/CLAUDE.md;
every other line of the file stays. Without a block, appends it; without the
file, creates it. Stops without writing if the markers are broken.

  --dry-run  say what would change, write nothing`;

const SOURCE = join(import.meta.dirname, "..", "..", "..", "global", "CLAUDE.md");
const TARGET = join(homedir(), ".claude", "CLAUDE.md");
const BACKUPS = join(homedir(), ".claude", "backups");

function main(): number {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false } } });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const source = readFileSync(SOURCE, "utf8");
  const existing = existsSync(TARGET) ? readFileSync(TARGET, "utf8") : undefined;
  const next = installDispatchBlock(existing, source);
  if (next === existing) {
    console.log(`${TARGET} already has the current dispatch rules; nothing to do.`);
    return 0;
  }
  const outside = (text: string) => text.replace(/<!-- team-dispatch:start[\s\S]*?<!-- team-dispatch:end -->\n?/, "");
  const kept = existing === undefined ? 0 : outside(existing).trim().split("\n").length;
  console.log(`${existing === undefined ? "create" : "update"} ${TARGET}; ${kept} line(s) outside the block stay as they are`);
  if (values["dry-run"]) return 0;

  if (existing !== undefined) {
    mkdirSync(BACKUPS, { recursive: true });
    const backup = join(BACKUPS, `CLAUDE.md.before-install-dispatch-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    copyFileSync(TARGET, backup);
    console.log(`backup: ${backup}`);
  }
  writeFileSync(TARGET, next);
  if (readFileSync(TARGET, "utf8") !== next) throw new Error(`${TARGET} does not read back as written`);
  if (existing !== undefined && outside(next).trim() !== outside(existing).trim()) throw new Error("text outside the block changed; restore the backup");
  console.log("done");
  return 0;
}

try {
  process.exit(main());
} catch (err) {
  console.error(`install-dispatch: ${(err as Error).message}`);
  process.exit(1);
}
