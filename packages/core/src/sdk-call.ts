// 一對一通話改用 SDK 的 `CallManager`（ADR-0435；SDK ADR 0149）：引擎不直接相依 SDK，從這裡轉出。
export { CallManager, Identity as SdkIdentity, type CallManagerOptions } from "@cinderous/client";
