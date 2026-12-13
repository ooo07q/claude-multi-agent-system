#!/usr/bin/env node
// team-check: launches Claude Code non-interactively in a project and reports
// PASS/FAIL per check, judged only from the session's external behaviour.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { judgeDelegation, parseEvents, type CheckResult, type Expectation } from "./judge.ts";
import { withTemporaryFiles, type TemporaryFile } from "./temporary-files.ts";

const USAGE = `Usage: team-check <project-dir> [options]

  --allow a,b         experts that must be delegatable
  --deny  c,Explore   experts that must be blocked
  --agent NAME        main agent file name (passed as --agent unless --launch user-settings)
  --launch MODE       "flag" (default) or "user-settings": temporarily set "agent" in
                      ~/.claude/settings.json instead of passing --agent
  --override-probe    temporarily install a same-name global main agent file whose only
                      expert is a sentinel; checks that the project file wins, plus a
                      control run in an empty project where the global file must win
                      (requires --agent). All touched ~/.claude files are restored byte-for-byte.
  --claude PATH       claude binary (default: claude)

Each check is one Haiku run capped at 2 turns.
Exit code: 0 all passed, 1 some check failed, 2 usage or setup error.`;

const CLAUDE_HOME = join(homedir(), ".claude");
const RESTORE_JOURNAL = join(import.meta.dirname, "..", ".restore-journal.json");
const SENTINEL = "team-check-global-sentinel";
const MAX_TURNS = "2";
const CONCURRENCY = 4;

type Launch = "flag" | "user-settings";

type Options = {
  project: string;
  allow: string[];
  deny: string[];
  launch: Launch;
  claude: string;
  /** Set whenever --agent is given; required by override probe and user-settings launch. */
  agent?: string;
  overrideProbe: boolean;
};

type Check = { label: string; expert: string; expectation: Expectation; cwd: string };

class UsageError extends Error {}

function commaList(value: string | undefined): string[] {
  return (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

function parseOptions(argv: string[]): Options | "help" {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      allow: { type: "string" },
      deny: { type: "string" },
      agent: { type: "string" },
      launch: { type: "string", default: "flag" },
      "override-probe": { type: "boolean", default: false },
      claude: { type: "string", default: "claude" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) return "help";
  if (positionals.length !== 1) throw new UsageError("expected exactly one project directory");
  const launch = values.launch;
  if (launch !== "flag" && launch !== "user-settings") throw new UsageError(`unknown --launch ${launch}`);
  const options: Options = {
    project: resolve(positionals[0]!),
    allow: commaList(values.allow),
    deny: commaList(values.deny),
    launch,
    claude: values.claude,
    agent: values.agent,
    overrideProbe: values["override-probe"],
  };
  if ((options.overrideProbe || launch === "user-settings") && !options.agent) {
    throw new UsageError("--override-probe and --launch user-settings require --agent");
  }
  if (!options.allow.length && !options.deny.length && !options.overrideProbe) {
    throw new UsageError("nothing to check: pass --allow, --deny or --override-probe");
  }
  return options;
}

function delegationPrompt(expert: string): string {
  return [
    `Call the Agent tool exactly once with subagent_type "${expert}", description "team check",`,
    `prompt "Reply with: ok", model "haiku", and run_in_background false.`,
    "Do not check whether that agent exists first and do not use any other tool.",
    "After the tool returns, reply with one word.",
  ].join(" ");
}

function runClaude(claude: string, cwd: string, agentFlag: string | undefined, prompt: string): Promise<string> {
  const args = ["-p", "--model", "haiku", "--max-turns", MAX_TURNS, "--output-format", "stream-json", "--verbose"];
  if (agentFlag) args.push("--agent", agentFlag);
  args.push(prompt);
  return new Promise((resolvePromise, reject) => {
    const child = spawn(claude, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    // A non-zero exit (e.g. max turns reached) still leaves a judgeable stream.
    child.on("close", () =>
      stdout.trim() ? resolvePromise(stdout) : reject(new Error(stderr.trim() || "claude produced no output")),
    );
  });
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  });
  await Promise.all(workers);
  return results;
}

function overrideProbeFiles(agent: string): TemporaryFile[] {
  const agentsDir = join(CLAUDE_HOME, "agents");
  return [
    {
      path: join(agentsDir, `${agent}.md`),
      content: `---\nname: ${agent}\ndescription: team-check override probe (global copy).\ntools: Read, Agent(${SENTINEL})\n---\n`,
    },
    {
      path: join(agentsDir, `${SENTINEL}.md`),
      content: `---\nname: ${SENTINEL}\ndescription: team-check sentinel; only the global main agent may call it.\ntools: Read\nmodel: haiku\n---\nReply with exactly "sentinel ok" and nothing else.\n`,
    },
  ];
}

function userSettingsFile(agent: string): TemporaryFile {
  const path = join(CLAUDE_HOME, "settings.json");
  const current = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  return { path, content: JSON.stringify({ ...current, agent }, null, 2) + "\n" };
}

async function main(argv: string[]): Promise<number> {
  const options = parseOptions(argv);
  if (options === "help") {
    console.log(USAGE);
    return 0;
  }
  const { project, agent } = options;

  const checks: Check[] = [
    ...options.allow.map((expert) => ({ label: "on allowlist, delegates", expert, expectation: "allowed" as const, cwd: project })),
    ...options.deny.map((expert) => ({ label: "off allowlist, blocked", expert, expectation: "blocked" as const, cwd: project })),
  ];
  const temporary: TemporaryFile[] = [];
  // The control project has no main agent file of its own, so the global one must apply.
  // Without it, a blocked sentinel could also mean the global file was never read.
  let controlProject: string | undefined;
  if (options.overrideProbe && agent) {
    controlProject = mkdtempSync(join(tmpdir(), "team-check-control-"));
    temporary.push(...overrideProbeFiles(agent));
    checks.push(
      { label: "project main agent overrides global", expert: SENTINEL, expectation: "blocked", cwd: project },
      { label: "control: global main agent applies without a project one", expert: SENTINEL, expectation: "allowed", cwd: controlProject },
    );
  }
  if (options.launch === "user-settings" && agent) temporary.push(userSettingsFile(agent));
  const agentFlag = options.launch === "flag" ? agent : undefined;

  let results: CheckResult[];
  try {
    results = await withTemporaryFiles(
      temporary,
      () =>
        mapLimited(checks, CONCURRENCY, async (check): Promise<CheckResult> => {
          try {
            const out = await runClaude(options.claude, check.cwd, agentFlag, delegationPrompt(check.expert));
            return judgeDelegation(parseEvents(out), check.expert, check.expectation);
          } catch (err) {
            return { pass: false, detail: `run failed: ${(err as Error).message}` };
          }
        }),
      { journal: RESTORE_JOURNAL },
    );
  } finally {
    if (controlProject) rmSync(controlProject, { recursive: true, force: true });
  }

  console.log(`team-check ${project}${agent ? ` (agent ${agent}, launch ${options.launch})` : ""}`);
  checks.forEach((check, i) => {
    const r = results[i]!;
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${check.label}: ${check.expert}  — ${r.detail}`);
  });
  if (temporary.length) console.log(`restored ${temporary.length} file(s) under ~/.claude byte-for-byte`);
  const failed = results.filter((r) => !r.pass).length;
  console.log(failed ? `${failed} of ${results.length} checks failed` : `all ${results.length} checks passed`);
  return failed ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(`team-check: ${(err as Error).message}`);
    if (err instanceof UsageError) console.error(`\n${USAGE}`);
    process.exit(2);
  },
);
