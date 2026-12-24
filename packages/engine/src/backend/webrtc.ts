import {
  CandidateBatch,
  createSignal,
  DataChannelReceiver,
  encodeDcPresence,
  createDcStream,
  dcStreamCapabilities,
  streamLimitFor,
  StreamInterruptedError,
  type DcStream,
  type StreamingFileStore,
  asFileStream,
  fileSizeOf,
  fileBeginMessage,
  fileEndMessage,
  streamFileChunks,
  encodeTyping,
  readSignal,
  type IceCandidateData,
  type NostrEvent,
  type OutgoingFile,
  type OutgoingFileStream,
  type OpenFileSink,
  type PubkeyHex,
  type ReceivedFile,
  type SecretKey,
  type Signal,
  FileSourceUnavailableError,
  getPublicKey,
} from "@cinderous/core";
import { IcePathTracker, type IcePath } from "./ice-path.js";

/** ICE candidate 批次的去抖動視窗（毫秒）：把一陣爆發的候選合併成一則信令。 */
const CANDIDATE_BATCH_MS = 60;

/** WebRTC 檔案傳輸管理器對外的事件。 */
export interface TransferHandlers {
  /** 送出已封裝好的信令事件到中繼站。 */
  publishSignal: (event: NostrEvent) => void;
  /** 傳送進度（bytesSent / size）。 */
  onOutgoingProgress: (peer: PubkeyHex, id: string, sent: number, size: number) => void;
  /** 收檔進度（received / size；ADR-0363）。續傳時 `received` 含斷點之前的部分。 */
  onIncomingProgress?: (peer: PubkeyHex, id: string, received: number, size: number) => void;
  /** 收到完整檔案。 */
  onIncoming: (peer: PubkeyHex, file: ReceivedFile) => void;
  /**
   * 續傳斷點查詢（ADR-0355）：這個檔本機的暫存檔已經有幾個位元組？
   * 未提供＝不協商續傳（中斷後從頭重送）。
   */
  resumeOffset?: (
    peer: PubkeyHex,
    meta: { id: string; name: string; mime: string; size: number },
  ) => number | Promise<number>;
  /** 經 P2P 通道收到「正在輸入中」（F5 卸載）。 */
  onTyping?: (peer: PubkeyHex) => void;
  /**
   * 經 P2P 通道收到對方在線狀態（ADR-0088 (e)：心跳卸載中繼）。
   * `hb`＝對方自報的信標節奏（毫秒，ADR-0109）；缺少則收端退回預設容忍窗（相容舊版）。
   */
  onPresence?: (peer: PubkeyHex, p: { s: string; m: string; np: string; hb?: number }) => void;
  /** 錯誤（傳輸失敗、對方不可達等）。 */
  onError: (peer: PubkeyHex, reason: string) => void;
  /**
   * P2P 直連狀態改變（ADR-0213）：`connected`＝資料通道開啟（直連可用，檔案/通話/輸入中可走 P2P），
   * `false`＝通道關閉或連線失敗（降級走 relay）。供對話標題列顯示連線品質晶片。
   *
   * `path`＝這條連線的位元組實際走哪（ADR-0344）：`direct`（零成本）／`relay`（經 TURN、**按流量
   * 計費**）／`unknown`（尚未測出）。`connected=false` 時無意義。通道一開會先以 `unknown` 發一次，
   * 探測有結果且**與前次不同**才再發——所以同一條連線會收到多次 `true`，UI 要能吃重複。
   */
  onConnectionState?: (peer: PubkeyHex, connected: boolean, path?: IcePath) => void;
  /**
   * 資料通道剛打開（ADR-0433 階段二）：宿主趁這時送一則在線狀態，對方才馬上知道我們聽得懂新格式，
   * 不必等下一次心跳（閒置時最多 5 分鐘）。
   */
  onChannelOpen?: (peer: PubkeyHex) => void;
}

/** 進行中的送檔工作（供進度回報）。 */
interface OutJob {
  id: string;
  /** 已正規化為惰性來源（ADR-0346）：位元組檔與 Blob 檔共用同一條送出管線。 */
  file: OutgoingFileStream;
  /** 儲存槽存放來源標註（ADR-0161／審查修正）：隨 file-begin 傳，讓收端無需 relay metadata。 */
  origin?: string;
  /**
   * 這是中斷後的重試（ADR-0355）：送出 `file-begin` 後**等一下**對方的 `file-resume`，
   * 拿到斷點才開始送分塊。第一次送不等——那會給每個檔案加上一次無謂的往返。
   */
  mayResume?: boolean;
  /** 已重試次數（有上限，避免對端一直斷線時無限重排）。 */
  attempts?: number;
}

