// Team building (建隊): turns a team spec into the project-layer files and
// plans the change against the team a project already has. Pure: the caller
// reads and writes the files.

import { createHash } from "node:crypto";
import { MAIN_AGENT_DESCRIPTION, parseToolList, renderMainAgentFile } from "./main-agent-file.ts";

export type ExpertSpec = {
  name: string;
  kind: "region" | "capability";
  description: string;
  files: string[];
  tests: string[];
  tools?: string[];
  model?: "sonnet" | "haiku";
  skills?: string[];
};

export type TeamSpec = {
  experts: ExpertSpec[];
  /** Files more than one scope touches; no expert owns them. */
  shared?: string[];
  /** Other experts the main agent may call (e.g. global generalists, Explore). */
  delegates?: string[];
};

/** Project-relative path → content, for the files this module manages. */
export type ProjectFiles = Record<string, string>;

export type TeamPlan = {
  errors: string[];
  writes: Record<string, string>;
  deletes: string[];
  /** Estimated tokens of every agent description Claude Code will list. */
  descriptionTokens: number;
  /** The proposal shown to the user: the whole team, or the diff against the current one. */
  summary: string;
};

export const MAIN_AGENT_PATH = ".claude/agents/main.md";

const DEFAULT_TOOLS = ["Read", "Edit", "Write", "Bash"];
const KIND_LABEL = { region: "區域專家", capability: "能力型專家" } as const;

export function expertPath(name: string): string {
  return `.claude/agents/${name}.md`;
}

const TEAM_FIELDS = new Set(["experts", "shared", "delegates"]);
const EXPERT_FIELDS = new Set(["name", "kind", "description", "files", "tests", "tools", "model", "skills"]);
const NAME = /^[a-z][a-z0-9-]*$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStringList = (v: unknown, nonEmpty: boolean): v is string[] =>
  Array.isArray(v) && (!nonEmpty || v.length > 0) && v.every((s) => typeof s === "string" && s.trim() !== "");

/** Every reason the spec cannot be written; empty when it is a valid TeamSpec. */
export function validateTeam(input: unknown): string[] {
  if (!isObject(input)) return ["team spec must be an object"];
  const errors: string[] = [];
  for (const key of Object.keys(input)) if (!TEAM_FIELDS.has(key)) errors.push(`unknown field "${key}"`);
  if (!Array.isArray(input.experts) || input.experts.length === 0) errors.push("the team needs at least one expert");
  for (const field of ["shared", "delegates"]) {
    if (input[field] !== undefined && !isStringList(input[field], false)) errors.push(`${field} must be a list of strings`);
  }
  const experts = Array.isArray(input.experts) ? input.experts : [];
  for (const e of experts) {
    if (!isObject(e)) {
      errors.push("each expert must be an object");
      continue;
    }
    const who = typeof e.name === "string" ? e.name : "?";
    for (const key of Object.keys(e)) if (!EXPERT_FIELDS.has(key)) errors.push(`${who}: unknown field "${key}" (project rules belong in CLAUDE.md)`);
    if (typeof e.name !== "string" || !NAME.test(e.name)) errors.push(`name "${String(e.name)}" must be lowercase letters, digits and hyphens`);
    else if (e.name === "main") errors.push(`"main" is reserved for the main agent file`);
    if (e.kind !== "region" && e.kind !== "capability") errors.push(`${who}: kind must be region or capability`);
    if (typeof e.description !== "string" || !e.description.trim() || e.description.includes("\n")) {
      errors.push(`${who}: description must be one non-empty line`);
    }
    if (!isStringList(e.files, true)) errors.push(`${who}: files must list at least one path`);
    if (!isStringList(e.tests, true)) errors.push(`${who}: tests must list at least one test file or command`);
    if (e.tools !== undefined) {
      if (!isStringList(e.tools, true)) errors.push(`${who}: tools must be a non-empty list`);
      else if (e.tools.some((t) => /^Agent\b/.test(t))) errors.push(`${who}: tools must not include Agent (experts cannot delegate)`);
    }
    if (e.model !== undefined && e.model !== "sonnet" && e.model !== "haiku") errors.push(`${who}: model must be sonnet or haiku`);
    if (e.skills !== undefined && !isStringList(e.skills, false)) errors.push(`${who}: skills must be a list of strings`);
  }
  const names = [...experts.map((e) => (isObject(e) ? e.name : undefined)), ...(isStringList(input.delegates, false) ? input.delegates : [])];
  const seen = new Set<unknown>();
  for (const n of names) {
    if (seen.has(n)) errors.push(`"${String(n)}" is listed twice`);
    seen.add(n);
  }
  if (!errors.length) errors.push(...ownershipErrors(input as TeamSpec));
  return errors;
}

