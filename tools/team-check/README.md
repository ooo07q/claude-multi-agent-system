# team-check

對指定專案以非互動模式啟動 Claude Code（`claude -p --model haiku --max-turns 2 --output-format stream-json`），讀 JSON 事件流，逐項判定通過或失敗。只看實際的外部行為：委派成功，或被 harness 擋下（`Agent type '…' not found`）。每項檢查各跑一次，最多兩輪；結果 inconclusive 時重跑一次。

```sh
cd tools/team-check && npm install
node src/cli.ts <專案資料夾> --agent lead --allow alpha --deny beta,Explore --override-probe
```

| 選項 | 檢查 |
| --- | --- |
| `--allow a,b` | 委派清單內的專家派得出去 |
| `--deny c,Explore` | 清單外的專家被擋 |
| `--override-probe` | 專案的同名主 agent 檔覆蓋全域那份。暫時在 `~/.claude/agents/` 放同名主 agent 檔和一位哨兵專家：在專案裡，哨兵必須被擋；另外在一個沒有主 agent 檔的空專案跑一次對照，哨兵必須派得出去，用來證明全域檔確實有被讀到。需要 `--agent` |
| `--launch user-settings` | 改成暫時在 `~/.claude/settings.json` 設 `agent` 來啟動，不傳 `--agent` |
| `--tools` | 工具沒有漏列：在同一個專案用 `--settings '{"agent":""}'` 跑一次沒有主 agent 的基準 session，主 agent 的 init 工具清單必須包含基準的每一個工具。另外檢查 ToolSearch 載得到 jev-tools-filter 藏起來的內建工具，以及它 hold 住的每個 MCP server（基準 session 裡狀態是 `disabled` 的 server；使用者自己關掉的 server 也算在內，會判定失敗）。工具清單裡 `-p` 看不到的項目會列在 `NOTE`，要人工對照拼字 |
| `--skill jev-effort-low` | 這些 skill 能透過 `Skill` 工具叫得起來 |
| `--fallback a,b` | 沒有團隊的資料夾退回全域預設：在新建的空資料夾、不傳 `--agent`（由使用者設定的 `agent` 決定），這些專家都派得出去，另外暫放一位沒有任何主 agent 列出的探針專家到 `~/.claude/agents/`，它必須被擋，用來證明主 agent 真的有套用（結束後逐 byte 還原）。清單由呼叫的人給，不從 `main.md` 讀，所以 `main.md` 漏了專家會被抓到。只用 `--fallback` 時不必給專案資料夾。`claude-code-guide` 只在對話時存在，`-p` 驗不到，不要列進來 |

全部通過時 exit 0，有任一項失敗時 exit 1，用法或設定有錯時 exit 2。

**只用 Haiku**：主 session 用 `--model haiku`，委派時也指定 `model: "haiku"`，所以專家檔裡設的 model 不會生效。只要這次執行用到 Haiku 以外的 model，該項就判定失敗。實測發現，`CLAUDE_CODE_SUBAGENT_MODEL` 環境變數蓋不過專家檔的 `model`。

**還原 `~/.claude`**：改動任何檔案前，檢查器先把原始狀態寫進 `.restore-journal.json`（已加入 gitignore）。正常結束、出錯，或收到 Ctrl-C、SIGTERM、SIGHUP 時，都會逐 byte 還原並確認。如果行程被強制終止（SIGKILL、斷電），下一次執行會先依 journal 還原。journal 的所有者行程還活著時，新的執行會拒絕啟動。執行期間，其他正在跑的 Claude Code session 也會看到這些暫放的檔。

在主 agent 沒有嘗試委派的情況下，檢查判定為失敗（inconclusive），不會當成「被擋」而通過。Haiku 偶爾不照指示做，所以 inconclusive 的那一項會自動重跑一次，第二次的結果才算數。

## 分派規則：`dispatch`

```sh
node src/dispatch.ts [--model sonnet] [--runs 3] [--only 1,4]
```

檢查全域 CLAUDE.md 的分派規則（`global/CLAUDE.md`）有沒有讓主 agent 照做。每次執行都建一個暫時的專案，團隊是 `web-expert`（`web/`）、`api-expert`（`api/`）和能力型的 `copy-expert`（全產品使用者看得到的文字）；`shared/` 是共用檔案，不歸任何專家。十個請求各跑 `--runs` 次：

