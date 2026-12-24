import { afterEach, describe, expect, it, vi } from "vitest";
import { FileSourceUnavailableError, generateSecretKey, getPublicKey } from "@cinderous/core";
import { WebRtcTransfer } from "./webrtc.js";
import type { OpenFileSink, ReceivedFile } from "@cinderous/core";

// 最小 RTCPeerConnection 樁：捕捉最後建立的 pc/dc，供測試手動觸發開/關/失敗（node 無真實 WebRTC）。
let lastDc: FakeDc | undefined;
let lastPc: FakePc | undefined;
class FakeDc {
  readyState = "connecting";
  binaryType = "";
  onmessage: ((e: unknown) => void) | null = null;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    lastDc = this;
  }
  send(): void {}
  close(): void {}
}
class FakePc {
  onicecandidate: unknown = null;
  onconnectionstatechange: (() => void) | null = null;
  ondatachannel: unknown = null;
  connectionState = "new";
  constructor() {
    lastPc = this;
  }
  createDataChannel(): FakeDc {
    return new FakeDc();
  }
  async createOffer(): Promise<{ type: string; sdp: string }> {
    return { type: "offer", sdp: "" };
  }
  async createAnswer(): Promise<{ type: string; sdp: string }> {
    return { type: "answer", sdp: "" };
  }
  async setLocalDescription(): Promise<void> {}
  async setRemoteDescription(): Promise<void> {}
  async addIceCandidate(): Promise<void> {}
  close(): void {}
}

describe("WebRtcTransfer 直連狀態回報（ADR-0213）", () => {
  afterEach(() => vi.unstubAllGlobals());

  const mk = () => {
    vi.stubGlobal("RTCPeerConnection", FakePc);
    lastDc = undefined;
    lastPc = undefined;
    const events: Array<[string, boolean]> = [];
    const sk = generateSecretKey();
    const peer = getPublicKey(generateSecretKey());
    const t = new WebRtcTransfer(sk, {
      publishSignal: () => {},
      onOutgoingProgress: () => {},
      onIncoming: () => {},
      onError: () => {},
      onConnectionState: (pk, c) => events.push([pk, c]),
    });
    // connect() → startOffer 同步建立資料通道並掛好 onopen/onclose 與 pc.onconnectionstatechange。
    t.connect(peer);
    return { peer, events };
  };

  it("資料通道開啟 → onConnectionState(peer, true)（直連可用）", () => {
    const { peer, events } = mk();
    lastDc!.readyState = "open";
    lastDc!.onopen!();
    expect(events).toContainEqual([peer, true]);
  });

  it("資料通道關閉 → onConnectionState(peer, false)（直連中斷）", () => {
    const { peer, events } = mk();
    lastDc!.onclose!();
    expect(events).toContainEqual([peer, false]);
  });

  it("連線失敗（pc connectionState=failed）→ onConnectionState(peer, false)（降級走 relay）", () => {
    const { peer, events } = mk();
    lastPc!.connectionState = "failed";
    lastPc!.onconnectionstatechange!();
    expect(events).toContainEqual([peer, false]);
  });
});

// ── 網路斷掉後自己接回來（真機驗收 2026-12-24）──
//
// 關 Wi-Fi 再打開，資料通道常常還停在 `open`、底層連線卻已經死了。只看 `readyState` 會以為還活著：
// 開對話不重談、送檔寫進死掉的通道停在 0%，要重開 App 才好。
class StablePc extends FakePc {
  signalingState = "stable"; // startOffer 只在 stable 時送出 offer
}

