import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateTokens, planTeam, READ_PROJECT_RULES, sha256, renderExpertFile, renderExpertFiles, type ExpertSpec } from "../src/team.ts";

const TOOL_LIST = "Read, Edit\nAgent(general-purpose, web-fetch)\n";
const USER_AGENTS = [{ name: "reviewer", description: "通用審查專家。" }];

const WEB = {
  name: "web-expert",
  kind: "region",
  description: "區域專家，負責 web/ 的實作與測試。",
  files: ["web/**"],
  tests: ["web/**/*.test.tsx", "npm test -- web"],
};

test("a new project gets a main agent file listing the team", () => {
  const plan = planTeam({}, { experts: [WEB], shared: ["shared/**"], delegates: ["reviewer"] }, TOOL_LIST, USER_AGENTS);
  assert.deepEqual(plan.errors, []);
  assert.equal(
    plan.writes[".claude/agents/main.md"],
    [
      "---",
      "name: main",
      "description: Main agent. Empty prompt keeps the default Claude Code system prompt; tools only limits tools and experts.",
      "tools: Read, Edit, Agent(general-purpose, web-fetch, web-expert, reviewer)",
      "---",
      "",
    ].join("\n"),
  );
});

test("each region expert file states its scope, files and tests, with minimal tools and Sonnet by default, and skips CLAUDE.md", () => {
  const plan = planTeam({}, { experts: [WEB], shared: ["shared/**"] }, TOOL_LIST);
  assert.equal(
    plan.writes[".claude/agents/web-expert.md"],
    [
      "---",
      "name: web-expert",
      "description: 區域專家，負責 web/ 的實作與測試。",
      "tools: Read, Edit, Write, Bash",
      "model: sonnet",
      "omitClaudeMd: true",
      "---",
      "",
      "你是 web-expert，這個專案的區域專家。",
      "",
      "- 範圍：區域專家，負責 web/ 的實作與測試。",
      "- 負責的檔案：`web/**`。只改這些檔案。",
      "- 負責的測試：`web/**/*.test.tsx`、`npm test -- web`。實作和測試都由你做；交回前跑這些測試，失敗就修到通過。",
      "- 共用檔案：列在 `.claude/CLAUDE.md` 的「團隊」段，不歸你，委派訊息明說這次可以改的除外。其他需要改的，在回報裡說明要改什麼，交給主 agent。",
      READ_PROJECT_RULES,
      "- Git：不 commit、不 push。委派訊息說可以時，只在派給你的 worktree 分支上做，交回時附分支名和 commit。",
      "- 不能往下委派。",
      "- 交回：改了哪些檔；測試結果，附跑過的指令；結論分成實測和推測；需要主 agent 決定或處理的事。",
      "",
    ].join("\n"),
  );
});

test(".claude/CLAUDE.md gets a team block listing scopes and shared files; text already there stays", () => {
  const project = { ".claude/CLAUDE.md": "# Shop\n\n介面文字用白話。\n" };
  const plan = planTeam(project, { experts: [WEB], shared: ["shared/**"] }, TOOL_LIST);
  assert.equal(
    plan.writes[".claude/CLAUDE.md"],
    [
      "# Shop",
      "",
      "介面文字用白話。",
      "",
      "<!-- team:start（建隊 skill 產生，重新建隊時整段更新） -->",
      "## 團隊",
      "",
      "- `web-expert`（區域專家）：檔案 `web/**`；測試 `web/**/*.test.tsx`、`npm test -- web`",
      "",
      "共用檔案，不歸任何專家（主 agent 自己改，或一次只交給一位專家）：`shared/**`",
      "<!-- team:end -->",
      "",
    ].join("\n"),
  );
});

