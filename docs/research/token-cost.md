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
| skill 清單 | `/context` 估 10k，實際送出的遠比這少（第 8.4 節：全部改成只列名字，開工量只少約 0.4k） | 不值得省（第 8.4 節） |
| **合計（實測）** | **約 24k** | |

各列是 `/context` 的估算，加起來約 26–27k，比實測多 2–3k。差在 `/context` 的估法（延後載入的工具那列是我依它只送名稱推的），沒有逐項實測，各列只當相對大小看。

- **每一回合的累積**：之後每次呼叫都重讀整段對話。第一次呼叫寫入 cache（主 session 是 1 小時 cache，2 倍價），之後大部分是讀 cache（0.1 倍）。所以主 agent 的固定 24k 是每個 session 付一次寫入、之後每次呼叫付約 2.4k 等值。
- **humanizer-tw 放在主 agent 的 8.8k**：主 agent 每次回答使用者都要照它寫。改成要寫中文時才用 Skill 載入，實測反而更貴；完全拿掉能省，但品質差異要使用者判斷（第 8.3 節）。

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

### 4.1 規則放在別處：`@` 引入、子資料夾、長檔（2026-12-16）

腳本加了 `--layout`，把同一條規則換地方放，每種各跑 A、B 組 3 次（沒有探針）。「讀了哪些 .md」是從專家對話紀錄的 Read 路徑和 Bash 指令裡找出來的。

| 規則放在 | A 遵守 | B 遵守 | A 開工量 | B 開工量 | 任務 input 總量平均 A → B | B 組怎麼看到規則 |
| --- | --- | --- | --- | --- | --- | --- |
| `CLAUDE.md` 用 `@docs/coding-rules.md` 引入的檔 | 3/3 | 3/3 | 15,159–15,162 | 4,495 | 47,951 → 32,827 | 3 次都自己去讀了 `docs/coding-rules.md` |
| `web/CLAUDE.md`（根目錄的 CLAUDE.md 沒提） | 3/3 | 3/3 | 15,014 | 4,496–4,497 | 87,204 → 29,246 | 1 次自己讀；2 次是用 Read 開 `web/format.ts` 時被自動附上 |
| 約 40 條規則的長 CLAUDE.md 中間 | 3/3 | 3/3 | 15,861–15,863 | 4,494–4,495 | 73,801 → 27,532 | 讀了整份 CLAUDE.md |

- **`@` 引入**：B 組專家讀到 `@docs/coding-rules.md` 這行，會自己再去讀那個檔。A 組不用讀，Claude Code 已經展開放進 context。
- **子資料夾**：就算設了 `omitClaudeMd: true`，專家用 Read 工具打開 `web/` 裡的檔時，Claude Code 還是會自動附上 `web/CLAUDE.md`（紀錄裡是 `nested_memory`）。用 Bash `cat` 打開就不會附。那 2 次專家先用 Bash `cat >>` 把函式加進去，當時沒加 owner 行；後來用 Read 打開檔案，看到附上的規則，才用 Edit 補上。所以結果對了，但要靠專家剛好用 Read 打開那個資料夾裡的檔。Edit 之前一定要先 Read，所以會用 Edit 改檔的專家都會看到；只用 Bash 或 Write 寫檔的專家就看不到。
- **長檔**：規則埋在第 24 條左右，B 組讀完整份照做，沒有漏。

還沒涵蓋：

- 使用者的全域 CLAUDE.md 目前只有分派規則和寫作規則，寫程式的專家都用不到。以後如果在全域加了寫程式的偏好，B 組的專家就讀不到。
- 每種情境只跑 3 次、只有一條要判定的規則。

## 5. 檢查器的 `claude -p`

每次 `claude -p` 都是一個新 session，主 session 開工約 24k（見第 1 節）。2026-12-16 重跑一次取現況數字（實測，Sonnet 主 session）：

| 這次跑的 | session 數 | 主 session 開工量中位數 | 每個 session input 總量中位數（含專家） | input 合計 |
| --- | --- | --- | --- | --- |
| `dispatch.ts --runs 1`（10 題各 1 次） | 10 | 23,832 | 173,456（71,791–358,666） | 1,843,232 |
| `build-team-check.ts` 一次（含它內部跑的團隊檢查） | 27 | 25,812 | 60,263 | 1,688,986 |
| `omit-claude-md.ts` 三種情境各一次 | 18 | 25,973 | 118,560 | 2,180,745 |

