#!/usr/bin/env python3
"""PreToolUse hook for experts that must not change files (researcher, reviewer).

Lets a Bash command through only when every part of it is a known read or
search command; with --tests, common test and typecheck runners are allowed
too; with --web-access, the web-access skill's read-only scripts, curl calls
to the allowed paths of its local browser proxy, and plain GET to public web
pages are allowed too. Anything else is blocked with exit code 2, and the
reason goes back to the expert. A command that passes must run inside macOS
sandbox-exec, which refuses file writes outside the temp folders and tool
caches, so even code a test run executes cannot change the project. The hook
does not wrap the command itself (auto mode will not run a command a hook rewrote): it blocks the
plain command and tells the expert the wrapped one to send, then lets exactly
that wrapped form through for the session's own permission check.

Hook input (stdin): {"tool_name": "Bash", "tool_input": {"command": "..."}}
"""

from __future__ import annotations

import ipaddress
import json
import os
import re
import shlex
import sys
from urllib.parse import parse_qs, urlsplit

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
HARMLESS_REDIRECTS = re.compile(r"\d?>&\d|&?\d?>\s*/dev/null(?![\w./-])")
# Options of allowed commands that write files or run other programs.
WRITE_OPTIONS = {
    "sort": ("-o", "--output"),
    "tree": ("-o",),
    "rg": ("--pre",),
    "git": ("--output", "-O", "--open-files-in-pager"),
}
# Options that make a test runner change files (fixes, snapshot updates).
RUNNER_WRITE_OPTIONS = ("--fix", "-u", "--update-snapshot", "--updateSnapshot", "--snapshot-update", "--write")
# web-access skill (--web-access): its scripts that only read, and its local CDP proxy. The proxy runs outside
# the sandbox, so every proxy call is checked by path: /screenshot with ?file= writes any file, /setFiles uploads
# local files to a page, /shutdown stops the service the main agent shares.
WEB_ACCESS_SCRIPT = re.compile(
    r"^(~|" + re.escape(os.path.expanduser("~")) + r")/\.claude/plugins/cache/web-access/web-access/"
    r"\d+\.\d+\.\d+/scripts/(check-deps|find-url|match-site)\.mjs$")
PROXY_HOSTS = {"localhost", "127.0.0.1"}
PROXY_PORT = 3456
PROXY_PATHS = {"/health", "/targets", "/new", "/close", "/navigate", "/back", "/eval", "/scroll", "/info",
               "/click", "/clickAt", "/clickXY", "/frames", "/screenshot"}
CURL_FLAGS = {"-s", "-S", "-sS", "-Ss", "--silent", "--show-error", "-f", "--fail", "--compressed",
              "-i", "--include", "-I", "--head"}
CURL_VALUE_OPTIONS = {"-H", "--header", "-m", "--max-time", "-A", "--user-agent", "--connect-timeout"}
CURL_SEND_OPTIONS = {"-X", "--request", "-d", "--data", "--data-raw", "--data-urlencode", "--data-binary"}
# sed commands that write a file or run a shell: w/W/e as a command, or a w/e flag on s///.
SED_WRITES = re.compile(r"(^|[;{}\n]|[0-9$/])\s*[wWe]\s+\S|s(.).*?\2.*?\2[gpiImM0-9]*[we]")


def judge_command(command: str, tests: bool, web: bool = False) -> str | None:
    """None if the command only reads; otherwise the reason it is blocked."""
    if re.search(r"\$\(|`|<\(|>\(", command):
        return "command substitution is not allowed"
    if re.search(r"\$['\"]", command):
        return "$'...' and $\"...\" quoting is not allowed: the quote check cannot follow it"
    command = HARMLESS_REDIRECTS.sub(" ", command)
    parts, reason = split_parts(command)
    if reason:
        return reason
    for part in parts:
        try:
            words = shlex.split(part)
        except ValueError:
            return f"cannot parse: {part.strip()}"
        assigned = False
        while words and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", words[0]):
            words, assigned = words[1:], True  # leading VAR=value
        if web and assigned:
            return "setting shell variables is not allowed here (NODE_OPTIONS and the like run code)"
        if web and words and words[0] in ("curl", "node"):
            # bash expands after this check, so what runs must be exactly what was judged
            if "$" in part:
                return f"$ in a {words[0]} command is not allowed: bash would expand it after this check"
        if words:
            reason = judge_simple(words, tests, web)
            if reason:
                return reason
    return None


