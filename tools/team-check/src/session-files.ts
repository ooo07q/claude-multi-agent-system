// Where a `claude -p` session's transcripts are, and what they say: the expert
// transcripts under <session>/subagents, an agent's last report, the docs it opened.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { StreamEvent } from "./judge.ts";

const PROJECTS_DIR = join(homedir(), ".claude", "projects");

export function sessionId(events: StreamEvent[]): string | undefined {
  return events.find((e) => e.type === "system" && e.subtype === "init")?.session_id as string | undefined;
}

/** The session folder of a run, wherever Claude Code filed the project. */
export function sessionDir(session: string): string | undefined {
  for (const project of readdirSync(PROJECTS_DIR)) {
    const dir = join(PROJECTS_DIR, project, session);
    if (existsSync(dir) || existsSync(`${dir}.jsonl`)) return dir;
  }
}

/** Each expert's type, transcript, and whether the main agent ran it in the background (meta requestShape). */
export function expertTranscripts(dir: string): { agentType: string; jsonl: string; background?: boolean }[] {
  const subagents = join(dir, "subagents");
  if (!existsSync(subagents)) return [];
  return readdirSync(subagents)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => {
      const meta = join(subagents, f.replace(/\.jsonl$/, ".meta.json"));
      const info = existsSync(meta) ? (JSON.parse(readFileSync(meta, "utf8")) as { agentType?: string; requestShape?: string }) : {};
      const background = info.requestShape === undefined ? undefined : info.requestShape === "background";
      return { agentType: String(info.agentType ?? "?"), jsonl: readFileSync(join(subagents, f), "utf8"), background };
    });
}

/** The expert's last text, from its own transcript: the main agent may get only an "async agent launched" notice. */
export function lastText(jsonl: string): string {
  let text = "";
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    const e = JSON.parse(line) as { type?: string; message?: { content?: unknown } };
    if (e.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content as { type?: string; text?: string; name?: string; input?: { message?: string } }[]) {
      if (b.type === "text" && b.text?.trim()) text = b.text;
      // The final report may be delivered through the SubagentHandback tool instead of text.
      if (b.type === "tool_use" && b.name === "SubagentHandback" && b.input?.message) text = b.input.message;
    }
  }
  return text.trim();
}

/** Markdown files an expert opened, from its transcript: Read paths and .md names in Bash commands. */
export function docsRead(jsonl: string): string[] {
  const found = new Set<string>();
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    const e = JSON.parse(line) as { type?: string; message?: { content?: unknown } };
    if (e.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content as { type?: string; name?: string; input?: { file_path?: string; command?: string } }[]) {
      if (b.type !== "tool_use") continue;
      const text = b.name === "Read" ? (b.input?.file_path ?? "") : b.name === "Bash" ? (b.input?.command ?? "") : "";
      for (const m of text.matchAll(/[\w./-]*\.md\b/g)) found.add(m[0].replace(/^.*team-check-[^/]+\//, ""));
    }
  }
  return [...found].sort();
}
