# team-check

對指定專案以非互動模式啟動 Claude Code（`claude -p --model haiku --max-turns 1 --output-format stream-json`），讀 JSON 事件流，逐項判定通過或失敗。每項只看第一輪的工具呼叫和結果，所以主 session 呼叫一次 model 就停，不付它收尾回覆的那一次（每個探測省約 25k token）。只看實際的外部行為：委派成功，或被 harness 擋下（`Agent type '…' not found`）。每項檢查各跑一次，最多兩輪；結果 inconclusive 時重跑一次。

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

## 測試：`npm run verify`

`npm run verify` 依序跑型別檢查、`npm test` 和 `global/hooks` 的 Python 測試，pre-commit（`.githooks/`）和 GitHub Actions 都跑這一個。判定程式的測試除了確認該過的會過，也要餵它真的發生過的失敗，確認會判不過；`test/omit-claude-md.test.ts` 末段用的是 08 兩次誤判的原始專家紀錄（`test/fixtures/reviewer-*.jsonl`，只留專家的系統提示、對話和工具呼叫，本機路徑換掉）。`test/global-experts.test.ts` 確認 `global/agents/` 裡那一行和 `team.ts` 的 `READ_PROJECT_RULES` 一致，以及 hook 的辨識句只出現在 hook 的輸出。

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

委派建議是 model-auto-switch 的原文（`route.py` 的兩種 delegate 輸出，建議 haiku、low），由專案 hook 注入；真正的 router 在這些執行裡關掉（`MODEL_AUTO_SWITCH=off`），所以結果不受它當下的判斷影響。專家用 `acceptEdits` 真的動手改檔。第 1、2、4、7、8 題預設在主 agent 第一則委派訊息送完（下一則訊息開始）就結束，不等專家做完，因為這幾題判定的東西都在那則訊息裡。代價是主 agent 之後才多派的專家看不到，所以改了分派規則時要加 `--full` 跑一次完整的（`docs/research/token-cost.md` 第 8.1 節）。web-expert 和 api-expert 照建隊寫區域專家的方式設 `omitClaudeMd: true`，自己讀專案的 CLAUDE.md；copy-expert 照常載入。加 `--keep-claude-md` 時三位都照常載入。第 4–10 題是規則文字調整完之後才寫的，沒有拿來調規則。主 session 預設用 Sonnet，`--model opus` 和平常的主 agent 一樣但比較貴。執行用的是已安裝的 `~/.claude/CLAUDE.md`，它不含目前的 `global/CLAUDE.md` 時指令會直接停下（exit 2），所以改完規則要先用 `node src/install-dispatch.ts` 重新安裝（只換標記中間那段，見 `global/README.md`）。這個指令不改 `~/.claude` 下的任何檔案；失敗的執行不會自動重跑，看 `--runs` 的通過比例。

## 建隊：`team-cli` 與 `build-team-check`

這裡是建隊 skill（`global/skills/build-team/`）負責寫檔的部分。skill 決定團隊，寫成一份**團隊規格**（JSON），其餘都由 `src/team.ts` 產生：

```sh
node src/team-cli.ts show  <專案>            # 建隊紀錄、專案的 agent 檔、全域主 agent 可派的專家
node src/team-cli.ts plan  <專案> < spec.json # 提案或差異，不寫檔；規格無效時 exit 1
node src/team-cli.ts apply <專案> < spec.json # 同 plan，然後寫入
node src/team-cli.ts check <專案>             # 對寫好的團隊跑 cli.ts --allow <團隊> --deny <團隊外的內建專家> --tools
```

