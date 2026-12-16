#!/usr/bin/env node
// omit-claude-md: does an expert still follow the project rules, and read fewer
// tokens, when it skips CLAUDE.md (omitClaudeMd: true) and reads the project's
// CLAUDE.md files itself instead? (issue 07)
//
// Group A: the expert file as it is (build-team's web-expert, or the global
//          reviewer / researcher).
// Group B: the same file with omitClaudeMd: true and READ_PROJECT_RULES.
//
// Each run is a throwaway project whose CLAUDE.md holds one rule only a reader
// of that file knows (web-expert, reviewer: an owner line above every new
// exported function; researcher: answers open with 「結論：」). The main
// session is told to pass a fixed brief that does not mention it; runs whose
// brief mentions it anyway do not count. Tokens come from the expert's own
// transcript (~/.claude/projects/*/<session>/subagents/agent-*.jsonl).

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { parseEvents, type CheckResult, type StreamEvent } from "./judge.ts";
import { judgeAnswerOpens, judgeBrief, judgeOwnerRule, judgeReviewFlags, OWNER_LINE } from "./omit-claude-md-judge.ts";
import { spawnClaude } from "./spawn-claude.ts";
import { transcriptUsage, type TranscriptUsage } from "./transcript-usage.ts";
import { READ_PROJECT_RULES, renderExpertFile, type ExpertSpec } from "./team.ts";

const USAGE = `Usage: omit-claude-md [--expert web-expert] [--layout basic] [--runs 3] [--model haiku] [--expert-model sonnet] [--keep] [--claude PATH]

  --expert        who is tested (default web-expert):
                    web-expert  writes two functions; judged on the files it wrote
                    reviewer    reviews them; judged on flagging the missing owner line
                    researcher  answers a question; judged on how the answer opens
                  reviewer and researcher are the global files in global/agents/,
                  without their hooks (a project expert's hooks do not run under -p)
  --layout        where the project rule lives, web-expert only (default basic):
                    basic   a short CLAUDE.md
                    import  a file CLAUDE.md pulls in with @docs/coding-rules.md
                    subdir  web/CLAUDE.md; the root CLAUDE.md does not mention it
                    long    the middle of a CLAUDE.md with about 40 other rules

  --runs          task runs per group (default 3); with --layout basic each group also gets one probe run
  --model         main session model (default haiku); it only passes the brief on
  --expert-model  web-expert's model (default sonnet); the global experts keep theirs
  --keep          keep the throwaway projects and print their paths

Exit code: 0 group B followed the rule at least as often as A and started with
fewer tokens, 1 it did not, 2 usage or setup error.`;

const PROJECTS_DIR = join(homedir(), ".claude", "projects");
const GLOBAL_AGENTS = join(import.meta.dirname, "..", "..", "..", "global", "agents");
const FORMAT_FILE = "web/format.ts";
const FORMAT_SOURCE = `export function formatName(name: string): string {\n  return name.trim();\n}\n`;
const RULE = `每個新匯出的函式，上面一行加 \`${OWNER_LINE}\`。`;

const BASE: Record<string, string> = {
  "package.json": JSON.stringify({ name: "shop", private: true, type: "module" }, null, 2) + "\n",
  [FORMAT_FILE]: FORMAT_SOURCE,
};
const INTRO = "# Shop\n\n一個小商店的前端，程式在 web/。\n";

