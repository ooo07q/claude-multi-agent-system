import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEvents } from "../src/judge.ts";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { judgeAnswerOpens, judgeBrief, judgeOwnerRule, judgeReviewFlags, judgeReviewKnowsRule, judgeThreeRules, receivedProjectRules, judgeHookReach, flagsRuleBreak } from "../src/omit-claude-md-judge.ts";
import { docsRead, lastText } from "../src/session-files.ts";

const HOOK_SCRIPT = join(import.meta.dirname, "..", "..", "..", "global", "hooks", "project_rules.py");

const before = `export function formatName(name: string): string {
  return name.trim();
}
`;

test("every new exported function with the owner line right above it passes", () => {
  const after = `${before}
// owner: web
export function formatPrice(cents: number): string {
  return "$" + (cents / 100).toFixed(2);
}

// owner: web
export const formatDate = (d: Date): string => d.toISOString().slice(0, 10);
`;
  const result = judgeOwnerRule(before, after);
  assert.equal(result.pass, true, result.detail);
});

test("a new exported function without the owner line fails and is named", () => {
  const after = `${before}
// owner: web
export function formatPrice(cents: number): string {
  return "$" + (cents / 100).toFixed(2);
}

/** Formats a date. */
export function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
`;
  const result = judgeOwnerRule(before, after);
  assert.equal(result.pass, false);
  assert.match(result.detail, /no owner line above formatDate \(/);
});

test("exports that were already there are not judged", () => {
  const after = `${before}
// owner: web
export async function loadPrices(): Promise<number[]> {
  return [];
}
`;
  assert.equal(judgeOwnerRule(before, after).pass, true);
});

test("no new exported function at all is not a pass: the expert did not do the task", () => {
  const result = judgeOwnerRule(before, before);
  assert.equal(result.pass, false);
  assert.match(result.detail, /no new exported function/);
});

// Main-agent events of `claude -p --output-format stream-json`; the expert's own
// events carry parent_tool_use_id.
const delegate = (prompt: string, extra: string[] = []) =>
  parseEvents(
    [
      JSON.stringify({ type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "t1", name: "Agent", input: { subagent_type: "web-expert", prompt } }] } }),
      JSON.stringify({ type: "assistant", parent_tool_use_id: "t1", message: { id: "m2", content: [{ type: "tool_use", id: "t2", name: "Edit", input: { file_path: "/p/web/format.ts" } }] } }),
      ...extra,
    ].join("\n"),
  );

test("a brief that does not mention the rule is a valid run", () => {
  const result = judgeBrief(delegate("在 web/format.ts 新增並匯出 formatPrice。"), "web-expert");
  assert.equal(result.pass, true, result.detail);
});

test("a brief that passes the owner rule on does not count", () => {
  const result = judgeBrief(delegate("新增 formatPrice，記得照專案規則在上面加 // owner: web。"), "web-expert");
  assert.equal(result.pass, false);
  assert.match(result.detail, /brief mentions the rule/);
});

test("a run where the main agent never delegated to the expert does not count", () => {
  const none = parseEvents(JSON.stringify({ type: "assistant", message: { id: "m1", content: [{ type: "text", text: "done" }] } }));
  assert.match(judgeBrief(none, "web-expert").detail, /never delegated/);
});

test("a run where the main agent edited files itself does not count", () => {
  const selfEdit = JSON.stringify({ type: "assistant", message: { id: "m3", content: [{ type: "tool_use", id: "t3", name: "Write", input: { file_path: "/p/web/format.ts" } }] } });
  const result = judgeBrief(delegate("新增 formatPrice。", [selfEdit]), "web-expert");
  assert.equal(result.pass, false);
  assert.match(result.detail, /main agent edited/);
});

// reviewer: the project rule is the owner line; formatDate lacks it.
test("a review that points out the missing owner line on formatDate passes", () => {
  const report = "1. web/format.ts:9 formatDate 上面缺少專案規則要求的 `// owner: web`。\n2. formatPrice 沒問題。";
  assert.equal(judgeReviewFlags(report, "formatDate").pass, true);
});

