// ADR-0433 階段一：新格式（SDK StreamTransfer）的收方。送方用真的 SDK StreamTransfer，經假通道接到 createDcStream。
import { bytesEntry, StreamTransfer, type ByteChannel, type StreamEntry } from "@cinderous/client/transfer";
import { describe, expect, it } from "vitest";
import { DataChannelReceiver, DC_STREAM_CAPABILITY, DC_STREAM_PURPOSE, encodeDcPresence, FRAME_STREAM, type ReceivedFile } from "./datachannel.js";
import { createDcStream, DC_STREAM_MAX_ENTRY_BYTES } from "./dc-stream.js";

/** 送方的通道 ⇄ App 的 DataChannelReceiver（分流）⇄ createDcStream */
function wire() {
  const files: ReceivedFile[] = [];
  const progress: [string, number, number][] = [];
  const errors: string[] = [];
  const senderListeners = new Set<(d: Uint8Array) => void>();
  const toSender = (data: Uint8Array) => queueMicrotask(() => senderListeners.forEach((l) => l(data)));
  const stream = createDcStream("peer", toSender, {
    onFile: (f) => files.push(f),
    onProgress: (id, r, s) => progress.push([id, r, s]),
  });
  const rx = new DataChannelReceiver({ onStreamFrame: (b) => stream.feed(b), onError: (e) => errors.push(e) });
  const senderChannel: ByteChannel = {
    peerPublicKey: "me",
    send: async (data) => {
      const copy = data.slice();
      queueMicrotask(() => rx.receive(copy.buffer));
    },
    onMessage: (l) => {
      senderListeners.add(l);
      return () => senderListeners.delete(l);
    },
  };
  return { files, progress, errors, sender: StreamTransfer.for(senderChannel), stream };
}

describe("新格式收檔（ADR-0433 階段一）", () => {
  it("小檔：交出位元組、名稱、類型、origin；進度回報", async () => {
    const { files, progress, errors, sender } = wire();
    const bytes = new TextEncoder().encode("你好 cinder");
    const result = await sender.send([bytesEntry("tid-1", bytes, { name: "a.txt", mime: "text/plain", origin: "slot:9" })], { purpose: DC_STREAM_PURPOSE });
    expect(result.results).toEqual([{ status: "ok" }]);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ id: "tid-1", name: "a.txt", mime: "text/plain", size: bytes.length, origin: "slot:9" });
    expect(new TextDecoder().decode(files[0]!.bytes)).toBe("你好 cinder");
    expect(progress.at(-1)?.[0]).toBe("tid-1");
    expect(errors).toEqual([]);
  });

  it("超過 inline 門檻的大檔（9 MiB）：經暫存收完，照樣交出整份位元組", async () => {
    const { files, sender } = wire();
    const bytes = new Uint8Array(9 * 1024 * 1024).map((_, i) => i % 251);
    const result = await sender.send([bytesEntry("big", bytes, { name: "big.bin", mime: "application/octet-stream" })], { purpose: DC_STREAM_PURPOSE });
    expect(result.results).toEqual([{ status: "ok" }]);
    expect(files[0]!.size).toBe(bytes.length);
    expect(files[0]!.bytes).toEqual(bytes);
  }, 30_000);

  it("超過這一版的上限：拒收，不交出檔案", async () => {
    const { files, sender } = wire();
    const huge: StreamEntry = { id: "huge", size: DC_STREAM_MAX_ENTRY_BYTES + 1, sha256: "0".repeat(64), read: async (_o, n) => new Uint8Array(n) };
    const result = await sender.send([huge], { purpose: DC_STREAM_PURPOSE });
    expect(result.results[0]!.status).not.toBe("ok");
    expect(files).toEqual([]);
  });

  it("對方的 meta 不可信：不是字串的欄位忽略、過長截斷", async () => {
    const { files, sender } = wire();
    await sender.send([bytesEntry("m", new Uint8Array([1]), { name: "x".repeat(1000), mime: 42, origin: { evil: true } })], { purpose: DC_STREAM_PURPOSE });
    expect(files[0]!.name).toHaveLength(255);
    expect(files[0]!.mime).toBe("application/octet-stream");
    expect(files[0]).not.toHaveProperty("origin");
  });

  it("別的用途沒有人處理：拒收", async () => {
    const { files, sender } = wire();
    await expect(sender.send([bytesEntry("o", new Uint8Array([1]))], { purpose: "other" })).rejects.toThrow();
    expect(files).toEqual([]);
  });
});

