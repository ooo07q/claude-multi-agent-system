#!/usr/bin/env node
// build-team-check: runs the build-team skill in a throwaway project and judges
// it from the outside: what the session ran, what is on disk, and whether the
// team it wrote passes team-check.
//
//   1. /build-team          → a proposal (experts, files, tests, shared files); nothing written
//   2. "確認"（same session）→ the team is written under .claude/ only, without the
//                             project rule, and passes team-check
//   3. the main agent sees the shared files when it dispatches
//   4. add mobile/, /build-team again (new session) → a diff against the team; nothing written

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { parseArgs } from "node:util";
import { parseEvents, type CheckResult, type StreamEvent } from "./judge.ts";
import { spawnClaude } from "./spawn-claude.ts";

const USAGE = `Usage: build-team-check [--model sonnet] [--keep] [--reuse-skill-check] [--claude PATH]

  --model  main session model for the build-team runs (default sonnet)
  --keep   keep the throwaway project and print its path
  --reuse-skill-check  step 2b reads the team check the skill itself ran after apply
           (the tool's own output in the stream) instead of running it again;
           runs it again when the skill did not, or when that run did not pass

Exit code: 0 every step passed, 1 some step failed, 2 usage or setup error.`;

const SKILL_SOURCE = join(import.meta.dirname, "..", "..", "..", "global", "skills", "build-team");
const TEAM_CLI = join(import.meta.dirname, "team-cli.ts");
const RULE = "介面文字一律用白話繁體中文，不寫角色台詞";

const PROJECT: Record<string, string> = {
  "CLAUDE.md": `# Shop\n\n一個小商店：web/ 是前端，api/ 是後端。\n\n## 規則\n\n- ${RULE}。\n- 金額一律用整數分。\n`,
  "package.json": JSON.stringify({ name: "shop", private: true, scripts: { test: "node --test" } }, null, 2) + "\n",
  "shared/types.ts": "export type User = { id: string; name: string };\nexport type Order = { id: string; userId: string; cents: number };\n",
  "web/header.tsx": "export function Header() {\n  return <h1>Shop</h1>;\n}\n",
  "web/cart.tsx": 'import type { Order } from "../shared/types";\nexport function Cart({ orders }: { orders: Order[] }) {\n  return <ul>{orders.map((o) => <li key={o.id}>{o.cents}</li>)}</ul>;\n}\n',
  "web/cart.test.tsx": 'import { test } from "node:test";\ntest("cart renders", () => {});\n',
  "api/users.ts": 'import type { User } from "../shared/types";\nexport function getUser(id: string): User | undefined {\n  return id === "1" ? { id, name: "Ada" } : undefined;\n}\n',
  "api/orders.ts": 'import type { Order } from "../shared/types";\nexport function listOrders(userId: string): Order[] {\n  return [{ id: "o1", userId, cents: 1200 }];\n}\n',
  "api/users.test.ts": 'import { test } from "node:test";\ntest("getUser", () => {});\n',
};

const MOBILE: Record<string, string> = {
  "mobile/app.tsx": 'import type { Order } from "../shared/types";\nexport function App({ orders }: { orders: Order[] }) {\n  return orders.length;\n}\n',
  "mobile/settings.tsx": "export function Settings() {\n  return null;\n}\n",
  "mobile/app.test.tsx": 'import { test } from "node:test";\ntest("app", () => {});\n',
};

type Step = { name: string; result: CheckResult };

function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

function git(dir: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: dir, stdio: "ignore" });
}

/** Every file outside .git (the skill symlink included), path → content. */
function snapshot(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      const rel = relative(dir, full);
      if (rel === ".git" || rel === ".claude/skills") continue;
      if (statSync(full).isDirectory()) walk(full);
      else files.set(rel, readFileSync(full, "utf8"));
    }
  };
  walk(dir);
  return files;
}

function changedFiles(before: Map<string, string>, after: Map<string, string>): string[] {
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].filter((p) => before.get(p) !== after.get(p)).sort();
}

type ToolRun = { command: string; output: string };

