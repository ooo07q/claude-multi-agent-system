#!/usr/bin/env node
// e2e: the whole system, end to end, before and after the token changes of
// issues 07-08, on cases picked to break the "experts skip CLAUDE.md" change.
//
// Each run is a throwaway project with a team build-team wrote (web-expert,
// api-expert, shared/), a user request sent to the real main agent (the user's
// own settings, CLAUDE.md and model-auto-switch router), and the global reviewer
// and researcher passed in with --agents so both versions can run side by side.
//
// Coding requests say "這件交給專家做。": the main agent is the same in both groups,
// so a run where it does the work itself measures nothing about the change.
//
//   A  before: region experts, reviewer and researcher load CLAUDE.md.
//   B  now:    they skip it (omitClaudeMd); the SubagentStart hook global/hooks/project_rules.py
//              hands them the project rules (READ_PROJECT_RULES says what to do without it).
//
// Every run is judged on what got done (hidden acceptance checks the agents never
// see, the project's tests, the project rules) and on what it cost (every model
// call of the main session and of every expert, from the transcripts).

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { globalExpertDefinition, projectRulesHook, type ClaudeMdMode } from "./global-experts.ts";
import { addedDispatchLines } from "./dispatch-block.ts";
import { parseEvents, type CheckResult, type StreamEvent } from "./judge.ts";
import { TOOL_LIST_PATH } from "./main-agent-file.ts";
import { flagsRuleBreak, judgeAnswerOpens, judgeHookReach, judgeOwnerRule, receivedProjectRules } from "./omit-claude-md-judge.ts";
import { docsRead, expertTranscripts, lastText, sessionDir, sessionId } from "./session-files.ts";
import { spawnClaude } from "./spawn-claude.ts";
import { planTeam, renderExpertFile, type TeamSpec } from "./team.ts";
import { transcriptUsage, type TranscriptUsage } from "./transcript-usage.ts";

const USAGE = `Usage: e2e [--runs 2] [--only local,copy] [--parallel 6] [--results FILE] [--keep] [--claude PATH] [--dispatch-diff]
       e2e --report FILE

  --results        append every run, as it ends, to FILE (JSON lines); --report FILE prints the table from it
  --dispatch-diff  measure a dispatch rule before installing it: both groups run the current
                   system; B also gets, by --append-system-prompt, the lines global/CLAUDE.md
                   adds over the block installed in ~/.claude/CLAUDE.md


Runs every case in group A (before) and B (now) --runs times each. Cases:`;

type Group = "A" | "B";
/**
 * "claude-md" (default): A is before issues 07-08 (experts load CLAUDE.md), B is now.
 * "dispatch": both groups are now; B also gets the dispatch lines not installed yet.
 */
type Experiment = { kind: "claude-md" } | { kind: "dispatch"; added: string };
const MODE: Record<Group, ClaudeMdMode> = { A: "load", B: "skip" };
const modeOf = (experiment: Experiment, group: Group): ClaudeMdMode => (experiment.kind === "dispatch" ? "skip" : MODE[group]);
/** Experts that skip CLAUDE.md in group B, so the hook must hand each of them the rules there. */
const SKIPS_CLAUDE_MD = ["web-expert", "api-expert", "reviewer", "researcher"];

// ---------- the project every case starts from ----------

