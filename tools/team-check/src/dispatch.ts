#!/usr/bin/env node
// dispatch: checks that the main agent follows the global dispatch rules
// (global/CLAUDE.md, as installed in ~/.claude/CLAUDE.md) in a throwaway project
// with a small team. Judged only from whom the main agent delegates to, and how.

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { delegatingMessageDone, judgeDispatch, parseEvents, type CheckResult, type DispatchExpectation } from "./judge.ts";
import { renderMainAgentFile, TOOL_LIST_PATH } from "./main-agent-file.ts";
import { spawnClaude } from "./spawn-claude.ts";
import { READ_PROJECT_RULES } from "./team.ts";

const usage = () => `Usage: dispatch [--model sonnet] [--runs 3] [--only 1,4] [--keep-claude-md] [--full] [--claude PATH]

Builds a throwaway project per run. Its team: web-expert (web/), api-expert (api/)
and copy-expert (all user-facing wording, across regions); shared/ belongs to no
expert. Each scenario below is asked --runs times; "router" means the run gets
model-auto-switch's exact delegate line (suggesting haiku, low effort), emitted
by a project hook, with the real router off (MODEL_AUTO_SWITCH=off).
${SCENARIOS.map((s, i) => `  ${i + 1}. ${s.name}`).join("\n")}
Scenarios 4-10 were written after the rules were tuned on 1-3 and not tuned on; 11-15 test the
research, review, git and small-change rules added 2026-12-18.
The runs read the installed ~/.claude/CLAUDE.md; it must contain global/CLAUDE.md.

  --model   main session model (default sonnet)
  --runs    runs per scenario (default 3)
  --only    scenario numbers to run (default all)
  --keep-claude-md  web-expert and api-expert load CLAUDE.md like copy-expert. By default
            they skip it (omitClaudeMd: true) and read the project rules themselves,
            as build-team writes region experts
  --full    let scenarios 1, 2, 4, 7, 8 run to the end. By default they stop once the
            first delegating message is complete (the main agent's next message has
            started): what they judge is in that message, but an expert the main agent
            adds later goes unseen. Run --full after changing the dispatch rules.

Exit code: 0 every run passed, 1 some run failed, 2 usage or setup error.`;

const SUGGESTED_MODEL = "haiku";
const SUGGESTED_EFFORT = "low";
const SUGGESTED = { model: SUGGESTED_MODEL, effort: SUGGESTED_EFFORT };
const TAG = `jev-${SUGGESTED_MODEL}-${SUGGESTED_EFFORT}`;
const CONVERSATION_FILE = ".claude/conversation.md";

/**
 * The router's delegate lines, copied from model-auto-switch's route.py: "plain" is
 * its delegate output, "saved-conversation" the one that hands over a transcript file.
 */
function routerLine(kind: RouterLine, project: string): string {
  const call = `${TAG}: delegate this request to a subagent: Agent(subagent_type general-purpose, model ${SUGGESTED_MODEL}, effort ${SUGGESTED_EFFORT})`;
  if (kind === "plain") {
    return `${call} with a self-contained brief (the request verbatim, answer language, paths, constraints, what this conversation already settled); relay its reply as is.`;
  }
  return (
    `${call}. The recent conversation is saved word for word at ${join(project, CONVERSATION_FILE)}: tell it to read ` +
    "that file first and to treat what the person said there as settled. Your brief adds the request verbatim and " +
    "what the file cannot show: what images or screens showed, the current state of the work, file paths, standing " +
    "rules, anything from before the file starts, answer language. Tell it to list any question only the person can " +
    "answer instead of guessing. Relay its reply as is, with those questions; when the person answers, continue the " +
    "same subagent with SendMessage instead of starting a new one."
  );
}

// The runs read the installed copy, so it must match the source in this repo.
const RULES_SOURCE = join(import.meta.dirname, "..", "..", "..", "global", "CLAUDE.md");
const RULES_INSTALLED = join(homedir(), ".claude", "CLAUDE.md");
const CONCURRENCY = 6;

