import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installDispatchBlock } from "../src/dispatch-block.ts";
import { installStatus, MAIN_DELEGATES, REPO } from "../src/install-status.ts";
import { renderMainAgentFile } from "../src/main-agent-file.ts";
import { withProjectRulesHook } from "../src/project-rules-hook.ts";

/** A home with everything installed the way global/README.md says. */
function installedHome(): string {
  const home = mkdtempSync(join(tmpdir(), "install-status-"));
  const claude = join(home, ".claude");
  for (const dir of ["agents", "hooks", "skills"]) mkdirSync(join(claude, dir), { recursive: true });
  for (const name of ["writer", "researcher", "reviewer"]) copyFileSync(join(REPO, "global", "agents", `${name}.md`), join(claude, "agents", `${name}.md`));
  for (const name of ["read_only_bash.py", "read-only.sb", "read-only.env", "project_rules.py"]) copyFileSync(join(REPO, "global", "hooks", name), join(claude, "hooks", name));
  writeFileSync(join(claude, "agents", "main.md"), renderMainAgentFile(readFileSync(join(REPO, "tools", "team-check", "main-agent-tools.txt"), "utf8"), MAIN_DELEGATES));
  writeFileSync(join(claude, "CLAUDE.md"), installDispatchBlock("# my own rules\n", readFileSync(join(REPO, "global", "CLAUDE.md"), "utf8")));
  writeFileSync(join(claude, "settings.json"), JSON.stringify(withProjectRulesHook({ agent: "main" }).settings));
  symlinkSync(join(REPO, "global", "skills", "build-team"), join(claude, "skills", "build-team"));
  return home;
}

const stateOf = (home: string, item: string) => installStatus(REPO, home).find((s) => s.item === item)?.state;

test("a fresh install is all ok", () => {
  const home = installedHome();
  const bad = installStatus(REPO, home).filter((s) => s.state !== "ok");
  assert.deepEqual(bad, []);
  rmSync(home, { recursive: true });
});

test("an agent file that differs from the repo is stale, with the copy command as fix", () => {
  const home = installedHome();
  appendFileSync(join(home, ".claude", "agents", "reviewer.md"), "old line\n");
  const s = installStatus(REPO, home).find((x) => x.item === "agents/reviewer.md");
  assert.equal(s?.state, "stale");
  assert.match(s?.fix ?? "", /cp global\/agents\/reviewer\.md/);
  rmSync(home, { recursive: true });
});

test("an old dispatch block is stale; the user's own lines around it do not count", () => {
  const home = installedHome();
  const path = join(home, ".claude", "CLAUDE.md");
  writeFileSync(path, readFileSync(path, "utf8").replace("## Model", "## Model (old)"));
  assert.equal(stateOf(home, "CLAUDE.md dispatch block"), "stale");
  rmSync(home, { recursive: true });
});

test("missing pieces are missing: hook script, settings entry, skill link", () => {
  const home = installedHome();
  rmSync(join(home, ".claude", "hooks", "project_rules.py"));
  writeFileSync(join(home, ".claude", "settings.json"), "{}");
  unlinkSync(join(home, ".claude", "skills", "build-team"));
  assert.equal(stateOf(home, "hooks/project_rules.py"), "missing");
  assert.equal(stateOf(home, "settings.json SubagentStart hook"), "missing");
  assert.equal(stateOf(home, "skills/build-team"), "missing");
  rmSync(home, { recursive: true });
});

test("main.md generated from an older tool list is stale", () => {
  const home = installedHome();
  appendFileSync(join(home, ".claude", "agents", "main.md"), "\n");
  assert.equal(stateOf(home, "agents/main.md"), "stale");
  rmSync(home, { recursive: true });
});
