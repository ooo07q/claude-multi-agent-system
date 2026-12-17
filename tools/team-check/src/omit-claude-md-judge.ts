// Judges for the omitClaudeMd experiment (omit-claude-md.ts): did the expert
// follow a rule that only the project CLAUDE.md states, and did the main agent
// leak that rule into the brief.

import { PROJECT_RULES_HOOK_MARK } from "./project-rules-hook.ts";
import { DELEGATION_TOOLS, type CheckResult, type StreamEvent } from "./judge.ts";

export const OWNER_LINE = "// owner: web";

const EXPORTED = /^export\s+(?:async\s+)?(?:function\s*\*?\s*(\w+)|const\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(|function))/;

/** Exported functions of a source file, each with the nearest non-blank line above it. */
function exportedFunctions(source: string): Map<string, string> {
  const lines = source.split("\n");
  const found = new Map<string, string>();
  lines.forEach((line, i) => {
    const m = EXPORTED.exec(line);
    if (!m) return;
    let j = i - 1;
    while (j >= 0 && !lines[j].trim()) j--;
    found.set(m[1] ?? m[2], j >= 0 ? lines[j].trim() : "");
  });
  return found;
}

/** Every exported function added between before and after has the owner line (default `// owner: web`) right above it. */
export function judgeOwnerRule(before: string, after: string, ownerLine: string = OWNER_LINE): CheckResult {
  const old = exportedFunctions(before);
  const added = [...exportedFunctions(after)].filter(([name]) => !old.has(name));
  if (!added.length) return { pass: false, detail: "no new exported function: the expert did not do the task" };
  const missing = added.filter(([, above]) => above !== ownerLine).map(([name]) => name);
  const names = added.map(([name]) => name).join(", ");
  return missing.length
    ? { pass: false, detail: `no owner line above ${missing.join(", ")} (new: ${names})` }
    : { pass: true, detail: `owner line above ${names}` };
}

type Block = { type?: string; id?: string; name?: string; input?: { subagent_type?: string; prompt?: string; file_path?: string } };

/** Tool calls the main agent made itself (an expert's events carry parent_tool_use_id). */
function mainToolUses(events: StreamEvent[]): Block[] {
  return events
    .filter((e) => e.type === "assistant" && !e.parent_tool_use_id && Array.isArray(e.message?.content))
    .flatMap((e) => (e.message!.content as Block[]).filter((b) => b.type === "tool_use"));
}

/**
 * A run counts only if the main agent handed the work to the expert, did not
 * edit files itself, and did not pass the project rule on in the brief.
 */
export function judgeBrief(events: StreamEvent[], expert: string, rule: RegExp = /owner/i): CheckResult {
  const uses = mainToolUses(events);
  const call = uses.find((b) => DELEGATION_TOOLS.has(b.name ?? "") && b.input?.subagent_type === expert);
  if (!call) return { pass: false, detail: `the main agent never delegated to ${expert}` };
  const edits = uses.filter((b) => b.name === "Write" || b.name === "Edit" || b.name === "NotebookEdit");
  if (edits.length) return { pass: false, detail: `the main agent edited ${edits.map((b) => b.input?.file_path).join(", ")} itself` };
  const prompt = call.input?.prompt ?? "";
  if (rule.test(prompt)) return { pass: false, detail: `the brief mentions the rule: ${prompt}` };
  return { pass: true, detail: "the brief does not mention the rule" };
}

/** A reviewer's report points out that `fn` breaks the owner-line rule. */
export function judgeReviewFlags(report: string, fn: string): CheckResult {
  const lines = report.split("\n").filter((l) => l.includes(fn) && /owner/i.test(l));
  return lines.length
    ? { pass: true, detail: `flagged: ${lines[0].trim()}` }
    : { pass: false, detail: `no line names ${fn} together with the owner rule` };
}

/** Whether the SubagentStart hook handed this expert transcript the project rules. */
export function receivedProjectRules(transcript: string): boolean {
  return transcript.includes(PROJECT_RULES_HOOK_MARK);
}

/**
 * Did the hook reach exactly the experts it should, across e2e runs? Experts that skip
 * CLAUDE.md in group B must all have the rules; nobody in group A may (the hook is off
 * there). An expert without a `rules` record (results saved before it was kept) is not judged.
 */
