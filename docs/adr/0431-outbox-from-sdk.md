# 0431. 外送匣改用 SDK 的 `Outbox`

- 狀態：已接受 (Accepted)
- 日期：2026-12-23
- 相關文件：ADR-0041（外送匣）、ADR-0378、ADR-0429（拒收分類改用 SDK）、ADR-0430；cinderous-sdk ADR 0148

## 背景與問題

ADR-0429 之後，`packages/core/src/outbox.ts` 剩下的是與平台無關的佇列狀態機。使用者 2026-12-23 同意把重複清單上「SDK 要先補」的項目依序做，
外送匣是第一項：SDK v0.94.0 把它原樣搬進 `@cinderous/client/durability`（SDK ADR 0148），事件型別改成泛型。

## 決策

- `packages/core/src/outbox.ts` 改成轉出 SDK 的 `Outbox`／`classifyOk`／`okRetryElsewhere`／`okBorrowed`，並把型別綁到 App 的 `NostrEvent`。
  呼叫端（`relay-backend.ts`）不用改。
- 路由（`elsewhere` 送到主路由＋健康引導座）與「冗餘座的拒收不算數」（`okRoute`）留在引擎：那是 App 的路由策略。
- `outbox.test.ts` 保留，守著 App 這一層的綁定與行為；完整的契約在 SDK 的 `tests/durability/outbox.test.ts`。
- `packages/core`、`relay` 升 `@cinderous/client` v0.94.0。

## 後果

- 正面：外送匣只有一份。
- 負面：無行為改變；之後改外送匣要先發 SDK 版本。