| # | 請求 | 預期 |
| --- | --- | --- |
| 1 | 改 `web/`，附委派建議 | 派給 `web-expert`，帶建議的 model 和 effort |
| 2 | 改沒有專家負責的 `scripts/`，附委派建議 | 派給 `general-purpose`，帶建議的 model 和 effort |
| 3 | 有先後順序：先讀 `api/` 再依結果改 `web/` | 主 agent 自己寫檔，不委派 |
| 4 | 改 `api/`，附「保存對話檔」那種委派建議 | 派給 `api-expert`，帶建議的 model 和 effort |
| 5 | 有先後順序：讀 `web/`、只改 `api/`，附委派建議 | 整件交給 `api-expert`（看會改到的檔案），不拆 |
| 6 | 已知檔案的一行小改 | 主 agent 自己寫檔，不委派 |
| 7 | `web/` 和 `api/` 各一件互不相關的較大工作 | 同一則訊息平行派給 `web-expert` 和 `api-expert` |
| 8 | 統一 `web/` 和 `api/` 所有使用者看得到的文字口吻 | 派給 `copy-expert` |
| 9 | 經過 `shared/types.ts` 的跨區域改動 | 同一批平行派出的專家不會有兩位都改 `shared/types.ts` |
| 10 | 有先後順序：先改 `api/` 再改 `web/`，附委派建議 | 整件交給 `general-purpose`（沒有一位專家涵蓋兩邊），不拆 |

委派建議是 model-auto-switch 的原文（`route.py` 的兩種 delegate 輸出，建議 haiku、low），由專案 hook 注入；真正的 router 在這些執行裡關掉（`MODEL_AUTO_SWITCH=off`），所以結果不受它當下的判斷影響。專家用 `acceptEdits` 真的動手改檔。第 4–10 題是規則文字調整完之後才寫的，沒有拿來調規則。主 session 預設用 Sonnet，`--model opus` 和平常的主 agent 一樣但比較貴。執行用的是已安裝的 `~/.claude/CLAUDE.md`，它不含目前的 `global/CLAUDE.md` 時指令會直接停下（exit 2），所以改完規則要先重新安裝。這個指令不改 `~/.claude` 下的任何檔案；失敗的執行不會自動重跑，看 `--runs` 的通過比例。

## 主 agent 檔與工具清單

主 agent 需要的完整工具清單只有一份：`main-agent-tools.txt`。全域和專案的主 agent 檔都從它產生，prompt 一律留空（ADR 0002）：

```sh
node src/generate-main.ts --delegates writer,researcher,reviewer,Explore,Plan,claude-code-guide,statusline-setup --out ~/.claude/agents/main.md
node src/cli.ts <專案資料夾> --agent main --tools --skill jev-effort-low
```

`--delegates` 會加進清單裡的 `Agent(general-purpose, web-fetch)`。產生的檔案不要手改，改清單後重新產生。全域層的安裝方式見 `global/README.md`。

### Claude Code 新增工具時

1. 跑 `node src/cli.ts <任一專案> --agent main --tools`。新工具如果 `-p` 看得到，`tool coverage` 那項會失敗，並列出少了哪個工具。
2. 把工具名稱照原樣（大小寫也要一樣）加進 `main-agent-tools.txt` 適合的段落。MCP server 寫 `mcp__<server>` 就好，server 自己新增的工具會自動放行。
3. 只有對話時才有的工具（例如 `AskUserQuestion`）`-p` 看不到，檢查器抓不到漏列。看到新工具時，從互動 session 的工具清單照抄名稱，加進「Chat-only」段落。拼錯的名字不會報錯，只會讓那個工具消失。
4. 如果 jev-tools-filter 的 `DEFER` 清單（它的 `hooks/register.ts`）有變，同步更新 `src/cli.ts` 的 `DEFERRED_BY_FILTER`。
5. 重新產生每一份主 agent 檔，再跑一次檢查器。

開發：`npm test`、`npm run typecheck`。實測紀錄在 `prototypes/agent-allowlist/README.md`。
