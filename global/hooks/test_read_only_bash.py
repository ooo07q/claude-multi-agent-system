import unittest

from read_only_bash import judge_command


class JudgeCommand(unittest.TestCase):
    def test_search_and_read_commands_pass(self):
        for command in [
            "grep -rn 'foo' src | head -20",
            "find . -name '*.ts' -type f",
            "cd src && ls -la && wc -l *.ts",
            "git log --oneline -5 && git diff HEAD~1 -- src",
            "sed -n 1,40p README.md 2>/dev/null",
        ]:
            self.assertEqual(judge_command(command, tests=False), None, command)

    def test_writes_are_blocked(self):
        for command in [
            "echo hi > notes.md",
            "cat a >> b",
            "rm -rf build",
            "sed -i '' s/a/b/ file",
            "find . -name '*.tmp' -delete",
            "git commit -m x",
            "ls && touch x",
            "echo $(rm x)",
            "npm install",
        ]:
            self.assertIsNotNone(judge_command(command, tests=False), command)

    def test_test_runners_pass_only_when_tests_are_allowed(self):
        for command in [
            "npm test",
            "npm run typecheck",
            "npx tsc --noEmit",
            "node --test test/a.test.ts",
            "cd tools && npm test 2>&1 | tail -5",
        ]:
            self.assertEqual(judge_command(command, tests=True), None, command)
            self.assertIsNotNone(judge_command(command, tests=False), command)


if __name__ == "__main__":
    unittest.main()
