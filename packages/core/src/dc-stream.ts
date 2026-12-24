// P2P 檔案傳輸的新格式（ADR-0433）：在既有的 "buddy" 資料通道上跑 SDK 的 `StreamTransfer`。
//
// - 收：依第一個位元組分流在 `DataChannelReceiver`（0xCB 才進來這裡）。
//   暫存：有落盤暫存（OPFS）就用它（能力 `s2`，單檔上限同舊格式 1 GiB）；沒有就在記憶體（能力 `s1`，100 MiB）。
//   收齊、校驗過的大檔再複製進 App 原本的收檔落腳處（`OpenFileSink`：OPFS／Tauri 原生暫存區），之後的另存流程不變。
// - 送（階段二）：對方宣告過能力、檔案又不超過那個能力的上限時才用新格式（見 `streamLimitFor`）。
import {
  MemoryStreamingStore,
  StreamTransfer,
  hashSource,
  type ByteChannel,
  type ReceivedEntry,
  type StreamEntryHeader,
  type StreamEntry,
  type StreamingFileStore,
  type StreamReceiveProgress,
} from "@cinderous/client/transfer";
import {
  DC_STREAM_CAPABILITY,
  DC_STREAM_CAPABILITY_DISK,
  DC_STREAM_PURPOSE,
  type OpenFileSink,
  type OutgoingFileStream,
  type ReceivedFile,
} from "./datachannel.js";

// 引擎不直接相依 SDK：測試要用的從這裡轉出
export {
  StreamTransfer,
  StreamInterruptedError,
  MemoryStreamingStore,
  bytesEntry as streamBytesEntry,
  type StreamingFileStore,
} from "@cinderous/client/transfer";

/** 小檔直接在記憶體交出（同舊格式的落盤門檻 ADR-0347） */
export const DC_STREAM_INLINE_BYTES = 8 * 1024 * 1024;
/** 記憶體暫存（能力 `s1`）的單檔上限（同舊格式退回記憶體時的上限） */
export const DC_STREAM_MAX_ENTRY_BYTES = 100 * 1024 * 1024;
/** 落盤暫存（能力 `s2`）的單檔上限：同舊格式（ADR-0349） */
export const DC_STREAM_DISK_MAX_ENTRY_BYTES = 1024 * 1024 * 1024;
/** 從暫存複製進落腳處時一次讀多少 */
const COPY_CHUNK_BYTES = 1024 * 1024;

/** 這一端宣告的能力：有落盤暫存就兩個都宣告 */
export function dcStreamCapabilities(hasDiskStore: boolean): string[] {
  return hasDiskStore ? [DC_STREAM_CAPABILITY, DC_STREAM_CAPABILITY_DISK] : [DC_STREAM_CAPABILITY];
}

/** 對方宣告的能力能收多大的檔（新格式）；0＝不能用新格式 */
export function streamLimitFor(peerCaps: readonly string[], hasOrigin = false): number {
  // 儲存槽檔案（帶 origin，ADR-0161）收方一律放記憶體：落盤的 1 GiB 上限不適用，
  // 超過 100 MiB 的改走舊格式，不要整個傳完才被拒（審查 2026-12-23）
  if (peerCaps.includes(DC_STREAM_CAPABILITY_DISK)) return hasOrigin ? DC_STREAM_MAX_ENTRY_BYTES : DC_STREAM_DISK_MAX_ENTRY_BYTES;
  if (peerCaps.includes(DC_STREAM_CAPABILITY)) return DC_STREAM_MAX_ENTRY_BYTES;
  return 0;
}

/**
 * 每個對象各自一組暫存 key：落盤暫存以整檔雜湊為 key，兩個人同時傳同一個檔案會寫進同一個暫存檔、
 * 互相看到對方的續傳位置（審查 2026-12-23）。前綴取公鑰前 16 個 hex（64 位元），暫存檔名仍短於上限。
 */
export function scopeStreamStore(store: StreamingFileStore, peerPk: string): StreamingFileStore {
  const k = (id: string) => `${peerPk.slice(0, 16)}_${id}`;
  const scoped: StreamingFileStore = {
    size: (id) => store.size(k(id)),
    append: (id, bytes) => store.append(k(id), bytes),
    read: (id) => store.read(k(id)),
    readRange: (id, offset, length) => store.readRange(k(id), offset, length),
    delete: (id) => store.delete(k(id)),
  };
  if (store.commit) scoped.commit = (id, info) => store.commit!(k(id), info);
  if (store.localPath) scoped.localPath = (id) => store.localPath!(k(id));
  return scoped;
}

export interface DcStreamHandlers {
  onFile(file: ReceivedFile): void;
  /** 收檔進度（ADR-0363）：`received` 含續傳之前已有的部分。次數多，節流是呼叫端的事 */
  onProgress?(id: string, received: number, size: number): void;
  onError?(reason: string): void;
}

