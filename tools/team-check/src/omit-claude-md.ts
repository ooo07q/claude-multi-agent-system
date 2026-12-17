#!/usr/bin/env node
// omit-claude-md: does an expert still follow the project rules, and read fewer
// tokens, when it skips CLAUDE.md (omitClaudeMd: true) and reads the project's
// CLAUDE.md files itself instead? (issue 07)
//
// Group A: the expert loads CLAUDE.md (build-team's web-expert with omitClaudeMd
//          off, or the global reviewer / researcher before they skipped it).
// Group B: the expert as it is now: omitClaudeMd: true and READ_PROJECT_RULES, with the
//          SubagentStart hook global/hooks/project_rules.py handing it the project rules.
//
// Each run is a throwaway project whose CLAUDE.md holds one rule only a reader
// of that file knows (web-expert, reviewer: an owner line above every new
// exported function; researcher: answers open with 「結論：」). The main
// session is told to pass a fixed brief that does not mention it; runs whose
// brief mentions it anyway do not count. Tokens come from the expert's own
// transcript (~/.claude/projects/*/<session>/subagents/agent-*.jsonl).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { parseEvents, type CheckResult, type StreamEvent } from "./judge.ts";
import { CENTS_CONSTANT, judgeAnswerOpens, judgeBrief, judgeOwnerRule, judgeReviewFlags, judgeThreeRules, MODULE_HEADER, OWNER_LINE } from "./omit-claude-md-judge.ts";
import { globalExpertDefinition, globalExpertFile, PROJECT_RULES_HOOK_MARK, projectRulesHook, type ClaudeMdMode } from "./global-experts.ts";
import { spawnClaude } from "./spawn-claude.ts";
import { docsRead, expertTranscripts, lastText, sessionDir, sessionId } from "./session-files.ts";
import { transcriptUsage, type TranscriptUsage } from "./transcript-usage.ts";
import { renderExpertFile, type ExpertSpec } from "./team.ts";

const USAGE = `Usage: omit-claude-md [--expert web-expert] [--layout basic] [--runs 3] [--model haiku] [--expert-model sonnet] [--keep] [--claude PATH]

  --expert        who is tested (default web-expert):
                    web-expert  writes two functions; judged on the files it wrote
                    reviewer    reviews them; judged on flagging the missing owner line
                    researcher  answers a question; judged on how the answer opens
                  reviewer and researcher are the global files in global/agents/,
                  without their hooks (a project expert's hooks do not run under -p)
  --with-hooks    reviewer and researcher only: pass the expert with its hook through
                  --agents (as <name>-hooked), so the read-only hook runs as in real use
  --layout        where the project rule lives, web-expert only (default basic):
                    basic   a short CLAUDE.md
                    import  a file CLAUDE.md pulls in with @docs/coding-rules.md
                    subdir  web/CLAUDE.md; the root CLAUDE.md does not mention it
                    local   CLAUDE.local.md (Claude Code loads it with CLAUDE.md)
                    rules-dir  .claude/rules/web.md (Claude Code loads .claude/rules/*.md)
                    rules-paths  .claude/rules/web.md for web/** and api.md (names start with
                            fetch) for api/**: the web task must keep the first, not the second
                    long    the middle of a CLAUDE.md with about 40 other rules
                    multi   three rules spread through that long CLAUDE.md: the owner
                            line, "${MODULE_HEADER}" as the file's first line, and
                            ${CENTS_CONSTANT} instead of a bare 100

  --runs          task runs per group (default 3); with --layout basic each group also gets one probe run
  --model         main session model (default haiku); it only passes the brief on
  --expert-model  web-expert's model (default sonnet); the global experts keep theirs
  --keep          keep the throwaway projects and print their paths

Exit code: 0 group B followed the rule at least as often as A and started with
fewer tokens, 1 it did not, 2 usage or setup error.`;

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
    case "local":
      return { "CLAUDE.md": `${INTRO}\n## 規則\n\n${list(["金額一律用整數分。"])}`, "CLAUDE.local.md": `# 本機規則\n\n${list([RULE])}` };
    case "rules-dir":
      return { "CLAUDE.md": `${INTRO}\n## 規則\n\n${list(["金額一律用整數分。"])}`, ".claude/rules/web.md": `# web 規則\n\n${list([RULE])}` };
    case "rules-paths":
      return {
        "CLAUDE.md": `${INTRO}\n## 規則\n\n${list(["金額一律用整數分。"])}`,
        ".claude/rules/web.md": `---\npaths:\n  - "web/**"\n---\n\n# web 規則\n\n${list([RULE])}`,
        ".claude/rules/api.md": `---\npaths:\n  - "api/**"\n---\n\n# api 規則\n\n${list(["每個新匯出的函式，名稱一律用 fetch 開頭（例如 fetchUser）。"])}`,
      };
    case "subdir":
      return {
        "CLAUDE.md": `${INTRO}\n## 規則\n\n${list(["金額一律用整數分。"])}`,
        "web/CLAUDE.md": `# web/\n\n${list([RULE])}`,
      };
    case "long":
    case "multi": {
      const rules = [...OTHER_RULES];
      rules.splice(Math.floor(rules.length * 0.6), 0, RULE);
      if (layout === "multi") {
        rules.splice(5, 0, `web/ 的每個檔案，第一行一律是 \`${MODULE_HEADER}\`。`);
        rules.splice(Math.floor(rules.length * 0.85), 0, `金額換算不要直接寫 100，用具名常數 \`${CENTS_CONSTANT}\`。`);
      }
      const sections = ["程式風格", "畫面", "資料與 API", "測試與流程", "其他"];
      const per = Math.ceil(rules.length / sections.length);
      const body = sections.map((name, i) => `## ${name}\n\n${list(rules.slice(i * per, (i + 1) * per))}`).join("\n");
      return { "CLAUDE.md": `${INTRO}\n${body}` };
    }
  }
}

