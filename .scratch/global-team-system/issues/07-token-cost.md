# 07: 委派的 token 成本：量測與在品質不掉的前提下降低

**What to build:** 先把系統每一步的 token 消耗量出來，找出能省、但輸出品質不掉的地方，再用實驗驗證最主要的那一項：寫程式的專家不讀全域 CLAUDE.md。

**Blocked by:** 05（建隊 skill）

**Status:** resolved

## 背景

- 使用者在全域 `~/.claude/CLAUDE.md` 加了去 AI 味規則，裡面用 `@` 引入整份 humanizer-tw 的 SKILL.md，估計 7–9k token。全域 CLAUDE.md 本身（分派規則）約 1.2–1.5k。來源和安裝方式見 `global/README.md`、`tools/team-check/src/install-dispatch.ts`。
- 子 agent 也會載入全域 CLAUDE.md，已實測確認。所以每派一位專家，它都會多讀這一萬 token 左右。
- 寫程式的區域專家、reviewer、researcher 的回報只交給主 agent，主 agent 轉述給使用者時才照寫作規則寫，所以它們應該用不到寫作規則。writer 和口吻類的能力型專家用得到。
- Claude Code 2.1.332 的 agent frontmatter 有 `omitClaudeMd: true`：當子 agent 時不載入使用者、專案、local 的 CLAUDE.md。副作用是專案 CLAUDE.md 也到不了專家手上，但 ADR 0003 要求專家照專案規則做。預想的解法是專家檔加一行「開始前先讀 `CLAUDE.md` 和 `.claude/CLAUDE.md`」。
- 使用者決定：目前的 token 成本先維持現狀，這張單子做完、有數據之後再決定要不要改。不要自行修改全域設定。

## 要做的事

### 1. 逐步分析系統的運作和 token 消耗

從使用者送出訊息到拿到回覆，把每一步列出來，每步寫明讀進哪些內容、大約多少 token、會不會命中 prompt cache。至少包括：

- 主 agent：系統 prompt、工具定義（含 deferred 工具清單）、skill 清單、agent 清單（專家 description）、全域和專案 CLAUDE.md、引入的 humanizer-tw、每一回合的對話累積。
- 派出一位專家：專家的系統 prompt、它的工具、CLAUDE.md、委派訊息、它自己的回合、回報交回主 agent 後占用主 agent 的 context。
- 平行派多位專家時的總量。
- team-check、dispatch 基準、build-team-check 這些檢查器的 `claude -p` 執行。

每一項標出：能不能省、怎麼省、對輸出品質的影響、要不要先驗證。只列有數據或有實驗支持的結論，估算要註明是估算。

### 2. 實驗：寫程式的專家不讀全域 CLAUDE.md

做 A／B 兩組，各跑至少 3 次：

- A：專家檔照現在的樣子。
- B：專家檔加 `omitClaudeMd: true`，內文加「開始前先讀 `CLAUDE.md` 和 `.claude/CLAUDE.md`」。

測兩件事：

1. **專家改程式時有沒有照專案規則做。** 在暫時專案的 CLAUDE.md 放一條只有讀了才會知道、而且能用程式判定的規則（例如「每個新匯出的函式上面加一行 `// owner: web`」），委派訊息裡不提這條規則。要檢查主 agent 的委派訊息有沒有把規則轉述進去，有的話那一次不算數，或改成直接指定委派訊息。
2. **token 有沒有真的下降。** 子 agent 的對話紀錄在 `~/.claude/projects/<專案路徑>/<session id>/subagents/agent-*.jsonl`，每則 assistant 訊息的 `message.usage` 有 `input_tokens`、`cache_creation_input_tokens`、`cache_read_input_tokens`、`output_tokens`。第一則訊息的三個 input 加總，就是專家開工時讀進的量。（之前用 stream-json 量不到，因為子 agent 非同步執行，串流裡沒有它的 usage。）

可以沿用 `tools/team-check/src/build-team-check.ts` 建暫時專案、跑 `claude -p` 的寫法。

注意：先確認 `omitClaudeMd` 對使用者自訂的專家檔真的有效，以及 A 組專家第一則訊息的量確實包含 humanizer-tw。這個 session 裡看到一筆子 agent 第一則訊息只有約 7.4k token，可能是內建專家本來就不讀 CLAUDE.md，要查清楚再比較。

## 驗收

