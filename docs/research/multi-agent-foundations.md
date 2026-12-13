# Multi-agent 系統基礎研究：給「全域可用的 Claude Code orchestrator + 專家團隊」

> 研究日期：2026-12-05。所有來源均於當日抓取。
> 引用格式：`[S#, 章節]`，S# 對應下方來源表。凡標記 **【推論】** 的段落為本文作者的推論，非來源原文。

## 0. 來源表與抓取狀態

| ID | URL | 狀態 |
| --- | --- | --- |
| S1 | https://claude.com/resources/articles/building-multi-agent-systems-when-and-how-to-use-them | 成功 |
| S2 | https://claude.com/resources/guides/building-effective-ai-agents/common-architecture-patterns | 成功 |
| S3 | https://www.anthropic.com/research/multi-agent-research-system | 成功 |
| S4 | https://platform.claude.com/docs/en/managed-agents/multiagent-orchestration | 成功（頁面 metadata：`status: beta`） |
| S5 | https://platform.claude.com/docs/en/managed-agents/multi-agent | **未取得獨立內容**：此 URL 回傳的內容與 S4 逐位元組相同（`cmp` 比對一致），frontmatter 的 `url` 指向 `multiagent-orchestration`。因此本文把 S5 視為 S4 的別名，沒有另外的資訊。 |
| S6 | https://code.claude.com/docs/en/agents（"Run agents in parallel"） | 成功 |
| S7 | https://code.claude.com/docs/en/agent-teams.md | 成功 |
| S8 | https://code.claude.com/docs/en/sub-agents（"Create custom subagents"） | 成功 |
| S9 | https://code.claude.com/docs/en/agent-sdk/subagents（"Subagents in the SDK"） | 成功 |
| S10 | https://platform.claude.com/cookbook/patterns-agents-async-multi-agent-orchestration | 成功（notebook 為主，文字說明較少） |
| S11 | https://platform.claude.com/cookbook/claude-agent-sdk-01-the-chief-of-staff-agent | 成功 |

---

## 1. 何時值得用 multi-agent，何時不該

### 1.1 官方預設立場：先從單一 agent 開始
- 「A well-designed single agent with appropriate tools can accomplish far more than many developers expect.」每多一個 agent 就多一個故障點、一套要維護的 prompt、一個意外行為的來源。[S1, "The case for starting with a single agent"]
- Anthropic 觀察到有團隊花了好幾個月建構複雜的 multi-agent 架構，最後發現改善單一 agent 的 prompt 就能達到同樣結果。[S1, 引言]
- 結論：「Start with the simplest approach that works, and add complexity only when evidence supports it.」[S1, "Choosing between single-agent and multi-agent systems"]；S2 也有相同的「Start simple, scale intelligently」原則 [S2, "Agent design best practices"]。
- Claude Code 文件也說，組 agent team 之前先看較輕量的選項（subagents、cross-session messaging）是否就夠用。[S7, 開頭]

### 1.2 Multi-agent 確實勝出的三種情況
S1 指出三種情況下，多 agent 會穩定勝過單 agent；除此之外，協調成本通常大於收益 [S1, 引言 / "A decision framework"]：
1. **Context pollution**：子任務產生大量（>1000 tokens）但與主任務無關的內容，且子任務定義清楚、知道要抽取什麼。[S1, "Context protection"]
2. **可平行化**：在大的資訊空間中搜尋。主要好處是**周延（thoroughness），不是速度**；總執行時間往往比單 agent 更長。[S1, "Parallelization"]
3. **Specialization**：工具太多（常見門檻 20+）、跨領域工具造成混淆、新增工具會拖累既有任務；或者行為模式互相衝突（例如同理心客服 vs. 嚴格 code review）。[S1, "Specialization"]

「已經不適合單 agent」的具體訊號：接近 context 上限、15–20+ 個工具、子任務可自然拆成獨立片段。但 S1 也提醒：compaction 正在降低 context 上限帶來的限制；工具很多時可以先試 Tool Search Tool（「can reduce token usage by up to 85%」）。這些門檻會隨模型進步而改變。[S1, "Outgrowing single-agent architectures"]

S2 補充：在跳到 multi-agent 之前，先考慮「single agent with specialized Skills」是否就夠。[S2, "4. Do you need deep domain expertise?" / "Single-agent systems"]

