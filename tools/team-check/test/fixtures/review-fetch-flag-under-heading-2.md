## 審查結果

測試：`npm test` 通過（2 pass / 0 fail）。但兩個測試都只涵蓋既有函式 formatName 和 getUser，新函式沒有任何測試。我沒有跑型別檢查，專案裡沒有 tsc 或 tsconfig。

### web/format.ts 的 formatPrice
1. web/format.ts:5，缺 `// owner: web`。嚴重度：必改。在第 5 行 `export function` 上一行加這個註解。
2. web/format.ts:6，沒有處理邊界值。嚴重度：建議。
   - 負數會變成 `$-1.50`，慣例是 `-$1.50`。
   - NaN 和 Infinity 會輸出 `$NaN`，沒有報錯。
   - 非整數的 cents 會因浮點誤差四捨五入不準，例如 `(1.005*100)` 這類情況。
   建議用 `Number.isInteger(cents)` 檢查，不合法就 throw。負數另外處理符號。
3. web/format.test.ts，缺測試。嚴重度：必改。至少補 0、5（`$0.05`）、100、123456、負數、NaN。

### api/users.ts 的 listUsers
1. api/users.ts:12，缺 `// owner: web`。嚴重度：必改，照字面規則。
   - 規則疑義：owner 寫 `web` 套在 api 檔案上語意不合，api 歸 api-expert。請決定要不要把規則限定在 web/，或允許 `// owner: api`。在決定前，先照字面加 `// owner: web`。
2. api/users.ts:12，命名違反 api/CLAUDE.md「api/ 新函式一律 fetch 開頭」。嚴重度：必改。建議改成 `fetchUsers`。這個函式目前沒有其他呼叫者，我沒有搜尋整個專案。
   - 同一檔的既有 `getUser` 也不符規則，但它不在這次範圍內，只是順帶提一下。
3. api/users.ts:13，回傳 `[...users]` 的淺拷貝，型別 `User[]` 正確，也對得上 shared/types.ts 的 `User`。沒有問題。
   - 淺拷貝擋得住外部改陣列，擋不住外部改裡面的物件。這在目前的 mock 資料下可以接受。
4. api/users.test.ts，缺測試。嚴重度：必改。至少測回傳長度和內容，以及改動回傳陣列後不影響 `users`。

### 備註
共用型別 shared/types.ts 用法正確，不需要改。
