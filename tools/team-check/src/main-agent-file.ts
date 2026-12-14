// Renders the main agent file (ADR 0002) from the one tool list both layers share.

import { join } from "node:path";

export const TOOL_LIST_PATH = join(import.meta.dirname, "..", "main-agent-tools.txt");

export const MAIN_AGENT_DESCRIPTION =
  "Main agent. Empty prompt keeps the default Claude Code system prompt; tools only limits tools and experts.";

/**
 * Tool list format: entries separated by commas or newlines; `#` starts a comment.
 * One entry may be `Agent(a, b)`: the delegates every main agent file gets.
 */
export function parseToolList(text: string): { tools: string[]; delegates: string[] } {
  const tools: string[] = [];
  const delegates: string[] = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/#.*/, "").trim();
    if (!line) continue;
    const agent = /^Agent\((.*)\)$/.exec(line);
    if (agent) {
      delegates.push(...splitList(agent[1]!));
      continue;
    }
    tools.push(...splitList(line));
  }
  return { tools, delegates };
}

export function renderMainAgentFile(toolList: string, extraDelegates: string[]): string {
  const { tools, delegates } = parseToolList(toolList);
  const allDelegates = [...new Set([...delegates, ...extraDelegates])];
  const entries = allDelegates.length ? [...tools, `Agent(${allDelegates.join(", ")})`] : tools;
  // No body after the closing fence: any prompt text replaces the default system prompt.
  return ["---", "name: main", `description: ${MAIN_AGENT_DESCRIPTION}`, `tools: ${entries.join(", ")}`, "---", ""].join("\n");
}

function splitList(text: string): string[] {
  return text.split(",").map((s) => s.trim()).filter(Boolean);
}