- [x] 一份逐步分析，放在 `docs/research/`，每一步有讀進的內容、token 量（實測或註明估算）、能不能省、對品質的影響
- [x] A／B 實驗各至少 3 次，記錄每次的規則遵守結果和專家開工時的 token 量
- [x] B 組的專案規則遵守率不低於 A 組
- [x] B 組專家開工時的 token 量明顯低於 A 組，附實際數字
- [x] 依結果提出建議（要不要讓建隊自動為寫程式的專家加上這兩樣，還有分析裡其他可省的地方），交給使用者決定，不直接改全域設定或建隊

## Comments

2026-12-15：完成。分析在 `docs/research/token-cost.md`，實驗腳本 `tools/team-check/src/omit-claude-md.ts`。

- `omitClaudeMd` 對自訂專家有效：2.1.332 會解析使用者和專案 agent 檔的這個欄位，探針也證實 B 組 context 裡沒有 humanizer-tw。之前看到的約 7.4k 符合 Explore、Plan 這類內建就不讀 CLAUDE.md 的專家（現在實測 7.8k、7.9k）。
- 兩輪，每組各 3 次任務＋1 次探針，任務全部有效（第一輪 A 組探針被派成背景執行，沒拿到答案，腳本改從專家對話紀錄讀，第二輪兩組都有）：規則遵守 A 6/6、B 6/6；專家開工量 A 15,031–15,048、B 4,493–4,509；小任務 input 總量 B 比 A 少 59%（第一輪）和 68%（第二輪）。B 組 7 次任務（含一次試跑）的專家都自己用 Bash `cat` 了 `CLAUDE.md .claude/CLAUDE.md`（從對話紀錄查證）。
- 主 agent 開工約 24k（實測），其中 humanizer-tw 8.8k、skill 清單 10k（`/context` 估算）。
- 建議都還沒動，交給使用者決定：建隊為寫程式的專家自動加這兩樣；全域 reviewer、researcher 也加；主 agent 的 humanizer-tw 先不動；停用用不到的 skill；`dispatch.ts` 平常用 `--only`。
- 沒驗：專案 CLAUDE.md 有 `@` 引入或子資料夾 CLAUDE.md 時，B 組專家自己讀會不會漏；規則多、檔案長時的遵守率。


2026-12-16：補驗上次「沒驗」的項目（`omit-claude-md.ts --layout`，詳見 `docs/research/token-cost.md` 4.1、5 節）。

- 規則放在 `@` 引入的檔、`web/CLAUDE.md`、約 40 條規則的長 CLAUDE.md 中間：A、B 組都是 3/3。B 組開工量都約 4.5k。
- 設了 `omitClaudeMd` 的專家用 Read 打開子資料夾的檔時，Claude Code 仍會附上那個資料夾的 CLAUDE.md；用 Bash `cat` 打開就不會。子資料夾那組有 2 次是這樣才補上規則。建議 1 的那一行要加「也讀要改的資料夾裡的 CLAUDE.md」。
- 檢查器現況：`dispatch.ts --runs 1` 10 個 session 合計 1.84M input，照預設 30 個 session 約 5.5M（之前估的 2.5M 偏低）；`build-team-check.ts` 一次 1.69M。

2026-12-17：第二輪實測（`docs/research/token-cost.md` 第 7 節）。

- `cli.ts` 的探測改成 `--max-turns 1`（已改）：build-team 5 步、`cli.ts --tools --skill` 5 項全過；`build-team-check.ts` 一次 1.69M → 1.12M input。
- `dispatch.ts` 加 `--omit-claude-md`（預設關）：9/10，失敗的第 10 題再各跑 3 次，原樣和開啟都 3/3；專家合計 input 少 37%，全部少 18%。

2026-12-17（第三輪，`docs/research/token-cost.md` 第 8 節）：

- 重構：B 組那一行移進 `team.ts`（`READ_PROJECT_RULES`、`renderExpertFile` 的 `omitClaudeMd` 選項，預設關，建隊產生的檔不變）；實驗結果拆成任務、探針兩種型別。
- `dispatch.ts --stop-early`、`build-team-check.ts --reuse-skill-check`（都預設關）：dispatch 那 5 題少 60%，build-team-check 從最初 1.69M 降到 0.72M。
- 建議 2 實測：reviewer、researcher 都 3/3 對 3/3，整件任務少 48%、60%。
- 建議 3 實測：要用時才載入 humanizer-tw 反而多 71%；完全拿掉少 36%，品質要使用者盲評。
- 建議 4 實測：skill 只列名字只省約 0.4k，pptx skill 不再被用到。不建議。