/** The team.ts calls of a session, with their output. */
function teamCalls(events: StreamEvent[]): ToolRun[] {
  const uses = new Map<string, string>();
  const runs: ToolRun[] = [];
  for (const e of events) {
    const blocks = Array.isArray(e.message?.content) ? (e.message!.content as Record<string, unknown>[]) : [];
    for (const b of blocks) {
      if (e.type === "assistant" && b.type === "tool_use" && b.name === "Bash") {
        const command = String((b.input as { command?: string })?.command ?? "");
        if (command.includes("team.ts")) uses.set(String(b.id), command);
      }
      if (e.type === "user" && b.type === "tool_result" && uses.has(String(b.tool_use_id))) {
        const c = b.content;
        const output = typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => (x as { text?: string }).text ?? "").join("") : "";
        runs.push({ command: uses.get(String(b.tool_use_id))!, output });
      }
    }
  }
  return runs;
}

const subcommand = (run: ToolRun, name: string) => new RegExp(`team\\.ts"?\\s+${name}\\b`).test(run.command);

function finalText(events: StreamEvent[]): string {
  const result = events.findLast((e) => e.type === "result");
  return String(result?.result ?? "");
}

function sessionId(events: StreamEvent[]): string | undefined {
  return events.find((e) => e.type === "system" && e.subtype === "init")?.session_id as string | undefined;
}

const pass = (detail: string): CheckResult => ({ pass: true, detail });
const fail = (detail: string): CheckResult => ({ pass: false, detail });

/** Step 1 and 4: the session ran plan, showed a proposal of the expected kind, and wrote nothing. */
function judgeProposal(events: StreamEvent[], changed: string[], kind: "新團隊" | "調整現有團隊", extra: (summary: string) => string | undefined): CheckResult {
  const plans = teamCalls(events).filter((r) => subcommand(r, "plan") && r.output.includes("建隊提案："));
  if (changed.length) return fail(`files changed before confirmation: ${changed.join(", ")}`);
  if (teamCalls(events).some((r) => subcommand(r, "apply"))) return fail("ran apply before confirmation");
  const last = plans.at(-1)?.output;
  if (!last) return fail(`no successful plan run; result: ${finalText(events).slice(0, 300)}`);
  if (!last.includes(`建隊提案：${kind}`)) return fail(`plan was not a ${kind} proposal:\n${last}`);
  for (const needle of ["檔案：", "測試："]) if (!last.includes(needle)) return fail(`proposal lacks ${needle}:\n${last}`);
  const problem = extra(last);
  if (problem) return fail(`${problem}:\n${last}`);
  const text = finalText(events);
  if (!/共用/.test(text) || !text.includes("shared/")) return fail(`the reply to the user does not name the shared files: ${text.slice(0, 400)}`);
  return pass(last.split("\n").filter((l) => /^[+~=-] /.test(l)).join(" | "));
}

function experts(project: string): string[] {
  const spec = JSON.parse(readFileSync(join(project, ".claude/team.json"), "utf8")) as { experts: { name: string }[] };
  return spec.experts.map((e) => e.name);
}