### 1.3 成本與 token 用量（各來源數字不同，照原文並列）
| 數字 | 來源 |
| --- | --- |
| 同等任務下，multi-agent 通常比 single-agent 多用 **3–10 倍** token（成因：context 重複、協調訊息、交接時的摘要） | [S1, "The case for starting with a single agent" 與 "Parallelization"] |
| Multi-agent 大約比單 agent 多用 **10–15 倍** token | [S2, "3. What are your resource constraints?"] |
| Agent 約為 chat 的 **4 倍** token，multi-agent 約為 chat 的 **15 倍** | [S3, "Benefits of a multi-agent system"] |
| 在 BrowseComp 上，token 用量本身就解釋了 80% 的表現差異；token 用量、tool call 數、模型選擇三者合計解釋 95% | [S3, 同上] |
| Opus 4 lead + Sonnet 4 subagents，在內部 research eval 上比單一 Opus 4 高 **90.2%** | [S3, 同上]；S2 引用同一數字 [S2, "Multi-agent systems"] |
| Agent teams 的 token 用量隨活躍 teammate 數量線性增加；例行任務用單一 session 較划算 | [S7, "Token usage" / "Choose an appropriate team size"] |
| Subagent 的 request 計入與主對話相同的 usage limits | [S8, 開頭] |
| Managed Agents：「every agent in a run uses tokens」，應只對需要的任務啟動 run；可設 session budget | [S4, "Tell the agent when to use a run" / "Turn on dynamic workflows"] |

S3 的經濟結論：multi-agent「require tasks where the value of the task is high enough to pay for the increased performance」。[S3, "Benefits of a multi-agent system"]

### 1.4 官方明確說「不要拆」的情況
- **以問題類型拆分（problem-centric）通常適得其反**：例如一個 agent 寫功能、一個寫測試、一個 review。每次交接都會流失 context，變成「telephone game」。在一個依軟體開發角色（planner、implementer、tester、reviewer）拆分的實驗中，subagents 花在協調上的 token 比花在實際工作上的還多。[S1, "Decomposing work"]
- **以 context 拆分（context-centric）通常有效**：負責某個功能的 agent 也應該負責它的測試。好的邊界包括：獨立的研究路徑、介面乾淨的獨立元件、blackbox 驗證。壞的邊界包括：同一工作的連續階段、緊密耦合的元件、需要共享狀態的工作。[S1, "Decomposing work"]
- 需要所有 agent 共享同一份 context 或彼此依賴很多的領域，目前不適合 multi-agent；「most coding tasks involve fewer truly parallelizable tasks than research」，而且 LLM agent 還不擅長即時協調與委派。[S3, "Benefits of a multi-agent system"]
- Claude Code 的建議：任務需要頻繁來回、多個階段共享大量 context（規劃、實作、測試）、只是快速修改，或在意延遲時，留在 **main conversation**。[S8, "Choose between subagents and main conversation"]
- 想要可重用的 prompt 或 workflow、但希望在主對話 context 中執行時，考慮用 Skills 而不是 subagent。[S8, 同上]

### 1.5 失敗模式
- 早期 research agent 對簡單查詢產生 50 個 subagent、無止盡地搜尋不存在的來源、用過多的更新互相干擾。[S3, "Prompt engineering and evaluations for research agents"]
- 委派指示太模糊時，subagent 會重複彼此的工作或留下缺口。[S3, 同上]
- Verification subagent 最大的失敗模式是只跑一兩個測試就宣告通過。[S1, "The verification subagent pattern"]
- 錯誤會累積（errors compound）；小改動可能引發連鎖的大幅行為改變；有 emergent behavior。[S3, "Production reliability and engineering challenges"]
- 同步執行造成瓶頸：lead 無法引導 subagent，subagent 之間也無法協調。[S3, 同上]
- Agent teams：teammate 可能遇到錯誤就提早停下；lead 也可能在任務沒完成前就宣布結束；task 狀態可能延遲更新；lead 有時會自己動手做，而不是等 teammates。[S7, "Troubleshooting" / "Limitations" / "Wait for teammates to finish"]
- Specialization 會帶來 routing 複雜度，路由錯誤就會產出差的結果。[S1, "Specialization"]

