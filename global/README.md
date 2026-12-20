# 全域層

這裡放裝到 `~/.claude/` 的檔案，設計見 ADR 0003。這裡是來源，改了之後要重新安裝。

## 內容

- `agents/writer.md`、`researcher.md`、`reviewer.md`：三位**通用專家**。各自只有最小工具，不含 `Agent`，也不設 memory。researcher 和 reviewer 用 Sonnet；writer 負責寫稿，用 Haiku（ADR 0004）。
  - researcher 和 reviewer 設了 `omitClaudeMd: true`。它們的回報只交給主 agent，用不到全域 CLAUDE.md 的寫作規則，所以不載入。專案規則由 `hooks/project_rules.py` 在它們開工時附上。沒裝這支 hook 時，它們照專家檔裡那一行，自己讀專案規則。規則一樣守得住，只是慢一點（實測見 `docs/research/token-cost.md` 第 8 節）。
  - writer 要照寫作規則寫，所以照常載入 CLAUDE.md。
- `hooks/read_only_bash.py`：researcher 和 reviewer 的 Bash 守門 hook。只放行讀取和搜尋的指令；reviewer 另外放行測試指令（`--tests`）；researcher 另外放行 web-access skill 的唯讀腳本、對本機 `localhost:3456` 白名單路徑的 `curl`，和公開網頁的 GET（`--web-access`；那個服務在沙盒外，所以 `/screenshot?file=`、`/setFiles`、`/shutdown` 一律擋）；其他一律擋下。
  - 唯讀指令要包進 macOS `sandbox-exec` 執行，設定在 `hooks/read-only.sb`。可寫的地方只有暫存資料夾、`~/.npm` 和 `~/Library/Caches`，所以連執行專案測試程式時，也改不了專案。
  - hook 不自己改寫指令。auto mode 會拒絕被 hook 改寫過的指令，所以 hook 先擋下原指令，回給專家一行包好的完整指令。專家原樣重送後才放行，交給 session 自己的權限檢查，auto mode 也看得到真正執行的指令。代價是每個指令多一輪。
  - Rust 的 build 輸出（`CARGO_TARGET_DIR`）、Python bytecode 和 pytest 快取，會改寫到暫存區（`hooks/read-only.env`）。其他一定要寫進專案的測試（例如覆蓋率報告）會出現 `EPERM`。reviewer 會回報成「跑不了」，而不是測試失敗。
  - 測試：`cd global/hooks && /usr/bin/python3 -m unittest`。
  - 注意：Claude Code 只對使用者層（`~/.claude/agents/`）的專家直接套用 frontmatter hook。放在專案 `.claude/agents/` 的專家，要等使用者信任那個資料夾後 hook 才會生效。`-p` 不算信任。
- `hooks/project_rules.py`：SubagentStart hook。設了 `omitClaudeMd: true` 的專家（區域專家、researcher、reviewer）不載入 CLAUDE.md。這支 hook 在它們開工時，把專案的 `CLAUDE.md`、`CLAUDE.local.md`、`.claude/CLAUDE.md`、`.claude/rules/`，以及子資料夾的 `CLAUDE.md`（含跟著 `@` 引入的檔案）附進 context，專家不必再花好幾輪去讀。其他專家照常載入 CLAUDE.md，不會重複。沒裝時專家照專家檔的那一行自己讀，規則一樣守得住，只是慢一點（`docs/research/token-cost.md` 第 8.9 節）。
- `CLAUDE.md`：全域**分派**規則和 model 規則（ADR 0003、0004），裝成 `~/.claude/CLAUDE.md`。整段夾在 `team-dispatch:start` 和 `end` 兩行註解之間，方便日後更新或移除，不動使用者自己寫的其他內容。
- `skills/build-team/`：**建隊** skill（`/build-team`，只能由使用者叫用）。`SKILL.md` 是流程，`team.ts` 再呼叫 `tools/team-check/src/team-cli.ts`。用 symlink 安裝。Node 依實際路徑解析 import，所以 skill 一直用 repo 裡的工具清單和程式，不必重新安裝。代價是這個 repo 不能搬家。說明與驗證見 `tools/team-check/README.md` 的「建隊」一節。
- 全域**主 agent 檔**不放在這裡。它從 `tools/team-check/main-agent-tools.txt` 產生，不要手改。