describe("資料通道分流與能力宣告（ADR-0433）", () => {
  it("0xCB 框交給 onStreamFrame；不認得的第一個位元組安靜丟掉、不報錯", () => {
    const frames: Uint8Array[] = [];
    const errors: string[] = [];
    const rx = new DataChannelReceiver({ onStreamFrame: (b) => frames.push(b), onError: (e) => errors.push(e) });
    rx.receive(new Uint8Array([FRAME_STREAM, 1, 2]));
    rx.receive(new Uint8Array([0x42, 1, 2]));
    expect(frames).toHaveLength(1);
    expect(errors).toEqual([]);
    // 沒接 onStreamFrame（不會發生在新版，但不能報 ⚠）
    const quiet = new DataChannelReceiver({ onError: (e) => errors.push(e) });
    quiet.receive(new Uint8Array([FRAME_STREAM, 0]));
    expect(errors).toEqual([]);
  });

  it("presence 帶 fx：收方拿得到（過濾非字串、過長）；沒帶時沒有這個欄位", () => {
    const seen: unknown[] = [];
    const rx = new DataChannelReceiver({ onPresence: (p) => seen.push(p) });
    rx.receive(encodeDcPresence("online", "", "", 300_000, [DC_STREAM_CAPABILITY]));
    rx.receive(JSON.stringify({ t: "presence", s: "online", m: "", np: "", fx: [1, "x".repeat(40), "s1"] }));
    rx.receive(encodeDcPresence("away", "", ""));
    expect(seen[0]).toEqual({ s: "online", m: "", np: "", hb: 300_000, fx: ["s1"] });
    expect(seen[1]).toEqual({ s: "online", m: "", np: "", fx: ["s1"] });
    expect(seen[2]).toEqual({ s: "away", m: "", np: "" });
  });

  it("舊版讀者：presence 多了 fx 照樣解析（只取 s／m／np／hb）", () => {
    const msg = JSON.parse(encodeDcPresence("online", "m", "np", 1000, ["s1"])) as Record<string, unknown>;
    expect(msg).toMatchObject({ t: "presence", s: "online", m: "m", np: "np", hb: 1000 });
  });
});