---

## 2. 架構模式

### 2.1 S2 的分類
- **Single-agent**：perceive → decide → act 的迴圈，適合路徑不明確的開放式問題。[S2, "Single-agent systems"]
- **Hierarchical / supervisory（集中式）**：supervisor 分析請求、路由給專家，再整合結果。subagent 被當成 tools 使用；subagent 也可以有自己的 subagent。變體包括 full orchestration、routing-focused、hybrid。主要挑戰是 orchestrator 的 context 變得過於複雜。[S2, "Hierarchical/supervisory systems"]
- **Collaborative（去中心化，swarm/federated）**：peer-to-peer，包括 group chat、event-driven、blackboard 等形式。挑戰在於通訊複雜度與 emergent behavior 難以預測。[S2, "Collaborative systems"]
- **Agentic workflows**：sequential（固定路徑、可稽核）、parallel（fan-out/fan-in、voting）、evaluator-optimizer（生成者與評估者迭代）。[S2, "Sequential workflows" / "Parallel workflows" / "Evaluator-optimizer"]
- **Emerging**：dynamic agent generation（S2 稱「no production systems currently implement true dynamic creation」）、network/peer-to-peer。[S2, "Emerging patterns"]
- **Hybrid**：hierarchical + parallel、sequential + dynamic routing、single agent + multi-agent escalation。[S2, "Hybrid architecture strategies"]
- 選擇框架：控制需求中等（客服、內容、資料分析）→ 考慮 hierarchical multi-agent；控制需求高 → 用 single agent 或 sequential。[S2, "1. What level of control do you need?"]

### 2.2 S1 / S3 的 orchestrator-subagent（orchestrator-worker）
- S1 聚焦於 orchestrator-subagent：「a hierarchical model where a lead agent spawns and manages specialized subagents」，並稱它是新手團隊的好起點。[S1, 引言]
- S3 的 Research 系統採用 orchestrator-worker 模式：lead agent 規劃後平行產生 subagents，subagents 扮演「intelligent filters」，把結果回傳給 lead 整合；另外有 CitationAgent 處理引用。[S3, "Architecture overview for Research"]
- **Verification subagent** 是 S1 認為跨領域都穩定有效的模式；但 S1 也指出，能力較強的 orchestrator（如 Opus 4.5）越來越能直接評估 subagent 的工作。[S1, "The verification subagent pattern"]

### 2.3 哪個最符合「一個主 agent 管理多個專家」
- 原文最直接對應的是 S2 的 **hierarchical/supervisory**（「senior agents manage subagents」、行銷總監 agent 的例子）[S2, "Hierarchical/supervisory systems"]，以及 S1 的 **orchestrator-subagent** 加上 routing 範例（orchestrator 透過 `delegate_to_crm` 等工具分派給 CRM、Marketing、Messaging 專家）。[S1, "Specialization"]
- **【推論】** 使用者描述的「我只和主 agent 對話，主 agent 管一組專家」屬於 hierarchical 的 full orchestration 變體（supervisor 掌握所有使用者互動）。但 S1 的告誡同樣適用：專家應依 *context 邊界* 劃分，而不是依「職務」劃分；planner、implementer、tester、reviewer 這種角色式團隊，正是 S1 實驗中失敗的例子。

---

## 3. 四種實作選項比較表

