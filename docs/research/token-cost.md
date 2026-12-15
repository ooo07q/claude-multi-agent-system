# 委派的 token 成本：逐步量測與可省之處

> 量測日期：2026-12-15，Claude Code 2.1.332。對應 issue `.scratch/global-team-system/issues/07-token-cost.md`。
> 「實測」是從 API 回傳的 `usage` 讀出的數字；「估算」是 `/context` 的估計或推算，會另外註明。

## 怎麼量

- **一次 model 呼叫讀進多少**：`usage` 裡 `input_tokens + cache_creation_input_tokens + cache_read_input_tokens`。主 session 讀 `~/.claude/projects/<專案>/<session>.jsonl`，專家讀同一個資料夾下的 `subagents/agent-*.jsonl`，`agent-*.meta.json` 的 `agentType` 標出是哪位專家。一次呼叫有幾個內容區塊，紀錄就拆成幾行，`message.id` 和 `usage` 都相同，所以要依 id 去重（`tools/team-check/src/transcript-usage.ts`）。
- **「開工量」**：第一次呼叫讀進的量，也就是系統提示、工具定義、CLAUDE.md、委派訊息的總和。
- **各部分的分量**：`claude -p "/context"`。它把「延後載入的工具」（約 16.6k）也算進總數，實際送出的只有工具名稱，所以總數比實測多；只拿它看各部分的相對大小。
- **價格權重**（估算用，依 Anthropic 公開價目）：寫入 5 分鐘 cache 是一般 input 的 1.25 倍，寫入 1 小時 cache 是 2 倍，讀 cache 是 0.1 倍。實測主 session 寫的是 1 小時 cache，專家寫的是 5 分鐘 cache。

## 1. 主 agent

一句「只回 ok」的開工量（實測，空資料夾，`claude -p`）：

| 啟動方式 | Haiku | Sonnet | Opus |
| --- | --- | --- | --- |
| `--agent main` | 24,730 | 23,907 | 23,977 |
| 不用主 agent 檔 | 25,289 | 24,466 | 24,536 |

各部分（`/context` 估算，Sonnet）：

| 內容 | token | 能不能省 |
| --- | --- | --- |
| 系統提示 | 2.7k | 不能，Claude Code 內建 |
| 立即載入的工具定義 | 1k | 主 agent 檔已經只列需要的工具 |
| MCP 工具和說明（Claude Docs） | 1.5k | 能：不用就關掉那個 connector。影響只有那個 connector |
| 延後載入的工具 | 只送名稱（估算 1–2k） | 已經是延後載入 |
| 專家清單（description） | 0.3k | 不必省 |
| 全域 CLAUDE.md：分派規則 | 1.4k | 不能，主 agent 靠它分派 |
| 全域 CLAUDE.md：引入的 humanizer-tw | 8.8k | 見下方 |
| skill 清單 | 10k | 能：停用用不到的 plugin 或 skill。被停用的 skill 就不會被自動觸發 |
| **合計（實測）** | **約 24k** | |

各列是 `/context` 的估算，加起來約 26–27k，比實測多 2–3k。差在 `/context` 的估法（延後載入的工具那列是我依它只送名稱推的），沒有逐項實測，各列只當相對大小看。

- **每一回合的累積**：之後每次呼叫都重讀整段對話。第一次呼叫寫入 cache（主 session 是 1 小時 cache，2 倍價），之後大部分是讀 cache（0.1 倍）。所以主 agent 的固定 24k 是每個 session 付一次寫入、之後每次呼叫付約 2.4k 等值。
- **humanizer-tw 放在主 agent 的 8.8k**：主 agent 每次回答使用者都要照它寫，拿掉會直接影響回答品質。可以改成只在要寫中文時才用 Skill 載入，但「一般回答自動套用」就要靠主 agent 記得去載，這要另外做實驗才知道品質會不會掉。這次沒做，不建議現在動。

## 2. 派出一位專家

### 2.1 開工量（實測，Sonnet 主 session 同一則訊息平行派出，專家都只回 ok）

| 專家 | 開工量 | 讀不讀 CLAUDE.md |
| --- | --- | --- |
| web-fetch（內建） | 3,069 | 不讀 |
| Explore（內建） | 7,795 | 不讀（內建 `omitClaudeMd: true`） |
| Plan（內建） | 7,918 | 不讀（內建 `omitClaudeMd: true`） |
| reviewer（全域） | 14,525 | 讀 |
| researcher（全域） | 14,978 | 讀 |
| writer（全域，Haiku） | 15,048 | 讀 |
| general-purpose（內建） | 20,287 | 讀 |
| 專案的區域專家（建隊產生，下面實驗的 A 組） | 15,031–15,048 | 讀 |
| 同一位專家加 `omitClaudeMd: true`（B 組） | 4,493–4,509 | 不讀 |