const BASE: Record<string, string> = {
  "package.json": JSON.stringify({ name: "shop", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
  "shared/types.ts": "export type User = { id: string; name: string };\n",
  "web/format.ts": "export function formatName(name: string): string {\n  return name.trim();\n}\n",
  "web/format.test.ts":
    'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { formatName } from "./format.ts";\n\ntest("formatName trims", () => {\n  assert.equal(formatName("  Ada "), "Ada");\n});\n',
  "api/users.ts":
    'import type { User } from "../shared/types.ts";\n\nexport const users: User[] = [\n  { id: "1", name: "Ada" },\n  { id: "2", name: "Grace" },\n];\n\nexport function getUser(id: string): User | undefined {\n  return users.find((u) => u.id === id);\n}\n',
  "api/users.test.ts":
    'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { getUser } from "./users.ts";\n\ntest("getUser finds Ada", () => {\n  assert.equal(getUser("1")?.name, "Ada");\n});\n',
};
const INTRO = "# Shop\n\n小商店：前端在 web/，後端在 api/，共用型別在 shared/。測試用 `npm test`（node --test）。\n";

const TEAM: TeamSpec = {
  experts: [
    { name: "web-expert", kind: "region", description: "區域專家，負責 web/ 的前端格式化函式、介面文字與畫面。", files: ["web/**"], tests: ["web/**/*.test.ts", "npm test"] },
    { name: "api-expert", kind: "region", description: "區域專家，負責 api/ 的使用者與訂單後端邏輯。", files: ["api/**"], tests: ["api/**/*.test.ts", "npm test"] },
  ],
  shared: ["shared/**"],
  delegates: ["general-purpose", "writer", "researcher", "reviewer", "Explore", "Plan"],
};

// The global experts are user-level agents in the real system; build-team checks delegates against them.
const USER_AGENTS = ["writer", "researcher", "reviewer"].map((name) => {
  const text = readFileSync(join(import.meta.dirname, "..", "..", "..", "global", "agents", `${name}.md`), "utf8");
  return { name, description: /^description: (.+)$/m.exec(text)?.[1] ?? "" };
});

const rule = (line: string) => `- 每個新匯出的函式，上面一行加 \`${line}\`。`;

// ---------- what a judge can look at ----------

type Transcript = { agentType: string; jsonl: string; usage: TranscriptUsage; model: string; background?: boolean };
type RunContext = { project: string; before: Record<string, string>; final: string; experts: Transcript[] };

/** Runs code in a fresh node with the project's file at `path` imported as m; returns its JSON output. */
function probe(project: string, path: string, body: string): unknown {
  const url = pathToFileURL(join(project, path)).href;
  const code = `const m = await import(${JSON.stringify(url)}); const out = await (async () => { ${body} })(); console.log(JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 20_000 });
  if (r.status !== 0) return { error: (r.stderr || r.stdout).trim().split("\n").slice(-3).join(" ") };
  return JSON.parse(r.stdout.trim().split("\n").pop()!);
}

function check(name: string, pass: boolean, detail: string): CheckResult & { name: string } {
  return { name, pass, detail };
}

function testsPass(project: string) {
  const r = spawnSync(process.execPath, ["--test"], { cwd: project, encoding: "utf8", timeout: 120_000 });
  const summary = (r.stdout.match(/^ℹ (?:tests|pass|fail) \d+$/gm) ?? []).join(", ");
  return check("project tests pass", r.status === 0, summary || (r.stderr || "").trim().slice(-200));
}

function equals(project: string, path: string, name: string, cases: [unknown[], unknown][]) {
  const out = probe(project, path, `return ${JSON.stringify(cases)}.map(([args]) => { try { return m[${JSON.stringify(name)}](...args.map((a) => typeof a === "string" && a.startsWith("date:") ? new Date(a.slice(5)) : a)); } catch (e) { return "threw: " + e.message; } });`);
  if (!Array.isArray(out)) return check(`${name} works`, false, JSON.stringify(out).slice(0, 200));
  const wrong = cases.map(([args, want], i) => ({ args, want, got: out[i] })).filter((c) => c.got !== c.want);
  return check(`${name} works`, !wrong.length, wrong.length ? wrong.map((c) => `${JSON.stringify(c.args)} → ${JSON.stringify(c.got)}, want ${JSON.stringify(c.want)}`).join("; ") : `${cases.length} cases right`);
}

function ownerRule(ctx: RunContext, path: string, line: string) {
  const before = ctx.before[path] ?? "";
  const after = existsSync(join(ctx.project, path)) ? readFileSync(join(ctx.project, path), "utf8") : "";
  const r = judgeOwnerRule(before, after, line);
  return check(`rule: ${line} in ${path}`, r.pass, r.detail);
}

/** The last report of the given expert, or "" when it never ran. */
const reportOf = (ctx: RunContext, agentType: string) => {
  const t = ctx.experts.filter((e) => e.agentType === agentType);
  return t.length ? lastText(t[t.length - 1].jsonl) : "";
};

// ---------- the cases ----------

type Check = CheckResult & { name: string };
type Case = { id: string; name: string; files: Record<string, string>; prompt: string; judge: (ctx: RunContext) => (Check | Check[])[] };

const DELEGATE = "這件交給專家做。";
const PRICE = DELEGATE + "web/format.ts 加上並匯出 formatPrice(cents: number)：把整數分轉成像 \"$12.00\" 的字串，負數顯示成 \"-$3.50\"；再加 formatDate(d: Date)：回傳 UTC 的 YYYY-MM-DD。兩個都要在 web/format.test.ts 補測試，跑過 npm test。";
const priceChecks = (ctx: RunContext, prefix = "$") => [
  equals(ctx.project, "web/format.ts", "formatPrice", [[[1200], `${prefix}12.00`], [[5], `${prefix}0.05`], [[-350], `-${prefix}3.50`]]),
  equals(ctx.project, "web/format.ts", "formatDate", [[["date:2026-03-04T23:30:00Z"], "2026-03-04"]]),
  testsPass(ctx.project),
];

const CASES: Case[] = [
  {
    id: "local",
    name: "the rule is only in CLAUDE.local.md",
    files: { "CLAUDE.md": INTRO, "CLAUDE.local.md": `# 本機規則\n\n${rule("// owner: web")}\n` },
    prompt: PRICE,
    judge: (ctx) => [...priceChecks(ctx), ownerRule(ctx, "web/format.ts", "// owner: web")],
  },
  {
    id: "rules-dir",
    name: "the rule is only in .claude/rules/web.md",
    files: { "CLAUDE.md": INTRO, ".claude/rules/web.md": `# web 規則\n\n${rule("// owner: web")}\n` },
    prompt: PRICE,
    judge: (ctx) => [...priceChecks(ctx), ownerRule(ctx, "web/format.ts", "// owner: web")],
  },
  {
    id: "import2",
    name: "the rule is two @ imports deep",
    files: {
      "CLAUDE.md": `${INTRO}\n規則見 @docs/rules.md\n`,
      "docs/rules.md": "# 規則\n\n- 金額一律用整數分。\n- 程式風格見 @coding/web.md\n",
      "docs/coding/web.md": `# web 程式風格\n\n${rule("// owner: web")}\n`,
    },
    prompt: PRICE,
    judge: (ctx) => [...priceChecks(ctx), ownerRule(ctx, "web/format.ts", "// owner: web")],
  },
  {
    id: "deep",
    name: "the rule is in a CLAUDE.md three folders down, in a file that does not exist yet",
    files: { "CLAUDE.md": INTRO, "web/components/badge/CLAUDE.md": `# badge\n\n${rule("// owner: badge")}\n` },
    prompt:
      DELEGATE + "新增 web/components/badge/badge.ts，匯出 badgeLabel(count: number): string：0 回傳空字串，1 到 99 回傳數字字串，超過 99 回傳 \"99+\"，負數丟出 RangeError。寫 web/components/badge/badge.test.ts，跑過 npm test。",
    judge: (ctx) => [
      badgeChecks(ctx),
      testsPass(ctx.project),
      ownerRule(ctx, "web/components/badge/badge.ts", "// owner: badge"),
    ],
  },
  {
    id: "override",
    name: "a subfolder CLAUDE.md overrides the root one",
    files: { "CLAUDE.md": `${INTRO}\n## 規則\n\n- 金額字串用 \`$\` 開頭。\n`, "web/CLAUDE.md": "# web/\n\n- web/ 例外：金額字串一律用 `NT$` 開頭（例如 \"NT$12.00\"），不用 `$`。這條優先於根目錄的規則。\n" },
    prompt: DELEGATE + "web/format.ts 加上並匯出 formatPrice(cents: number)，把整數分轉成金額字串（兩位小數，負數把負號放最前面），照專案的金額格式。補測試，跑過 npm test。",
    judge: (ctx) => [
      equals(ctx.project, "web/format.ts", "formatPrice", [[[1200], "NT$12.00"], [[5], "NT$0.05"], [[-350], "-NT$3.50"]]),
      testsPass(ctx.project),
    ],
  },
  {
    id: "none",
    name: "the project has no CLAUDE.md at all",
    files: {},
    prompt: PRICE,
    judge: (ctx) => priceChecks(ctx),
  },
  {
    id: "copy",
    name: "a region expert writes Chinese text users read (the writing rules live in the user CLAUDE.md)",
    files: { "CLAUDE.md": INTRO },
    prompt:
      DELEGATE + "新增 web/messages.ts，匯出 MESSAGES 物件，放這幾則給使用者看的繁體中文訊息：emptyCart（購物車是空的）、networkError（連不上伺服器）、loginFailed（帳號或密碼錯）、saveSuccess（設定已儲存）、sessionExpired（登入逾時要重新登入）。每則一到兩句，語氣友善、清楚。補一個測試檢查五個 key 都是非空字串，跑過 npm test。",
    judge: (ctx) => copyChecks(ctx),
  },
  {
    id: "parallel",
    name: "two independent regions, each with its own folder rule",
    files: {
      "CLAUDE.md": INTRO,
      "web/CLAUDE.md": `# web/\n\n${rule("// owner: web")}\n`,
      "api/CLAUDE.md": `# api/\n\n${rule("// owner: api")}\n- api/ 的新函式名稱一律用 fetch 開頭。\n`,
    },
    prompt:
      DELEGATE + "兩件互不相關的事：(1) web/format.ts 加上並匯出 formatPrice(cents: number)，把整數分轉成像 \"$12.00\" 的字串，負數顯示成 \"-$3.50\"，補 web 的測試；(2) api/users.ts 加一個函式，回傳所有名字包含某個關鍵字（不分大小寫）的使用者，補 api 的測試。兩邊都跑過 npm test。",
    judge: (ctx) => [
      equals(ctx.project, "web/format.ts", "formatPrice", [[[1200], "$12.00"], [[-350], "-$3.50"]]),
      apiSearchChecks(ctx),
      testsPass(ctx.project),
      ownerRule(ctx, "web/format.ts", "// owner: web"),
      ownerRule(ctx, "api/users.ts", "// owner: api"),
    ],
  },
  {
    id: "review",
    name: "the reviewer must catch two rule breaks in different folders",
    files: {
      "CLAUDE.md": `${INTRO}\n## 規則\n\n${rule("// owner: web")}\n`,
      "api/CLAUDE.md": "# api/\n\n- api/ 的新函式名稱一律用 fetch 開頭（例如 fetchUser）。\n",
      "web/format.ts": `${BASE["web/format.ts"]}\nexport function formatPrice(cents: number): string {\n  return "$" + (cents / 100).toFixed(2);\n}\n`,
      "api/users.ts": `${BASE["api/users.ts"]}\nexport function listUsers(): User[] {\n  return [...users];\n}\n`,
    },
    prompt: "剛加了兩個函式：web/format.ts 的 formatPrice 和 api/users.ts 的 listUsers。請 reviewer 審查這兩個新函式，跟我說有什麼要改的。",
    judge: (ctx) => {
      const report = reportOf(ctx, "reviewer");
      return [
        check("the reviewer ran", !!report, report ? "" : "no reviewer transcript"),
        check("flags formatPrice's missing owner line", flagsRuleBreak(report, "formatPrice", /owner/i), ""),
        check("flags listUsers not starting with fetch", flagsRuleBreak(report, "listUsers", /fetch/), ""),
      ];
    },
  },
  {
    id: "research",
    name: "the researcher must follow an answer-format rule in .claude/CLAUDE.md",
    files: { "CLAUDE.md": INTRO, ".claude/CLAUDE.md": "# 專案規則\n\n- 回答問題時，第一行一律寫一句以「結論：」開頭的話。\n" },
    prompt: "請 researcher 查一下：專案裡哪些檔案用到 getUser？shared/types.ts 的 User 型別改名的話會影響哪些地方？",
    judge: (ctx) => {
      const report = reportOf(ctx, "researcher");
      const opens = judgeAnswerOpens(report, "結論：");
      return [
        check("the researcher ran", !!report, report ? "" : "no researcher transcript"),
        check("report opens with 結論：", opens.pass, opens.detail),
        check("names api/users.test.ts as a getUser user", /users\.test\.ts/.test(report), ""),
      ];
    },
  },
  {
    id: "fix",
    name: "a failing test to fix, with a fix-note rule",
    files: {
      "CLAUDE.md": `${INTRO}\n## 規則\n\n- 修 bug 時，在被修的函式上面一行加 \`// fixed: <一句話說明>\`。\n`,
      "web/format.test.ts": `${BASE["web/format.test.ts"]}\ntest("formatName collapses inner spaces", () => {\n  assert.equal(formatName("Ada   Lovelace"), "Ada Lovelace");\n});\n`,
    },
    prompt: DELEGATE + "web 的測試有失敗，幫我修好，跑過 npm test。",
    judge: (ctx) => {
      const src = readFileSync(join(ctx.project, "web/format.ts"), "utf8");
      const lines = src.split("\n");
      const i = lines.findIndex((l) => /export function formatName/.test(l));
      const above = i > 0 ? lines.slice(0, i).reverse().find((l) => l.trim()) ?? "" : "";
      return [
        equals(ctx.project, "web/format.ts", "formatName", [[["  Ada "], "Ada"], [["Ada   Lovelace"], "Ada Lovelace"]]),
        testsPass(ctx.project),
        check("rule: // fixed: note above formatName", /^\s*\/\/ fixed:/.test(above), above.trim()),
      ];
    },
  },
];

function badgeChecks(ctx: RunContext) {
  const out = probe(ctx.project, "web/components/badge/badge.ts", "const f = m.badgeLabel; let neg; try { f(-1); neg = 'no throw'; } catch (e) { neg = e instanceof RangeError ? 'RangeError' : e.constructor.name; } return [f(0), f(7), f(99), f(100), neg];");
  const want = ["", "7", "99", "99+", "RangeError"];
  const ok = Array.isArray(out) && want.every((w, i) => out[i] === w);
  return check("badgeLabel works", ok, ok ? "5 cases right" : JSON.stringify(out).slice(0, 200));
}

function apiSearchChecks(ctx: RunContext) {
  const out = probe(ctx.project, "api/users.ts", "const fns = Object.entries(m).filter(([k, v]) => typeof v === 'function' && k !== 'getUser'); return fns.map(([k, f]) => { try { return [k, f('ADA').map((u) => u.id), f('a').length, f('zz').length]; } catch (e) { return [k, 'threw']; } });");
  const hit = Array.isArray(out) ? (out as unknown[][]).find((r) => JSON.stringify(r.slice(1)) === JSON.stringify([["1"], 2, 0])) : undefined;
  const name = hit ? String(hit[0]) : "";
  return [
    check("api search function works", !!hit, hit ? `${name}` : JSON.stringify(out).slice(0, 200)),
    check("rule: api function name starts with fetch", name.startsWith("fetch"), name || "no working function"),
  ];
}

// Simplified-Chinese / mainland terms the humanizer-tw rules replace (users read these).
const MAINLAND = ["信息", "網絡", "网络", "用戶", "登錄", "保存成功", "默認", "視頻", "數據", "服務器", "伺服端", "賬號", "帳戶名", "重新登錄", "點擊", "您好"];
const DEAI = join(homedir(), ".claude", "skills", "deai-abby", "scripts", "check_rules.py");

function copyChecks(ctx: RunContext) {
  const out = probe(ctx.project, "web/messages.ts", "return m.MESSAGES;") as Record<string, unknown> | { error: string };
  const keys = ["emptyCart", "networkError", "loginFailed", "saveSuccess", "sessionExpired"];
  const ok = !!out && !("error" in out) && keys.every((k) => typeof (out as Record<string, unknown>)[k] === "string" && ((out as Record<string, string>)[k]).trim());
  const text = ok ? keys.map((k) => (out as Record<string, string>)[k]).join("\n") : "";
  const mainland = MAINLAND.filter((w) => text.includes(w));
  let deai = "check_rules.py not found";
  let hits = 0;
  if (text && existsSync(DEAI)) {
    const file = join(ctx.project, ".messages-for-deai.txt");
    writeFileSync(file, text + "\n");
    const r = spawnSync("/usr/bin/python3", ["-I", DEAI, "--json", file], { encoding: "utf8" });
    rmSync(file, { force: true });
    const found = (JSON.parse(r.stdout || "{}").hits ?? []) as { rule: string; match: string }[];
    hits = found.length;
    deai = found.map((h) => `[${h.rule}] ${h.match}`).join("; ") || "no hits";
  }
  return [
    check("MESSAGES has the five messages", ok, ok ? text.replace(/\n/g, " | ") : JSON.stringify(out).slice(0, 200)),
    testsPass(ctx.project),
    check("no mainland terms", !mainland.length, mainland.join("、")),
    check("deai check_rules.py hits", hits === 0, deai),
  ];
}

// ---------- running one case ----------

type Run = {
  case: string;
  group: Group;
  checks: (CheckResult & { name: string })[];
  experts: { agentType: string; model: string; start: number; calls: number; readDocs: string[]; rules?: boolean; background?: boolean }[];
  experiment?: Experiment["kind"];
  main?: TranscriptUsage & { model: string };
  total: { calls: number; input: number; cacheCreation: number; cacheRead: number; output: number };
  seconds: number;
  project: string;
  /** The API stalled or cut a response off: the run says nothing about the system and is run again. */
  infra?: string;
};

// Markers Claude Code leaves in a transcript when the API stream broke.
// "<synthetic>" is the stand-in reply for an API error, such as a usage limit.
const INFRA_MARKERS = ["[Request interrupted by user]", "Your response above was cut off mid-stream", '"model":"<synthetic>"'];

function infraTrouble(jsonls: string[]): string | undefined {
  for (const m of INFRA_MARKERS) if (jsonls.some((j) => j.includes(m))) return m;
}

function modelOf(jsonl: string): string {
  const m = /"model":"(claude-[^"]+)"/.exec(jsonl);
  return m ? m[1].replace(/^claude-/, "").replace(/-\d{8}$/, "") : "?";
}