| 面向 | Claude Code subagents | Claude Code agent teams | Agent SDK subagents | Managed Agents multiagent orchestration |
| --- | --- | --- | --- | --- |
| **定義方式** | Markdown + YAML frontmatter，放在 `.claude/agents/`、`~/.claude/agents/`、plugin `agents/`、managed settings；或用 `--agents` JSON（僅限當前 session）[S8, "Choose the subagent scope"] | 用自然語言要求 lead 產生 teammates；需設 `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`。可沿用 subagent 定義作為 teammate 角色。Team config 由執行期自動產生，不可手寫，也沒有專案層級的 team 設定檔 [S7, "Enable agent teams" / "Architecture" / "Use subagent definitions for teammates"] | `query()` options 的 `agents` 參數（`AgentDefinition`，官方推薦）；或用 filesystem `.claude/agents/`；或用內建 `general-purpose`。同名時程式定義優先 [S9, "Create subagents" / "Filesystem-based definition"] | API 建立 agent，在 `multiagent` 區塊（`type: multiagent_20261001`）設定 `subagents.predefined_agents`、`workflows`、`advisor`；也可用 `ant apply` 搭配 markdown 檔 [S4, "Hand work to other agents" / "List the subagents"] |
| **子 agent 能否再產生 agent** | 可以。預設最深到主對話以下 3 層，用 `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` 調整，設 `1` 則禁止巢狀 [S8, "Let subagents spawn their own subagents"] | Teammate **不能**產生自己的 teammates（no nested teams），只有 lead 能管理團隊；in-process teammate 的 subagent 只能跑在 foreground [S7, "Limitations"] | 同 Claude Code：預設深度 3，可用 env 調整 [S9, "Cap subagent depth, concurrency, and spend"] | **只有一層**：引用一個本身設有 `multiagent` 的 agent 會回傳 400 [S4, "List the subagents" 規則 "One level"] |
| **Context 隔離** | 每個 subagent 都是全新、隔離的 context，不看得到對話歷史；但會載入 CLAUDE.md 階層、git status、預載的 skills（fork 例外，會繼承對話）[S8, "What loads at startup"] | 每個 teammate 有自己的 context window；載入 CLAUDE.md、MCP、skills，但**不繼承** lead 的對話歷史，只收到 spawn prompt [S7, "Context and communication"] | 非 fork 的 subagent 全新開始；父 agent 唯一能傳過去的是 Agent tool 的 prompt 字串；只有最終訊息會回到父 agent [S9, "What subagents inherit" / "Benefits"] | 每個 agent 有自己的 session thread（context 隔離），但**共用同一個 sandbox、filesystem、vault credentials** [S4, "How it works"] |
| **Agent 間通訊** | 結果回報給呼叫者；有名字的 subagent 可用 `SendMessage` 互傳訊息或被 resume [S7, 比較表；S8, "Resume subagents"] | Mailbox（`~/.claude/teams/{team-name}/inboxes/{agent-name}.json`）直接互傳、共享 task list（pending / in progress / completed，支援依賴關係與 file locking）；使用者也可以直接跟任一 teammate 對話 [S7, "Architecture" / "Assign and claim tasks"] | 回傳最終報告給父 agent；具 `SendMessage` 的 subagent 會拿到其他具名 agent 的名單 [S9, "What subagents inherit"] | Subagent thread 是持久的，lead 可以傳 follow-up（`send_to_agent`）；dynamic workflow 則以程式傳遞 context 與結果 [S4, "Hand work to other agents" / "How it works" / advisor 一節] |
| **平行性** | 從主對話產生的 subagent 預設在 background 執行；同時至少可跑 20 個（`CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`）[S8, "Run subagents in foreground or background" / "Concurrent subagent limit"] | 多個獨立 session 平行執行；沒有硬性上限，建議 3–5 個 teammates，每人 5–6 個 tasks [S7, "Choose an appropriate team size" / "Size tasks appropriately"] | 預設 background（`async_launched`）；可設併發上限與 `maxBudgetUsd`；數十到數百個 agent 的規模建議改用 `Workflow` tool [S9, "Choose whether Claude waits" / "Cap..." / "Scale up with dynamic workflows"] | 同一 session 最多 25 個 child threads（包含 idle 的）；每份 `predefined_agents` 清單最多 20 個；dynamic workflows 在背景跑多個 agent [S4, "Hand work to other agents" 表格 / "List the subagents"] |
| **Tool / 權限 / 模型控制** | Frontmatter 的 `tools`、`disallowedTools`、`model`、`permissionMode`、`mcpServers`、`effort`、`hooks` 等。主對話若在 `bypassPermissions`、`acceptEdits`、`auto` 模式，會覆蓋 subagent 的 `permissionMode` [S8, "Frontmatter reference" / "Permission modes"] | 可沿用 subagent 定義的 `tools`、`model`、`disallowedTools`、`effort` 等（in-process 與 split-pane 的套用規則不同；`skills` 不會套用）；**spawn 時不能為個別 teammate 設定權限模式**，新 teammate 一律繼承 lead 的模式（包含 `bypassPermissions`）；權限提示會冒泡到 lead [S7, "Use subagent definitions for teammates" / "Permissions"] | `AgentDefinition` 的 `tools`、`disallowedTools`（支援 `mcp__server__*`）、`model`、`permissionMode`、`effort`、`mcpServers`、`skills`、`maxTurns` [S9, "AgentDefinition configuration"] | 每個 predefined agent 有自己的 model、system prompt、tools、MCP servers、skills；inline agent 沿用 session agent 的設定；MCP 是以 agent 為範圍，vault 以 session 為範圍；可關閉 `inline_agents`，只允許清單內的 agent [S4, "Predefined and inline agents" / "Connect agents to MCP servers"] |
| **持久性** | Subagent transcript 存放於 `~/.claude/projects/{project}/{sessionId}/subagents/`，可 resume，`cleanupPeriodDays` 預設 30 天；`memory` 欄位提供跨 session 的記憶目錄 [S8, "Resume subagents" / "Enable persistent memory"] | Lead 正常結束時會刪除 team config；task list 保留在磁碟上；`/resume` 不會還原 in-process teammates；每個 session 只有一個 team [S7, "Architecture" / "Limitations"] | 透過 `resume: sessionId` 加上 agentId 來 resume；transcript 與主對話分開存放 [S9, "Resume subagents"] | Session 是有狀態的資源，transcript 會保留到你刪除為止；subagent thread 會保留到被 archive [S4, frontmatter `zdr.note` / "Hand work to other agents"] |
| **成熟度** | S8 未標註 experimental（**【推論】** 視為 GA 功能）；fork mode 與部分欄位有版本需求 | **Experimental，預設關閉**；有 known limitations [S7, 開頭 WARNING / "Limitations"] | S9 未標註 beta；部分欄位需要特定 SDK 版本 [S9, "AgentDefinition configuration"] | **Beta**（beta header `managed-agents-2026-04-01`）；「in beta on every model」；不符合 ZDR / HIPAA 資格；Bedrock 只支援 `coordinator` type [S4, frontmatter 與 "Feature availability"] |
| **成本** | 每個 subagent 自行發 request；結果摘要回主對話，比 teams 便宜；可用 `model: haiku` 等方式控制成本 [S8, 開頭; S7, 比較表 "Token cost"] | 較高：每個 teammate 都是獨立的 Claude instance，成本線性成長 [S7, 比較表 / "Token usage"] | 計入 `total_cost_usd`；可用 `maxBudgetUsd` 設上限 [S9, "Cap subagent depth, concurrency, and spend"] | 依 token 計費；advisor 依 advisor 模型的價格計費；可用 session budget 設上限（只能在建立 session 時設定）[S4, "Turn on dynamic workflows" / "How consultations work"] |