export interface DcStreamOptions {
  /** 落盤暫存；省略＝記憶體（單檔上限 {@link DC_STREAM_MAX_ENTRY_BYTES}） */
  store?: StreamingFileStore;
  /** 收齊的大檔放哪裡（同舊格式的 `OpenFileSink`）；省略或回 null＝讀進記憶體交出 */
  openSink?: OpenFileSink;
}

export interface DcStreamSendJob {
  id: string;
  file: OutgoingFileStream;
  origin?: string;
}

export interface DcStream {
  /** `DataChannelReceiver` 分流過來的 0xCB 框 */
  feed(bytes: Uint8Array): void;
  /**
   * 用新格式送一個檔。中斷丟 `StreamInterruptedError`（呼叫端排回去重送：大檔會續傳）；
   * 對方拒收或校驗失敗丟一般的 Error。
   */
  sendFile(job: DcStreamSendJob, onProgress?: (sent: number, size: number) => void): Promise<void>;
  /** 通道關了：進行中的工作階段算中斷 */
  close(): void;
}

/** 對方 meta 是遠端可控：只取字串、限長度 */
function metaString(meta: Record<string, unknown>, key: string, max: number): string | undefined {
  const v = meta[key];
  return typeof v === "string" ? v.slice(0, max) : undefined;
}

/** 收齊的大檔複製進落腳處；落腳處不收（回 null）就回 undefined，呼叫端改讀進記憶體 */
async function copyToSink(entry: ReceivedEntry, openSink: OpenFileSink, meta: { name: string; mime: string }) {
  const sink = await openSink({ id: entry.id, name: meta.name, mime: meta.mime, size: entry.size });
  if (!sink) return undefined;
  try {
    for (let offset = 0; offset < entry.size; offset += COPY_CHUNK_BYTES) {
      await sink.write(offset, await entry.readRange(offset, Math.min(COPY_CHUNK_BYTES, entry.size - offset)));
    }
    return await sink.close();
  } catch (error) {
    sink.abort();
    throw error;
  }
}

/**
 * 為一條 P2P 通道建立新格式的收方與送方。`send` 送出 `StreamTransfer` 的框；
 * 要做背壓（通道緩衝滿了就等），否則大檔會把通道的緩衝撐爆。
 */
export function createDcStream(
  peerPk: string,
  send: (data: Uint8Array) => Promise<void> | void,
  handlers: DcStreamHandlers,
  opts: DcStreamOptions = {},
): DcStream {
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
    store: opts.store ? scopeStreamStore(opts.store, peerPk) : new MemoryStreamingStore(),
    inlineBytes: DC_STREAM_INLINE_BYTES,
    maxEntryBytes: opts.store ? DC_STREAM_DISK_MAX_ENTRY_BYTES : DC_STREAM_MAX_ENTRY_BYTES,
    // 儲存槽檔案收方放記憶體：超過 100 MiB 的在送資料之前就拒收（審查 2026-12-23）
    accept(header: StreamEntryHeader) {
      return !(metaString(header.meta, "origin", 200) !== undefined && header.size > DC_STREAM_MAX_ENTRY_BYTES);
    },
    async onEntry(entry: ReceivedEntry) {
      const origin = metaString(entry.meta, "origin", 200);
      const name = metaString(entry.meta, "name", 255) ?? entry.id;
      const mime = metaString(entry.meta, "mime", 255) ?? "application/octet-stream";
      const base = { id: entry.id, name, mime, size: entry.size, ...(origin !== undefined ? { origin } : {}) };
      // 儲存槽檔案（帶 origin，ADR-0161）與小檔走記憶體：同舊格式
      if (!entry.bytes && origin === undefined && opts.openSink) {
        const sink = await copyToSink(entry, opts.openSink, { name, mime });
        if (sink) {
          handlers.onFile({ ...base, sink });
          return;
        }
      }
      if (!entry.bytes && entry.size > DC_STREAM_MAX_ENTRY_BYTES) throw new Error("沒有落腳處放這麼大的檔案");
      handlers.onFile({ ...base, bytes: entry.bytes ?? (await entry.read()) });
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
    async sendFile(job, onProgress) {
      const source = { size: job.file.size, read: (offset: number, length: number) => job.file.slice(offset, length) };
      const entry: StreamEntry = {
        id: job.id,
        size: job.file.size,
        sha256: await hashSource(source),
        meta: { name: job.file.name, mime: job.file.mime, ...(job.origin !== undefined ? { origin: job.origin } : {}) },
        read: source.read,
      };
      const result = await stream.send([entry], {
        purpose: DC_STREAM_PURPOSE,
        count: 1,
        bytes: entry.size,
        onProgress: (p) => onProgress?.(Math.min(p.bytes, entry.size), entry.size),
      });
      const r = result.results[0];
      if (r?.status === "failed") throw new Error(`對方沒收下：${r.reason}`);
      onProgress?.(entry.size, entry.size);
    },
    close() {
      for (const listener of closeListeners) listener();
    },
  };
}
