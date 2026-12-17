#!/usr/bin/env node
// team: the file side of the build-team skill. The skill decides the team;
// this reads the project's current team, shows the proposal or diff, and
// writes it only on `apply`.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseToolList, TOOL_LIST_PATH } from "./main-agent-file.ts";
import {
  planTeam,
  splitRecord,
  TEAM_BLOCK_PATH,
  TEAM_RECORD_PATH,
  teamMembers,
  type AgentDescription,
  type ProjectFiles,
  type TeamSpec,
} from "./team.ts";

const USAGE = `Usage: team <command> <project-dir>

  show   the recorded team (.claude/team.json), the agent files in .claude/agents,
         and the experts the global main agent lists (default extra delegates)
  plan   read a team spec (JSON) from stdin; print the proposal or the diff
         against the current team. Writes nothing.
  apply  same as plan, then write and delete the listed files
  check  run team-check on the written team: every expert delegates, one
         expert outside the team is blocked, no tool is missing

Exit code: 0 ok, 1 the spec is invalid or a check failed, 2 usage error.`;

const USER_AGENTS_DIR = join(homedir(), ".claude", "agents");
const CHECKER = join(import.meta.dirname, "cli.ts");
// -p cannot see these, so team-check cannot delegate to them.
const CHAT_ONLY_AGENTS = new Set(["claude-code-guide"]);
const DENY_PROBES = ["Explore", "Plan", "statusline-setup"];

function frontmatterField(text: string, field: string): string | undefined {
  const fm = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
  return new RegExp(`^${field}:\\s*(.*)$`, "m").exec(fm)?.[1]?.trim();
}

function readProject(project: string): ProjectFiles {
  const files: ProjectFiles = {};
  for (const path of [TEAM_BLOCK_PATH, TEAM_RECORD_PATH]) {
    if (existsSync(join(project, path))) files[path] = readFileSync(join(project, path), "utf8");
  }
  const agents = join(project, ".claude", "agents");
  if (existsSync(agents)) {
    for (const name of readdirSync(agents).filter((n) => n.endsWith(".md"))) {
      files[`.claude/agents/${name}`] = readFileSync(join(agents, name), "utf8");
    }
  }
  return files;
}

function readUserAgents(): AgentDescription[] {
  if (!existsSync(USER_AGENTS_DIR)) return [];
  return readdirSync(USER_AGENTS_DIR)
    .filter((n) => n.endsWith(".md"))
    .map((n) => {
      const text = readFileSync(join(USER_AGENTS_DIR, n), "utf8");
      return { name: frontmatterField(text, "name") ?? n.slice(0, -3), description: frontmatterField(text, "description") ?? "" };
    });
}

/** The experts the global main agent can call, minus the fixed ones every main agent gets. */
function globalDelegates(): string[] {
  const path = join(USER_AGENTS_DIR, "main.md");
  if (!existsSync(path)) return [];
  const tools = frontmatterField(readFileSync(path, "utf8"), "tools") ?? "";
  const listed = /Agent\(([^)]*)\)/.exec(tools)?.[1]?.split(",").map((s) => s.trim()) ?? [];
  const fixed = new Set(parseToolList(readFileSync(TOOL_LIST_PATH, "utf8")).delegates);
  return listed.filter((n) => n && !fixed.has(n));
}

function show(project: string): number {
  const files = readProject(project);
  const record = files[TEAM_RECORD_PATH];
  console.log(record ? `建隊紀錄（${TEAM_RECORD_PATH}）：\n${recordedSpec(record)}` : "沒有建隊紀錄：這是第一次建隊。");
  const agents = Object.keys(files).filter((p) => p.startsWith(".claude/agents/"));
  console.log(`\n${agents.length ? `專案的 agent 檔：\n${agents.map((p) => `- ${p}：${frontmatterField(files[p]!, "description") ?? ""}`).join("\n")}` : "專案沒有 agent 檔。"}`);
  console.log(`\n全域主 agent 可派的專家（沒有專案團隊時用的，建議放進 delegates）：${globalDelegates().join("、") || "沒有"}`);
  console.log(`使用者層 agent ${readUserAgents().length} 個，plan 會把它們的 description 算進 15k 預算（plugin 的 agent 沒有算進去）。`);
  return 0;
}

/** The record without `written` (hashes of what was written): the spec the skill starts from. */
function recordedSpec(record: string): string {
  try {
    return `${JSON.stringify(splitRecord(JSON.parse(record)).spec, null, 2)}\n`;
  } catch {
    return record;
  }
}

function readSpec(): unknown {
  const text = readFileSync(0, "utf8");
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new UsageError(`stdin is not JSON: ${(err as Error).message}`);
  }
}

function planFromStdin(project: string) {
  const result = planTeam(readProject(project), readSpec(), readFileSync(TOOL_LIST_PATH, "utf8"), readUserAgents());
  process.stdout.write(result.summary);
  return result;
}

function plan(project: string): number {
  return planFromStdin(project).errors.length ? 1 : 0;
}

function apply(project: string): number {
  const result = planFromStdin(project);
  if (result.errors.length) return 1;
  for (const [path, content] of Object.entries(result.writes)) {
    mkdirSync(dirname(join(project, path)), { recursive: true });
    writeFileSync(join(project, path), content);
  }
  for (const path of result.deletes) rmSync(join(project, path));
  console.log(`\n已寫入 ${Object.keys(result.writes).length} 個檔、刪除 ${result.deletes.length} 個檔。`);
  return 0;
}

function check(project: string): number {
  const record = readProject(project)[TEAM_RECORD_PATH];
  if (!record) throw new UsageError(`${project} has no ${TEAM_RECORD_PATH}; run apply first`);
  const spec = JSON.parse(record) as TeamSpec;
  const team = teamMembers(spec);
  const allow = team.filter((n) => !CHAT_ONLY_AGENTS.has(n));
  const deny = DENY_PROBES.find((n) => !team.includes(n));
  const args = [CHECKER, project, "--agent", "main", "--allow", allow.join(","), "--tools"];
  // Every built-in already on the team: a probe expert installed for the run stands in.
  args.push(...(deny ? ["--deny", deny] : ["--unlisted-probe"]));
  console.log(`node ${args.join(" ")}`);
  return spawnSync(process.execPath, args, { stdio: "inherit" }).status ?? 1;
}

class UsageError extends Error {}

function main(argv: string[]): number {
  const [command, dir] = argv;
  if (command === "-h" || command === "--help") {
    console.log(USAGE);
    return 0;
  }
  if (!command || !dir) throw new UsageError("expected a command and a project directory");
  const project = resolve(dir);
  if (!existsSync(project)) throw new UsageError(`${project} does not exist`);
  if (command === "show") return show(project);
  if (command === "plan") return plan(project);
  if (command === "apply") return apply(project);
  if (command === "check") return check(project);
  throw new UsageError(`unknown command ${command}`);
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (err) {
  console.error(`team: ${(err as Error).message}\n\n${USAGE}`);
  process.exit(err instanceof UsageError ? 2 : 1);
}

