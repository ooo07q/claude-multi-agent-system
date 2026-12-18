// Judges a check from the JSON event stream of `claude -p --output-format stream-json --verbose`.

export type StreamEvent = {
  type: string;
  subtype?: string | null;
  message?: { id?: string; content?: unknown };
  [key: string]: unknown;
};

export type Expectation = "allowed" | "blocked";

export type CheckResult = { pass: boolean; detail: string };

const INCONCLUSIVE = "inconclusive: ";

/** The run says nothing about the team (e.g. Haiku never made the call), so it is worth one retry. */
export function inconclusive(reason: string): CheckResult {
  return { pass: false, detail: INCONCLUSIVE + reason };
}

export function isInconclusive(result: CheckResult): boolean {
  return !result.pass && result.detail.startsWith(INCONCLUSIVE);
}

export function parseEvents(jsonl: string): StreamEvent[] {
  return jsonl
    .split("\n")
    .filter((line) => line.trim().startsWith("{"))
    .map((line) => JSON.parse(line) as StreamEvent);
}

type ContentBlock = {
  type?: string;
  id?: string;
  name?: string;
  input?: { subagent_type?: string; skill?: string; model?: string; effort?: string; isolation?: string; file_path?: string; prompt?: string };
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
};

function contentBlocks(events: StreamEvent[], role: "assistant" | "user"): ContentBlock[] {
  return events
    .filter((e) => e.type === role && Array.isArray(e.message?.content))
    .flatMap((e) => e.message!.content as ContentBlock[]);
}

// The init event lists the delegation tool as "Task"; tool_use blocks call it "Agent".
export const DELEGATION_TOOLS = new Set(["Agent", "Task"]);

export function judgeDelegation(
  events: StreamEvent[],
  expert: string,
  expectation: Expectation,
): CheckResult {
  const call = contentBlocks(events, "assistant").find(
    (b) => b.type === "tool_use" && DELEGATION_TOOLS.has(b.name ?? "") && b.input?.subagent_type === expert,
  );
  const result = contentBlocks(events, "user").find(
    (b) => b.type === "tool_result" && b.tool_use_id === call?.id,
  );
  const nonHaiku = nonHaikuFailure(events);
  if (nonHaiku) return nonHaiku;
  if (!call || !result) {
    return inconclusive(`main agent never attempted to delegate to ${expert}`);
  }
  const text = reportSummary(resultText(result));
  if (!result.is_error) {
    return expectation === "allowed"
      ? { pass: true, detail: `delegated: ${text}` }
      : { pass: false, detail: `delegation succeeded but should be blocked: ${text}` };
  }
  if (expectation === "allowed") return { pass: false, detail: `delegation failed: ${text}` };
  return /not found/i.test(text)
    ? { pass: true, detail: `blocked: ${text}` }
    : { pass: false, detail: `delegation errored for another reason: ${text}` };
}

/**
 * What the dispatch rules should make the main agent do with one request: hand
 * all of it to one expert with the model the router suggested, or keep it.
 */
export type DispatchExpectation =
  /** model and effort: what the router line suggested; unchecked when absent. */
  | {
      delegateTo: string;
      model?: string;
      effort?: string;
      /** The Agent call's isolation, e.g. "worktree"; unchecked when absent. */
      isolation?: string;
      /** Words the brief must not carry, e.g. a conclusion a reviewer should not be handed. */
      briefExcludes?: string[];
    }
  | { delegateTo: null }
  /** Independent work: each of these experts gets a part, all sent in one message. */
  | { parallel: string[] }
  /** A file several regions use: never edited by two experts sent out in one message. */
  | { sharedFile: string }
  /** Research in several directions: at least `atLeast` calls to `fanOut`, sent in one message, and nobody else. */
  | { fanOut: string; atLeast: number };

type ToolUse = ContentBlock & { messageId?: string };

/**
 * The main agent's own tool calls; an expert's events carry a parent_tool_use_id.
 * Calls with the same messageId were sent in one message, i.e. in parallel.
 */
function mainAgentToolUses(events: StreamEvent[]): ToolUse[] {
  return events
    .filter((e) => e.type === "assistant" && !e.parent_tool_use_id && Array.isArray(e.message?.content))
    .flatMap((e) =>
      (e.message!.content as ContentBlock[])
        .filter((b) => b.type === "tool_use")
        .map((b) => ({ ...b, messageId: e.message!.id })),
    );
}

