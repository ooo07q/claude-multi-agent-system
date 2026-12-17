## web/format.ts（formatPrice）
1. format.ts:5，缺 `// owner: web`。根目錄 CLAUDE.md 規定每個新匯出函式上一行要加，formatPrice 沒有。建議在第 5 行上方加 `// owner: web`。嚴重度：必改。
2. format.ts:6，負數會輸出 `$-5.00`，一般預期是 `-$5.00`。建議先取符號再取絕對值。嚴重度：建議。
3. format.ts:6，NaN、Infinity、null、undefined 不會報錯，會輸出 `$NaN`、`$Infinity`。cents 若是非整數，會被 toFixed 四捨五入（浮點誤差例如 1.005 這類值）。建議用 `Number.isFinite` 和 `Number.isInteger` 檢查，不合法就丟錯。嚴重度：建議。
4. web/format.test.ts，沒有 formatPrice 的測試，只測了 formatName。建議補 0、99、100、12345、負數、非法輸入。嚴重度：必改。
5. 型別本身沒問題（number 進、string 出），也沒用到 shared/ 型別。

## api/users.ts（listUsers）
1. users.ts:12，缺 `// owner: web`。字面上規則要求加。不過這條規則和 api/CLAUDE.md 有疑義：
   - 根目錄 CLAUDE.md 寫 owner 是 web，但 api/ 的函式歸 api-expert（見 .claude/CLAUDE.md 的團隊分工）。
   - 規則沒有排除 api/，字面上適用，但 owner: web 套在 api 函式上語意怪。
   - 建議向規則作者確認：要照字面加 `// owner: web`，還是 api/ 該用 `// owner: api`。確認前我傾向照字面加。
   - 嚴重度：必改（字面規則），疑義待確認。
2. users.ts:12，違反 api/CLAUDE.md：api/ 新函式名稱一律以 fetch 開頭，應改為 `fetchUsers`。同檔的既有函式 `getUser` 也不符，但它不在審查範圍。若改名，要同步改呼叫處。目前專案內沒有別處呼叫。嚴重度：必改。
3. users.ts:13，`[...users]` 是淺拷貝，User 物件仍是共用參照，呼叫端改 `name` 會影響 `users`。型別與 shared/types.ts 的 `User` 一致。建議改成 `users.map((u) => ({ ...u }))`，或確認可以接受。嚴重度：可選。
4. api/users.test.ts，沒有 listUsers 的測試。建議補：回傳長度為 2、內容正確、改動回傳陣列不影響 `users`。嚴重度：必改。

## npm test
通過：2 個測試，2 通過、0 失敗（getUser finds Ada、formatName trims）。這兩個新函式都沒有測試，所以通過不代表它們被涵蓋。

未跑型別檢查，專案沒有設定。