/** The fixed directory part of a path pattern: `web/**` → `web`. */
const patternBase = (pattern: string) => pattern.replace(/\*.*$/, "").replace(/\/$/, "");

/** Conservative: a pattern that starts with a wildcard overlaps everything. */
function overlaps(a: string, b: string): boolean {
  const [x, y] = [patternBase(a), patternBase(b)];
  return !x || !y || x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

/**
 * Shared files belong to no expert, and region experts do not share files, so
 * parallel experts never edit the same file. Capability experts span regions by design.
 */
function ownershipErrors(spec: TeamSpec): string[] {
  const errors: string[] = [];
  for (const path of spec.shared ?? []) {
    for (const e of spec.experts) {
      if (e.files.some((f) => overlaps(f, path))) errors.push(`shared path \`${path}\` is also in ${e.name}'s files`);
    }
  }
  const regions = spec.experts.filter((e) => e.kind === "region");
  regions.forEach((a, i) => {
    for (const b of regions.slice(0, i)) {
      for (const fa of a.files) {
        const fb = b.files.find((f) => overlaps(f, fa));
        if (fb) errors.push(`\`${fa}\` (${a.name}) overlaps \`${fb}\` (${b.name}); region experts must not share files`);
      }
    }
  });
  return errors;
}

/** Experts every main agent file may call besides the user-level ones. */
const BUILT_IN_AGENTS = new Set(["general-purpose", "web-fetch", "Explore", "Plan", "statusline-setup", "claude-code-guide"]);

/** Everyone the project main agent may call: the experts, then the other delegates. */
export const teamMembers = (spec: TeamSpec) => [...spec.experts.map((e) => e.name), ...(spec.delegates ?? [])];

/** Claude Code warns when the agent descriptions it lists pass this (2.1.332: "large-agent-descriptions"). */
export const DESCRIPTION_TOKEN_LIMIT = 15_000;

/**
 * Deliberately high: a CJK or other wide character counts as a whole token,
 * the rest as four characters per token.
 */
export function estimateTokens(text: string): number {
  let wide = 0;
  let narrow = 0;
  for (const ch of text) {
    if (ch.codePointAt(0)! > 0x2e7f) wide++;
    else narrow++;
  }
  return wide + Math.ceil(narrow / 4);
}

export type AgentDescription = { name: string; description: string };

/**
 * What Claude Code counts: `name: description` of every non-built-in agent it
 * loads. Project agents override user-level agents of the same name.
 */
function descriptionTokens(spec: TeamSpec, userAgents: AgentDescription[]): number {
  const agents = new Map(userAgents.map((a) => [a.name, a.description]));
  agents.set("main", MAIN_AGENT_DESCRIPTION);
  for (const e of spec.experts) agents.set(e.name, e.description);
  let total = 0;
  for (const [name, description] of agents) total += estimateTokens(`${name}: ${description}`);
  return total;
}

export function planTeam(project: ProjectFiles, input: unknown, toolList: string, userAgents: AgentDescription[] = []): TeamPlan {
  const rejected = (errors: string[], tokens = 0): TeamPlan => ({
    errors,
    writes: {},
    deletes: [],
    descriptionTokens: tokens,
    summary: ["建隊提案無效，沒有寫入任何檔案：", ...errors.map((e) => `- ${e}`), ""].join("\n"),
  });
  // The skill starts from the record, which also carries what was written.
  const { spec: candidate } = splitRecord(input);
  const errors = validateTeam(candidate);
  if (errors.length) return rejected(errors);
  const spec = candidate as TeamSpec;
  const userNames = new Set(userAgents.map((a) => a.name));
  // A plugin agent (`plugin:name`) is not enumerated here, so it is taken on trust.
  const unknown = (spec.delegates ?? []).filter((d) => !BUILT_IN_AGENTS.has(d) && !userNames.has(d) && !d.includes(":"));
  if (unknown.length) return rejected(unknown.map((d) => `delegates: "${d}" is not a built-in or user-level agent`));
  const tokens = descriptionTokens(spec, userAgents);
  if (tokens > DESCRIPTION_TOKEN_LIMIT) {
    return rejected([`agent descriptions total ~${tokens} tokens, over the ${DESCRIPTION_TOKEN_LIMIT}-token warning line; shorten them`], tokens);
  }

  const record = recordedTeam(project);
  const previous = record?.spec;
  const rendered = renderTeam(spec, project, toolList);
  const writes: Record<string, string> = {};
  for (const [path, content] of Object.entries(rendered)) if (project[path] !== content) writes[path] = content;

  const managed = new Set(previous?.experts.map((e) => e.name) ?? []);
  const wanted = new Set(spec.experts.map((e) => e.name));
  const deletes = [...managed].filter((n) => !wanted.has(n) && project[expertPath(n)] !== undefined).map(expertPath);

  const edits = handEdits(project, record, toolList);
  const notes = collectNotes(project, spec, previous, edits, { writes, deletes, userNames });
  const summary = renderSummary(spec, record, project, toolList, { writes, deletes, notes, tokens });
  return { errors: [], writes, deletes, descriptionTokens: tokens, summary };
}

/**
 * Whether each agent file the last run wrote was edited by hand since: its content against
 * what that run wrote (the record's `written`). A record from before `written` was kept can
 * only be compared with the old team re-rendered by the current template, which cannot tell
 * a hand edit from a template update, so those come back as "unknown".
 */
function handEdits(project: ProjectFiles, record: TeamRecord | undefined, toolList: string): Record<string, HandEdit> {
  if (!record) return {};
  const edits: Record<string, HandEdit> = {};
  const rerendered = record.written ? {} : renderTeam(record.spec, project, toolList);
  for (const path of [MAIN_AGENT_PATH, ...record.spec.experts.map((e) => expertPath(e.name))]) {
    const content = project[path];
    if (content === undefined) continue;
    if (record.written) {
      if (record.written[path] !== undefined && record.written[path] !== sha256(content)) edits[path] = "yes";
    } else if (content !== rerendered[path]) edits[path] = "unknown";
  }
  return edits;
}

/** What the user should know before confirming: files that will be lost or kept, names that shadow others. */
function collectNotes(
  project: ProjectFiles,
  spec: TeamSpec,
  previous: TeamSpec | undefined,
  edits: Record<string, HandEdit>,
  change: { writes: Record<string, string>; deletes: string[]; userNames: Set<string> },
): string[] {
  const notes: string[] = [];
  const managed = new Set(previous?.experts.map((e) => e.name) ?? []);
  const wanted = new Set(spec.experts.map((e) => e.name));
  const handEditNote = (path: string, action: "write" | "delete") => {
    if (edits[path] === "yes") return `注意：${path} 在上次建隊後被手改過，${action === "write" ? "寫入會蓋掉" : "刪除會丟掉"}手改的內容`;
    if (edits[path] === "unknown")
      return `注意：${path} 和用現在的範本重新產生的不同：可能手改過，也可能是範本更新了（這份建隊紀錄沒記下寫入的內容）；${action === "write" ? "寫入會覆蓋它" : "刪除會丟掉它"}`;
  };
  for (const path of Object.keys(change.writes)) {
    if (project[path] === undefined || path === TEAM_BLOCK_PATH || path === TEAM_RECORD_PATH) continue;
    const name = agentName(path);
    const note = !previous || (name !== "main" && !managed.has(name!)) ? `注意：${path} 不是建隊產生的，寫入會覆蓋它` : handEditNote(path, "write");
    if (note) notes.push(note);
  }
  for (const path of change.deletes) {
    const note = handEditNote(path, "delete");
    if (note) notes.push(note);
  }
  for (const path of Object.keys(project).sort()) {
    const name = agentName(path);
    if (name && name !== "main" && !managed.has(name) && !wanted.has(name)) {
      notes.push(`注意：${path} 不是建隊產生的，不在新團隊裡；不刪除，但主 agent 派不到它`);
    }
  }
  for (const e of spec.experts) {
    if (change.userNames.has(e.name)) notes.push(`注意：${e.name} 和使用者層的同名專家撞名，這個專案裡會被專案這位取代`);
  }
  return notes;
}

function agentName(path: string): string | undefined {
  return /^\.claude\/agents\/([^/]+)\.md$/.exec(path)?.[1];
}

/** The last run's record: its spec, and the sha256 of each agent file as it wrote it. */
type TeamRecord = { spec: TeamSpec; written?: Record<string, string> };

/** "yes": differs from what the last run wrote; "unknown": an old record cannot tell a hand edit from a template update. */
type HandEdit = "yes" | "unknown";

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** A parsed team.json (or a spec copied from it) split into the spec and the hashes of what was written. */
export function splitRecord(parsed: unknown): { spec: unknown; written?: Record<string, string> } {
  if (!isObject(parsed)) return { spec: parsed };
  const { written, ...spec } = parsed;
  return isObject(written) ? { spec, written: written as Record<string, string> } : { spec };
}

/** The team the last run wrote, if its record is still a valid spec. */
function recordedTeam(project: ProjectFiles): TeamRecord | undefined {
  const text = project[TEAM_RECORD_PATH];
  if (text === undefined) return undefined;
  try {
    const { spec, written } = splitRecord(JSON.parse(text));
    if (validateTeam(spec).length) return undefined;
    return { spec: spec as TeamSpec, ...(written ? { written } : {}) };
  } catch {
    return undefined;
  }
}

function renderTeam(spec: TeamSpec, project: ProjectFiles, toolList: string): Record<string, string> {
  const agents: Record<string, string> = { [MAIN_AGENT_PATH]: renderMainAgentFile(toolList, teamMembers(spec)) };
  for (const [name, file] of Object.entries(renderExpertFiles(spec))) agents[expertPath(name)] = file;
  // After apply every agent file is exactly as rendered, so the record keeps their hashes.
  const written = Object.fromEntries(Object.entries(agents).map(([path, content]) => [path, sha256(content)]));
  return {
    [TEAM_RECORD_PATH]: `${JSON.stringify({ ...spec, written }, null, 2)}\n`,
    ...agents,
    [TEAM_BLOCK_PATH]: upsertTeamBlock(project[TEAM_BLOCK_PATH], renderTeamBlock(spec)),
  };
}

/**
 * Expert files by name. Region experts write code and report to the main agent,
 * so they skip CLAUDE.md (and the writing rules in it) and read the project rules
 * themselves; capability experts may write user-facing text, so they keep it.
 * Measured in docs/research/token-cost.md sections 4, 7 and 8.
 */
export function renderExpertFiles(spec: Pick<TeamSpec, "experts" | "shared">): Record<string, string> {
  const shared = spec.shared ?? [];
  return Object.fromEntries(spec.experts.map((e) => [e.name, renderExpertFile(e, shared, { omitClaudeMd: e.kind === "region" })]));
}

const EXPERT_DIFF_FIELDS = ["kind", "description", "files", "tests", "tools", "model", "skills"] as const;

/** Why a kept expert's file is rewritten although its own spec fields did not change. */
function rewriteReasons(e: ExpertSpec, record: TeamRecord, spec: TeamSpec, project: ProjectFiles): string[] {
  const path = expertPath(e.name);
  const reasons: string[] = [];
  // an expert file names the shared files only by pointing at the team block, so only gaining or losing them rewrites it
  if (!!record.spec.shared?.length !== !!spec.shared?.length) reasons.push("共用檔案清單更新");
  // The old spec under the current template, against what the last run wrote.
  const before = sha256(renderExpertFiles(record.spec)[e.name] ?? "");
  const wrote = record.written?.[path] ?? (project[path] === undefined ? undefined : sha256(project[path]));
  if (wrote !== undefined && wrote !== before) reasons.push(record.written ? "範本更新" : "範本更新或手改過");
  if (record.written && project[path] !== undefined && sha256(project[path]) !== record.written[path]) reasons.push("還原手改的內容");
  return reasons.length ? reasons : ["檔案內容更新"];
}

const DIFF_LINE_LIMIT = 80;

/** The lines a rewrite removes and adds, indented under the proposal entry. */
function lineDiff(before: string, after: string): string[] {
  const old = before.split("\n");
  const next = after.split("\n");
  const cut = (l: string) => ([...l].length > DIFF_LINE_LIMIT ? `${[...l].slice(0, DIFF_LINE_LIMIT).join("")}…` : l);
  return [
    ...old.filter((l) => l.trim() && !next.includes(l)).map((l) => `    - ${cut(l)}`),
    ...next.filter((l) => l.trim() && !old.includes(l)).map((l) => `    + ${cut(l)}`),
  ];
}

function renderSummary(
  spec: TeamSpec,
  record: TeamRecord | undefined,
  project: ProjectFiles,
  toolList: string,
  change: { writes: Record<string, string>; deletes: string[]; notes: string[]; tokens: number },
): string {
  const previous = record?.spec;
  const lines = [previous ? "建隊提案：調整現有團隊" : "建隊提案：新團隊", "", "專家："];
  const before = new Map(previous?.experts.map((e) => [e.name, e]) ?? []);
  for (const e of spec.experts) {
    const head = `${e.name}（${KIND_LABEL[e.kind]}，${e.model ?? "sonnet"}）`;
    const old = before.get(e.name);
    const path = expertPath(e.name);
    if (old) {
      const changed = EXPERT_DIFF_FIELDS.filter((f) => JSON.stringify(old[f]) !== JSON.stringify(e[f]));
      if (!changed.length) {
        if (!(path in change.writes)) lines.push(`= ${e.name} 不變`);
        else if (project[path] === undefined) lines.push(`~ ${head}：檔案不見了，重新寫入`);
        else lines.push(`~ ${head}：${rewriteReasons(e, record!, spec, project).join("、")}`, ...lineDiff(project[path], change.writes[path]));
        continue;
      }
      lines.push(`~ ${head}：改了 ${changed.join("、")}`);
    } else {
      lines.push(`+ ${head}：${e.description}`);
    }
    lines.push(`    檔案：${code(e.files)}`, `    測試：${code(e.tests)}`);
    if (e.skills?.length) lines.push(`    skill：${code(e.skills)}`);
  }
  for (const old of previous?.experts ?? []) {
    if (!spec.experts.some((e) => e.name === old.name)) lines.push(`- ${old.name}：移除，刪除 ${expertPath(old.name)}`);
  }
  const main = project[MAIN_AGENT_PATH];
  if (previous && main !== undefined && MAIN_AGENT_PATH in change.writes) {
    lines.push(`~ 主 agent（${MAIN_AGENT_PATH}）`, ...lineDiff(main, change.writes[MAIN_AGENT_PATH]));
  }

  lines.push("");
  const shared = spec.shared ?? [];
  const sharedDiff = listDiff(previous?.shared ?? [], shared, !!previous);
  lines.push(shared.length ? `共用檔案（不歸任何專家）：${code(shared)}${sharedDiff}` : `共用檔案：沒有${sharedDiff}`);
  const fixed = parseToolList(toolList).delegates;
  const extra = spec.delegates ?? [];
  lines.push(`其他可派：${extra.length ? extra.join("、") : "沒有"}${listDiff(previous?.delegates ?? [], extra, !!previous)}；固定可派 ${fixed.join("、")}`);

  lines.push("");
  const writes = Object.keys(change.writes);
  if (!writes.length && !change.deletes.length) lines.push("沒有要寫入或刪除的檔案");
  else {
    if (writes.length) lines.push(`確認後寫入：${writes.join("、")}`);
    if (change.deletes.length) lines.push(`確認後刪除：${change.deletes.join("、")}`);
  }
  lines.push(...change.notes, `description 合計約 ${change.tokens} tokens（警告線 ${DESCRIPTION_TOKEN_LIMIT}）`, "");
  return lines.join("\n");
}

function listDiff(before: string[], after: string[], show: boolean): string {
  if (!show) return "";
  const added = after.filter((s) => !before.includes(s));
  const removed = before.filter((s) => !after.includes(s));
  const parts = [...(added.length ? [`新增 ${code(added)}`] : []), ...(removed.length ? [`移除 ${code(removed)}`] : [])];
  return parts.length ? `（${parts.join("，")}）` : "";
}

export const TEAM_RECORD_PATH = ".claude/team.json";
/**
 * The team block goes to .claude/CLAUDE.md, which Claude Code loads as project
 * memory alongside CLAUDE.md, so build-team writes only inside .claude/ and
 * never edits the project's own CLAUDE.md.
 */
export const TEAM_BLOCK_PATH = ".claude/CLAUDE.md";
const BLOCK_START = "<!-- team:start（建隊 skill 產生，重新建隊時整段更新） -->";
const BLOCK_PATTERN = /<!-- team:start[^\n]*-->\n[\s\S]*?<!-- team:end -->\n?/;

/** The main agent reads the team and the shared files from here when it dispatches. */
function renderTeamBlock(spec: TeamSpec): string {
  const lines = [BLOCK_START, "## 團隊", ""];
  for (const e of spec.experts) lines.push(`- \`${e.name}\`（${KIND_LABEL[e.kind]}）：檔案 ${code(e.files)}；測試 ${code(e.tests)}`);
  if (spec.shared?.length) lines.push("", `共用檔案，不歸任何專家（主 agent 自己改，或一次只交給一位專家）：${code(spec.shared)}`);
  lines.push("<!-- team:end -->", "");
  return lines.join("\n");
}

function upsertTeamBlock(existing: string | undefined, block: string): string {
  if (!existing) return block;
  if (BLOCK_PATTERN.test(existing)) return existing.replace(BLOCK_PATTERN, () => block);
  return `${existing.replace(/\n*$/, "")}\n\n${block}`;
}

const code = (items: string[]) => items.map((s) => `\`${s}\``).join("、");

/**
 * The body is built only from the spec's scope fields, so project rules cannot
 * end up in an expert file: they stay in the project CLAUDE.md (ADR 0003).
 */
/**
 * The line an expert that skips CLAUDE.md (omitClaudeMd) gets instead, so it still
 * follows the project rules. It names every place Claude Code loads rules from, since
 * an expert reads only what it is told to (token-cost.md 8.7), and the Read tool: a
 * read-only Bash hook can stop `cat` (8.6), and Read also attaches a subfolder's CLAUDE.md.
 * The reads go out with the first code reads, so they cost no extra round (8.8). With the
 * SubagentStart hook global/hooks/project_rules.py installed, the rules are already in the
 * expert's context and it reads nothing (8.9).
 */
export const READ_PROJECT_RULES =
  "- 專案規則：開工時 context 裡應該有一段「# 專案規則」，是 hook 附上的 `CLAUDE.md`、`CLAUDE.local.md`、`.claude/CLAUDE.md`、`.claude/rules` 和子資料夾的 `CLAUDE.md`，照它做，附上的檔不用再讀。那段結尾列出沒附上的規則檔時，動手改檔前先用 Read 讀其中位在你要改的檔同一個資料夾或上層資料夾的那幾份。" +
  "沒有那段時，才在第一則訊息裡把這些讀取和你要讀的程式檔一起送出（不存在的檔就略過）：用 Read 讀專案根目錄的 `CLAUDE.md`、`CLAUDE.local.md`、`.claude/CLAUDE.md`，" +
  "和你要處理的檔所在資料夾到專案根目錄之間每一層的 `CLAUDE.md`；用 Bash 執行 `ls .claude/rules`。" +
  "`.claude/rules` 裡有檔，或上面這些檔用 `@路徑` 引入其他檔（路徑相對於寫這行的檔）時，下一步用 Read 讀它們。動手前照這些規則做。";

export type ExpertFileOptions = { omitClaudeMd?: boolean };

export function renderExpertFile(expert: ExpertSpec, shared: string[], options: ExpertFileOptions = {}): string {
  const skills = expert.skills ?? [];
  const tools = [...(expert.tools ?? DEFAULT_TOOLS)];
  if (skills.length && !tools.includes("Skill")) tools.push("Skill");
  const lines = [
    "---",
    `name: ${expert.name}`,
    `description: ${expert.description}`,
    `tools: ${tools.join(", ")}`,
    `model: ${expert.model ?? "sonnet"}`,
    ...(options.omitClaudeMd ? ["omitClaudeMd: true"] : []),
    "---",
    "",
    `你是 ${expert.name}，這個專案的${KIND_LABEL[expert.kind]}。`,
    "",
    `- 範圍：${expert.description}`,
    `- 負責的檔案：${code(expert.files)}。只改這些檔案。`,
    `- 負責的測試：${code(expert.tests)}。實作和測試都由你做；交回前跑這些測試，失敗就修到通過。`,
  ];
  if (shared.length) lines.push(`- 共用檔案：列在 \`${TEAM_BLOCK_PATH}\` 的「團隊」段，不歸你，委派訊息明說這次可以改的除外。其他需要改的，在回報裡說明要改什麼，交給主 agent。`);
  if (skills.length) lines.push(`- 開始前先用 Skill 載入：${code(skills)}。`);
  lines.push(options.omitClaudeMd ? READ_PROJECT_RULES : "- 專案規則在專案的 CLAUDE.md，照它做。", "- Git：不 commit、不 push。委派訊息說可以時，只在派給你的 worktree 分支上做，交回時附分支名和 commit。", "- 不能往下委派。", "- 交回：改了哪些檔；測試結果，附跑過的指令；結論分成實測和推測；需要主 agent 決定或處理的事。", "");
  return lines.join("\n");
}
