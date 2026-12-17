# 08: token 成本的後續：補驗、檢查器省 token、建議 1–5 的實測

**What to build:** 07 交出分析和第一輪 A／B 實驗後，把當時「沒驗」的項目補驗完，降低檢查器本身的 token，並把交給使用者決定的建議 1–5 逐項實際小規模測過，讓使用者有數據可以決定。

**Blocked by:** 07（委派的 token 成本）

**Status:** resolved

## 背景

- 07 的結論：寫程式的專家加 `omitClaudeMd: true` 和「先讀專案 CLAUDE.md」，規則照樣遵守，開工量從約 15k 降到約 4.5k。分析在 `docs/research/token-cost.md` 第 1–6 節。
- 07 留下的建議（使用者還沒決定）：
  1. 建隊為寫程式的專家自動加這兩樣。
  2. 全域 reviewer、researcher 也加。
  3. 主 agent 的 humanizer-tw 先不動。
  4. 停用用不到的 skill。
  5. `dispatch.ts` 平常用 `--only`。
- 07 的限制是「不要自行修改全域設定，也不改建隊的預設輸出」，前三輪的改動都是預設關的選項或實驗工具。2026-12-17 使用者決定：有實測過的照建議改（見「採用」一節）。

## 做了什麼

### 補驗 07 的「沒驗」（2026-12-16，`token-cost.md` 4.1、5 節）

- `omit-claude-md.ts --layout import|subdir|long`：規則放在 `@` 引入的檔、`web/CLAUDE.md`、約 40 條規則的長 CLAUDE.md 中間，A、B 組都是 3/3，B 組開工量都約 4.5k。
- 設了 `omitClaudeMd` 的專家用 Read 打開子資料夾的檔時，Claude Code 仍會附上那個資料夾的 CLAUDE.md；用 Bash `cat` 就不會。所以建議 1 那一行加了「也讀要改的資料夾裡的 CLAUDE.md」。
- 檢查器現況：`dispatch.ts` 照預設跑一次約 5.5M input（07 估的 2.5M 偏低），`build-team-check.ts` 一次 1.69M。

### 檢查器省 token（`token-cost.md` 7、8.1 節）

| 改動 | 預設 | 品質 | token |
| --- | --- | --- | --- |
| `cli.ts` 探測改成 `--max-turns 1` | 已改 | build-team 5 步、`cli.ts` 5 項全過 | build-team-check 1.69M → 1.12M |
| `dispatch.ts --omit-claude-md` | 關 | 9/10，失敗的第 10 題重跑原樣、開啟都 3/3 | 專家 input 少 37% |
| `dispatch.ts --stop-early` | 關 | 第 1、2、4、7、8 題 9/10，失敗那次是主 agent 漏填專家名稱 | 這 5 題少 60%，整套推算 1.84M → 約 1.1M |
| `build-team-check.ts --reuse-skill-check` | 關 | 5 步全過；skill 沒跑或沒過時的退回路徑有單元測試 | 1.12M → 0.72M |

`--stop-early` 的盲點：這 5 題原本也能抓到「主 agent 之後又多派一位專家」，開了就抓不到。到 2026-12-17 的紀錄裡，這 5 題 84 個 session 發生 0 次。改了分派規則時要關掉它跑一次完整的。

### 維護性重構

- B 組專家檔改由 `team.ts` 產生：`READ_PROJECT_RULES` 和 `renderExpertFile` 的 `omitClaudeMd` 選項（預設關，建隊產生的檔不變）。實驗腳本和 `dispatch.ts --omit-claude-md` 都用它，不再做字串替換。
- 實驗結果拆成任務、探針兩種型別。
- build-team 的事件解析從 `build-team-check.ts` 搬到 `build-team-events.ts`，加上 `skillCheckAfterApply`。

### 建議 1–5 的實測（`token-cost.md` 8.2–8.5 節）