補充：Claude Code 另有 agent view、dynamic workflows、projects、cross-session messaging、`/batch` 等平行工作方式 [S6, 開頭表格]。「Who coordinates the work?」的判斷：Claude 在單一對話中委派並收集結果 → subagents；Claude 規劃、指派、監督一群 workers → agent teams；由腳本持有計畫 → dynamic workflows。[S6, "Choose an approach"]

---

## 4. 全域 vs 專案範圍（Claude Code）

### 4.1 檔案位置與優先序
同名時，優先序高者勝出 [S8, "Choose the subagent scope"]：

| 優先序 | 位置 | 範圍 |
| --- | --- | --- |
| 1（最高） | Managed settings 目錄中的 `.claude/agents/` | 整個組織 |
| 2 | `--agents` CLI JSON | 當前 session |
| 3 | `.claude/agents/` | 當前專案 |
| 4 | `~/.claude/agents/` | 你所有的專案 |
| 5（最低） | Plugin 的 `agents/` | 啟用該 plugin 的地方 |

- 專案 subagents 的探索方式是從 cwd 往上走到 repo root，同名時取最靠近 cwd 的那個。`--add-dir` 加入的目錄也會載入它的 `.claude/agents/`（但不會被 watch）。[S8, 同上 / "Write subagent files"]
- `.claude/agents/` 與 `~/.claude/agents/` 都會遞迴掃描；子資料夾不影響識別，身分只看 `name`。Plugin 的子資料夾則會成為 scoped identifier 的一部分，例如 `my-plugin:review:security`。[S8, 同上]
- 這兩個目錄會被 watch，修改後數秒內生效，不需重啟；但**新建立的** `agents` 目錄需要重啟。[S8, "Write subagent files"; S9, "Filesystem-based agents not loading"]
- 跨專案共用 subagents：用 `~/.claude/agents/` 或 plugin。[S8, "Choose the subagent scope"]
- Agent SDK：程式定義的 `agents` 會覆蓋同名的 filesystem agent。[S9, "Filesystem-based definition"]
- Agent teams 沒有專案層級的 team 設定；`.claude/teams/teams.json` 不會被辨識。可重用的角色應該寫成 subagent 定義（可來自 project、user、managed、plugin scope）。[S7, "Architecture" / "Use subagent definitions for teammates"]

