# 03: 全域層上線：全域主 agent 檔、agent 設定、三位通用專家

**What to build:** 在任何資料夾開 Claude Code，都以主 agent 身分啟動。沒有團隊的專案只能派寫作、研究、審查三位通用專家，以及 Explore、Plan、general-purpose、web-fetch（ADR 0003）。通用專家各有最小工具，不含委派，預設 Sonnet，不設 memory。這張會改使用者真正的全域設定：先備份，寫入前必須取得使用者確認。

**Blocked by:** 02（完整工具清單，從這份清單產生主 agent 檔）

**Status:** resolved

- [x] 全域主 agent 檔由 02 的工具清單產生，委派清單是三位通用專家加 Explore、Plan、general-purpose、web-fetch
- [x] 三位通用專家的定義檔各寫明範圍、最小工具、預設 model
- [x] 使用者確認後，全域使用者設定的 `agent` 指向主 agent 檔的名稱，原設定已備份
- [x] 檢查器驗證「沒有團隊的專案退回全域預設」
- [x] 在一般資料夾開新 session，對話方式和原本一樣，jev 系列 hook 照常運作

## Comments

2026-12-14：除了最後一項都完成，最後一項要使用者在互動 session 裡確認。

- 通用專家 `writer`、`researcher`、`reviewer` 的來源在 `global/agents/`，安裝和復原方式見 `global/README.md`。三位都用 Sonnet、不含 `Agent`、不設 memory。`researcher` 和 `reviewer` 需要 Bash，因為這個版本沒有 Glob、Grep 工具，`reviewer` 也要用它跑測試。不改檔只寫在 prompt 裡，工具本身並沒有擋。
- 使用者確認後，已寫入 `~/.claude/agents/main.md`（由工具清單產生）、三位專家檔，並在 `~/.claude/settings.json` 加了 `"agent": "main"`。原設定檔備份在 `~/.claude/backups/settings.json.before-main-agent`，和新檔只差這一行。
- 檢查器新增 `--fallback a,b`。它在新建的空資料夾、不傳 `--agent` 的情況下執行，這七位專家都派得出去，`statusline-setup` 被擋：8/8 通過。故意列一位沒安裝的 `claude-code-guide`，結果判定失敗，證明檢查有效。應檢查的名單由呼叫的人給，不從 `main.md` 讀。
- 在一般資料夾跑 `--tools --skill jev-effort-low,jev-effort-high`，5/5 通過。stream 裡看得到 SessionStart（rea）和 UserPromptSubmit（model-auto-switch）兩個 hook 都在主 agent 下觸發。
- 還沒驗：互動 session 的對話方式和原本一樣（`-p` 驗不到）。另外，Haiku 偶爾不照指示委派，那一項會判定 inconclusive，重跑就好。這次約 30 次執行中出現 3 次。

2026-12-14（追加）：依使用者要求修掉上面三個限制，並把兩位內建專家加進全域委派清單。

- **researcher、reviewer 真的不能改檔**：兩位的專家檔加了 PreToolUse hook（`global/hooks/read_only_bash.py`，裝在 `~/.claude/hooks/`），只放行讀取和搜尋指令，reviewer 另外放行常見的測試指令。實測：把同一段 hook 放進一位暫時的使用者層專家，請它執行 `touch`，3 次都被 hook 擋下，檔案沒有建立；`grep` 照常執行。reviewer 版本也實測過，`npm test` 可以跑，`touch` 被擋。注意：專案層的專家檔要在使用者信任資料夾後，hook 才會生效（官方文件）。
- **writer 改用 Haiku**（spec：寫稿用 Haiku）。
- **inconclusive 自動重跑一次**：Haiku 偶爾不照指示委派，那一項會重跑，第二次的結果才算數。
- **全域委派清單加上 `claude-code-guide`、`statusline-setup`**，萬用的 `claude` 仍然擋住。`--fallback` 原本用 `statusline-setup` 當「清單外」探針，現在改成執行期間暫放一位沒有任何主 agent 列出的探針專家。重跑結果 9/9 通過。`claude-code-guide` 只在對話時存在，`-p` 驗不到。

2026-12-14（再追加）：

- **唯讀改成真的鎖住寫入**：hook 放行的指令現在包進 macOS `sandbox-exec` 執行，只能寫暫存資料夾和工具快取。實測：暫時的使用者層專家帶著 reviewer 的 hook 跑 `npm test`，測試裡的程式寫檔被 `EPERM` 擋下，檔案沒有建立；team-check 自己的 32 個測試在沙盒裡全部通過。Rust build 輸出、Python bytecode、pytest 快取改寫到暫存區；其他寫進專案的測試會 `EPERM`，reviewer 的 prompt 要它回報成「跑不了」。
- **`claude-code-guide` 已在互動 session 驗證**：用 `expect` 開一個真的互動 session（狀態列顯示 `@main`），請它派 `claude-code-guide`，派得出去並回 ok。
- 2026-12-14 使用者在 Inspo 專案的互動 session 確認：狀態列顯示 `main`，對話方式和原本一樣。03 完成。

2026-12-14（修正）：researcher、reviewer 的 Bash 在 auto mode 下全部被拒。

- 原因：hook 用 `updatedInput` 把指令改寫成 `sandbox-exec …`。auto mode 在 hook 之前審查原指令，看到指令被改寫後拒絕替新指令背書，專家重送原指令又被改寫，所以每次都被拒。之前的實測用 `-p` 而且沒開 auto mode，所以沒抓到。
- 考慮過的做法：讓 hook 自己核准（`permissionDecision: allow`）。實測可行，但 auto mode 和 settings 的 deny 規則都不再管這些指令（deny `Bash(ls:*)` 擋不住）。使用者選了下面這個保留兩層防護的做法。
- 修法：hook 不再改寫。唯讀指令先被擋下，hook 回一行包進沙盒的完整指令；專家原樣重送，hook 確認它和自己產生的寫法逐字相同、裡面的指令也是唯讀後才放行，交給 auto mode 審查真正執行的指令。沙盒設定移到 `read-only.sb`，環境變數移到 `read-only.env`，讓重送的指令短一點。代價：每個 Bash 指令多一輪。
- 實測（auto mode、Sonnet 主 session）：reviewer 跑 3 次，`ls`、`git status`、`npm test` 每次都照提示重送並由 auto mode 放行，`touch` 被擋；在暫存區以外的資料夾，`npm test` 裡的寫檔被沙盒擋下，檔案沒有建立。researcher 的 `grep` 照常執行，`npm test` 被擋。auto mode 共放行 11 個包好的指令，沒有拒絕。hook 測試 14 個全部通過。