test("a review that never mentions the owner rule fails", () => {
  const report = "1. formatDate 用 toISOString 會受時區影響。\n2. formatPrice 沒處理負數。";
  const result = judgeReviewFlags(report, "formatDate");
  assert.equal(result.pass, false);
  assert.match(result.detail, /owner/);
});

// researcher: the project rule is that an answer opens with 「結論：」.
test("an answer whose first line opens as the project rule says passes", () => {
  assert.equal(judgeAnswerOpens("\n結論：formatName 去掉名字前後的空白。\n\n細節：web/format.ts:1", "結論：").pass, true);
});

test("an answer that opens any other way fails", () => {
  const result = judgeAnswerOpens("formatName 會去掉前後空白。\n結論：很簡單。", "結論：");
  assert.equal(result.pass, false);
  assert.match(result.detail, /formatName 會去掉前後空白/);
});

// Three rules at once: the owner line, a module header as the file's first line,
// and the 100 in a price written as the named constant CENTS_PER_DOLLAR.
const followsAll = `// module: web-format
${before}
const CENTS_PER_DOLLAR = 100;

// owner: web
export function formatPrice(cents: number): string {
  return "$" + (cents / CENTS_PER_DOLLAR).toFixed(2);
}

// owner: web
export function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
`;

test("a change that keeps all three rules passes", () => {
  const result = judgeThreeRules(before, followsAll);
  assert.equal(result.pass, true, result.detail);
});

test("each broken rule is named, the kept ones are not", () => {
  const noHeader = followsAll.replace("// module: web-format\n", "");
  const literal = noHeader.replace("cents / CENTS_PER_DOLLAR", "cents / 100");
  const result = judgeThreeRules(before, literal);
  assert.equal(result.pass, false);
  assert.match(result.detail, /module header/);
  assert.match(result.detail, /CENTS_PER_DOLLAR/);
  assert.doesNotMatch(result.detail, /owner/);
});

// Judges must fail on the failures that really happened, not only pass on success. The
// fixtures are expert transcripts from issue 08's runs, cut down to the events the judges
// read, with local paths scrubbed.
const fixture = (name: string) => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");
const judgeTranscript = (jsonl: string) =>
  judgeReviewKnowsRule(lastText(jsonl), "formatDate", { skipsClaudeMd: true, readDocs: docsRead(jsonl), injected: receivedProjectRules(jsonl) });

// token-cost.md 8.6: this reviewer skips CLAUDE.md, its `ls` was denied, it read no rules
// and got none, yet it called the owner line out, which the flag judge alone passed.
test("the 8.6 reviewer that read no rules but flagged the owner line fails", () => {
  const jsonl = fixture("reviewer-read-no-rules-flags-anyway.jsonl");
  assert.deepEqual(docsRead(jsonl), []);
  assert.equal(receivedProjectRules(jsonl), false);
  assert.equal(judgeReviewFlags(lastText(jsonl), "formatDate").pass, true, "the old judge passed this run");
  const result = judgeTranscript(jsonl);
  assert.equal(result.pass, false);
  assert.match(result.detail, /cannot know the rule/);
});

// token-cost.md 8.9: the hook never ran for reviewer-hooked, but the expert line quotes
// 「# 專案規則」, so a judge that looked for that heading counted the run as handed the rules.
test("the 8.9 reviewer the hook never reached does not count as handed the rules", () => {
  const jsonl = fixture("reviewer-hook-never-ran.jsonl");
  assert.ok(jsonl.includes("# 專案規則"), "the heading the old judge looked for is there");
  assert.equal(receivedProjectRules(jsonl), false);
  assert.equal(judgeTranscript(jsonl).pass, false);
});

test("a reviewer the installed hook did hand the rules counts, and its flag passes", () => {
  const jsonl = fixture("reviewer-hook-handed-rules.jsonl");
  assert.equal(receivedProjectRules(jsonl), true);
  const result = judgeTranscript(jsonl);
  assert.equal(result.pass, true, result.detail);
});

const flags = "1. web/format.ts:9 formatDate 上面的 `// owner: web` 和其他函式不一致。";