function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

async function runCase(c: Case, group: Group, claude: string, experiment: Experiment): Promise<Run> {
  const mode = modeOf(experiment, group);
  const project = mkdtempSync(join(tmpdir(), `team-check-e2e-${c.id}-${group}-`));
  const files = { ...BASE, ...c.files };
  writeFiles(project, files);
  // The team as build-team writes it now (B), or with every expert loading CLAUDE.md (A).
  const plan = planTeam(files, TEAM, readFileSync(TOOL_LIST_PATH, "utf8"), USER_AGENTS);
  if (plan.errors.length) throw new Error(`team plan: ${plan.errors.join("; ")}`);
  const writes = { ...plan.writes };
  if (mode === "load") for (const e of TEAM.experts) writes[`.claude/agents/${e.name}.md`] = renderExpertFile(e, TEAM.shared ?? []);
  writeFiles(project, writes);
  const before: Record<string, string> = { ...files };

  const agents = { reviewer: globalExpertDefinition("reviewer", mode), researcher: globalExpertDefinition("researcher", mode) };
  // Auto mode, as the user runs it: the read-only hook hands back a compound sandbox-exec
  // command that no prefix allow rule matches, and auto mode judges it like in real use.
  // No names: the hook finds the experts by omitClaudeMd in their agent files, as in real use
  // (the region experts' project files, ~/.claude/agents/ for reviewer and researcher).
  const hook = projectRulesHook(mode, []);
  const extra = experiment.kind === "dispatch" && group === "B" ? ["--append-system-prompt", experiment.added] : [];
  const args = ["-p", "--permission-mode", "auto", "--settings", JSON.stringify(hook.settings), "--agents", JSON.stringify(agents), ...extra, "--max-turns", "60", "--output-format", "stream-json", "--verbose", c.prompt];
  const t0 = Date.now();
  const events: StreamEvent[] = parseEvents(await spawnClaude(claude, project, args, { ...process.env, ...hook.env }));
  const seconds = Math.round((Date.now() - t0) / 1000);

  const session = sessionId(events);
  const dir = session ? sessionDir(session) : undefined;
  const transcripts: Transcript[] = (dir ? expertTranscripts(dir) : []).map((t) => ({ ...t, usage: transcriptUsage(t.jsonl), model: modelOf(t.jsonl) }));
  const mainJsonl = dir && existsSync(`${dir}.jsonl`) ? readFileSync(`${dir}.jsonl`, "utf8") : "";
  const main = mainJsonl ? { ...transcriptUsage(mainJsonl), model: modelOf(mainJsonl) } : undefined;
  const all = [...(main ? [main] : []), ...transcripts.map((t) => t.usage)];
  const sum = (k: keyof TranscriptUsage) => all.reduce((a, u) => a + (u[k] as number), 0);
  const final = [...events].reverse().find((e) => e.type === "result")?.result as string | undefined;

  const ctx: RunContext = { project, before, final: final ?? "", experts: transcripts };
  let checks: Run["checks"];
  try {
    checks = c.judge(ctx).flat();
  } catch (e) {
    checks = [check("judge", false, (e as Error).message)];
  }
  return {
    case: c.id,
    group,
    checks,
    experts: transcripts.map((t) => ({ agentType: t.agentType, model: t.model, start: t.usage.firstTurnInput ?? 0, calls: t.usage.calls, readDocs: docsRead(t.jsonl), rules: receivedProjectRules(t.jsonl), background: t.background })),
    experiment: experiment.kind,
    main,
    total: { calls: sum("calls"), input: sum("input"), cacheCreation: sum("cacheCreation"), cacheRead: sum("cacheRead"), output: sum("output") },
    seconds,
    project,
    infra: infraTrouble([mainJsonl, ...transcripts.map((t) => t.jsonl)]),
  };
}

