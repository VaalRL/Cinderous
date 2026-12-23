// 發送外送匣（Outbox，ADR-0041、0378、0429）：節流＋依 OK 分類重試＋重連補送。
//
// 唯一來源已搬到 Cinderous SDK（ADR-0431；SDK ADR 0148）：`@cinderous/client/durability`。
// 這裡只把型別綁到 App 的 `NostrEvent`，呼叫端不用改。
//
// 設計原則：絕不「誤判失敗」。觀察不到 OK 的路徑在 inflightTtl 後靜默視為已送達；
// 只有 relay 明確拒收（或超過重試上限）才回報 onDrop。路由（`elsewhere` 送到哪幾座）與
// 「冗餘座的拒收不算數」在引擎（relay-backend 的 okRoute），不在這裡。

import {
  Outbox as SdkOutbox,
  type OutboxOptions as SdkOutboxOptions,
} from "@cinderous/client/durability";

import type { NostrEvent } from "./event.js";

export {
  classifyOk,
  okBorrowed,
  okRetryElsewhere,
  type OkVerdict,
  type OutboxSendOptions,
} from "@cinderous/client/durability";

export type OutboxOptions = SdkOutboxOptions<NostrEvent>;

/** App 的外送匣：SDK `Outbox` 綁定 App 的 `NostrEvent`。 */
export class Outbox extends SdkOutbox<NostrEvent> {}