input 合計裡 73–78% 是讀 cache，其餘幾乎都是寫入 cache。依此推算（估算），`dispatch.ts` 照預設跑 30 個 session 約 5.5M input token。舊紀錄的中位數（85k）比現在低，因為裡面混了加入 humanizer-tw 之前的執行。

可以省的地方：

- `dispatch.ts` 用 `--only` 只跑改到的題目、降低 `--runs`。影響是統計比例變粗。
- 團隊檢查（`cli.ts --allow/--deny`）只看委派成不成功，用不到全域 CLAUDE.md。`claude --setting-sources project,local` 可以不載入使用者 CLAUDE.md，但也會一起拿掉使用者層的專家、主 agent 設定和 plugin，團隊檢查要驗的正是這些，所以不能用。
- 本身已經省的：團隊檢查用 Haiku、`--max-turns 1`（第 7 節）。

## 6. 建議（交給使用者決定）

1. **建隊時，寫程式的區域專家自動加上 `omitClaudeMd: true` 和「開始前先讀 `CLAUDE.md` 和 `.claude/CLAUDE.md`」。** 實驗支持：規則遵守 6/6 對 6/6，規則放在 `@` 引入的檔、子資料夾或長檔中間時也都是 3/3 對 3/3；開工量 15.0k → 4.5k，小任務 input 總量少 32–68%。那一行最好再加「要改某個資料夾的檔時，也讀那個資料夾裡的 `CLAUDE.md`」，因為子資料夾的規則目前要靠專家剛好用 Read 打開檔案才會附上（4.1 節）。改的是 `tools/team-check/src/team.ts` 的 `renderExpertFile`，已經建好的團隊要重新跑 `/build-team` 才會套用。能力型專家（例如口吻統一）要照寫作規則寫使用者看得到的文字，不加。
2. **全域的 reviewer、researcher 也加同樣兩樣。** 它們的回報只交給主 agent，用不到寫作規則。實測（第 8.2 節）：兩位都 3/3 對 3/3，開工量 14.7k → 4.2k、15.1k → 4.7k，整件任務少 48%、60%。writer 不加，它要照寫作規則寫。
3. **主 agent 的 humanizer-tw：「要用時才載入」不要做，「完全拿掉」要先由使用者盲評。** 實測（第 8.3 節）：要用時才載入讓中文對話的 input 多 71%；完全拿掉少 36%，但現有的自動檢查分不出品質差異。
4. **skill 清單：不建議動。** 實測（第 8.4 節）：全部改成只列名字只省約 0.4k，pptx 的 skill 從 2/2 被用到變成 0/2。
5. **檢查器**：`dispatch.ts` 照預設跑一次約 5.5M input token（估算，依 `--runs 1` 實測推算），平常用 `--only` 跑改到的題目，規則大改時才跑全部。

## 7. 第二輪：檢查器和真實分派的實測（2026-12-17）

從第 5 節那批紀錄拆出 token 花在哪裡，挑兩項改動實測，用 dispatch 10 題、build-team 5 步和 `cli.ts` 的 skill／工具檢查當品質標準。

### 7.1 團隊檢查的探測只呼叫一次 model

`cli.ts` 的每項檢查（允許、阻擋、skill、ToolSearch、工具清單）只看主 session 第一輪的工具呼叫和它的結果。原本 `--max-turns 2`，主 session 拿到結果後還會再呼叫一次 model 回一句話，這次呼叫又讀一遍約 25k。改成 `--max-turns 1`：