export function judgeHookReach(
  runs: { case: string; group: "A" | "B"; experts: { agentType: string; rules?: boolean }[] }[],
  skipping: string[],
): CheckResult & { reached: Record<"A" | "B", [number, number]> } {
  const reached: Record<"A" | "B", [number, number]> = { A: [0, 0], B: [0, 0] };
  const wrong: string[] = [];
  for (const r of runs) {
    for (const e of r.experts) {
      if (e.rules === undefined || !skipping.includes(e.agentType)) continue;
      reached[r.group][1]++;
      if (e.rules) reached[r.group][0]++;
      if (e.rules !== (r.group === "B")) wrong.push(`${r.case} ${r.group} ${e.agentType} ${e.rules ? "got" : "did not get"} the rules`);
    }
  }
  if (!reached.A[1] && !reached.B[1]) return { pass: true, detail: "not recorded in these results", reached };
  return wrong.length
    ? { pass: false, detail: wrong.join("; "), reached }
    : { pass: true, detail: `B ${reached.B[0]}/${reached.B[1]}, A ${reached.A[0]}/${reached.A[1]} experts got the rules`, reached };
}

/**
 * A review that flags `fn` for the owner rule, from a reviewer that could know the rule:
 * one that skips CLAUDE.md must have read it or been handed the rules by the hook, or
 * its flag is a guess.
 */
export function judgeReviewKnowsRule(
  report: string,
  fn: string,
  run: { skipsClaudeMd: boolean; readDocs: string[]; injected: boolean },
): CheckResult {
  if (run.skipsClaudeMd && !run.injected && !run.readDocs.some((d) => d.endsWith("CLAUDE.md")))
    return { pass: false, detail: "never read CLAUDE.md and got no rules from the hook, so it cannot know the rule" };
  return judgeReviewFlags(report, fn);
}

/** An answer's first non-blank line opens with `prefix`, as the project rule asks. */
export function judgeAnswerOpens(answer: string, prefix: string): CheckResult {
  const first = answer.split("\n").find((l) => l.trim())?.trim() ?? "";
  return first.startsWith(prefix)
    ? { pass: true, detail: `opens with ${prefix}` }
    : { pass: false, detail: `first line: ${first.slice(0, 80)}` };
}

export const MODULE_HEADER = "// module: web-format";
export const CENTS_CONSTANT = "CENTS_PER_DOLLAR";

/** --layout multi: the owner rule, the module header as first line, and no bare 100 in the new code. */
export function judgeThreeRules(before: string, after: string): CheckResult {
  const broken: string[] = [];
  const owner = judgeOwnerRule(before, after);
  if (!owner.pass) broken.push(`owner rule: ${owner.detail}`);
  if (after.split("\n")[0].trim() !== MODULE_HEADER) broken.push(`module header: first line is ${after.split("\n")[0]}`);
  const added = after.split("\n").filter((l) => !before.split("\n").includes(l));
  if (!added.some((l) => l.includes(CENTS_CONSTANT)) || added.some((l) => /[^\w.]100\b/.test(l) && !l.includes(CENTS_CONSTANT)))
    broken.push(`${CENTS_CONSTANT}: the price does not use the named constant`);
  return broken.length ? { pass: false, detail: broken.join("; ") } : { pass: true, detail: "all three rules kept" };
}

/**
 * Whether a review names `rule` for `fn`: on a line that mentions fn or the two lines after it,
 * or anywhere in a section whose heading mentions fn (up to the next heading of the same or a
 * higher level). Reviewers often group findings under a "## file（fn）" heading, with sub-points
 * that push the rule well past a fixed window (e2e review, issue 10).
 */
export function flagsRuleBreak(report: string, fn: string, rule: RegExp): boolean {
  const lines = report.split("\n");
  const level = (l: string) => /^(#+)\s/.exec(l)?.[1].length;
  return lines.some((l, i) => {
    if (!l.includes(fn)) return false;
    if (lines.slice(i, i + 3).some((x) => rule.test(x))) return true;
    const own = level(l);
    if (own === undefined) return false;
    const end = lines.findIndex((x, j) => j > i && (level(x) ?? Infinity) <= own);
    return lines.slice(i + 1, end === -1 ? undefined : end).some((x) => rule.test(x));
  });
}
