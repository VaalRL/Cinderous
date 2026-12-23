# 0429. 外送匣改用 SDK 的拒收分類（兩軸），加上「改用其他座試一次」與「借用要另存一份」

- 狀態：已接受 (Accepted)
- 日期：2026-12-23
- 相關文件：ADR-0041（外送匣）、ADR-0376（中繼詞元）、ADR-0378（中繼滿了才換座、限速不換座）、ADR-0072（桌面配對克隆）；
  cinderous-sdk ADR 0038（拒收詞元）、0039（借用）、0147（拒收分類統一、配對改用 kind 21006）

## 背景與問題

比對 App 與 SDK 的重複程式時（2026-12-23）發現：外送匣的 `classifyOk`／`okRetryElsewhere` 和 SDK 的
`classifyRelayMessage` 是 2026-09-30 各自照 SDK ADR 0038 寫的，之後沒對齊過，判斷不一致：

- App 只有一個軸（重試或永久）；只有「中繼滿了」會換座。政策拒收（`blocked: not-allowed`、`kind-disabled`、`too-large`、`pow`、
  `restricted`、`mute`）一律判永久失敗，但這些只代表「這一座不收」，別座可能收。
- `OK true` 帶 `warning: borrowed: …`（中繼把它放在溢位區、最先被清掉）被當成一般的送達。

使用者 2026-12-23 看過逐類比較後同意以 SDK 的兩軸為唯一標準（SDK ADR 0147）。SDK 那邊同時改了兩格，
讓它和 App 原本對的地方一致：`pow` 同座不重試、`rate-limited` 不換座（本 ADR-0378 的理由）。

## 決策

外送匣的分類全部交給 SDK（`@cinderous/client/protocol` 的 `classifyRelayMessage`，v0.93.1 起）：

| SDK 的分類 | 外送匣 |
|---|---|
| 收下、`duplicate` | `confirmed` |
| `retryable`（`ceiling`／`quota`、`rate-limited`、`error`、不認得、`auth-required`…） | `retry`：退避重送；`tryOtherRelays` 為真時同時改用其他座（`rate-limited` 為假） |
| 不 `retryable` 但 `tryOtherRelays`（政策拒收、`pow`、`restricted`、`too-large`、`mute`） | **新的 `elsewhere`**：改用其他座**試一次**；那次也被拒才判失敗 |
| 兩者皆否（`invalid`、`stale`） | `permanent`：判失敗 |
| `OK true` ＋ `borrowed` | `confirmed`，另外送一份到其他座（不追蹤） |

- `elsewhere` 不退避、立刻改送（不是暫時性的錯）。
- 「冗餘座的拒收不算數」（`onRelayOk` 的 `okRoute`）照舊：主路由與冗餘座要全部拒收，外送匣才看到拒收。
- 改用其他座仍是 `publishAddressed(evt, true)`（主路由＋健康的引導座，ADR-0039 有界冗餘）。
- 行為改變：
  - 政策拒收不再立刻標紅，先多試一次其他座（多一次發送）。
  - `error`／不認得的拒收重送時也送到其他座。
  - 第三方中繼沒有詞元時照 NIP-01 前綴分類，對照表由 SDK 的契約測試固定。
- SDK 同版把 QR 配對改用 kind 21006（SDK ADR 0147）。App 的桌面配對克隆（ADR-0072）繼續用 21003，不受影響。

## 後果

- 正面：拒收分類只有一份（SDK），App 與 ABeacomm、obsidian-cindersync 行為一致；政策拒收的訊息多一次機會送到別座；
  借用的訊息多一份耐久副本。
- 負面：企業白名單站拒收時，標紅前多一次重送；借用時多送一份。
- 測試：`packages/core/src/outbox.test.ts`（分類對照、政策拒收試一次其他座、借用另存一份）。
