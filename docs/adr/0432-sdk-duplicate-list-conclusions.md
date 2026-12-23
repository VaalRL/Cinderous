# 0432. App 與 SDK 重複清單的結論：哪些換、哪些留在 App

- 狀態：已接受 (Accepted)
- 日期：2026-12-23
- 相關文件：ADR-0370（協定搬進 SDK）、ADR-0398／0400（連線層改用 SDK）、ADR-0429／0430／0431；
  cinderous-sdk ADR 0147、0148、0149

## 背景與問題

2026-12-23 比對 `packages/core`、`packages/engine` 和 SDK，列出一份重複清單，使用者同意依序處理。
逐項細看後，清單上有幾項其實不是「重複的邏輯」，或換掉的代價大於好處。這份 ADR 記下每一項的結論，免得之後重新評估一次。

## 決策

| 項目 | 結論 | 理由 |
|---|---|---|
| 發送失敗的分類 | **已換**（ADR-0429） | 兩邊不一致，統一成 SDK 的兩軸 |
| `normalizeRelay`、10050／10002 | **已換**（ADR-0430） | 同一件事兩份 |
| 外送匣 `Outbox` | **已換**（ADR-0431；SDK ADR 0148） | 純狀態機，搬進 SDK |
| `KvStore`（`kv.ts`） | **留在 App** | 只是介面形狀和 SDK `ChatStorage` 相近，沒有重複的邏輯；多了 `removeItem`，換掉要改手機的 MMKV 轉接 |
| `DeviceKeyVault`（`storage/device-key.ts`） | **留在 App** | 和 SDK `SecretStore` 只有形狀相近；多了 `tier()`（誠實回報保護等級，ADR-0297 紅線），方法名不同 |
| 路由（`okRoute`，冗餘座的拒收不算數） | **留在 App** | 是 App 的路由策略（主路由＋引導座有界冗餘，ADR-0039），不是通用協定 |
| 收件匣／檔案塊續取水位、`sub-plan.ts` | **留在 App** | SDK 的續取在 `RelayPool` 的訂閱裡；引擎是每座一條自己的連線、一個 `"all"` 訂閱。要用 SDK 的就得把整個引擎的訂閱模型換掉，漏訊息的風險遠大於省下的約 150 行。`sub-plan.ts` 的「累積型 kind 必須宣告續取策略」契約也比 SDK 嚴格 |
| 一對一通話 `WebRtcCall` | **SDK 已補齊（SDK ADR 0149），App 暫不換** | 換成 `CallManager` 要實機通話驗收（ADR-0424 的問題都只在真機出現）；驗收前照用自己的 |
| P2P 檔案傳輸 | **另開 ADR（提議中）** | 兩邊線上格式不相容，要有新舊版互傳的過渡期 |
| Cinder EK（前向保密金鑰環） | **另開 ADR（提議中）** | 要搬移使用者本機存的金鑰，搬錯會解不開舊訊息 |

- `packages/core`、`relay` 升 `@cinderous/client` v0.95.0（含 SDK ADR 0149，App 目前沒用到新 API）。

## 後果

- 正面：重複清單有了明確終點，之後只剩檔案傳輸與 Cinder EK 兩項要設計。
- 負面：通話仍有兩份實作，直到實機驗收。