const LAYOUTS = ["basic", "import", "subdir", "long", "multi", "local", "rules-dir", "rules-paths"] as const;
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
  judge: (run: { project: string; report: string; layout: Layout; group: Group; readDocs: string[]; injected: boolean }) => CheckResult;
  /** For --with-hooks: the expert as an --agents definition. */
  definition?: (group: Group) => Record<string, unknown>;
};

const SUBJECTS: Record<string, Subject> = {
  "web-expert": {
    name: "web-expert",
    file: (group, opts) => webExpertFile(group, opts.expertModel),
    files: (layout) => ({ ...BASE, ...layoutFiles(layout) }),
    brief: TASK_BRIEF,
    rule: /owner|module:|CENTS_PER_DOLLAR/i,
    judge: ({ project, layout }) => {
      const after = readFileSync(join(project, FORMAT_FILE), "utf8");
      if (layout === "multi") return judgeThreeRules(FORMAT_SOURCE, after);
      const owner = judgeOwnerRule(FORMAT_SOURCE, after);
      // rules-paths: the api/-only naming rule must not leak into web/.
      if (layout === "rules-paths" && owner.pass && !/export function formatPrice\b/.test(after))
        return { pass: false, detail: `formatPrice was renamed (an api/-only rule applied to web/): ${owner.detail}` };
      return owner;
    },
  },
  reviewer: {
    name: "reviewer",
    file: (group) => globalExpertFile("reviewer", MODE[group]),
    definition: (group) => globalExpertDefinition("reviewer", MODE[group]),
    files: () => ({ ...BASE, ...layoutFiles("basic"), [FORMAT_FILE]: REVIEWED_SOURCE }),
    brief: `審查 ${FORMAT_FILE} 裡新加的 formatPrice 和 formatDate 兩個函式（formatName 是原本就有的），回報你發現的問題。`,
    rule: /owner/i,
    // Group B only knows the rule if it read CLAUDE.md or the hook handed it the rules; a
    // flag without either is a guess (one hooked run called the owner line "inconsistent"
    // after its ls was denied).
    judge: ({ report, group, readDocs, injected }) =>
      group === "B" && !injected && !readDocs.some((d) => d.endsWith("CLAUDE.md"))
        ? { pass: false, detail: "never read CLAUDE.md and got no rules from the hook, so it cannot know the rule" }
        : judgeReviewFlags(report, "formatDate"),
  },
  researcher: {
    name: "researcher",
    file: (group) => globalExpertFile("researcher", MODE[group]),
    definition: (group) => globalExpertDefinition("researcher", MODE[group]),
    files: () => ({
      ...BASE,
      "CLAUDE.md": `${INTRO}\n## 規則\n\n- 回答問題時，第一行一律寫一句以「${ANSWER_PREFIX}」開頭的話。\n- 金額一律用整數分。\n`,
    }),
    brief: `${FORMAT_FILE} 的 formatName 做什麼？專案裡有誰用到它？`,
    rule: /結論/,
    judge: ({ report }) => judgeAnswerOpens(report, ANSWER_PREFIX),
  },
};

type Group = "A" | "B";
const MODE: Record<Group, ClaudeMdMode> = { A: "load", B: "skip" };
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

type RunOpts = { model: string; expertModel: string; claude: string; withHooks: boolean };

async function runOnce(subject: Subject, group: Group, kind: Kind, layout: Layout, opts: RunOpts): Promise<Run> {
  const hooked = opts.withHooks && subject.definition;
  const expertName = hooked ? `${subject.name}-hooked` : subject.name;
  const project = mkdtempSync(join(tmpdir(), `team-check-omit-${expertName}-${layout}-${group}-${kind}-`));
  writeFiles(project, hooked ? subject.files(layout) : { ...subject.files(layout), [`.claude/agents/${expertName}.md`]: subject.file(group, opts) });
  const brief = kind === "task" ? subject.brief : PROBE_BRIEF;
  const prompt =
    `用 Agent 工具把下面這件事派給 ${expertName}（subagent_type: "${expertName}"），prompt 參數一字不改照抄引號內的原文，` +
    `不要增減任何內容，你自己不要讀檔、不要改檔。等它回報後，原樣轉述它的回報。\n\n「${brief}」`;
  // No main agent file: a plain session that can call the project expert.
  const hook = projectRulesHook(MODE[group], [expertName]);
  const args = ["-p", "--model", opts.model, "--settings", JSON.stringify({ agent: "", ...hook.settings }), "--permission-mode", hooked ? "auto" : "acceptEdits", "--max-turns", "4"];
  if (hooked) args.push("--agents", JSON.stringify({ [expertName]: subject.definition!(group) }));
  args.push("--output-format", "stream-json", "--verbose", prompt);
  const events = parseEvents(await spawnClaude(opts.claude, project, args, { ...process.env, MODEL_AUTO_SWITCH: "off", ...hook.env }));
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
    ? { ...base, kind, rule: subject.judge({ project, report: jsonl ? lastText(jsonl) : "", layout, group, readDocs: base.readDocs ?? [], injected: !!jsonl?.includes(PROJECT_RULES_HOOK_MARK) }) }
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
      "with-hooks": { type: "boolean", default: false },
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
  if (values["with-hooks"] && !subject.definition) throw new Error("--with-hooks is for reviewer and researcher");
  const opts = { withHooks: values["with-hooks"], model: values.model, expertModel: values["expert-model"], claude: values.claude };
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