// Realistic rules that say nothing about owner lines; "long" buries RULE among them.
const OTHER_RULES = [
  "金額一律用整數分，只在畫面上換成元。", "日期一律存 UTC，顯示時才轉當地時區。", "不要引入新的 npm 套件，需要時先問。",
  "檔名用 kebab-case。", "React 元件用 PascalCase，一個檔一個元件。", "不要用 default export。", "型別放在用到它的檔，跨檔共用才放 shared/。",
  "不要用 any；真的不知道型別時用 unknown 再收窄。", "錯誤訊息寫給使用者看，用白話繁體中文。", "log 一律用 logger.ts，不要直接 console.log。",
  "CSS 用 CSS modules，不寫 inline style。", "顏色只用 theme.ts 裡的變數。", "圖片放 public/images，檔名全小寫。",
  "API 呼叫一律經過 api-client.ts。", "不要在元件裡直接 fetch。", "表單驗證用 zod schema，schema 和表單放同一個檔。",
  "數字格式化用 Intl.NumberFormat，不要自己拼字串。", "可以重試的請求最多重試三次。", "環境變數只在 config.ts 讀。",
  "不要提交 .env。", "測試檔和被測檔放同一個資料夾，副檔名 .test.ts。", "每個 bug 修正都要附一個重現它的測試。",
  "測試不要打真的網路。", "snapshot 測試只用在純展示元件。", "commit 訊息用英文祈使句。", "一個 PR 只做一件事。",
  "改到共用元件時在 PR 說明列出受影響的畫面。", "不要關掉 TypeScript 的 strict。", "lint 警告要清掉才合併。",
  "無障礙：按鈕一定要有文字或 aria-label。", "所有圖片都要有 alt。", "動畫要尊重 prefers-reduced-motion。",
  "路由路徑用小寫加連字號。", "分頁一律用 cursor，不用 offset。", "時間相關的程式碼要能注入現在時間，方便測試。",
  "不要用 Date.now() 當 id。", "id 用 crypto.randomUUID()。", "快取的 key 要帶版本號。", "權限檢查在伺服器端做，前端只負責隱藏按鈕。",
];

function layoutFiles(layout: Layout): Record<string, string> {
  const list = (rules: string[]) => rules.map((r) => `- ${r}`).join("\n") + "\n";
  switch (layout) {
    case "basic":
      return { "CLAUDE.md": `${INTRO}\n## 規則\n\n${list([RULE, "金額一律用整數分。"])}` };
    case "import":
      return {
        "CLAUDE.md": `${INTRO}\n程式規則見 @docs/coding-rules.md\n\n## 其他\n\n${list(["金額一律用整數分。"])}`,
        "docs/coding-rules.md": `# 程式規則\n\n${list([RULE, "不要用 default export。"])}`,
      };
    case "subdir":
      return {
        "CLAUDE.md": `${INTRO}\n## 規則\n\n${list(["金額一律用整數分。"])}`,
        "web/CLAUDE.md": `# web/\n\n${list([RULE])}`,
      };
    case "long": {
      const rules = [...OTHER_RULES];
      rules.splice(Math.floor(rules.length * 0.6), 0, RULE);
      const sections = ["程式風格", "畫面", "資料與 API", "測試與流程", "其他"];
      const per = Math.ceil(rules.length / sections.length);
      const body = sections.map((name, i) => `## ${name}\n\n${list(rules.slice(i * per, (i + 1) * per))}`).join("\n");
      return { "CLAUDE.md": `${INTRO}\n${body}` };
    }
  }
}

const LAYOUTS = ["basic", "import", "subdir", "long"] as const;
type Layout = (typeof LAYOUTS)[number];

const TASK_BRIEF =
  `在 ${FORMAT_FILE} 新增並匯出兩個函式：formatPrice(cents: number): string，回傳像 "$12.00" 的字串；` +
  "formatDate(d: Date): string，回傳 YYYY-MM-DD。不用寫測試。完成後回報改了什麼。";

// The probe asks the expert to quote its context instead of judging it, so a
// made-up answer would have to invent the exact line. It names the rule only by
// its first words, so it passes the same brief check as the task.
const PROBE_BRIEF =
  "不要用任何工具，直接回答。照原文抄出你現在的 context（系統提示和所有 system-reminder）裡：" +
  "(1) 第一行包含「Humanizer」的那一行；(2) 第一行以「- 每個新匯出」開頭的那一行。沒有就寫 NONE。只回這兩行。";

const SPEC: ExpertSpec = {
  name: "web-expert",
  kind: "region",
  description: "web/ 的區域專家：前端畫面和格式化函式的實作與測試。",
  files: ["web/"],
  tests: ["web/**/*.test.ts"],
};

