import assert from "node:assert/strict";
import { test } from "node:test";
import { addedDispatchLines, installDispatchBlock } from "../src/dispatch-block.ts";

const SOURCE = "<!-- team-dispatch:start（來源） -->\n# 分派\n\n新規則\n<!-- team-dispatch:end -->\n";
const OLD_BLOCK = "<!-- team-dispatch:start（來源） -->\n# 分派\n\n舊規則\n<!-- team-dispatch:end -->\n";

test("a missing CLAUDE.md becomes just the block", () => {
  assert.equal(installDispatchBlock(undefined, SOURCE), SOURCE);
});

test("replaces only the marked block; the user's own rules before and after it stay", () => {
  const existing = `# 我的規則\n\n先寫的\n\n${OLD_BLOCK}\n# 寫作：去 AI 味\n\n@~/.claude/plugins/x/SKILL.md\n`;
  assert.equal(
    installDispatchBlock(existing, SOURCE),
    `# 我的規則\n\n先寫的\n\n${SOURCE}\n# 寫作：去 AI 味\n\n@~/.claude/plugins/x/SKILL.md\n`,
  );
});

test("a CLAUDE.md without the block gets it appended, its text untouched", () => {
  assert.equal(installDispatchBlock("# 我的規則\n", SOURCE), `# 我的規則\n\n${SOURCE}`);
});

const MALFORMED: [string, string][] = [
  ["a start marker without an end", "<!-- team-dispatch:start -->\n舊\n# 我的規則\n"],
  ["an end marker without a start", "# 我的規則\n<!-- team-dispatch:end -->\n"],
  ["two blocks", `${OLD_BLOCK}\n${OLD_BLOCK}`],
  ["the end before the start", "<!-- team-dispatch:end -->\n<!-- team-dispatch:start -->\n"],
];

for (const [label, existing] of MALFORMED) {
  test(`refuses ${label} instead of guessing where the block ends`, () => {
    assert.throws(() => installDispatchBlock(existing, SOURCE), /team-dispatch markers/);
  });
}

test("refuses a source that is not exactly one marked block", () => {
  assert.throws(() => installDispatchBlock("# 我的規則\n", "# 分派\n沒有標記\n"), /source/);
});

// e2e --dispatch-diff: group B gets only what the repo block adds over the installed one.
const INSTALLED_FILE = "# me\n\n<!-- team-dispatch:start（x） -->\n# 分派\n\n## 委派訊息\n\n- 寫明目標。\n<!-- team-dispatch:end -->\n";
const REPO_BLOCK = "<!-- team-dispatch:start（x） -->\n# 分派\n\n## 委派訊息\n\n- 寫明目標。\n\n## 等專家交回\n\n- 同步等它交回。\n<!-- team-dispatch:end -->\n";

test("the lines the repo block adds over the installed block, in order", () => {
  assert.equal(addedDispatchLines(INSTALLED_FILE, REPO_BLOCK), "## 等專家交回\n- 同步等它交回。");
});

test("nothing added when the installed block is current", () => {
  assert.equal(addedDispatchLines(INSTALLED_FILE.replace("# me\n\n", ""), REPO_BLOCK.replace("\n## 等專家交回\n\n- 同步等它交回。", "")), "");
});

test("a repo block that drops an installed line cannot be simulated by adding text, so it throws", () => {
  assert.throws(() => addedDispatchLines(INSTALLED_FILE, REPO_BLOCK.replace("- 寫明目標。\n", "")), /removes.*寫明目標/);
});

test("an installed CLAUDE.md without the block throws instead of treating every line as new", () => {
  assert.throws(() => addedDispatchLines("# me\n", REPO_BLOCK), /no team-dispatch block/);
});