- 只寫 `.claude/` 裡的檔：`team.json`（建隊紀錄：團隊規格，加上 `written` 記下每個 agent 檔寫入時的 sha256，下次叫用時比對用）、`agents/main.md`（從 `main-agent-tools.txt` 產生）、每位專家的 `agents/<name>.md`、`CLAUDE.md` 裡 `team:start` / `team:end` 之間的團隊段落（範圍與共用檔案，主 agent 分派時讀）。Claude Code 會把 `.claude/CLAUDE.md` 和專案根目錄的 `CLAUDE.md` 一起載入成專案記憶，所以專案自己的 `CLAUDE.md` 不必動（Lumen 試建只能在 `.claude/` 加檔）。
- 專家檔的內容只從規格的範圍欄位產生（範圍、檔案、測試、共用檔案、skill），規格沒有放 prompt 的欄位，未知欄位一律拒絕：專案規則只能留在專案 `CLAUDE.md`。
- 區域專家設 `omitClaudeMd: true`，不載入 CLAUDE.md（全域的寫作規則它用不到）。專案規則由 SubagentStart hook `global/hooks/project_rules.py` 在開工時附上；專家檔裡的 `READ_PROJECT_RULES` 是沒裝 hook 時的備援，寫明要讀哪些檔。能力型專家可能要寫給使用者看的文字，照常載入。實測見 `docs/research/token-cost.md` 第 4、8 節。
- 擋下會出問題的規格：共用檔案出現在專家的 `files` 裡、兩位區域專家的 `files` 重疊（能力型專家可以橫跨區域）、`delegates` 不是內建或使用者層的專家（打錯字會讓那位專家悄悄消失）。專家和使用者層專家同名時只提示，因為專案那位本來就會取代它。
- 再次叫用：以 `team.json` 為上一版，列出每位專家 `=` 不變、`~` 改了哪些欄位、`+` 新增、`-` 移除，只寫內容有變的檔。規格沒變但檔案會重寫的專家（範本更新、共用檔案清單更新、還原手改）也標 `~`，底下列出會刪掉和加上的行；主 agent 檔要重寫時同樣列出來。只刪上次由建隊產生的專家檔；不是建隊產生的 agent 檔會被標出來，不刪。手改的判斷是拿檔案和 `written` 記的雜湊比，範本改了不會被當成手改；沒有 `written` 的舊建隊紀錄分不出這兩種情況，提案會直接說分不出來。被手改過的檔，不論接下來要覆蓋還是刪除，都會標出來。
- description 預算：Claude Code 2.1.332 在所有非內建 agent 的 `name: description` 合計超過 15000 token 時警告（`large-agent-descriptions`）。`plan` 用保守的估法（CJK 字一字一 token，其他四字元一 token）把專案團隊、`main` 和 `~/.claude/agents/` 的專家加總（同名時算專案那份），超過就拒絕。plugin 帶的 agent 沒有算進去。

端對端驗證（spec「建隊 skill 也用同一個方法驗」）。第 2b 步預設直接採用 skill 在 `apply` 之後自己跑的團隊檢查輸出（工具印的，不是模型轉述），skill 沒跑或沒過才自己再跑一次；加 `--rerun-check` 時一律自己跑：

```sh
node src/build-team-check.ts [--model sonnet] [--keep]
```

建一個暫時的 git 專案（`web/`、`api/`、共用的 `shared/`、`CLAUDE.md` 裡有一條專案規則），以專案層 symlink 裝上 skill，依序判定：

1. `/build-team`：跑了 `plan`、提出新團隊（至少兩位專家，各有檔案和測試，`shared/` 標成共用），回覆有提到共用檔案；整個專案沒有任何檔案改變，也沒跑 `apply`。
2. 同一個 session 回「確認」：`apply` 成功，只改了 `.claude/` 下的檔，專家檔沒有那條專案規則；2b. 寫出的團隊通過 `team-cli check`。
3. 主 agent（Haiku）問得出共用檔案，證明 `.claude/CLAUDE.md` 有被讀到。
4. 加上 `mobile/` 後再叫用一次：提案是「調整現有團隊」，原有專家至少一位保留、沒有被移除，有專家負責 `mobile/`；沒有任何檔案改變。

主 session 用 Sonnet，Bash 全部放行、`acceptEdits`，所以「沒寫檔」是 skill 自己守住的。整個流程約 10 分鐘。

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

## 專家不讀 CLAUDE.md：`omit-claude-md`

```sh
node src/omit-claude-md.ts [--runs 3] [--model haiku] [--expert-model sonnet] [--keep]
```

issue 07 的 A／B 實驗，結果和分析在 `docs/research/token-cost.md`。每次建一個暫時專案，專案 `CLAUDE.md` 有一條只有讀了才知道的規則（新匯出的函式上面加 `// owner: web`），專家檔用建隊的 `renderExpertFile` 產生：

- A 組：照原樣。
- B 組：加 `omitClaudeMd: true`，並改成「開始前先讀 `CLAUDE.md` 和 `.claude/CLAUDE.md`」。

主 session（不用主 agent 檔）照抄一段不提規則的委派訊息給 `web-expert`。判定：新匯出的函式上面有沒有那一行；委派訊息提到規則、主 agent 自己改檔或沒派出去的那次不算。token 從專家自己的對話紀錄讀（`~/.claude/projects/*/<session>/subagents/agent-*.jsonl`，見 `src/transcript-usage.ts`），因為子 agent 的 usage 不在 stream-json 裡。每組另跑一次探針：專家不用工具，照原文抄出 context 裡含「Humanizer」和規則開頭的那一行，用來確認 A 組真的讀到全域 CLAUDE.md、B 組沒有。