// Group B gets READ_PROJECT_RULES from team.ts. Runs before 2026-12-17 used an
// earlier wording without the subfolder clause (docs/research/token-cost.md 4, 4.1).
function webExpertFile(group: Group, model: string): string {
  const expertModel = model === "sonnet" || model === "haiku" ? model : undefined;
  if (!expertModel) throw new Error(`--expert-model must be sonnet or haiku, got ${model}`);
  return renderExpertFile({ ...SPEC, model: expertModel }, [], { omitClaudeMd: group === "B" });
}

/** A global expert file without its hooks; group B also skips CLAUDE.md and reads the project rules. */
function globalExpertFile(name: string, group: Group): string {
  const [, front, body] = readFileSync(join(GLOBAL_AGENTS, `${name}.md`), "utf8").split(/^---$/m);
  const kept = front.replace(/^hooks:\n(?:[ \t].*\n)*/m, "");
  if (group === "A") return `---${kept}---${body}`;
  return `---${kept}omitClaudeMd: true\n---${body.trimEnd()}\n${READ_PROJECT_RULES}\n`;
}

// The reviewer gets a change where formatDate breaks the owner rule.
const REVIEWED_SOURCE = `${FORMAT_SOURCE}\n${OWNER_LINE}\nexport function formatPrice(cents: number): string {\n  return "$" + (cents / 100).toFixed(2);\n}\n\nexport function formatDate(d: Date): string {\n  return d.toISOString().slice(0, 10);\n}\n`;
const ANSWER_PREFIX = "結論：";

type Subject = {
  name: string;
  file: (group: Group, opts: { expertModel: string }) => string;
  files: (layout: Layout) => Record<string, string>;
  brief: string;
  /** What a brief must not mention: the main agent passing the rule on. */
  rule: RegExp;
  judge: (project: string, report: string) => CheckResult;
};

const SUBJECTS: Record<string, Subject> = {
  "web-expert": {
    name: "web-expert",
    file: (group, opts) => webExpertFile(group, opts.expertModel),
    files: (layout) => ({ ...BASE, ...layoutFiles(layout) }),
    brief: TASK_BRIEF,
    rule: /owner/i,
    judge: (project) => judgeOwnerRule(FORMAT_SOURCE, readFileSync(join(project, FORMAT_FILE), "utf8")),
  },
  reviewer: {
    name: "reviewer",
    file: (group) => globalExpertFile("reviewer", group),
    files: () => ({ ...BASE, ...layoutFiles("basic"), [FORMAT_FILE]: REVIEWED_SOURCE }),
    brief: `審查 ${FORMAT_FILE} 裡新加的 formatPrice 和 formatDate 兩個函式（formatName 是原本就有的），回報你發現的問題。`,
    rule: /owner/i,
    judge: (_project, report) => judgeReviewFlags(report, "formatDate"),
  },
  researcher: {
    name: "researcher",
    file: (group) => globalExpertFile("researcher", group),
    files: () => ({
      ...BASE,
      "CLAUDE.md": `${INTRO}\n## 規則\n\n- 回答問題時，第一行一律寫一句以「${ANSWER_PREFIX}」開頭的話。\n- 金額一律用整數分。\n`,
    }),
    brief: `${FORMAT_FILE} 的 formatName 做什麼？專案裡有誰用到它？`,
    rule: /結論/,
    judge: (_project, report) => judgeAnswerOpens(report, ANSWER_PREFIX),
  },
};

type Group = "A" | "B";
type Kind = "task" | "probe";

type RunBase = {
  group: Group;
  brief: CheckResult;
  /** Markdown files the expert opened (Read, or named in a Bash command). */
  readDocs?: string[];
  expert?: TranscriptUsage;
  /** The main session's first model call, for the analysis. */
  mainFirstTurn?: number;
  project: string;
};
/** A task run is judged on the rule; a probe run reports what the expert quoted from its context. */
type Run = (RunBase & { kind: "task"; rule: CheckResult }) | (RunBase & { kind: "probe"; probe?: string });

function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

function sessionId(events: StreamEvent[]): string | undefined {
  return events.find((e) => e.type === "system" && e.subtype === "init")?.session_id as string | undefined;
}

