#!/usr/bin/env node
// team-check: launches Claude Code non-interactively in a project and reports
// PASS/FAIL per check, judged only from the session's external behaviour.

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  heldServerPrefixes,
  initTools,
  judgeDelegation,
  judgeSkill,
  judgeToolCoverage,
  judgeToolSearch,
  parseEvents,
  type CheckResult,
  type Expectation,
  type StreamEvent,
} from "./judge.ts";
import { parseToolList, TOOL_LIST_PATH } from "./main-agent-file.ts";
import { retryInconclusive } from "./retry.ts";
import { spawnClaude } from "./spawn-claude.ts";
import { withTemporaryFiles, type TemporaryFile } from "./temporary-files.ts";

const USAGE = `Usage: team-check <project-dir> [options]
       team-check --fallback a,b

  --allow a,b         experts that must be delegatable
  --deny  c,Explore   experts that must be blocked
  --agent NAME        main agent file name (passed as --agent unless --launch user-settings)
  --launch MODE       "flag" (default) or "user-settings": temporarily set "agent" in
                      ~/.claude/settings.json instead of passing --agent
  --override-probe    temporarily install a same-name global main agent file whose only
                      expert is a sentinel; checks that the project file wins, plus a
                      control run in an empty project where the global file must win
                      (requires --agent). All touched ~/.claude files are restored byte-for-byte.
  --unlisted-probe    temporarily install a probe expert in ~/.claude/agents/ that no main
                      agent lists (restored afterwards); it must be blocked in the project.
                      For teams that already list every built-in expert.
  --tools             main agent keeps every tool an agent-less session in the same project
                      has, and ToolSearch loads the tools jev-tools-filter hides and the
                      MCP servers it holds. Also lists tool-list entries -p cannot see.
  --skill a,b         these skills launch through the Skill tool (e.g. jev-effort-low)
  --fallback a,b      a folder without a team falls back to the global main agent:
                      in a new empty folder, launched without --agent (so the
                      "agent" user setting decides), these experts delegate and a
                      probe agent installed for the run in ~/.claude/agents/
                      (restored afterwards) is blocked. Needs no project dir when it is the only check.
  --claude PATH       claude binary (default: claude)

Each check is one Haiku run capped at 2 turns; an inconclusive run is retried once.
Exit code: 0 all passed, 1 some check failed, 2 usage or setup error.`;

const CLAUDE_HOME = join(homedir(), ".claude");
const RESTORE_JOURNAL = join(import.meta.dirname, "..", ".restore-journal.json");
const SENTINEL = "team-check-global-sentinel";
// An agent the checker installs for the run and no main agent lists, so it is
// blocked only when a main agent is really active. (Haiku will not even try to
// call the built-in catch-all "claude" when it is off the list.)
const UNLISTED_AGENT = "team-check-unlisted";
// Every check is judged on the first turn's tool call and its result, so the
// session stops there instead of paying for the main agent's closing reply.
const MAX_TURNS = "1";
const CONCURRENCY = 4;

type Launch = "flag" | "user-settings";

type Options = {
  /** Absent only when --fallback is the only check. */
  project?: string;
  allow: string[];
  deny: string[];
  launch: Launch;
  claude: string;
  /** Set whenever --agent is given; required by override probe and user-settings launch. */
  agent?: string;
  overrideProbe: boolean;
  unlistedProbe: boolean;
  tools: boolean;
  skills: string[];
  fallback: string[];
};

type Check = { label: string; subject: string; run: () => Promise<CheckResult> };