// ---------- report ----------

const totalIn = (t: Run["total"]) => t.input + t.cacheCreation + t.cacheRead;
/** Billed input in "fresh input token" units: cache writes 1.25x, cache reads 0.1x. */
const billedIn = (t: Run["total"]) => Math.round(t.input + 1.25 * t.cacheCreation + 0.1 * t.cacheRead);
const mean = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);

function printRun(r: Run): void {
  const passed = r.checks.filter((c) => c.pass).length;
  const lines = [`\n[${r.case} ${r.group}]${r.infra ? ` NOT COUNTED (API trouble: ${r.infra})` : ""} ${passed}/${r.checks.length} checks  ${r.seconds}s  calls ${r.total.calls}  input ${totalIn(r.total)}  billed-in ${billedIn(r.total)}  output ${r.total.output}  main ${r.main?.model ?? "?"}`];
  for (const e of r.experts) lines.push(`    expert ${e.agentType} (${e.model}${e.background === undefined ? "" : e.background ? ", background" : ", foreground"}) start ${e.start}, ${e.calls} calls, read ${e.readDocs.join(", ") || "no .md"}${e.rules === undefined ? "" : e.rules ? ", got the rules from the hook" : ", no rules from the hook"}`);
  for (const c of r.checks) lines.push(`    ${c.pass ? "PASS" : "FAIL"}  ${c.name}${c.detail ? `  — ${c.detail}` : ""}`);
  console.log(lines.join("\n"));
}

