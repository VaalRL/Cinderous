/**
 * 一對一通話改用 SDK 的 `CallManager`（ADR-0435；SDK ADR 0149）。
 *
 * 對外的形狀與 {@link WebRtcCall} 相同（`relay-backend.ts` 只換建構的那一行）：
 * - 信令：App 自己的連線層收 kind 21002，交給 `CallManager.ingest()`（`subscribe: false`）；送出經 `publishCallSignal`。
 * - ICE 設定（STUN／TURN、企業強制 TURN）：每通電話建連線時，在 `rtc` 工廠裡併入 App 當下的 `rtcConfig()`，
 *   所以設定在通話之間改變照樣生效（同舊版）。
 * - ICE 路徑：SDK 只回報路徑，這裡補上「哪一個對象」。
 *
 * ⚠ 真機驗收之前，`relay-backend.ts` 保留舊的 `WebRtcCall` 當退路（`USE_SDK_CALL`）。
 */
import { CallManager, SdkIdentity, nsecEncode, type CallMedia, type CameraSelection, type NostrEvent, type PubkeyHex, type SecretKey, type VideoQuality } from "@cinderous/core";
import type { CallHandlers } from "./webrtc-call.js";
import type { IcePath } from "./ice-path.js";

export class SdkCall {
  private readonly manager: CallManager;
  private peer: PubkeyHex | null = null;

  constructor(
    ownSk: SecretKey,
    private readonly handlers: CallHandlers,
    rtcConfig?: RTCConfiguration | (() => RTCConfiguration | undefined),
    isBlocked: (pubkey: PubkeyHex) => boolean = () => false,
  ) {
    const currentConfig = (): RTCConfiguration | undefined => (typeof rtcConfig === "function" ? rtcConfig() : rtcConfig);
    this.manager = new CallManager({
      identity: SdkIdentity.fromNsec(nsecEncode(ownSk)),
      transport: {
        publish: async (event) => {
          handlers.publishCallSignal(event as NostrEvent);
          return { accepted: [], rejected: [] };
        },
        subscribe: () => ({ close() {} }),
      },
      subscribe: false,
      // 用到時才碰 WebRTC（node 測試與 CLI 沒有 RTCPeerConnection，建構時不能丟例外）
      rtc: (config) => new RTCPeerConnection({ ...(config as RTCConfiguration), ...currentConfig() }) as never,
      getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints as MediaStreamConstraints) as never,
      isBlocked,
    });
    this.manager.onState((peer, state, media) => {
      this.peer = peer;
      handlers.onState(peer, state, media);
      // 舊的 WebRtcCall 每次狀態改變都順便回報兩個方向（ADR-0338）；SDK 只在切換時回報。
      // 不補的話 App 一直以為雙方只送語音：視訊不顯示、「開啟我的視訊」按了沒反應（真機驗收 2026-12-24）。
      const local = this.manager.localMedia;
      const remote = this.manager.remoteMedia;
      if (local && remote) handlers.onMedia?.(local, remote);
    });
    this.manager.onMedia((local, remote) => handlers.onMedia?.(local, remote));
    this.manager.onCamera((facing) => handlers.onCamera?.(facing));
    this.manager.onLocalStream((stream) => handlers.onLocalStream(stream as MediaStream | null));
    this.manager.onRemoteStream((stream) => handlers.onRemoteStream(stream as MediaStream | null));
    this.manager.onFailed((peer, reason) => handlers.onFailed(peer, reason));
    this.manager.onError((message) => handlers.onError(message));
    this.manager.onIcePath((path) => {
      // 通話已結束（peer 歸零）就別再上報：那是上一通的判定
      if (this.peer) handlers.onIcePath?.(this.peer, path);
    });
  }

  icePath(): IcePath {
    return this.manager.icePath();
  }

  startCall(peer: PubkeyHex, media: CallMedia): void {
    // 不在這裡記 peer：通話中再撥，manager 會默默不理，先記下來會讓 onIcePath 記到錯的聯絡人（審查 2026-12-23）。
    // 真的開始撥時 onState 會帶 peer 回來。
    void this.manager.startCall(peer, media).catch((e: unknown) => this.handlers.onError(String(e)));
  }

  accept(): void {
    void this.manager.accept().catch((e: unknown) => this.handlers.onError(String(e)));
  }

  reject(): void {
    void this.manager.reject().catch((e: unknown) => this.handlers.onError(String(e)));
  }

  hangup(): void {
    void this.manager.hangup().catch((e: unknown) => this.handlers.onError(String(e)));
  }

  /** App 的連線層收到的 kind 21002 */
  onCallSignalEvent(event: NostrEvent): void {
    void this.manager.ingest(event as never).catch(() => {});
  }

  canChangeMedia(): boolean {
    return this.manager.canChangeMedia();
  }

  setLocalMedia(media: CallMedia): void {
    void this.manager.setLocalMedia(media).catch((e: unknown) => this.handlers.onError(String(e)));
  }

  setCamera(selection: CameraSelection): void {
    void this.manager.setCamera(selection).catch((e: unknown) => this.handlers.onError(String(e)));
  }

  setVideoQuality(quality: VideoQuality): void {
    this.manager.setVideoQuality(quality);
  }

  close(): void {
    this.manager.close();
  }
}