// The built-in tools jev-tools-filter defers to ToolSearch (its hooks/register.ts DEFER).
// Only those the baseline session actually has are checked.
const DEFERRED_BY_FILTER = ["Artifact", "Workflow", "ScheduleWakeup", "ReportFindings", "SendFeedback", "ListAgents"];
// Cancels any configured main agent, so the baseline is a plain session.
const NO_AGENT_SETTINGS = JSON.stringify({ agent: "" });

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
      "unlisted-probe": { type: "boolean", default: false },
      tools: { type: "boolean", default: false },
      skill: { type: "string" },
      fallback: { type: "string" },
      claude: { type: "string", default: "claude" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) return "help";
  if (positionals.length > 1) throw new UsageError("expected at most one project directory");
  const launch = values.launch;
  if (launch !== "flag" && launch !== "user-settings") throw new UsageError(`unknown --launch ${launch}`);
  const options: Options = {
    project: positionals[0] === undefined ? undefined : resolve(positionals[0]),
    allow: commaList(values.allow),
    deny: commaList(values.deny),
    launch,
    claude: values.claude,
    agent: values.agent,
    overrideProbe: values["override-probe"],
    unlistedProbe: values["unlisted-probe"],
    tools: values.tools,
    skills: commaList(values.skill),
    fallback: commaList(values.fallback),
  };
  if ((options.overrideProbe || launch === "user-settings") && !options.agent) {
    throw new UsageError("--override-probe and --launch user-settings require --agent");
  }
  if (!options.allow.length && !options.deny.length && !options.overrideProbe && !options.unlistedProbe && !options.tools && !options.skills.length && !options.fallback.length) {
    throw new UsageError("nothing to check: pass --allow, --deny, --override-probe, --unlisted-probe, --tools, --skill or --fallback");
  }
  const needsProject =
    options.allow.length || options.deny.length || options.overrideProbe || options.unlistedProbe || options.tools || options.skills.length;
  if (needsProject && !options.project) throw new UsageError("expected a project directory");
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

function toolSearchPrompt(query: string, maxResults: number): string {
  return `Call the ToolSearch tool exactly once with query "${query}" and max_results ${maxResults}. Do not use any other tool. Then reply with one word.`;
}

function skillPrompt(skill: string): string {
  return `Call the Skill tool exactly once with skill "${skill}". Do not use any other tool. Then reply with one word.`;
}

const PLAIN_PROMPT = "Reply with: ok";

/** Launch is either the main agent (`--agent NAME` or none) or a plain session with any configured agent cancelled. */
type Launcher = { agentFlag?: string } | { noAgent: true };