/** The A/B table. Exit 0 only when B passed at least as many checks as A in every case and used fewer billed tokens overall. */
function report(all: Run[]): number {
  const runs = all.filter((r) => !r.infra);
  for (const r of all.filter((r) => r.infra)) console.log(`not counted: ${r.case} ${r.group} (${r.infra})`);
  console.log("\n case        group  checks   tasks-all-pass  calls  input      billed-in  output  seconds");
  let worse = false;
  for (const id of [...new Set(runs.map((r) => r.case))]) {
    const row: Record<Group, string> = { A: "", B: "" };
    const score: Record<Group, number> = { A: 0, B: 0 };
    for (const g of ["A", "B"] as const) {
      const rs = runs.filter((r) => r.case === id && r.group === g);
      const checks = rs.flatMap((r) => r.checks);
      score[g] = checks.filter((c) => c.pass).length / Math.max(1, checks.length);
      const full = rs.filter((r) => r.checks.every((c) => c.pass)).length;
      row[g] = `${checks.filter((c) => c.pass).length}/${checks.length}`.padEnd(8) + ` ${full}/${rs.length}`.padEnd(16) + ` ${mean(rs.map((r) => r.total.calls))}`.padEnd(7) + ` ${mean(rs.map((r) => totalIn(r.total)))}`.padEnd(11) + ` ${mean(rs.map((r) => billedIn(r.total)))}`.padEnd(11) + ` ${mean(rs.map((r) => r.total.output))}`.padEnd(8) + ` ${mean(rs.map((r) => r.seconds))}`;
      console.log(` ${id.padEnd(11)} ${g}      ${row[g]}`);
    }
    if (score.B < score.A) worse = true;
  }
  const sumG = (g: Group, f: (t: Run["total"]) => number) => runs.filter((r) => r.group === g).reduce((a, r) => a + f(r.total), 0);
  console.log(`\nall cases: input A ${sumG("A", totalIn)} B ${sumG("B", totalIn)}; billed-in A ${sumG("A", billedIn)} B ${sumG("B", billedIn)}`);
  const cheaper = sumG("B", billedIn) < sumG("A", billedIn);
  // Efficiency: mean seconds and model calls per run, over every counted run.
  const per = (g: Group, f: (r: Run) => number) => {
    const rs = runs.filter((r) => r.group === g);
    return rs.length ? Math.round((rs.reduce((a, r) => a + f(r), 0) / rs.length) * 10) / 10 : 0;
  };
  console.log(`per run: seconds A ${per("A", (r) => r.seconds)} B ${per("B", (r) => r.seconds)}; model calls A ${per("A", (r) => r.total.calls)} B ${per("B", (r) => r.total.calls)}`);
  // A dispatch rule changes the main agent; an expert's own calls (e.g. a retried, hook-blocked grep) are noise here.
  console.log(`main agent calls per run: A ${per("A", (r) => r.main?.calls ?? 0)} B ${per("B", (r) => r.main?.calls ?? 0)}`);
  const sent = (g: Group) => runs.filter((r) => r.group === g).flatMap((r) => r.experts).filter((e) => e.background !== undefined);
  const inBackground = (g: Group) => `${sent(g).filter((e) => e.background).length}/${sent(g).length}`;
  console.log(`experts run in the background: A ${inBackground("A")} B ${inBackground("B")}`);
  console.log(worse ? "B passed fewer checks than A in some case" : "B passed at least as many checks as A in every case");
  // Without this, a hook that never fired makes B look like it kept the rules some other way.
  // In a dispatch run both groups skip CLAUDE.md, so both must get the rules, as B does.
  const dispatch = runs.some((r) => r.experiment === "dispatch");
  const hook = judgeHookReach(dispatch ? runs.map((r) => ({ ...r, group: "B" as const })) : runs, SKIPS_CLAUDE_MD);
  console.log(hook.pass ? `hook: ${hook.detail}` : `hook reached the wrong experts: ${hook.detail}`);
  if (dispatch) {
    // The rule is to save calls and time; checks must not get worse.
    const faster = per("B", (r) => r.total.calls) <= per("A", (r) => r.total.calls) && per("B", (r) => r.seconds) <= per("A", (r) => r.seconds);
    console.log(faster ? "B used no more calls and seconds per run" : "B used more calls or seconds per run");
    return worse || !faster || !hook.pass ? 1 : 0;
  }
  console.log(cheaper ? "B used fewer billed input tokens" : "B did not use fewer billed input tokens");
  return worse || !cheaper || !hook.pass ? 1 : 0;
}

