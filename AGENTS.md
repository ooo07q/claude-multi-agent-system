# Multi-agent systems

一個全域可用的 multi-agent 系統：使用者與主 agent 溝通，主 agent 管理多個專長子 agent，依專案組成不同 team。目前只支援 Claude 工具（見 `docs/adr/0001-claude-only.md`）。

研究筆記：`docs/research/`

## Agent skills

### Issue tracker

Issue 以 markdown 檔放在 `.scratch/<feature>/`。See `docs/agents/issue-tracker.md`.

### Triage labels

使用預設五個標籤（needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix）。See `docs/agents/triage-labels.md`.

### Domain docs

Single-context：根目錄一份 `GLOSSARY.md`，ADR 放 `docs/adr/`。See `docs/agents/domain.md`.