def split_parts(command: str) -> tuple[list[str], str | None]:
    """The simple commands between unquoted ; | & && || and newlines; an unquoted > is a write."""
    parts, cur, quote, i = [], [], None, 0
    while i < len(command):
        c = command[i]
        if quote == "'":
            cur.append(c)
            quote = None if c == "'" else quote
        elif c == "\\" and i + 1 < len(command):
            cur.append(command[i:i + 2])
            i += 2
            continue
        elif quote == '"':
            cur.append(c)
            quote = None if c == '"' else quote
        elif c in "'\"":
            quote = c
            cur.append(c)
        elif c == ">":
            return [], "writing to a file with > is not allowed"
        elif c in ";|&\n":
            parts.append("".join(cur))
            cur = []
            if command[i:i + 2] in ("&&", "||"):
                i += 1
        else:
            cur.append(c)
        i += 1
    if quote:
        return [], "cannot parse: a quote is not closed"
    parts.append("".join(cur))
    return parts, None


def judge_simple(words: list[str], tests: bool, web: bool = False) -> str | None:
    name, args = words[0], words[1:]
    if web and name == "node" and args and WEB_ACCESS_SCRIPT.fullmatch(args[0]):
        return None
    if web and name == "curl":
        return judge_curl(args)
    if tests and is_test_runner(name, args):
        if name == "npx" and "--noEmit" not in args:
            return "npx tsc without --noEmit writes .js files"
        if any(a.split("=")[0] in RUNNER_WRITE_OPTIONS for a in args):
            return "fix or snapshot-update options change files"
        return None
    if name != "git" and name not in READ_COMMANDS:
        return f"{name} is not on the read-only list"
    for option in WRITE_OPTIONS.get(name, ()):
        if any(a == option or a.startswith(option + "=") or (option == "-O" and a.startswith("-O")) for a in args):
            return f"{name} {option} writes files or runs another program"
    if name == "git":
        while args and args[0] in ("-C", "--no-pager"):
            args = args[2:] if args[0] == "-C" else args[1:]
        if not args:
            return "git without a subcommand is not allowed"
        if args[0] not in GIT_READ:
            return f"git {args[0]} is not a read-only git command"  # also catches -c config overrides
        return None
    if name == "uniq" and len([a for a in args if not a.startswith("-")]) > 1:
        return "uniq with an output file writes it"
    if name == "sed" and any(a.startswith("-i") or a.startswith("--in-place") for a in args):
        return "sed -i edits files"
    if name == "sed" and any(SED_WRITES.search(a) for a in args if not a.startswith("-")):
        return "sed w/e commands write files or run a shell"
    if name == "find" and FIND_WRITES.intersection(args):
        return "find with -delete/-exec can change files"
    return None


def judge_curl(args: list[str]) -> str | None:
    """curl may call the allowed paths of the local web-access proxy, and read public web pages with plain GET."""
    urls, sends, i = [], False, 0
    while i < len(args):
        a, value = args[i], (args[i + 1] if i + 1 < len(args) else "")
        if a in CURL_FLAGS:
            i += 1
        elif a in CURL_VALUE_OPTIONS:
            if value.startswith("@"):
                return f"curl {a} @file sends a local file"
            i += 2
        elif a in CURL_SEND_OPTIONS:
            if a in ("-d", "--data", "--data-binary") and value.startswith("@"):
                return "curl reading a request body from a file is not allowed"
            if a == "--data-urlencode" and re.match(r"^[^=]*@", value):
                return "curl --data-urlencode name@file sends a local file"
            sends, i = True, i + 2
        elif a.startswith("-"):
            return f"curl {a} is not allowed (it can write files, follow redirects or change what curl does)"
        else:
            urls.append(a)
            i += 1
    if not urls:
        return "curl needs a URL"
    for u in urls:
        reason = judge_url(u, sends)
        if reason:
            return reason
    return None