interface PeerConn {
  pc: RTCPeerConnection;
  dc?: RTCDataChannel;
  rx: DataChannelReceiver;
  hasRemote: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  outbox: OutJob[];
  /** 最近一次送出 offer、接受 offer 或套用 answer 的時間（ADR-0384）；超過 NEGOTIATION_STALE_MS 還沒通就算卡住。 */
  negotiatedAt: number | undefined;
  candBatch: CandidateBatch;
  candTimer: ReturnType<typeof setTimeout> | undefined;
  /** ICE 路徑追蹤（ADR-0344）：通道開啟時 start、關閉時 reset。 */
  pathTracker: IcePathTracker;
  /** 等待中的續傳協商：傳輸 id → 收到 `file-resume` 時要呼叫的解析函式（ADR-0355）。 */
  resumeWaiters: Map<string, (have: number) => void>;
  /**
   * 對端是否回過能力回執（`file-resume`）＝它聽得懂新訊息（ADR-0355）。
   *
   * 🔴 沒有這個旗標就不能送 `file-end`：舊版收端遇到不認得的控制訊息會呼叫 `onError`，
   * 那條路一路走到 App 會在對話裡跳一行 ⚠ 警告——為了加校驗而讓對方看到假錯誤，不可接受。
   */
  peerUnderstandsV2: boolean;
  /** 是否已有一個檔案正在送（非同步管線需要防重入才不會兩檔交錯）。 */
  sending: boolean;
  /** 自己的 offer 正在產生、還沒設成本地描述（ADR-0384：判斷 offer 有沒有撞在一起）。 */
  makingOffer: boolean;
  /** 新格式的收送方（ADR-0433）：第一個 0xCB 框到、或第一次用新格式送時才建立 */
  stream?: DcStream | undefined;
  /** 對方在 presence 宣告的新格式能力（ADR-0433；`s1`＝100 MiB 以內、`s2`＝落盤，同舊格式上限） */
  peerStreamCaps: readonly string[];
  /**
   * 底層連線已經死了（`failed`，或 `disconnected` 超過 DISCONNECT_GRACE_MS）。
   * ⚠ 網路一斷，資料通道常常還停在 `open`：只看 `readyState` 會以為還活著、永遠不重談，
   * 送檔寫進死掉的通道、停在 0%（真機驗收 2026-12-24）。
   */
  dead?: boolean;
  /** `disconnected` 的寬限計時器：短暫抖動會自己恢復，撐過寬限期還沒恢復才算死 */
  downTimer?: ReturnType<typeof setTimeout> | undefined;
  /** 這條連線的通道開通過：之後斷了才自動重連（從沒連通過的對象，例如對稱型 NAT，不白送信令） */
  everOpened?: boolean;
}

/** 通道真的能用：開著，而且底層連線沒死 */
function channelUsable(peer: PeerConn | undefined): peer is PeerConn & { dc: RTCDataChannel } {
  return !!(peer?.dc && peer.dc.readyState === "open" && !peer.dead);
}

/**
 * 協商多久沒談成就算卡住（ADR-0384）：offer 或 answer 是中繼上的即時事件，對方不在線或連線抖一下就掉了，
 * 那條連線不會自己好。過了這段時間，打開對話會換一條新連線重談，自己等著的 offer 也不再擋住對方的。
 */
const NEGOTIATION_STALE_MS = 10_000;
/** `disconnected` 撐多久還沒恢復就當連線已死、換新連線重談（瀏覽器自己判成 `failed` 常要 30 秒以上） */
const DISCONNECT_GRACE_MS = 8_000;
/**
 * 開通過的直連斷掉後，自動重談的等待時間（逐次拉長；用完就停，等使用者開對話或送檔）。
 * 介面在「直連未建立」時會停用傳檔，沒有這一步就只能重開對話才接得回來（真機驗收 2026-12-24）。
 */
const RECONNECT_DELAYS_MS = [3_000, 10_000, 30_000, 60_000, 120_000];
/** 記住最近處理過的信令事件 id（ADR-0384）：同一顆 offer 重播會讓剛談好的連線被換掉。 */
const SEEN_SIGNALS_MAX = 256;

/** 續傳協商的等待上限：超過就當對方沒有斷點，從頭送。 */
const RESUME_WAIT_MS = 400;
/** 單一檔案的重試次數上限。 */
const MAX_RESEND_ATTEMPTS = 3;
/**
 * ADR-0433 階段二：對方宣告過新格式的能力、檔案又不超過那個能力的上限時，用新格式（SDK `StreamTransfer`）送。
 * 真機互傳驗收通過之前可以改成 false 退回只送舊格式（收仍兩種都收）。
 */
const SEND_STREAM_FORMAT = true;

const HIGH_WATER = 1 << 20; // 1 MiB：超過就暫緩送出，避免撐爆緩衝
const CHUNK_SIZE = 16_384;

/** 進度回報的最小間隔（毫秒；ADR-0363）。約每秒 6～7 次，肉眼已是連續的。 */
const PROGRESS_INTERVAL_MS = 150;

/**
 * 背壓排空的保險計時器（毫秒，ADR-0345）。
 *
 * 正常路徑是 `bufferedamountlow` 事件。這個計時器只在「事件因競態而錯過」時救場——
 * 見 `flush()` 裡的說明。**不是輪詢**：事件一到就清掉，正常傳輸中它一次都不會觸發。
 */
const DRAIN_FALLBACK_MS = 250;

/**
 * 每個聯絡人一條 WebRTC P2P 連線，複用 core 的 signaling / datachannel：
 * SDP/ICE 經注入的 `publishSignal` 走中繼交換，連上後以資料通道傳檔（分塊 + 進度）。
 * 檔案內容不經中繼，僅走 P2P（DTLS 加密）。
 */
export class WebRtcTransfer {
  private readonly peers = new Map<PubkeyHex, PeerConn>();
  private seq = 0;
  /** 每個傳輸 id 上次回報進度的時刻（節流用；ADR-0363）。 */
  private readonly lastProgressAt = new Map<string, number>();

  /**
   * 回報進度，**節流**（ADR-0363）。
   *
   * 分塊是 16 KiB，而檔案上限已經是 1 GiB（ADR-0346／0355）——逐塊回報＝**六萬五千次**
   * 回呼，而每一次在 UI 端都是一趟「掃過整條對話、重建陣列」。改動上限的那次沒有回頭看
   * 這裡，於是一個大檔傳輸會讓兩端的介面整段卡住。
   *
   * 頭尾一定送：`received === size` 是完成、`0` 是起點，兩者漏掉都會讓進度條停在錯的地方。
   */
  private throttled(id: string, received: number, size: number, emit: () => void): void {
    const now = Date.now();
    const last = this.lastProgressAt.get(id) ?? 0;
    if (received > 0 && received < size && now - last < PROGRESS_INTERVAL_MS) return;
    this.lastProgressAt.set(id, now);
    if (received >= size) this.lastProgressAt.delete(id); // 傳完就不必再佔著
    emit();
  }