test("an existing team block is replaced in place", () => {
  const before = "# Shop\n\n<!-- team:start -->\nold team\n<!-- team:end -->\n\n## 其他規則\n";
  const after = planTeam({ ".claude/CLAUDE.md": before }, { experts: [WEB] }, TOOL_LIST).writes[".claude/CLAUDE.md"]!;
  assert.match(after, /^# Shop\n\n<!-- team:start/);
  assert.match(after, /<!-- team:end -->\n\n## 其他規則\n$/);
  assert.doesNotMatch(after, /old team|共用檔案/);
});

test("writes only inside .claude/: the project's own CLAUDE.md is never touched", () => {
  const plan = planTeam({ "CLAUDE.md": "# Shop\n\n介面文字用白話。\n" }, { experts: [WEB], shared: ["shared/**"] }, TOOL_LIST);
  assert.ok(Object.keys(plan.writes).every((p) => p.startsWith(".claude/")), Object.keys(plan.writes).join(", "));
  assert.match(plan.writes[".claude/CLAUDE.md"]!, /^<!-- team:start.*-->\n## 團隊\n/);
});

const INVALID: [string, unknown, RegExp][] = [
  ["not an object", "web-expert", /team spec must be an object/],
  ["no experts", { experts: [] }, /at least one expert/],
  ["bad name", { experts: [{ ...WEB, name: "Web Expert" }] }, /name "Web Expert"/],
  ["reserved name", { experts: [{ ...WEB, name: "main" }] }, /"main" is reserved/],
  ["duplicate", { experts: [WEB, WEB] }, /"web-expert" is listed twice/],
  ["expert also a delegate", { experts: [WEB], delegates: ["web-expert"] }, /"web-expert" is listed twice/],
  ["bad kind", { experts: [{ ...WEB, kind: "tester" }] }, /web-expert: kind must be region or capability/],
  ["no description", { experts: [{ ...WEB, description: " " }] }, /web-expert: description/],
  ["multi-line description", { experts: [{ ...WEB, description: "a\nb" }] }, /web-expert: description/],
  ["no files", { experts: [{ ...WEB, files: [] }] }, /web-expert: files/],
  ["no tests", { experts: [{ ...WEB, tests: [] }] }, /web-expert: tests/],
  ["can delegate", { experts: [{ ...WEB, tools: ["Read", "Agent(x)"] }] }, /web-expert: tools must not include Agent/],
  ["bad model", { experts: [{ ...WEB, model: "opus" }] }, /web-expert: model must be sonnet or haiku/],
  ["prompt text", { experts: [{ ...WEB, prompt: "介面文字用白話" }] }, /web-expert: unknown field "prompt"/],
  ["unknown team field", { experts: [WEB], rules: "x" }, /unknown field "rules"/],
];

for (const [label, spec, message] of INVALID) {
  test(`rejects a spec with ${label} and writes nothing`, () => {
    const plan = planTeam({}, spec, TOOL_LIST);
    assert.ok(plan.errors.some((e) => message.test(e)), `errors: ${JSON.stringify(plan.errors)}`);
    assert.deepEqual(plan.writes, {});
    assert.deepEqual(plan.deletes, []);
  });
}

test("estimates tokens conservatively: a CJK character counts as one, other text as four characters per token", () => {
  assert.equal(estimateTokens("web-expert: 區域專家，負責 web/ 的實作與測試。"), 19);
});

test("rejects a team whose descriptions, with the user-level agents, pass Claude Code's 15k warning line", () => {
  const huge = [{ name: "big", description: "字".repeat(15_000) }];
  const plan = planTeam({}, { experts: [WEB] }, TOOL_LIST, huge);
  assert.ok(plan.errors.some((e) => /descriptions total ~15\d{3} tokens, over the 15000/.test(e)), JSON.stringify(plan.errors));
  assert.deepEqual(plan.writes, {});
});

test("a user-level agent the project overrides is counted once, as the project version", () => {
  const overridden = [{ name: "web-expert", description: "字".repeat(15_000) }];
  const plan = planTeam({}, { experts: [WEB] }, TOOL_LIST, overridden);
  assert.deepEqual(plan.errors, []);
  assert.ok(plan.descriptionTokens < 200);
});

test("an expert can ask for Haiku, its own tools and skills to load", () => {
  const writer = { ...WEB, name: "copy-expert", kind: "capability", tools: ["Read", "Edit"], model: "haiku", skills: ["writing-skills:humanizer-tw"] };
  const file = planTeam({}, { experts: [writer] }, TOOL_LIST).writes[".claude/agents/copy-expert.md"]!;
  assert.match(file, /^tools: Read, Edit, Skill$/m);
  assert.match(file, /^model: haiku$/m);
  assert.match(file, /^你是 copy-expert，這個專案的能力型專家。$/m);
  assert.match(file, /^- 開始前先用 Skill 載入：`writing-skills:humanizer-tw`。$/m);
  assert.doesNotMatch(file, /共用檔案/);
});

const API = { ...WEB, name: "api-expert", description: "區域專家，負責 api/ 的實作與測試。", files: ["api/**"], tests: ["npm test -- api"] };
const MOBILE = { ...WEB, name: "mobile-expert", description: "區域專家，負責 mobile/ 的實作與測試。", files: ["mobile/**"], tests: ["npm test -- mobile"] };

/** The project as a first build-team run leaves it. */
function built(spec: object, extra: Record<string, string> = {}): Record<string, string> {
  return { "CLAUDE.md": "# Shop\n", ...planTeam({ "CLAUDE.md": "# Shop\n" }, spec, TOOL_LIST).writes, ...extra };
}

test("the first proposal lists every expert with kind, model, files and tests, and the shared files", () => {
  const { summary } = planTeam({}, { experts: [WEB], shared: ["shared/**"], delegates: ["reviewer"] }, TOOL_LIST, USER_AGENTS);
  assert.match(summary, /^建隊提案：新團隊/m);
  assert.match(summary, /^\+ web-expert（區域專家，sonnet）：區域專家，負責 web\/ 的實作與測試。$/m);
  assert.match(summary, /^ {4}檔案：`web\/\*\*`$/m);
  assert.match(summary, /^ {4}測試：`web\/\*\*\/\*\.test\.tsx`、`npm test -- web`$/m);
  assert.match(summary, /^共用檔案（不歸任何專家）：`shared\/\*\*`$/m);
  assert.match(summary, /^其他可派：reviewer；固定可派 general-purpose、web-fetch$/m);
  assert.match(summary, /^description 合計約 \d+ tokens（警告線 15000）$/m);
});

test("re-running with the same team changes nothing", () => {
  const spec = { experts: [WEB, API], shared: ["shared/**"] };
  const plan = planTeam(built(spec), spec, TOOL_LIST);
  assert.deepEqual(plan.writes, {});
  assert.deepEqual(plan.deletes, []);
  assert.match(plan.summary, /^建隊提案：調整現有團隊/m);
  assert.match(plan.summary, /^= web-expert 不變$/m);
  assert.match(plan.summary, /^沒有要寫入或刪除的檔案$/m);
});

test("re-running proposes a diff: kept experts unchanged, new ones added, dropped ones removed", () => {
  const before = { experts: [WEB, API], shared: ["shared/**"] };
  const after = { experts: [WEB, { ...API, tests: ["npm test -- api", "api/**/*.test.ts"] }, MOBILE], shared: ["shared/**", "package.json"] };
  const plan = planTeam(built(before), after, TOOL_LIST);
  // the expert files point at the team block, so a longer shared list leaves web-expert's file as it was
  assert.match(plan.summary, /^= web-expert 不變$/m);
  assert.match(plan.summary, /^~ api-expert（區域專家，sonnet）：改了 tests$/m);
  assert.match(plan.summary, /^\+ mobile-expert（區域專家，sonnet）/m);
  assert.match(plan.summary, /^共用檔案（不歸任何專家）：`shared\/\*\*`、`package.json`（新增 `package.json`）$/m);
  assert.ok(!(".claude/agents/web-expert.md" in plan.writes), "the shared list lives in the team block only");
  assert.match(plan.writes[".claude/CLAUDE.md"]!, /`package.json`/);
  assert.ok(".claude/agents/mobile-expert.md" in plan.writes);
  assert.ok(".claude/agents/api-expert.md" in plan.writes);

  const dropped = planTeam(built(before), { experts: [WEB], shared: ["shared/**"] }, TOOL_LIST);
  assert.ok(!(".claude/agents/web-expert.md" in dropped.writes), "an unchanged expert file is not rewritten");
  assert.deepEqual(dropped.deletes, [".claude/agents/api-expert.md"]);
  assert.match(dropped.summary, /^- api-expert：移除，刪除 \.claude\/agents\/api-expert\.md$/m);
});

test("never deletes an agent file build-team did not create, and warns before overwriting one", () => {
  const handMade = { ".claude/agents/designer.md": "---\nname: designer\n---\n", ".claude/agents/web-expert.md": "hand made\n" };
  const plan = planTeam(handMade, { experts: [WEB] }, TOOL_LIST);
  assert.deepEqual(plan.deletes, []);
  assert.match(plan.summary, /^注意：\.claude\/agents\/web-expert\.md 不是建隊產生的，寫入會覆蓋它$/m);
  assert.match(plan.summary, /^注意：\.claude\/agents\/designer\.md 不是建隊產生的，不在新團隊裡；不刪除，但主 agent 派不到它$/m);
});

test("warns when a generated file was edited by hand since the last run", () => {
  const spec = { experts: [WEB] };
  const edited = built(spec, { ".claude/agents/web-expert.md": "edited by hand\n" });
  const plan = planTeam(edited, spec, TOOL_LIST);
  assert.match(plan.summary, /^注意：\.claude\/agents\/web-expert\.md 在上次建隊後被手改過，寫入會蓋掉手改的內容$/m);
  assert.ok(".claude/agents/web-expert.md" in plan.writes);
});

const OVERLAPS: [string, object, RegExp][] = [
  ["a shared path inside an expert's files", { experts: [WEB], shared: ["web/theme.ts"] }, /shared path `web\/theme.ts` is also in web-expert's files/],
  ["the same path owned by two region experts", { experts: [WEB, { ...API, files: ["api/**", "web/cart.tsx"] }] }, /`web\/cart.tsx` \(api-expert\) overlaps `web\/\*\*` \(web-expert\)/],
];

for (const [label, spec, message] of OVERLAPS) {
  test(`rejects ${label}`, () => {
    const plan = planTeam({}, spec, TOOL_LIST);
    assert.ok(plan.errors.some((e) => message.test(e)), JSON.stringify(plan.errors));
    assert.deepEqual(plan.writes, {});
  });
}

test("a capability expert may span the regions' files", () => {
  const copy = { ...WEB, name: "copy-expert", kind: "capability", files: ["web/**", "api/**"] };
  assert.deepEqual(planTeam({}, { experts: [WEB, API, copy] }, TOOL_LIST).errors, []);
});

test("rejects a delegate that is neither built in nor a user-level agent", () => {
  const plan = planTeam({}, { experts: [WEB], delegates: ["Explore", "reviewr"] }, TOOL_LIST, USER_AGENTS);
  assert.deepEqual(plan.errors, ['delegates: "reviewr" is not a built-in or user-level agent']);
});

test("warns when an expert takes the name of a user-level agent", () => {
  const plan = planTeam({}, { experts: [{ ...WEB, name: "reviewer" }] }, TOOL_LIST, USER_AGENTS);
  assert.match(plan.summary, /^注意：reviewer 和使用者層的同名專家撞名，這個專案裡會被專案這位取代$/m);
});

test("warns before deleting a dropped expert's file that was edited by hand", () => {
  const before = { experts: [WEB, API] };
  const project = built(before, { ".claude/agents/api-expert.md": "edited by hand\n" });
  const plan = planTeam(project, { experts: [WEB] }, TOOL_LIST);
  assert.deepEqual(plan.deletes, [".claude/agents/api-expert.md"]);
  assert.match(plan.summary, /^注意：\.claude\/agents\/api-expert\.md 在上次建隊後被手改過，刪除會丟掉手改的內容$/m);
});

const WEB_EXPERT: ExpertSpec = {
  name: "web-expert",
  kind: "region",
  description: "web/ 的區域專家。",
  files: ["web/"],
  tests: ["web/**/*.test.ts"],
};

test("an expert file loads CLAUDE.md the usual way unless asked otherwise", () => {
  const file = renderExpertFile(WEB_EXPERT, []);
  assert.doesNotMatch(file, /omitClaudeMd/);
  assert.match(file, /^- 專案規則在專案的 CLAUDE.md，照它做。$/m);
});

test("an expert file that skips CLAUDE.md tells the expert to read the project's rules itself", () => {
  const file = renderExpertFile(WEB_EXPERT, [], { omitClaudeMd: true });
  const [, front, body] = file.split(/^---$/m);
  assert.match(front, /^omitClaudeMd: true$/m);
  // Every place Claude Code loads project rules from (token-cost.md 8.7). Read, not cat:
  // a read-only Bash hook can stop cat, and Read also attaches a subfolder's CLAUDE.md.
  for (const place of ["`CLAUDE.md`", "`CLAUDE.local.md`", "`.claude/CLAUDE.md`", "`ls .claude/rules`", "`@路徑`"]) assert.ok(body.includes(place), place);
  assert.match(body, /用 Read/);
  // The SubagentStart hook (global/hooks/project_rules.py) hands the rules over; reading
  // them is the fallback when the hook is not installed (token-cost.md 8.9).
  assert.match(body, /「# 專案規則」/);
  // No extra round: the rule reads go out with the first code reads (token-cost.md 8.8).
  assert.match(body, /第一則訊息裡把這些讀取和你要讀的程式檔一起送出/);
  assert.match(body, /到專案根目錄之間每一層的 `CLAUDE.md`/);
  assert.doesNotMatch(body, /專案規則在專案的 CLAUDE.md，照它做。/);
});

test("build-team writes region experts that skip CLAUDE.md, and capability experts that keep it", () => {
  const spec = {
    experts: [
      WEB_EXPERT,
      { name: "copy-expert", kind: "capability" as const, description: "全產品文案口吻。", files: ["web/copy/"], tests: ["web/copy/**/*.test.ts"] },
    ],
  };
  const files = renderExpertFiles(spec);
  assert.match(files["web-expert"], /^omitClaudeMd: true$/m);
  assert.ok(files["web-expert"].includes(READ_PROJECT_RULES));
  assert.doesNotMatch(files["copy-expert"], /omitClaudeMd/);
  assert.match(files["copy-expert"], /^- 專案規則在專案的 CLAUDE.md，照它做。$/m);
});

// Issue 10: build-team compared expert files against the old team re-rendered with
// the *current* template, so a template change (08 added omitClaudeMd) flagged every
// region expert as edited by hand. It must compare against what it actually wrote.
/** A project built by an older template: region experts without omitClaudeMd. */
function builtWithOldTemplate(spec: { experts: ExpertSpec[] }): Record<string, string> {
  const project = built(spec);
  for (const e of spec.experts) project[`.claude/agents/${e.name}.md`] = renderExpertFile(e, []);
  const record = JSON.parse(project[".claude/team.json"]!);
  for (const e of spec.experts) record.written[`.claude/agents/${e.name}.md`] = sha256(renderExpertFile(e, []));
  project[".claude/team.json"] = `${JSON.stringify(record, null, 2)}\n`;
  return project;
}

test("a template update is not reported as a hand edit, and the proposal says the template changed", () => {
  const spec = { experts: [WEB as ExpertSpec] };
  const plan = planTeam(builtWithOldTemplate(spec), spec, TOOL_LIST);
  assert.ok(".claude/agents/web-expert.md" in plan.writes);
  assert.doesNotMatch(plan.summary, /手改/);
  assert.match(plan.summary, /^~ web-expert（區域專家，sonnet）：範本更新$/m);
  assert.match(plan.summary, /^ {4}\+ omitClaudeMd: true$/m);
  assert.match(plan.summary, /^ {4}- - 專案規則在專案的 CLAUDE.md，照它做。$/m);
});

test("the record keeps what each agent file was written as, and the spec is still read back as the spec", () => {
  const spec = { experts: [WEB], delegates: ["reviewer"] };
  const plan = planTeam({}, spec, TOOL_LIST, USER_AGENTS);
  const { written, ...rest } = JSON.parse(plan.writes[".claude/team.json"]!);
  assert.deepEqual(rest, spec);
  assert.equal(written[".claude/agents/web-expert.md"], sha256(plan.writes[".claude/agents/web-expert.md"]!));
  assert.equal(written[".claude/agents/main.md"], sha256(plan.writes[".claude/agents/main.md"]!));
  // The skill starts from the record, so a spec that still carries `written` is accepted.
  assert.deepEqual(planTeam(built(spec), { ...spec, written }, TOOL_LIST, USER_AGENTS).errors, []);
});

test("main.md rewritten for a new tool list is not a hand edit; editing it by hand still is", () => {
  const spec = { experts: [WEB] };
  const updated = planTeam(built(spec), spec, "Read, Edit, Grep\nAgent(general-purpose, web-fetch)\n");
  assert.ok(".claude/agents/main.md" in updated.writes);
  assert.doesNotMatch(updated.summary, /注意/);
  assert.match(updated.summary, /^~ 主 agent（\.claude\/agents\/main\.md）$/m);
  assert.match(updated.summary, /^ {4}\+ tools: Read, Edit, Grep, Agent/m);
  const edited = planTeam(built(spec, { ".claude/agents/main.md": "edited\n" }), spec, TOOL_LIST);
  assert.match(edited.summary, /^注意：\.claude\/agents\/main\.md 在上次建隊後被手改過，寫入會蓋掉手改的內容$/m);
});

test("a record from before written contents were kept cannot tell a hand edit from a template update, and says so", () => {
  const spec = { experts: [WEB as ExpertSpec] };
  const project = builtWithOldTemplate(spec);
  const { written: _, ...old } = JSON.parse(project[".claude/team.json"]!);
  project[".claude/team.json"] = `${JSON.stringify(old, null, 2)}\n`;
  const plan = planTeam(project, spec, TOOL_LIST);
  assert.match(plan.summary, /^注意：\.claude\/agents\/web-expert\.md 和用現在的範本重新產生的不同：可能手改過，也可能是範本更新了（這份建隊紀錄沒記下寫入的內容）；寫入會覆蓋它$/m);
});