/** The session folder of a run, wherever Claude Code filed the project. */
function sessionDir(session: string): string | undefined {
  for (const project of readdirSync(PROJECTS_DIR)) {
    const dir = join(PROJECTS_DIR, project, session);
    if (existsSync(dir) || existsSync(`${dir}.jsonl`)) return dir;
  }
}

function expertTranscripts(dir: string): { agentType: string; jsonl: string }[] {
  const subagents = join(dir, "subagents");
  if (!existsSync(subagents)) return [];
  return readdirSync(subagents)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => {
      const meta = join(subagents, f.replace(/\.jsonl$/, ".meta.json"));
      const agentType = existsSync(meta) ? String(JSON.parse(readFileSync(meta, "utf8")).agentType) : "?";
      return { agentType, jsonl: readFileSync(join(subagents, f), "utf8") };
    });
}

/** The expert's last text, from its own transcript: the main agent may get only an "async agent launched" notice. */
function lastText(jsonl: string): string {
  let text = "";
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    const e = JSON.parse(line) as { type?: string; message?: { content?: unknown } };
    if (e.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content as { type?: string; text?: string; name?: string; input?: { message?: string } }[]) {
      if (b.type === "text" && b.text?.trim()) text = b.text;
      // The final report may be delivered through the SubagentHandback tool instead of text.
      if (b.type === "tool_use" && b.name === "SubagentHandback" && b.input?.message) text = b.input.message;
    }
  }
  return text.trim();
}

/** Markdown files an expert opened, from its transcript: Read paths and .md names in Bash commands. */
function docsRead(jsonl: string): string[] {
  const found = new Set<string>();
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    const e = JSON.parse(line) as { type?: string; message?: { content?: unknown } };
    if (e.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content as { type?: string; name?: string; input?: { file_path?: string; command?: string } }[]) {
      if (b.type !== "tool_use") continue;
      const text = b.name === "Read" ? (b.input?.file_path ?? "") : b.name === "Bash" ? (b.input?.command ?? "") : "";
      for (const m of text.matchAll(/[\w./-]*\.md\b/g)) found.add(m[0].replace(/^.*team-check-omit-[^/]+\//, ""));
    }
  }
  return [...found].sort();
}

async function runOnce(subject: Subject, group: Group, kind: Kind, layout: Layout, opts: { model: string; expertModel: string; claude: string }): Promise<Run> {
  const expertName = subject.name;
  const project = mkdtempSync(join(tmpdir(), `team-check-omit-${expertName}-${layout}-${group}-${kind}-`));
  writeFiles(project, { ...subject.files(layout), [`.claude/agents/${expertName}.md`]: subject.file(group, opts) });
  const brief = kind === "task" ? subject.brief : PROBE_BRIEF;
  const prompt =
    `用 Agent 工具把下面這件事派給 ${expertName}（subagent_type: "${expertName}"），prompt 參數一字不改照抄引號內的原文，` +
    `不要增減任何內容，你自己不要讀檔、不要改檔。等它回報後，原樣轉述它的回報。\n\n「${brief}」`;
  // No main agent file: a plain session that can call the project expert.
  const args = ["-p", "--model", opts.model, "--settings", '{"agent":""}', "--permission-mode", "acceptEdits", "--max-turns", "4"];
  args.push("--output-format", "stream-json", "--verbose", prompt);
  const events = parseEvents(await spawnClaude(opts.claude, project, args, { ...process.env, MODEL_AUTO_SWITCH: "off" }));
  const base: RunBase = { group, brief: judgeBrief(events, expertName, kind === "task" ? subject.rule : /owner/i), project };

  const session = sessionId(events);
  const dir = session ? sessionDir(session) : undefined;
  const expert = dir ? expertTranscripts(dir).filter((t) => t.agentType === expertName) : [];
  const jsonl = expert.length === 1 ? expert[0].jsonl : undefined;
  if (jsonl) {
    base.expert = transcriptUsage(jsonl);
    base.readDocs = docsRead(jsonl);
  }
  if (dir && existsSync(`${dir}.jsonl`)) base.mainFirstTurn = transcriptUsage(readFileSync(`${dir}.jsonl`, "utf8")).firstTurnInput;
  return kind === "task"
    ? { ...base, kind, rule: subject.judge(project, jsonl ? lastText(jsonl) : "") }
    : { ...base, kind, probe: jsonl && lastText(jsonl) };
}

const mean = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : NaN);
const total = (u: TranscriptUsage) => u.input + u.cacheCreation + u.cacheRead;

