# 全域層放編排規則與通用專家，專案層放專案專家與專案規則

2026-12-10 使用者決定：

- **全域層**（`~/.claude/`）放主 agent 的委派與收結果規則，以及跨專案通用的專家（例如寫作、研究、審查）。
- **專案層**（專案資料夾的 `.claude/agents/` 與 `CLAUDE.md`）放只屬於該專案的專家，以及專案規則。專案規則寫在專案 `CLAUDE.md`，不寫進專家檔。
- 每個專家同時負責自己範圍內的實作與測試；跨範圍的審查與發布由主 agent 做。
- 先不用 plugin 打包，因為 plugin 專家會失去 `hooks`、`mcpServers`、`permissionMode`。

理由：Claude Code 在同名時讓專案層覆蓋全域層（`docs/research/multi-agent-foundations.md` §4.1）。把測試交給另一個專家，會在交接時流失 context（同上 §1.4）。

2026-12-14 使用者決定：每一份主 agent 檔（全域和專案）的委派清單，除了 general-purpose 以外，都固定包含內建的 `web-fetch`。主 session 沒有 `WebFetch`，讀網頁要交給子 agent。general-purpose 也能讀網頁，實測兩者答案品質相同，費用每次相差不到 $0.001（`prototypes/agent-allowlist/README.md` 第五輪）。保留 web-fetch，讓讀網頁有一位專門的專家。