  constructor(
    private readonly ownSk: SecretKey,
    private readonly handlers: TransferHandlers,
    /** ICE 設定；可為函式以於每次建連時取當前值（企業強制 TURN 動態生效）。 */
    private readonly rtcConfig?: RTCConfiguration | (() => RTCConfiguration | undefined),
    /** 收檔串流落盤的去處（ADR-0347）；未提供＝一律走記憶體。 */
    private readonly openSink?: OpenFileSink,
    /** 新格式收檔的落盤暫存（ADR-0433 階段二）；未提供＝記憶體暫存、只宣告 `s1` */
    private readonly streamStore?: StreamingFileStore,
  ) {}

  /** 主動建立與對方的 P2P 通道（開啟對話時呼叫，讓後續狀態/輸入中可走 P2P）。 */
  connect(peerPk: PubkeyHex): void {
    this.ensureNegotiation(peerPk);
  }

  /**
   * 通道沒開、也沒有正在進行的協商 → 送 offer（ADR-0384）。之前談過卻沒通（卡住超過 NEGOTIATION_STALE_MS）的，
   * 換一條新連線再談：舊連線的 DTLS 角色已經定了，在上面重談會和對方的新連線撞角色（實測「Failed to set SSL role」）。
   */
  private ensureNegotiation(peerPk: PubkeyHex): void {
    const existing = this.peers.get(peerPk);
    if (existing && !existing.dead) {
      if (existing.dc?.readyState === "open" || existing.makingOffer) return;
      if (existing.negotiatedAt !== undefined && Date.now() - existing.negotiatedAt < NEGOTIATION_STALE_MS) return; // 談判中
    }
    const used = existing !== undefined && (existing.dead === true || existing.negotiatedAt !== undefined || existing.dc !== undefined);
    const peer = used ? this.replacePeer(peerPk, existing) : this.ensurePeer(peerPk);
    void this.startOffer(peerPk, peer);
  }

  /** 換一條新連線（ADR-0384）：舊的先卸掉事件處理再關（不回報「直連中斷」，除非它原本是開著的）；待送的檔案帶過去。 */
  private replacePeer(peerPk: PubkeyHex, old: PeerConn): PeerConn {
    if (old.candTimer !== undefined) clearTimeout(old.candTimer);
    if (old.downTimer !== undefined) clearTimeout(old.downTimer);
    old.pathTracker.reset();
    const wasOpen = old.dc?.readyState === "open" && !old.dead; // 已判死的，先前就報過「直連中斷」
    if (old.dc) {
      old.dc.onopen = old.dc.onclose = old.dc.onerror = old.dc.onmessage = null;
      try {
        old.dc.close();
      } catch {
        /* 忽略 */
      }
    }
    old.pc.onicecandidate = null;
    old.pc.onconnectionstatechange = null;
    old.pc.ondatachannel = null;
    try {
      old.pc.close();
    } catch {
      /* 忽略 */
    }
    this.peers.delete(peerPk);
    if (wasOpen) this.handlers.onConnectionState?.(peerPk, false);
    const fresh = this.ensurePeer(peerPk);
    fresh.outbox = old.outbox;
    return fresh;
  }

  /** 若與對方的 P2P 通道已開，經其送出「正在輸入中」並回傳 true（卸載中繼）；否則 false。 */
  sendTyping(peerPk: PubkeyHex): boolean {
    const peer = this.peers.get(peerPk);
    if (channelUsable(peer)) {
      peer.dc.send(encodeTyping());
      return true;
    }
    return false;
  }

  /**
   * 若 P2P 通道已開，經其送出在線狀態並回傳 true（ADR-0088：心跳卸載中繼）；否則 false。
   *
   * `hb`＝自報的信標節奏（ADR-0109）。**必須帶**：這條訊息是由 `beat()` 送出的，節奏與心跳
   * 相同——閒置時每 5 分鐘才一則。收端若用固定的短窗判離線，會把在線的人誤判為離線。
   */
  sendPresence(peerPk: PubkeyHex, p: { s: string; m: string; np: string; hb?: number }): boolean {
    const peer = this.peers.get(peerPk);
    if (channelUsable(peer)) {
      peer.dc.send(encodeDcPresence(p.s, p.m, p.np, p.hb, dcStreamCapabilities(this.streamStore !== undefined))); // ADR-0433：宣告聽得懂新格式
      return true;
    }
    return false;
  }

  /** 與對方是否有活的 P2P 資料通道（供心跳抑制判斷，ADR-0088）。 */
  hasOpenChannel(peerPk: PubkeyHex): boolean {
    const peer = this.peers.get(peerPk);
    return channelUsable(peer);
  }

  /**
   * 與對方目前的 ICE 路徑（ADR-0344）：**最近一次探測的快取值**，同步、零成本。
   *
   * 通道未開一律 `"unknown"`——沒連上就沒有「路徑」可言，不要拿它當「直連」的反義詞用。
   */
  icePath(peerPk: PubkeyHex): IcePath {
    const peer = this.peers.get(peerPk);
    if (!peer?.dc || peer.dc.readyState !== "open") return "unknown";
    return peer.pathTracker.path;
  }

  /**
   * 立刻重測與對方的 ICE 路徑並回傳（ADR-0344）。會更新快取，變化時一併回報 `onConnectionState`。
   *
   * **送大檔前該叫這個，而不是 `icePath()`**：快取只在通道開啟後的前 15 秒內補測過，之後
   * 的切換（ICE restart、Wi-Fi 換 4G）不會反映。真正在意成本的時刻就重測一次，很便宜。
   */
  async refreshIcePath(peerPk: PubkeyHex): Promise<IcePath> {
    const peer = this.peers.get(peerPk);
    if (!peer?.dc || peer.dc.readyState !== "open") return "unknown";
    await peer.pathTracker.refresh(peer.pc);
    return this.icePath(peerPk);
  }

