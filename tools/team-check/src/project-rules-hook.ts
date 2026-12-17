// The SubagentStart hook that hands experts which skip CLAUDE.md the project rules
// (global/hooks/project_rules.py), as an entry in ~/.claude/settings.json.

/**
 * A sentence only the hook's text has, to tell from a transcript that the hook ran
 * (the expert line quotes 「# 專案規則」, so that cannot tell).
 */
export const PROJECT_RULES_HOOK_MARK = "由 SubagentStart hook 附上";

export const PROJECT_RULES_COMMAND = '/usr/bin/python3 "$HOME/.claude/hooks/project_rules.py"';

type Settings = Record<string, unknown>;
type HookGroup = { matcher?: string; hooks: { type: string; command: string }[] };

const hasCommand = (groups: HookGroup[]) => groups.some((g) => g.hooks?.some((h) => h.command === PROJECT_RULES_COMMAND));

/** Settings with the hook added; every other setting and hook stays. Adding it twice changes nothing. */
export function withProjectRulesHook(settings: Settings): { settings: Settings; changed: boolean } {
  const hooks = { ...((settings.hooks as Record<string, HookGroup[]>) ?? {}) };
  const current = hooks.SubagentStart ?? [];
  if (hasCommand(current)) return { settings, changed: false };
  hooks.SubagentStart = [...current, { hooks: [{ type: "command", command: PROJECT_RULES_COMMAND }] }];
  return { settings: { ...settings, hooks }, changed: true };
}

/** Whether these settings already run the hook (a session's own --settings must not add it twice). */
export function hasProjectRulesHook(settings: Settings): boolean {
  return hasCommand(((settings.hooks as Record<string, HookGroup[]>) ?? {}).SubagentStart ?? []);
}
