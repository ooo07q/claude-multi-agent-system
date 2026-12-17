# 09: 08 之後的回顧改善：判定防呆、驗證關卡、安裝檢查、公開前清理

**What to build:** 08 結束後做 `/retro`，把建議 1–6 落實：判定程式不能再把沒拿到規則的專家算成通過，repo 要有 pre-commit 和 CI，`~/.claude` 裡的安裝要能自己檢查有沒有過期，e2e 的跑法寫下來；repo 公開前清掉會露出使用者資料的內容。

**Blocked by:** 08（token 成本的後續）

**Status:** resolved

## 背景

- 08 的 omit-claude-md 實驗出過一次誤判：hook 對 `reviewer-hooked` 一次都沒觸發（0/9），判定卻因為專家那一行本身有「# 專案規則」而算它通過。
- repo 沒有 pre-commit 也沒有 CI，`npm test` 以外的 Python 測試要自己記得跑。
- `global/` 是來源，`~/.claude/` 是複本；來源改了沒重裝，複本就默默過期。
- 使用者決定把 repo 公開，名稱帶 claude：`ooo07q/claude-multi-agent-system`。

## Comments

2026-12-18：完成。commit `9bfe695`（判定防呆、verify、pre-commit、CI）、`2371dd8`（CI 換 v5）、`46776c7`（install-status、e2e 先小後大、拿掉 issue 06 裡的使用者名稱）、`a9732be`（審查後的修正），加上這次結案的 commit。

- 判定：omit-claude-md 只認 hook 的辨識句「由 SubagentStart hook 附上」；跳過 CLAUDE.md、沒讀也沒拿到 hook 的 reviewer，標出違規也不算通過。e2e 每位專家記下有沒有從 hook 拿到規則，B 組跳過 CLAUDE.md 的專家缺規則、或 A 組有人拿到，整輪就失敗（`judgeHookReach`）。
- 關卡：`npm run verify`（型別檢查、TS 142 個測試、Python 31 個測試），pre-commit 和 GitHub Actions（macos-latest）都跑它。
- `install-status`：對照 `~/.claude` 裡 11 項安裝和 repo 的來源，印出 ok、stale、missing 和修正指令，只讀。使用者目前的 `~/.claude` 11 項全部 ok。
- 突變檢查：把 install-status 的 6 個判斷和 `judgeHookReach` 的判斷各自改成永遠通過，測試每次都會失敗。
- 實測（小規模，`--runs 1` 起跳）：
  - r7（review、research、deep）：檢查 A、B 都是 9/9，計費 input 199,022 → 165,954（−17%）。
  - r8（再加 parallel）：A、B 都是 15/15，計費 input −30%，每次 50.5 → 47 秒，呼叫數都是 10.3，hook B 5/5、A 0/5。
  - research 兩輪都是 B 的呼叫數比較多，所以補跑 r9（research 各 4 次），合併 r5–r9 各 12 次：檢查都是 12/12，呼叫數 7.83 對 8.00、秒數 46.7 對 47.1，計費 input 59,942 → 41,952（−30%）。差距在雜訊內。多出的呼叫來自主 agent 把專家派到背景，再自己 grep 核對。主 agent 只看得到專家的 description，兩組的 description 一樣，所以這和本票的改動無關（另開 10）。
- 審查（Standards、Spec 兩軸）採用：e2e 要確認 hook 有給到、壞掉的 `settings.json` 回報 stale 而不是當掉、測試和程式共用清單、測試結束一定清掉暫存資料夾、項目名稱打錯時測試直接失敗、issue 08 的回顧補上 commit。沒採用：CI 在 push 和 PR 各跑一次（`.github/workflows/verify.yml` 兩個都觸發，開 PR 的分支會跑兩次；根目錄 `README.md` 寫的是「每次 push」），目前沒有 PR 流程，影響小；`MAIN_DELEGATES` 照 `global/README.md` 的安裝指令寫死（用別的 delegates 裝的 `main.md` 會判 stale，說明已寫進 `--help`）；`Blocked by:` 沿用 01–08 的自由文字寫法，wayfinder 的 `Blocked by: NN, NN` 格式只用在有 `map.md` 的工作。
- 公開前清理：`06-lumen-pilot.md` 寫了 Claude Code 專案紀錄的資料夾名稱，裡面有使用者的 Mac 使用者名稱。之前的掃描只找 `/Users/…` 格式，所以漏掉。這次用 `git filter-repo --replace-text` 改寫整段歷史再 force push，所有 commit 的 SHA 都變了，issue 08 裡的 SHA 已經換成新的。改寫前的 repo 備份成 git bundle。

2026-12-18（結案後的補充）：

- 回顧第 7 項：使用者決定**不加**放行規則。安裝腳本改 `~/.claude/settings.json` 時照舊被 auto mode 擋下，每次由使用者用 `/permissions` 放行那一條指令；要不要重裝看 `install-status`。
- 公開前清理留下的兩件事：
  - 舊 commit `c7f33a2`（改寫前的 `main`）在 GitHub 上用完整 SHA 還打得開，裡面看得到使用者名稱。2026-12-18 force push 後查過仍然打得開。要等 GitHub 自己回收沒人引用的物件；想立刻清掉，要請 GitHub 支援刪除快取的 commit。
  - 改寫前的完整 repo 備份成 git bundle，放在當時 session 的暫存資料夾，裡面也有使用者名稱；重開機或暫存清理後就會消失，沒有複製到其他地方。

2026-12-18（審查裡三個判斷的理由）：

- **負面測試用手寫字串，不用原始紀錄**：當時的理由是「原始紀錄在暫存專案裡已經清掉」，這個理由沒查證，而且是錯的。暫存專案刪了，但 Claude Code 在 `~/.claude/projects/` 的對話紀錄還在（omit-claude-md 實驗約 350 份）。可以修，列進 10 的待做。
- **超出範圍但保留的改動**：都是實作時自己判斷的，使用者沒有個別同意過，2026-12-18 看過後沒有反對。根目錄 `README.md`：repo 公開需要說明頁。e2e 改用裝好的 hook：08 第 6 輪要量真實使用的情況，寫死專家名稱量不到。文件更新：程式改了文件要跟著改。`install-status` 的 npm 指令：只是方便的入口。
- **兩個寫法問題**：hook 辨識句放在實驗設定 `global-experts.ts`，不影響行為，但放在 `project-rules-hook.ts` 比較合適，列進 10 的待做。`judgeReviewKnowsRule` 用三個欄位的物件傳參數：只有一處呼叫，另外定義型別幫助不大，維持不改。