def judge_url(url: str, sends: bool) -> str | None:
    if re.search(r"[{}\[\]\s]", url):
        return "curl would expand {} or [] in a URL as a pattern"
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return f"cannot parse URL: {url}"
    host = (parts.hostname or "").rstrip(".")
    if parts.scheme not in ("http", "https") or not host:
        return "curl needs http(s) URLs"
    if host in PROXY_HOSTS and port == PROXY_PORT:
        if parts.path not in PROXY_PATHS:
            return f"web-access proxy path {parts.path or '/'} is not allowed"
        if parts.path == "/screenshot" and ("file" in parse_qs(parts.query) or sends):
            return "/screenshot may only return the image; its file= writes a file outside the sandbox"
        return None
    if sends:
        return "curl may send data only to the web-access proxy on localhost:3456"
    if port not in (None, 80, 443):
        return f"curl to port {port} is not allowed: only public web pages on 80 or 443"
    if host in PROXY_HOSTS or host.endswith(".localhost") or re.fullmatch(r"(0x)?[0-9a-f.]+", host):
        try:
            address = ipaddress.ip_address(host)
        except ValueError:
            return f"curl to {host} is not allowed: only public web pages and the web-access proxy"
        if not address.is_global:
            return f"curl to {host} is not allowed: only public web pages and the web-access proxy"
    return None


def is_test_runner(name: str, args: list[str]) -> bool:
    if name == "npm" and len(args) >= 2 and args[0] == "run":
        return args[1] in NPM_RUN_SCRIPTS
    if name in ("python3", "python") and args[:2] == ["-m", "pytest"]:
        return True
    return any(name == cmd and (first is None or (args and args[0] == first)) for cmd, first in TEST_RUNNERS)


# The sandbox profile and the environment it runs with live next to this hook.
HOOK_DIR = os.path.dirname(os.path.abspath(__file__))
SANDBOX_PREFIX = f"/usr/bin/sandbox-exec -f {shlex.quote(HOOK_DIR + '/read-only.sb')} /bin/bash -c "
ENV_PREFIX = f". {shlex.quote(HOOK_DIR + '/read-only.env')}; "


def sandboxed(command: str) -> str:
    """The command wrapped so that it cannot write files outside temp folders and tool caches."""
    return SANDBOX_PREFIX + shlex.quote(ENV_PREFIX + command)


def unwrapped(command: str) -> str | None:
    """The inner command if `command` is exactly sandboxed(inner); otherwise None."""
    if not command.startswith(SANDBOX_PREFIX):
        return None
    try:
        words = shlex.split(command[len(SANDBOX_PREFIX):])
    except ValueError:
        return None
    if len(words) != 1 or not words[0].startswith(ENV_PREFIX):
        return None
    inner = words[0][len(ENV_PREFIX):]
    # Only the canonical quoting counts, so bash and shlex cannot read it differently.
    return inner if sandboxed(inner) == command else None


def main() -> int:
    tests = "--tests" in sys.argv[1:]
    web = "--web-access" in sys.argv[1:]
    payload = json.load(sys.stdin)
    if payload.get("tool_name") != "Bash":
        return 0
    command = payload.get("tool_input", {}).get("command", "")
    inner = unwrapped(command)
    reason = judge_command(command if inner is None else inner, tests, web)
    allowed = "read and search commands" + (" and test runners" if tests else "") + (" and the web-access skill" if web else "")
    if reason is not None:
        print(f"Blocked: {reason}. This expert must not change files; only {allowed} are allowed.", file=sys.stderr)
        return 2
    if inner is not None:
        # The sandboxed form of a read-only command: let it through unchanged, so the
        # session's own permission check (auto mode included) reviews what really runs.
        return 0
    # A hook must not rewrite the command itself: auto mode reviews a call before the
    # hook runs and refuses to vouch for a rewritten one. So the expert sends it again.
    print(
        "Not run yet. Run this exact command instead; it runs the same command in a "
        f"sandbox that denies file writes. Copy it character for character:\n{sandboxed(command)}",
        file=sys.stderr,
    )
    return 2


if __name__ == "__main__":
    sys.exit(main())