- 實測 `--max-turns 1` 時，Agent、Skill、ToolSearch 的結果都還在事件流裡，被擋的委派一樣回 `Agent type '…' not found`。
- 委派探測本來就要求 `run_in_background false`，是同步執行。如果是背景執行，專家跑完會再叫醒主 session 一次；這種情況下另外實測過 `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` 加 `--max-turns 1` 可以只呼叫一次。現在用不到，沒有採用。
- 品質：build-team 5 步全過（含團隊檢查的允許、阻擋、工具清單），`cli.ts <空資料夾> --tools --skill jev-effort-low,jev-effort-high` 5 項全過，103 個單元測試全過（判定程式沒改）。
- token：`build-team-check.ts` 一次從 1,688,986 降到 1,121,811（−34%），主 session 呼叫次數 56 → 35。`cli.ts` 每個探測約 25k。

### 7.2 dispatch 的區域專家不讀 CLAUDE.md

`dispatch.ts --omit-claude-md`：暫時團隊的 web-expert、api-expert 加 `omitClaudeMd: true`，專家檔加一行「專案規則在專案的 `CLAUDE.md` 和 `.claude/CLAUDE.md`：開始前先讀這兩個檔（不存在就略過），要改某個資料夾的檔時也讀那個資料夾裡的 `CLAUDE.md`，照它做。」copy-expert 要寫使用者看得到的文字，不改。這也是建議 1 在真實分派情境（有主 agent 檔、有分派規則、專家真的改檔）的測試。

| | 通過 | 專家合計 input | 全部合計 input | web／api-expert 開工量 |
| --- | --- | --- | --- | --- |
| 原樣（2026-12-16，`--runs 1`） | 10/10 | 986,260 | 1,843,232 | 15,099／15,286 |
| `--omit-claude-md`（`--runs 1`） | 9/10 | 625,618 | 1,508,071 | 4,664／4,761 |

- 失敗的是第 10 題（應整件交給 general-purpose，主 agent 拆給 api-expert 和 web-expert）。主 agent 決定派給誰時只看得到專家的名字和 description，這兩樣沒改。第 10 題再各跑 3 次：原樣 3/3、`--omit-claude-md` 3/3，所以判斷是主 agent 偶發失誤。不過樣本小，不能完全排除。
- 專家合計少 37%，全部合計少 18%。主 session 的部分（約 0.86–0.88M）沒變，是剩下最大的一塊。

### 7.3 還能省、但這次沒測的

- **dispatch 的主 session**：每題呼叫 model 3–6 次，每次約 24k 起跳。專家在背景跑完會叫醒主 session 再回報一次。判定只看主 agent 第一則訊息派給誰，但第 9 題要看誰改了共用檔，需要專家真的做完，所以不能一律提早停。
- **build-team-check 的團隊檢查跑了兩遍**：skill 自己跑一次，檢查器為了獨立判定再跑一次。省掉其中一遍會少約一半探測，但會失去獨立判定。

## 8. 第三輪：提早停、重用檢查結果、建議 2–4 的實測（2026-12-17）

### 8.1 檢查器

**dispatch `--stop-early`**：第 1、2、4、7、8 題考的是「派給誰、用什麼 model、是不是一起派」，這些都在主 agent 第一則委派訊息裡。加了這個選項，那則訊息確定送完（主 agent 的下一則訊息開始）就結束 session，不等專家做完、主 agent 回報。第 5、10 題考「不拆開」，主 agent 等第一位回來再派第二位正是要抓的錯，不提早停；第 3、6、9 題要看誰改了檔，也不停。

- 一開始的停止條件是「委派呼叫拿到第一個結果」，結果第 7 題失敗。實測平行派兩位時，Claude Code 會先執行第一個呼叫，第二個呼叫出現在第一個結果之後（3 次裡 1 次），所以被提早停掉。改成等下一則訊息開始後才停。
- 改正後，這 5 題各跑 2 次（同時開 `--omit-claude-md`）：9/10。失敗的是第 7 題的一次，紀錄顯示主 agent 送出的兩個 Agent 呼叫都沒填 `subagent_type`，Claude Code 把兩個都當成 general-purpose 執行，是主 agent 自己的失誤。
- token（這 5 題，每輪合計）：原樣 934k，只開 `--omit-claude-md` 774k，兩個都開 376k（−60%）。推算整套 10 題從 1.84M 降到約 1.1M。

