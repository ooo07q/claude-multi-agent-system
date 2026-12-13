# 04: 全域分派規則和 model 規則

**What to build:** 全域 CLAUDE.md 寫入分派規則：依 context 和會改到的檔案決定要不要拆、預設派區域專家、委派四要素（目標、產出格式、可用工具、範圍邊界）、依難度決定人數、審查與發布由主 agent 做、共用檔案不平行改。同時寫入 ADR 0004 的 model 規則：model-auto-switch 建議派出去時，團隊有負責專家就派給他並帶上建議的 model，沒有才交給 general-purpose。

**Blocked by:** 03（全域層上線）

**Status:** resolved

- [x] 全域 CLAUDE.md 含分派規則和 model 規則，不改動使用者既有內容
- [x] 在有區域專家的測試專案，model-auto-switch 建議委派時，委派對象是負責的專家，且帶著建議的 model
- [x] 團隊沒有合適專家時，委派給 general-purpose
- [x] 有先後順序、共用 context 的測試任務，主 agent 不拆、自己做

## Comments

2026-12-14：完成。

- 規則來源在 `global/CLAUDE.md`，已裝成 `~/.claude/CLAUDE.md`（原本不存在，所以沒有既有內容被動到）。整段夾在 `team-dispatch:start` / `end` 註解之間，安裝、更新、移除方式見 `global/README.md`。
- model-auto-switch 的委派那一行寫死 `subagent_type general-purpose`。規則明寫：那一行決定要不要派出去和 model、effort，交給誰照分派規則決定。
- 驗證工具：`tools/team-check/src/dispatch.ts`。建暫時的測試專案（`web-expert`、`api-expert`），用專案 hook 注入 router 原文的委派建議（建議 haiku），跑三個情境。判定只看主 agent 自己的工具呼叫（專家的事件會被排除）；「自己做」必須真的寫了檔才算通過。執行前會確認已安裝的 `~/.claude/CLAUDE.md` 和 `global/CLAUDE.md` 一致。單元測試在 `test/dispatch.test.ts`。
- 結果：
  - **沒有規則時（基準）**：有負責專家的情境 2/2 都派給 general-purpose。router 那一行確實會贏，這條規則是必要的。
  - **第一版規則**：9 次裡失敗 2 次。一次是沒專家負責時主 agent 自己做（「幾次工具呼叫就自己做」蓋過了 router），一次是先後順序的任務自己讀完 `api/` 後把 `web/` 交給 web-expert。調整文字後：
  - **Sonnet 主 session**：9/9 通過；**Opus 主 session**（和平常一樣）：6/6 通過。
- 審查後補強：「自己做」改成必須真的寫檔才算通過，執行前確認安裝版和來源一致。補強後 Sonnet 再跑 9/9 通過。
- 沒驗的：委派時有沒有帶 `effort`（Agent 工具接受這個參數，規則有要求，但判定只檢查 model）；router 帶「保存對話檔」的那種委派寫法（route.py 另一個分支）；router 說要派、但任務有先後順序時誰優先（規則讓 router 決定要不要派，router 本身會判斷 needs_this_session）；平行派多位區域專家、能力型專家、共用檔案不平行改（不在本票驗收項，留給 06 Lumen 驗收）。規則文字是對著這三題調出來的，樣本小。