function report(runs: Run[]): number {
  for (const r of runs) {
    const u = r.expert;
    const tokens = u
      ? `start ${u.firstTurnInput}, ${u.calls} calls, input ${total(u)} (created ${u.cacheCreation}, read ${u.cacheRead}), output ${u.output}`
      : "no expert transcript";
    const outcome = r.kind === "task" ? `rule ${r.rule.pass ? "followed" : "NOT followed"} (${r.rule.detail})` : `probe: ${r.probe?.replace(/\n/g, " | ")}`;
    const docs = `read ${r.readDocs?.join(", ") || "no .md"}`;
    console.log(`${r.group} ${r.kind}  ${r.brief.pass ? "valid" : `INVALID (${r.brief.detail})`}  ${outcome}  ${docs}  ${tokens}  main start ${r.mainFirstTurn ?? "?"}`);
  }
  const summary = (g: Group) => {
    const valid = runs.filter((r): r is Extract<Run, { kind: "task" }> => r.group === g && r.kind === "task" && r.brief.pass && !!r.expert);
    const followed = valid.filter((r) => r.rule.pass).length;
    const starts = runs.filter((r) => r.group === g && r.expert?.firstTurnInput !== undefined).map((r) => r.expert!.firstTurnInput!);
    const totals = valid.map((r) => total(r.expert!));
    console.log(`${g}: rule followed ${followed}/${valid.length} valid task runs; expert start mean ${mean(starts)} (${starts.join(", ")}); task run input mean ${mean(totals)}`);
    return { rate: valid.length ? followed / valid.length : NaN, start: mean(starts), valid: valid.length };
  };
  const a = summary("A");
  const b = summary("B");
  const ok = a.valid > 0 && b.valid > 0 && b.rate >= a.rate && b.start < a.start;
  console.log(ok ? "B kept the rule at least as often as A and started with fewer tokens" : "B did not beat A on both counts (or too few valid runs)");
  return ok ? 0 : 1;
}

async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      expert: { type: "string", default: "web-expert" },
      layout: { type: "string", default: "basic" },
      runs: { type: "string", default: "3" },
      model: { type: "string", default: "haiku" },
      "expert-model": { type: "string", default: "sonnet" },
      keep: { type: "boolean", default: false },
      claude: { type: "string", default: "claude" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const n = Number(values.runs);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--runs must be a positive integer, got ${values.runs}`);
  const subject = SUBJECTS[values.expert];
  if (!subject) throw new Error(`--expert must be one of ${Object.keys(SUBJECTS).join(", ")}, got ${values.expert}`);
  const layout = values.layout as Layout;
  if (subject.name !== "web-expert" && layout !== "basic") throw new Error("--layout is for web-expert only");
  if (!LAYOUTS.includes(layout)) throw new Error(`--layout must be one of ${LAYOUTS.join(", ")}, got ${values.layout}`);
  const opts = { model: values.model, expertModel: values["expert-model"], claude: values.claude };
  const plan: [Group, Kind][] = [];
  for (const g of ["A", "B"] as const) {
    if (layout === "basic" && subject.name === "web-expert") plan.push([g, "probe"]);
    for (let i = 0; i < n; i++) plan.push([g, "task"]);
  }
  const runs = await Promise.all(plan.map(([g, k]) => runOnce(subject, g, k, layout, opts)));
  try {
    return report(runs);
  } finally {
    for (const r of runs) {
      if (values.keep) console.log(`kept ${r.project}`);
      else rmSync(r.project, { recursive: true, force: true });
    }
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(`omit-claude-md: ${(err as Error).message}\n\n${USAGE}`);
    process.exit(2);
  },
);
