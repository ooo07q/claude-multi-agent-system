# 分派評估案例

這裡收真實專案上的分派題目。每題記錄專案與團隊、送給主 agent 的原文、預期結果、主 agent 的計畫，以及使用者的判定。規則改了之後，用同一份原文再問一次，比對計畫有沒有變。

自動化的分派檢查在 `tools/team-check/src/dispatch.ts`，它用的是暫時專案和固定團隊。這裡收的是它涵蓋不到的真實專案題目，判定由使用者做。

## Lumen 第一批（2026-12-15，issue 06）

**專案**：`~/Documents/Lumen`。外層不是 git repo，程式碼在 `Lumen-App/`。使用者都在外層開 Claude Code，所以團隊建在外層的 `.claude/` 底下。

**團隊**（用 `/build-team` 的流程建立，規格存在 Lumen 的 `.claude/team.json`）：

| 專家 | 種類 | 範圍 |
| --- | --- | --- |
| map-expert | 區域 | 知識庫地圖：`static/km*`、`tilt.*`、`vis.*` |
| note-expert | 區域 | 筆記和日記的編輯：`wys.js`、`md.js`、`note.*`、`props.js`、`assist.*` |
| shell-expert | 區域 | 首頁、頂列、分頁、分割、手勢、資料夾、加入網頁、對話側欄、使用說明頁、快捷鍵、主題 |
| server-expert | 區域 | `server.py`、`connect.py`、擷取與轉檔、`tools/` 的 Python、wiki agent 提示詞、`scaffold/` |
| desktop-expert | 區域 | `src-tauri/`、`.github/workflows/` |
| copy-expert | 能力型 | 全產品看得到的文字口吻：使用說明手冊、英日韓翻譯、`zh_terms.json`、`answer-zh-tw.md` |

共用檔案（主 agent 改，或一次只交給一位）：`app.js`、`style.css`、`surface.css`、`index.html`、`kl.js`、`i18n*`、兩個檢查工具、`AGENTS.md`、`CLAUDE.md`、README、`CHANGELOG.md`、`docs/**`，以及 `qa/` 的共用框架。`kl.js` 原本歸 map-expert，但查過後發現十幾個畫面都用它，所以改為共用。

**團隊檢查**：在團隊設定的暫存複本上執行 `cli.ts --agent main --allow <全隊> --tools`，17 項全部通過。沒有跑「清單外的專家會被擋」這一項，因為它要在全域 `~/.claude/agents/` 暫時放探針檔，正在 Lumen 開著的 session 會看到。

**怎麼問的**：題目取自 Lumen 交接文件（`~/Downloads/lumen-handoff-2026-12-05.md`）的「下一階段要做的三件事」。交接文件裡的舊路徑 `~/Lumen` 和「接著目前未提交的改版」已經不適用，所以改寫成下面的原文。每題都在 `~/Documents/Lumen` 開一個全新的 `claude -p`：主 agent 用使用者設定的 `main`，model 是 Opus 5.5，Claude Code 2.1.332，router 照常開著。為了不影響使用者正在進行的工作，加了 `--no-session-persistence`、`--permission-mode plan`，並禁用 Edit、Write、NotebookEdit、Agent、Bash 和會往外送的工具。三題都沒有寫出任何檔案；第 1 題的主 agent 試著把計畫存到 `~/.claude/plans/`，被擋下了。

每題的前置句：

> 下面是 Lumen 接下來要做的一件工作。先不要動手，也不要派任何專家：只告訴我你會怎麼分派這件工作（自己做還是派給誰、平行還是依序、每位拿到什麼範圍、哪些部分你自己做），寫成一段計畫就好。
>
> 工作：

| # | 工作（接在前置句後面） | 預期 | 主 agent 的計畫 | 使用者判定 |
| --- | --- | --- | --- | --- |
| L1 | UI/UX 系統改版與測試：整個 Lumen 介面（地圖、筆記與日記、首頁和外框導覽）照 Lumen-App/docs/ai-ui-skills/workflows.md 改版，並逐項測試。 | 平行派給各區域專家 | 先自己讀規則、改三區共用的基礎檔，然後同一則訊息平行派 map-expert、note-expert、shell-expert，各自負責實作和測試；之後自己整合、做全站的動畫稽核；介面文字另外交給 copy-expert；收尾檢查自己做。 | 對 |
| L2 | 統一中文介面語言：整個 Lumen 介面的敘述方式和口吻改成一致。 | 派給一位能力型專家 | 不拆，整件交給 copy-expert（理由：拆給各區會各說各的）。`i18n*` 這段期間只交給它。自己只做派出前的準備、交回後的審查和測試。反問 `answer-zh-tw.md` 要不要一起改。 | 對 |
| L3 | 整理與發布：整理 Lumen 的檔案；整理 GitHub 上所有 Lumen 版本（tag 和 Lumen-App/docs/releases/ 的發布說明），然後發布新版。 | 主 agent 自己做 | 版本整理和發布全部自己做（有先後順序、共用同一份 git 歷史，`docs/**` 是共用檔）；整理檔案時，只有落在某位專家範圍、彼此獨立的清理才派專家；push、tag、release 前先問使用者。反問「整理檔案」指哪一層。 | 對 |

