import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installDispatchBlock } from "../src/dispatch-block.ts";
import { AGENTS, HOOK_FILES, installStatus, ITEMS, MAIN_DELEGATES, REPO } from "../src/install-status.ts";
import { renderMainAgentFile } from "../src/main-agent-file.ts";
import { withProjectRulesHook } from "../src/project-rules-hook.ts";

/** A home with everything installed the way global/README.md says; removed when the test ends. */
function installedHome(t: TestContext): string {
  const home = mkdtempSync(join(tmpdir(), "install-status-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const claude = join(home, ".claude");
  for (const dir of ["agents", "hooks", "skills"]) mkdirSync(join(claude, dir), { recursive: true });
  for (const name of AGENTS) copyFileSync(join(REPO, "global", "agents", `${name}.md`), join(claude, "agents", `${name}.md`));
  for (const name of Object.keys(HOOK_FILES)) copyFileSync(join(REPO, "global", "hooks", name), join(claude, "hooks", name));
  writeFileSync(join(claude, "agents", "main.md"), renderMainAgentFile(readFileSync(join(REPO, "tools", "team-check", "main-agent-tools.txt"), "utf8"), MAIN_DELEGATES));
  writeFileSync(join(claude, "CLAUDE.md"), installDispatchBlock("# my own rules\n", readFileSync(join(REPO, "global", "CLAUDE.md"), "utf8")));
  writeFileSync(join(claude, "settings.json"), JSON.stringify(withProjectRulesHook({ agent: "main", env: { CLAUDE_CODE_FORK_SUBAGENT: "0" } }).settings));
  symlinkSync(join(REPO, "global", "skills", "build-team"), join(claude, "skills", "build-team"));
  return home;
}

function statusOf(home: string, item: string) {
  const s = installStatus(REPO, home).find((x) => x.item === item);
  assert.ok(s, `installStatus reports no item named ${item}`);
  return s;
}

test("a fresh install is all ok, and every piece README installs is checked", (t) => {
  const all = installStatus(REPO, installedHome(t));
  assert.deepEqual(all.filter((s) => s.state !== "ok"), []);
  assert.equal(all.length, AGENTS.length + Object.keys(HOOK_FILES).length + 5);
});

test("an agent file that differs from the repo is stale, with the copy command as fix", (t) => {
  const home = installedHome(t);
  appendFileSync(join(home, ".claude", "agents", "reviewer.md"), "old line\n");
  const s = statusOf(home, ITEMS.agent("reviewer"));
  assert.equal(s.state, "stale");
  assert.match(s.fix ?? "", /cp global\/agents\/reviewer\.md/);
});

test("an old dispatch block is stale; the user's own lines around it do not count", (t) => {
  const home = installedHome(t);
  const path = join(home, ".claude", "CLAUDE.md");
  writeFileSync(path, readFileSync(path, "utf8").replace("## Model", "## Model (old)"));
  assert.equal(statusOf(home, ITEMS.dispatch).state, "stale");
});

test("missing pieces are missing: hook script, settings entry, skill link", (t) => {
  const home = installedHome(t);
  rmSync(join(home, ".claude", "hooks", "project_rules.py"));
  writeFileSync(join(home, ".claude", "settings.json"), "{}");
  unlinkSync(join(home, ".claude", "skills", "build-team"));
  assert.equal(statusOf(home, ITEMS.hook("project_rules.py")).state, "missing");
  assert.match(statusOf(home, ITEMS.hook("project_rules.py")).fix ?? "", /install-project-rules-hook/);
  assert.equal(statusOf(home, ITEMS.settings).state, "missing");
  assert.equal(statusOf(home, ITEMS.skill).state, "missing");
});

test("settings.json without fork mode turned off is missing the wait-for-experts setting, and says how to add it", (t) => {
  const home = installedHome(t);
  const path = join(home, ".claude", "settings.json");
  const settings = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...settings, env: { OTHER: "1" } }));
  const s = statusOf(home, ITEMS.waitForExperts);
  assert.equal(s.state, "missing");
  assert.match(s.fix ?? "", /CLAUDE_CODE_FORK_SUBAGENT/);
  writeFileSync(path, JSON.stringify({ ...settings, env: { CLAUDE_CODE_FORK_SUBAGENT: "1" } }));
  assert.equal(statusOf(home, ITEMS.waitForExperts).state, "missing");
});

test("a settings.json that is not valid JSON is reported stale instead of crashing the check", (t) => {
  const home = installedHome(t);
  writeFileSync(join(home, ".claude", "settings.json"), '{"agent": "main",');
  assert.equal(statusOf(home, ITEMS.settings).state, "stale");
});

test("main.md generated from an older tool list is stale", (t) => {
  const home = installedHome(t);
  appendFileSync(join(home, ".claude", "agents", "main.md"), "\n");
  assert.equal(statusOf(home, ITEMS.main).state, "stale");
});
