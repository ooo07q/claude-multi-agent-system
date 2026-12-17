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

## 待做（2026-12-18 加入）

- **負面測試改用原始紀錄**：`test/omit-claude-md.test.ts` 重現 08 兩次誤判的測試用的是手寫字串。原始對話紀錄還在 `~/.claude/projects/`（omit-claude-md 實驗的紀錄約 350 份），從那兩次誤判的紀錄擷取片段放進 `test/fixtures/`，讓測試用真的失敗紀錄。
- **hook 辨識句搬家**：`PROJECT_RULES_HOOK_MARK` 現在放在實驗設定 `global-experts.ts`，判定程式從那裡匯入；搬到 `project-rules-hook.ts`，和 hook 的其他設定放一起。
- **建隊工具誤報「手改過」**（`tools/team-check/src/team.ts:213`）：判斷專家檔有沒有被手改，是拿上次的團隊設定用「現在的範本」重新產生再比對。範本一改（08 給區域專家加了 `omitClaudeMd`），所有用舊範本寫的區域專家都會被標成手改過。2026-12-18 在 Lumen 重跑 `/build-team` 時，5 位區域專家都被誤標，能力型的 copy-expert 沒有。要改成和「上次實際寫入的內容」比對，例如在 `.claude/team.json` 記下每個檔寫入時的內容或雜湊值。
- **建隊提案沒顯示範本改動**：提案只比較團隊設定，範本改了也顯示「不變」，所以 Lumen 那次 note、desktop 被標「不變」，實際上會加上 `omitClaudeMd` 和「先讀專案規則」那一行。提案要列出每個檔實際會怎麼變，至少說明「範本更新」。