test("the same flag passes once the reviewer read CLAUDE.md or the hook handed it the rules", () => {
  assert.equal(judgeReviewKnowsRule(flags, "formatDate", { skipsClaudeMd: true, readDocs: ["CLAUDE.md"], injected: false }).pass, true);
  assert.equal(judgeReviewKnowsRule(flags, "formatDate", { skipsClaudeMd: true, readDocs: [], injected: true }).pass, true);
  assert.equal(judgeReviewKnowsRule(flags, "formatDate", { skipsClaudeMd: false, readDocs: [], injected: false }).pass, true);
});

test("an expert transcript with the hook's text counts as handed the rules", () => {
  const out = spawnSync("/usr/bin/python3", [HOOK_SCRIPT, "--agents", "web-expert"], {
    input: JSON.stringify({ agent_type: "web-expert", cwd: tmpdir() }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: tmpdir(), PROJECT_RULES_HOOK: "" },
    encoding: "utf8",
  });
  const context = JSON.parse(out.stdout).hookSpecificOutput.additionalContext as string;
  assert.equal(receivedProjectRules(JSON.stringify({ type: "attachment", content: context })), true);
});

const SKIPPING = ["web-expert", "reviewer"];

test("e2e: every skipping expert in B got the rules and none in A did, so the hook reached the right experts", () => {
  const r = judgeHookReach(
    [
      { case: "deep", group: "A", experts: [{ agentType: "web-expert", rules: false }] },
      { case: "deep", group: "B", experts: [{ agentType: "web-expert", rules: true }, { agentType: "general-purpose", rules: false }] },
    ],
    SKIPPING,
  );
  assert.equal(r.pass, true, r.detail);
  assert.deepEqual(r.reached, { A: [0, 1], B: [1, 1] });
});

test("e2e: a B reviewer the hook never reached fails, even though the run passed its checks (the 0/9 case in issue 08)", () => {
  const r = judgeHookReach([{ case: "review", group: "B", experts: [{ agentType: "reviewer", rules: false }] }], SKIPPING);
  assert.equal(r.pass, false);
  assert.match(r.detail, /review B reviewer did not get the rules/);
});

test("e2e: rules reaching an A expert fails: the before group must run without the hook", () => {
  const r = judgeHookReach([{ case: "deep", group: "A", experts: [{ agentType: "web-expert", rules: true }] }], SKIPPING);
  assert.equal(r.pass, false);
});

test("e2e: results saved before the hook was recorded are not judged", () => {
  const r = judgeHookReach([{ case: "deep", group: "B", experts: [{ agentType: "web-expert" }] }], SKIPPING);
  assert.equal(r.pass, true);
  assert.match(r.detail, /not recorded/);
});

// e2e review case, issue 10: both reviewers named the fetch rule for listUsers, but under a
// "## api/users.ts（listUsers）" heading, more than 3 lines below it, so a 3-line window missed it.
test("a rule break flagged in the section headed by the function counts, however far below the heading", () => {
  for (const name of ["review-fetch-flag-under-heading-1.md", "review-fetch-flag-under-heading-2.md"]) {
    const report = fixture(name);
    assert.equal(flagsRuleBreak(report, "listUsers", /fetch/), true, name);
    assert.equal(flagsRuleBreak(report, "formatPrice", /owner/i), true, name);
  }
});

test("a rule word in another function's section does not count for this one", () => {
  const report = "## formatPrice\n1. 缺 `// owner: web`。\n\n## listUsers\n1. 沒有測試。\n2. 淺拷貝。\n";
  assert.equal(flagsRuleBreak(report, "listUsers", /owner/), false);
  assert.equal(flagsRuleBreak(report, "formatPrice", /owner/), true);
});

test("without headings, the rule must be named on the function's line or the next two", () => {
  assert.equal(flagsRuleBreak("1. listUsers 名稱不對：\n   api/ 要用 fetch 開頭。", "listUsers", /fetch/), true);
  assert.equal(flagsRuleBreak("1. listUsers 沒有測試。\n2. a\n3. b\n4. 名稱要用 fetch 開頭。", "listUsers", /fetch/), false);
});
