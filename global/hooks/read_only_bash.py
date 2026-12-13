#!/usr/bin/env python3
"""PreToolUse hook for experts that must not change files (researcher, reviewer).

Lets a Bash command through only when every part of it is a known read or
search command; with --tests, common test and typecheck runners are allowed
too. Anything else is blocked with exit code 2, and the reason goes back to
the expert. This guards against accidental writes; it is not a sandbox (a
test run, for example, executes project code).

Hook input (stdin): {"tool_name": "Bash", "tool_input": {"command": "..."}}
"""

from __future__ import annotations

import json
import re
import shlex
import sys

READ_COMMANDS = {
    "cat", "head", "tail", "less", "wc", "ls", "tree", "pwd", "cd", "file", "stat", "du",
    "grep", "egrep", "fgrep", "rg", "find", "sed", "sort", "uniq", "cut", "tr", "diff", "cmp",
    "echo", "printf", "which", "basename", "dirname", "realpath", "jq", "true",
}
GIT_READ = {
    "log", "show", "diff", "status", "blame", "grep", "ls-files", "rev-parse",
    "shortlog", "describe", "cat-file",
}
# (command, first argument or None for any) pairs a reviewer may run.
TEST_RUNNERS = [
    ("npm", "test"), ("npx", "tsc"), ("node", "--test"), ("pytest", None),
    ("cargo", "test"), ("cargo", "check"), ("cargo", "clippy"), ("go", "test"), ("go", "vet"),
]
NPM_RUN_SCRIPTS = {"test", "typecheck", "lint", "check"}
FIND_WRITES = {"-delete", "-exec", "-execdir", "-ok", "-okdir", "-fprint", "-fprint0", "-fprintf", "-fls"}
HARMLESS_REDIRECTS = re.compile(r"\d?>&\d|&?\d?>\s*/dev/null")


def judge_command(command: str, tests: bool) -> str | None:
    """None if the command only reads; otherwise the reason it is blocked."""
    if re.search(r"\$\(|`|<\(|>\(", command):
        return "command substitution is not allowed"
    command = HARMLESS_REDIRECTS.sub(" ", command)
    if ">" in command:
        return "writing to a file with > is not allowed"
    for part in re.split(r"&&|\|\||[;|&\n]", command):
        try:
            words = shlex.split(part)
        except ValueError:
            return f"cannot parse: {part.strip()}"
        while words and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", words[0]):
            words = words[1:]  # leading VAR=value
        if words:
            reason = judge_simple(words, tests)
            if reason:
                return reason
    return None


def judge_simple(words: list[str], tests: bool) -> str | None:
    name, args = words[0], words[1:]
    if tests and is_test_runner(name, args):
        return None
    if name == "git":
        while args and args[0] in ("-C", "--no-pager", "-c"):
            args = args[2:] if args[0] in ("-C", "-c") else args[1:]
        if args and args[0] in GIT_READ:
            return None
        return f"git {args[0] if args else ''} is not a read-only git command".replace("  ", " ")
    if name not in READ_COMMANDS:
        return f"{name} is not on the read-only list"
    if name == "sed" and any(a.startswith("-i") or a.startswith("--in-place") for a in args):
        return "sed -i edits files"
    if name == "find" and FIND_WRITES.intersection(args):
        return "find with -delete/-exec can change files"
    return None


def is_test_runner(name: str, args: list[str]) -> bool:
    if name == "npm" and len(args) >= 2 and args[0] == "run":
        return args[1] in NPM_RUN_SCRIPTS
    if name in ("python3", "python") and args[:2] == ["-m", "pytest"]:
        return True
    return any(name == cmd and (first is None or (args and args[0] == first)) for cmd, first in TEST_RUNNERS)


def main() -> int:
    tests = "--tests" in sys.argv[1:]
    payload = json.load(sys.stdin)
    if payload.get("tool_name") != "Bash":
        return 0
    reason = judge_command(payload.get("tool_input", {}).get("command", ""), tests)
    if reason is None:
        return 0
    allowed = "read and search commands" + (" and test runners" if tests else "")
    print(f"Blocked: {reason}. This expert must not change files; only {allowed} are allowed.", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
