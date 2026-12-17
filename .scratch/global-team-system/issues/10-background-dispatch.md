# 10: 主 agent 把需要結果的委派派到背景，多花呼叫

**What to build:** 使用者在等專家的結果時，主 agent 應該同步等它交回，不要先回「還沒有結果」再自己重查一次。

**Blocked by:** 無

**Status:** claimed

## 發現（2026-12-18，09 的 e2e）

- e2e 434 個暫時專案的主 agent 紀錄裡，第一次委派沒有指定 `run_in_background: false`（Claude Code 預設派到背景）的比例：A 組 87/206、B 組 103/204，兩組差不多。
- 派到背景的那幾次，主 agent 先回一句「researcher 還在跑，還沒有結果」，等專家交回後又自己用 grep 核對一次，research 情境因此多 2 次呼叫、約多 5 秒。
- 可能的改法：在全域分派規則（`global/CLAUDE.md`）加一句「回答要用到專家的結果時，同步等它交回」。改了要用 `dispatch.ts` 和 e2e 量，確認呼叫數下降、其他檢查沒有變差，再安裝到 `~/.claude/CLAUDE.md`（改全域設定，需要使用者同意）。

## 待做（2026-12-18 加入）

- **負面測試改用原始紀錄**：`test/omit-claude-md.test.ts` 重現 08 兩次誤判的測試用的是手寫字串。原始對話紀錄還在 `~/.claude/projects/`（omit-claude-md 實驗的紀錄約 350 份），從那兩次誤判的紀錄擷取片段放進 `test/fixtures/`，讓測試用真的失敗紀錄。
- **hook 辨識句搬家**：`PROJECT_RULES_HOOK_MARK` 現在放在實驗設定 `global-experts.ts`，判定程式從那裡匯入；搬到 `project-rules-hook.ts`，和 hook 的其他設定放一起。
- **建隊工具誤報「手改過」**（`tools/team-check/src/team.ts:213`）：判斷專家檔有沒有被手改，是拿上次的團隊設定用「現在的範本」重新產生再比對。範本一改（08 給區域專家加了 `omitClaudeMd`），所有用舊範本寫的區域專家都會被標成手改過。2026-12-18 在 Lumen 重跑 `/build-team` 時，5 位區域專家都被誤標，能力型的 copy-expert 沒有。要改成和「上次實際寫入的內容」比對，例如在 `.claude/team.json` 記下每個檔寫入時的內容或雜湊值。
- **建隊提案沒顯示範本改動**：提案只比較團隊設定，範本改了也顯示「不變」，所以 Lumen 那次 note、desktop 被標「不變」，實際上會加上 `omitClaudeMd` 和「先讀專案規則」那一行。提案要列出每個檔實際會怎麼變，至少說明「範本更新」。


## Comments

2026-12-18：待做四項完成，主要那一項（分派規則加「同步等專家交回」）還沒開始，要先問使用者，因為 e2e 要花 API 費用，安裝也會改 `~/.claude/CLAUDE.md`。

- 負面測試：從 `~/.claude/projects/` 擷取三份 reviewer 紀錄放進 `tools/team-check/test/fixtures/`。`reviewer-read-no-rules-flags-anyway.jsonl` 是 8.6 那次（`…-B-task-YRHYAm`），`reviewer-hook-never-ran.jsonl` 是 8.9 那次（`…-B-task-bobad8`），`reviewer-hook-handed-rules.jsonl` 是 hook 有附上規則的對照組（`…-B-task-1WTK09`）。只留專家的系統提示、對話和工具呼叫，暫存路徑換成 `/tmp/`、家目錄換成 `/Users/me`，組織 UUID、環境快照和 thinking 簽章都拿掉。原本兩條手寫字串的測試換成讀這些紀錄。把判定暫時改回舊寫法（找「# 專案規則」、只看有沒有標出違規）時，兩條新測試都會失敗。
- hook 辨識句：`PROJECT_RULES_HOOK_MARK` 搬到 `project-rules-hook.ts`。
- 建隊工具誤報手改：`.claude/team.json` 多一個 `written` 欄位，記下每個 agent 檔寫入時的 sha256，判斷手改改成拿檔案和它比。範本改了不再算手改。沒有 `written` 的舊紀錄分不出手改和範本更新，提案會直接寫出來，不再說成手改。`planTeam` 接受帶著 `written` 的規格（skill 以紀錄為起點），`team show` 只印規格。
- 建隊提案：規格沒變但檔案會重寫的專家標 `~`，寫出原因（範本更新、共用檔案清單更新、還原手改的內容），底下列出刪掉和加上的行，太長的行截在 80 字。主 agent 檔要重寫時也列出來。限制：行的比對是集合比對，只換順序或重複的行不會顯示。
- 審查（Standards、Spec 兩軸）：沒有硬性違規也沒有缺漏。採用：拆 `written` 的邏輯合成 `splitRecord`、`sha256` 從 `team.ts` 匯出給測試用、手改判斷的結果給型別名稱 `HandEdit`、README 對 fixtures 的說法改成實際留下的內容（`prompt_snapshot` 要留，8.9 那份的「# 專案規則」就在裡面）。沒採用：`team.ts` 拆檔，這次加的不到 120 行，等下次有別的理由要改再拆；`lineDiff` 的順序問題，專家檔的範本改動都是增刪行。
- `npm run verify`：TS 145 項、Python 31 項全過。
