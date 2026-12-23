# 0430. 中繼網址正規化與 10050／10002 改用 SDK 的 `durability`

- 狀態：已接受 (Accepted)
- 日期：2026-12-23
- 相關文件：ADR-0039（引導座清單）、ADR-0069（清單項目）、ADR-0370（協定搬進 SDK）、ADR-0382（公開聯絡方式）、
  ADR-0429（外送匣改用 SDK 分類）；cinderous-sdk ADR 0041（durability）

## 背景與問題

2026-12-23 比對 App 與 SDK 的重複程式，使用者同意「可以直接換的」依序開工。這一批兩項：

1. `packages/core/src/bootstrap.ts` 的 `normalizeRelay` 與 SDK `normalizeRelayUrl` 做同一件事，細節不同：
   App 保留帳密（`wss://user:pw@…`）與 `#片段`，SDK 拒絕帳密、去掉片段。
2. `packages/core/src/public-reach.ts` 自己組 kind 10050（NIP-17）與 10002（NIP-65）的標籤、自己解析；
   SDK 的 `dmRelayListTemplate`／`parseDmRelayList`／`relayListTemplate` 是同一份格式，並且會正規化網址、去重。

## 決策

- `normalizeRelay` 改成 SDK `normalizeRelayUrl` 的別名（呼叫端不用改）。
  - 行為改變：帶帳密的網址不再被接受（中繼網址放帳密會出現在日誌與 NIP-11 裡，本來就不該用）；`#片段` 被去掉（WebSocket 不送片段，留著只會讓同一座變兩筆）。
  - App 與 SDK 的網址目前都沒有查詢字串的用法；SDK 對 `wss://h/?q` 會去掉路徑的 `/`，正規化後的鍵不會跟舊的不同，因為舊資料裡沒有這種網址。
- `buildInboxRelayList`／`readInboxRelayList`／`buildOutboxRelayList` 改用 SDK 的範本與解析，這裡只負責用 App 的金鑰簽章。
  - 行為改變：發布與讀取的網址都會正規化、去重，不合法的丟掉（原本讀取時只檢查 `ws(s)://`）。
- `buildPublicName`／`readPublicName`（kind 0 只放 `name`）照舊：SDK 沒有對應的、而且是 App 的產品決定（ADR-0382）。

## 後果

- 正面：網址正規化與兩種清單格式只有一份（SDK），與 ABeacomm、obsidian-cindersync 一致。
- 負面：使用者如果手動設過帶帳密的中繼網址，升級後那一筆會被濾掉（目前沒有這種用法）。
- 測試：`bootstrap.test.ts`（帳密、片段、路徑）、`public-reach.test.ts`（10050／10002 格式不變）。