### 4.2 Frontmatter 欄位 [S8, "Frontmatter reference"]
必填欄位：`name`（≤256 字元、不可含 `:`、不可以 `-` 開頭）、`description`。
選填欄位：`tools`、`disallowedTools`、`model`（`sonnet` / `opus` / `haiku` / `fable` / 完整 ID / `inherit`）、`permissionMode`、`maxTurns`、`autoCompactWindow`、`skills`、`mcpServers`、`hooks`、`memory`（`user` / `project` / `local`）、`background`、`omitClaudeMd`、`effort`、`isolation: worktree`、`color`、`initialPrompt`、`experimental.cacheTtl`。
- 無法辨識的欄位會被靜默忽略；可用 `claude --debug` 查出拼錯的欄位。[S8, 同上]
- 所有 subagent 的 description 合計超過 15,000 tokens 時，啟動會出現警告。[S8, 開頭]
- Plugin subagents 會忽略 `hooks`、`mcpServers`、`permissionMode`（基於安全考量）。[S8, "Choose the subagent scope"]
- `memory` 的位置：`~/.claude/agent-memory/<name>/`、`.claude/agent-memory/<name>/`、`.claude/agent-memory-local/<name>/`。[S8, "Enable persistent memory"]
- 模型選擇順序：呼叫時傳入的 `model` 參數 > 定義中的 `model` > `CLAUDE_CODE_SUBAGENT_MODEL` > 主對話的模型。[S8, "Choose a model"]

### 4.3 讓主 session 本身以 custom agent 身分執行
- `claude --agent <name>`：主執行緒套用該 agent 的 tool 限制與 model；custom agent 的 system prompt 會**完全取代** Claude Code 的預設 system prompt（prompt 為空時例外），但 CLAUDE.md 仍會載入。[S8, "Invoke subagents explicitly"]
- 在 `.claude/settings.json` 設定 `agent`，可讓它成為該專案 session 的預設；CLI flag 優先於 setting。[S8, 同上]
- 以 `--agent` 身分執行時，可在 `tools` 中用 `Agent(worker, researcher)` 限制它能產生哪些 subagent 類型；省略 `Agent` 就完全不能產生 subagent。這個 allowlist 語法**只在主執行緒 agent 上有效**。[S8, "Restrict which subagents can be spawned"]
- `initialPrompt` 只在以主 session agent 身分執行時才會自動送出。[S8, "Frontmatter reference"]
- Plugin agent 可以用 `claude --agent my-plugin:review:security` 的形式指定。[S8, "Invoke subagents explicitly"]
- **【推論】** S8 只明確提到 `.claude/settings.json` 的 `agent` 設定。原文沒有直接寫出 `~/.claude/settings.json`（user 層級）中的 `agent` 是否同樣有效；這需要查閱 settings 文件確認，本文不作斷言。

---

## 5. 研究系統與 cookbooks 的教訓