| 建議 | 實測 | 結論 |
| --- | --- | --- |
| 1 寫程式的專家不讀全域 CLAUDE.md | 07 和上面的補驗：四種規則位置都和 A 組一樣遵守；dispatch 真實分派也通過 | 可以採用 |
| 2 reviewer、researcher 也這樣 | 不帶 hook：兩位都 3/3 對 3/3，整件任務少 48%、60% | 可以採用（帶 hook 的結果見第四輪） |
| 3 主 agent 的 humanizer-tw | 要用時才載入：input 多 71%。完全拿掉：少 36%，字面檢查分不出差異 | 「要用時才載入」不做；「拿掉」看盲評 |
| 4 skill 清單只列名字 | 只省約 0.4k，pptx skill 從 2/2 被用到變 0/2 | 不建議 |
| 5 dispatch 用 `--only` | `--only 10 --runs 3` 只開 3 個 session | 使用習慣，不用改程式 |

### 第四輪：前幾輪沒實測到的（2026-12-17，`token-cost.md` 8.6 節）

| 實測 | 結果 |
| --- | --- |
| reviewer、researcher 帶真實的唯讀 hook（`--with-hooks`，用 `--agents` 傳入） | 原本的寫法：reviewer B 實際 2/3。它用 Bash `ls` 找 CLAUDE.md，被 hook 和權限擋下就放棄，判定程式還誤判成通過。改成指定用 Read 讀之後：reviewer 5/5 對 5/5（任務 −67%），researcher 3/3 對 3/3（−75%） |
| 三條規則同時遵守（`--layout multi`） | 3/3 對 3/3，任務 −64% |
| 寫程式的專家，新寫法重跑 | `basic`、`subdir` 都 3/3 對 3/3，−75%、−79% |
| 建議 3 品質（Opus 盲評 6 組，每組對調評兩次） | 常駐 7 票、拿掉 5 票 |
| dispatch 新預設 | 10/10、9/10；失敗的第 10 題是主 agent 在專家開工前就分錯，再跑新預設、`--keep-claude-md` 都 3/3 |
| 第 7 題只開提早停 | 3/3 |
| build-team-check 新預設 | 5 步全過，第 2b 步採用了 skill 自己的檢查 |

判定程式的修正：reviewer 的 B 組沒讀 CLAUDE.md 就不算通過（不然猜中也算）；`--reuse-skill-check` 的退回路徑抽成 `build-team-events.ts` 的 `skillCheckAfterApply`，5 種情況有單元測試。

## 採用（2026-12-17）

使用者：「這些有實測過的照你的建議改」。

- **建議 1**：`team.ts` 的 `renderExpertFiles` 讓區域專家帶 `omitClaudeMd: true` 和 `READ_PROJECT_RULES`；能力型專家照常載入。已建好的團隊重新跑 `/build-team` 才會套用。
- **建議 2**：`global/agents/reviewer.md`、`researcher.md` 加上同樣兩樣，已複製到 `~/.claude/agents/`，舊檔備份在 `~/.claude/backups/agents-20261217-043800/`。
- `READ_PROJECT_RULES` 改成指定用 Read 工具讀（第四輪 reviewer 的失敗）。
- **建議 3、4**：不改。建議 3 的盲評是常駐 7 票、拿掉 5 票，拿掉會犧牲品質，不符合使用者「token 不能拿完成度和品質去換」的標準；使用者同意保留。
- **檢查器預設**：`dispatch.ts` 預設提早停、區域專家不讀 CLAUDE.md（`--full`、`--keep-claude-md` 關掉）；`build-team-check.ts` 預設採用 skill 的檢查（`--rerun-check` 關掉）。
- 文件：`token-cost.md` 第 6 節改成採用結果，`tools/team-check/README.md`、`global/README.md` 同步。

## 端對端壓力測試（2026-12-17，`token-cost.md` 8.7–8.9 節）

