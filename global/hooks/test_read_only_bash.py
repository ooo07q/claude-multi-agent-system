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

    def test_write_options_of_read_commands_are_blocked(self):
        for command in [
            "sort -o out.txt in.txt",
            "sort --output=out.txt in.txt",
            "uniq in.txt out.txt",
            "tree -o out.txt",
            "sed 's/a/b/w out.txt' f",
            "sed -n '1w out.txt' f",
            "sed 'e touch x' f",
            "git diff --output=out.patch",
            "git -c core.pager='touch x' log",
            "git grep -Otouch foo",
            "rg --pre ./script foo",
            "ls > /dev/null.bak",
        ]:
            self.assertIsNotNone(judge_command(command, tests=False), command)
        for command in ["sort in.txt", "uniq in.txt", "sed -n '/when/p' f", "sed 's/a/w/g' f"]:
            self.assertIsNone(judge_command(command, tests=False), command)

    def test_test_runners_that_write_are_blocked(self):
        for command in [
            "npx tsc",
            "cargo clippy --fix",
            "npm test -- -u",
            "pytest --snapshot-update",
            "npm run lint -- --fix",
        ]:
            self.assertIsNotNone(judge_command(command, tests=True), command)


if __name__ == "__main__":
    unittest.main()
