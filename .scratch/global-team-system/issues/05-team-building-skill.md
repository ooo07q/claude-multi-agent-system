# 05: 建隊 skill

**What to build:** 全域層的建隊 skill。在專案叫用時，它讀專案結構，提出團隊：區域專家、必要時的能力型專家、標成共用的檔案、各專家負責的測試。使用者確認後才寫入專案主 agent 檔（用 02 的工具清單產生）和專家檔。再次叫用時，比對現有團隊提出調整，不重建。所有專家 description 合計要低於 Claude Code 的 15k token 警告線。

**Blocked by:** 03（全域層上線）

**Status:** resolved

- [x] 在測試專案叫用後，提出含範圍、檔案、測試、共用檔案的團隊提案
- [x] 使用者確認前不寫任何檔案
- [x] 產出的團隊通過團隊檢查器
- [x] 再次叫用時提出差異，而不是整隊重建
- [x] 專案規則留在專案 CLAUDE.md，不寫進專家檔

## Comments

2026-12-14：完成。

- skill 在 `global/skills/build-team/`（`/build-team`，只能由使用者叫用），用 symlink 裝到 `~/.claude/skills/build-team`。skill 決定團隊，寫成一份團隊規格（JSON）；檔案都由 `tools/team-check/src/team.ts` 產生（`team-cli.ts` 的 `show`、`plan`、`apply`、`check`）。用法見 `tools/team-check/README.md`「建隊」。
- **只寫 `.claude/`**：團隊段落（各專家的範圍、測試和共用檔案）寫在 `.claude/CLAUDE.md`，不寫專案根目錄的 `CLAUDE.md`。Claude Code 2.1.332 兩份都會載入成專案記憶。這樣第 06 張「只在 Lumen 的 `.claude/` 加檔案」也能成立。
- **專案規則進不了專家檔**：專家檔只從規格的範圍欄位產生，規格出現未知欄位（例如 `prompt`）會被拒絕。
- **再次叫用**：`.claude/team.json` 記錄上一版。提案會列出每位專家是不變、改了哪些欄位、新增還是移除，只寫有變的檔，只刪建隊自己產生的專家檔。檔案被手改過、會被覆蓋或刪除時，提案會先標出來。
- **15k 預算**：Claude Code 2.1.332 會把所有非內建 agent 的 `name: description` 加總，超過 15000 token 就警告。`plan` 用比實際偏高的估法，把專案團隊加上使用者層專家一起算。plugin 的 agent 沒有算進去。
- **驗證**：
  - `team.ts` 和安裝程式有單元測試，全套 91 個測試通過。
  - 端對端用 `node src/build-team-check.ts`：在暫時專案跑 `/build-team`，判定提案、確認前完全沒寫檔、寫入後通過團隊檢查器、主 agent 看得到共用檔案、加了 `mobile/` 後重跑提出差異。跑了兩次（審查修正前、修正後，後一次已引入全域去 AI 味規則），都是 5/5。
- `team-check` 新增 `--unlisted-probe`：團隊已經列了所有內建專家時，執行期間暫放一位沒列在清單上的探針專家，必須被擋。
- 審查後補上：共用檔案和專家的 `files` 重疊、區域專家之間 `files` 重疊、`delegates` 打錯字，這三種會被拒絕；專家和使用者層專家同名時會提示。
- 順帶處理（使用者 2026-12-14 要求）：全域 `~/.claude/CLAUDE.md` 被加了去 AI 味規則，分派規則改用 `tools/team-check/src/install-dispatch.ts` 安裝，只換 `team-dispatch` 標記之間的內容，標記壞掉時不寫檔。引入之後重跑 `dispatch`，Sonnet 30/30 通過。
- 已知限制：`check` 的 ToolSearch 那一項偶爾因為 Haiku 沒照指示搜尋而失敗，重跑就過（本次 1/4）。這是檢查器本身的問題，不是這張單子造成的。
