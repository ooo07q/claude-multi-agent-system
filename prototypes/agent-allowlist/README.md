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

- `tools` 能不能用 server 層級的寫法放行整個 MCP server，例如 `mcp__rea`。
- 主 agent 檔要不要列出 `ToolSearch`：jev-tools-filter 會把部分工具改成透過 ToolSearch 才載入。