**build-team-check `--reuse-skill-check`**：skill 在 `apply` 之後會自己跑團隊檢查，輸出是工具本身印的，不是模型的轉述。加了這個選項，第 2b 步直接採用那次輸出（要在 `apply` 之後、而且是「all N checks passed」）；skill 沒跑或沒過時，檢查器照舊自己跑一次。實測 5 步全過，一次從 1,121,811 降到 721,874（從最初的 1.69M 算起少 57%）。

### 8.2 建議 2：reviewer、researcher 不讀全域 CLAUDE.md

`omit-claude-md.ts --expert reviewer|researcher`。A 組是 `global/agents/` 裡的專家檔原樣，B 組加 `omitClaudeMd: true` 和 `READ_PROJECT_RULES`。兩組都拿掉 hook，因為專案層專家的 hook 在 `-p` 下本來就不會執行，這樣兩組條件一樣。

| | 專案規則 | 遵守 A → B | 開工量 A → B | 任務 input 平均 A → B |
| --- | --- | --- | --- | --- |
| reviewer | 新匯出的函式要有 owner 行；審查的改動裡 formatDate 沒有 | 3/3 → 3/3（都指出 formatDate） | 14,713 → 4,226 | 30,499 → 16,007（−48%） |
| researcher | 回答第一行以「結論：」開頭 | 3/3 → 3/3 | 15,140 → 4,651 | 31,453 → 12,641（−60%） |

真實使用時，reviewer、researcher 有唯讀 hook，每個 Bash 指令要多走一輪。B 組如果用 Bash `cat` 讀 CLAUDE.md，會比這次多一點；用 Read 工具讀則不受影響。這部分沒測。

### 8.3 建議 3：主 agent 的 humanizer-tw

三種寫法在同樣條件下比較：`--setting-sources project,local`（不載入使用者設定），規則用 `--append-system-prompt-file` 放進去，humanizer-tw 放成暫時專案的 skill。A：分派規則＋寫作規則＋humanizer-tw 全文（現狀）。B：寫作規則改成「寫中文回答前先用 Skill 載入 humanizer-tw」。C：只有分派規則。三個中文寫作請求（解釋 prompt cache、寫產品簡介、給 code review 建議），每種各跑 2 次，Sonnet。

| | deai-abby `check_rules.py` 命中 | 載入 skill | 開工量中位數 | 6 次 input 合計 |
| --- | --- | --- | --- | --- |
| A 常駐 | 0 | — | 25,987 | 155,936 |
| B 要用時才載入 | 0 | 6/6 | 16,867 | 266,550（+71%） |
| C 拿掉 | 1 | — | 16,597 | 99,600（−36%） |

- B 每次回答中文都多一輪 Skill 呼叫，載入的內容之後每次呼叫都重讀，所以反而比較貴。這位使用者的對話都是中文，這個做法不會省。
- `check_rules.py` 只比對字面用詞，三組幾乎都是 0；粗體、條列數量也接近。讀過的幾份回答，A 和 C 的結構和語氣差不多。這個樣本和這把尺分不出 humanizer-tw 常駐的效果，要判斷 C 可不可行，需要使用者盲評。

### 8.4 建議 4：skill 清單只列名字

設定 `skillOverrides` 可以讓單一 session 的 skill 只列名字（`name-only`），用 `--settings` 傳入，不動全域設定。四個該觸發 skill 的請求（去 AI 味、按鈕動畫、用 TDD 寫函式、做 pptx），`--agent main`、Sonnet，原樣和 `name-only` 各跑 2 次：

| | 用到對的 skill | 開工量中位數 |
| --- | --- | --- |
| 原樣 | 4/8（TDD 2/2、pptx 2/2） | 24,346 |
| `name-only` | 2/8（TDD 2/2、pptx 0/2） | 23,969 |

- 實際只少約 0.4k。`/context` 估的 skill 清單 10k，和實際送出的量對不上，第 1 節的估算因此更正。
- pptx 在 `name-only` 下沒用 skill，改用 Bash 自己做。去 AI 味和動畫兩題兩種設定都沒用 skill（前者主 agent 已經有 humanizer-tw 規則，直接改寫）。

### 8.5 建議 5

`dispatch.ts --only` 已經實際用過：第 10 題重跑 `--only 10 --runs 3` 只開 3 個 session，照預設跑完整一次是 30 個。
