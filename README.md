# Claude 多 agent 團隊

給 Claude Code 用的多 agent 系統。你只跟主 agent 對話，主 agent 決定工作要自己做，還是交給專家，交給哪幾位。專家依專案組成團隊：每個專案有自己的區域專家（例如負責 `web/` 的 web-expert），另外還有所有專案共用的 writer、researcher、reviewer。

只支援 Claude Code（`docs/adr/0001-claude-only.md`）。

## 內容

- `global/`：裝到 `~/.claude/` 的檔案，包括分派規則、通用專家、hook 和建隊 skill `/build-team`。安裝和移除步驟見 `global/README.md`。
- `tools/team-check/`：檢查和實驗工具。團隊檢查器、分派規則的評估、建隊流程檢查，以及整套系統的端對端壓力測試 `e2e`。見 `tools/team-check/README.md`。
- `docs/adr/`：設計決定。`docs/research/`：研究和實測紀錄，例如委派的 token 成本（`token-cost.md`）。`docs/evals/`：分派評估案例。
- `GLOSSARY.md`：主 agent、專家、團隊、區域專家這些詞的定義。
- `.scratch/`：issue，一張票一個 markdown 檔（`docs/agents/issue-tracker.md`）。

## 開發

需要 macOS（唯讀 hook 用 `sandbox-exec`）和 Node 24。

```sh
cd tools/team-check && npm ci
npm run verify                        # 型別檢查、TS 測試、Python hook 測試
git config core.hooksPath .githooks   # 每次 commit 前自動跑 verify
```

GitHub Actions 在每次 push 跑同一個 `verify`。
