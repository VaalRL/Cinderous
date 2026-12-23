// @cinderous/engine — 通訊引擎公開 API（ADR-0074）。
// 與 UI 無關：前端只呼叫 ChatBackend 方法、訂閱 ChatBackendEvents，不直接碰加密/協定。
// 平台特有基質（Tauri 金鑰庫/加密儲存）不在此——由前端經 AppStorage 介面注入。

// ── 前端↔通訊契約與 DTO ──
export * from "./backend/types.js";
export * from "./backend/thread-util.js";
export * from "./backend/search-util.js";
export * from "./backend/expiry.js"; // ADR-0406：限時訊息到期判斷（桌面＋行動端共用）
// ── 通訊後端實作 ──
export * from "./backend/relay-backend.js";
export * from "./backend/inbox-watch.js"; // ADR-0415：背景收件（沒在用的身分只讀收件匣）
export * from "./backend/browser-backend.js";
// ── WebRTC 與 RTC 設定 ──
export * from "./backend/relay-info.js";
export * from "./backend/relay-check.js";
export * from "./backend/rtc-config.js";
export * from "./backend/ice-path.js"; // ADR-0344：直連 vs 經 TURN 中繼的判定
export * from "./backend/file-gate.js"; // ADR-0344：大檔走 TURN 的把關
export * from "./backend/webrtc.js";
export * from "./backend/webrtc-call.js";
// ── 換機/配對（D4a）──
export * from "./backend/pairing-session.js";
export * from "./backend/pairing-transport.js";
// ── 本機儲存抽象與實作 ──
export * from "./bootstrap-config.js";
export * from "./notify.js";
export * from "./kv.js";
export * from "./image-sanitize.js";
export * from "./message-delivery.js";
export * from "./storage/types.js";
export * from "./storage/local.js";
export * from "./storage/memory.js";
export * from "./storage/archive.js";
export * from "./storage/opfs-archive.js";
export * from "./storage/opfs-file-sink.js"; // ADR-0347：收檔串流落盤
export * from "./storage/opfs-stream-store.js"; // ADR-0433：新格式收檔的落盤暫存
export * from "./storage/extract-fsa.js"; // ADR-0355：瀏覽器端解開合集
// ── 多身分登錄／搬家／快照／裝置 id ──
export * from "./storage/profiles.js";
export * from "./storage/cloud-snapshot.js";
export * from "./storage/pair-bundle.js";
export * from "./storage/device-id.js";
export * from "./storage/device-age.js";
export * from "./storage/device-key.js";
export * from "./storage/web-device-key.js";
export * from "./storage/export.js";
export * from "./storage/wipe-namespace.js"; // ADR-0202：移除身分＝刪本機資料（兩端共用）
export * from "./diag-log.js"; // ADR-0421：本機錯誤紀錄（只存在這台裝置）
// ── 前端擴充縫（K4 實驗性；僅註冊機制，第三方載入待 ADR）──
export * from "./extensions.js";