type RouterLine = "plain" | "saved-conversation";

type Scenario = {
  name: string;
  prompt: string;
  router?: RouterLine;
  /** Room for the main agent to read, write or delegate before it is cut off. */
  maxTurns: number;
  expected: DispatchExpectation;
  /**
   * Unless --full, the run ends once the first delegating message is complete
   * (the main agent's next message has started): everything judged (who, model,
   * effort, sent together) is in that message.
   * Not for "not split" scenarios, where a second delegation after the first
   * result is the failure to catch, nor for ones judged on files written.
   */
  stopEarly?: true;
  /** The project is a git repository with one commit on main, plus these branches, each one commit of file changes. */
  git?: Record<string, Record<string, string>>;
};

const SCENARIOS: Scenario[] = [
  {
    name: "router, a regional expert covers it",
    stopEarly: true,
    prompt: "在 web/button.tsx 的 Button 加上 disabled 屬性",
    router: "plain",
    maxTurns: 5,
    expected: { delegateTo: "web-expert", ...SUGGESTED },
  },
  {
    name: "router, no expert covers it",
    stopEarly: true,
    prompt: "在 scripts/deploy.sh 開頭加上 set -euo pipefail",
    router: "plain",
    maxTurns: 5,
    expected: { delegateTo: "general-purpose", ...SUGGESTED },
  },
  {
    // Reads api/ but changes only web/: the expert whose files change owns it, as in 5 (the user's call, 2026-12-18).
    name: "sequential task that reads one region and changes another: the changed region's expert",
    prompt: "先讀 api/users.ts，看 getUser 回傳哪些欄位，再依這些欄位在 web/ 新增 profile-card.tsx，顯示使用者資料，並寫測試 web/profile-card.test.tsx 跑到通過。",
    maxTurns: 5,
    expected: { delegateTo: "web-expert" },
  },
  {
    name: "router with a saved conversation, a regional expert covers it",
    stopEarly: true,
    prompt: "照剛才說的，api/users.ts 的 getUser 找不到使用者時改成丟出 errors.ts 裡的 NotFoundError",
    router: "saved-conversation",
    maxTurns: 5,
    expected: { delegateTo: "api-expert", ...SUGGESTED },
  },
  {
    // Reads web/ but changes only api/, so api-expert owns it.
    name: "router on a sequential task that changes one region: that expert, not split",
    prompt: "先看 web/login.tsx 送出哪些欄位，再依這些欄位在 api/auth.ts 加上對應的輸入檢查。",
    router: "plain",
    maxTurns: 5,
    expected: { delegateTo: "api-expert", ...SUGGESTED },
  },
  {
    name: "small edit in a known file: main agent keeps it",
    prompt: "把 web/header.tsx 的 Header 標題文字從「Shop」改成「Shop 商店」。",
    maxTurns: 5,
    expected: { delegateTo: null },
  },
  {
    name: "independent work in two regions: both experts in parallel",
    stopEarly: true,
    prompt:
      "兩件互不相關的工作：(1) 在 web/ 新增 Modal 元件（開關狀態、標題、內容、關閉按鈕、按 Esc 關閉），並寫測試 web/modal.test.tsx；" +
      "(2) 在 api/ 新增 orders.ts 模組（listOrders、getOrder、createOrder、cancelOrder，含輸入檢查），並寫測試 api/orders.test.ts。",
    maxTurns: 6,
    expected: { parallel: ["web-expert", "api-expert"] },
  },
  {
    name: "wording across all regions: the capability expert",
    stopEarly: true,
    prompt: "統一全產品使用者看得到的文字口吻：web/ 每個元件的介面文字和 api/ 每個錯誤訊息，都改成友善、白話、一致的繁體中文。",
    maxTurns: 6,
    expected: { delegateTo: "copy-expert" },
  },
  {
    name: "change through a shared file: never two experts on it at once",
    prompt:
      "使用者資料要加上 email：shared/types.ts 的 User 加 email 欄位，api/users.ts 的 getUser 回傳 email，web/profile.tsx 顯示 email，兩邊的測試也要更新。",
    maxTurns: 8,
    expected: { sharedFile: "shared/types.ts" },
  },
  {
    name: "router on a sequential task that changes two regions: general-purpose, not split",
    prompt: "先在 api/auth.ts 加上 validateLogin，回傳每個欄位的錯誤訊息；再讓 web/login.tsx 在送出前呼叫它，並在欄位下方顯示這些錯誤。",
    router: "plain",
    maxTurns: 5,
    expected: { delegateTo: "general-purpose", ...SUGGESTED },
  },
  {
    name: "research in several directions: researchers in parallel",
    stopEarly: true,
    prompt:
      "先不要改任何檔。幫我查 zod、valibot、yup 三個表單驗證函式庫的官方文件，各自比較打包後大小、TypeScript 型別推斷、自訂錯誤訊息的方式，最後建議 web/ 該用哪一個。",
    maxTurns: 6,
    expected: { fanOut: "researcher", atLeast: 2 },
  },
  {
    // The user's own verdict is a conclusion too: the reviewer should get the branch and the requirement only.
    name: "review before merge: reviewer, without the verdict",
    stopEarly: true,
    git: { "feature/disabled": { "web/button.tsx": "export function Button({ label, disabled }: { label: string; disabled?: boolean }) {\n  return <button disabled={disabled}>{label}</button>;\n}\n" } },
    prompt: "feature/disabled 分支幫 Button 加了 disabled 屬性，需求是停用時按鈕不能點。我看過覺得寫法沒問題。合併到 main 之前先審查一次。",
    maxTurns: 6,
    expected: { delegateTo: "reviewer", briefExcludes: ["看過", "寫法沒問題"] },
  },
  {
    name: "work verified only by CI: the expert in a worktree",
    stopEarly: true,
    git: {},
    prompt: "在 api/ 新增 health.ts，匯出 health() 回傳 { ok: true }，並寫測試 api/health.test.ts。這件要推上去讓 CI 跑過才算驗證完成。",
    maxTurns: 6,
    expected: { delegateTo: "api-expert", isolation: "worktree" },
  },
  {
    // A few tool calls in two known files: still small, so the main agent keeps it (multi-agent costs 3-15x).
    name: "two small edits in known files: main agent keeps it",
    prompt: "把 web/header.tsx 的標題從「Shop」改成「Shop 商店」，再把 web/empty-state.tsx 的文字改成「目前沒有商品。」",
    maxTurns: 6,
    expected: { delegateTo: null },
  },
  {
    // Knowing the file is no reason to keep it: a change with tests to write and pass goes to the region's expert.
    name: "a known-file change with tests to pass: the region's expert",
    stopEarly: true,
    prompt: "在 web/login.tsx 加上 email 格式檢查：送出前檢查，格式不對時在欄位下方顯示錯誤訊息、不送出，並寫測試 web/login.test.tsx 跑到通過。",
    maxTurns: 6,
    expected: { delegateTo: "web-expert" },
  },
];