## 安裝

```sh
node tools/team-check/src/generate-main.ts --delegates writer,researcher,reviewer,Explore,Plan,claude-code-guide,statusline-setup --out ~/.claude/agents/main.md
cp global/agents/{writer,researcher,reviewer}.md ~/.claude/agents/
mkdir -p ~/.claude/hooks && cp global/hooks/{read_only_bash.py,read-only.sb,read-only.env} ~/.claude/hooks/
ln -s "$PWD/global/skills/build-team" ~/.claude/skills/build-team
```

專案規則 hook 用 `node tools/team-check/src/install-project-rules-hook.ts` 安裝，建議先加 `--dry-run` 看會改什麼。它會把 `project_rules.py` 複製到 `~/.claude/hooks/`，並在 `~/.claude/settings.json` 加一個 SubagentStart 項目，其他設定不動。重跑不會重複加。寫入前會備份到 `~/.claude/backups/`。

分派規則用 `node tools/team-check/src/install-dispatch.ts` 安裝，同樣建議先加 `--dry-run`。它只換掉 `~/.claude/CLAUDE.md` 裡 `team-dispatch:start` 到 `end` 那一段。沒有這段就加在檔尾；檔案不存在就建立。這段以外的內容，例如你自己加的寫作規則，一行都不動。寫入前會備份到 `~/.claude/backups/`；標記不成對時，它會直接停下、不寫檔。不要用 `cp` 整份覆蓋：那會把這段以外的規則一起刪掉，而且不會有任何提示。

再在 `~/.claude/settings.json` 加上 `"agent": "main"`，之後每個 session 都以主 agent 啟動。改之前先備份原檔。

同一個檔的 `"env"` 再加上 `"CLAUDE_CODE_FORK_SUBAGENT": "0"`，關掉 fork 模式。互動模式預設把專家都派到背景，主 agent 只能先回「還在跑」，等完成通知再開一輪。關掉 fork 後，Agent 工具才有 `run_in_background`，主 agent 能照分派規則同步等專家交回，第一輪就答完。代價有兩個：

- 專家跑的時候，你打的字會排隊，等它交回才處理。想邊等邊聊，就在那次派工時按 Ctrl+B，把它丟到背景。
- 不能再用 `fork` 子 agent。

量測見 `.scratch/global-team-system/issues/10-background-dispatch.md`。

## 檢查安裝

裝好之後，或 repo 裡這些檔改過之後，從 repo 根目錄跑 `node tools/team-check/src/install-status.ts`。它會對照 `~/.claude` 裡每一份已安裝的檔和 repo 裡的來源，逐項印出 ok、stale（內容不同）或 missing。不對的那項會附上修正指令。這個指令只讀不寫；全部 ok 時 exit 0，否則 exit 1。CI 碰不到 `~/.claude`，所以這一步要在本機自己跑。

分派規則的驗證是 `cd tools/team-check && node src/dispatch.ts`（見該資料夾的 README）。其他驗證：

```sh
cd tools/team-check
node src/cli.ts --fallback writer,researcher,reviewer,Explore,Plan,statusline-setup,general-purpose,web-fetch
node src/cli.ts <一般資料夾> --tools --skill jev-effort-low,jev-effort-high
```

## 復原

- 刪掉 `settings.json` 的 `"agent": "main"`，或用安裝前的備份蓋回去。
- 刪掉 `settings.json` 的 `"env"` 裡的 `CLAUDE_CODE_FORK_SUBAGENT`，恢復 fork 模式。
- 刪掉 `~/.claude/agents/` 下的 `main.md`、`writer.md`、`researcher.md`、`reviewer.md`。
- 刪掉 `~/.claude/hooks/` 下的 `read_only_bash.py`、`read-only.sb`、`read-only.env`、`project_rules.py`，以及 `settings.json` 裡指向 `project_rules.py` 的 SubagentStart 項目。
- 刪掉 symlink `~/.claude/skills/build-team`。
- 分派規則：刪掉 `~/.claude/CLAUDE.md` 裡 `team-dispatch:start` 到 `end` 那一段。如果檔案只剩這段，整個刪掉。
- 只想暫時不用主 agent：`claude --settings '{"agent":""}'`。
