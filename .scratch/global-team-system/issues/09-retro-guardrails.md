# 09: 08 之後的回顧改善：判定防呆、驗證關卡、安裝檢查、公開前清理

**What to build:** 08 結束後做 `/retro`，把建議 1–6 落實：判定程式不能再把沒拿到規則的專家算成通過，repo 要有 pre-commit 和 CI，`~/.claude` 裡的安裝要能自己檢查有沒有過期，e2e 的跑法寫下來；repo 公開前清掉會露出使用者資料的內容。

**Blocked by:** 08（token 成本的後續）

**Status:** claimed

## 背景

- 08 的 omit-claude-md 實驗出過一次誤判：hook 對 `reviewer-hooked` 一次都沒觸發（0/9），判定卻因為專家那一行本身有「# 專案規則」而算它通過。
- repo 沒有 pre-commit 也沒有 CI，`npm test` 以外的 Python 測試要自己記得跑。
- `global/` 是來源，`~/.claude/` 是複本；來源改了沒重裝，複本就默默過期。
- 使用者決定把 repo 公開，名稱帶 claude：`ooo07q/claude-multi-agent-system`。

## Comments
