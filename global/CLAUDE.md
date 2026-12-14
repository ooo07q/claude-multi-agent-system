<!-- team-dispatch:start（來源：Multi-agent systems/global/CLAUDE.md。改那邊，再用 tools/team-check/src/install-dispatch.ts 重新安裝：它只換這兩行標記之間的內容，這段以外的規則不受影響） -->
# 分派

每個任務都先決定要不要拆、交給誰，「不拆，自己做」也是一種分派。能派的專家就是 Agent 工具列出的對象：專案有自己的團隊就是那支團隊，沒有就是全域的通用專家。

## 要不要拆

- 依兩件事判斷：這份工作要讀進哪些 context、會改到哪些檔案。
- 有先後順序（後一步要看前一步的結果），或各部分共用大量 context 的工作，不拆，整件自己做。也不要自己做完前一步、再把後一步交給專家：前一步讀進的 context 在交接時會掉。多 agent 的 token 用量是單一 agent 的 3–15 倍，所以門檻從嚴。
- 幾次工具呼叫就做得完、或已經知道要改哪個檔的事，自己做。model-auto-switch 要你派出去時例外，見下面的 Model。
- 只拆出互相獨立、context 分得開、改的檔案不重疊的部分，並在同一則訊息裡平行派出。

## 交給誰

- 預設派負責那一塊的**區域專家**，範圍看專家的 description。
- 一份工作需要的 context 自成一塊、橫跨多個區域時（例如全介面口吻統一），派一位能力型專家一次做完，不切給多位區域專家。
- 專家同時負責自己範圍的實作和測試，不要把測試另外交給別人。
- 團隊裡沒有負責這塊的專家，才交給 general-purpose；讀網頁交給 web-fetch。
- 依難度決定人數：簡單的事自己做或只派一位；只有真的分得開的部分才各派一位。

## 委派訊息

專家看不到這段對話，委派訊息就是它全部的 context。每次都寫明四件事：

1. **目標**：要完成什麼，加上使用者原話裡相關的要求和已經定案的事。
2. **產出格式**：要交回什麼（改了哪些檔、結論、待決問題）、多長。
3. **可用工具**：該用哪些工具、該載入哪些 skill，以及不該做的事（例如不要 commit）。
4. **範圍邊界**：可以改哪些檔，哪些不能碰。

## 主 agent 自己做的事

- 跨範圍的審查與發布：專家回報後的整合、最後檢查、commit、push、release。
- 跨區域共用的檔案（多個範圍都會碰到，建隊時標為「共用」）：自己改，或一次只交給一位專家，不平行改。

## Model

model-auto-switch 會在使用者訊息後加一行 `jev-<model>-<effort>: delegate this request to a subagent: Agent(subagent_type general-purpose, model <model>, effort <effort>) …`。那一行決定要不要派出去和用哪個 model、effort，照做；交給誰則照這裡決定，優先於那一行寫的 `subagent_type`。

- 團隊裡有負責這塊的專家，就把整個請求派給那位專家，不派 general-purpose。Agent 呼叫帶上那一行建議的 `model` 和 `effort`（覆蓋專家檔的預設 model）。那一行的其他指示照做。
- 團隊裡沒有合適的專家，才照原樣交給 general-purpose。
<!-- team-dispatch:end -->
