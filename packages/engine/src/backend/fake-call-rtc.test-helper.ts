/* eslint-disable @typescript-eslint/no-explicit-any */
// 從 SDK 的 tests/call/fake-call-rtc.ts 移植（型別放寬）：測 SdkCall 用的假 WebRTC 與媒體（ADR-0435）。

export class FakeTrack {
  stopped = false;
  constructor(readonly kind: string) {}
  stop() {
    this.stopped = true;
  }
}

export class FakeStream {
  constructor(public tracks: FakeTrack[] = []) {}
  getTracks() {
    return this.tracks;
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === "video");
  }
  addTrack(track: any) {
    this.tracks.push(track as FakeTrack);
  }
  removeTrack(track: any) {
    this.tracks = this.tracks.filter((t) => t !== track);
  }
}

class FakeSender {
  constructor(public track: any | null) {}
  async replaceTrack(track: any | null) {
    this.track = track;
  }
}

class FakeTransceiver {
  readonly sender: FakeSender;
  readonly receiver: { track: any | null };
  constructor(
    public direction: string,
    kind: string,
  ) {
    this.sender = new FakeSender(null);
    this.receiver = { track: new FakeTrack(kind) };
  }
}

let nextId = 0;

export class FakeCallPc {
  /** SdkCall 在工廠裡併入的 ICE 設定（ADR-0435 測試看這個） */
  config: any;
  readonly id = `call-pc${nextId++}`;
  connectionState = "new";
  closed = false;
  readonly tracks: any[] = [];
  readonly transceivers: FakeTransceiver[] = [];
  readonly senders: FakeSender[] = [];
  readonly candidatesAdded: unknown[] = [];
  onicecandidate: any = null;
  ontrack: any = null;
  onconnectionstatechange: (() => void) | null = null;

  constructor(private readonly network: FakeCallNetwork) {
    network.pcs.set(this.id, this);
  }

  async createOffer() {
    return { type: "offer", sdp: `fake:${this.id}` };
  }
  async createAnswer() {
    return { type: "answer", sdp: `fake:${this.id}` };
  }
  async setLocalDescription() {
    setTimeout(() => {
      this.onicecandidate?.({ candidate: { candidate: `candidate:${this.id}`, sdpMid: "0", sdpMLineIndex: 0 } });
      this.onicecandidate?.({ candidate: null });
    }, 0);
  }
  async setRemoteDescription(description: { type: string; sdp: string }) {
    if (description.type === "offer" && !this.transceivers.some((t) => t.receiver.track?.kind === "video")) {
      // 真的瀏覽器：答方為對方的視訊 m-line 自動建立 recvonly 的 transceiver（ADR-0338 §3 的坑）
      this.transceivers.push(new FakeTransceiver("recvonly", "video"));
    }
    if (description.type === "answer") {
      const answerer = this.network.pcs.get(description.sdp.slice("fake:".length));
      if (answerer) this.network.link(this, answerer);
    }
  }
  async addIceCandidate(candidate: unknown) {
    this.candidatesAdded.push(candidate);
  }
  addTrack(track: any) {
    this.tracks.push(track);
    this.senders.push(new FakeSender(track));
  }
  addTransceiver(kind: string, init: { direction: string }) {
    this.transceivers.push(new FakeTransceiver(init.direction, kind));
  }
  getTransceivers() {
    return this.transceivers;
  }
  getSenders(): any[] {
    return [...this.senders, ...this.transceivers.map((t) => t.sender)];
  }
  close() {
    this.closed = true;
    this.connectionState = "closed";
  }
  setState(state: string) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
  videoTransceiver() {
    return this.transceivers.find((t) => t.receiver.track?.kind === "video");
  }
}

export class FakeCallNetwork {
  mode: "ok" | "fail" = "ok";
  readonly pcs = new Map<string, FakeCallPc>();
  readonly created: FakeCallPc[] = [];
  readonly factory: any = (config: any) => {
    const pc = new FakeCallPc(this);
    pc.config = config;
    this.created.push(pc);
    return pc;
  };
  readonly media: { constraints: { audio: boolean; video: unknown }; stream: FakeStream }[] = [];
  /** 下一次 getUserMedia 要失敗（例如使用者不給相機權限） */
  denyNext = false;
  readonly getUserMedia: any = async (constraints: any) => {
    if (this.denyNext) {
      this.denyNext = false;
      throw new Error("NotAllowedError");
    }
    const tracks = [...(constraints.audio ? [new FakeTrack("audio")] : []), ...(constraints.video ? [new FakeTrack("video")] : [])];
    const stream = new FakeStream(tracks);
    this.media.push({ constraints, stream });
    return stream;
  };

  link(offerer: FakeCallPc, answerer: FakeCallPc) {
    setTimeout(() => {
      if (offerer.closed || answerer.closed) return;
      if (this.mode === "fail") {
        offerer.setState("failed");
        answerer.setState("failed");
        return;
      }
      offerer.setState("connected");
      answerer.setState("connected");
      offerer.ontrack?.({ streams: [new FakeStream(answerer.tracks as FakeTrack[])] });
      answerer.ontrack?.({ streams: [new FakeStream(offerer.tracks as FakeTrack[])] });
    }, 5);
  }
}