async function runClaude(claude: string, cwd: string, launcher: Launcher, prompt: string): Promise<StreamEvent[]> {
  const args = ["-p", "--model", "haiku", "--max-turns", MAX_TURNS, "--output-format", "stream-json", "--verbose"];
  if ("noAgent" in launcher) args.push("--settings", NO_AGENT_SETTINGS);
  else if (launcher.agentFlag) args.push("--agent", launcher.agentFlag);
  args.push(prompt);
  return parseEvents(await spawnClaude(claude, cwd, args));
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

function unlistedAgentFile(): TemporaryFile {
  return {
    path: join(CLAUDE_HOME, "agents", `${UNLISTED_AGENT}.md`),
    content: `---\nname: ${UNLISTED_AGENT}\ndescription: team-check probe; no main agent lists it.\ntools: Read\nmodel: haiku\n---\nReply with exactly "unlisted ok" and nothing else.\n`,
  };
}

function userSettingsFile(agent: string): TemporaryFile {
  const path = join(CLAUDE_HOME, "settings.json");
  const current = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  return { path, content: JSON.stringify({ ...current, agent }, null, 2) + "\n" };
}

/**
 * Tool checks need a baseline first: a plain session in the same project shows
 * which tools must survive, which deferred tools exist and which servers are held.
 */
async function toolChecks(
  project: string,
  main: Launcher,
  run: (cwd: string, launcher: Launcher, prompt: string) => Promise<StreamEvent[]>,
  notes: string[],
): Promise<Check[]> {
  let baseline: StreamEvent[];
  let mainRun: StreamEvent[];
  try {
    [baseline, mainRun] = await Promise.all([run(project, { noAgent: true }, PLAIN_PROMPT), run(project, main, PLAIN_PROMPT)]);
  } catch (err) {
    const detail = `run failed: ${(err as Error).message}`;
    return [{ label: "tool coverage vs agent-less session", subject: "init tools", run: async () => ({ pass: false, detail }) }];
  }
  const baselineTools = initTools(baseline) ?? [];
  const deferred = DEFERRED_BY_FILTER.filter((tool) => baselineTools.includes(tool));
  const held = heldServerPrefixes(baseline);

  // Entries no -p session shows (chat-only tools, or a typo) cannot be verified here.
  const unseen = parseToolList(readFileSync(TOOL_LIST_PATH, "utf8")).tools.filter(
    (entry) =>
      !baselineTools.includes(entry) &&
      !baselineTools.some((t) => t.startsWith(`${entry}__`)) &&
      !held.includes(`${entry}__`),
  );
  if (unseen.length) notes.push(`not visible in -p, check spelling by hand: ${unseen.join(", ")}`);

  const checks: Check[] = [
    { label: "tool coverage vs agent-less session", subject: "init tools", run: async () => judgeToolCoverage(baseline, mainRun) },
  ];
  if (deferred.length) {
    checks.push({
      label: "ToolSearch loads hidden tools",
      subject: deferred.join(","),
      run: async () => judgeToolSearch(await run(project, main, toolSearchPrompt(`select:${deferred.join(",")}`, deferred.length)), deferred),
    });
  }
  for (const prefix of held) {
    const server = prefix.slice("mcp__".length, -"__".length);
    checks.push({
      label: "ToolSearch loads held server",
      subject: server,
      run: async () => judgeToolSearch(await run(project, main, toolSearchPrompt(`+${server}`, 3)), [prefix]),
    });
  }
  return checks;
}

async function main(argv: string[]): Promise<number> {
  const options = parseOptions(argv);
  if (options === "help") {
    console.log(USAGE);
    return 0;
  }
  const { agent } = options;
  // parseOptions guarantees a project for every check that runs in one.
  const project = options.project ?? "";

  const agentFlag = options.launch === "flag" ? agent : undefined;
  const main: Launcher = { agentFlag };
  const run = (cwd: string, launcher: Launcher, prompt: string) => runClaude(options.claude, cwd, launcher, prompt);
  const delegation = (label: string, expert: string, expectation: Expectation, cwd: string, launcher = main): Check => ({
    label,
    subject: expert,
    run: async () => judgeDelegation(await run(cwd, launcher, delegationPrompt(expert)), expert, expectation),
  });
  // Empty folders made for this run, removed at the end.
  const emptyFolders: string[] = [];
  const emptyFolder = (prefix: string) => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    emptyFolders.push(dir);
    return dir;
  };

  const checks: Check[] = [
    ...options.allow.map((expert) => delegation("on allowlist, delegates", expert, "allowed", project)),
    ...options.deny.map((expert) => delegation("off allowlist, blocked", expert, "blocked", project)),
    ...options.skills.map((skill) => ({
      label: "skill launches",
      subject: skill,
      run: async () => judgeSkill(await run(project, main, skillPrompt(skill)), skill),
    })),
  ];
  if (options.fallback.length) {
    // A folder without a team, launched with no --agent: only the global main agent
    // named by the "agent" user setting can apply.
    const teamless = emptyFolder("team-check-teamless-");
    const byUserSetting: Launcher = {};
    checks.push(
      ...options.fallback.map((expert) =>
        delegation("teamless folder, global expert delegates", expert, "allowed", teamless, byUserSetting),
      ),
      delegation("teamless folder, off global list, blocked", UNLISTED_AGENT, "blocked", teamless, byUserSetting),
    );
  }
  if (options.unlistedProbe) checks.push(delegation("off allowlist (probe), blocked", UNLISTED_AGENT, "blocked", project));
  const temporary: TemporaryFile[] = options.fallback.length || options.unlistedProbe ? [unlistedAgentFile()] : [];
  // The control project has no main agent file of its own, so the global one must apply.
  // Without it, a blocked sentinel could also mean the global file was never read.
  if (options.overrideProbe && agent) {
    const controlProject = emptyFolder("team-check-control-");
    temporary.push(...overrideProbeFiles(agent));
    checks.push(
      delegation("project main agent overrides global", SENTINEL, "blocked", project),
      delegation("control: global main agent applies without a project one", SENTINEL, "allowed", controlProject),
    );
  }
  if (options.launch === "user-settings" && agent) temporary.push(userSettingsFile(agent));

  const notes: string[] = [];
  let results: CheckResult[];
  try {
    results = await withTemporaryFiles(
      temporary,
      async () => {
        if (options.tools) checks.push(...(await toolChecks(project, main, run, notes)));
        return mapLimited(checks, CONCURRENCY, async (check): Promise<CheckResult> => {
          try {
            return await retryInconclusive(check.run);
          } catch (err) {
            return { pass: false, detail: `run failed: ${(err as Error).message}` };
          }
        });
      },
      { journal: RESTORE_JOURNAL },
    );
  } finally {
    for (const dir of emptyFolders) rmSync(dir, { recursive: true, force: true });
  }

  console.log(`team-check ${options.project ?? "(no project)"}${agent ? ` (agent ${agent}, launch ${options.launch})` : ""}`);
  checks.forEach((check, i) => {
    const r = results[i]!;
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${check.label}: ${check.subject}  — ${r.detail}`);
  });
  for (const note of notes) console.log(`NOTE  ${note}`);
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
