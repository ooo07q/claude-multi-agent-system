# 04: 全域分派規則和 model 規則

**What to build:** 全域 CLAUDE.md 寫入分派規則：依 context 和會改到的檔案決定要不要拆、預設派區域專家、委派四要素（目標、產出格式、可用工具、範圍邊界）、依難度決定人數、審查與發布由主 agent 做、共用檔案不平行改。同時寫入 ADR 0004 的 model 規則：model-auto-switch 建議派出去時，團隊有負責專家就派給他並帶上建議的 model，沒有才交給 general-purpose。

**Blocked by:** 03（全域層上線）

**Status:** ready-for-agent

- [ ] 全域 CLAUDE.md 含分派規則和 model 規則，不改動使用者既有內容
- [ ] 在有區域專家的測試專案，model-auto-switch 建議委派時，委派對象是負責的專家，且帶著建議的 model
- [ ] 團隊沒有合適專家時，委派給 general-purpose
- [ ] 有先後順序、共用 context 的測試任務，主 agent 不拆、自己做
