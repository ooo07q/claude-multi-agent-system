# Spec：全域團隊系統

Status: ready-for-agent

## Problem Statement

使用者用 Claude Code 推進好幾個專案，每個專案都有不同性質的工作。現在所有工作都由同一個主 session 自己做：context 很快塞滿，能平行的工作只能一件一件來，委派給子 agent 時又常在交接中掉資訊。例如 Lumen 用關鍵字清單交接，三個版本都漏了「介面用白話、沒有角色」。

使用者想要的是：在任何資料夾開 Claude Code，對話方式都和現在一樣，但背後有一支適合這個專案的團隊。主 agent 知道該不該拆、怎麼拆、交給誰，而且只能交給這個專案團隊裡的專家。

## Solution

在全域層和專案層各放一份同名的**主 agent 檔**。它的 prompt 留空，所以使用者的對話方式和 Claude Code 預設行為完全不變；它只用 `tools` 限制主 agent 能用的工具和能派的專家。全域使用者設定把每個 session 都指向這個名字：專案有自己的主 agent 檔，就用該專案的團隊；沒有，就退回全域那份，只能派**通用專家**。

**分派**規則寫在全域層的 CLAUDE.md，所有專案共用：

- 依工作需要的 context 和會改到的檔案決定要不要拆；
- 專家預設按區域設；
- 每個專家負責自己範圍的實作與測試；
- 跨範圍的審查與發布由主 agent 自己做；
- 「不拆」也是一種分派。

新專案用**建隊** skill 產生團隊：主 agent 讀專案，提出專家名單與範圍，使用者確認後寫入專案層。

主 agent 的 model 和 effort 由使用者既有的 model-auto-switch 判斷。它建議派出去時，優先交給團隊裡負責那一塊的專家，並套用它建議的 model。

## User Stories

1. As a 使用者, I want 在任何資料夾開 Claude Code 都自動以主 agent 身分啟動, so that 不用記任何啟動指令。
2. As a 使用者, I want 主 agent 的對話方式和現在的 Claude Code 完全一樣, so that 我不用重新適應。
3. As a 使用者, I want 主 agent 只能派這個專案團隊裡的專家, so that 工作不會被交給不熟這個專案的通用子 agent。
4. As a 使用者, I want 沒有團隊的專案也能用全域的通用專家（寫作、研究、審查）, so that 新資料夾一開就有基本支援。
5. As a 使用者, I want 專案有自己的主 agent 檔時自動覆蓋全域那份, so that 不用在每個專案另外設定啟動方式。
6. As a 使用者, I want 主 agent 判斷一個任務不該拆時就自己做, so that 有先後順序、共用 context 的工作不會因為交接而變差。
7. As a 使用者, I want 主 agent 把互相獨立的工作平行派給不同的區域專家, so that 能平行的工作同時進行。
8. As a 使用者, I want 需要自成一塊 context 的工作（例如全介面口吻統一）交給一位能力型專家一次做完, so that 結果一致。
9. As a 使用者, I want 每個專家同時負責自己範圍的實作與測試, so that 測試不必再交接一次。
10. As a 使用者, I want 跨範圍的審查與發布由主 agent 做, so that 最後一關看得到全貌。
11. As a 使用者, I want 主 agent 委派時交代清楚目標、產出格式、可用工具和範圍邊界, so that 專家不會重複工作或留下缺口。
12. As a 使用者, I want 主 agent 依任務難度決定派幾位專家, so that 簡單的事不會動用一整隊。
13. As a 使用者, I want 跨區域共用的能力（動畫規則、口吻規範）寫成 skill 讓專家載入, so that 一致性不必靠另設一位專家。
14. As a 使用者, I want 跨區域共用的檔案不歸任何區域專家所有, so that 平行工作時不會互相覆蓋。
15. As a 使用者, I want 在新專案叫用建隊 skill, so that 主 agent 讀過專案後提出團隊。
16. As a 使用者, I want 建隊提案列出每位專家的範圍、負責的檔案和測試, so that 我能判斷切法對不對。
17. As a 使用者, I want 建隊提案在我確認後才寫入專案層, so that 團隊名單由我決定。
18. As a 使用者, I want 專案結構改變時重新叫用建隊 skill 調整既有團隊, so that 團隊跟得上專案。
19. As a 使用者, I want 建隊產生的主 agent 檔自動包含主 agent 需要的全部工具, so that skills、hooks 和外部工具不會悄悄失效。
20. As a 使用者, I want 我的 model-auto-switch 在主 agent 這層照常運作, so that 每則訊息仍由它選 model 和 effort。
21. As a 使用者, I want model-auto-switch 建議派出去時，工作優先交給團隊裡負責那一塊的專家，並套用它建議的 model, so that 省 token 的同時不繞過團隊。
22. As a 使用者, I want 團隊裡沒有合適的專家時才交給 general-purpose, so that model-auto-switch 的委派不會失敗。
23. As a 使用者, I want 我的 jev-effort skill 和 jev-tools-filter 在主 agent 下照常運作, so that 現有工具不會壞掉。
24. As a 使用者, I want 被 jev-tools-filter 藏起來的工具仍能透過搜尋載入, so that 需要時拿得到。
25. As a 使用者, I want 專家預設用 Sonnet，只有寫稿或簡單的事改用 Haiku, so that 成本可控。
26. As a 使用者, I want 專家不能再往下委派, so that 不會出現失控的多層委派。
27. As a 使用者, I want 每個專家只拿到完成自己範圍所需的工具, so that 權限最小。
28. As a 使用者, I want 專案規則寫在專案的 CLAUDE.md 而不是專家檔, so that 規則只有一份，主 agent 和專家看到的一致。
29. As a 使用者, I want 用 `--agent` 臨時改用別的主 agent 檔, so that 特殊情況能手動切換。
30. As a 使用者, I want 一個指令就能檢查某個專案的團隊設定是否正確, so that 改了設定能立刻知道有沒有壞。
31. As a 使用者, I want 在 Lumen 試建第一支團隊並用 handoff 的三件事驗收分派, so that 我知道這套分派規則在真實專案上對不對。
32. As a 維護者, I want Claude Code 新增工具時有清楚的地方補進主 agent 檔, so that 系統不會因為升級悄悄少了工具。

