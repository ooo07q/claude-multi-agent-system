# team-check

對指定專案以非互動模式啟動 Claude Code（`claude -p --model haiku --max-turns 2 --output-format stream-json`），讀 JSON 事件流，逐項判定通過或失敗。只看實際的外部行為：委派成功，或被 harness 擋下（`Agent type '…' not found`）。每項檢查各跑一次，最多兩輪。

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

全部通過時 exit 0，有任一項失敗時 exit 1，用法或設定有錯時 exit 2。

**只用 Haiku**：主 session 用 `--model haiku`，委派時也指定 `model: "haiku"`，所以專家檔裡設的 model 不會生效。只要這次執行用到 Haiku 以外的 model，該項就判定失敗。實測發現，`CLAUDE_CODE_SUBAGENT_MODEL` 環境變數蓋不過專家檔的 `model`。

**還原 `~/.claude`**：改動任何檔案前，檢查器先把原始狀態寫進 `.restore-journal.json`（已加入 gitignore）。正常結束、出錯，或收到 Ctrl-C、SIGTERM、SIGHUP 時，都會逐 byte 還原並確認。如果行程被強制終止（SIGKILL、斷電），下一次執行會先依 journal 還原。journal 的所有者行程還活著時，新的執行會拒絕啟動。執行期間，其他正在跑的 Claude Code session 也會看到這些暫放的檔。

在主 agent 沒有嘗試委派的情況下，檢查判定為失敗（inconclusive），不會當成「被擋」而通過。

開發：`npm test`、`npm run typecheck`。實測紀錄在 `prototypes/agent-allowlist/README.md`。
