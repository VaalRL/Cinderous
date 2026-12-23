// P2P 檔案收取的新格式（ADR-0433 階段一）：在既有的 "buddy" 資料通道上跑 SDK 的 `StreamTransfer`。
//
// 階段一只**收**：送檔仍一律用舊格式，新的收方先準備好。依第一個位元組分流在 `DataChannelReceiver`（0xCB 才進來這裡）。
//
// 🔴 這一版的暫存是記憶體（上限 {@link DC_STREAM_MAX_ENTRY_BYTES}）：落盤的暫存（OPFS／Tauri）之後補上。
//    能力宣告 `s1` 因此就代表「新格式、單檔 100 MiB 以內」；落盤補上後另宣告新的能力字串，
//    送方只在對方宣告過、而且檔案不超過那個能力的上限時才用新格式（ADR-0433 實作紀錄）。
import { MemoryStreamingStore, StreamTransfer, type ByteChannel, type ReceivedEntry, type StreamReceiveProgress } from "@cinderous/client/transfer";
import { DC_STREAM_PURPOSE, type ReceivedFile } from "./datachannel.js";

// 引擎不直接相依 SDK：送方（階段二）與測試要用的從這裡轉出
export { StreamTransfer, bytesEntry as streamBytesEntry } from "@cinderous/client/transfer";

/** 小檔直接在記憶體交出（同舊格式的落盤門檻 ADR-0347） */
export const DC_STREAM_INLINE_BYTES = 8 * 1024 * 1024;
/** 這一版收得下的單檔上限（同舊格式退回記憶體時的上限） */
export const DC_STREAM_MAX_ENTRY_BYTES = 100 * 1024 * 1024;

export interface DcStreamHandlers {
  onFile(file: ReceivedFile): void;
  /** 收檔進度（ADR-0363）：`received` 含續傳之前已有的部分。次數多，節流是呼叫端的事 */
  onProgress?(id: string, received: number, size: number): void;
  onError?(reason: string): void;
}

export interface DcStream {
  /** `DataChannelReceiver` 分流過來的 0xCB 框 */
  feed(bytes: Uint8Array): void;
  /** 通道關了：進行中的工作階段算中斷 */
  close(): void;
}

/** 對方 meta 是遠端可控：只取字串、限長度 */
function metaString(meta: Record<string, unknown>, key: string, max: number): string | undefined {
  const v = meta[key];
  return typeof v === "string" ? v.slice(0, max) : undefined;
}

/**
 * 為一條 P2P 通道建立新格式的收方。`send` 送回 `StreamTransfer` 的控制框（通道沒開就丟掉）。
 */
export function createDcStream(peerPk: string, send: (data: Uint8Array) => void, handlers: DcStreamHandlers): DcStream {
  const messageListeners = new Set<(data: Uint8Array) => void>();
  const closeListeners = new Set<() => void>();
  const channel: ByteChannel = {
    peerPublicKey: peerPk,
    send: async (data) => send(data),
    onMessage: (listener) => {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    onClose: (listener) => {
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },
  };
  const stream = StreamTransfer.for(channel);
  stream.handle(DC_STREAM_PURPOSE, {
    store: new MemoryStreamingStore(),
    inlineBytes: DC_STREAM_INLINE_BYTES,
    maxEntryBytes: DC_STREAM_MAX_ENTRY_BYTES,
    async onEntry(entry: ReceivedEntry) {
      const bytes = entry.bytes ?? (await entry.read());
      const origin = metaString(entry.meta, "origin", 200);
      handlers.onFile({
        id: entry.id,
        name: metaString(entry.meta, "name", 255) ?? entry.id,
        mime: metaString(entry.meta, "mime", 255) ?? "application/octet-stream",
        size: entry.size,
        bytes,
        ...(origin !== undefined ? { origin } : {}),
      });
    },
    onProgress(progress: StreamReceiveProgress) {
      const e = progress.entry;
      if (e) handlers.onProgress?.(e.id, e.received, e.size);
    },
  });
  return {
    feed(bytes) {
      for (const listener of messageListeners) listener(bytes);
    },
    close() {
      for (const listener of closeListeners) listener();
    },
  };
}