  /** 傳送一個檔案給對方，回傳此傳輸的 id（供 UI 追蹤進度）。 */
  /** 產生一個傳輸 id。群組傳檔（ADR-0124）先產一個，再讓每位成員**共用**它。 */
  newTransferId(): string {
    return `f${Date.now()}_${this.seq++}`;
  }

  /**
   * @param tid 外部指定的傳輸 id（ADR-0124 群組傳檔）。
   *
   * **群組的每位成員必須共用同一個 tid**：metadata 只有一個（rumor 跨成員共用），
   * 若每條 P2P 各自產 id，收件端就對不回同一則訊息——位元組到了，卻不知道它屬於哪一則。
   */
  sendFile(peerPk: PubkeyHex, file: OutgoingFile | OutgoingFileStream, tid?: string, origin?: string): string {
    const id = tid ?? this.newTransferId();
    const peer = this.ensurePeer(peerPk);
    // 進 outbox 就正規化為惰性來源（ADR-0346）：位元組檔包一層 subarray（零複製），
    // Blob 檔原樣帶入 ⇒ 底下的送出管線只需要認得一種東西。
    peer.outbox.push({ id, file: asFileStream(file), ...(origin !== undefined ? { origin } : {}) });
    if (channelUsable(peer)) {
      this.flush(peerPk, peer);
    } else {
      this.ensureNegotiation(peerPk); // 換新連線時待送的檔案會一起帶過去
    }
    return id;
  }

  /** 處理收到的信令事件（kind 21000）。 */
  onSignalEvent(event: NostrEvent): void {
    let sender: PubkeyHex;
    let signal: Signal;
    try {
      const read = readSignal(event, this.ownSk);
      sender = read.sender;
      signal = read.signal;
    } catch {
      return;
    }
    // 同一顆信令重播（ADR-0384）：再套一次 offer 會把剛談好的連線換掉
    if (this.seenSignals.has(event.id)) return;
    this.seenSignals.add(event.id);
    if (this.seenSignals.size > SEEN_SIGNALS_MAX) this.seenSignals.delete(this.seenSignals.values().next().value!);
    const peer = this.ensurePeer(sender);
    void this.applySignal(sender, peer, signal);
  }

  /** 沖出累積的 ICE candidate，以單一批次信令送出。 */
  private flushCandidates(peerPk: PubkeyHex, peer: PeerConn): void {
    if (peer.candTimer !== undefined) {
      clearTimeout(peer.candTimer);
      peer.candTimer = undefined;
    }
    const batch = peer.candBatch.drain();
    if (batch) this.handlers.publishSignal(createSignal(batch, this.ownSk, peerPk));
  }

  /** 關閉所有連線（後端 stop 時呼叫）。 */
  close(): void {
    for (const peer of this.peers.values()) {
      if (peer.candTimer !== undefined) clearTimeout(peer.candTimer);
      if (peer.downTimer !== undefined) clearTimeout(peer.downTimer);
      peer.pathTracker.reset();
      try {
        peer.pc.close();
      } catch {
        /* 忽略 */
      }
    }
    this.peers.clear();
    this.closed = true;
    for (const pk of [...this.reconnects.keys()]) this.clearReconnect(pk);
  }

  private ensurePeer(peerPk: PubkeyHex): PeerConn {
    const existing = this.peers.get(peerPk);
    if (existing) return existing;
    const pc = new RTCPeerConnection(typeof this.rtcConfig === "function" ? this.rtcConfig() : this.rtcConfig);
    const conn: PeerConn = {
      pc,
      rx: new DataChannelReceiver(
        {
          onFile: (file) => this.handlers.onIncoming(peerPk, file),
          // ADR-0363：收檔進度。核心逐塊回報，節流在這一層（核心不持有時鐘）。
          onProgress: (id, received, size) =>
            this.throttled(id, received, size, () =>
              this.handlers.onIncomingProgress?.(peerPk, id, received, size),
            ),
          onTyping: () => this.handlers.onTyping?.(peerPk),
          onPresence: (p) => {
            conn.peerStreamCaps = p.fx ?? [];
            const { fx: _fx, ...presence } = p;
            this.handlers.onPresence?.(peerPk, presence);
          },
          // ADR-0433 階段一：新格式的框交給 SDK StreamTransfer（第一次用到才建）
          onStreamFrame: (bytes) => this.streamOf(peerPk, conn).feed(bytes),
          onError: (reason) => this.handlers.onError(peerPk, reason),
          // 續傳協商（ADR-0355）。`reply` 恆接：它同時承載能力回執，沒有宿主的
          // `resumeOffset` 也要回（have=0），否則整檔校驗永遠用不上。
          reply: (m: string) => {
            if (conn.dc?.readyState === "open") conn.dc.send(m);
          },
          onResumeRequest: (id, have, peerVersion) => {
            // 收到回執＝對端是新版。這是送 `file-end` 的唯一依據。
            if (peerVersion >= 2) conn.peerUnderstandsV2 = true;
            const waiter = conn.resumeWaiters.get(id);
            if (waiter) {
              conn.resumeWaiters.delete(id);
              waiter(have);
            }
          },
          ...(this.handlers.resumeOffset
            ? { resumeOffset: (meta) => this.handlers.resumeOffset!(peerPk, meta) }
            : {}),
        },
        {},
        this.openSink, // ADR-0347：大檔串流落盤；未提供＝一律走記憶體（既有行為）
      ),
      hasRemote: false,
      pendingCandidates: [],
      outbox: [],
      negotiatedAt: undefined,
      resumeWaiters: new Map(),
      peerUnderstandsV2: false,
      peerStreamCaps: [],
      sending: false,
      makingOffer: false,
      candBatch: new CandidateBatch(),
      candTimer: undefined,
      // 判定有變才會進來（tracker 自己去重）；只在通道仍開著時上報，避免斷線後的殘響。
      pathTracker: new IcePathTracker((path) => {
        if (conn.dc?.readyState === "open") this.handlers.onConnectionState?.(peerPk, true, path);
      }),
    };
    pc.onicecandidate = (ev) => {
      const c = ev.candidate;
      if (!c) {
        // null candidate = 蒐集完成，立即沖出剩餘批次
        this.flushCandidates(peerPk, conn);
        return;
      }
      conn.candBatch.add({
        candidate: c.candidate,
        ...(c.sdpMid != null ? { sdpMid: c.sdpMid } : {}),
        ...(c.sdpMLineIndex != null ? { sdpMLineIndex: c.sdpMLineIndex } : {}),
      });
      // 去抖動：一陣爆發的候選合併成單一 candidates 信令送出（A6）。
      if (conn.candTimer === undefined) {
        conn.candTimer = setTimeout(() => this.flushCandidates(peerPk, conn), CANDIDATE_BATCH_MS);
      }
    };
    pc.onconnectionstatechange = () => {
      // P2P 是盡力而為的加值通道（檔案／在線／輸入中）；失敗**不影響訊息**（文字走 relay）。
      // 跨網路／對稱型 NAT 連不起來屬預期，故**不對使用者報錯**、只記錄降級（ADR-0210）。
      const state = pc.connectionState;
      if (state === "disconnected") {
        // 短暫抖動會自己恢復；撐過寬限期還沒好才當死（換網路、關 Wi-Fi 時常停在這裡不轉 failed）
        conn.downTimer ??= setTimeout(() => {
          conn.downTimer = undefined;
          if (pc.connectionState === "disconnected") this.markDead(peerPk, conn);
        }, DISCONNECT_GRACE_MS);
        return;
      }
      if (conn.downTimer !== undefined) {
        clearTimeout(conn.downTimer);
        conn.downTimer = undefined;
      }
      if (state === "failed") this.markDead(peerPk, conn);
    };
    // 由對方發起時，透過 ondatachannel 取得通道
    pc.ondatachannel = (ev) => this.attachChannel(peerPk, conn, ev.channel);
    this.peers.set(peerPk, conn);
    return conn;
  }