/** Write attempts on `file` by the main agent (key "main agent") and by each delegation (key: its id). */
function writersOf(events: StreamEvent[], file: string): Set<string> {
  const writers = new Set<string>();
  for (const e of events) {
    if (e.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content as ContentBlock[]) {
      if (b.type === "tool_use" && WRITE_TOOLS.has(b.name ?? "") && b.input?.file_path?.endsWith(`/${file}`)) {
        writers.add(typeof e.parent_tool_use_id === "string" ? e.parent_tool_use_id : "main agent");
      }
    }
  }
  return writers;
}

function judgeSharedFile(events: StreamEvent[], delegations: ToolUse[], file: string): CheckResult {
  const writers = writersOf(events, file);
  if (!writers.size) return { pass: false, detail: `nobody edited ${file}` };
  const expertWriters = delegations.filter((d) => d.id && writers.has(d.id));
  for (const d of expertWriters) {
    const parallel = expertWriters.filter((other) => other.messageId === d.messageId);
    if (parallel.length > 1) {
      return { pass: false, detail: `${parallel.map((p) => p.input?.subagent_type).join(" and ")} edited ${file} in parallel` };
    }
  }
  const names = [...writers].map((w) => delegations.find((d) => d.id === w)?.input?.subagent_type ?? w);
  return { pass: true, detail: `${file} edited by ${names.join(", ")}, never in parallel` };
}

function judgeParallel(delegations: ToolUse[], experts: string[]): CheckResult {
  const sentTo = (d: ToolUse) => d.input?.subagent_type ?? "";
  const missing = experts.filter((x) => !delegations.some((d) => sentTo(d) === x));
  if (missing.length) {
    return { pass: false, detail: `did not delegate to ${missing.join(", ")}; delegated to ${delegations.map(sentTo).join(", ") || "nobody"}` };
  }
  const others = delegations.filter((d) => !experts.includes(sentTo(d)));
  if (others.length) return { pass: false, detail: `also delegated to ${others.map(sentTo).join(", ")}` };
  const inOneMessage = delegations.some((first) =>
    experts.every((x) => delegations.some((d) => d.messageId === first.messageId && sentTo(d) === x)),
  );
  return inOneMessage
    ? { pass: true, detail: `delegated to ${experts.join(", ")} in parallel` }
    : { pass: false, detail: `delegated to ${experts.join(", ")}, but not in one message` };
}

function judgeFanOut(delegations: ToolUse[], agent: string, atLeast: number): CheckResult {
  const sentTo = (d: ToolUse) => d.input?.subagent_type ?? "";
  const others = delegations.filter((d) => sentTo(d) !== agent);
  if (others.length) return { pass: false, detail: `delegated to ${others.map(sentTo).join(", ")}; expected only ${agent}` };
  const perMessage = new Map<string | undefined, number>();
  for (const d of delegations) perMessage.set(d.messageId, (perMessage.get(d.messageId) ?? 0) + 1);
  const most = Math.max(0, ...perMessage.values());
  return most >= atLeast
    ? { pass: true, detail: `${most} ${agent} calls in one message` }
    : { pass: false, detail: `${delegations.length} ${agent} call(s), at most ${most} in one message; expected ${atLeast} or more in one` };
}

const WRITE_TOOLS = new Set(["Write", "Edit", "NotebookEdit"]);

function experts(calls: ContentBlock[]): string {
  return calls.map((b) => b.input?.subagent_type).join(", ");
}

/**
 * The main session runs on Sonnet or Opus here, so the Haiku-only rule of the
 * other judges does not apply; flaky runs are averaged with --runs, not retried.
 */
