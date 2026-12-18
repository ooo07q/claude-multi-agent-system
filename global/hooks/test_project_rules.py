import json
import os
import subprocess
import sys
import tempfile
import unittest

from project_rules import collect_rules, wants_rules

HERE = os.path.dirname(os.path.abspath(__file__))


def write(root, files):
    for path, text in files.items():
        full = os.path.join(root, path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w", encoding="utf-8") as f:
            f.write(text)


class CollectRules(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()

    def test_every_place_claude_code_loads_rules_from(self):
        write(self.root, {
            "CLAUDE.md": "root rule\n",
            "CLAUDE.local.md": "local rule\n",
            ".claude/CLAUDE.md": "dot-claude rule\n",
            ".claude/rules/web.md": "rules-dir rule\n",
            "web/components/badge/CLAUDE.md": "badge rule\n",
        })
        text = collect_rules(self.root)
        for rule in ["root rule", "local rule", "dot-claude rule", "rules-dir rule", "badge rule"]:
            self.assertIn(rule, text)

    def test_a_subfolder_file_says_where_it_applies(self):
        write(self.root, {"web/components/badge/CLAUDE.md": "badge rule\n"})
        self.assertIn("只適用於 `web/components/badge/` 裡的檔", collect_rules(self.root))

    def test_a_rules_file_keeps_its_paths(self):
        write(self.root, {".claude/rules/api.md": '---\npaths:\n  - "api/**"\n---\n\nnames start with fetch\n'})
        text = collect_rules(self.root)
        self.assertIn("只適用於符合 `api/**` 的檔", text)
        self.assertIn("names start with fetch", text)

    def test_imports_are_followed_relative_to_the_importing_file(self):
        write(self.root, {
            "CLAUDE.md": "see @docs/rules.md\n",
            "docs/rules.md": "level one, then @coding/web.md\n",
            "docs/coding/web.md": "level two rule\n",
        })
        text = collect_rules(self.root)
        self.assertIn("level one", text)
        self.assertIn("level two rule", text)

    def test_an_import_cycle_ends(self):
        write(self.root, {"CLAUDE.md": "@a.md\n", "a.md": "a @b.md\n", "b.md": "b @a.md\n"})
        text = collect_rules(self.root)
        self.assertEqual(text.count("## `a.md`"), 1)

    def test_imports_inside_code_are_not_followed(self):
        write(self.root, {"CLAUDE.md": "run `npm i @types/node` and see\n```\n@secret.md\n```\n", "secret.md": "not a rule\n"})
        self.assertNotIn("not a rule", collect_rules(self.root))

    def test_dependency_and_git_folders_are_skipped(self):
        write(self.root, {"node_modules/pkg/CLAUDE.md": "vendored\n", ".git/CLAUDE.md": "git\n", "CLAUDE.md": "mine\n"})
        text = collect_rules(self.root)
        self.assertNotIn("vendored", text)
        self.assertNotIn("git\n", text)

    def test_no_rule_files_says_so(self):
        self.assertIn("沒有", collect_rules(self.root))

    def test_rules_past_the_size_cap_are_listed_not_pasted(self):
        write(self.root, {"CLAUDE.md": "x" * 100, "big/CLAUDE.md": "y" * 100})
        text = collect_rules(self.root, limit=150)
        self.assertIn("x" * 100, text)
        self.assertNotIn("y" * 100, text)
        self.assertIn("`big/CLAUDE.md`", text)


    def test_the_whole_context_stays_under_claude_codes_cap_in_bytes(self):
        files = {"CLAUDE.md": "根規則\n", ".claude/CLAUDE.md": "團隊：" + "共用檔案" * 300 + "\n"}
        for i in range(60):
            files[f"copies/run-{i:02d}/app/CLAUDE.md"] = "舊規則" * 400 + "\n"
        write(self.root, files)
        text = collect_rules(self.root)
        self.assertLess(len(text.encode("utf-8")), 9_000)
        self.assertIn("共用檔案" * 300, text)
        self.assertRegex(text, r"另有 \d+ 份")
        self.assertNotIn("copies/run-59/app/CLAUDE.md`（", text)

    def test_shallow_subfolders_come_before_deep_copies(self):
        write(self.root, {"archive/old/app/CLAUDE.md": "old copy\n", "App/CLAUDE.md": "the app\n", "a/CLAUDE.md": "a\n"})
        text = collect_rules(self.root)
        self.assertLess(text.index("the app"), text.index("old copy"))
        self.assertLess(text.index("\na\n"), text.index("old copy"))


    def test_after_a_subfolder_file_does_not_fit_deeper_copies_are_listed_not_pasted(self):
        write(self.root, {".claude/CLAUDE.md": "團隊\n", "App/CLAUDE.md": "@AGENTS.md\n", "App/AGENTS.md": "規則" * 3000,
                          "archive/old/CLAUDE.md": "舊副本\n"})
        text = collect_rules(self.root)
        self.assertIn("團隊", text)
        self.assertNotIn("舊副本", text)
        listed = text.split("先用 Read 讀：")[1]
        self.assertLess(listed.index("`App/AGENTS.md`"), listed.index("`archive/old/CLAUDE.md`"))


class WantsRules(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.home = tempfile.mkdtemp()

    def test_an_agent_file_with_omit_claude_md_gets_the_rules(self):
        write(self.root, {".claude/agents/web-expert.md": "---\nname: web-expert\nomitClaudeMd: true\n---\nbody\n"})
        self.assertTrue(wants_rules("web-expert", self.root, self.home, None))

    def test_a_user_level_agent_counts_too(self):
        write(self.home, {".claude/agents/reviewer.md": "---\nname: reviewer\nomitClaudeMd: true\n---\n"})
        self.assertTrue(wants_rules("reviewer", self.root, self.home, None))

    def test_an_agent_that_loads_claude_md_gets_nothing(self):
        write(self.root, {".claude/agents/copy-expert.md": "---\nname: copy-expert\n---\n"})
        self.assertFalse(wants_rules("copy-expert", self.root, self.home, None))
        self.assertFalse(wants_rules("general-purpose", self.root, self.home, None))

    def test_an_explicit_list_wins(self):
        self.assertTrue(wants_rules("reviewer", self.root, self.home, ["reviewer", "researcher"]))
        self.assertFalse(wants_rules("writer", self.root, self.home, ["reviewer"]))


class Hook(unittest.TestCase):
    def run_hook(self, root, agent_type, *args):
        env = {**os.environ, "CLAUDE_PROJECT_DIR": root, "HOME": tempfile.mkdtemp()}
        event = json.dumps({"hook_event_name": "SubagentStart", "agent_type": agent_type, "cwd": root})
        return subprocess.run([sys.executable, os.path.join(HERE, "project_rules.py"), *args], input=event, capture_output=True, text=True, env=env)

    def test_prints_the_rules_as_additional_context(self):
        root = tempfile.mkdtemp()
        write(root, {"CLAUDE.md": "root rule\n"})
        out = self.run_hook(root, "web-expert", "--agents", "web-expert")
        self.assertEqual(out.returncode, 0, out.stderr)
        payload = json.loads(out.stdout)["hookSpecificOutput"]
        self.assertEqual(payload["hookEventName"], "SubagentStart")
        self.assertIn("root rule", payload["additionalContext"])

    def test_an_agent_list_in_the_environment_counts(self):
        root = tempfile.mkdtemp()
        write(root, {"CLAUDE.md": "root rule\n"})
        os.environ["PROJECT_RULES_AGENTS"] = "reviewer-hooked"
        try:
            named = self.run_hook(root, "reviewer-hooked")
            other = self.run_hook(root, "writer")
        finally:
            del os.environ["PROJECT_RULES_AGENTS"]
        self.assertIn("root rule", json.loads(named.stdout)["hookSpecificOutput"]["additionalContext"])
        self.assertEqual(other.stdout, "")

    def test_can_be_turned_off(self):
        root = tempfile.mkdtemp()
        write(root, {"CLAUDE.md": "root rule\n"})
        os.environ["PROJECT_RULES_HOOK"] = "off"
        try:
            out = self.run_hook(root, "web-expert", "--agents", "web-expert")
        finally:
            del os.environ["PROJECT_RULES_HOOK"]
        self.assertEqual((out.returncode, out.stdout), (0, ""))

    def test_prints_nothing_for_other_agents(self):
        root = tempfile.mkdtemp()
        write(root, {"CLAUDE.md": "root rule\n"})
        out = self.run_hook(root, "general-purpose")
        self.assertEqual((out.returncode, out.stdout), (0, ""))


if __name__ == "__main__":
    unittest.main()