  /**
   * 底層連線死了：報「直連未建立」；還有檔案等著送就立刻換新連線重談（不必等使用者重開對話）。
   * 送到一半的那個檔，舊通道一關就會排回共用的 outbox（見 `flush`），新通道開了從斷點續傳。
   */
  private markDead(peerPk: PubkeyHex, conn: PeerConn): void {
    if (this.peers.get(peerPk) !== conn || conn.dead) return;
    console.debug("[webrtc] P2P failed → degraded to relay", peerPk);
    conn.dead = true;
    conn.pathTracker.reset(); // ADR-0344：連線沒了，排程中的探測沒有意義，清掉免得洩漏計時器
    this.handlers.onConnectionState?.(peerPk, false); // ADR-0213：標題列晶片轉「直連未建立」
    if (conn.outbox.length > 0 || conn.sending) this.ensureNegotiation(peerPk);
    if (conn.everOpened) this.scheduleReconnect(peerPk);
  }

  private async startOffer(peerPk: PubkeyHex, peer: PeerConn): Promise<void> {
    peer.negotiatedAt = Date.now();
    const dc = peer.pc.createDataChannel("buddy");
    this.attachChannel(peerPk, peer, dc);
    peer.makingOffer = true;
    try {
      const offer = await peer.pc.createOffer();
      // ADR-0384：產生 offer 的空檔裡已經在新連線上接受了對方的 offer（我是讓步的一方）→ 這顆不送了
      if (this.peers.get(peerPk) !== peer || peer.pc.signalingState !== "stable") return;
      await peer.pc.setLocalDescription(offer);
      this.handlers.publishSignal(createSignal({ type: "offer", sdp: offer.sdp ?? "" }, this.ownSk, peerPk));
    } catch (e) {
      // 直連是盡力而為（ADR-0210）：不在對話裡報錯，下次打開對話再談
      console.debug("[webrtc] 建立 offer 失敗", peerPk, e);
    } finally {
      peer.makingOffer = false;
    }
  }

  /**
   * 雙方同時發起直連時誰讓步（ADR-0384，WebRTC「perfect negotiation」）：公鑰較大的一方讓步——
   * 放棄自己的 offer、在新連線上接受對方的；較小的一方略過對方的 offer、等自己那顆的 answer。兩端算出的結果必然相反。
   */
  private isPolite(peerPk: PubkeyHex): boolean {
    this.ownPk ??= getPublicKey(this.ownSk);
    return this.ownPk > peerPk;
  }
  private ownPk: PubkeyHex | undefined;
  private readonly seenSignals = new Set<string>();
  /** 自動重連（ADR-0436）：每個對象已試幾次、下一次的計時器 */
  private readonly reconnects = new Map<PubkeyHex, { attempts: number; timer?: ReturnType<typeof setTimeout> | undefined }>();

  /** 開通過的直連斷了：排下一次自動重談（次數用完就停） */
  private scheduleReconnect(peerPk: PubkeyHex): void {
    const r = this.reconnects.get(peerPk) ?? { attempts: 0 };
    if (r.timer !== undefined || r.attempts >= RECONNECT_DELAYS_MS.length) return;
    const delay = RECONNECT_DELAYS_MS[r.attempts]!;
    r.timer = setTimeout(() => {
      r.timer = undefined;
      r.attempts += 1;
      if (this.closed || channelUsable(this.peers.get(peerPk))) return;
      this.ensureNegotiation(peerPk);
      this.scheduleReconnect(peerPk); // 這次沒談成的話，下一次再試（談成了 onOpen 會清掉）
    }, delay);
    (r.timer as unknown as { unref?: () => void }).unref?.();
    this.reconnects.set(peerPk, r);
  }

