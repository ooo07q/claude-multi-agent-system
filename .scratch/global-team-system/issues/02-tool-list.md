# 02: 完整工具清單，從這份清單產生主 agent 檔

**What to build:** 主 agent 需要的完整工具清單只維護一份，全域和專案的主 agent 檔都從它產生；主 agent 檔的 prompt 留空（ADR 0002）。檢查器加驗三件事：工具沒有漏列、jev-effort skill 叫得起來、被 jev-tools-filter 藏起來的工具能透過 ToolSearch 載入。同時查清楚 `tools` 能不能用 server 層級的寫法一次放行整個 MCP server。

**Blocked by:** 01（團隊檢查器，加上實測同名覆蓋）

**Status:** resolved

- [x] 工具清單只有一份來源，可以產生指定委派清單的主 agent 檔
- [x] 產生的主 agent 檔 prompt 為空
- [x] 檢查器驗證工具清單涵蓋檔案讀寫與搜尋、Bash、Skill、ToolSearch、網路工具、使用者在用的 MCP server
- [x] 檢查器驗證 jev-effort skill 叫得起來
- [x] 檢查器驗證被藏起來的工具能透過 ToolSearch 載入
- [x] MCP server 層級放行的結論記進 prototype 紀錄
- [x] 說明 Claude Code 新增工具時要改哪裡

## Comments

2026-12-14：完成。工具清單在 `tools/team-check/main-agent-tools.txt`，用 `src/generate-main.ts` 產生主 agent 檔（prompt 留空，`Agent(...)` 固定含 general-purpose、web-fetch）。檢查器新增 `--tools`、`--skill`，用法和「Claude Code 新增工具時要改哪裡」見 `tools/team-check/README.md`。

- server 層級放行成立：`mcp__<server>` 放行整個 server，也包含 jev-tools-filter hold 住的 rea。紀錄在 `prototypes/agent-allowlist/README.md` 第四輪。
- 這個版本的主 session 沒有 `WebFetch`，讀網頁要交給子 agent：`web-fetch` 專家專門做這件事，`general-purpose` 也能透過 ToolSearch 載入 `WebFetch`（已實測）。產生器預設把 `web-fetch` 加進 `Agent(...)`。2026-12-14 使用者決定保留，已補進 spec、ADR 0003 和第 03 張；費用實測見 prototype 紀錄第五輪。
- 限制：只有對話時才有的工具（`AskUserQuestion`、plan mode、`Artifact` 等）在 `-p` 看不到，檢查器驗不到，只會在 `NOTE` 列出來，要人工對照拼字。2026-12-14 已對照過一次互動 session 的工具清單，只有 `SendFeedback` 不在裡面。它的拼字取自 jev-tools-filter 的 `DEFER` 清單。easel 的 `mcp__easel` 寫法是否有效沒有驗證，所以另外列了確切名稱 `mcp__easel__chart`。
