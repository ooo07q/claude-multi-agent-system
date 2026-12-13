# 03: 全域層上線：全域主 agent 檔、agent 設定、三位通用專家

**What to build:** 在任何資料夾開 Claude Code，都以主 agent 身分啟動。沒有團隊的專案只能派寫作、研究、審查三位通用專家，以及 Explore、Plan、general-purpose、web-fetch（ADR 0003）。通用專家各有最小工具，不含委派，預設 Sonnet，不設 memory。這張會改使用者真正的全域設定：先備份，寫入前必須取得使用者確認。

**Blocked by:** 02（完整工具清單，從這份清單產生主 agent 檔）

**Status:** ready-for-human

- [x] 全域主 agent 檔由 02 的工具清單產生，委派清單是三位通用專家加 Explore、Plan、general-purpose、web-fetch
- [x] 三位通用專家的定義檔各寫明範圍、最小工具、預設 model
- [x] 使用者確認後，全域使用者設定的 `agent` 指向主 agent 檔的名稱，原設定已備份
- [x] 檢查器驗證「沒有團隊的專案退回全域預設」
- [ ] 在一般資料夾開新 session，對話方式和原本一樣，jev 系列 hook 照常運作

## Comments

2026-12-14：除了最後一項都完成，最後一項要使用者在互動 session 裡確認。

- 通用專家 `writer`、`researcher`、`reviewer` 的來源在 `global/agents/`，安裝和復原方式見 `global/README.md`。三位都用 Sonnet、不含 `Agent`、不設 memory。`researcher` 和 `reviewer` 需要 Bash，因為這個版本沒有 Glob、Grep 工具，`reviewer` 也要用它跑測試。不改檔只寫在 prompt 裡，工具本身並沒有擋。
- 使用者確認後，已寫入 `~/.claude/agents/main.md`（由工具清單產生）、三位專家檔，並在 `~/.claude/settings.json` 加了 `"agent": "main"`。原設定檔備份在 `~/.claude/backups/settings.json.before-main-agent`，和新檔只差這一行。
- 檢查器新增 `--fallback a,b`。它在新建的空資料夾、不傳 `--agent` 的情況下執行，這七位專家都派得出去，`statusline-setup` 被擋：8/8 通過。故意列一位沒安裝的 `claude-code-guide`，結果判定失敗，證明檢查有效。應檢查的名單由呼叫的人給，不從 `main.md` 讀。
- 在一般資料夾跑 `--tools --skill jev-effort-low,jev-effort-high`，5/5 通過。stream 裡看得到 SessionStart（rea）和 UserPromptSubmit（model-auto-switch）兩個 hook 都在主 agent 下觸發。
- 還沒驗：互動 session 的對話方式和原本一樣（`-p` 驗不到）。另外，Haiku 偶爾不照指示委派，那一項會判定 inconclusive，重跑就好。這次約 30 次執行中出現 3 次。
