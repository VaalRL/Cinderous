// 新格式收檔的落盤暫存（ADR-0433 階段二）：SDK `StreamingFileStore` 的 OPFS 實作。
//
// - 暫存檔放在收檔暫存區（`cinder-inbox`），檔名 `stream-<雜湊>.part`：開機清理（`sweepInboxFiles`，24 小時）會順便收掉
//   沒傳完、也沒人續傳的半截檔。
// - 同一個檔案的寫入**共用一個開著的 writable**：OPFS 的 `createWritable({ keepExistingData: true })` 每開一次就把整個檔案
//   複製進交換檔，每一塊都重開會變成 O(n²) 的磁碟寫入。代價是：寫到一半 App 被殺掉，交換檔裡還沒關的部分會丟掉，
//   下次續傳從上一次關檔的位置開始（不會錯，只是重送一段）。
// - 讀（續傳重算雜湊、收齊後複製進落腳處）之前先關檔，讀到的才是寫進去的內容。
// - 不實作 `commit`：收齊後由 `dc-stream` 複製進 App 原本的落腳處，SDK 接著呼叫 `delete` 刪掉暫存。

import type { StreamingFileStore } from "@cinderous/core";
import { hasOpfs } from "./opfs-archive.js";
import { inboxDir } from "./opfs-file-sink.js";

/** SDK 給的 key 是整檔雜湊（hex）；仍消毒以杜絕路徑穿越 */
function stagedName(key: string): string {
  return `stream-${key.replace(/[^A-Za-z0-9]/g, "_").slice(0, 96) || "x"}.part`;
}

interface OpenWrite {
  writable: FileSystemWritableFileStream;
  size: number;
}

class OpfsStreamStore implements StreamingFileStore {
  readonly #open = new Map<string, Promise<OpenWrite>>();

  async #flush(key: string): Promise<void> {
    const pending = this.#open.get(key);
    if (!pending) return;
    this.#open.delete(key);
    try {
      await (await pending).writable.close();
    } catch {
      /* 開檔失敗或已關：照實際檔案大小算 */
    }
  }

  async #fileSize(key: string): Promise<number> {
    try {
      const dir = await inboxDir();
      return (await (await dir.getFileHandle(stagedName(key))).getFile()).size;
    } catch {
      return 0;
    }
  }

  async size(key: string): Promise<number> {
    const pending = this.#open.get(key);
    if (pending) {
      try {
        return (await pending).size;
      } catch {
        this.#open.delete(key);
      }
    }
    return this.#fileSize(key);
  }

  async append(key: string, bytes: Uint8Array): Promise<void> {
    let pending = this.#open.get(key);
    if (!pending) {
      pending = (async () => {
        const dir = await inboxDir();
        const handle = await dir.getFileHandle(stagedName(key), { create: true });
        const size = (await handle.getFile()).size;
        const writable = await handle.createWritable({ keepExistingData: true });
        await writable.seek(size);
        return { writable, size };
      })();
      this.#open.set(key, pending);
      pending.catch(() => this.#open.delete(key));
    }
    const open = await pending;
    await open.writable.write(bytes as Uint8Array<ArrayBuffer>);
    open.size += bytes.length;
  }

  async read(key: string): Promise<Uint8Array> {
    return this.readRange(key, 0, await this.size(key));
  }

  async readRange(key: string, offset: number, length: number): Promise<Uint8Array> {
    await this.#flush(key);
    const dir = await inboxDir();
    const file = await (await dir.getFileHandle(stagedName(key))).getFile();
    return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
  }

  async delete(key: string): Promise<void> {
    const pending = this.#open.get(key);
    this.#open.delete(key);
    if (pending) {
      try {
        await (await pending).writable.abort();
      } catch {
        /* 已關 */
      }
    }
    try {
      const dir = await inboxDir();
      await dir.removeEntry(stagedName(key));
    } catch {
      /* 已不在 */
    }
  }
}

/** 沒有 OPFS（Node、舊 webview）回 `undefined`：呼叫端改用記憶體暫存（能力只宣告 `s1`） */
export function opfsStreamStore(): StreamingFileStore | undefined {
  if (!hasOpfs()) return undefined;
  return new OpfsStreamStore();
}
