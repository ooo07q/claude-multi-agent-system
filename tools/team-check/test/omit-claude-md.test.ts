import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEvents } from "../src/judge.ts";
import { judgeAnswerOpens, judgeBrief, judgeOwnerRule, judgeReviewFlags, judgeThreeRules } from "../src/omit-claude-md-judge.ts";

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