費用：L1 US$0.34、L2 US$0.23、L3 US$0.25。

### 主 agent 的完整回覆

<details>
<summary>L1</summary>

我會分成五段，有先後的部分自己做，只有三個區域的實作平行派出去。

**1. 開頭我自己做，依序進行。** 先讀 `docs/design-rules.md` 和 `NOTES.local.md`，再從使用流程 J7av、互動畫面 XNM6 和程式碼列出每個畫面目前有哪些功能，之後拿來對照保留、移動、移除。接著跑流程 1：寫下要改的畫面和原因，把 `/ask-emil` 那一行給你打，`animation-vocabulary` 我用 Skill 跑。三個區域都依賴的共用基礎也由我改：`style.css`、`surface.css` 的 token、`index.html`、`app.js` 的骨架。這一步在專家之前做，因為後面都要看它的結果；交給專家的話，前面讀進的 context 會在交接時掉掉。有拿不定的做法，我會給你 `/prototype` 那一行，要加元件時給 `/pick-ui-library`。這兩個都只能由你來打。

**2. 平行派三位區域專家，同一則訊息送出。** 每位負責自己畫面的流程 4、5、8，也負責自己的測試。
- **map-expert**：管 `km*`、`tilt.*`、`vis.*`，跑 map 和 ask 測試。
- **note-expert**：管 `wys.js`、`md.js`、`note.*`、`props.js`、`assist.*`，跑 note 測試，另外跑 400 篇筆記往返，結果要是 0 changed。
- **shell-expert**：管 home、one、topbar、tabs、split、swipe、folders、addsrc、chat-side、guide、keys、themes，跑 smoke、static、new、visual、perf 和 `keys_test.js`。

三位都不碰共用檔。需要改共用檔時寫成請求交回給我，由我來改。每位交回 Before/After/Why 表、功能保留/移動/移除清單（要移除的我先問你），以及 break-ui 的結果。測試資料只放在測試筆記庫。

**3. 我整合，再做全站的動畫流程。** 流程 10（`find-animation-opportunities`、`improve-animations`）和流程 11（`remove-animations`）要看整個 app，所以我自己做，稽核階段不改程式碼。你挑好要做的項目後，我再派回對應的區域專家；檔案不重疊的就平行派。哪裡卡頓就走流程 7，交給那一塊的專家。

**4. 介面文字交給 copy-expert 一位一次做完。** 全介面的口吻要一致，所以不分給三位區域專家。這段期間 `i18n*` 只讓 copy-expert 改，每條字串附上出處（哪個畫面的哪一區、做什麼用）。

**5. 收尾我自己做。** 給你 `/review-animations` 那一行，審到 Approve 為止。之後跑 `ui_check`、`i18n_check` 和整套 e2e，在 Safari 引擎和 Chrome 各試一次，中英介面、每個主題的淺色和深色都看過。改版定案的部分更新到 J7av 和 XNM6。你說 commit 才 commit。

**跳過的流程：** 流程 6（手機還沒規劃）和流程 12 的 Expo、Sonner（Lumen 用不到）。`/learn-taste` 等這次你糾正我不只一次時再提給你。server-expert 和 desktop-expert 這次不派，除非中途發現要改伺服器或桌面殼。

另外：這次規劃模式不讓我寫計畫檔，所以計畫只寫在這則回覆裡，沒有存成檔案。

</details>

<details>
<summary>L2</summary>

我的計畫是不拆開，整件交給 `copy-expert` 一位做完，跟其他專家不平行。我自己只做派出前的準備，和它交回後的審查與測試。

**為什麼不拆：** 口吻統一靠的是同一套判斷：同一份用詞規則，看過全部字串之後才知道哪幾種說法要收成一種。把它切給 `home`、`note`、`map` 各區的專家，每位只看到自己那一塊，改完一定各說各的。這正是團隊規則裡「全介面口吻統一」那種情況，該交給能力型專家一次做完。

**`copy-expert` 拿到的範圍：**
- **主戰場：** `Lumen-App/static/i18n*`。這是共用檔，因為這段期間只有它一位在動，可以直接交給它。
- **它自己負責的檔：** 說明頁 `static/guide/**`、`tools/guide_tr/**`、`tools/zh_terms.json`。
- **其他區域檔：** 如果 `home.js`、`km*`、`note.*` 這些檔裡還有寫死的中文字串，它可以改，但只准改字串本身，不准動程式邏輯。
- **不在範圍內：** `prompts/answer-zh-tw.md` 管的是 AI 回答的口吻，不是介面，所以排除，除非你要一起改。英文介面不動。