使用者的標準：從頭到尾跑整個系統，用極端狀況弄壞它；token 要降，但任何情況的任務完成度、完整性和效率都不能比原本差。沒達到就改、再小規模實測，直到達到。

工具：`tools/team-check/src/e2e.ts`，11 個情境，A（改動前）對 B（現在），主 agent 照使用者真實設定跑。

| 輪 | 結果 | 改了什麼 |
| --- | --- | --- |
| 1 | B −34% token；`research` 兩組都搜尋不了 | 測試改用 auto mode；API 卡住、中斷的那次自動標記不算、重跑 |
| 專家單獨測 | 規則只在 `CLAUDE.local.md`、`.claude/rules/` 時 B 0/3 | `READ_PROJECT_RULES` 補上所有規則位置、`@` 引入、往上每一層的 `CLAUDE.md` |
| 2 | 完成度相同，B −28% token，每次慢 3 秒 | 讀規則改成和程式檔一起在第一輪送出 |
| 3、4 | B −24～26% token，每次仍慢 1–4 秒 | 原因是專家要自己讀規則，就一定多花輪數 |
| 5 | 完成度 117/117 對 117/117；計費 input −30%（11 個情境每個都降）；每次 44 → 43 秒、8.5 → 8.0 次呼叫 | 新增 SubagentStart hook `global/hooks/project_rules.py`，開工時就把專案規則附上 |

hook 的範圍和 Claude Code 載入專案記憶一樣，另外連子資料夾的 `CLAUDE.md` 也附上（要新建的檔還不存在時，A 組也會漏）。只給有 `omitClaudeMd` 的專家。沒裝 hook 時，專家照 `READ_PROJECT_RULES` 自己讀，完成度一樣但慢 1–4 秒。

新增：`global/hooks/project_rules.py`（17 個單元測試）、`tools/team-check/src/install-project-rules-hook.ts`、`project-rules-hook.ts`、`e2e.ts`、`global-experts.ts`、`session-files.ts`。`omit-claude-md.ts` 加了 `local`、`rules-dir`、`rules-paths` 三種規則位置。

已安裝（使用者用 `/permissions` 放行）：hook 在 `~/.claude/hooks/project_rules.py`，`~/.claude/settings.json` 加了 SubagentStart 項目，原檔備份在 `~/.claude/backups/settings.json.before-project-rules-hook-2026-12-17T06-05-30-120Z`；reviewer、researcher 的新版專家檔在 `~/.claude/agents/`。

安裝後查出一個判定錯誤：單獨測 reviewer、researcher（`--with-hooks`）時，hook 認不出 `reviewer-hooked` 這種沒有專家檔的名稱，9 次都沒觸發，判定卻因為專家檔裡也有「# 專案規則」而算成有附上。hook 加了 `PROJECT_RULES_AGENTS` 讓實驗指名，判定改找「由 SubagentStart hook 附上」。用全域 hook 重測：B 組 9/9 收到規則，reviewer、researcher、`rules-dir` 都 3/3 對 3/3，呼叫數相同或更少，token 少 61–65%。e2e 第 5 輪逐一核對過，B 組 36 位專家都收到規則，數字有效。

## Comments

2026-12-17：完成，commit `6630f47`。採用建議 1、2 和檢查器新預設，加上專案規則 hook（已安裝）；建議 3、4 不改，建議 5 是使用習慣。端對端壓力測試第 5 輪：B 和 A 完成度相同（117/117），計費 input −30%，秒數和呼叫數都沒有變差。

2026-12-17（結案後的回顧）：判定程式兩次誤判通過的情況都補了測試，加上 `npm run verify`、pre-commit 和 GitHub Actions；`docs/agents/issue-tracker.md` 補上一般票的開工和結案方式。e2e 第 6 輪改用裝好的 hook：完成度 B 117/117、A 116/117，計費 input −28%，每次 41.1 對 41.7 秒、呼叫數都是 8.3（`token-cost.md` 8.10 節）。commit `1e86a12`；之後的工作記在 09。
