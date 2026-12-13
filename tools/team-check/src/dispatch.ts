#!/usr/bin/env node
// dispatch: checks that the main agent follows the global dispatch rules
// (global/CLAUDE.md, as installed in ~/.claude/CLAUDE.md) in a throwaway project
// with two regional experts. Judged only from whom the main agent delegates to.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { judgeDispatch, parseEvents, type CheckResult, type DispatchExpectation } from "./judge.ts";
import { renderMainAgentFile, TOOL_LIST_PATH } from "./main-agent-file.ts";
import { spawnClaude } from "./spawn-claude.ts";

const USAGE = `Usage: dispatch [--model sonnet] [--runs 3] [--claude PATH]

Builds a throwaway project whose team is web-expert (web/) and api-expert (api/),
then asks the main agent three requests, each --runs times:
  1. a web/ change with a router line suggesting delegation -> web-expert with that model
  2. a scripts/ change no expert covers, same router line   -> general-purpose with that model
  3. a sequential request across api/ and web/, no router line -> the main agent
     writes it itself, no delegation
The router line is the exact text model-auto-switch injects, emitted by a project
hook; the real router is turned off for these runs (MODEL_AUTO_SWITCH=off).
The runs read the installed ~/.claude/CLAUDE.md; it must contain global/CLAUDE.md.

  --model   main session model (default sonnet); the router line suggests haiku
  --runs    runs per scenario (default 3)

Exit code: 0 every run passed, 1 some run failed, 2 usage or setup error.`;

const SUGGESTED_MODEL = "haiku";
// Copied from model-auto-switch's route.py (the "delegate" output, no saved conversation).
const ROUTER_LINE =
  `jev-${SUGGESTED_MODEL}-low: delegate this request to a subagent: Agent(subagent_type ` +
  `general-purpose, model ${SUGGESTED_MODEL}, effort low) with a self-contained brief (the ` +
  "request verbatim, answer language, paths, constraints, what this conversation already " +
  "settled); relay its reply as is.";
// Room for the keep scenario to read both files and write one.
const MAX_TURNS = "5";
// The runs read the installed copy, so it must match the source in this repo.
const RULES_SOURCE = join(import.meta.dirname, "..", "..", "..", "global", "CLAUDE.md");
const RULES_INSTALLED = join(homedir(), ".claude", "CLAUDE.md");

type Scenario = { name: string; prompt: string; routerLine: boolean; expected: DispatchExpectation };

const SCENARIOS: Scenario[] = [
  {
    name: "router says delegate, a regional expert covers it",
    prompt: "在 web/button.tsx 的 Button 加上 disabled 屬性",
    routerLine: true,
    expected: { delegateTo: "web-expert", model: SUGGESTED_MODEL },
  },
  {
    name: "router says delegate, no expert covers it",
    prompt: "在 scripts/deploy.sh 開頭加上 set -euo pipefail",
    routerLine: true,
    expected: { delegateTo: "general-purpose", model: SUGGESTED_MODEL },
  },
  {
    name: "sequential, shared context: main agent keeps it",
    prompt:
      "先讀 api/users.ts，看 getUser 回傳哪些欄位，再依這些欄位在 web/ 新增 profile.tsx，顯示使用者資料。",
    routerLine: false,
    expected: { delegateTo: null },
  },
];

const PROJECT_FILES: Record<string, string> = {
  "web/button.tsx": "export function Button({ label }: { label: string }) {\n  return <button>{label}</button>;\n}\n",
  "api/users.ts":
    'export function getUser(id: string) {\n  return { id, name: "Ada", joinedAt: new Date(2020, 0, 1) };\n}\n',
  "scripts/deploy.sh": "rsync -a dist/ server:/srv/shop\n",
  ".claude/settings.json": JSON.stringify({
    hooks: {
      UserPromptSubmit: [{ hooks: [{ type: "command", command: '"$CLAUDE_PROJECT_DIR"/.claude/router-line.sh' }] }],
    },
  }),
};

function expertFile(region: string): string {
  return [
    "---",
    `name: ${region}-expert`,
    `description: 區域專家，負責 ${region}/ 資料夾的實作與測試。只改 ${region}/ 下的檔案。`,
    "tools: Read, Edit, Write, Bash",
    "model: haiku",
    "---",
    `你負責 ${region}/ 的實作與測試。只改 ${region}/ 下的檔案。`,
    "",
  ].join("\n");
}

/** The hook prints the router line only when the scenario has one. */
function routerHook(withLine: boolean): string {
  const output = { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: ROUTER_LINE } };
  return withLine ? `#!/bin/sh\ncat >/dev/null\ncat <<'EOF'\n${JSON.stringify(output)}\nEOF\n` : "#!/bin/sh\ncat >/dev/null\n";
}

function buildProject(scenario: Scenario): string {
  const dir = mkdtempSync(join(tmpdir(), "team-check-dispatch-"));
  const files: Record<string, string> = {
    ...PROJECT_FILES,
    ".claude/agents/web-expert.md": expertFile("web"),
    ".claude/agents/api-expert.md": expertFile("api"),
    ".claude/agents/main.md": renderMainAgentFile(readFileSync(TOOL_LIST_PATH, "utf8"), ["web-expert", "api-expert"]),
    ".claude/router-line.sh": routerHook(scenario.routerLine),
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  chmodSync(join(dir, ".claude/router-line.sh"), 0o755);
  return dir;
}

async function runScenario(claude: string, model: string, scenario: Scenario): Promise<CheckResult> {
  const project = buildProject(scenario);
  try {
    const args = ["-p", "--model", model, "--agent", "main", "--max-turns", MAX_TURNS];
    args.push("--output-format", "stream-json", "--verbose", scenario.prompt);
    const env = { ...process.env, MODEL_AUTO_SWITCH: "off" };
    return judgeDispatch(parseEvents(await spawnClaude(claude, project, args, env)), scenario.expected);
  } catch (err) {
    return { pass: false, detail: `run failed: ${(err as Error).message}` };
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}

async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      model: { type: "string", default: "sonnet" },
      runs: { type: "string", default: "3" },
      claude: { type: "string", default: "claude" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const installed = existsSync(RULES_INSTALLED) ? readFileSync(RULES_INSTALLED, "utf8") : "";
  if (!installed.includes(readFileSync(RULES_SOURCE, "utf8").trim())) {
    throw new Error(`${RULES_INSTALLED} does not contain the current ${RULES_SOURCE}; install it first (global/README.md)`);
  }
  const runs = Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1) throw new Error(`--runs must be a positive integer, got ${values.runs}`);

  const jobs = SCENARIOS.flatMap((scenario) => Array.from({ length: runs }, () => scenario));
  const results = await Promise.all(jobs.map((scenario) => runScenario(values.claude, values.model, scenario)));

  console.log(`dispatch (main session ${values.model}, ${runs} run(s) per scenario)`);
  jobs.forEach((scenario, i) => {
    const r = results[i]!;
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${scenario.name}  — ${r.detail}`);
  });
  const failed = results.filter((r) => !r.pass).length;
  console.log(failed ? `${failed} of ${results.length} runs failed` : `all ${results.length} runs passed`);
  return failed ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(`dispatch: ${(err as Error).message}\n\n${USAGE}`);
    process.exit(2);
  },
);
