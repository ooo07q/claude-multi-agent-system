# 10: 主 agent 把需要結果的委派派到背景，多花呼叫

**What to build:** 使用者在等專家的結果時，主 agent 應該同步等它交回，不要先回「還沒有結果」再自己重查一次。

**Blocked by:** 無

**Status:** resolved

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

2026-12-18：主要那一項完成，分派規則已安裝。

- 規則：`global/CLAUDE.md` 新增「等專家交回」一節，兩條。要用到專家的結果時帶 `run_in_background: false` 同步等它交回，平行派出的幾位也一樣；手上有別的獨立工作，或使用者說不用等，才派到背景。初稿多寫了一句「專家交回後不要自己再查一遍」，超出這張票的範圍，也會讓主 agent 比較少抓到專家的錯，而 e2e 量不到這種情況，所以拿掉了。帶著那句跑出來的資料全部作廢。
- 量法：`e2e.ts --dispatch-diff`。兩組都是現在的系統，B 組多用 `--append-system-prompt` 帶上 repo 版比已安裝版多出的那幾行。報表加了主 agent 每次的呼叫數，和派到背景的專家數（讀專家 meta 的 `requestShape`）。
- 結果（11 個情境各 2 次，research、review 各 8 次，A、B 各 36 次）：

| | A（已安裝的規則） | B（加上新規則） |
| --- | --- | --- |
| 檢查 | 172/172 | 172/172 |
| 派到背景的專家 | 11/36 | 0/36 |
| 主 agent 每次的呼叫數 | 3.1 | 2.8 |
| 每次的總呼叫數 | 8 | 7.5 |
| 每次的秒數 | 43.6 | 41.8 |
| 計費 input 合計 | 1,465,372 | 1,420,351（−3%） |

- 判定修正：第一次出表時 review 的 B 組是 22/24。兩次失敗的 reviewer 其實都點出了 `listUsers` 違反 fetch 規則，只是寫在「## api/users.ts（listUsers）」小標題底下，距離超過判定看的 3 行。判定改成 `flagsRuleBreak`：提到函式的那一行和後兩行，或標題提到函式的那一整段。兩份真實報告放進 `test/fixtures/review-fetch-flag-under-heading-*.md` 當測試。用新判定重判全部 16 次 review，A 組 8 次結果不變，B 組只有這兩次改判通過。
- 安裝：`install-dispatch.ts` 換掉 `~/.claude/CLAUDE.md` 標記之間那段，備份在 `~/.claude/backups/CLAUDE.md.before-install-dispatch-2026-12-17T20-15-37-282Z`；`install-status` 11 項都是 ok。
- 用裝好的版本確認（量測時規則放在系統提示，裝好後在 CLAUDE.md，位置不同）：一般模式跑 research、review 各 3 次，parallel、deep 各 1 次，兩組的主 agent 都讀裝好的規則。檢查全過，派到背景的專家 A 0/9、B 0/9，主 agent 每次 2.6 次呼叫（安裝前 3.1）。這一輪 A、B 比的是專家要不要讀 CLAUDE.md，跟分派規則無關。
- commit：`64a9567`（待做四項）、`9c109aa`（說明文件重寫）、`11d71de`（分派規則、`--dispatch-diff`、review 判定）。

2026-12-18：更正，主要那一項在互動模式沒有達成，重新打開。

- 上面的 e2e 和安裝後的確認都用 `claude -p` 跑。`-p` 的 Agent 工具有 `run_in_background` 參數，帶 `false` 會同步跑，所以量得到 11/36 → 0/36。
- 互動模式的 Agent 工具沒有這個參數，專家一律在背景跑，主 agent 派出後只能先結束這一輪，等完成通知再接著回答。證據：本機所有專家的 meta 檔，互動 session 派出的專家除了 web-fetch，`requestShape` 全是 `background`（11 月底到現在幾百次，包括規則裝好之後）；這個 session 帶了 `run_in_background: false` 的幾次也一樣在背景跑；用 `expect` 開互動 session 實測，Haiku 主 agent 派出後回「still running in background」。
- 所以「等專家交回」第一條在互動模式做不到。規則沒有壞處（`-p` 的檢查全過），但對日常使用沒有幫助。結案時沒發現，是因為量測只涵蓋 `-p`。
- 待做：查有沒有設定能讓互動模式同步跑專家。有的話用 `expect` 在互動模式量；沒有的話，把規則改成兩種模式都適用的寫法，並讓 e2e 能涵蓋互動模式或在報表註明只量 `-p`。

2026-12-18：找到互動模式的開關，量完，等使用者決定要不要裝。