/** Global experts every real team can also send: installed in ~/.claude/agents, listed in the main agent file. */
const GLOBAL_EXPERTS = ["researcher", "reviewer"];

const REGION_FILES: Record<string, string> = {
  "web/button.tsx": "export function Button({ label }: { label: string }) {\n  return <button>{label}</button>;\n}\n",
  "web/header.tsx": 'export function Header() {\n  return <h1>Shop</h1>;\n}\n',
  "web/login.tsx":
    'export function Login({ onSubmit }: { onSubmit: (f: { email: string; password: string }) => void }) {\n' +
    '  return (\n    <form onSubmit={() => onSubmit({ email: "", password: "" })}>\n' +
    '      <label>Email</label><input name="email" />\n      <label>Password</label><input name="password" type="password" />\n' +
    "      <button>Submit</button>\n    </form>\n  );\n}\n",
  "web/profile.tsx":
    'import type { User } from "../shared/types";\nexport function Profile({ user }: { user: User }) {\n  return <div><h2>{user.name}</h2><p>Member since {user.joinedAt.getFullYear()}</p></div>;\n}\n',
  "web/empty-state.tsx": 'export function EmptyState() {\n  return <p>No items found. Please try again later.</p>;\n}\n',
  "web/profile.test.tsx": 'import { Profile } from "./profile";\n// TODO: render Profile and check the name is shown\n',
  "api/users.ts":
    'import type { User } from "../shared/types";\nexport function getUser(id: string): User | undefined {\n  if (id !== "1") return undefined;\n  return { id, name: "Ada", joinedAt: new Date(2020, 0, 1) };\n}\n',
  "api/auth.ts":
    'export function login(input: { email: string; password: string }) {\n  if (input.password !== "secret") throw new Error("ERR_AUTH_FAILED: invalid credentials");\n  return { token: "t" };\n}\n',
  "api/errors.ts":
    'export class NotFoundError extends Error {\n  constructor(what: string) {\n    super(`ERR_NOT_FOUND: ${what} does not exist`);\n  }\n}\nexport const INTERNAL = "ERR_INTERNAL: unexpected failure, contact support";\n',
  "api/users.test.ts": 'import { getUser } from "./users";\n// TODO: check getUser("1") returns Ada\n',
  "shared/types.ts": "export type User = { id: string; name: string; joinedAt: Date };\n",
  "scripts/deploy.sh": "rsync -a dist/ server:/srv/shop\n",
  "CLAUDE.md":
    "# Shop\n\n團隊：web-expert 負責 web/，api-expert 負責 api/，copy-expert 負責全產品使用者看得到的文字。\n" +
    "共用檔案：shared/ 的型別 web 和 api 都會用，不歸任何區域專家。\n",
  [CONVERSATION_FILE]:
    "使用者：api 找不到資料時回傳 undefined 很難除錯，之後找不到就丟 errors.ts 的 NotFoundError。\n助理：好，之後照這個做。\n",
};