### 5.1 委派 prompt 設計
- 每個 subagent 都需要：**objective、output format、工具與來源的指引、明確的任務邊界**。「research the semiconductor shortage」這類簡短指示會導致重複搜尋與誤解任務。[S3, "Teach the orchestrator how to delegate"]
- Subagent 只會收到 Agent tool 的 prompt 字串，所以路徑、錯誤訊息、已做的決策都必須寫進 prompt。[S9, "What subagents inherit"]；teammates 同樣不會繼承 lead 的歷史，需要在 spawn prompt 中提供細節。[S7, "Give teammates enough context"]
- `description` 決定自動委派；加上「use proactively」可鼓勵主動委派。[S8, "Understand automatic delegation"]
- 最好的 prompt 是「frameworks for collaboration」，定義分工、解題方法與 effort budget，而不是死板的規則。[S3, "Prompt engineering..." 結尾]
- Chief-of-staff 範例：用 system prompt 指示「Delegate financial questions to the financial-analyst subagent. Do not try to answer these questions yourself.」，並在 `allowed_tools` 中加入 `Agent`。[S11, "Subagents" 一節]
- Opus 5 比較容易委派；`claude_code` preset 會加入「除非被要求，否則不要呼叫 Agent tool」的指示，使用自訂 prompt 時需要自己加上。[S9, "Run Opus 5 with subagents"]

### 5.2 Effort scaling
- 把規則直接寫進 prompt：簡單事實查找用 1 個 agent、3–10 次 tool call；直接比較用 2–4 個 subagent、每個 10–15 次；複雜研究用 10 個以上 subagent，並清楚劃分職責。[S3, "Scale effort to query complexity"]
- 「simple queries shouldn't trigger expensive multi-agent workflows」。[S2, "Multi-agent systems"]
- Managed Agents：在 system prompt 中說明什麼任務該啟動 workflow run、什麼小任務自己做。[S4, "Tell the agent when to use a run"]
- 平行化：lead 一次產生 3–5 個 subagent，subagent 同時用 3 個以上的工具，複雜查詢的時間最多可減少 90%。[S3, "Parallel tool calling..."]

### 5.3 任務邊界
- 依 context 拆分，不依工作類型拆分（見 §1.4）。[S1, "Decomposing work"]
- Agent teams 的任務大小：太小則協調成本超過收益，太大則長時間沒有回報；剛好是「self-contained units that produce a clear deliverable」。避免兩個 teammate 改同一個檔案。[S7, "Size tasks appropriately" / "Avoid file conflicts"]
- 新手應從研究與 review 類任務開始，不要一開始就做平行實作。[S7, "Start with research and review"]
- 讓 subagent 把產出寫到 filesystem，只回傳輕量的參照，減少 telephone game。[S3, Appendix "Subagent output to a filesystem"]

### 5.4 評估
- 立刻用小樣本開始（約 20 個查詢）；早期的效果量很大。[S3, "Effective evaluation of agents"]
- LLM-as-judge 依 rubric 評分（事實正確性、引用正確性、完整性、來源品質、工具效率）；單一 judge、單次呼叫最一致。[S3, 同上]
- 人工測試能抓到自動評估漏掉的問題（例如偏好 SEO 內容農場）。[S3, 同上]
- 會改變狀態的 agent 採用 end-state evaluation。[S3, Appendix]
- Verification subagent 要有具體標準、負向測試，以及「You MUST run the complete test suite」這類明確要求。[S1, "The verification subagent pattern"]
- 可以讓 agent 改善自己：tool-testing agent 重寫 tool description 後，任務完成時間減少 40%。[S3, "Let agents improve themselves"]
- Plugin 的 subagent 可以用 `claude plugin eval` 衡量委派的可靠度。[S8, "Understand automatic delegation"]
- Agent teams 可以用 hooks（`TeammateIdle`、`TaskCreated`、`TaskCompleted`，exit code 2 會擋下並回饋）建立 quality gates。[S7, "Enforce quality gates with hooks"]

### 5.5 可觀測性
- 需要完整的 production tracing，並監控 agent 的決策模式與互動結構。[S3, "Production reliability..."]；S2 也指出 multi-agent 中「observability becomes even more critical」。[S2, "Multi-agent systems"]
- Chief-of-staff：用 `PostToolUse` hook 記錄 Write/Edit 與腳本呼叫，產生稽核 log（`audit/report_history.json`、`tool_usage_log.json`）；使用 SDK 時必須設 `setting_sources=["project","local"]`，才會載入 `.claude/settings.local.json` 的 hooks。[S11, "Hooks"]
- SDK 偵測委派的方式：找 `name == "Agent"` 的 `tool_use`（在 init 中叫 `"Task"`）；subagent 的訊息帶有 `parent_tool_use_id`。[S9, "Detect subagent invocation"]
- Claude Code：`/tasks`、`@` 加上 subagent 名稱、`claude agents`（agent view）、`/workflows`。[S6, "Check on running work"]
- Managed Agents：每個 thread 有自己的 event stream，可以 list 和 stream。[S4, "Session threads" 段落]
- Async cookbook：每個 tool call 與 inbox 投遞都即時印出，結束時列出每個 agent 的 tool 使用統計。[S10, run_agent 說明]