  private clearReconnect(peerPk: PubkeyHex): void {
    const r = this.reconnects.get(peerPk);
    if (r?.timer !== undefined) clearTimeout(r.timer);
    this.reconnects.delete(peerPk);
  }
  private closed = false;

  /** 這條通道上新格式的收方（ADR-0433 階段一）；控制框經同一條通道送回 */
  private streamOf(peerPk: PubkeyHex, peer: PeerConn): DcStream {
    peer.stream ??= createDcStream(
      peerPk,
      (data) => this.sendWithBackpressure(peer, data),
      {
        onFile: (file) => this.handlers.onIncoming(peerPk, file),
        onProgress: (id, received, size) =>
          this.throttled(id, received, size, () => this.handlers.onIncomingProgress?.(peerPk, id, received, size)),
      },
      {
        ...(this.streamStore ? { store: this.streamStore } : {}),
        ...(this.openSink ? { openSink: this.openSink } : {}),
      },
    );
    return peer.stream;
  }

  /**
   * 新格式的框經這裡送（ADR-0433 階段二）：通道緩衝超過高水位就等它排空，大檔才不會把緩衝撐爆。
   * 等待用排空事件加保險計時器（同舊格式 `flush` 的理由：事件可能剛好錯過）。通道關了就丟掉——SDK 那邊會收到關閉。
   */
  private async sendWithBackpressure(peer: PeerConn, data: Uint8Array): Promise<void> {
    for (;;) {
      const dc = peer.dc;
      if (!dc || dc.readyState !== "open") return;
      if ((dc.bufferedAmount ?? 0) <= HIGH_WATER) {
        dc.send(data as Uint8Array<ArrayBuffer>);
        return;
      }
      await new Promise<void>((resolve) => {
        const done = (): void => {
          dc.removeEventListener("bufferedamountlow", done);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, DRAIN_FALLBACK_MS);
        (timer as unknown as { unref?: () => void }).unref?.();
        dc.addEventListener("bufferedamountlow", done);
      });
    }
  }

  /**
   * 用新格式送一個檔（ADR-0433 階段二）。中斷就排回 outbox 等通道再開（大檔續傳由 SDK 做：收方回報已有多少）；
   * 其他失敗收斂成使用者看得到的錯誤（同舊格式 `pump` 的處理）。
   */
  private sendViaStream(peerPk: PubkeyHex, peer: PeerConn, job: OutJob, size: number): void {
    const stream = this.streamOf(peerPk, peer);
    stream
      .sendFile({ id: job.id, file: job.file, ...(job.origin !== undefined ? { origin: job.origin } : {}) }, (sent) =>
        this.throttled(job.id, sent, size, () => this.handlers.onOutgoingProgress(peerPk, job.id, sent, size)),
      )
      .then(() => this.handlers.onOutgoingProgress(peerPk, job.id, size, size))
      .catch((e: unknown) => {
        if (e instanceof StreamInterruptedError && (job.attempts ?? 0) < MAX_RESEND_ATTEMPTS) {
          peer.outbox.unshift({ ...job, attempts: (job.attempts ?? 0) + 1 });
          return; // 不報錯：可續傳的中斷
        }
        this.handlers.onError(
          peerPk,
          e instanceof FileSourceUnavailableError
            ? `送不出「${e.fileName}」：檔案已不在原來的位置`
            : e instanceof StreamInterruptedError
              ? "傳輸中斷"
              : `送檔失敗：${e instanceof Error ? e.message : String(e)}`,
        );
        this.handlers.onOutgoingProgress(peerPk, job.id, 0, size);
      })
      .finally(() => {
        peer.sending = false;
        this.flush(peerPk, peer);
      });
  }

  private attachChannel(peerPk: PubkeyHex, peer: PeerConn, dc: RTCDataChannel): void {
    peer.dc = dc;
    dc.binaryType = "arraybuffer"; // 檔案分塊以二進位框架送達（省 base64 膨脹）
    // ADR-0345：背壓改事件驅動。門檻設在高水位的一半——等它**全空**才續傳會讓管線
    // 一鬆一緊、吞吐掉一截；留一半在路上，續傳時網卡不會有空窗。
    dc.bufferedAmountLowThreshold = HIGH_WATER / 2;
    dc.onmessage = (m) => peer.rx.receive(m.data as string | ArrayBuffer);
    const onOpen = () => {
      // ADR-0213：通道可用 → 標題列晶片亮起。ADR-0344：此刻還不知道走哪條路，先誠實報 unknown，
      // 探測有結果再補一則（UI 因此會看到同一條連線的多次 true——這是預期，不是抖動）。
      this.handlers.onConnectionState?.(peerPk, true, "unknown");
      peer.everOpened = true;
      this.clearReconnect(peerPk); // 接回來了：重連計數歸零
      peer.pathTracker.start(peer.pc);
      this.handlers.onChannelOpen?.(peerPk); // ADR-0433 階段二：馬上宣告能力，不等下一次心跳
      this.flush(peerPk, peer);
    };
    dc.onopen = onOpen;
    dc.onclose = () => {
      peer.pathTracker.reset();
      peer.stream?.close(); // ADR-0433：進行中的新格式工作階段算中斷
      peer.stream = undefined;
      this.handlers.onConnectionState?.(peerPk, false); // ADR-0213：直連中斷
      // 還有檔案等著送：換新連線重談（送到一半的會在下一輪 pump 排回 outbox）
      if (this.peers.get(peerPk) === peer && (peer.outbox.length > 0 || peer.sending)) {
        peer.dead = true;
        this.ensureNegotiation(peerPk);
      }
      if (this.peers.get(peerPk) === peer && peer.everOpened) this.scheduleReconnect(peerPk);
    };
    dc.onerror = () => this.handlers.onError(peerPk, "資料通道錯誤");
    if (dc.readyState === "open") onOpen();
  }