describe("WebRtcTransfer 連線死掉後重談", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const mk = () => {
    vi.stubGlobal("RTCPeerConnection", StablePc);
    lastDc = undefined;
    lastPc = undefined;
    const events: Array<[string, boolean]> = [];
    let signals = 0;
    const sk = generateSecretKey();
    const peer = getPublicKey(generateSecretKey());
    const t = new WebRtcTransfer(sk, {
      publishSignal: () => void (signals += 1),
      onOutgoingProgress: () => {},
      onIncoming: () => {},
      onError: () => {},
      onConnectionState: (pk, c) => events.push([pk, c]),
    });
    t.connect(peer);
    const firstPc = lastPc!;
    lastDc!.readyState = "open";
    lastDc!.onopen!();
    return { t, peer, events, firstPc, signals: () => signals };
  };
  const flushPromises = () => new Promise((r) => setTimeout(r, 0));

  it("disconnected 撐過寬限期 → 判死、報直連中斷；通道就算還 open 也不算可用", () => {
    vi.useFakeTimers();
    const { t, peer, events, firstPc } = mk();
    firstPc.connectionState = "disconnected";
    firstPc.onconnectionstatechange!();
    expect(t.hasOpenChannel(peer)).toBe(true); // 寬限期內：可能只是抖一下
    vi.advanceTimersByTime(8_000);
    expect(events.at(-1)).toEqual([peer, false]);
    expect(t.hasOpenChannel(peer)).toBe(false);
  });

  it("寬限期內恢復 connected → 不判死、不換連線", () => {
    vi.useFakeTimers();
    const { t, peer, firstPc } = mk();
    firstPc.connectionState = "disconnected";
    firstPc.onconnectionstatechange!();
    firstPc.connectionState = "connected";
    firstPc.onconnectionstatechange!();
    vi.advanceTimersByTime(20_000);
    expect(t.hasOpenChannel(peer)).toBe(true);
    t.connect(peer);
    expect(lastPc).toBe(firstPc);
  });

  it("判死後重開對話（connect）→ 換新連線送 offer，不被還停在 open 的舊通道擋住", async () => {
    const { t, peer, firstPc, signals } = mk();
    firstPc.connectionState = "failed";
    firstPc.onconnectionstatechange!();
    const before = signals();
    t.connect(peer);
    await flushPromises();
    expect(lastPc).not.toBe(firstPc);
    expect(signals()).toBeGreaterThan(before);
  });

  it("連線死掉時還有檔案在等 → 立刻換新連線重談（不必等使用者重開對話）", async () => {
    const { t, peer, firstPc, signals } = mk();
    // 舊通道還 open，但對方早就收不到了：先排一個檔
    (lastDc as unknown as { bufferedAmount: number }).bufferedAmount = 2 << 20;
    t.sendFile(peer, { name: "a.bin", mime: "x", bytes: new Uint8Array(16_384 * 2) });
    const before = signals();
    firstPc.connectionState = "failed";
    firstPc.onconnectionstatechange!();
    await flushPromises();
    expect(lastPc).not.toBe(firstPc);
    expect(signals()).toBeGreaterThan(before);
  });

  it("開通過的直連死掉 → 不必開對話，幾秒後自己換新連線重談（介面這時停用傳檔，等不到 sendFile）", async () => {
    vi.useFakeTimers();
    const { firstPc, signals } = mk();
    firstPc.connectionState = "failed";
    firstPc.onconnectionstatechange!();
    const before = signals();
    expect(lastPc).toBe(firstPc);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(lastPc).not.toBe(firstPc);
    expect(signals()).toBeGreaterThan(before);
  });

  it("自動重連有上限：一直連不上就停，不會無止盡送信令", async () => {
    vi.useFakeTimers();
    const { firstPc } = mk();
    firstPc.connectionState = "failed";
    firstPc.onconnectionstatechange!();
    const created = new Set<unknown>([firstPc]);
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(130_000);
      created.add(lastPc);
    }
    // 5 次重談 ⇒ 最多 5 條新連線
    expect(created.size).toBeLessThanOrEqual(6);
    const settled = lastPc;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(lastPc).toBe(settled);
  });

  it("從沒連通過的對象失敗 → 不自動重連（對稱型 NAT 之類，重試也是白送信令）", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("RTCPeerConnection", StablePc);
    const t = new WebRtcTransfer(generateSecretKey(), {
      publishSignal: () => {},
      onOutgoingProgress: () => {},
      onIncoming: () => {},
      onError: () => {},
    });
    t.connect(getPublicKey(generateSecretKey()));
    const pc = lastPc!;
    pc.connectionState = "failed";
    pc.onconnectionstatechange!();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(lastPc).toBe(pc);
  });

  it("已判死的連線上送檔 → 不寫進死通道，改重談", async () => {
    const { t, peer, firstPc, signals } = mk();
    const deadDc = lastDc!;
    const sent = vi.spyOn(deadDc, "send");
    firstPc.connectionState = "failed";
    firstPc.onconnectionstatechange!();
    await flushPromises();
    const before = signals();
    const pcBefore = lastPc;
    t.sendFile(peer, { name: "b.bin", mime: "x", bytes: new Uint8Array(100) });
    await flushPromises();
    expect(sent).not.toHaveBeenCalled();
    // 判死當下沒有待送的檔 ⇒ 那時沒重談；這一送才重談
    expect(pcBefore).toBe(firstPc);
    expect(lastPc).not.toBe(firstPc);
    expect(signals()).toBeGreaterThan(before);
  });
});

// ── ADR-0344：ICE 路徑判定（直連 vs 經 TURN 中繼）──
//
// 為什麼要測到這一層：位元組走 TURN 是**按流量計費**的，而 ADR-0243 核可公共 TURN 的成本
// 論證是以通話為基礎。要替大檔把關，前提是程式分辨得出自己在哪條路上。

/** 一張會判成「經中繼」的 stats 圖。 */
const RELAY_STATS = [
  { id: "T1", type: "transport", selectedCandidatePairId: "P1" },
  { id: "P1", type: "candidate-pair", state: "succeeded", localCandidateId: "L1", remoteCandidateId: "R1" },
  { id: "L1", type: "local-candidate", candidateType: "relay" },
  { id: "R1", type: "remote-candidate", candidateType: "srflx" },
];

/** 一張會判成「直連」的 stats 圖。 */
const DIRECT_STATS = [
  { id: "T1", type: "transport", selectedCandidatePairId: "P1" },
  { id: "P1", type: "candidate-pair", state: "succeeded", localCandidateId: "L1", remoteCandidateId: "R1" },
  { id: "L1", type: "local-candidate", candidateType: "srflx" },
  { id: "R1", type: "remote-candidate", candidateType: "srflx" },
];

class StatsPc extends FakePc {
  static stats: unknown[] = DIRECT_STATS;
  getStats(): Promise<unknown[]> {
    return Promise.resolve(StatsPc.stats);
  }
}

