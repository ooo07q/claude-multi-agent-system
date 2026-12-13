# 01: 團隊檢查器，加上實測同名覆蓋

**What to build:** 一個指令，對指定的測試專案以非互動模式啟動 Claude Code（Haiku、限制回合數），讀取 JSON 事件流，逐項列出通過或失敗。第一批檢查項目：委派清單內的專家派得出去、清單外的專家（包括 Explore）被擋、專案的同名主 agent 檔覆蓋全域那份。同名覆蓋如果不成立，要立刻回報，因為第 03、05 張的設計建立在它上面。先例：`prototypes/agent-allowlist/`。見 spec「Testing Decisions」。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 一個指令就能對指定專案跑檢查，輸出每項的通過或失敗
- [x] 檢查「委派清單內的專家派得出去」
- [x] 檢查「清單外的專家（包括 Explore）被擋」
- [x] 實測並檢查「專案同名主 agent 檔覆蓋全域那份」，結果記進 prototype 紀錄；測試期間不得讓使用者真正的全域設定停留在測試狀態，測完逐 byte 還原
- [x] 每項檢查在兩輪內完成，只用 Haiku

## Comments

2026-12-13：完成。指令在 `tools/team-check/`，用法見它的 README。同名覆蓋實測成立：專案的主 agent 檔整份取代全域那份；沒有專案檔時退回全域那份。紀錄在 `prototypes/agent-allowlist/README.md` 第三輪。第 03、05 張可照原案進行。

實測另外發現：`CLAUDE_CODE_SUBAGENT_MODEL` 蓋不過專家檔的 `model`，委派時的 `model` 參數才蓋得過。這和 ADR 0004 的做法一致。