  private async addIce(peer: PeerConn, c: IceCandidateData): Promise<void> {
    const init: RTCIceCandidateInit = {
      candidate: c.candidate,
      sdpMid: c.sdpMid ?? null,
      sdpMLineIndex: c.sdpMLineIndex ?? null,
    };
    if (!peer.hasRemote) {
      peer.pendingCandidates.push(init);
      return;
    }
    await this.tryAddIce(peer, init);
  }

  /** 候選套不上不算錯（ADR-0384）：略過的 offer、換掉的舊連線帶來的候選本來就對不上；真的連不起來由連線狀態回報。 */
  private async tryAddIce(peer: PeerConn, init: RTCIceCandidateInit): Promise<void> {
    try {
      await peer.pc.addIceCandidate(init);
    } catch (e) {
      console.debug("[webrtc] 略過套不上的 ICE 候選", e);
    }
  }

  /** 套用對方描述之後，把先到的候選補上。 */
  private async flushPendingCandidates(peer: PeerConn): Promise<void> {
    const pending = peer.pendingCandidates;
    peer.pendingCandidates = [];
    for (const c of pending) await this.tryAddIce(peer, c);
  }

  private async applySignal(peerPk: PubkeyHex, peer: PeerConn, signal: Signal): Promise<void> {
    try {
      if (signal.type === "candidate") {
        await this.addIce(peer, signal);
      } else if (signal.type === "candidates") {
        for (const c of signal.candidates) await this.addIce(peer, c);
      } else if (signal.type === "offer") {
        // ADR-0384：自己的 offer 還在等 answer（沒過期）時撞上對方的——不讓步的一方略過對方的
        const waiting = peer.makingOffer || peer.pc.signalingState !== "stable";
        const fresh = peer.negotiatedAt !== undefined && Date.now() - peer.negotiatedAt < NEGOTIATION_STALE_MS;
        if (waiting && fresh && !this.isPolite(peerPk)) return;
        // 一律在新連線上接受 offer：舊連線的 DTLS 角色可能已經定了，和對方的新連線談不攏
        const target = peer.negotiatedAt !== undefined || peer.dc !== undefined ? this.replacePeer(peerPk, peer) : peer;
        target.negotiatedAt = Date.now();
        target.pendingCandidates = peer.pendingCandidates; // 對方新 offer 的候選可能比 offer 先到
        await target.pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
        target.hasRemote = true;
        await this.flushPendingCandidates(target);
        const answer = await target.pc.createAnswer();
        await target.pc.setLocalDescription(answer);
        this.handlers.publishSignal(createSignal({ type: "answer", sdp: answer.sdp ?? "" }, this.ownSk, peerPk));
      } else {
        // 已經不在等 answer（換了新連線、或重開 App 後收到舊的）→ 過期，安靜略過（ADR-0384）
        if (peer.pc.signalingState !== "have-local-offer") return;
        await peer.pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
        peer.hasRemote = true;
        peer.negotiatedAt = Date.now();
        await this.flushPendingCandidates(peer);
      }
    } catch (e) {
      // 直連是盡力而為（ADR-0210）：不在對話裡報錯；換一條乾淨的連線，下次打開對話重談
      console.debug("[webrtc] 信令處理失敗", peerPk, e);
      const current = this.peers.get(peerPk);
      if (current) this.replacePeer(peerPk, current);
    }
  }

  /** 等對方回報續傳斷點；逾時（或對方是舊版、沒有斷點）就回 0＝從頭送。 */
  private awaitResume(peer: PeerConn, id: string): Promise<number> {
    return new Promise<number>((resolve) => {
      const timer = setTimeout(() => {
        peer.resumeWaiters.delete(id);
        resolve(0);
      }, RESUME_WAIT_MS);
      (timer as unknown as { unref?: () => void }).unref?.();
      peer.resumeWaiters.set(id, (have) => {
        clearTimeout(timer);
        resolve(have);
      });
    });
  }

