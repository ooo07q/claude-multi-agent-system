// What the build-team skill ran in a session, read from its stream-json events.

import type { StreamEvent } from "./judge.ts";

export type ToolRun = { command: string; output: string };

/** The team.ts calls of a session, with their output. */
export function teamCalls(events: StreamEvent[]): ToolRun[] {
  const uses = new Map<string, string>();
  const runs: ToolRun[] = [];
  for (const e of events) {
    const blocks = Array.isArray(e.message?.content) ? (e.message!.content as Record<string, unknown>[]) : [];
    for (const b of blocks) {
      if (e.type === "assistant" && b.type === "tool_use" && b.name === "Bash") {
        const command = String((b.input as { command?: string })?.command ?? "");
        if (command.includes("team.ts")) uses.set(String(b.id), command);
      }
      if (e.type === "user" && b.type === "tool_result" && uses.has(String(b.tool_use_id))) {
        const c = b.content;
        const output = typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => (x as { text?: string }).text ?? "").join("") : "";
        runs.push({ command: uses.get(String(b.tool_use_id))!, output });
      }
    }
  }
  return runs;
}

export const subcommand = (run: ToolRun, name: string) => new RegExp(`team\\.ts"?\\s+${name}\\b`).test(run.command);

/**
 * The skill ran the team check after its last successful apply and it passed.
 * The output is the tool's own, not the model's account of it.
 */
export function skillCheckAfterApply(events: StreamEvent[]): boolean {
  const calls = teamCalls(events);
  const applied = calls.findLastIndex((r) => subcommand(r, "apply") && r.output.includes("已寫入"));
  if (applied < 0) return false;
  const check = calls.slice(applied + 1).findLast((r) => subcommand(r, "check"));
  return !!check && /^all \d+ checks passed$/m.test(check.output);
}
