// Judges a check from the JSON event stream of `claude -p --output-format stream-json --verbose`.

export type StreamEvent = {
  type: string;
  subtype?: string | null;
  message?: { content?: unknown };
  [key: string]: unknown;
};

export type Expectation = "allowed" | "blocked";

export type CheckResult = { pass: boolean; detail: string };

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
  input?: { subagent_type?: string; skill?: string };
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
const DELEGATION_TOOLS = new Set(["Agent", "Task"]);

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
    return { pass: false, detail: `inconclusive: main agent never attempted to delegate to ${expert}` };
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
    return { pass: false, detail: `inconclusive: no init event in the ${expected ? "main agent" : "baseline"} run` };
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
    return { pass: false, detail: `inconclusive: ${servers} in the main agent run; rerun` };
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
  if (!searches.length) return { pass: false, detail: "inconclusive: main agent never called ToolSearch" };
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
  if (!call || !result) return { pass: false, detail: `inconclusive: main agent never called Skill ${skill}` };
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

const INCONCLUSIVE = "inconclusive:";

/**
 * Haiku sometimes ignores the instruction and never makes the call, which says
 * nothing about the team. Such a run is retried once; a conclusive result is final.
 */
export async function retryInconclusive(run: () => Promise<CheckResult>): Promise<CheckResult> {
  const first = await run();
  if (first.pass || !first.detail.startsWith(INCONCLUSIVE)) return first;
  const second = await run();
  return second.detail.startsWith(INCONCLUSIVE) ? second : { ...second, detail: `${second.detail} (after one inconclusive run)` };
}