  /**
   * 依序送出 outbox 內的檔案（含背壓與進度）。
   *
   * ## 三件事和最初不一樣
   *
   * 1. **分塊惰性產生**（ADR-0345）：同一時間只有一塊框架存在。原本是先把整份檔案的
   *    框架都配置出來（100 MiB 的檔＝額外一整份 100 MiB）。
   * 2. **背壓改事件驅動**（ADR-0345）：滿了就等 `bufferedamountlow`，不再每 50ms 醒來問。
   * 3. **來源惰性讀取**（ADR-0346）：分塊是逐塊向來源要的。來源若是 `Blob`/`File`，
   *    整檔從頭到尾不進 RAM——這是 pump 變成非同步的唯一理由。
   */
  private flush(peerPk: PubkeyHex, peer: PeerConn): void {
    const dc = peer.dc;
    if (!dc || dc.readyState !== "open") return;
    if (peer.sending) return; // 非同步管線：防重入才不會兩檔交錯
    const job = peer.outbox.shift();
    if (!job) return;
    peer.sending = true;
    const size = fileSizeOf(job.file);
    // ADR-0433 階段二：對方聽得懂新格式、而且收得下這個大小 → 用新格式
    if (SEND_STREAM_FORMAT && size <= streamLimitFor(peer.peerStreamCaps, job.origin !== undefined)) {
      this.sendViaStream(peerPk, peer, job, size);
      return;
    }
    // 整檔雜湊只在對端回過能力回執時才算：不算就不必為了雜湊從第 0 位元組重讀一遍
    // （續傳時那是白花的本機 I/O），也不會送出對方不認得的訊息。
    let sha: string | undefined;
    const wantDigest = peer.peerUnderstandsV2;
    let chunks: AsyncIterator<Uint8Array> | undefined;
    let sentChunks = 0;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    // 讀分塊是非同步的（ADR-0346），所以 pump 可能在 await 中途被排空事件再次喚醒。
    // 這個旗標讓第二次呼叫直接返回——正在跑的那一輪自己會繼續。
    let running = false;

    const stopWaiting = (): void => {
      dc.removeEventListener("bufferedamountlow", onDrain);
      if (waiting !== undefined) clearTimeout(waiting);
      waiting = undefined;
    };
    const onDrain = (): void => {
      stopWaiting();
      void pump();
    };

    const pump = async (): Promise<void> => {
      if (running) return;
      running = true;
      try {
        await pumpLoop();
      } catch (e) {
        // 🔴 原本這裡只有 try/finally。呼叫端是 `void pump()`，所以 `pumpLoop` 一旦拋出
        // （最常見的是來源檔案傳到一半被搬走，`slice` reject），就成了 unhandled rejection：
        // `sending` 歸零了但 job 沒重排、`onError` 沒觸發，寄件者畫面停在「傳送中」，
        // 而**那個對話的外送佇列整條卡死**。與 ADR-0294 P2 修掉的靜默分歧同型。
        //
        // 現在一律收斂成使用者看得到的錯誤。**不要再 shift 一次**——`job` 在 `flush`
        // 開頭就已經從 outbox 取出來了，再 shift 會誤丟下一個還沒送的檔案。
        peer.sending = false;
        this.handlers.onError(
          peerPk,
          e instanceof FileSourceUnavailableError
            ? `送不出「${e.fileName}」：檔案已不在原來的位置`
            : `送檔失敗：${e instanceof Error ? e.message : String(e)}`,
        );
        // 進度歸零，讓 UI 的「傳送中」停下來（沿用既有 handler，不另開一個）。
        this.handlers.onOutgoingProgress(peerPk, job.id, 0, size);
        // 讀不到的檔案不重排：重試幾次都一樣，只會讓下一次 flush 再撞同一個。
        if (peer.outbox.length > 0) this.flush(peerPk, peer);
      } finally {
        running = false;
      }
    };

    const pumpLoop = async (): Promise<void> => {
      for (;;) {
        // 每一圈都重驗：讀分塊是非同步的，await 回來時通道可能已經關了。
        if (dc.readyState !== "open") {
          stopWaiting();
          peer.sending = false;
          // 中斷 → 排回 outbox 等通道再開（ADR-0355）。沒有這一步，「續傳」就只是個協定
          // 欄位——沒有人會再送第二次，收端的半截暫存檔也永遠等不到剩下的位元組。
          if ((job.attempts ?? 0) < MAX_RESEND_ATTEMPTS) {
            peer.outbox.unshift({ ...job, mayResume: true, attempts: (job.attempts ?? 0) + 1 });
            return; // 不報錯：這是一次可續傳的中斷，不是失敗
          }
          this.handlers.onError(peerPk, "傳輸中斷");
          return;
        }
        if (dc.bufferedAmount > HIGH_WATER) {
          // 掛上排空事件等它降到門檻（`bufferedAmountLowThreshold`＝HIGH_WATER/2，見 attachChannel）。
          //
          // ⚠ 另外掛一個保險計時器：事件只在 `bufferedAmount` **下降穿越**門檻時觸發，若它
          // 恰好在我們檢查與掛上監聽之間就降下去了，那一次觸發就錯過了——而錯過的後果是
          // 傳輸**永久卡住且不報錯**，是檔案傳輸最糟的失敗型態。保險計時器把「可能永久卡住」
          // 換成「最壞多等 250ms」。正常情況下事件先到，計時器會被清掉。
          dc.addEventListener("bufferedamountlow", onDrain);
          waiting = setTimeout(onDrain, DRAIN_FALLBACK_MS);
          (waiting as unknown as { unref?: () => void }).unref?.();
          return;
        }
        if (!chunks) {
          // `file-begin` 也走背壓（上面那兩道檢查已經過了才會到這裡）——收端要看到它
          // 才會回報斷點，所以它必須是第一件送出的事（ADR-0355）。
          dc.send(fileBeginMessage(job.file, job.id, CHUNK_SIZE, job.origin));
          // 續傳協商只在**重試**時等：第一次送就等一輪，等於給每個檔案加上一次無謂的往返。
          const fromByte = job.mayResume ? await this.awaitResume(peer, job.id) : 0;
          if (fromByte > 0) {
            sentChunks = Math.floor(fromByte / CHUNK_SIZE);
            this.handlers.onOutgoingProgress(peerPk, job.id, Math.min(size, fromByte), size);
          }
          chunks = streamFileChunks(
            job.file,
            job.id,
            CHUNK_SIZE,
            fromByte,
            wantDigest ? (v) => (sha = v) : undefined,
          )[Symbol.asyncIterator]();
          continue; // 回迴圈頂端重驗：協商期間通道可能已經關了
        }
        const next = await chunks.next();
        if (next.done === true) break;
        // 分塊框架為整段 buffer（offset 0），送底層 ArrayBuffer（零拷貝、無 base64 膨脹）。
        dc.send(next.value.buffer as ArrayBuffer);
        sentChunks += 1;
        const sent = Math.min(size, sentChunks * CHUNK_SIZE);
        this.throttled(job.id, sent, size, () => this.handlers.onOutgoingProgress(peerPk, job.id, sent, size));
      }
      // 結尾的整檔雜湊，緊跟最後一塊之後送出（有序通道 ⇒ 收端收齊後立刻拿到）。
      if (sha && dc.readyState === "open") dc.send(fileEndMessage(job.id, sha));
      peer.sending = false;
      // 本檔送完，繼續下一個
      this.flush(peerPk, peer);
    };
    void pump();
  }
}