issue 裡看到的「約 7.4k」符合 Explore、Plan 這類內建就不讀 CLAUDE.md 的專家；歷史紀錄裡也有加入 humanizer-tw 之前的舊資料，中位數不能直接拿來比。

會讀 CLAUDE.md 的專家，開工量多出約 10.5k：A、B 兩組開工量平均差 10,539（15,036 − 4,497）。這包含全域 CLAUDE.md（`/context` 估算：分派規則 1.4k ＋ humanizer-tw 8.8k ＝ 10.2k）、很短的專案 CLAUDE.md，以及兩組專家檔那一行字的差。探針也確認 A 組 context 裡有 humanizer-tw、B 組沒有（見第 4 節）。

### 2.2 專家自己的回合

專家每次呼叫都重讀自己的整段 context，所以開工量會乘上呼叫次數。同一件小任務（在一個檔新增兩個函式，4–5 次呼叫）的 input 總量（實測，6 次的範圍）：

| | 呼叫次數 | input 總量 | 其中寫入 cache | 其中讀 cache |
| --- | --- | --- | --- | --- |
| A：照現在的專家檔 | 4–5 | 64,227–81,559 | 13,146–13,595 | 51,073–67,998 |
| B：`omitClaudeMd` ＋ 先讀專案 CLAUDE.md | 4–5 | 21,960–29,220 | 2,073–2,697 | 19,047–26,513 |

依價格權重估算，A 組一次約等於 22k 一般 input，B 組約 5k。呼叫次數越多，差距越大：每多一次呼叫，A 多讀約 10.5k 的 cache。

- **cache 命中**：專家寫的是 5 分鐘 cache。實測同一種專家幾分鐘內再派，第一次呼叫只有約 3.7k 讀 cache（大約是系統提示和工具那段），CLAUDE.md 那約 10k 每次都重新寫入。
- **委派訊息**：由主 agent 寫，長度看任務，計入專家開工量；這次實驗的委派訊息約 100 字。

### 2.3 回報交回主 agent

每次委派讓主 agent 的 context 多約 1–1.2k（實測：第 4 節的 4 個任務 session，主 agent 收到回報後下一次呼叫多 1.0–1.2k，其中它自己那一回合的輸出約 0.3–0.5k，其餘是專家回報和 harness 的外框；第 3 節平行 7 位只回 ok，平均每位約 1.04k）。回報越長占越多，之後主 agent 每次呼叫都會重讀。專家檔已經要求只交回改了什麼、測試結果、待決事項。

## 3. 平行派多位專家

實測一次平行派 7 位（都只回 ok）：專家開工量合計 83,620，cache 全部沒命中（各專家系統提示不同，而且同時開始）。主 agent 收完 7 份回報，下一次呼叫從 25,095 增加到 32,345。

平行派 N 位會讀 CLAUDE.md 的專家，光 CLAUDE.md 就多讀 N × 10.4k，而且每位都付 5 分鐘 cache 的寫入價。

## 4. 實驗：寫程式的專家不讀全域 CLAUDE.md

腳本：`tools/team-check/src/omit-claude-md.ts`（用法見 `tools/team-check/README.md`）。

- **設計**：每次建一個暫時專案，專案 CLAUDE.md 寫一條只有讀了才知道的規則：「每個新匯出的函式，上面一行加 `// owner: web`」。專家檔由建隊的 `renderExpertFile` 產生。A 組照原樣；B 組加 `omitClaudeMd: true`，並把「專案規則在專案的 CLAUDE.md，照它做」換成「專案規則在專案的 `CLAUDE.md` 和 `.claude/CLAUDE.md`：開始前先讀這兩個檔（不存在就略過），照它做」。主 session（Haiku，不用主 agent 檔）照抄一段固定的委派訊息給 `web-expert`（Sonnet），委派訊息不提這條規則。程式判定新匯出的函式上面有沒有那一行，也判定委派訊息有沒有提到規則、主 agent 有沒有自己改檔，有的話那次不算。
- **探針**：每組另跑一次，叫專家不用任何工具，照原文抄出 context 裡第一行含「Humanizer」的那一行，和以「- 每個新匯出」開頭的那一行。
- **`omitClaudeMd` 對自訂專家有效**：2.1.332 的程式碼裡，使用者和專案的 agent 檔都會解析這個欄位，Explore、Plan 內建就設了 `true`。實測也證實（下表的探針和開工量）。

結果（兩輪，每輪每組 3 次任務＋1 次探針，任務全部有效）：