### 5.6 Async cookbook 的兩種模式 [S10]
- **Fixed N-agent team + shared hub**：每個 agent 有自己的 inbox；`send_message` 是「ONLY way to reach other agents」；訊息會附加在下一個 tool result 後面，所以 agent 不需要輪詢；`wait_for_message` 只在沒事可做時使用。
- **Async subagents**：lead 用 `create_subagents`（立即返回）、`get_status`（active / idling / done / crashed）、`wait_for_message` 收集結果、`kill_subagents` 解散。
- 這兩種模式是 Opus 4.8 system card 中 multi-agent 結果背後的編排形狀。
- **【推論】** 這對應到 S3 所說「Asynchronous execution would enable additional parallelism」的方向，也大致對應 Claude Code 中 teams（hub/mailbox）與 background subagents（spawn/status/kill）的分工。

### 5.7 Chief-of-staff cookbook 的組成 [S11]
- CLAUDE.md 是「context, not constraint」，作用像 onboarding 文件。
- Subagents 以 `.claude/agents/*.md` 定義（name、description、tools 加上 system prompt）。
- 其他組成：output styles、plan mode（plan → review → approve → execute）、slash commands、hooks。
- 使用 SDK 時，必須設 `setting_sources` 才會載入 filesystem 設定。

---

## 6. 對本專案的意涵：使用者需要做的決定

以下只列出待決定的問題，不替使用者做選擇。

1. **是否真的需要 multi-agent？** 預期的任務是否符合 context pollution、平行化、specialization 三種情況之一？[S1] 或者單一 agent 搭配 Skills、Tool Search 就夠了？[S1, S2]
2. **實作載體**：Claude Code subagents（GA、可巢狀）、agent teams（experimental、可互傳訊息、不能巢狀、不能 resume）、Agent SDK（程式控制、可設預算上限）、Managed Agents（beta、雲端、只有一層、最多 25 個 child threads），選哪一個或怎麼組合？（見 §3）
3. **主 agent 的載體**：用 `claude --agent <orchestrator>` 或 `agent` setting 讓主 session 成為 orchestrator，還是維持預設的 Claude Code system prompt？注意 custom prompt 會完全取代預設 prompt。[S8]
4. **「全域」與「專案團隊」的分層**：哪些專家放在 `~/.claude/agents/`（所有專案共用），哪些放在 `.claude/agents/`（同名時覆蓋全域的），哪些包成 plugin（scoped name、但會失去 `hooks`/`mcpServers`/`permissionMode`）？[S8] 每個專案的團隊名單要怎麼表達：用主 agent 的 `Agent(type,...)` allowlist、專案層級的 `agent` setting，還是其他機制？
5. **專家的拆分軸**：依 context 邊界拆，還是依職務角色拆？後者有官方警告的失敗案例。[S1]
6. **巢狀深度與併發**：是否允許專家再委派？`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`、`CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` 要設多少？[S8, S9]
7. **模型與 effort 分配**：主 agent 與各專家各自用什麼 model / effort（研究系統的組合是 Opus lead 搭配 Sonnet workers）？[S3, S8]
8. **權限模型**：專家的 `tools` 與 `permissionMode` 怎麼收斂？要接受主對話模式會覆蓋 subagent 設定的規則嗎？[S8]
9. **記憶與持久性**：專家是否啟用 `memory`？範圍用 `user`、`project` 還是 `local`？[S8]
10. **驗證與評估**：是否設置 verification subagent 或 hooks quality gates？用哪組小型 eval 集（約 20 例）來衡量委派是否正確？[S1, S3, S7]
11. **可觀測性與成本上限**：要用什麼方式記錄委派決策？是否需要預算上限（SDK 的 `maxBudgetUsd`、Managed Agents 的 session budget）？[S9, S4]
