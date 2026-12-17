# 10: 主 agent 把需要結果的委派派到背景，多花呼叫

**What to build:** 使用者在等專家的結果時，主 agent 應該同步等它交回，不要先回「還沒有結果」再自己重查一次。

**Blocked by:** 無

**Status:** needs-triage

## 發現（2026-12-18，09 的 e2e）

- e2e 434 個暫時專案的主 agent 紀錄裡，第一次委派沒有指定 `run_in_background: false`（Claude Code 預設派到背景）的比例：A 組 87/206、B 組 103/204，兩組差不多。
- 派到背景的那幾次，主 agent 先回一句「researcher 還在跑，還沒有結果」，等專家交回後又自己用 grep 核對一次，research 情境因此多 2 次呼叫、約多 5 秒。
- 可能的改法：在全域分派規則（`global/CLAUDE.md`）加一句「回答要用到專家的結果時，同步等它交回」。改了要用 `dispatch.ts` 和 e2e 量，確認呼叫數下降、其他檢查沒有變差，再安裝到 `~/.claude/CLAUDE.md`（改全域設定，需要使用者同意）。
