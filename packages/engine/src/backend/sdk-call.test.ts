// ADR-0435：一對一通話改用 SDK CallManager 的轉接層。兩端各一個 SdkCall，信令經 publishCallSignal → onCallSignalEvent 互送。
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateSecretKey, getPublicKey, type CallMedia, type CallState, type NostrEvent } from "@cinderous/core";
import { SdkCall } from "./sdk-call.js";
import type { CallHandlers } from "./webrtc-call.js";
import { FakeCallNetwork, FakeStream } from "./fake-call-rtc.test-helper.js";

afterEach(() => vi.unstubAllGlobals());

async function until(check: () => boolean, ms = 2000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("等不到條件成立");
    await new Promise((r) => setTimeout(r, 5));
  }
}

function setup(rtcConfig?: () => RTCConfiguration | undefined, blocked: string[] = []) {
  const network = new FakeCallNetwork();
  vi.stubGlobal("RTCPeerConnection", function (this: unknown, config: unknown) {
    return network.factory(config);
  });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: network.getUserMedia } });
  vi.stubGlobal("MediaStream", FakeStream);
  const aliceSk = generateSecretKey();
  const bobSk = generateSecretKey();
  const peers: Record<string, SdkCall> = {};
  const log = { a: [] as [string | null, CallState, CallMedia | null][], b: [] as [string | null, CallState, CallMedia | null][], paths: [] as [string, string][], media: { a: [] as [CallMedia, CallMedia][], b: [] as [CallMedia, CallMedia][] } };
  const handlers = (me: "a" | "b", to: () => SdkCall): CallHandlers => ({
    publishCallSignal: (evt: NostrEvent) => setTimeout(() => to().onCallSignalEvent(evt), 0),
    onState: (peer, state, media) => log[me].push([peer, state, media]),
    onMedia: (local, remote) => log.media[me].push([local, remote]),
    onLocalStream: () => {},
    onRemoteStream: () => {},
    onError: () => {},
    onFailed: () => {},
    onIcePath: (peer, path) => log.paths.push([peer, path]),
  });
  peers.a = new SdkCall(aliceSk, handlers("a", () => peers.b!), rtcConfig, (pk) => blocked.includes(pk));
  peers.b = new SdkCall(bobSk, handlers("b", () => peers.a!), rtcConfig, (pk) => blocked.includes(pk));
  return { a: peers.a, b: peers.b, alice: getPublicKey(aliceSk), bob: getPublicKey(bobSk), log, network };
}

const last = (xs: [string | null, CallState, CallMedia | null][]) => xs.at(-1)?.[1];

describe("SdkCall（ADR-0435）", () => {
  it("語音：撥號 → 對方響鈴 → 接聽 → 雙方 active；掛斷 → 雙方 ended（同舊的 WebRtcCall，UI 據此關閉通話視窗）", async () => {
    const { a, b, alice, bob, log } = setup();
    a.startCall(bob, "audio");
    await until(() => last(log.b) === "incoming");
    expect(log.b.at(-1)).toEqual([alice, "incoming", "audio"]);
    b.accept();
    await until(() => last(log.a) === "active" && last(log.b) === "active");
    a.hangup();
    await until(() => last(log.a) === "ended" && last(log.b) === "ended");
    a.close();
    b.close();
  });

  it("通話中再撥給別人：manager 不理，記著的對象仍是原本的人（ICE 路徑不會記錯人）", async () => {
    const { a, b, bob, log } = setup();
    a.startCall(bob, "audio");
    await until(() => last(log.b) === "incoming");
    b.accept();
    await until(() => last(log.a) === "active" && last(log.b) === "active");
    const carol = getPublicKey(generateSecretKey());
    a.startCall(carol, "audio");
    await new Promise((r) => setTimeout(r, 20));
    expect((a as unknown as { peer: string | null }).peer).toBe(bob);
    expect(log.a.some(([peer]) => peer === carol)).toBe(false);
    a.close();
    b.close();
  });

  it("視訊：接通後換後鏡頭，用新的 facingMode 開鏡頭", async () => {
    const { a, b, bob, log, network } = setup();
    a.startCall(bob, "video");
    await until(() => last(log.b) === "incoming");
    b.accept();
    await until(() => last(log.a) === "active" && last(log.b) === "active");
    a.setCamera({ facingMode: "environment" });
    await until(() => network.media.some((m) => JSON.stringify(m.constraints.video).includes("environment")));
    a.close();
    b.close();
  });

  it("視訊通話接通後兩邊都收到 onMedia(video, video)（App 靠它顯示畫面；真機驗收 2026-12-24 抓到漏報）", async () => {
    const { a, b, bob, log } = setup();
    a.startCall(bob, "video");
    await until(() => last(log.b) === "incoming");
    b.accept();
    await until(() => last(log.a) === "active" && last(log.b) === "active");
    expect(log.media.a.at(-1)).toEqual(["video", "video"]);
    expect(log.media.b.at(-1)).toEqual(["video", "video"]);
    a.close();
    b.close();
  });

  it("App 的 rtcConfig 在建連線時併入（企業強制 TURN：iceTransportPolicy: relay）", async () => {
    const config = { iceServers: [{ urls: "turn:t.example" }], iceTransportPolicy: "relay" as const };
    const { a, b, bob, log, network } = setup(() => config);
    a.startCall(bob, "audio");
    await until(() => last(log.b) === "incoming");
    expect(network.created[0]!.config).toMatchObject(config);
    a.close();
    b.close();
  });

  it("封鎖的人打來：不響鈴", async () => {
    const mallorySk = generateSecretKey();
    const { b, bob, log } = setup(undefined, [getPublicKey(mallorySk)]);
    const caller = new SdkCall(mallorySk, {
      publishCallSignal: (evt) => setTimeout(() => b.onCallSignalEvent(evt), 0),
      onState: () => {},
      onLocalStream: () => {},
      onRemoteStream: () => {},
      onError: () => {},
      onFailed: () => {},
    });
    caller.startCall(bob, "audio");
    await new Promise((r) => setTimeout(r, 50));
    expect(log.b.some(([, s]) => s === "incoming")).toBe(false);
    caller.close();
    b.close();
  });
});