- 開關：環境變數 `CLAUDE_CODE_FORK_SUBAGENT=0` 關掉 fork 模式（文件 sub-agents 頁「Let Claude wait for a subagent」）。關掉後互動模式的 Agent 工具才有 `run_in_background`，帶 `false` 會同步跑。代價是不能再派 `fork`。
- 量法：用 `expect` 開真正的互動 session（Haiku 主 agent、裝好的全域設定），用 `--settings` 只給測試程序掛 hook，把工具呼叫、專家開始和結束、每輪結束寫進記錄檔（互動 session 在暫存資料夾不會寫主對話紀錄）。三個情境（research、review、parallel）各 3 次，兩組共 18 次。

| 情境 | 組 | 第一輪就答對 | 最後答對 | 答對秒數（中位數） | 輪數 | 背景專家 / 派出 |
| --- | --- | --- | --- | --- | --- | --- |
| research | fork 開 | 0/3 | 3/3 | 22.4 | 2.0 | 3/3 |
| research | fork 關 | 3/3 | 3/3 | 22.5 | 1.0 | 0/3 |
| review | fork 開 | 1/3 | 3/3 | 44.9 | 1.7 | 2/2 |
| review | fork 關 | 3/3 | 3/3 | 30.6 | 1.0 | 0/3 |
| parallel | fork 開 | 0/3 | 3/3 | 26.4 | 3.0 | 6/6 |
| parallel | fork 關 | 3/3 | 3/3 | 35.3 | 1.0 | 0/6 |

- fork 開著時，research 三次主 agent 派出後都自己再 Read 一次專家正在讀的檔；review 有一次沒派專家（那次第一輪答對）。fork 關掉後每一題都在第一輪答完，不用等完成通知再開一輪。
- 代價實測：專家跑約 50 秒時插一句話。fork 開著約 4 秒就回；fork 關掉要等專家跑完（59 秒）才回；fork 關掉但按 Ctrl+B，那位專家改到背景，插話 4 秒就回。

2026-12-18：補量 token。用 Claude Code 內建的 OpenTelemetry 用量回報（`CLAUDE_CODE_ENABLE_TELEMETRY=1`，送到本機的接收程式，只套用在測試程序），同樣三個情境各 3 次，兩組共 18 次。計費 input = input + 1.25×cache 寫入 + 0.1×cache 讀取，每次的平均：

| 情境 | 組 | 主 agent 請求數 | 主 agent 計費 input | 專家計費 input | 第一輪就答對 |
| --- | --- | --- | --- | --- | --- |
| research | fork 開 | 3.3 | 38,793 | 7,074 | 0/3 |
| research | fork 關 | 2.3 | 32,808（−15%） | 4,939 | 3/3 |
| review | fork 開 | 5.7 | 47,633 | 6,215 | 1/3 |
| review | fork 關 | 4.3 | 40,104（−16%） | 7,816 | 3/3 |
| parallel | fork 開 | 4.3 | 45,777 | 14,437 | 0/3 |
| parallel | fork 關 | 2.3 | 34,820（−24%） | 28,658 | 3/3 |

- 主 agent 的計費 input 每個情境都少 15–24%，因為少了「先回還在跑、等通知再開一輪」那一輪。
- 專家的 token 雜訊大：parallel 關 fork 那組有一次專家用了 64,915（另外兩次約 1 萬），review 開 fork 那組有一次主 agent 沒派 reviewer（專家 0）。
- 輸入建議（`prompt_suggestion`，每輪結束後畫面上的建議）每輪一次：開 fork 9 次合計約 78,800，關 fork 約 41,800，因為輪數少。
- 合計（主 agent＋專家）：開 479,789、關 447,431（−7%）；加上輸入建議：開約 558,600、關約 489,200（−12%）。
- 答對率兩組都是 9/9；第一輪就答對，開 fork 1/9、關 fork 9/9。答對秒數的中位數差不多（research 26→21、review 41→39、parallel 33→30）。
- 限制：主 agent 用 Haiku，每格只有 3 次。使用者平常的主 agent 是 Opus，主 agent 的 token 比專家貴，省下的比例在費用上會更明顯，但沒有實測。

2026-12-18：使用者決定裝在全域，已安裝並實測，結案。

- 安裝：`~/.claude/settings.json` 的 `env` 加上 `"CLAUDE_CODE_FORK_SUBAGENT": "0"`，備份在 `~/.claude/backups/settings.json.before-fork-off-2026-12-18T15-41-39`。`install-status` 多一項 `settings.json env CLAUDE_CODE_FORK_SUBAGENT=0`（測試在 `test/install-status.test.ts`），12 項都是 ok。`global/README.md` 的安裝和復原各補一段，寫明 Ctrl+B 和不能用 `fork`。
- 裝好後實測：測試程序用 `env -u` 拿掉這個變數，只靠 `settings.json`。research、review、parallel 各 2 次，6/6 第一輪答對，0/8 位專家在背景跑。主 agent 計費 input 平均 31,352、41,956、35,661，和量測時關 fork 那組一致。Ctrl+B 插話測試：專家改到背景，插話 4 秒就回，專家的結果之後照常交回。
- `npm run verify`：153 項全過。
