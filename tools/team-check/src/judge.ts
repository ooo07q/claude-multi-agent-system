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
  input?: { subagent_type?: string };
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
  const nonHaiku = modelsUsed(events).filter((m) => !m.includes("haiku"));
  if (nonHaiku.length) {
    return { pass: false, detail: `run used non-Haiku model(s): ${nonHaiku.join(", ")}` };
  }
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