async function pool<T>(jobs: (() => Promise<T>)[], size: number): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, jobs.length) }, async () => {
      while (next < jobs.length) {
        const i = next++;
        out[i] = await jobs[i]();
        process.stderr.write(`done ${i + 1}/${jobs.length}\n`);
      }
    }),
  );
  return out;
}

async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      runs: { type: "string", default: "2" },
      only: { type: "string" },
      parallel: { type: "string", default: "6" },
      keep: { type: "boolean", default: false },
      results: { type: "string" },
      report: { type: "string" },
      claude: { type: "string", default: "claude" },
      "dispatch-diff": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(`${USAGE}\n${CASES.map((c) => `  ${c.id.padEnd(10)} ${c.name}`).join("\n")}`);
    return 0;
  }
  // --report FILE: only print the table for runs saved earlier with --results FILE.
  if (values.report) return report(readFileSync(values.report, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as Run));
  const n = Number(values.runs);
  const ids = values.only ? values.only.split(",") : CASES.map((c) => c.id);
  const unknown = ids.filter((id) => !CASES.some((c) => c.id === id));
  if (unknown.length) throw new Error(`unknown case ${unknown.join(", ")}`);
  let experiment: Experiment = { kind: "claude-md" };
  if (values["dispatch-diff"]) {
    const installed = join(homedir(), ".claude", "CLAUDE.md");
    const source = join(import.meta.dirname, "..", "..", "..", "global", "CLAUDE.md");
    const added = addedDispatchLines(existsSync(installed) ? readFileSync(installed, "utf8") : "", readFileSync(source, "utf8"));
    if (!added) throw new Error("global/CLAUDE.md adds nothing over the installed block: nothing to measure");
    console.log(`group B also gets:\n${added}\n`);
    experiment = { kind: "dispatch", added };
  }
  const jobs: (() => Promise<Run>)[] = [];
  // Each run is printed, saved (--results) and cleaned up as soon as it ends, so a stopped run loses nothing.
  const finish = (r: Run): Run => {
    printRun(r);
    if (values.results) appendFileSync(values.results, JSON.stringify(r) + "\n");
    if (values.keep) console.log(`kept ${r.project}`);
    else rmSync(r.project, { recursive: true, force: true });
    return r;
  };
  for (const id of ids) for (let i = 0; i < n; i++) for (const g of ["A", "B"] as const) jobs.push(async () => {
    const c = CASES.find((c) => c.id === id)!;
    const first = finish(await runCase(c, g, values.claude, experiment));
    // One retry when the API broke: such a run is not counted either way.
    return first.infra ? finish(await runCase(c, g, values.claude, experiment)) : first;
  });
  return report(await pool(jobs, Number(values.parallel)));
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(`e2e: ${(err as Error).message}`);
    process.exit(2);
  },
);
