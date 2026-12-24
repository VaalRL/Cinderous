// ADR-0433 階段二：新格式收檔的 OPFS 落盤暫存。假 OPFS 照真的行為：writable 寫進交換檔，close 才生效、abort 就丟。
import { afterEach, describe, expect, it } from "vitest";
import { opfsStreamStore } from "./opfs-stream-store.js";

function fakeOpfs() {
  const files = new Map<string, Uint8Array>();
  let opens = 0;
  const handle = (name: string) => ({
    getFile: async () => {
      const data = files.get(name) ?? new Uint8Array();
      return { size: data.length, lastModified: Date.now(), slice: (a: number, b: number) => ({ arrayBuffer: async () => data.slice(a, b).buffer }) };
    },
    createWritable: async ({ keepExistingData }: { keepExistingData?: boolean } = {}) => {
      opens += 1;
      let swap = keepExistingData ? (files.get(name) ?? new Uint8Array()).slice() : new Uint8Array();
      let pos = 0;
      return {
        seek: async (p: number) => void (pos = p),
        write: async (chunk: Uint8Array) => {
          const next = new Uint8Array(Math.max(swap.length, pos + chunk.length));
          next.set(swap);
          next.set(chunk, pos);
          swap = next;
          pos += chunk.length;
        },
        close: async () => void files.set(name, swap),
        abort: async () => {},
      };
    },
  });
  const dir = {
    getFileHandle: async (name: string, opts?: { create?: boolean }) => {
      if (!files.has(name)) {
        if (!opts?.create) throw new Error("NotFound");
        files.set(name, new Uint8Array());
      }
      return handle(name);
    },
    removeEntry: async (name: string) => {
      if (!files.delete(name)) throw new Error("NotFound");
    },
    getDirectoryHandle: async () => dir,
  };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { storage: { getDirectory: async () => dir } } });
  return { files, opens: () => opens };
}

afterEach(() => {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: undefined });
});

const bytes = (...xs: number[]) => new Uint8Array(xs);

describe("opfsStreamStore（ADR-0433 階段二）", () => {
  it("沒有 OPFS → undefined（呼叫端改用記憶體暫存）", () => {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
    expect(opfsStreamStore()).toBeUndefined();
  });

  it("連續 append 共用一個 writable（不是每塊重開）；readRange 先關檔再讀", async () => {
    const fs = fakeOpfs();
    const store = opfsStreamStore()!;
    await store.append("ab12", bytes(1, 2));
    await store.append("ab12", bytes(3));
    await store.append("ab12", bytes(4, 5));
    expect(fs.opens()).toBe(1);
    expect(await store.size("ab12")).toBe(5);
    expect([...(await store.readRange("ab12", 1, 3))]).toEqual([2, 3, 4]);
    expect([...fs.files.keys()]).toEqual(["stream-ab12.part"]);
  });

  it("關檔後再 append（續傳）：接在後面", async () => {
    fakeOpfs();
    const store = opfsStreamStore()!;
    await store.append("k", bytes(1, 2));
    expect([...(await store.read("k"))]).toEqual([1, 2]);
    await store.append("k", bytes(3));
    expect([...(await store.read("k"))]).toEqual([1, 2, 3]);
  });

  it("App 被殺（沒關檔）：新的 store 看到的是上次關檔時的大小，續傳從那裡開始", async () => {
    fakeOpfs();
    const first = opfsStreamStore()!;
    await first.append("k", bytes(1, 2));
    await first.readRange("k", 0, 2); // 關檔
    await first.append("k", bytes(3, 4)); // 還在交換檔
    const second = opfsStreamStore()!;
    expect(await second.size("k")).toBe(2);
  });

  it("delete：丟掉還沒關的寫入並刪檔；刪不存在的不拋", async () => {
    const fs = fakeOpfs();
    const store = opfsStreamStore()!;
    await store.append("k", bytes(9));
    await store.delete("k");
    expect(fs.files.size).toBe(0);
    expect(await store.size("k")).toBe(0);
    await expect(store.delete("nope")).resolves.toBeUndefined();
  });

  it("key 消毒：不能跳出暫存區", async () => {
    const fs = fakeOpfs();
    const store = opfsStreamStore()!;
    await store.append("../../etc", bytes(1));
    expect([...fs.files.keys()]).toEqual(["stream-______etc.part"]);
  });
});
