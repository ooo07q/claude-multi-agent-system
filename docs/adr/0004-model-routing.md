# 主 agent 用 model-auto-switch 選 model，委派時優先交給團隊專家

2026-12-13 使用者決定：

- 主 agent 這層沿用使用者全域的 model-auto-switch hook（`~/.claude/skills/model-auto-switch`），由它判斷每則訊息該用哪個 model 和 effort。
- 全域規則加一條：model-auto-switch 建議派出去時，如果團隊裡有負責這塊的專家，就派給那位專家，並用委派時的 `model` 參數套用它建議的 model。只有團隊裡沒有合適的專家時，才交給 general-purpose。
- 專家檔裡的 `model` 只當預設值。委派時傳入的 `model` 優先於定義檔（`docs/research/multi-agent-foundations.md` §4.2）。

後果：主 agent 檔的 `tools` 必須包含 `Skill`（jev-effort skill 用它調整 effort）和 `Agent(general-purpose, …)`。model-auto-switch 只在使用者送出訊息時觸發，所以管不到專家內部的 model 選擇。
