# 06: Lumen 試建與驗收

**What to build:** 用建隊 skill 為 Lumen 建立第一支團隊，只在 Lumen 的 `.claude/` 加檔案，不改 Lumen 程式碼，不碰它還沒 commit 的改動。再用 Lumen handoff（2026-12-05）的三件事，問主 agent 會怎麼分派，只說出計畫、不執行。由使用者判定對錯，三題記成評估集的第一批案例。

**Blocked by:** 04（全域分派規則和 model 規則）、05（建隊 skill）

**Status:** resolved

- [x] Lumen 團隊通過團隊檢查器
- [x] UI 改版：主 agent 計畫平行派給各區域專家
- [x] 口吻統一：主 agent 計畫派給一位能力型專家
- [x] 整理與發布：主 agent 計畫自己做
- [x] 使用者判定結果，三題連同判定記成評估案例

## Comments

2026-12-15：完成，使用者判定三題都對。

- 團隊建在 `~/Documents/Lumen/.claude/`（外層，不是 `Lumen-App/`）：使用者都在外層開 Claude Code（Claude Code 的專案紀錄只有 `~/Documents/Lumen` 這一個）。外層不是 git repo，所以完全碰不到 `Lumen-App` 的 git 和還沒 commit 的改動。寫入 9 個檔，Lumen 的 `CLAUDE.md` 和程式碼都沒動。
- 六位專家：map、note、shell、server、desktop 五位區域專家，加上能力型的 copy-expert。`kl.js` 查到十幾個畫面都用，改成共用檔。
- 團隊檢查器：17 項全過。在團隊設定的暫存複本上跑，避免在 Lumen 留下對話紀錄（會干擾 `claude --continue`）。沒跑 `--unlisted-probe`：它會暫時在全域 `~/.claude/agents/` 放檔，使用者正在用的 Lumen session 看得到。
- 三題的原文、預期、計畫和判定記在 `docs/evals/dispatch-cases.md`。執行時不存對話、用規劃模式、禁用寫檔、委派和 Bash，沒有寫出任何檔。
- 交接檔的三件事寫的是舊路徑 `~/Lumen` 和「接著未提交的改版」，問的時候改寫過，原文記在評估案例裡。
- 沒驗：使用者正在跑的 Lumen session 壓縮後會不會重讀 `.claude/CLAUDE.md`，然後去派它叫不到的專家。下次重開 Lumen 才會改用新的主 agent。

2026-12-18（08、09 之後的待辦）：Lumen 的團隊是在 08 之前建的，區域專家沒有 `omitClaudeMd: true` 和「先讀專案規則」那一行，所以每次開工照舊載入整份 CLAUDE.md（約 15k，08 之後的寫法約 5k；e2e 的計費 input 少 28–30%）。不重跑也不會出錯：專案規則 hook 只給設了 `omitClaudeMd` 的專家，Lumen 的專家照舊自己讀 CLAUDE.md，只是沒有省到 token。使用者決定重跑：在 `~/Documents/Lumen` 開 Claude Code，輸入 `/build-team`，確認提案後寫入（`build-team` 設了 `disable-model-invocation`，只能由使用者叫用）。重跑後在這裡記下結果。

2026-12-18（重跑 `/build-team` 的結果）：

- 第一次重跑：補上 12/15 之後新增的檔案（tour.js、tour.css 和幾支 qa/cdp 測試給 shell-expert；tools/ 的 4 個 Python 測試給 server-expert；zh27.mjs 給 copy-expert；`.gitignore`、`LICENSE`、`CREDITS.md` 改成共用）。「停止」按鈕畫在對話分頁每則回答旁邊（`app.js:3183`、`chat-side.js`），所以 stop1、stopdbg、extras 歸 shell-expert，map-expert 不變。
- 寫入後 `grep -l omitClaudeMd .claude/agents/*.md` 列出 map、note、shell、server、desktop 五位區域專家，copy-expert 和 `main.md` 沒有，和設計一致。
- 提案說 5 位區域專家「在上次建隊後被手改過」是誤報：建隊工具拿上次的規格用新範本重新產生來比對，08 改了區域專家的範本，所以對不上（bug 記在 10）。檔案內容沒有手改，覆蓋沒有遺失東西。
- 團隊檢查第一次 16 項過 15 項，沒過的是 rea MCP 載不到。原因是 Lumen 專案本來就停用了 rea（`~/.claude.json` 的 `disabledMcpServers`），檢查器卻要求主 agent 載得到它。使用者 2026-12-18 決定把 rea 從全域移除，主 agent 工具清單拿掉 `mcp__rea`（commit `d8a9bd7`），第二次重跑只重寫了 `main.md`（只差 `tools:` 那一行），`grep -c mcp__rea .claude/agents/main.md` 是 0，團隊檢查 15 項全過。
- 建隊 skill 裡「專家會自己讀 `CLAUDE.md`」是 08 之前的說法，改成由專案規則 hook 附上（commit `7775073`）。
- 新設定要重開 Lumen 的 Claude Code 才生效。

