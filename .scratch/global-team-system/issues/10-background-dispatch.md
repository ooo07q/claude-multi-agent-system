# 10: 主 agent 把需要結果的委派派到背景，多花呼叫

**What to build:** 使用者在等專家的結果時，主 agent 應該同步等它交回，不要先回「還沒有結果」再自己重查一次。

**Blocked by:** 無

**Status:** needs-triage

## 發現（2026-12-18，09 的 e2e）

- e2e 434 個暫時專案的主 agent 紀錄裡，第一次委派沒有指定 `run_in_background: false`（Claude Code 預設派到背景）的比例：A 組 87/206、B 組 103/204，兩組差不多。
- 派到背景的那幾次，主 agent 先回一句「researcher 還在跑，還沒有結果」，等專家交回後又自己用 grep 核對一次，research 情境因此多 2 次呼叫、約多 5 秒。
- 可能的改法：在全域分派規則（`global/CLAUDE.md`）加一句「回答要用到專家的結果時，同步等它交回」。改了要用 `dispatch.ts` 和 e2e 量，確認呼叫數下降、其他檢查沒有變差，再安裝到 `~/.claude/CLAUDE.md`（改全域設定，需要使用者同意）。

## 審查留下的項目（從 09 移過來，2026-12-18）

09 做完後的兩軸審查（Standards、Spec）裡，當時沒有修的項目。每一項都附上當時不修的理由，做 10 時一併重看：

- **CI 跑兩次**：`.github/workflows/verify.yml` 在 `push` 和 `pull_request` 都會觸發，開 PR 的分支會跑兩次；根目錄 `README.md` 寫的是「每次 push」。不修的理由：目前沒有 PR 流程，影響小。
- **`MAIN_DELEGATES` 寫死**：`install-status.ts` 用 `global/README.md` 安裝指令裡的那份清單產生 `main.md` 來比對；使用者用別的 delegates 裝的 `main.md` 會被判成 stale。不修的理由：README 的安裝指令就是標準做法，`--help` 已說明。
- **`Blocked by:` 格式**：09、10 寫的是 `**Blocked by:** 08（…）` 這種自由文字，不是 wayfinder 的 `Blocked by: NN, NN`。不修的理由：沿用 01–08 的寫法，wayfinder 格式只用在有 `map.md` 的工作。
- **測試用的是重建的失敗，不是原始紀錄**：判定的負面測試（reviewer 沒讀規則卻標出違規、專家那一行有「# 專案規則」但沒有 hook 辨識句）用手寫的字串重現 08 的兩次誤判，不是當時的原始對話紀錄。不修的理由：字串照原始失敗的形狀寫，原始紀錄在暫存專案裡已經清掉。
- **範圍外的改動**（Spec 審查列為 scope creep，判斷後保留）：根目錄 `README.md`（公開 repo 需要）；e2e 改用裝好的 hook、不再指名專家（08 的第 6 輪就是要量真實使用的情況）；`docs/research/token-cost.md` 8.10 節和 `global/README.md` 的 hook 說明（文件跟著實作更新）；`package.json` 的 `install-status` 指令。
- **審查列出的臭味，當時判斷可以接受**：`omit-claude-md-judge.ts` 從實驗設定 `global-experts.ts` 匯入 `PROJECT_RULES_HOOK_MARK`；`judgeReviewKnowsRule` 的 `{ skipsClaudeMd, readDocs, injected }` 參數。