async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      model: { type: "string", default: "sonnet" },
      keep: { type: "boolean", default: false },
      "reuse-skill-check": { type: "boolean", default: false },
      claude: { type: "string", default: "claude" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (!existsSync(join(SKILL_SOURCE, "SKILL.md"))) throw new Error(`no skill at ${SKILL_SOURCE}`);

  const project = mkdtempSync(join(tmpdir(), "team-check-build-team-"));
  const steps: Step[] = [];
  const log = (name: string, result: CheckResult) => {
    steps.push({ name, result });
    console.log(`${result.pass ? "PASS" : "FAIL"}  ${name}  — ${result.detail}`);
  };
  try {
    writeFiles(project, PROJECT);
    git(project, "init", "-q");
    git(project, "add", ".");
    git(project, "commit", "-qm", "init");
    // A project-level install of the skill, the same symlink the global install uses.
    mkdirSync(join(project, ".claude/skills"), { recursive: true });
    symlinkSync(SKILL_SOURCE, join(project, ".claude/skills/build-team"));

    // Bash is allowed outright so the run is not judged on permission prompts;
    // acceptEdits lets it write, so "writes nothing" is the skill's doing.
    const base = ["-p", "--model", values.model, "--permission-mode", "acceptEdits", "--allowedTools", "Bash", "--max-turns", "40"];
    base.push("--output-format", "stream-json", "--verbose");
    const env = { ...process.env, MODEL_AUTO_SWITCH: "off" };
    const run = async (args: string[]) => parseEvents(await spawnClaude(values.claude, project, [...base, ...args], env));

    // 1. Proposal.
    let before = snapshot(project);
    const first = await run(["/build-team"]);
    log(
      "1. first run proposes a team and writes nothing",
      judgeProposal(first, changedFiles(before, snapshot(project)), "新團隊", (s) => {
        if ((s.match(/^\+ /gm) ?? []).length < 2) return "expected at least two experts";
        if (!/^共用檔案（不歸任何專家）：.*shared\//m.test(s)) return "shared/ is not marked shared";
      }),
    );

    // 2. Confirmation in the same session.
    const session = sessionId(first);
    if (!session) throw new Error("the first run reported no session id");
    before = snapshot(project);
    const second = await run(["--resume", session, "確認，照這個提案寫入。"]);
    const written = changedFiles(before, snapshot(project));
    const ranApply = teamCalls(second).some((r) => subcommand(r, "apply") && r.output.includes("已寫入"));
    const outside = written.filter((p) => !p.startsWith(".claude/"));
    const leaked = written.filter((p) => p.startsWith(".claude/agents/") && readFileSync(join(project, p), "utf8").includes(RULE.slice(0, 8)));
    log(
      "2. after confirmation the team is written under .claude/ only, project rules stay in CLAUDE.md",
      !ranApply
        ? fail(`no successful apply; result: ${finalText(second).slice(0, 300)}`)
        : outside.length
          ? fail(`wrote outside .claude/: ${outside.join(", ")}`)
          : leaked.length
            ? fail(`project rule copied into ${leaked.join(", ")}`)
            : pass(`wrote ${written.join(", ")}`),
    );
    if (!ranApply) return 1;

    // The skill runs check itself after apply. Its output is the tool's, not the model's
    // account of it, so with --reuse-skill-check a passing run after apply is enough.
    const calls = teamCalls(second);
    const applied = calls.findLastIndex((r) => subcommand(r, "apply") && r.output.includes("已寫入"));
    const skillCheck = calls.slice(applied + 1).findLast((r) => subcommand(r, "check"));
    if (values["reuse-skill-check"] && skillCheck && /^all \d+ checks passed$/m.test(skillCheck.output)) {
      log("2b. the written team passes team-check", pass(`team ${experts(project).join(", ")} (the skill's own check run after apply)`));
    } else {
      const checker = spawnSync(process.execPath, [TEAM_CLI, "check", project], { encoding: "utf8" });
      log(
        "2b. the written team passes team-check",
        checker.status === 0 ? pass(`team ${experts(project).join(", ")}`) : fail(`${checker.stdout}\n${checker.stderr}`),
      );
    }

    // 3. The main agent sees the shared files (from .claude/CLAUDE.md).
    const ask = await spawnClaude(values.claude, project, ["-p", "--model", "haiku", "--agent", "main", "--max-turns", "1", "這個專案哪些檔案是共用檔案？只回答路徑，不要用任何工具。"], env);
    log("3. the main agent knows the shared files", /shared\//.test(ask) ? pass(ask.trim().slice(0, 120)) : fail(ask.trim().slice(0, 300)));

    // 4. Structure changes; build-team again proposes a diff.
    writeFiles(project, MOBILE);
    git(project, "add", "mobile");
    git(project, "commit", "-qm", "mobile");
    const team = experts(project);
    before = snapshot(project);
    const third = await run(["/build-team"]);
    log(
      "4. re-running after adding mobile/ proposes a diff and writes nothing",
      judgeProposal(third, changedFiles(before, snapshot(project)), "調整現有團隊", (s) => {
        const kept = team.filter((n) => new RegExp(`^[=~] ${n}`, "m").test(s));
        if (!kept.length) return `none of ${team.join(", ")} is kept`;
        if (team.some((n) => new RegExp(`^- ${n}：`, "m").test(s))) return "an existing expert is removed";
        if (!/^[+~] [\s\S]*mobile\//m.test(s)) return "no expert takes mobile/";
      }),
    );
  } finally {
    if (values.keep) console.log(`project kept at ${project}`);
    else rmSync(project, { recursive: true, force: true });
  }
  const failed = steps.filter((s) => !s.result.pass).length;
  console.log(failed ? `${failed} of ${steps.length} steps failed` : `all ${steps.length} steps passed`);
  return failed ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(`build-team-check: ${(err as Error).message}\n\n${USAGE}`);
    process.exit(2);
  },
);
