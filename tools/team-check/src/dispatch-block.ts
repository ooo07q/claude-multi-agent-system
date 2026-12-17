// Installs the global dispatch rules (global/CLAUDE.md) into ~/.claude/CLAUDE.md
// by replacing only the lines between the team-dispatch markers, so whatever
// else the user keeps in that file survives every reinstall.

const START = /^<!-- team-dispatch:start.*-->$/;
const END = /^<!-- team-dispatch:end -->$/;

/** Line indexes of the one start and one end marker, or the counts that make it ambiguous. */
function markers(lines: string[]): { start: number[]; end: number[] } {
  const start: number[] = [];
  const end: number[] = [];
  lines.forEach((line, i) => {
    if (START.test(line)) start.push(i);
    if (END.test(line)) end.push(i);
  });
  return { start, end };
}

/**
 * Returns the new ~/.claude/CLAUDE.md. Throws, rather than guessing, when the
 * markers are not exactly one start followed by one end.
 */
export function installDispatchBlock(existing: string | undefined, source: string): string {
  const block = source.replace(/\n*$/, "\n");
  const own = markers(block.trimEnd().split("\n"));
  if (own.start[0] !== 0 || own.end.length !== 1 || own.start.length !== 1 || own.end[0] !== block.trimEnd().split("\n").length - 1) {
    throw new Error("the source must be exactly one team-dispatch block, markers on its first and last lines");
  }
  if (existing === undefined || existing.trim() === "") return block;

  const lines = existing.split("\n");
  const { start, end } = markers(lines);
  if (!start.length && !end.length) return `${existing.replace(/\n*$/, "")}\n\n${block}`;
  if (start.length !== 1 || end.length !== 1 || start[0]! > end[0]!) {
    throw new Error(
      `~/.claude/CLAUDE.md has ${start.length} start and ${end.length} end team-dispatch markers (expected one of each, start first); fix them by hand`,
    );
  }
  const before = lines.slice(0, start[0]).join("\n");
  const after = lines.slice(end[0]! + 1).join("\n");
  return `${before ? `${before}\n` : ""}${block}${after}`;
}

/** The non-blank lines between the one start and one end marker. */
function blockLines(text: string, where: string): string[] {
  const lines = text.split("\n");
  const { start, end } = markers(lines);
  if (start.length !== 1 || end.length !== 1 || start[0]! > end[0]!) throw new Error(`${where} has no team-dispatch block (one start marker, then one end marker)`);
  return lines.slice(start[0]! + 1, end[0]).filter((l) => l.trim());
}

/**
 * What the repo block (global/CLAUDE.md) adds over the block installed in ~/.claude/CLAUDE.md,
 * as the text e2e --dispatch-diff appends for group B, so a new rule is measured before it is
 * installed. A removed line cannot be simulated by adding text, so that throws.
 */
export function addedDispatchLines(installed: string, source: string): string {
  const old = blockLines(installed, "~/.claude/CLAUDE.md");
  const next = blockLines(source, "global/CLAUDE.md");
  const removed = old.filter((l) => !next.includes(l));
  if (removed.length) throw new Error(`global/CLAUDE.md removes installed lines, which group B cannot simulate: ${removed.join(" / ")}`);
  return next.filter((l) => !old.includes(l)).join("\n");
}