`--expert reviewer|researcher` 改測全域的 reviewer、researcher：A 組是 `global/agents/` 專家檔拿掉 `omitClaudeMd` 和讀規則那一行，B 組是原樣（兩組都拿掉 hook；加 `--with-hooks` 改用 `--agents` 傳入、帶著唯讀 hook 執行）：reviewer 要在審查時指出 formatDate 少了 owner 行，researcher 的回答要以「結論：」開頭。`--layout` 只用於 web-expert，把規則換地方放：`basic`（預設，短的 CLAUDE.md，另跑探針）、`import`（CLAUDE.md 用 `@docs/coding-rules.md` 引入的檔）、`subdir`（`web/CLAUDE.md`，根目錄的不提）、`long`（約 40 條規則的 CLAUDE.md 中間）、`multi`（同一份長 CLAUDE.md 裡散放三條規則，三條都要遵守）、`local`（`CLAUDE.local.md`）、`rules-dir`（`.claude/rules/web.md`）、`rules-paths`（`.claude/rules` 裡分別限 web/、api/ 的兩條規則，api/ 那條不能用到 web/）。B 組用 `--settings` 帶上專案規則 hook（已經用 `install-project-rules-hook` 裝在使用者設定裡時就不重複帶），並用 `PROJECT_RULES_AGENTS` 指名專家（`--agents` 傳入的專家沒有專家檔可查）；A 組設 `PROJECT_RULES_HOOK=off`。每次執行會列出專家讀了哪些 `.md`。

B 組的規則遵守率不低於 A 組、開工量也比較少時 exit 0，否則 exit 1。這個指令不改 `~/.claude` 下的任何設定檔，但每次執行會在 `~/.claude/projects/` 留下對話紀錄。

## 整個系統的壓力測試：`e2e`

```sh
node src/e2e.ts --runs 3 --results /tmp/e2e.jsonl   # 11 個情境，A、B 各 3 次
node src/e2e.ts --only deep,copy --runs 2           # 只跑某幾個
node src/e2e.ts --report /tmp/e2e.jsonl             # 從存下來的結果重印比較表
```

每次建一個暫時專案，團隊由建隊程式寫（web-expert、api-expert、共用的 shared/），使用者請求送給真正的主 agent（使用者自己的設定、CLAUDE.md、model-auto-switch，auto mode），reviewer、researcher 用 `--agents` 傳入（帶唯讀 hook）。A 組是改動前，區域專家、reviewer、researcher 都載入 CLAUDE.md；B 組是現在，不載入，由專案規則 hook 附上規則；hook 已經裝在使用者設定時就用裝好的那支，由專家檔的 `omitClaudeMd` 判斷要給誰，和平常使用一樣。

情境挑來弄壞「專家不讀 CLAUDE.md」：規則在 `CLAUDE.local.md`、`.claude/rules/`、兩層 `@` 引入、三層深的子資料夾、子資料夾推翻根目錄、沒有任何 CLAUDE.md、區域專家寫中文介面文字、兩個區域平行、reviewer 抓兩個資料夾的違規、researcher 的回答格式、修測試加註記（`--help` 列出全部）。判定用專家看不到的驗收程式：函式行為、`node --test`、規則；中文訊息另外跑 deai-abby 的 `check_rules.py` 和中國用語清單。寫程式的請求開頭是「這件交給專家做。」，因為主 agent 兩組一樣，它自己做就量不到改動。

每次跑完就印出、存進 `--results` 檔、清掉暫時專案，中途停下不會白跑。token 是主 session 和每位專家所有呼叫的合計，另算計費 input（寫 cache 1.25 倍、讀 cache 0.1 倍），也記秒數和 model 呼叫數。紀錄裡有 API 中斷（`<synthetic>` 回覆、`cut off mid-stream`、`Request interrupted`）的那次不算，自動重跑一次。每位專家那一行會註明有沒有從 hook 拿到規則，表格下面的 `hook:` 一行統計 B、A 各有幾位跳過 CLAUDE.md 的專家拿到。exit 0 表示 B 每個情境通過的檢查都不比 A 少、計費 input 比較少，而且 hook 只給到該給的專家：B 組的區域專家、reviewer、researcher 每位都拿到，A 組一位都沒有。結果見 `docs/research/token-cost.md` 第 8.7–8.9 節。

**先小後大**：改了判定程式、hook 或 e2e 本身之後，先用 `--only` 挑一兩個情境、`--runs 1` 跑一輪，確認判定和 hook 照預期運作（`hook:` 那一行通過；每項判定的理由說得通），再跑完整的 `--runs 3`。完整一輪要叫 66 次 Claude Code，判定程式有錯就整輪白跑。issue 08 的 omit-claude-md 實驗就出過這種事，hook 沒觸發，判定卻算通過。
