#!/usr/bin/env python3
"""SubagentStart hook: hand an expert that skips CLAUDE.md (omitClaudeMd) the project's rules.

An expert with omitClaudeMd: true does not get the user CLAUDE.md (the writing rules it
has no use for), but it also loses the project's rules. This hook gives those back at no
cost in turns: it collects every file Claude Code would load as project memory and prints
them as additionalContext. Experts that load CLAUDE.md themselves get nothing.

Collected, in order: CLAUDE.md, CLAUDE.local.md, .claude/CLAUDE.md, .claude/rules/**/*.md
(with their paths: scope), each with its @imports followed, then every CLAUDE.md in a
subfolder, shallowest first (Claude Code attaches those only when a file there is read, so a
file that does not exist yet would miss them). What does not fit under LIMIT is listed by path
for the expert to Read when it works in that folder.

Usage (settings.json):
  "SubagentStart": [{"hooks": [{"type": "command",
    "command": "/usr/bin/python3 \\"$HOME/.claude/hooks/project_rules.py\\""}]}]
--agents a,b   give the rules to exactly these agent types instead of looking for
               omitClaudeMd in their agent files.
PROJECT_RULES_AGENTS=a,b in the environment does the same as --agents (experiments use it
for agents passed with claude --agents, which have no agent file to look in).
PROJECT_RULES_HOOK=off in the environment turns the hook off (experiments use it for
the "before" group).
"""

import json
import os
import re
import sys

ROOT_FILES = ["CLAUDE.md", "CLAUDE.local.md", os.path.join(".claude", "CLAUDE.md")]
SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "dist", "build", "target", "__pycache__", ".next"}
MAX_DEPTH = 8
MAX_IMPORT_DEPTH = 5
# Claude Code replaces hook context over about 10 KB (UTF-8 bytes, so a Chinese character counts 3) with a 2 KB
# preview, so the rules pasted here stay under LIMIT bytes and the list of files left out names at most LISTED of them:
# the whole context stays under 9 KB.
LIMIT = 7_500
LISTED = 8
HEADER = "# 專案規則\n\n以下是這個專案的規則檔，由 SubagentStart hook 附上（你沒有載入 CLAUDE.md）。照這些規則做，附上的檔不用再讀。\n"


def read(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except (OSError, UnicodeDecodeError):
        return None


def strip_code(text):
    """Text with fenced blocks and inline code removed: @ inside code is not an import."""
    text = re.sub(r"```.*?```", "", text, flags=re.S)
    return re.sub(r"`[^`\n]*`", "", text)


def imports(text, base, home):
    for m in re.finditer(r"(?:^|\s)@([^\s`'\"<>]+)", strip_code(text)):
        raw = m.group(1).rstrip(".,;:)）。，")
        path = os.path.join(home, raw[2:]) if raw.startswith("~/") else os.path.join(base, raw)
        if os.path.isfile(path):
            yield os.path.normpath(path)


def front_matter_paths(text):
    m = re.match(r"---\n(.*?)\n---\n?", text, flags=re.S)
    if not m:
        return None, text
    paths = re.findall(r'^\s*-\s*["\']?([^"\'\n]+)["\']?\s*$', m.group(1), flags=re.M) if re.search(r"^paths:", m.group(1), flags=re.M) else []
    return paths or None, text[m.end():]


def rule_files(root):
    """(path, note) in the order Claude Code loads them; subfolder CLAUDE.md files last."""
    out = [(os.path.join(root, f), None) for f in ROOT_FILES]
    rules_dir = os.path.join(root, ".claude", "rules")
    for dirpath, dirnames, filenames in os.walk(rules_dir):
        dirnames.sort()
        for name in sorted(filenames):
            if name.endswith(".md"):
                out.append((os.path.join(dirpath, name), "rules"))
    subfolders = []
    for dirpath, dirnames, filenames in os.walk(root):
        rel = os.path.relpath(dirpath, root)
        depth = 0 if rel == "." else rel.count(os.sep) + 1
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".") and depth < MAX_DEPTH)
        if rel != "." and "CLAUDE.md" in filenames:
            subfolders.append((depth, rel))
    # shallowest first: when the budget runs out, what is left out is the deep copies (archives, test results)
    out += [(os.path.join(root, rel, "CLAUDE.md"), "subfolder") for _, rel in sorted(subfolders)]
    return out