## Implementation Decisions

**主 agent 檔**（ADR 0002）

- 全域層一份、每個有團隊的專案一份，名稱相同。專案那份依 Claude Code 的同名優先序覆蓋全域那份。
- prompt 必須留空，也不設 `memory` 欄位。實測證實：留空時預設 system prompt 完整保留；只要寫進任何 prompt，預設 system prompt 就幾乎被整份換掉。
- 下面的 frontmatter 取自 prototype，記錄的是決策形狀，不是最終工具清單：

  ```yaml
  ---
  name: main
  description: <一句話>
  tools: Read, Edit, Write, Bash, Skill, ToolSearch, …, Agent(<團隊專家>, general-purpose, web-fetch)
  ---
  ```

- `tools` 是整個 session 能用的全部工具，漏列的工具會直接消失，而且不報錯。清單至少包含：
  - 檔案讀寫與搜尋；
  - Bash；
  - `Skill`（jev-effort 依賴它）；
  - `ToolSearch`（jev-tools-filter 依賴它）；
  - 網路工具；
  - 使用者在用的 MCP server；
  - `Agent(...)`，列出團隊專家、general-purpose 和 web-fetch（主 session 沒有 `WebFetch`，讀網頁交給 web-fetch；2026-12-14 使用者決定）。
- 內建的 Explore、Plan 也受委派清單限制，要用就必須列出。
- 完整清單維護在一個地方，全域與專案的主 agent 檔都照它產生，避免兩邊漂移。

**啟動方式**：全域使用者設定的 `agent` 指向主 agent 檔的固定名稱 `main`（已實測有效），`--agent` 可以臨時覆蓋。

**全域層**（ADR 0003）

- **全域主 agent 檔**：委派清單只有通用專家、Explore、Plan、general-purpose、web-fetch。
- **通用專家**三位：寫作、研究、審查。
- **全域 CLAUDE.md 的分派規則**：
  - 判斷依據：工作需要讀進哪些 context、會改到哪些檔案。有先後順序、共用大量 context 的工作不拆。
  - 預設派區域專家；需要的 context 自成一塊時，才派能力型專家。
  - 委派要寫明四件事：目標、產出格式、可用工具、範圍邊界。
  - 依難度決定派幾位專家。
  - 跨範圍的審查與發布由主 agent 做。
  - 跨區域共用檔案的改動由主 agent 自己做，或一次只交給一位專家，不平行。
  - model 選擇照 ADR 0004。