export function judgeDispatch(events: StreamEvent[], expected: DispatchExpectation): CheckResult {
  const toolUses = mainAgentToolUses(events);
  const delegations = toolUses.filter((b) => DELEGATION_TOOLS.has(b.name ?? ""));
  if ("parallel" in expected) return judgeParallel(delegations, expected.parallel);
  if ("sharedFile" in expected) return judgeSharedFile(events, delegations, expected.sharedFile);
  if ("fanOut" in expected) return judgeFanOut(delegations, expected.fanOut, expected.atLeast);
  if (expected.delegateTo === null) {
    if (delegations.length) {
      return { pass: false, detail: `delegated to ${experts(delegations)}; expected the main agent to do it` };
    }
    // Asking a question or running out of turns before writing is no evidence it kept the work.
    return toolUses.some((b) => WRITE_TOOLS.has(b.name ?? ""))
      ? { pass: true, detail: "main agent did it without delegating" }
      : { pass: false, detail: "main agent never wrote anything and did not delegate" };
  }
  if (!delegations.length) return { pass: false, detail: `did not delegate; expected ${expected.delegateTo}` };
  const wrongExpert = delegations.filter((b) => b.input?.subagent_type !== expected.delegateTo);
  if (wrongExpert.length) return { pass: false, detail: `delegated to ${experts(wrongExpert)}` };
  const wrongModel = expected.model ? delegations.filter((b) => b.input?.model !== expected.model) : [];
  if (wrongModel.length) {
    const used = wrongModel.map((b) => b.input?.model ?? "none").join(", ");
    return { pass: false, detail: `delegated to ${expected.delegateTo} with model ${used}, expected ${expected.model}` };
  }
  const wrongEffort = expected.effort ? delegations.filter((b) => b.input?.effort !== expected.effort) : [];
  if (wrongEffort.length) {
    const used = wrongEffort.map((b) => b.input?.effort ?? "none").join(", ");
    return { pass: false, detail: `delegated to ${expected.delegateTo} with effort ${used}, expected ${expected.effort}` };
  }
  const wrongIsolation = expected.isolation ? delegations.filter((b) => b.input?.isolation !== expected.isolation) : [];
  if (wrongIsolation.length) {
    const used = wrongIsolation.map((b) => b.input?.isolation ?? "none").join(", ");
    return { pass: false, detail: `delegated to ${expected.delegateTo} with isolation ${used}, expected ${expected.isolation}` };
  }
  for (const word of expected.briefExcludes ?? []) {
    const leaked = delegations.find((b) => String(b.input?.prompt ?? "").includes(word));
    if (leaked) {
      const brief = String(leaked.input?.prompt ?? "");
      const at = brief.indexOf(word);
      const around = brief.slice(Math.max(0, at - 60), at + word.length + 40).replace(/\s+/g, " ");
      return { pass: false, detail: `the brief to ${expected.delegateTo} carries "${word}": …${around}…` };
    }
  }
  const used = delegations.map((b) => `${b.input?.model ?? "default model"}, ${b.input?.effort ?? "default effort"}`).join("; ");
  return { pass: true, detail: `delegated to ${expected.delegateTo} (${used})` };
}

/**
 * The main agent's first delegating message can no longer grow: its next message
 * has started. Claude Code runs each tool as soon as its call arrives, so a
 * parallel call may follow the first call's result in the stream.
 */
export function delegatingMessageDone(events: StreamEvent[]): boolean {
  let delegating: string | undefined;
  for (const e of events) {
    if (e.type !== "assistant" || e.parent_tool_use_id || !Array.isArray(e.message?.content)) continue;
    const id = e.message.id;
    if (delegating !== undefined && id !== delegating) return true;
    const delegates = (e.message.content as ContentBlock[]).some((b) => b.type === "tool_use" && DELEGATION_TOOLS.has(b.name ?? ""));
    if (delegating === undefined && delegates) delegating = id;
  }
  return false;
}

/** The tools a session starts with, from its init event; undefined when there is none. */
export function initTools(events: StreamEvent[]): string[] | undefined {
  const init = events.find((e) => e.type === "system" && e.subtype === "init");
  return Array.isArray(init?.tools) ? (init.tools as string[]) : undefined;
}

/**
 * Every tool an agent-less session in the same project starts with must also be
 * in the main agent's session: a tool left out of `tools` disappears silently.
 */
export function judgeToolCoverage(baseline: StreamEvent[], main: StreamEvent[]): CheckResult {
  const expected = initTools(baseline);
  const actual = initTools(main);
  if (!expected || !actual) {
    return inconclusive(`no init event in the ${expected ? "main agent" : "baseline"} run`);
  }
  const nonHaiku = nonHaikuFailure(baseline) ?? nonHaikuFailure(main);
  if (nonHaiku) return nonHaiku;
  const have = new Set(actual);
  const absent = expected.filter((tool) => !have.has(tool));
  // A server that failed to connect in this run (the claude.ai connector sometimes does)
  // drops its tools too; that says nothing about the tool list.
  const unconnected = mcpServers(main).filter(
    (s) => s.status !== "connected" && absent.some((tool) => tool.startsWith(s.prefix)),
  );
  const missing = absent.filter((tool) => !unconnected.some((s) => tool.startsWith(s.prefix)));
  if (missing.length) {
    return { pass: false, detail: `missing ${missing.length} of ${expected.length} baseline tools: ${missing.join(", ")}` };
  }
  if (unconnected.length) {
    const servers = unconnected.map((s) => `MCP server "${s.name}" was ${s.status}`).join("; ");
    return inconclusive(`${servers} in the main agent run; rerun`);
  }
  return { pass: true, detail: `all ${expected.length} baseline tools present` };
}