describe("WebRtcTransfer ICE 路徑判定（ADR-0344）", () => {
  afterEach(() => vi.unstubAllGlobals());

  const mkStats = () => {
    vi.stubGlobal("RTCPeerConnection", StatsPc);
    lastDc = undefined;
    lastPc = undefined;
    const events: Array<[string, boolean, string | undefined]> = [];
    const sk = generateSecretKey();
    const peer = getPublicKey(generateSecretKey());
    const t = new WebRtcTransfer(sk, {
      publishSignal: () => {},
      onOutgoingProgress: () => {},
      onIncoming: () => {},
      onError: () => {},
      onConnectionState: (pk, c, path) => events.push([pk, c, path]),
    });
    t.connect(peer);
    return { t, peer, events };
  };

  /** 讓通道進入 open 狀態（同 ADR-0213 既有測試的手法）。 */
  const open = () => {
    lastDc!.readyState = "open";
    lastDc!.onopen!();
  };

  it("通道剛開時先誠實回報 unknown（還沒測，不能假裝是直連）", () => {
    StatsPc.stats = DIRECT_STATS;
    const { peer, events } = mkStats();
    open();
    expect(events).toContainEqual([peer, true, "unknown"]);
  });

  it("探測後判為經中繼 → 回報 relay，且 icePath() 查得到", async () => {
    StatsPc.stats = RELAY_STATS;
    const { t, peer, events } = mkStats();
    open();
    expect(await t.refreshIcePath(peer)).toBe("relay");
    expect(t.icePath(peer)).toBe("relay");
    expect(events).toContainEqual([peer, true, "relay"]);
  });

  it("探測後判為直連 → 回報 direct", async () => {
    StatsPc.stats = DIRECT_STATS;
    const { t, peer, events } = mkStats();
    open();
    expect(await t.refreshIcePath(peer)).toBe("direct");
    expect(events).toContainEqual([peer, true, "direct"]);
  });

  it("結果沒變就不重複回報（避免 UI 被同值訊息洗版）", async () => {
    StatsPc.stats = RELAY_STATS;
    const { t, peer, events } = mkStats();
    open();
    await t.refreshIcePath(peer);
    await t.refreshIcePath(peer);
    await t.refreshIcePath(peer);
    expect(events.filter(([, , path]) => path === "relay")).toHaveLength(1);
  });

  it("路徑改變（relay → 打洞成功升級為直連）會再回報一次", async () => {
    StatsPc.stats = RELAY_STATS;
    const { t, peer, events } = mkStats();
    open();
    await t.refreshIcePath(peer);
    StatsPc.stats = DIRECT_STATS;
    expect(await t.refreshIcePath(peer)).toBe("direct");
    expect(events.map(([, , path]) => path)).toEqual(["unknown", "relay", "direct"]);
  });

  it("通道未開 → icePath 為 unknown（沒連上就沒有「路徑」可言）", async () => {
    StatsPc.stats = RELAY_STATS;
    const { t, peer } = mkStats();
    expect(t.icePath(peer)).toBe("unknown");
    expect(await t.refreshIcePath(peer)).toBe("unknown");
  });

  it("通道關閉後路徑歸零，不留下過期的 relay 判定", async () => {
    StatsPc.stats = RELAY_STATS;
    const { t, peer } = mkStats();
    open();
    await t.refreshIcePath(peer);
    expect(t.icePath(peer)).toBe("relay");
    lastDc!.readyState = "closed";
    lastDc!.onclose!();
    expect(t.icePath(peer)).toBe("unknown");
  });

  it("連線失敗後路徑同樣歸零", async () => {
    StatsPc.stats = RELAY_STATS;
    const { t, peer } = mkStats();
    open();
    await t.refreshIcePath(peer);
    lastPc!.connectionState = "failed";
    lastPc!.onconnectionstatechange!();
    lastDc!.readyState = "closed";
    expect(t.icePath(peer)).toBe("unknown");
  });

  it("未知的聯絡人 → unknown，不丟例外", async () => {
    const { t } = mkStats();
    expect(t.icePath("deadbeef")).toBe("unknown");
    expect(await t.refreshIcePath("deadbeef")).toBe("unknown");
  });

  it("排程探測會自動跑（不必手動 refresh）", async () => {
    vi.useFakeTimers();
    try {
      StatsPc.stats = RELAY_STATS;
      const { peer, events } = mkStats();
      open();
      await vi.advanceTimersByTimeAsync(50);
      expect(events).toContainEqual([peer, true, "relay"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("close() 之後排程中的探測不再回報（peer 已丟棄）", async () => {
    vi.useFakeTimers();
    try {
      StatsPc.stats = RELAY_STATS;
      const { t, peer, events } = mkStats();
      open();
      t.close();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(events.some(([, , path]) => path === "relay")).toBe(false);
      expect(t.icePath(peer)).toBe("unknown");
    } finally {
      vi.useRealTimers();
    }
  });

  it("沒有 getStats 的 webview（既有 FakePc）→ 維持 unknown，不當機", async () => {
    vi.stubGlobal("RTCPeerConnection", FakePc);
    const sk = generateSecretKey();
    const peer = getPublicKey(generateSecretKey());
    const t = new WebRtcTransfer(sk, {
      publishSignal: () => {},
      onOutgoingProgress: () => {},
      onIncoming: () => {},
      onError: () => {},
    });
    t.connect(peer);
    lastDc!.readyState = "open";
    lastDc!.onopen!();
    expect(await t.refreshIcePath(peer)).toBe("unknown");
  });
});

// ── ADR-0345：送檔管線——惰性分塊 ＋ 事件驅動背壓 ─────────────────────────
//
// 原本是「先把整份檔案的分塊框架都配置出來，再每 50ms 醒來看緩衝空了沒」。
// 兩個問題：一份多餘的整檔複製，以及一個永遠在轉的計時器。

/** 會記帳的資料通道樁：可控 `bufferedAmount`、支援 addEventListener。 */
class BufferedDc {
  readyState = "open";
  binaryType = "";
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  onmessage: ((e: unknown) => void) | null = null;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly sent: (string | ArrayBuffer)[] = [];
  private readonly listeners = new Map<string, Set<() => void>>();
  constructor() {
    lastDc = this as unknown as FakeDc;
  }
  send(m: string | ArrayBuffer): void {
    this.sent.push(m);
  }
  close(): void {}
  addEventListener(type: string, fn: () => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: () => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  /** 觸發排空事件（模擬網卡送完）。 */
  drain(): void {
    this.bufferedAmount = 0;
    for (const fn of [...(this.listeners.get("bufferedamountlow") ?? [])]) fn();
  }
  /** 目前掛著幾個排空監聽（用來驗證沒有洩漏）。 */
  get waiters(): number {
    return this.listeners.get("bufferedamountlow")?.size ?? 0;
  }
  /** 送出的二進位分塊數（不含 file-begin 字串）。 */
  get chunkCount(): number {
    return this.sent.filter((m) => typeof m !== "string").length;
  }
}

class BufferedPc extends FakePc {
  override createDataChannel(): FakeDc {
    return new BufferedDc() as unknown as FakeDc;
  }
}

/**
 * 沖刷微任務佇列。
 *
 * ADR-0346 之後分塊是**逐塊向來源要**的（`await src.slice(...)`），所以送出不再是同步完成
 * ——每一塊之間至少隔一個微任務。給足輪數讓小檔跑完。
 */
async function settle(rounds = 200): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

describe("WebRtcTransfer 送檔管線（ADR-0345／0346）", () => {
  afterEach(() => vi.unstubAllGlobals());

  const setup = () => {
    vi.stubGlobal("RTCPeerConnection", BufferedPc);
    lastDc = undefined;
    const progress: Array<[string, number, number]> = [];
    const errors: string[] = [];
    const sk = generateSecretKey();
    const peer = getPublicKey(generateSecretKey());
    const t = new WebRtcTransfer(sk, {
      publishSignal: () => {},
      onOutgoingProgress: (_pk, id, sent, size) => progress.push([id, sent, size]),
      onIncoming: () => {},
      onError: (_pk, reason) => errors.push(reason),
    });
    t.connect(peer);
    const dc = lastDc as unknown as BufferedDc;
    dc.readyState = "open";
    lastDc!.onopen!();
    return { t, peer, dc, progress, errors };
  };

  const file = (n: number) => ({ name: "big.bin", mime: "x", bytes: new Uint8Array(n) });

  it("設定 bufferedAmountLowThreshold（沒設的話事件只在全空時才觸發）", () => {
    const { dc } = setup();
    expect(dc.bufferedAmountLowThreshold).toBe((1 << 20) / 2);
  });

  it("緩衝不滿時一路送完：file-begin ＋ 每塊各一則", async () => {
    const { t, peer, dc } = setup();
    t.sendFile(peer, file(16_384 * 3));
    await settle();
    expect(typeof dc.sent[0]).toBe("string"); // file-begin
    expect(dc.chunkCount).toBe(3);
    expect(dc.waiters).toBe(0); // 沒有卡住 ⇒ 不該留下監聽
  });

  it("進度有頭有尾，最後一筆等於檔案大小", async () => {
    const size = 16_384 * 3;
    const { t, peer, progress } = setup();
    t.sendFile(peer, file(size));
    await settle();
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.at(-1)).toEqual([progress[0]![0], size, size]);
  });

  it("🔴 進度有節流——1 GiB／16 KiB 是六萬五千次回呼，每次都讓 UI 掃過整條對話", async () => {
    // ADR-0363：分塊是 16 KiB，而檔案上限已經放寬到 1 GiB（ADR-0346／0355）。
    // 改上限那次沒有回頭看這裡，於是一個大檔會讓兩端的介面整段卡住。
    const chunks = 400;
    const size = 16_384 * chunks;
    const { t, peer, progress } = setup();
    t.sendFile(peer, file(size));
    await settle(5_000); // 每塊至少隔一個微任務（見 settle 檔頭）⇒ 400 塊要給足輪數
    // 同一個 tick 內送完 400 塊 ⇒ 節流窗（150ms）只放行頭一筆，尾筆則必送。
    expect(progress.length).toBeLessThan(chunks / 10);
    expect(progress.at(-1)![1]).toBe(size); // 但完成那一筆絕不能被吃掉
  });

  it("不足一塊的尾段不會讓進度超過檔案大小", async () => {
    const size = 16_384 + 100;
    const { t, peer, progress } = setup();
    t.sendFile(peer, file(size));
    await settle();
    expect(progress.at(-1)![1]).toBe(size);
  });

  it("🔴 緩衝超過高水位即停手，並掛上排空監聽（不是每 50ms 輪詢）", async () => {
    const { t, peer, dc } = setup();
    dc.bufferedAmount = 2 << 20; // 高於高水位
    t.sendFile(peer, file(16_384 * 5));
    await settle();
    expect(dc.sent).toHaveLength(0); // 一則都沒送
    expect(dc.waiters).toBe(1);
  });

  it("🔴 排空事件一到就續傳，並解除監聽（不得累積）", async () => {
    const { t, peer, dc } = setup();
    dc.bufferedAmount = 2 << 20;
    t.sendFile(peer, file(16_384 * 4));
    await settle();
    expect(dc.waiters).toBe(1);
    dc.drain();
    await settle();
    expect(dc.chunkCount).toBe(4);
    expect(dc.waiters).toBe(0);
  });

  it("送到一半塞住 → 續傳接得回去，不重送也不漏塊", async () => {
    const { t, peer, dc } = setup();
    let count = 0;
    const realSend = dc.send.bind(dc);
    dc.send = (m: string | ArrayBuffer): void => {
      realSend(m);
      if (++count === 3) dc.bufferedAmount = 2 << 20; // 第三則之後塞住
    };
    t.sendFile(peer, file(16_384 * 5));
    await settle();
    expect(dc.chunkCount).toBe(2); // begin + 2 塊
    dc.drain();
    await settle();
    expect(dc.chunkCount).toBe(5);
  });

  it("🔴 保險計時器：排空事件沒來也不會永久卡住（卡住且不報錯是最糟的失敗）", async () => {
    vi.useFakeTimers();
    try {
      const { t, peer, dc } = setup();
      dc.bufferedAmount = 2 << 20;
      t.sendFile(peer, file(16_384 * 2));
      await vi.advanceTimersByTimeAsync(0);
      expect(dc.sent).toHaveLength(0);
      dc.bufferedAmount = 0; // 真的空了，但事件（模擬競態）從未觸發
      await vi.advanceTimersByTimeAsync(300);
      expect(dc.chunkCount).toBe(2);
      expect(dc.waiters).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  // ADR-0355 改變了「中斷」的語意：不再當場報錯，而是**排回佇列**等通道再開才續傳。
  // 報錯留給「重試用盡」——在那之前報錯等於騙使用者說失敗了，其實還會自己接回去。
  it("🔴 等待期間通道關閉 → 不靜默停住：排回佇列等重連，且收尾清乾淨", async () => {
    const { t, peer, dc, errors } = setup();
    dc.bufferedAmount = 2 << 20;
    t.sendFile(peer, file(16_384 * 3));
    await settle();
    dc.readyState = "closed";
    dc.drain();
    await settle();
    expect(errors).toEqual([]); // 可續傳的中斷不是失敗
    expect(dc.waiters).toBe(0); // 收尾要清乾淨

    // 通道再開 → 自己接回去送完（對方沒回斷點，逾時後從頭送）。
    dc.readyState = "open";
    dc.bufferedAmount = 0;
    const before = dc.chunkCount; // chunkCount／sent 都是唯讀衍生值，改用差額比較
    (dc.onopen as (() => void) | null)?.(); // 通道再開 → 由 onopen 觸發重新 flush
    await new Promise((r) => setTimeout(r, 600)); // 含續傳協商逾時
    expect(dc.chunkCount - before).toBe(3);
  });

  it("重試用盡後才真的報錯（不會無限排隊）", async () => {
    const { t, peer, dc, errors } = setup();
    t.sendFile(peer, file(16_384 * 3));
    for (let i = 0; i < 5; i++) {
      dc.readyState = "open";
      dc.bufferedAmount = 2 << 20;
      (dc.onopen as (() => void) | null)?.();
      await settle();
      dc.readyState = "closed";
      dc.drain();
      await new Promise((r) => setTimeout(r, 550));
    }
    expect(errors).toContain("傳輸中斷");
  });

  it("佇列中的多個檔案依序送出", async () => {
    const { t, peer, dc } = setup();
    t.sendFile(peer, file(16_384));
    t.sendFile(peer, file(16_384 * 2));
    await settle();
    expect(dc.chunkCount).toBe(3);
    expect(dc.sent.filter((m) => typeof m === "string")).toHaveLength(2); // 兩個 file-begin
  });
  // ── 來源檔案讀不到時不得靜默卡死（ADR-0346 後續 2，2026-09-18 稽核）──────────

  /** 讀到第 `failAfter` 次就失敗的惰性來源——模擬傳到一半檔案被搬走。 */
  const vanishing = (size: number, failAfter: number) => {
    let reads = 0;
    return {
      name: "報告.pdf",
      mime: "application/pdf",
      size,
      slice: async (offset: number, length: number) => {
        reads += 1;
        if (reads > failAfter) throw new FileSourceUnavailableError("報告.pdf", new Error("NotReadableError"));
        return new Uint8Array(Math.min(length, size - offset));
      },
    };
  };

  it("🔴 傳到一半檔案不見了 → 回報可讀的錯誤，不是靜默停住", async () => {
    const { t, peer, errors } = setup();
    t.sendFile(peer, vanishing(16_384 * 4, 1));
    await settle();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("報告.pdf");
    expect(errors[0]).toContain("已不在原來的位置");
  });
  it("🔴 而且佇列不卡死——後續的檔案照樣送得出去", async () => {
    // 這是整個修正的重點：原本 `sending` 永不歸零、job 不重排，
    // 於是**那個對話之後什麼都送不出去**，而畫面只是停在「傳送中」。
    const { t, peer, dc, errors } = setup();
    t.sendFile(peer, vanishing(16_384 * 4, 1));
    await settle();
    const afterFailure = dc.sent.length;

    t.sendFile(peer, file(16_384 * 2));
    await settle();
    expect(dc.sent.length).toBeGreaterThan(afterFailure);
    expect(errors).toHaveLength(1); // 第二個檔沒有再報錯
  });

  it("進度歸零，讓 UI 的「傳送中」停下來", async () => {
    const { t, peer, progress } = setup();
    t.sendFile(peer, vanishing(16_384 * 4, 1));
    await settle();
    expect(progress.at(-1)?.[1]).toBe(0);
  });

  it("第一塊就讀不到（檔案早就沒了）也一樣處理", async () => {
    const { t, peer, errors } = setup();
    t.sendFile(peer, vanishing(16_384 * 2, 0));
    await settle();
    expect(errors[0]).toContain("報告.pdf");
  });

});

describe("WebRtcTransfer 惰性來源送檔（ADR-0346）", () => {
  afterEach(() => vi.unstubAllGlobals());

  const setup = () => {
    vi.stubGlobal("RTCPeerConnection", BufferedPc);
    lastDc = undefined;
    const progress: Array<[number, number]> = [];
    const sk = generateSecretKey();
    const peer = getPublicKey(generateSecretKey());
    const t = new WebRtcTransfer(sk, {
      publishSignal: () => {},
      onOutgoingProgress: (_pk, _id, sent, size) => progress.push([sent, size]),
      onIncoming: () => {},
      onError: () => {},
    });
    t.connect(peer);
    const dc = lastDc as unknown as BufferedDc;
    dc.readyState = "open";
    lastDc!.onopen!();
    return { t, peer, dc, progress };
  };

  /** 記帳型惰性來源：記下每次被讀的區段。 */
  const countingSource = (size: number) => {
    const reads: Array<[number, number]> = [];
    return {
      reads,
      src: {
        name: "huge.bin",
        mime: "application/octet-stream",
        size,
        slice: (offset: number, length: number): Promise<Uint8Array> => {
          reads.push([offset, length]);
          return Promise.resolve(new Uint8Array(length));
        },
      },
    };
  };

  it("🔴 整檔從未一次被讀出來——逐塊、每塊 CHUNK_SIZE", async () => {
    const { t, peer } = setup();
    const { reads, src } = countingSource(16_384 * 4);
    t.sendFile(peer, src);
    await settle();
    expect(reads).toEqual([
      [0, 16_384],
      [16_384, 16_384],
      [32_768, 16_384],
      [49_152, 16_384],
    ]);
    // 沒有任何一次讀取涵蓋整檔。
    expect(reads.every(([, len]) => len === 16_384)).toBe(true);
  });

  it("file-begin 的 size 來自來源，不是位元組長度", async () => {
    const { t, peer, dc } = setup();
    const { src } = countingSource(16_384 * 2);
    t.sendFile(peer, src);
    await settle();
    expect(JSON.parse(dc.sent[0] as string).size).toBe(16_384 * 2);
  });

  it("進度以來源宣告的大小為分母", async () => {
    const size = 16_384 * 3;
    const { t, peer, progress } = setup();
    t.sendFile(peer, countingSource(size).src);
    await settle();
    expect(progress.at(-1)).toEqual([size, size]);
  });

  it("🔴 背壓仍然有效——塞住時來源也跟著停讀（否則記憶體就從這裡漏回來）", async () => {
    const { t, peer, dc } = setup();
    const { reads, src } = countingSource(16_384 * 10);
    let count = 0;
    const realSend = dc.send.bind(dc);
    dc.send = (m: string | ArrayBuffer): void => {
      realSend(m);
      if (++count === 3) dc.bufferedAmount = 2 << 20;
    };
    t.sendFile(peer, src);
    await settle();
    expect(reads).toHaveLength(2); // 停手了就不再向來源要
    dc.drain();
    await settle();
    expect(reads).toHaveLength(10);
  });

  it("位元組檔與惰性來源走同一條管線（送出的框架一模一樣）", async () => {
    const payload = new Uint8Array(16_384 * 2 + 7).map((_, i) => i % 251);
    const a = setup();
    a.t.sendFile(a.peer, { name: "x.bin", mime: "application/octet-stream", bytes: payload });
    await settle();
    vi.unstubAllGlobals();
    const b = setup();
    b.t.sendFile(b.peer, {
      name: "x.bin",
      mime: "application/octet-stream",
      size: payload.length,
      slice: (offset: number, length: number) => Promise.resolve(payload.subarray(offset, offset + length)),
    });
    await settle();
    // file-begin 除了傳輸 id（時間戳）以外必須一模一樣。
    const withoutId = (m: string | ArrayBuffer): unknown => {
      const { id: _id, ...rest } = JSON.parse(m as string) as Record<string, unknown>;
      return rest;
    };
    expect(withoutId(b.dc.sent[0]!)).toEqual(withoutId(a.dc.sent[0]!));
    expect(b.dc.chunkCount).toBe(a.dc.chunkCount);
  });
});

describe("WebRtcTransfer 收檔串流落盤接線（ADR-0347）", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** 把 A 送出的框架直接餵給 B 的資料通道（同一台機器上的兩端）。 */
  const wire = (openSink?: OpenFileSink) => {
    vi.stubGlobal("RTCPeerConnection", BufferedPc);
    lastDc = undefined;
    const received: ReceivedFile[] = [];
    const errors: string[] = [];
    const sk = generateSecretKey();
    const peer = getPublicKey(generateSecretKey());
    const rx = new WebRtcTransfer(
      sk,
      {
        publishSignal: () => {},
        onOutgoingProgress: () => {},
        onIncoming: (_pk, f) => received.push(f),
        onError: (_pk, r) => errors.push(r),
      },
      undefined,
      openSink,
    );
    rx.connect(peer);
    const dc = lastDc as unknown as BufferedDc;
    dc.readyState = "open";
    lastDc!.onopen!();
    // 送出即回灌給自己的收端（框架格式兩端相同）。
    dc.send = (m: string | ArrayBuffer): void => {
      lastDc!.onmessage!({ data: m });
    };
    return { rx, peer, received, errors };
  };

  /**
   * 9 MiB：**刻意超過 `sinkMinBytes` 的預設 8 MiB**（ADR-0347）。
   * 用真實門檻測，才會發現「門檻沒設對就悄悄退回記憶體」這種問題——小檔測不出來。
   */
  const payload = new Uint8Array(9 * 1024 * 1024).map((_, i) => i % 251);

  /** 沖刷到收檔完成（576 塊，每塊至少一個微任務）。 */
  const settleUntil = async (done: () => boolean): Promise<void> => {
    for (let i = 0; i < 20_000 && !done(); i++) await Promise.resolve();
  };

  it("未提供 sink → 走記憶體，收到位元組（既有行為）", async () => {
    const { rx, peer, received } = wire();
    rx.sendFile(peer, { name: "a.bin", mime: "x", bytes: payload });
    await settleUntil(() => received.length > 0);
    expect(received).toHaveLength(1);
    expect(received[0]!.bytes).toBeDefined();
    expect(received[0]!.size).toBe(payload.length);
  });

  it("🔴 提供 sink → 大檔落盤，收到的是落腳處而非位元組", async () => {
    const writes: Array<[number, number]> = [];
    const { rx, peer, received } = wire(() => ({
      write: (offset, chunk) => void writes.push([offset, chunk.length]),
      close: () => ({ handle: "inbox.part" }),
      abort: () => {},
    }));
    rx.sendFile(peer, { name: "big.bin", mime: "x", bytes: payload });
    await settleUntil(() => received.length > 0);
    expect(received).toHaveLength(1);
    expect(received[0]!.bytes).toBeUndefined();
    expect(received[0]!.sink).toEqual({ handle: "inbox.part" });
    // 逐塊寫入，不是最後一次寫完。
    expect(writes.length).toBe(Math.ceil(payload.length / 16_384));
  });

  it("🔴 落盤內容與送出的位元組完全一致（端到端）", async () => {
    const assembled = new Uint8Array(payload.length);
    const { rx, peer, received } = wire(() => ({
      write: (offset, chunk) => void assembled.set(chunk, offset),
      close: () => ({ handle: "h" }),
      abort: () => {},
    }));
    rx.sendFile(peer, { name: "big.bin", mime: "x", bytes: payload });
    await settleUntil(() => received.length > 0);
    expect(received).toHaveLength(1);
    expect(Buffer.from(assembled).equals(Buffer.from(payload))).toBe(true);
  });

  it("惰性來源送出 ＋ 串流落盤：整條路徑兩端都不持有整檔（ADR-0346＋0347）", async () => {
    const assembled = new Uint8Array(payload.length);
    const reads: number[] = [];
    const { rx, peer, received } = wire(() => ({
      write: (offset, chunk) => void assembled.set(chunk, offset),
      close: () => ({ handle: "h" }),
      abort: () => {},
    }));
    rx.sendFile(peer, {
      name: "big.bin",
      mime: "x",
      size: payload.length,
      slice: (offset: number, length: number) => {
        reads.push(length);
        return Promise.resolve(payload.subarray(offset, offset + length));
      },
    });
    await settleUntil(() => received.length > 0);
    expect(received[0]!.bytes).toBeUndefined();
    expect(received[0]!.sink).toBeDefined();
    expect(reads.every((n) => n <= 16_384)).toBe(true); // 沒有任何一次讀整檔
    expect(Buffer.from(assembled).equals(Buffer.from(payload))).toBe(true);
  });
});

describe("WebRtcTransfer 新格式收檔與能力宣告（ADR-0433 階段一）", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("送 presence 帶 fx: [s1]；收到對方 presence 的 fx 不往上層傳", () => {
    vi.stubGlobal("RTCPeerConnection", FakePc);
    const sent: unknown[] = [];
    const presences: unknown[] = [];
    const t = new WebRtcTransfer(generateSecretKey(), {
      publishSignal: () => {},
      onOutgoingProgress: () => {},
      onIncoming: () => {},
      onError: () => {},
      onPresence: (_pk, p) => presences.push(p),
    });
    const peer = getPublicKey(generateSecretKey());
    t.connect(peer);
    const dc = lastDc!;
    dc.readyState = "open";
    dc.send = ((m: unknown) => sent.push(m)) as never;
    dc.onopen!();
    expect(t.sendPresence(peer, { s: "online", m: "", np: "", hb: 1000 })).toBe(true);
    expect(JSON.parse(sent.at(-1) as string)).toMatchObject({ t: "presence", fx: ["s1"] });
    dc.onmessage!({ data: JSON.stringify({ t: "presence", s: "online", m: "", np: "", fx: ["s1"] }) });
    expect(presences).toEqual([{ s: "online", m: "", np: "" }]);
  });

  it("對方用新格式送來的檔：經 SDK StreamTransfer 收下，交給 onIncoming；控制框經同一條通道送回", async () => {
    vi.stubGlobal("RTCPeerConnection", FakePc);
    const { StreamTransfer, streamBytesEntry: bytesEntry } = await import("@cinderous/core");
    const received: ReceivedFile[] = [];
    const errors: string[] = [];
    const t = new WebRtcTransfer(generateSecretKey(), {
      publishSignal: () => {},
      onOutgoingProgress: () => {},
      onIncoming: (_pk, f) => received.push(f),
      onError: (_pk, r) => errors.push(r),
    });
    const peer = getPublicKey(generateSecretKey());
    t.connect(peer);
    const dc = lastDc!;
    dc.readyState = "open";
    const back = new Set<(d: Uint8Array) => void>();
    // App → 送方：控制框
    dc.send = ((m: Uint8Array) => {
      const copy = new Uint8Array(m);
      queueMicrotask(() => back.forEach((l) => l(copy)));
    }) as never;
    dc.onopen!();
    const sender = StreamTransfer.for({
      peerPublicKey: "app",
      send: async (data) => {
        const copy = data.slice().buffer;
        queueMicrotask(() => dc.onmessage!({ data: copy }));
      },
      onMessage: (l) => {
        back.add(l);
        return () => back.delete(l);
      },
    });
    const result = await sender.send([bytesEntry("tid-9", new TextEncoder().encode("hi"), { name: "hi.txt", mime: "text/plain" })], { purpose: "cinder.file" });
    expect(result.results).toEqual([{ status: "ok" }]);
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ id: "tid-9", name: "hi.txt", mime: "text/plain", size: 2 });
    expect(errors).toEqual([]);
  });
});

describe("WebRtcTransfer 新格式送檔（ADR-0433 階段二）", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** App 當送方；另一端是 SDK 的 StreamTransfer（收方） */
  async function linked(opts: { caps?: string[]; store?: boolean } = {}) {
    vi.stubGlobal("RTCPeerConnection", FakePc);
    const core = await import("@cinderous/core");
    const progress: Array<[number, number]> = [];
    const errors: string[] = [];
    const opened: string[] = [];
    const t = new WebRtcTransfer(
      generateSecretKey(),
      {
        publishSignal: () => {},
        onOutgoingProgress: (_pk, _id, sent, size) => progress.push([sent, size]),
        onIncoming: () => {},
        onError: (_pk, r) => errors.push(r),
        onChannelOpen: (pk) => opened.push(pk),
      },
      undefined,
      undefined,
      opts.store ? new core.MemoryStreamingStore() : undefined,
    );
    const peer = getPublicKey(generateSecretKey());
    t.connect(peer);
    const dc = lastDc!;
    dc.readyState = "open";
    const firstBytes: Array<number | string> = [];
    const toReceiver = new Set<(d: Uint8Array) => void>();
    dc.send = ((m: string | ArrayBuffer | Uint8Array) => {
      if (typeof m === "string") {
        firstBytes.push(m);
        return;
      }
      const copy = new Uint8Array(m instanceof ArrayBuffer ? m : m.slice()).slice();
      firstBytes.push(copy[0]!);
      queueMicrotask(() => toReceiver.forEach((l) => l(copy)));
    }) as never;
    dc.onopen!();
    if (opts.caps) dc.onmessage!({ data: JSON.stringify({ t: "presence", s: "online", m: "", np: "", fx: opts.caps }) });
    const got: Array<{ id: string; name: unknown; bytes: Uint8Array }> = [];
    const receiver = core.StreamTransfer.for({
      peerPublicKey: "app",
      send: async (data) => {
        const copy = data.slice().buffer;
        queueMicrotask(() => dc.onmessage!({ data: copy }));
      },
      onMessage: (l) => {
        toReceiver.add(l);
        return () => toReceiver.delete(l);
      },
    });
    receiver.handle("cinder.file", {
      store: new core.MemoryStreamingStore(),
      async onEntry(e) {
        got.push({ id: e.id, name: e.meta.name, bytes: e.bytes ?? (await e.read()) });
      },
    });
    return { t, peer, dc, firstBytes, got, progress, errors, opened };
  }

  it("通道一開就呼叫 onChannelOpen（宿主趁這時宣告能力）", async () => {
    const { opened, peer } = await linked();
    expect(opened).toEqual([peer]);
  });

  it("有落盤暫存：presence 宣告 s1 與 s2", async () => {
    const { t, peer, firstBytes } = await linked({ store: true });
    t.sendPresence(peer, { s: "online", m: "", np: "" });
    expect(JSON.parse(firstBytes.at(-1) as string)).toMatchObject({ fx: ["s1", "s2"] });
  });

  it("對方宣告 s1：小檔用新格式送（0xCB 框），收方收到原內容，進度到 100%", async () => {
    const { t, peer, firstBytes, got, progress, errors } = await linked({ caps: ["s1"] });
    const payload = new TextEncoder().encode("hello stream");
    t.sendFile(peer, { name: "a.txt", mime: "text/plain", bytes: payload }, "tid-1");
    await settle();
    expect(errors).toEqual([]);
    expect(firstBytes.filter((b) => typeof b === "string" && b.includes("file-begin"))).toEqual([]);
    expect(firstBytes.every((b) => typeof b === "string" || b === 0xcb)).toBe(true);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ id: "tid-1", name: "a.txt" });
    expect(new TextDecoder().decode(got[0]!.bytes)).toBe("hello stream");
    expect(progress.at(-1)).toEqual([payload.length, payload.length]);
  });

  it("對方沒宣告能力：照舊用舊格式（file-begin）", async () => {
    const { t, peer, firstBytes, got } = await linked();
    t.sendFile(peer, { name: "a.txt", mime: "text/plain", bytes: new Uint8Array([1, 2, 3]) }, "tid-2");
    await settle();
    expect(firstBytes.some((b) => typeof b === "string" && b.includes("file-begin"))).toBe(true);
    expect(firstBytes).not.toContain(0xcb);
    expect(got).toEqual([]);
  });

  it("對方只宣告 s1、檔案超過 100 MiB：退回舊格式", async () => {
    const { t, peer, firstBytes } = await linked({ caps: ["s1"] });
    const size = 101 * 1024 * 1024;
    t.sendFile(peer, { name: "big.bin", mime: "application/octet-stream", size, slice: async (o, l) => new Uint8Array(Math.min(l, size - o)) }, "tid-3");
    await settle(5);
    expect(firstBytes.some((b) => typeof b === "string" && b.includes("file-begin"))).toBe(true);
    expect(firstBytes).not.toContain(0xcb);
  });

  it("對方宣告 s2、但是儲存槽檔案（帶 origin）超過 100 MiB：退回舊格式（收方放記憶體，1 GiB 不適用）", async () => {
    const { t, peer, firstBytes } = await linked({ caps: ["s1", "s2"] });
    const size = 101 * 1024 * 1024;
    t.sendFile(peer, { name: "slot.bin", mime: "application/octet-stream", size, slice: async (o, l) => new Uint8Array(Math.min(l, size - o)) }, "tid-4", "slot:9");
    await settle(5);
    expect(firstBytes.some((b) => typeof b === "string" && b.includes("file-begin"))).toBe(true);
    expect(firstBytes).not.toContain(0xcb);
  });
});
