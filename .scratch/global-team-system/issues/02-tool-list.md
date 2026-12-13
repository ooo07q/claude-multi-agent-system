# 02: 完整工具清單，從這份清單產生主 agent 檔

**What to build:** 主 agent 需要的完整工具清單只維護一份，全域和專案的主 agent 檔都從它產生；主 agent 檔的 prompt 留空（ADR 0002）。檢查器加驗三件事：工具沒有漏列、jev-effort skill 叫得起來、被 jev-tools-filter 藏起來的工具能透過 ToolSearch 載入。同時查清楚 `tools` 能不能用 server 層級的寫法一次放行整個 MCP server。

**Blocked by:** 01（團隊檢查器，加上實測同名覆蓋）

**Status:** ready-for-agent

- [ ] 工具清單只有一份來源，可以產生指定委派清單的主 agent 檔
- [ ] 產生的主 agent 檔 prompt 為空
- [ ] 檢查器驗證工具清單涵蓋檔案讀寫與搜尋、Bash、Skill、ToolSearch、網路工具、使用者在用的 MCP server
- [ ] 檢查器驗證 jev-effort skill 叫得起來
- [ ] 檢查器驗證被藏起來的工具能透過 ToolSearch 載入
- [ ] MCP server 層級放行的結論記進 prototype 紀錄
- [ ] 說明 Claude Code 新增工具時要改哪裡