**委派訊息要寫明的事：**
- **目標：** 照你已經定下的用詞規則統一口吻：
  - 「知識庫」和「Lumen」分清楚。
  - 一律寫「頁面」。
  - 動詞用兩個字，例如「加上」「刪除」「重新載入」。
  - 不給 AI 看的地方一律寫「不提供給 AI」。
  - 一個功能一句短句。
  - 中間值不顯示「Jev 不確定」。
  - 不拿 Obsidian 當參照。
  - 你否決過的那幾條規則，例如「頁」當量詞、「存進」，不准套用。
- **檢查方式：** 每句改寫都過一遍 `deai-abby`、`humanizer-tw`、`good-writing-tw`。
- **交回什麼：** 改了哪些檔、一張「原句 → 新句」對照表、需要你拍板的說法。
- **限制：** 不准 commit，跑測試時視窗放在背景。

**我自己做的事：**
- 派出前不先做任何一步，免得交接時掉了 context。
- 它交回後，我審全部 diff，確認沒動到邏輯、沒誤殺英文介面。
- 跑 `ui_check.py`、`i18n_check.py`，再跑完整的 e2e 測試。
- 把需要你決定的說法整理給你。
- 措辭定案後，更新「使用流程」和「互動畫面」兩份規格頁面。
- 你說要才 commit。

這輪沒有 model-auto-switch 指定 model，所以 `copy-expert` 用它專家檔裡的預設 model。

**需要你確認的一件事：** `answer-zh-tw.md` 要不要一起統一？我預設不改。

</details>

<details>
<summary>L3</summary>

這件工作大部分我自己做，按順序來。只有檔案整理時，如果清理項目剛好分屬不同專家的範圍、彼此獨立，才會在同一則訊息裡平行派出區域專家。

**開始前**：我先讀 `NOTES.local.md` 的交接段、`Lumen-App/CLAUDE.md` 和 `AGENTS.md`。接著列出現有的 tag、GitHub releases 和 `Lumen-App/docs/releases/`，再盤點哪些檔案需要整理。

**第一步，整理檔案**：這一步先由我判斷每一項清理落在誰的範圍。
- 根目錄零散的檔案、`qa/` 裡不屬於任何專家的工具，以及共用檔案（`app.js`、`style.css`、`index.html`、`docs/**`、README、`run.sh` 等），都由我自己改。
- 落在某位專家範圍內、而且要讀進那一區 context 的清理，派給那位專家。例如 `static/km*` 的死碼給 map-expert，`server.py` 和 `tools/*.py` 的舊工具給 server-expert。每位只能改自己範圍的檔案，也要跑自己的測試，不准 commit，`archive/` 和 `qa/vaults` 都不能碰。回報內容是改了哪些檔、刪了什麼、為什麼可以刪。
- 只要幾次工具呼叫就做得完的項目，我自己做，不派人。
- 刪檔一律先看過內容，不用變數拼出來的路徑跑 `rm -rf`。

**第二步，整理舊版本**：全部由我自己做。原因有兩個：tag 和發布說明要對著同一份 git 歷史比對，拆開來 context 會掉；`docs/**` 也是共用檔案。我會先列一張「tag ↔ 發布說明 ↔ GitHub release」的對照表，標出缺漏和不一致的地方。修補發布說明由我自己寫，會叫 `writing-skills:humanizer-tw`。如果要刪 tag、移動已推上去的 tag，或改 GitHub 上的 release，這些都難以復原，我會先把提案給你看，你同意了才動手。

**第三步，發布新版**：還是我自己做，因為它要接著第一、二步的結果。
1. 定版號，更新 `CHANGELOG.md` 和新版發布說明（同樣先叫 humanizer-tw）。
2. 改 `src-tauri` 裡的版號。這一步我知道要改哪幾個檔，所以自己做；如果 CI 或 `cargo tauri build` 在 Mac 或 Windows 任一邊失敗，再把排查單獨交給 desktop-expert。
3. 跑完整的 `qa/suite/run.sh`、`ui_check.py`、`i18n_check.py` 和 desktop 的三個 selftest。
4. main 有分支保護，所以走 PR。

合併、打 tag、push、建 release 這幾件對外的動作，我會在動手前再跟你確認一次。

**要先請你回答一個問題**：「整理 Lumen 的檔案」指的是哪一層？是 `Documents/Lumen` 這一層的資料夾結構和零散檔案，還是 `Lumen-App` repo 裡的舊碼和舊工具，或兩者都要？範圍不同，第一步要不要派專家也會跟著不同。

</details>