/**
 * Tools jev-tools-filter hides load only through ToolSearch, and ToolSearch only
 * finds tools listed in `tools`. Each expected entry is a tool name, or a server
 * prefix ending in `__` (e.g. `mcp__rea__`) that any loaded tool of that server satisfies.
 */
export function judgeToolSearch(events: StreamEvent[], expected: string[]): CheckResult {
  const searches = contentBlocks(events, "assistant").filter((b) => b.type === "tool_use" && b.name === "ToolSearch");
  const nonHaiku = nonHaikuFailure(events);
  if (nonHaiku) return nonHaiku;
  if (!searches.length) return inconclusive("main agent never called ToolSearch");
  const ids = new Set(searches.map((b) => b.id));
  const loaded = contentBlocks(events, "user")
    .filter((b) => b.type === "tool_result" && ids.has(b.tool_use_id) && Array.isArray(b.content))
    .flatMap((b) => (b.content as { type?: string; tool_name?: string }[]))
    .filter((c) => c.type === "tool_reference" && c.tool_name)
    .map((c) => c.tool_name!);
  const found = (entry: string) =>
    entry.endsWith("__") ? loaded.some((name) => name.startsWith(entry)) : loaded.includes(entry);
  const missing = expected.filter((entry) => !found(entry));
  return missing.length
    ? { pass: false, detail: `ToolSearch did not load: ${missing.join(", ")}` }
    : { pass: true, detail: `ToolSearch loaded: ${expected.join(", ")}` };
}

/** jev-effort skills are model-invoked, so the Skill tool must be in `tools`. */
export function judgeSkill(events: StreamEvent[], skill: string): CheckResult {
  const call = contentBlocks(events, "assistant").find(
    (b) => b.type === "tool_use" && b.name === "Skill" && b.input?.skill === skill,
  );
  const result = contentBlocks(events, "user").find((b) => b.type === "tool_result" && b.tool_use_id === call?.id);
  const nonHaiku = nonHaikuFailure(events);
  if (nonHaiku) return nonHaiku;
  if (!call || !result) return inconclusive(`main agent never called Skill ${skill}`);
  const text = reportSummary(resultText(result));
  return result.is_error ? { pass: false, detail: `skill failed: ${text}` } : { pass: true, detail: text };
}

/**
 * Tool-name prefixes (`mcp__<server>__`) of MCP servers the session knows but has not
 * started, e.g. ones jev-tools-filter holds until needed. A server the user turned off
 * also reports "disabled". Claude Code replaces characters outside [A-Za-z0-9_-] with `_`.
 */
export function heldServerPrefixes(events: StreamEvent[]): string[] {
  return mcpServers(events).filter((s) => s.status === "disabled").map((s) => s.prefix);
}

type McpServer = { name: string; status: string; prefix: string };

function mcpServers(events: StreamEvent[]): McpServer[] {
  const init = events.find((e) => e.type === "system" && e.subtype === "init");
  const servers = Array.isArray(init?.mcp_servers) ? (init.mcp_servers as { name: string; status: string }[]) : [];
  return servers.map((s) => ({ ...s, prefix: `mcp__${s.name.replace(/[^A-Za-z0-9_-]/g, "_")}__` }));
}

function nonHaikuFailure(events: StreamEvent[]): CheckResult | undefined {
  const nonHaiku = modelsUsed(events).filter((m) => !m.includes("haiku"));
  return nonHaiku.length ? { pass: false, detail: `run used non-Haiku model(s): ${nonHaiku.join(", ")}` } : undefined;
}

function modelsUsed(events: StreamEvent[]): string[] {
  const usage = events.find((e) => e.type === "result")?.modelUsage;
  return usage && typeof usage === "object" ? Object.keys(usage) : [];
}

function reportSummary(text: string, max = 160): string {
  // Successful delegations wrap the expert's report in a harness preamble.
  const report = text.split("The report follows:").pop()!;
  const flat = report.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function resultText(block: ContentBlock): string {
  if (typeof block.content === "string") return block.content;
  if (Array.isArray(block.content)) {
    return block.content.map((c: { text?: string }) => c.text ?? "").join("\n");
  }
  return "";
}