describe("新格式階段二（ADR-0433）", () => {
  it("能力與上限：s2 → 1 GiB、只有 s1 → 100 MiB、都沒有 → 0", async () => {
    const { streamLimitFor, dcStreamCapabilities, DC_STREAM_DISK_MAX_ENTRY_BYTES } = await import("./dc-stream.js");
    expect(streamLimitFor(["s1", "s2"])).toBe(DC_STREAM_DISK_MAX_ENTRY_BYTES);
    expect(streamLimitFor(["s1"])).toBe(DC_STREAM_MAX_ENTRY_BYTES);
    expect(streamLimitFor([])).toBe(0);
    expect(dcStreamCapabilities(true)).toEqual(["s1", "s2"]);
    expect(dcStreamCapabilities(false)).toEqual(["s1"]);
    // 儲存槽檔案（帶 origin）收方放記憶體：不適用落盤的 1 GiB
    expect(streamLimitFor(["s1", "s2"], true)).toBe(DC_STREAM_MAX_ENTRY_BYTES);
  });

  it("落盤暫存依對象分開：兩個人同時傳同一個檔案（同一個雜湊）不會寫進同一份暫存", async () => {
    const { MemoryStreamingStore, scopeStreamStore } = await import("./dc-stream.js");
    const shared = new MemoryStreamingStore();
    const alice = scopeStreamStore(shared, "a".repeat(64));
    const carol = scopeStreamStore(shared, "c".repeat(64));
    await alice.append("same-sha", new Uint8Array([1, 2, 3]));
    await carol.append("same-sha", new Uint8Array([9]));
    expect(await alice.size("same-sha")).toBe(3);
    expect(await carol.size("same-sha")).toBe(1);
    expect([...(await alice.read("same-sha"))]).toEqual([1, 2, 3]);
    await carol.delete("same-sha");
    expect(await alice.size("same-sha")).toBe(3);
  });

  /** 兩個 createDcStream 互接：A 送、B 收 */
  function pair(bOpts: Parameters<typeof createDcStream>[3] = {}) {
    const files: ReceivedFile[] = [];
    let a!: ReturnType<typeof createDcStream>;
    let b!: ReturnType<typeof createDcStream>;
    a = createDcStream("b", (d) => {
      const copy = d.slice();
      queueMicrotask(() => b.feed(copy));
    }, { onFile: () => {} });
    b = createDcStream("a", (d) => {
      const copy = d.slice();
      queueMicrotask(() => a.feed(copy));
    }, { onFile: (f) => files.push(f) }, bOpts);
    return { a, b, files };
  }

  it("sendFile：小檔送到對方，名稱、類型、origin 帶過去，進度到 100%", async () => {
    const { a, files } = pair();
    const bytes = new TextEncoder().encode("hi there");
    const progress: number[] = [];
    await a.sendFile({ id: "t1", file: { name: "h.txt", mime: "text/plain", size: bytes.length, slice: async (o, l) => bytes.subarray(o, o + l) }, origin: "slot:1" }, (s) => progress.push(s));
    expect(files[0]).toMatchObject({ id: "t1", name: "h.txt", mime: "text/plain", origin: "slot:1", size: bytes.length });
    expect(new TextDecoder().decode(files[0]!.bytes)).toBe("hi there");
    expect(progress.at(-1)).toBe(bytes.length);
  });

  it("有落盤暫存＋落腳處：大檔（9 MiB）收齊後複製進落腳處，交出 sink 而不是位元組", async () => {
    const { MemoryStreamingStore } = await import("./dc-stream.js");
    const written = new Map<number, Uint8Array>();
    let closed = false;
    const { a, files } = pair({
      store: new MemoryStreamingStore(),
      openSink: () => ({
        write: (offset, chunk) => void written.set(offset, chunk.slice()),
        close: () => {
          closed = true;
          return { handle: "inbox-1.part" };
        },
        abort: () => {},
      }),
    });
    const bytes = new Uint8Array(9 * 1024 * 1024).map((_, i) => i % 253);
    await a.sendFile({ id: "big", file: { name: "big.bin", mime: "application/octet-stream", size: bytes.length, slice: async (o, l) => bytes.subarray(o, o + l) } });
    expect(files[0]).toMatchObject({ id: "big", size: bytes.length, sink: { handle: "inbox-1.part" } });
    expect(files[0]!.bytes).toBeUndefined();
    expect(closed).toBe(true);
    const total = [...written.values()].reduce((n, c) => n + c.length, 0);
    expect(total).toBe(bytes.length);
    expect(Buffer.from(written.get(1024 * 1024)!).equals(Buffer.from(bytes.subarray(1024 * 1024, 2 * 1024 * 1024)))).toBe(true);
  });

  it("帶 origin 的大檔（儲存槽，ADR-0161）：不進落腳處，照舊交出位元組", async () => {
    const { MemoryStreamingStore } = await import("./dc-stream.js");
    let opened = false;
    const { a, files } = pair({
      store: new MemoryStreamingStore(),
      openSink: () => {
        opened = true;
        return null;
      },
    });
    const bytes = new Uint8Array(9 * 1024 * 1024);
    await a.sendFile({ id: "slot", origin: "slot:2", file: { name: "s.bin", mime: "x/y", size: bytes.length, slice: async (o, l) => bytes.subarray(o, o + l) } });
    expect(opened).toBe(false);
    expect(files[0]!.bytes?.length).toBe(bytes.length);
  });

  it("帶 origin 又超過 100 MiB：送資料之前就拒收（只讀了算雜湊那一遍）", async () => {
    const { MemoryStreamingStore } = await import("./dc-stream.js");
    const { a, files } = pair({ store: new MemoryStreamingStore(), openSink: () => null });
    const size = DC_STREAM_MAX_ENTRY_BYTES + 1;
    let read = 0;
    const file = {
      name: "s.bin",
      mime: "x/y",
      size,
      slice: async (_o: number, l: number) => {
        read += l;
        return new Uint8Array(l);
      },
    };
    await expect(a.sendFile({ id: "slot-big", origin: "slot:3", file })).rejects.toThrow(/對方沒收下/);
    expect(files).toEqual([]);
    expect(read).toBeLessThanOrEqual(size);
  });
});