def size_of(text):
    return len(text.encode("utf-8"))


def collect_rules(root, home=None, limit=LIMIT):
    home = home or os.path.expanduser("~")
    sections, skipped, seen, size = [], [], set(), 0
    full = False  # once a subfolder file does not fit, deeper ones are listed too, so the list starts with what matters most

    def add(path, note, depth, skip=False):
        nonlocal size, full
        path = os.path.normpath(path)
        if path in seen or depth > MAX_IMPORT_DEPTH:
            return
        text = read(path)
        if text is None:
            return
        seen.add(path)
        rel = os.path.relpath(path, root) if path.startswith(root + os.sep) else path
        scope = ""
        if note == "subfolder":
            scope = f"（只適用於 `{os.path.dirname(rel)}/` 裡的檔）"
        elif note == "rules":
            paths, text = front_matter_paths(text)
            if paths:
                scope = "（只適用於符合 " + "、".join(f"`{p}`" for p in paths) + " 的檔）"
        elif note and note.startswith("import:"):
            scope = f"（由 `{note[7:]}` 引入）"
        section = f"## `{rel}`{scope}\n\n{text.strip()}\n"
        in_subfolder = note == "subfolder" or (note or "").startswith("import:") and os.sep in rel
        if skip or (full and in_subfolder) or size + size_of(section) > limit:
            skipped.append(rel)
            skip = True
            full = full or in_subfolder
        else:
            size += size_of(section)
            sections.append(section)
        for imported in imports(text, os.path.dirname(path), home):
            add(imported, f"import:{rel}", depth + 1, skip)

    for path, note in rule_files(root):
        add(path, note, 0)
    if not sections and not skipped:
        return HEADER + "\n這個專案沒有 CLAUDE.md、CLAUDE.local.md 或 .claude/rules 規則檔。\n"
    tail = ""
    if skipped:
        tail = "\n沒附上的規則檔（太長）。動手改檔前，先用 Read 讀其中位在你要改的檔同一個資料夾或上層資料夾的那幾份：" + "、".join(f"`{p}`" for p in skipped[:LISTED])
        if len(skipped) > LISTED:
            tail += f"；另有 {len(skipped) - LISTED} 份更深的子資料夾 CLAUDE.md，改到那些資料夾的檔時同樣先讀"
        tail += "\n"
    return HEADER + "\n" + "\n".join(sections) + tail


def omits_claude_md(path):
    text = read(path)
    if not text:
        return None
    m = re.match(r"---\n(.*?)\n---", text, flags=re.S)
    return bool(m and re.search(r"^omitClaudeMd:\s*true\s*$", m.group(1), flags=re.M))


def wants_rules(agent_type, root, home, only):
    if only is not None:
        return agent_type in only
    for base in (root, home):
        found = omits_claude_md(os.path.join(base, ".claude", "agents", f"{agent_type}.md"))
        if found is not None:
            return found
    return False


def main(argv):
    if os.environ.get("PROJECT_RULES_HOOK") == "off":
        return 0
    only = None
    if os.environ.get("PROJECT_RULES_AGENTS"):
        only = [a for a in os.environ["PROJECT_RULES_AGENTS"].split(",") if a]
    if "--agents" in argv:
        only = [a for a in argv[argv.index("--agents") + 1].split(",") if a]
    event = json.load(sys.stdin)
    root = os.environ.get("CLAUDE_PROJECT_DIR") or event.get("cwd") or os.getcwd()
    home = os.path.expanduser("~")
    if not wants_rules(event.get("agent_type", ""), root, home, only):
        return 0
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "SubagentStart", "additionalContext": collect_rules(root, home)}}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
