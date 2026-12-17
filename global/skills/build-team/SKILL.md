---
name: build-team
description: 建隊：讀這個專案，提出團隊（區域專家、能力型專家、共用檔案、各自的測試），使用者確認後寫入 .claude/。再次叫用時提出對現有團隊的調整。
disable-model-invocation: true
---

# 建隊

為目前的專案產生**團隊**：專案主 agent 檔（`.claude/agents/main.md`）、每位專家的定義檔、`.claude/team.json`（建隊紀錄），以及 `.claude/CLAUDE.md` 裡的團隊段落（主 agent 分派時從這裡看到範圍和共用檔案）。所有檔案都由 `team.ts` 從一份**團隊規格**產生，你只寫規格，不直接寫這些檔。建隊只在 `.claude/` 裡寫檔，專案自己的 `CLAUDE.md` 和程式碼不動。

```sh
node "${CLAUDE_SKILL_DIR}/team.ts" show .    # 現有團隊、專案的 agent 檔、全域主 agent 可派的專家
node "${CLAUDE_SKILL_DIR}/team.ts" plan . <<'EOF'
{ ...規格... }
EOF
node "${CLAUDE_SKILL_DIR}/team.ts" apply . <<'EOF'
{ ...規格... }
EOF
node "${CLAUDE_SKILL_DIR}/team.ts" check .   # 對寫好的團隊跑團隊檢查器（Haiku，約 5 分鐘，timeout 設 600000）
```

`plan` 從 stdin 讀規格，印出提案或差異，不寫檔；`apply` 同 `plan`，然後寫入。

## 步驟

### 1. 看現況

跑 `show`。有建隊紀錄就是**調整**：以紀錄裡的規格為起點，後面每一步都只改專案結構變了的地方，專家名稱沿用。沒有紀錄就是**新團隊**。

### 2. 讀專案

用 `git ls-files`、`ls` 看結構，讀專案的 `CLAUDE.md`、套件設定（`package.json`、`Cargo.toml` 之類）和測試設定，找出：

- **區域**：一塊可以單獨讀懂、單獨改的 context，通常是一個畫面區域、一個模組或一個資料夾。
- 每個區域的**測試**：測試檔的位置和跑法（指令）。
- **共用檔案**：兩個以上區域都會改到的檔案（共用型別、設定檔、套件清單、路由表）。
- 有沒有一份工作需要的 context 自成一塊、橫跨所有區域（例如全產品的介面口吻）。

完成條件：每個放原始碼或測試的資料夾都已經歸到一位專家、標成共用，或列為「不歸任何專家」並說明原因。

### 3. 寫規格

規則（全域分派規則見 `~/.claude/CLAUDE.md`）：

- 專家預設按區域設，一個區域一位。人數依實際的區域決定，沒有上限；太小、很少改的區域併進相鄰的區域。
- 只有 context 自成一塊、橫跨多個區域的工作，才設**能力型專家**。跨區域共用的能力（動畫規則、口吻規範）優先寫成 skill，放進相關專家的 `skills`。
- 每位專家負責自己範圍的實作和測試：`tests` 列出它要跑的測試檔或指令。
- 共用檔案放進 `shared`，不放進任何專家的 `files`；區域專家之間的 `files` 也不能重疊（能力型專家可以橫跨區域）。`plan` 會檢查這兩條。
- 工具只給完成範圍所需的最小一組。預設 `Read, Edit, Write, Bash`；唯讀的專家去掉 `Edit, Write`。不能有 `Agent`。
- model 預設 `sonnet`；寫稿或簡單的事用 `haiku`。
- `description` 是主 agent 決定派給誰時讀的一行：寫範圍（哪一塊、哪些資料夾），不寫做法。所有 agent 的 description 合計不能超過 15k token，`plan` 會檢查。
- `delegates` 放這個專案也要能派的其他專家。專案主 agent 檔會整份取代全域那份，所以 `show` 列出的全域專家沒放進來就派不到；預設全部放進來，除非使用者說不要。名稱要是內建專家或使用者層專家，`plan` 會擋下打錯的名字。`general-purpose`、`web-fetch` 固定都有，不用寫。
- 專案規則（口吻、技術選擇、禁止事項）留在專案的 `CLAUDE.md`，規格裡沒有放它們的欄位。區域專家設了 `omitClaudeMd: true`，開工時不自動載入 `CLAUDE.md`，改由專案規則 hook 附上專案的 `CLAUDE.md`、`CLAUDE.local.md`、`.claude/CLAUDE.md`、`.claude/rules` 和子資料夾的 `CLAUDE.md`（含 `@` 引入）；沒有 hook 時，專家檔裡有一行叫它自己讀。能力型專家照常載入 `CLAUDE.md`。

規格格式：

```json
{
  "experts": [
    {
      "name": "web-expert",
      "kind": "region",
      "description": "區域專家，負責 web/ 的介面元件與頁面。",
      "files": ["web/**"],
      "tests": ["web/**/*.test.tsx", "npm test -- web"],
      "tools": ["Read", "Edit", "Write", "Bash"],
      "model": "sonnet",
      "skills": []
    }
  ],
  "shared": ["shared/**", "package.json"],
  "delegates": ["writer", "researcher", "reviewer", "Explore", "Plan"]
}
```

`kind` 是 `region` 或 `capability`；`tools`、`model`、`skills` 可省略（用預設值）。

### 4. 跑 plan

用 `plan` 檢查規格。有錯誤就改規格再跑，直到它印出提案。

### 5. 提案，等使用者確認

把 `plan` 的輸出原樣給使用者，再補上：

- 每位專家為什麼這樣切；每個共用檔案是哪些區域都會碰到。
- 不歸任何專家的資料夾和原因。
- 調整時：哪些專案結構的改變造成這些差異。
- `注意：` 開頭的行要特別說明（會覆蓋或保留的檔案）。

然後請使用者確認或修改，並結束這一輪。在使用者明確說確認之前，不跑 `apply`，也不用其他方式寫任何檔案。使用者要求修改時，改規格、重跑 `plan`，再提案一次。

### 6. 寫入與檢查

使用者確認後，用最後一次提案的規格跑 `apply`，再跑 `check`。`check` 沒過時，把失敗的項目和原因告訴使用者，不要自己改產生出來的檔案。

最後告訴使用者：

- 新的主 agent 和團隊要等 Claude Code 重新啟動才生效：這個 session 裡的主 agent 派不到剛寫入的專家（`-p` 和互動模式都實測過）。對話不必重來：輸入 `/exit`，再在同一個資料夾執行 `claude -c`，就會接回這段對話並載入新團隊。這個資料夾開過別的 session 時，改用 `claude --resume` 從清單挑。
- 專家檔裡的 hook 要等使用者信任這個資料夾後才會執行。
- 寫入了哪些檔。這些檔由 `team.ts` 產生，要調整就再叫用一次建隊，不要手改。