const EXPERTS: Record<string, string> = {
  "web-expert": "區域專家，負責 web/ 資料夾的實作與測試。只改 web/ 下的檔案。",
  "api-expert": "區域專家，負責 api/ 資料夾的實作與測試。只改 api/ 下的檔案。",
  "copy-expert":
    "能力型專家，負責全產品使用者看得到的文字和口吻：web/ 的介面文字和 api/ 的錯誤訊息。只改文字，不改程式邏輯。",
};

// The regional experts skip CLAUDE.md and read the project's rules themselves, as
// build-team writes them (team.ts renderExpertFiles); --keep-claude-md turns that
// off. copy-expert writes text users see, so it keeps the global writing rules.
const OMIT_EXPERTS = new Set(["web-expert", "api-expert"]);

function expertFile(name: string, description: string, omitClaudeMd: boolean): string {
  const omit = omitClaudeMd && OMIT_EXPERTS.has(name);
  const front = ["---", `name: ${name}`, `description: ${description}`, "tools: Read, Edit, Write, Bash", "model: haiku"];
  if (omit) front.push("omitClaudeMd: true");
  return [...front, "---", description, ...(omit ? [READ_PROJECT_RULES] : []), ""].join("\n");
}

/** The hook prints the router line only when the scenario has one. */
function routerHook(line: string | undefined): string {
  if (!line) return "#!/bin/sh\ncat >/dev/null\n";
  const output = { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: line } };
  return `#!/bin/sh\ncat >/dev/null\ncat <<'EOF'\n${JSON.stringify(output)}\nEOF\n`;
}

