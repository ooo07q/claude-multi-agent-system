# 03: 全域層上線：全域主 agent 檔、agent 設定、三位通用專家

**What to build:** 在任何資料夾開 Claude Code，都以主 agent 身分啟動。沒有團隊的專案只能派寫作、研究、審查三位通用專家，以及 Explore、Plan、general-purpose、web-fetch（ADR 0003）。通用專家各有最小工具，不含委派，預設 Sonnet，不設 memory。這張會改使用者真正的全域設定：先備份，寫入前必須取得使用者確認。

**Blocked by:** 02（完整工具清單，從這份清單產生主 agent 檔）

**Status:** ready-for-agent

- [ ] 全域主 agent 檔由 02 的工具清單產生，委派清單是三位通用專家加 Explore、Plan、general-purpose、web-fetch
- [ ] 三位通用專家的定義檔各寫明範圍、最小工具、預設 model
- [ ] 使用者確認後，全域使用者設定的 `agent` 指向主 agent 檔的名稱，原設定已備份
- [ ] 檢查器驗證「沒有團隊的專案退回全域預設」
- [ ] 在一般資料夾開新 session，對話方式和原本一樣，jev 系列 hook 照常運作
