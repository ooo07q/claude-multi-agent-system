// The global reviewer and researcher (global/agents/) in two versions, for
// experiments: "skip" is the file as it is (omitClaudeMd and READ_PROJECT_RULES),
// "load" is the file before that change, loading CLAUDE.md like any agent.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { hasProjectRulesHook } from "./project-rules-hook.ts";
import { READ_PROJECT_RULES } from "./team.ts";

const GLOBAL_AGENTS = join(import.meta.dirname, "..", "..", "..", "global", "agents");

export type ClaudeMdMode = "load" | "skip";

const PROJECT_RULES_HOOK = join(import.meta.dirname, "..", "..", "..", "global", "hooks", "project_rules.py");

/** A sentence only the hook's text has (the expert line quotes 「# 專案規則」, so that cannot tell). */
export const PROJECT_RULES_HOOK_MARK = "由 SubagentStart hook 附上";

/**
 * Settings and environment that hand `agents` (experts that skip CLAUDE.md) the project
 * rules at start (global/hooks/project_rules.py), for a session's --settings. Agents
 * passed with --agents under a name with no agent file (reviewer-hooked) are named in
 * PROJECT_RULES_AGENTS; with no names, the hook finds them by omitClaudeMd in their
 * agent files, as in real use. The "load" group runs with PROJECT_RULES_HOOK=off instead, so a
 * globally installed copy stays out of it too.
 */
export function projectRulesHook(mode: ClaudeMdMode, agents: string[]): { settings: Record<string, unknown>; env: Record<string, string> } {
  if (mode === "load") return { settings: {}, env: { PROJECT_RULES_HOOK: "off" } };
  const env: Record<string, string> = agents.length ? { PROJECT_RULES_AGENTS: agents.join(",") } : {};
  // Installed in the user settings already (install-project-rules-hook): it runs anyway.
  const user = join(homedir(), ".claude", "settings.json");
  if (existsSync(user) && hasProjectRulesHook(JSON.parse(readFileSync(user, "utf8")))) return { settings: {}, env };
  const command = `/usr/bin/python3 ${JSON.stringify(PROJECT_RULES_HOOK)}`;
  return { settings: { hooks: { SubagentStart: [{ hooks: [{ type: "command", command }] }] } }, env };
}

function parts(name: string, mode: ClaudeMdMode): { front: string; body: string } {
  const [, front, body] = readFileSync(join(GLOBAL_AGENTS, `${name}.md`), "utf8").split(/^---$/m);
  if (!/^omitClaudeMd: true$/m.test(front) || !body.includes(READ_PROJECT_RULES))
    throw new Error(`global/agents/${name}.md no longer has omitClaudeMd and READ_PROJECT_RULES`);
  if (mode === "skip") return { front, body };
  return { front: front.replace(/^omitClaudeMd: true\n/m, ""), body: body.replace(`${READ_PROJECT_RULES}\n`, "") };
}

/** The global expert file without its hooks (a project expert's hooks do not run under -p). */
export function globalExpertFile(name: string, mode: ClaudeMdMode): string {
  const { front, body } = parts(name, mode);
  return `---${front.replace(/^hooks:\n(?:[ \t].*\n)*/m, "")}---${body}`;
}

/**
 * The same global expert as an --agents definition, hooks included: agents passed
 * on the command line run their hooks under -p, project agent files do not.
 */
export function globalExpertDefinition(name: string, mode: ClaudeMdMode): Record<string, unknown> {
  const { front, body } = parts(name, mode);
  const field = (key: string) => new RegExp(`^${key}: (.+)$`, "m").exec(front)?.[1].trim();
  const command = /^\s+command: (.+)$/m.exec(front)?.[1].trim();
  if (!command) throw new Error(`${name}.md has no hook command`);
  return {
    description: field("description"),
    tools: field("tools")!.split(",").map((t) => t.trim()),
    model: field("model"),
    prompt: body.trim(),
    hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command }] }] },
    ...(mode === "skip" ? { omitClaudeMd: true } : {}),
  };
}
