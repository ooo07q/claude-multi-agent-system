import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { globalExpertDefinition, globalExpertFile } from "../src/global-experts.ts";
import { PROJECT_RULES_HOOK_MARK } from "../src/project-rules-hook.ts";
import { REPO } from "../src/install-status.ts";
import { renderExpertFile, READ_PROJECT_RULES } from "../src/team.ts";

const GLOBAL_EXPERTS = ["reviewer", "researcher"];
const agentFile = (name: string) => readFileSync(join(REPO, "global", "agents", `${name}.md`), "utf8");

// global/agents/*.md carry a copy of READ_PROJECT_RULES (team.ts); a stale copy used to
// surface only when an experiment ran.
for (const name of GLOBAL_EXPERTS) {
  test(`global/agents/${name}.md carries the current READ_PROJECT_RULES line exactly`, () => {
    assert.ok(agentFile(name).split("\n").includes(READ_PROJECT_RULES), `re-copy READ_PROJECT_RULES from team.ts into global/agents/${name}.md`);
  });

  test(`${name} builds in both experiment versions`, () => {
    for (const mode of ["load", "skip"] as const) {
      assert.match(globalExpertFile(name, mode), /^---\nname: /);
      assert.equal(typeof globalExpertDefinition(name, mode).prompt, "string");
    }
    assert.doesNotMatch(globalExpertFile(name, "load"), /omitClaudeMd/);
  });
}

// Judges tell "the hook handed over the rules" by this mark, so it may appear in the
// hook's text and nowhere an expert reads anyway.
test("the hook mark is in the hook's text and in no expert file", () => {
  assert.ok(readFileSync(join(REPO, "global", "hooks", "project_rules.py"), "utf8").includes(PROJECT_RULES_HOOK_MARK));
  assert.ok(!READ_PROJECT_RULES.includes(PROJECT_RULES_HOOK_MARK));
  for (const name of GLOBAL_EXPERTS) assert.ok(!agentFile(name).includes(PROJECT_RULES_HOOK_MARK), name);
  const expert = renderExpertFile({ name: "web-expert", kind: "region", description: "web", files: ["web/**"], tests: ["web/**/*.test.ts"] }, [], { omitClaudeMd: true });
  assert.ok(!expert.includes(PROJECT_RULES_HOOK_MARK));
});
