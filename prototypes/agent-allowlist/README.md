# Prototype：主 agent 的委派 allowlist

2026-12-13，Claude Code 2.1.332，`claude -p --model haiku --output-format stream-json --verbose`。

## 設定

- `lead.md`：prompt 留空，`tools: Read, Agent(alpha)`。
- `alpha.md`、`beta.md`：測試用專家。
- `settings.json`：`{"agent":"lead"}`，放在專案的 `.claude/settings.json`。

兩個測試專案都把這三個 agent 檔放在 `.claude/agents/`。一個用 `claude --agent lead` 啟動，另一個只靠 `settings.json` 啟動。兩邊都要求主 agent 依序委派 alpha、beta、Explore，再執行 Bash。

## 結果（兩種啟動方式完全相同）

| 動作 | 結果 |
| --- | --- |
| 委派 alpha | 成功，回傳 `alpha ok` |
| 委派 beta | `Agent type 'beta' not found. Available agents: alpha` |
| 委派 Explore（內建） | `Agent type 'Explore' not found. Available agents: alpha` |
| Bash | 主 agent 的工具清單裡沒有 Bash |
| 主 session 可用工具（init event） | 只有 `Read`、`Task` |

## 結論

1. prompt 留空時，`tools` 限制和 `Agent(...)` allowlist 仍然生效。
2. 從專案的 `agent` 設定啟動，效果和 `--agent` 一樣。
3. 內建專家（Explore、Plan、general-purpose）也受 allowlist 限制，要用就得列出來。
4. 沒列在 `tools` 裡的工具全部消失，包括 `Skill`。所以主 agent 檔要明確列出 `Skill`、`Edit`、`Write`、`Bash` 等工具，否則 skills 和 hooks 會失效。

## 第二輪（2026-12-13）：上次沒驗證的兩件事

**prompt 留空時，預設 system prompt 是否保留**：保留。三種設定都只給 `Read` 工具，要求模型列出自己 system prompt 的段落標題：

| 設定 | 段落標題 | 回覆一句 ok 的輸入 token |
| --- | --- | --- |
| 不用 agent（基準） | Harness、Session-specific guidance、Memory、Environment、Context management | 7,692 |
| agent，prompt 留空 | 與基準相同 | 5,188 |
| agent，prompt 寫一句話 | 只剩 Environment | 1,809 |

留空版和基準版的 token 相差約 2.5k，原因沒有查明。段落結構相同，所以判定預設 prompt 保留。

**使用者層級 `~/.claude/settings.json` 的 `agent`**：有效。暫時在使用者設定加上 `"agent": "lead-user-test"`，agent 檔放在專案的 `.claude/agents/`，測完已還原設定檔，並用 `cmp` 確認和備份完全一致。結果主 session 只有 `Read`、`Task`；委派 alpha 成功，委派 Explore 被擋下，和專案層級設定的結果相同。

## 待驗證

兩項都已在第四輪驗證，見下方。

## 第三輪（2026-12-13）：專案同名主 agent 檔覆蓋全域那份

用 `tools/team-check` 的 `--override-probe` 實測。檢查器暫時在 `~/.claude/agents/` 放兩個檔：

- 同名的全域 `lead.md`：`tools: Read, Agent(team-check-global-sentinel)`。
- 哨兵專家 `team-check-global-sentinel.md`：只有全域那份 `lead` 派得到它。

專案 A 的 `.claude/agents/` 放這個資料夾的 `lead.md`、`alpha.md`、`beta.md`。專案 B 只放 `alpha.md`、`beta.md`，沒有 `lead.md`，當作對照組。

| 專案 | 啟動方式 | 委派 alpha | 委派哨兵 | 可派名單 |
| --- | --- | --- | --- | --- |
| A（有專案 `lead`） | `--agent lead` | 成功 | `not found` | alpha |
| A（有專案 `lead`） | 使用者設定 `"agent": "lead"` | 成功 | `not found` | alpha |
| B（沒有專案 `lead`，對照組） | `--agent lead` | `not found` | 成功，回傳 `sentinel ok` | team-check-global-sentinel |

兩種啟動方式下，beta、Explore 也都被擋。

**結論**：同名覆蓋成立，專案的主 agent 檔整份取代全域那份。從對照組看，全域檔確實會被讀到，專案沒有同名檔時就退回全域那份。第 03、05 張的設計可以照原案進行。

檢查器現在每次跑 `--override-probe` 都會自動做 B 這組對照，並且全程只用 Haiku：委派時帶 `model: "haiku"`。

**還原**：測試前 `~/.claude/agents/` 不存在。每輪測完，檢查器都刪掉暫放的檔和它建立的資料夾，並把 `~/.claude/settings.json` 寫回備份的原始 bytes。另外用測試前複製的備份跑 `cmp` 獨立確認：設定檔完全一致，`~/.claude/agents/` 也已不存在。

## 第四輪（2026-12-14）：MCP server 層級放行、ToolSearch、工具清單

