# 主 agent 用 prompt 留空的 agent 檔啟動

2026-12-13 使用者決定（取代 2026-12-10 的「不用 `--agent`」）：

主 agent 用一份 agent 定義檔啟動，可以用 `--agent`，也可以用 `agent` 設定。這份檔案的 prompt 留空，只寫 `tools`，用 `Agent(...)` allowlist 硬性限制主 agent 能委派哪些專家。

Claude Code 官方文件寫明：agent 檔的 prompt 留空、也沒有 `memory` 欄位時，預設 system prompt 不會被替換，CLAUDE.md 也照常載入。所以主 agent 仍是使用者平常對話的那個 Claude Code，編排規則寫在 CLAUDE.md。

已實測（`prototypes/agent-allowlist/README.md`）：

- prompt 留空時，allowlist 仍然生效；
- 專案的 `agent` 設定和 `--agent` 效果相同；
- 內建專家也受限。

代價：`tools` 必須列出主 agent 需要的每一個工具（包括 `Skill`），漏列的工具會直接消失。Claude Code 日後新增的工具，也要手動加進清單。