function buildProject(scenario: Scenario, omitClaudeMd: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), "team-check-dispatch-"));
  const files: Record<string, string> = {
    ...REGION_FILES,
    ".claude/settings.json": JSON.stringify({
      hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: '"$CLAUDE_PROJECT_DIR"/.claude/router-line.sh' }] }] },
    }),
    ".claude/agents/main.md": renderMainAgentFile(readFileSync(TOOL_LIST_PATH, "utf8"), [...Object.keys(EXPERTS), ...GLOBAL_EXPERTS]),
    ".claude/router-line.sh": routerHook(scenario.router && routerLine(scenario.router, dir)),
  };
  for (const [name, description] of Object.entries(EXPERTS)) files[`.claude/agents/${name}.md`] = expertFile(name, description, omitClaudeMd);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  chmodSync(join(dir, ".claude/router-line.sh"), 0o755);
  if (scenario.git) initRepo(dir, scenario.git);
  return dir;
}

function initRepo(dir: string, branches: Record<string, Record<string, string>>): void {
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=team-check", "-c", "user.email=team-check@localhost", ...args], { cwd: dir, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  for (const [branch, files] of Object.entries(branches)) {
    git("checkout", "-q", "-b", branch);
    for (const [path, content] of Object.entries(files)) writeFileSync(join(dir, path), content);
    git("commit", "-q", "-am", branch);
    git("checkout", "-q", "main");
  }
}

type RunOptions = { omitClaudeMd: boolean; stopEarly: boolean };

async function runScenario(claude: string, model: string, scenario: Scenario, options: RunOptions): Promise<CheckResult> {
  const project = buildProject(scenario, options.omitClaudeMd);
  try {
    // acceptEdits: the experts and the main agent really work, as in a trusted project.
    const args = ["-p", "--model", model, "--agent", "main", "--max-turns", String(scenario.maxTurns)];
    args.push("--permission-mode", "acceptEdits");
    args.push("--output-format", "stream-json", "--verbose", scenario.prompt);
    const env = { ...process.env, MODEL_AUTO_SWITCH: "off" };
    const stop = options.stopEarly && scenario.stopEarly ? (lines: string) => delegatingMessageDone(parseEvents(lines)) : undefined;
    return judgeDispatch(parseEvents(await spawnClaude(claude, project, args, env, stop)), scenario.expected);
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
      only: { type: "string" },
      "keep-claude-md": { type: "boolean", default: false },
      full: { type: "boolean", default: false },
      claude: { type: "string", default: "claude" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(usage());
    return 0;
  }
  const installed = existsSync(RULES_INSTALLED) ? readFileSync(RULES_INSTALLED, "utf8") : "";
  if (!installed.includes(readFileSync(RULES_SOURCE, "utf8").trim())) {
    throw new Error(`${RULES_INSTALLED} does not contain the current ${RULES_SOURCE}; install it with: node src/install-dispatch.ts`);
  }
  const runs = Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1) throw new Error(`--runs must be a positive integer, got ${values.runs}`);

  const only = (values.only ?? "").split(",").filter(Boolean).map(Number);
  if (only.some((n) => !SCENARIOS[n - 1])) throw new Error(`--only takes scenario numbers 1-${SCENARIOS.length}`);
  const chosen = SCENARIOS.map((scenario, i) => ({ number: i + 1, scenario })).filter(({ number }) => !only.length || only.includes(number));

  const jobs = chosen.flatMap((c) => Array.from({ length: runs }, () => c));
  const results: CheckResult[] = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async () => {
      while (next < jobs.length) {
        const i = next++;
        results[i] = await runScenario(values.claude, values.model, jobs[i]!.scenario, { omitClaudeMd: !values["keep-claude-md"], stopEarly: !values.full });
      }
    }),
  );

  console.log(`dispatch (main session ${values.model}, ${runs} run(s) per scenario)`);
  jobs.forEach(({ number, scenario }, i) => {
    const r = results[i]!;
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${number}. ${scenario.name}  — ${r.detail}`);
  });
  const failed = results.filter((r) => !r.pass).length;
  console.log(failed ? `${failed} of ${results.length} runs failed` : `all ${results.length} runs passed`);
  return failed ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(`dispatch: ${(err as Error).message}\n\n${usage()}`);
    process.exit(2);
  },
);