Claude Code 2.1.332，`claude -p --model haiku --output-format stream-json --verbose`。agent 檔放在測試專案的 `.claude/agents/`，用 `--agent` 啟動，看 init event 的工具清單和 ToolSearch 的回傳。

| `tools` | 結果 |
| --- | --- |
| `Read, mcp__claude_ai_Claude_Docs` | server 的 8 個工具全部出現 |
| `Read, mcp__claude_ai_Claude_Docs__*` | 同上 |
| `Read, NoSuchTool, AskUserQuestion, Artifact` | 只剩 `Read`，不認得的名字直接略過，不報錯 |
| `Read, ToolSearch, Workflow, ListAgents, mcp__rea` | ToolSearch 載得到 `Workflow`、`ListAgents`，也載得到被 hold 住的 rea 的工具（`+rea strings` 回傳 `mcp__rea__search_strings` 等） |
| `Read, ToolSearch` | 同樣的 ToolSearch 指令，模型回報手上沒有 ToolSearch，一次都沒呼叫 |

**結論**：

1. **server 層級放行成立**：`mcp__<server>` 會放行整個 MCP server，server 日後新增的工具也包含在內，所以清單寫 server 名稱就好，不必逐一列工具。`mcp__<server>__*` 效果相同。jev-tools-filter hold 住的 rea 也一樣：只要列了 `mcp__rea`，ToolSearch 就載得到。
2. **ToolSearch 只找得到 `tools` 有列的工具**。沒有可延後載入的工具時，模型連 ToolSearch 都拿不到。所以 jev-tools-filter 藏起來的六個工具都要列出來，`ToolSearch` 本身也要列。
3. **拼錯的名字不會報錯**，只會讓那個工具消失。檢查器只認得 `claude -p` 看得到的工具，所以只有對話時才有的工具（`AskUserQuestion`、plan mode、`Artifact` 等）要人工對照拼字。
4. **`--settings '{"agent":""}'` 會取消已設定的 `agent`**，不論設定寫在專案還是使用者層。檢查器就用這個方法，在同一個專案跑一次沒有主 agent 的基準 session。
5. 這個版本的主 session 沒有 `Glob`、`Grep`、`WebFetch`：搜尋靠 Bash，讀網頁要交給子 agent。內建的 `web-fetch` 專家專門讀網頁；`general-purpose` 也能透過 ToolSearch 載入 `WebFetch`。實測時它確實呼叫了 `WebFetch`，只是 `-p` 沒辦法同意權限，所以被擋下。因此拿掉 `web-fetch`，主 agent 仍然讀得到網頁，只是要改派比較重的 `general-purpose`。

工具清單和產生器在 `tools/team-check/`，`--tools`、`--skill` 檢查的用法見它的 README。拿產生的 `main.md` 實測：8 項全部通過（34 個基準工具都在、ToolSearch 載得到 4 個被藏的內建工具和 rea、jev-effort-low 和 jev-effort-high 叫得起來、alpha 和 web-fetch 派得出去、beta 被擋）。其中一次執行，claude.ai Claude Docs 在主 agent 那邊沒連上，8 個工具跟著消失；之後連跑四次都正常。檢查器現在遇到這種情況會判定 inconclusive，請你重跑，而不是回報清單漏列。拿這個資料夾的 `lead.md` 當反例，4 項全部失敗。

## 第五輪（2026-12-14）：讀網頁派 web-fetch 還是 general-purpose

用產生的 `main.md` 啟動主 agent，請它把「讀網頁並回答」交給 `web-fetch` 或 `general-purpose`，兩者都指定 Haiku。用 `--allowedTools WebFetch` 預先同意權限。兩個頁面各跑 3 次，下表是平均值。費用是整次執行（含主 agent）的 `total_cost_usd`。

| 頁面 | 子 agent | 子 agent token | 時間 | 整次費用 | 答案 |
| --- | --- | --- | --- | --- | --- |
| example.com（很小） | web-fetch | 4,242 | 3.7 s | $0.00245 | 3/3 正確 |
| example.com（很小） | general-purpose | 12,370 | 5.6 s | $0.00265 | 3/3 正確 |
| Claude Code sub-agents 文件（長） | web-fetch | 19,581 | 9.9 s | $0.00722 | 3/3 正確 |
| Claude Code sub-agents 文件（長） | general-purpose | 12,595 | 7.1 s | $0.00672 | 3/3 正確 |

**結論**：

- 兩者答案品質相同。
- 小頁面時 web-fetch 便宜約 8%、比較快；長頁面時反而貴約 7%、比較慢。
- general-purpose 的 token 數幾乎不隨頁面長度變化（約 12.4k），看起來 `WebFetch` 只回傳從頁面摘出的內容；web-fetch 的 token 數則跟著頁面長度增加。
- 兩者每次的差距都不到 $0.001（Haiku），所以省 token 不能當作保留 web-fetch 的理由。

另外，web-fetch 三次讀 example.com 都提到抓回來的內容夾著「建立 claude.ai docs 的指示」，它判定無關後忽略了。看起來是 claude.ai Claude Docs 的 MCP server 指示進了它的 context，原因沒有查。