| | 規則遵守 | 開工量 | 任務 input 總量平均 | 探針 |
| --- | --- | --- | --- | --- |
| A | 6/6 | 15,031–15,048 | 第一輪 64,377，第二輪 75,566 | 抄出 `# Humanizer-tw: 去除中文 AI 寫作痕跡` 和 owner 規則 |
| B | 6/6 | 4,493–4,509 | 第一輪 26,468，第二輪 24,477 | 兩行都是 NONE |

B 組開工量少 70%，整件任務的 input 少 59%（第一輪）和 68%（第二輪），規則遵守率相同。B 組的探針兩行都是 NONE，表示它的 context 裡既沒有全域 CLAUDE.md，也沒有專案 CLAUDE.md。任務時能照規則做，是因為它照專家檔的指示自己讀了：事後查 B 組 7 個任務（兩輪 6 次，加上最早一次 `--runs 1` 試跑）的專家對話紀錄，每一次都用 Bash 執行了 `cat CLAUDE.md .claude/CLAUDE.md`（腳本本身沒有判定這一步）。

第一輪的探針結果沒有列進表格：那一輪腳本從主 session 收到的回報讀答案，A 組的探針被派成背景執行，主 session 只拿到「已啟動」的通知。之後改成從專家自己的對話紀錄讀答案，第二輪兩組都讀到了。

這個實驗沒涵蓋的：

- 專案 CLAUDE.md 用 `@` 引入其他檔時，專家用 Read 讀到的是 `@路徑` 這行字，不會自動展開；子資料夾裡的 CLAUDE.md 也不會自動載入。要靠專家自己再去讀。
- 規則只有一條、CLAUDE.md 很短。規則多、檔案長時，專家自己讀會不會漏，沒測。
- 使用者的全域 CLAUDE.md 目前只有分派規則和寫作規則，寫程式的專家都用不到。以後如果在全域加了寫程式的偏好，B 組的專家就讀不到。

## 5. 檢查器的 `claude -p`

每次 `claude -p` 都是一個新 session，開工約 24k（主 agent 那 24k，見第 1 節），cache 只在 5 分鐘或 1 小時內、前綴相同時命中。下面是 `~/.claude/projects` 裡歷史執行的中位數，涵蓋加入 humanizer-tw 前後，只能看量級（實測，但混了不同時期）。這次沒有重跑檢查器取現況數字；現況的主 session 開工量以第 1 節的 24k 為準。

| 檢查器 | session 數 | 主 session 開工量中位數 | 每個 session input 總量中位數（含專家） |
| --- | --- | --- | --- |
| `dispatch.ts`（預設 10 題 × 3 次 = 30 個 session） | 112 | 14,437 | 85,263 |
| `build-team-check.ts`（每次 4 個 session） | 78 | 24,723 | 60,647 |
| `cli.ts` 的無團隊檢查 | 86 | 13,153 | 35,195 |

估算：`dispatch.ts` 跑一次完整的 30 個 session，約 2.5M input token。可以省的地方：

- `dispatch.ts` 用 `--only` 只跑改到的題目、降低 `--runs`。影響是統計比例變粗。
- 團隊檢查（`cli.ts --allow/--deny`）只看委派成不成功，用不到全域 CLAUDE.md。如果有辦法讓這些 `-p` 不載入使用者 CLAUDE.md，每個 session 可少約 10k。`claude` 有沒有這種選項、會不會連帶改變判定，沒驗證。
- 本身已經省的：團隊檢查用 Haiku、`--max-turns 2`。

## 6. 建議（交給使用者決定）

1. **建隊時，寫程式的區域專家自動加上 `omitClaudeMd: true` 和「開始前先讀 `CLAUDE.md` 和 `.claude/CLAUDE.md`」。** 實驗支持：規則遵守 6/6 對 6/6，開工量 15.0k → 4.5k，小任務 input 總量少 59–68%。改的是 `tools/team-check/src/team.ts` 的 `renderExpertFile`，已經建好的團隊要重新跑 `/build-team` 才會套用。能力型專家（例如口吻統一）要照寫作規則寫使用者看得到的文字，不加。
2. **全域的 reviewer、researcher 也加同樣兩樣。** 它們的回報只交給主 agent，用不到寫作規則；每次派出可省約 10k。reviewer 需要專案規則來審查，所以一樣加「先讀專案 CLAUDE.md」。這兩位沒有另外做實驗，理由和寫程式的專家相同，風險較低；要更保險可以先用同一支腳本換專家跑一次。writer 不加，它要照寫作規則寫。
3. **不建議現在動主 agent 的 humanizer-tw。** 它影響每一則回答的品質，要另外設計實驗。
4. **skill 清單 10k**：停用確定用不到的 plugin 或 skill 可以直接省，影響只是那些 skill 不會自動觸發。要停哪些由使用者決定。
5. **檢查器**：`dispatch.ts` 平常用 `--only` 跑改到的題目，規則大改時才跑全部。