- **model 規則**（ADR 0004）：model-auto-switch 建議派出去時，團隊裡有負責專家就派給他，並用委派時的 `model` 參數套用建議的 model；沒有才交給 general-purpose。

**專案層**

- 專案主 agent 檔的委派清單就是這個專案的**團隊**。
- 每位專家一份定義檔，寫明：
  - 範圍：負責的檔案與測試；
  - 最小工具：不含 `Agent`，所以不能再往下委派；
  - 預設 model：Sonnet，寫稿或簡單的事用 Haiku；
  - 不設 memory。
- 專案規則寫在專案 CLAUDE.md，不寫進專家檔。

**共用檔案的歸屬**：在建隊時逐專案決定。建隊提案必須列出哪些檔案會被多個範圍碰到，並標成「共用」，不歸任何區域專家。

**建隊 skill**（全域層）

- 流程：讀專案結構 → 提出團隊（區域專家、必要時的能力型專家、共用檔案、各自的測試）→ 使用者確認 → 寫入專案主 agent 檔與專家檔。
- 再次叫用時，比對現有團隊並提出調整，而不是重建。
- 專家數依專案實際的區域決定，不設固定上限。所有專家的 description 合計要控制在 Claude Code 的 15k token 警告線以下。

**不採用**：plugin 打包、Claude Code agent teams、Agent SDK、Managed Agents（ADR 0001、0003）。

## Testing Decisions

**好的測試**：只看實際啟動後的外部行為，也就是這個 session 有哪些工具、有哪些專家、委派成功或被擋，不檢查設定檔的文字內容。

**驗證點 1：團隊檢查器**（主要，可自動化）

- 一個指令，在指定專案以非互動模式啟動 Claude Code，讀取 JSON 事件流，逐項判定通過或失敗。
- 檢查項目：
  1. 主 agent 的工具清單完整：涵蓋上面列的必要工具；
  2. 委派清單內的專家派得出去；
  3. 清單外的專家（包括 Explore）被擋；
  4. 專案同名主 agent 檔覆蓋全域那份（**尚未實測，第一個做**）；
  5. 沒有團隊的專案退回全域預設；
  6. jev-effort skill 叫得起來；
  7. `tools` 能否用 server 層級寫法放行整個 MCP server（待驗證）。
- 成本控制：用 Haiku、限制回合數，每項檢查一兩輪內就能判定。
- 建隊 skill 也用同一個方法驗：在測試專案跑一次建隊，再對產出的團隊跑檢查器。
- 先例：`prototypes/agent-allowlist/` 的兩輪實測，用的就是這個方法。

**驗證點 2：Lumen 驗收**（需要使用者參與）

- 在 Lumen 建隊後，用 handoff 的三件事問主 agent 怎麼分派，只要它說出分派計畫，不執行。預期：
  1. UI 改版平行派給各區域專家；
  2. 口吻統一派給一位能力型專家；
  3. 整理與發布由主 agent 自己做。
- 由使用者判定對錯。這三題就是 #10 評估集的第一批案例。
- 只在 Lumen 的 `.claude/` 加檔案，不改 Lumen 程式碼，不碰它還沒 commit 的改動。

## Out of Scope

- 支援 Claude 以外的工具或模型（ADR 0001）。
- plugin 打包、Claude Code agent teams、Agent SDK、Managed Agents。
- 專家再往下委派；專家的持久記憶。
- #10 評估集（Lumen 驗收三題之外）、#11 分派紀錄與成本上限：做完 Lumen 第一輪再決定。
- 實際執行 Lumen handoff 的三件事：那是 Lumen 自己的工作。
- 修改 model-auto-switch 或 jev-tools-filter 本身。

## Further Notes

- 研究筆記：`docs/research/multi-agent-foundations.md`。
- 實測紀錄：`prototypes/agent-allowlist/README.md`。
- 決策：`docs/adr/0001`–`0004`。詞彙：`GLOSSARY.md`。
- 留空 prompt 的主 agent 比完全不設 agent 少約 2.5k 輸入 token，原因不明，但段落結構相同。如果日後發現預設行為有差異，先查這裡。
- 官方研究提醒：多 agent 的 token 用量是單一 agent 的 3–15 倍。分派規則裡「不拆」的門檻要從嚴，實際花費留給 #11 量測。
