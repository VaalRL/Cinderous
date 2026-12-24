import {
  applyGroupControl,
  BoundedSet,
  applyCalendarChange,
  dueReminders,
  buildAuthEvent,
  buildVanishRequest,
  calendarEventOf,
  calendarRsvpOf,
  rsvpAudience,
  wrapCalendarEvent,
  wrapCalendarRsvp,
  wrapGroupCalendarEvent,
  type CalendarAction,
  type CalendarEvent,
  type CalendarEventInput,
  type RsvpStatus,
  canPostToGroup,
  CALL_SIGNAL_KIND,
  createHeartbeat,
  createNudge,
  createTyping,
  decodePresence,
  deletionTarget,
  deletionTraceless,
  type Filter,
  groupTarget,
  groupReceiptMode,
  groupSizeExceeded,
  generateSecretKey,
  getPublicKey,
  HEARTBEAT_ACTIVE_MS,
  HEARTBEAT_IDLE_MS,
  heartbeatCadenceMs,
  isMentioned,
  jitter,
  KIND,
  listEntries,
  TIMESTAMP_JITTER_SECONDS,
  messageExpiry,
  npubDecode,
  parseContactInput,
  npubEncode,
  nsecDecode,
  newGroupId,
  nsecEncode,
  Outbox,
  parseGroupControl,
  PresenceTracker,
  mergeBootstrapPool,
  normalizeRelay,
  ORG_ROSTER_KIND,
  reactionTarget,
  connectRelay,
  type RelayConnection,
  RELAY_LIST_KIND,
  buildSnapshotEvent,
  buildSnapshotPurge,
  openSnapshotEvent,
  SNAPSHOT_KIND,
  rosterAllowlist,
  rosterRemap,
  rosterSigners,
  shouldAdoptRoster,
  signOrgRoster,
  verifyOrgRoster,
  relayHintOf,
  shouldAdoptList,
  verifyRelayList,
  PRESENCE_SIGNAL_KIND,
  SDP_SIGNAL_KIND,
  alsoMain,
  threadRoot,
  selfCopyTarget,
  type WrappedMessage,
  wrapDeletion,
  wrapGroupControl,
  wrapGroupMessage,
  wrapMessage,
  wrapFileMessage,
  wrapGroupFile,
  wrapPresenceState,
  parseFileMeta,
  wrapReaction,
  wrapReceipt,
  receiptOf,
  FILE_CHUNK_BYTES,
  parseFileChunk,
  policyTtlSeconds,
  splitFileChunks,
  wrapFileChunk,
  BLOB_CACHE_MAX,
  BLOB_MAX_BYTES,
  cacheBlobs,
  parseAssetChunk,
  parseAssetRequest,
  rasterWithinPixelBounds,
  reassembleAssetChunks,
  splitAssetChunks,
  splitAssetManifest,
  wrapAssetChunk,
  wrapAssetRequest,
  type AssetChunk,
  wrapProfile,
  parseProfile,
  sanitizeTitle,
  validAvatarDataUri,
  wrapOrgJoin,
  parseOrgJoin,
  type CallMedia,
  type Group,
  type GroupControl,
  type NostrEvent,
  type OrgGroup,
  type OrgMember,
  type OrgPolicy,
  type OrgRosterDoc,
  type OrgWorkHours,
  fileSizeOf,
  type OutgoingFile,
  type OutgoingFileStream,
  type OpenFileSink,
  type PresencePayload,
  type ReceiptType,
  type PresenceState,
  type PubkeyHex,
  readNudge,
  readPresenceState,
  readTyping,
  type ReceivedFile,
  type RelayClientHandlers,
  type RelayListDoc,
  type Rumor,
  type SecretKey,
  PRESENCE_PATH,
  shardPath,
  buildEkAnnounce,
  EK_ANNOUNCE_KIND,
  ekHintOf,
  buildDeviceDirectory,
  buildDeviceReport,
  DEVICE_REPORT_KIND,
  readDeviceReport,
  type DeviceReport,
  buildEkEnvelope,
  withoutDevice,
  EK_ENVELOPE_KIND,
  openEkEnvelope,
  DEVICE_DIRECTORY_KIND,
  classifyDirectory,
  incomingWins,
  EMPTY_FS_FAILURE_LOG,
  deviceIdInDirectory,
  inDirectory,
  readDeviceDirectory,
  withDevice,
  type DeviceDirectory,
  FS_CAPABILITY,
  FS_CAPABILITY_PQ,
  FS_RETIRED,
  pinOnEvidence,
  generateEncryptionKey,
  recordFsFailure,
  retainPendingFs,
  prunePendingFs,
  type PendingFsEvent,
  shouldRotateFs,
  type FsFailureLog,
  openWrapWithEks,
  pruneFsKeys,
  readEkAnnounce,
  readFsCapability,
  readPin,
  pinAfterDeclare,
  pinIsDowngraded,
  type FsPin,
  type UnwrappedMessage,
  // 後量子 EK（ADR-0365）。公告那一半由 `EK_PQ_ANNOUNCE` 控制，**預設關著**；
  // 讀與解的那一半一律開著（先普及、後開播，理由見該常數）。
  decodePqPublicKey,
  encodePqPublicKey,
  encodePqSeed,
  EK_PQ_ANNOUNCE,
  generatePqSeed,
  type PqKeyPair,
  pqKeyFromStored,
  type RecipientKeyLike,
  type RecipientLike,
  buildInboxRelayList,
  buildOutboxRelayList,
  buildPublicName,
  INBOX_RELAY_LIST_KIND,
  PUBLIC_PROFILE_KIND,
  readInboxRelayList,
  readPublicName,
  verifyEvent,
  ekKeyringFromFsKeys,
  fsKeysFromEkKeyring,
  type CinderEkKeyring,
} from "@cinderous/core";
import { MUTE_PREFIX, fsRecipientKeys, mutedConvosOf } from "./inbox-watch.js"; // ADR-0415
import { loadRelayCheck, recordAuthObservation } from "./relay-check.js"; // ADR-0275：A 層健檢
import { buildRtcConfig } from "./rtc-config.js";
import { opfsFileSink } from "../storage/opfs-file-sink.js"; // ADR-0347：收檔串流落盤
import { opfsStreamStore } from "../storage/opfs-stream-store.js"; // ADR-0433：新格式收檔的落盤暫存
import type { IcePath } from "./ice-path.js"; // ADR-0344
import { relayFileWarningFor, type RelayFileWarning } from "./file-gate.js"; // ADR-0344
import { fetchTurnWithFallback, turnEndpointCandidates, turnRefreshDelayMs } from "./turn-fetch.js";
import { DEFAULT_MESSAGE_TTL_MS, offlineGapMs } from "../message-delivery.js"; // PRD §9／ADR-0364
import { WebRtcCall } from "./webrtc-call.js";
import { SdkCall } from "./sdk-call.js";

/**
 * 一對一通話用 SDK 的 `CallManager`（ADR-0435）。真機驗收（ADR-0424 那一輪的問題只在真機出現）通過之前，
 * 舊的 `WebRtcCall` 留著當退路：改成 false 就回到舊實作。
 */
const USE_SDK_CALL = true;
import { WebRtcTransfer } from "./webrtc.js";
import { buildSnapshotContent, mergeSnapshotContent, parseSnapshotContent } from "../storage/cloud-snapshot.js";
import { getDeviceId } from "../storage/device-id.js";
import { deviceKeyEverPlaintext, deviceKeyTier, getDeviceKey, type DeviceKeyTier } from "../storage/device-key.js";
import { isDeviceStale } from "../storage/device-age.js";
import type { StoredDevice, StoredDirectoryConflict } from "../storage/types.js";
import type { AppStorage, MessageStatus, OrSetName, StoredCalendarEvent, StoredFsState, StoredMessage } from "../storage/types.js";
import type {
  ChatBackend,
  ChatBackendEvents,
  CloudBackupState,
  ChatMessage,
  CapabilityGap,
  ConnectionState,
  Contact,
  PublicProfile,
  RelayUnavailable,
  PublicReachState,
  Self,
  Status,
} from "./types.js";
import type { CameraSelection, VideoQuality } from "@cinderous/core";
import { planFilters, sub, type SubDecl } from "./sub-plan.js";

/** pool relay 連續離線超過此時間即標記 hint 可能陳舊（ADR-0036）。 */
export const RELAY_STALE_MS = 5 * 60_000;
/** A 層健檢（ADR-0275）：連上後等這麼久仍沒收到 AUTH 挑戰，即判定該 relay 不要求認證。 */
export const AUTH_OBSERVE_MS = 3_000;
/** 主路由離線時的冗餘廣播座數上限（ADR-0039）。 */
export const REDUNDANT_K = 2;
/**
 * 身分守衛（ADR-0122）：呼叫端傳了 `expectPubkey` 卻無法取得那把金鑰。
 *
 * **不要把它當成「沒有身分」而去產生一把新的**——那會把使用者換成另一個人。
 * App 收到這個錯誤時應該去要 nsec（解鎖畫面／貼上 nsec），而不是建立新身分。
 */
export const IDENTITY_UNAVAILABLE = "IDENTITY_UNAVAILABLE";
/** 身分守衛（ADR-0122）：解出來的 pubkey 與 `expectPubkey` 不符（錯的金鑰／儲存毀損）。 */
export const IDENTITY_MISMATCH = "IDENTITY_MISMATCH";

const PRESENCE_TIMEOUT_MS = 90_000; // 3× 心跳（30s）：容忍偶發丟包/抖動，不因單次遲到就翻離線（ADR-0059）

/**
 * 訊息請求區的數量上限（ADR-0127 防洪）。超過就 FIFO 逐出最舊（連同其訊息／封存）。
 *
 * 100 遠超任何正常情境——真的同時有 100 個陌生人在等你確認，那已經是被灌爆了。此時逐出最舊
 * ＋提供「全部刪除」是合理的；讓它無界成長才是問題（記憶體與儲存都會被撐爆）。
 */
const MAX_REQUESTS = 100;

/** 早到群訊緩存的上限（ADR-0131）：防止惡意假 `g` tag 撐爆記憶體。 */
const MAX_PENDING_GROUPS = 32;
/** 每位邀請者最多緩存幾封被擋下的入群邀請（ADR-0317）。 */
const MAX_HELD_INVITES_PER_PEER = 8;
const MAX_PENDING_PER_GROUP = 64;
const nowSec = () => Math.floor(Date.now() / 1000);
/** 中繼網址的主機（含連接埠）；不合法回 undefined */
const hostOf = (url: string): string | undefined => {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return undefined;
  }
};
/** 公開聯絡方式（ADR-0382 §2）：超過 7 天就重發——錨點對可取代事件只保存 30 天 */
const PUBLIC_REACH_REFRESH_SEC = 7 * 86_400;
/** 索引中繼的單次連線：發完等這麼久（認證＋OK）再關 */
const PUBLIC_INDEX_LINGER_MS = 30_000;
/** 查別人的公開名稱與收件中繼（ADR-0382 §6）：每座等 EOSE，最多等這麼久 */
const PUBLIC_LOOKUP_TIMEOUT_MS = 5_000;
/** 背景查詢的上限（每分鐘） */
const PUBLIC_ENRICH_PER_MINUTE = 10;
/**
 * 可取代事件的新時間：至少比上一顆晚 1 秒。同一秒內先開後關時，兩顆 `created_at` 相同，
 * NIP-01 會留 id 較小的那顆——「關」可能輸給「開」。
 */
const laterThan = (prev: NostrEvent | undefined): number => Math.max(nowSec(), (prev?.created_at ?? 0) + 1);

const shortNpub = (npub: string) => `${npub.slice(0, 12)}…`;

/**
 * 回傳去掉某個鍵的新物件。
 * 一律回 `Record`（缺席時回 `{}`）——`exactOptionalPropertyTypes` 下回 `undefined`
 * 無法指派給可選欄位，且空物件與缺席在儲存語意上等價（讀取端皆以 `?.[k]` 取值）。
 */
function omitKey<T>(map: Record<string, T> | undefined, key: string): Record<string, T> {
  if (!map) return {};
  const { [key]: _removed, ...rest } = map;
  return rest;
}

/**
 * 持久化訊息 → UI 訊息映射（含檔案附件，ADR-0093）。檔案訊息不含位元組：
 * `sent`＝已送出（outgoing）或已存本機（有 savedPath）時為 size，否則 0（metadata-only，
 * 例：位元組落在另一台裝置）；`url` 於重載後永遠沒有（App 不保管位元組）。
 */
/**
 * 訊息時間（ADR-0108）：採**發送者宣告的送出時間**（`rumor.created_at`，經 rumor 雜湊驗證，
 * 中繼改不了），而非接收端的 `Date.now()`（下載時間）。
 *
 * 用下載時間會壞掉：離線一天後上線，中繼把整天的留言一次回放 → 每則都被蓋上「現在」，
 * 時間全錯；而 NIP-59 的 `jitteredPast()` 又把**外層**時戳隨機往前推，回放順序本就不是送出
 * 順序 → 顯示順序＝到達順序＝隨機。ADR-0107 之後更糟：兩台裝置的下載時間必然不同，
 * 同一個對話在手機與電腦上會長得不一樣。也因此，下載時間根本無法當跨裝置的已讀水位鍵。
 *
 * 箝制未來時戳：壞掉或惡意的時鐘不得把訊息永遠釘在對話頂端。
 */
function msgTime(rumor: Rumor): number {
  return Math.min(rumor.created_at * 1000, Date.now());
}

/** 兩筆釘選是否等價（ADR-0302 §3）——用來判斷「這次宣告有沒有改變任何東西」。 */
/** 降級的成因（ADR-0302 §4）：兩者的文案**不能共用**，見 `notice` 那段的說明。 */
type FsDowngradeReason = "noKey" | "rollback";

function sameFsPin(a: FsPin | undefined, b: FsPin): boolean {
  return a !== undefined && a.scheme === b.scheme && a.at === b.at && a.declared === b.declared;
}

function storedToChat(m: StoredMessage): ChatMessage {
  return {
    id: m.id,
    outgoing: m.outgoing,
    text: m.text,
    at: m.at,
    ...(m.sender !== undefined ? { sender: m.sender } : {}),
    ...(m.expiresAt !== undefined ? { expiresAt: m.expiresAt } : {}),
    ...(m.mentionsMe ? { mentionsMe: true } : {}),
    ...(m.replyTo !== undefined ? { replyTo: m.replyTo } : {}),
    ...(m.status !== undefined ? { status: m.status } : {}),
    ...(m.receipts ? { receipts: { ...m.receipts } } : {}), // 群組每成員回條（ADR-0095）
    ...(m.file
      ? {
          file: {
            id: m.file.tid,
            name: m.file.name,
            mime: m.file.mime,
            size: m.file.size,
            sent: m.outgoing || m.file.savedPath ? m.file.size : 0,
            incoming: !m.outgoing,
            ...(m.file.savedPath ? { savedPath: m.file.savedPath } : {}),
            ...(m.file.thumb ? { thumb: m.file.thumb } : {}), // ADR-0102：縮圖跨 session 存活
          },
        }
      : {}),
  };
}

/** 引擎對一條中繼連線的要求（ADR-0398）：定義在 core（{@link connectRelay} 與記憶體網路共用）。 */
export type { RelayConnection } from "@cinderous/core";

/**
 * 建立一條已接好收發的連線（真實 WebSocket 或測試替身）。
 * `onStatus` 可選：回報連線狀態變化（連線中/上線/離線）。
 */
export type RelayConnector = (
  handlers: RelayClientHandlers,
  onStatus?: (state: ConnectionState, unavailable?: RelayUnavailable) => void,
) => RelayConnection;

/** 可關閉的連線（舊名，沿用）：`close` 停止重連並斷線。 */
export type CloseableRelayClient = RelayConnection;

/** 記住「冗餘送出的主路由」的上限（ADR-0378）：外送匣同時在途只有幾顆，1024 綽綽有餘 */
const OK_ROUTE_MAX = 1024;

/** 正規化 relay URL（trim、去尾斜線）；非 ws(s) 或空值回傳 undefined。 */
/**
 * 行程補送的節流窗（ADR-0264 §9）：同一個 (行程, 對象) 在此窗內只補一次。
 *
 * 對方若正常回送達回條，第一次補送後就不會再補（`delivered` 有他了）；這條窗擋的是
 * **對方不回回條**（舊版客戶端）的情況——沒有它，每次他上線都會重送一次。
 */
const CALENDAR_RESEND_THROTTLE_MS = 6 * 60 * 60 * 1000;

export function normalizeRelayUrl(url: string | undefined): string | undefined {
  const u = url?.trim().replace(/\/+$/, "");
  if (!u || !/^wss?:\/\//i.test(u)) return undefined;
  // 與 core `normalizeRelay` 對齊：協定/主機小寫，避免同一站因大小寫被當兩座 → 重複連線（審查 L7）。
  try {
    const parsed = new URL(u);
    parsed.protocol = parsed.protocol.toLowerCase();
    parsed.hostname = parsed.hostname.toLowerCase();
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return u;
  }
}

/**
 * 以真實 WebSocket 連上一座中繼（ADR-0398）：一條連線＝一個只有這一座的 SDK `RelayPool`。
 * 轉接規則在 core 的 {@link connectRelay}——記憶體測試網路走的也是它（ADR-0400）。
 */
export function webSocketConnector(url: string): RelayConnector {
  return (handlers, onStatus) => connectRelay(url, handlers, onStatus);
}

/**
 * 真實 relay 後端：身分與訊息本機持久化（{@link AppStorage}），
 * 經注入的連接器連上 relay 收發（NIP-17/59 Gift Wrap 私訊、心跳、輸入中、Nudge）。
 */
/** 多中繼路由選項（ADR-0034）；未提供 `connectorFor` 時為單 relay 模式。 */
export interface RelayPoolOptions {
  /** App 版號（ADR-0397）：寫進裝置報告，讓自己的其他裝置看得到這台跑哪一版。 */
  appVersion?: string;
  /** 自己的 home relay URL（用於與聯絡人 hint 比對去重、組分享字串）。 */
  relayUrl?: string;
  /**
   * 收檔大檔要不要串流落盤（ADR-0347）。預設走 OPFS（有的話）；`false` ⇒ 一律走記憶體。
   */
  streamLargeFiles?: boolean;
  /**
   * 自備落盤實作（ADR-0349）。有的話**取代** OPFS 預設。
   *
   * Tauri 桌面就用這個：OPFS 的檔案 Rust 看不到，而桌面的另存要由原生對話框＋原生移動
   * 完成（`tauriFileSink`）。平台縫留在平台層，引擎不認識 Tauri。
   */
  fileSink?: OpenFileSink;
  /** 依 URL 建立外部 relay 連線的工廠。 */
  connectorFor?: (url: string) => RelayConnector;
  /**
   * 中繼分片模式（ADR-0241）：設為基底 host（如 `wss://relay`）即啟用。啟用後：
   *  - home（收件匣）連自己的訊息片 `<base>/s/<自己pubkey前綴>`；
   *  - 發給 B 路由到 `<base>/s/<shard(B)>`（由 pubkey **直接算**、免 hint，重用 outbox）；
   *  - 收件匣天然同片、跨分片路由沿用既有 pool 機制。
   * 需一併提供 `connectorFor`（home 連線也改由它建到自己的片）。未設＝單一 relay（現況、向後相容）。
   * 註：presence 目前沿用「每分片訂閱該片聯絡人心跳」（正確但連線較多）；presence 獨立層為後續優化。
   */
  shardingBase?: string;
  /** 硬編碼錨點 relay（ADR-0039）：恆連保底 + 引導清單來源。 */
  anchors?: string[];
  /**
   * 公開聯絡方式的索引中繼（ADR-0382 §2）：第三方客戶端拿到陌生 npub 時常去問的站。
   * 打開開關時把 kind 0／10002／10050 **另外發一份**到這些站；只發布、不訂閱（不把收件匣與聯絡人交出去）。
   */
  publicIndexRelays?: string[];
  /**
   * 公共收件中繼（ADR-0402）：設了就讓公開的 10050／10002 列這些站，**不列 home**——
   * 清單一旦外流就收不回，被爬蟲長期輪詢的會是這些站，不是錨點的主平面（ADR-0394）。
   * 「能聯絡我」開著時在這些站只訂寄給自己的 1059（不認證）。
   * 要不要設由 App 決定（`publicInboxRelaysFor(home)`：home 在官方錨點上才設）；未設（自架）照舊列 home。
   */
  publicInboxRelays?: string[];
  /** 維護者公鑰：驗證帶內 relay 清單事件（ADR-0039）；未設則不學清單。 */
  maintainerPubkey?: string;
  /** home 因長期離線自動遞補到健康引導座時通知（ADR-0039）。 */
  onHomeSwitched?: (newUrl: string) => void;
  /** 企業組織名冊的管理者公鑰（ADR-0047）；設定後訂閱並自動採用名冊、同步通訊錄。 */
  orgAdminPubkey?: string;
  /**
   * 開機初始狀態與自訂狀態文字（ADR-0164）：本機記住的手動狀態，**建構時就 seed 進 self**，
   * 讓 `start()` 的首拍 `beat()` 直接尊重（尤其「離線」須靜默，不能事後補正——否則已漏一拍）。
   * 未提供＝沿用預設 `online`／空字串。
   */
  initialStatus?: Status;
  initialStatusMessage?: string;
  /**
   * 建構即隱身（ADR-0088／0180）：讓 `start()` 的首拍 `beat()` 直接靜默——與 `initialStatus`
   * 同理，隱身也**不能事後補正**（否則已漏一拍）。離職接管查看歷史時用，避免離職身分被廣播上線。
   */
  initialInvisible?: boolean;
  /**
   * 入職權杖（ADR-0156，成員側）：來自邀請碼。設定後每次開機檢查——名冊尚未包含自己
   * 即把 `{name, token}` 加密送給管理者（冪等；管理者對已在冊者忽略）。
   */
  orgJoinToken?: string;
  /** 公司帳號金鑰託管（ADR-0163，成員側）：邀請碼 escrow 旗標。入職請求附上 nsec 託管。 */
  orgEscrow?: boolean;
  /**
   * 企業主（ADR-0155/0156，管理者側）：訂閱**自己簽章**的名冊（重啟後找回 lastRoster），
   * 並開啟入職請求的自動核准管線。
   */
  orgOwner?: boolean;
  /** 企業主的核准權杖（ADR-0156）：入職請求帶相同權杖才自動核准；未設＝不自動核准。 */
  orgInviteToken?: string;
  /** 企業 TURN 伺服器（ADR-0048）：供強制 TURN 政策使用；relay-only 時的 ICE 中繼。 */
  turnServers?: RTCIceServer[];
  /**
   * 公共 TURN 保底端點（ADR-0243）：一般使用者的 WebRTC TURN 換發端點（`https://relay/turn`）。
   * 未設＝由 home relay URL 自動推導（`turnEndpointFromRelay`）；抓不到/未配 secret 時 no-op、
   * 退回純 STUN。**企業 `turnServers` 存在時優先且不抓公共 TURN**（避免第三方元資料）。
   */
  turnEndpoint?: string;
  /** 停用公共 TURN 抓取（ADR-0243）：完全不打 `/turn`（例如純內網部署、隱私極致者）。 */
  disablePublicTurn?: boolean;
  /**
   * 私鑰由外部（OS 金鑰庫）提供而非 localStorage（B5，ADR-0053）。設定後以此為身分
   * 私鑰、**不寫入** identity blob；未設則沿用既有行為（從 storage 讀/自動產生）。
   */
  nsecOverride?: string;
  /**
   * 🔴 **這應該是誰**（ADR-0122）。呼叫端已經知道作用中身分的 pubkey 時務必傳入。
   *
   * 設定後：
   *  - 儲存裡沒有身分、也沒有 `nsecOverride` → **拋 `IDENTITY_UNAVAILABLE`**，
   *    而**不是**產生一把新金鑰。
   *  - 解出來的 pubkey 與期待不符 → 拋 `IDENTITY_MISMATCH`。
   *
   * 為什麼要有這個：瀏覽器版曾經在重載時拿不到 nsec（金鑰只在記憶體），於是走進
   * 「沒有身分 → `generateSecretKey()`」這條路——**使用者按一下重新整理就變成另一個人**，
   * 舊資料全部讀不出來，而且新的明文 nsec 被寫進 localStorage。
   *
   * 「安靜地做錯的事」是這個專案反覆出現的失敗模式。這條守衛是對它的一般性防禦：
   * 只要呼叫端知道期待值，任何原因造成的身分不符都會**大聲失敗**。
   */
  expectPubkey?: PubkeyHex;
  /** 搬家排水（ADR-0066 H3）：額外訂閱這座「舊 home」的自家收件匣；到期與否由 App 層判定。 */
  drainUrl?: string;
  /**
   * 加密雲端快照（ADR-0071 J2）：設定後於開機與定時檢查發佈狀態快照
   * （NIP-44 加密給自己、`d`＝deviceId）。未設＝不發佈；接收合併（J3）恆開。
   */
  cloudSync?: { mode: "basic" | "full"; deviceId: string };
  /**
   * durable 搬家通知（ADR-0069 T2/T3）：home 持續死亡逾門檻或清單標 draining/retired
   * 時呼叫，App 執行保命名空間搬家（H2）＋排水（H3）＋重載。未設＝維持 session 遞補現況。
   */
  onHomeMigrate?: (newUrl: string, reason: "dead" | "retired") => void;
  /** T2 門檻（ms）：home 連續離線超過此值→durable 搬家。預設 24 小時；測試可縮。 */
  homeDeadMs?: number;
  /** T3 分批延遲（ms）產生器（防羊群）；預設隨機 0–6 小時。測試可注入定值。 */
  retireDelayMs?: () => number;
}

/** 每對話靜音在同步設定表中的鍵前綴（ADR-0242 階段③）：`mute:<convoId>` → v "1"＝靜音。 */
/**
 * 入群邀請閘門的同步設定鍵（ADR-0317）。值：`"contacts"`＝只有聯絡人可邀；
 * 其餘（含缺席／空字串）＝**任何人**（今日行為，預設）。
 *
 * ⚠ 預設**刻意不收緊**：本 ADR 初稿選了嚴格預設，實作後 17 個既有測試變紅——
 * 因為**加聯絡人是單方面的**（ADR-0121），Alice 把 Bob 加進聯絡人不代表 Bob 有 Alice
 * ⇒ 「同事把你拉進工作群」這個正常用法會被大量擋下。那不是測試的問題，是預設值的問題。
 */
const GROUP_INVITE_PREF = "groupInvite";

export class RelayChatBackend implements ChatBackend {
  readonly self: Self;
  readonly selfNpub: string;
  readonly selfNsec: string;
  /** 分享用字串：`npub…@wss://…`（設定了 home relay 時），否則同 selfNpub（home 遞補後即時反映）。 */
  get selfShareUri(): string {
    return this.homeUrl ? `${this.selfNpub}@${this.homeUrl}` : this.selfNpub;
  }
  private readonly sk: SecretKey;
  private client: CloseableRelayClient;
  /** 建 home 連線的工廠（ADR-0399）：`stop()` 關掉之後，同一個實例再 `start()` 要用它重建 */
  private readonly homeConnector: RelayConnector;
  /** home 連線被 `stop()` 關掉了、還沒重建（ADR-0399） */
  private homeClosed = false;
  /** `this.client` 實際連往的 URL（不變）；home 遞補時 effective home 才變。 */
  private readonly originalHomeUrl: string | undefined;
  /** 目前 effective home（ADR-0039 可自動遞補）。 */
  private homeUrl: string | undefined;
  private readonly connectorFor: ((url: string) => RelayConnector) | undefined;
  /** 分片基底 host（ADR-0241）；設定＝分片模式，路由 URL 由 pubkey 直接算（免 hint）。 */
  private readonly shardingBase: string | undefined;
  /** 前向保密狀態（ADR-0245）：opt-in＋我的 EK 金鑰＋每聯絡人學到的 EK。 */
  private fsState: StoredFsState;
  /** 搬家排水的舊 home（ADR-0066 H3）：只多訂閱其收件匣，不參與發送路由。 */
  private readonly drainUrl: string | undefined;
  /** 加密雲端快照設定（ADR-0071）；undefined＝不發佈（接收合併恆開）。 */
  private readonly cloudSync: { mode: "basic" | "full"; deviceId: string } | undefined;
  private snapTimer: ReturnType<typeof setInterval> | undefined;
  /** 行程提醒 tick（ADR-0266）：純本機，不碰網路。 */
  private remindTimer: ReturnType<typeof setInterval> | undefined;
  /** 已送出、還在等 relay 回 OK 的快照事件 id（用來分辨哪一顆 OK 是快照的）。 */
  private readonly pendingSnapshotIds = new Set<string>();
  /** 離線缺口這一輪已經**算過**了（PRD §9／ADR-0364）：算完就被 `touchOnline` 蓋掉，只有一次機會。 */
  private offlineGapChecked = false;
  /** 算出來但還沒送出去的離線缺口（毫秒）；等到有人接為止。 */
  private pendingOfflineGap: number | undefined;
  /** 上次把「我在線」寫進 localStorage 的時刻（節流用；見 `touchOnline`）。 */
  private lastOnlineWriteAt = 0;
  /** 企業政策禁止快照上雲（ADR-0071）：名冊採用時設定，即刻停止發佈。 */
  private cloudBackupBlocked = false;
  /** durable 搬家（ADR-0069 T2/T3）：通知回呼、T2 門檻、T3 延遲、一次性 latch。 */
  private readonly onHomeMigrate: ((newUrl: string, reason: "dead" | "retired") => void) | undefined;
  private readonly homeDeadMs: number;
  /** App 版號（ADR-0397 裝置報告）。 */
  private readonly appVersion: string | undefined;
  /** 自己其他裝置的報告（ADR-0397），以裝置公鑰為鍵；每次開機從中繼重新讀回，不持久化。 */
  private readonly deviceReports = new Map<string, DeviceReport>();
  private readonly retireDelayFn: (() => number) | undefined;
  private migrateFired = false;
  private retireTimer: ReturnType<typeof setTimeout> | undefined;
  /** 下一次清除到期限時訊息明文的計時器與時刻（ADR-0408）。 */
  private scrubTimer: ReturnType<typeof setTimeout> | undefined;
  private scrubAt: number | undefined;
  /** 引導座（錨點 ∪ 已採用清單，ADR-0039）：恆連保底、冗餘廣播與 home 遞補來源。 */
  private readonly bootstrapSeats = new Set<string>();
  private readonly maintainerPubkey: string | undefined;
  /** 公開聯絡方式（ADR-0382）：索引中繼、home 上自己最新的 10050／kind 0（狀態以它們為準）、單次連線的關閉計時器 */
  private readonly publicIndexRelays: string[];
  /** 公共收件中繼（ADR-0402）與「能聯絡我」開著時連著收信的連線 */
  private readonly publicInboxRelays: string[];
  private readonly publicInboxClients = new Map<string, CloseableRelayClient>();
  private ownInboxList: NostrEvent | undefined;
  private ownPublicName: NostrEvent | undefined;
  private readonly indexCloseTimers = new Set<ReturnType<typeof setTimeout>>();
  /** 背景查詢（enrichFromPublic）最近一分鐘的時間點 */
  private enrichTimes: number[] = [];
  /**
   * 這個工作階段查到的對方收件中繼（錨點池以外；ADR-0382 §6）。私訊除了寄主要提示那座，**每一座都寄一份**（NIP-17）：
   * 主要提示只存得下一座，而第三方客戶端預設的收件中繼可能已經停了（0xchat 的 relay.0xchat.com，2026-10-14 實機）。
   */
  private readonly publicInbox = new Map<PubkeyHex, string[]>();
  /** 這個工作階段查過的人：寄私訊前的重查每人一次 */
  private readonly enrichedThisSession = new Set<PubkeyHex>();
  /** 企業名冊管理者公鑰與最近採用的名冊（ADR-0047）。 */
  private readonly orgAdminPubkey: string | undefined;
  private lastRoster: OrgRosterDoc | null = null;
  /**
   * 共同管理者（ADR-0418；SDK ADR 0135）：擁有者**最新一份**名冊列的名單，與「成員內容採用哪一份」分開記。
   * 也能簽名冊；訂閱名冊事件的 authors＝擁有者＋這份名單。
   */
  private orgCoAdmins: PubkeyHex[] = [];
  /** 上面那份名單取自的擁有者名冊時間（unix 秒）；-1＝還沒收到過。 */
  private ownerRosterAt = -1;
  /** 入職權杖（ADR-0156 成員側）：開機時名冊未含自己 → 送入職請求。 */
  private readonly orgJoinToken: string | undefined;
  /** 公司帳號金鑰託管（ADR-0163 成員側）：true＝入職請求附上 nsec 託管給管理者。 */
  private readonly orgEscrowSelf: boolean;
  /** 企業主旗標與核准權杖（ADR-0156 管理者側）。 */
  private readonly orgOwnerFlag: boolean;
  private readonly orgInviteToken: string | undefined;
  /** 首份名冊發佈前收到的入職請求（ADR-0156）：發佈時自動併入。 */
  private readonly pendingJoins = new Map<PubkeyHex, string>();
  /** relay 檔案分塊重組（ADR-0162）：tid → 收到的塊。防禦上限見 receiveFileChunk。 */
  private readonly chunkAsm = new Map<
    string,
    { sender: PubkeyHex; name: string; mime: string; total: number; parts: Map<number, Uint8Array>; at: number }
  >();
  /** 不完整重組的逾時（秒，審查修正）：超時未收齊即回收，避免一格永久佔用卡死接收。 */
  private static readonly CHUNK_ASM_TTL_SEC = 120;
  /** emoji blob backfill（ADR-0223）：已請求的 hash → 請求時間（秒）；只收自己請求過的 blob（防未請求灌入）。 */
  private readonly assetRequested = new Map<string, number>();
  /** emoji blob 分塊重組：hash → 收到的塊。 */
  private readonly assetAsm = new Map<
    string,
    { sender: PubkeyHex; total: number; parts: Map<number, string>; at: number }
  >();
  /** backfill 請求重試節流（秒）：同 hash 此窗內不重送請求，避免放大。 */
  private static readonly ASSET_REQUEST_TTL_SEC = 60;
  /** 已推播過的 blob（per 對象 hash 集，ADR-0223 P2b 首次推播）：避免重推。 */
  private readonly sentBlobs = new Map<PubkeyHex, Set<string>>();
  /** 收到訊息引用過的 blob hash（ADR-0223 P2b）：據此接受寄件者主動推播（非只已請求）。 */
  private readonly expectedBlobs = new Set<string>();
  private static readonly EXPECTED_BLOBS_MAX = 256;
  /** 企業 TURN 伺服器與強制 TURN 政策狀態（ADR-0048）：供 WebRTC ICE 設定。 */
  private readonly turnServers: RTCIceServer[] | undefined;
  private forceTurn = false;
  /** 公共 TURN 保底（ADR-0243）：由 `/turn` 抓來的短期 TURN 憑證，開機取得、到期前刷新。 */
  private publicTurnServers: RTCIceServer[] | undefined;
  /**
   * `/turn` 的候選端點序列（ADR-0356 §6）：home 先試，給不出來才依序問錨點。
   *
   * 🔴 從單一端點改成序列，是因為一鍵部署出來的自有站**不帶 TURN 設定**——
   * 只問 home 的話，部署自有節點會順手把通話保底關掉。空陣列＝完全不抓。
   */
  private readonly turnEndpoints: readonly string[];
  private turnTimer: ReturnType<typeof setTimeout> | undefined;
  /** 這台要不要用公共 TURN（ADR-0336 §4）；預設開——關掉會讓限制網路下打不通。 */
  private allowPublicTurn = true;
  private readonly onHomeSwitched: ((url: string) => void) | undefined;
  private lastList: RelayListDoc | null;
  /** 外部 relay 連線（正規化 URL → client），惰性建立（ADR-0034）。 */
  /**
   * 行程補送節流（ADR-0264 §9）：`行程id|對象` → 上次補送時間（毫秒）。**純記憶體**
   * ——重啟後至多多補一次，可接受；持久化它反而會讓「換裝置就永遠不補」。
   */
  private readonly calResent = new Map<string, number>();
  private readonly relayPool = new Map<string, CloseableRelayClient>();
  /** 跨 relay 事件去重（同一事件可能經多個 relay 抵達）。 */
  private readonly seenEvt = new BoundedSet<string>(4096, 2048);
  /** 各 relay 連線狀態（home + pool），供設定面板顯示（ADR-0034 後續）。 */
  private readonly relayStates = new Map<string, ConnectionState>();
  /** 各 relay 連續離線的起點（ms）；上線即清除（ADR-0036 陳舊偵測）。 */
  private readonly offlineSince = new Map<string, number>();
  /** 各發送頻道的最近內容簽章（防抖：見 emitIfChanged）。 */
  private readonly emitSigs = new Map<string, string>();
  /**
   * 每位聯絡人**最近一次通報過的 FS 警告種類**（ADR-0245／0306），用於去重。
   * `undefined` 值＝目前沒有警告；記住它才能在「復原後又出事」時再說一次。
   * 刻意不持久化：重啟後重講一次可接受（寧可多說，不可漏說）。
   */
  private readonly fsNoticed = new Map<PubkeyHex, "unsupported" | "downgrade" | "rollback" | undefined>();
  private readonly presence = new PresenceTracker();
  private readonly statuses = new Map<PubkeyHex, PresencePayload>();
  private nowPlaying = "";
  /** np 封裝廣播節流（ADR-0252）：對「在線✕無 P2P」聯絡人的音樂更新最多每窗一次。 */
  private static readonly NP_SEALED_GAP_MS = 5 * 60_000;
  private npSealedAt = 0;
  private npSealedTimer: ReturnType<typeof setTimeout> | undefined;
  /** 隱身（ADR-0088 (d)）：完全不廣播心跳（對 relay 與聯絡人皆顯示離線），但仍正常收發。 */
  private invisible = false;
  // 送達/已讀回條（ADR-0058）。
  /**
   * 早到的回條（ADR-0107）：訊息 id → 尚未套用的回條們。
   *
   * NIP-59 的 `jitteredPast()` 把外層 wrap 的 `created_at` **隨機往前推**（隱私設計），
   * 所以中繼回放的順序是亂的——**對方的回條可能比我的自封副本更早抵達我的另一台裝置**。
   * 若直接丟棄，那則訊息會永遠卡在 `sent`，即使早已送達/已讀。故先暫存，待該訊息（自封副本）
   * 抵達時原樣重放。群組回條逐成員，故存整筆回條而非單一狀態。
   */
  private readonly pendingReceipts = new Map<string, { from: PubkeyHex; type: ReceiptType; groupId?: string }[]>();
  /** 收回等待區（ADR-0233）：目標尚未抵達的收回（回放順序亂），訊息落地時驗證後補套用。 */
  private readonly pendingDeletes = new Map<string, { from: PubkeyHex; traceless?: boolean }[]>();
  /** 早到群訊緩存（ADR-0131）：指向本地還不存在的群組的訊息，待加入後重放（有界）。 */
  private readonly pendingGroupMsgs = new Map<string, { sender: PubkeyHex; rumor: Rumor }[]>();
  /** 被入群閘門擋下、等待邀請者被接受的邀請（ADR-0317）；邀請者 pubkey → 控制訊息。 */
  private readonly heldInvites = new Map<PubkeyHex, GroupControl[]>();
  /** 目前採用的裝置目錄（ADR-0322 S1）；尚未建立為 null。 */
  private deviceDir: DeviceDirectory | null = null;
  /** 產生本機目前這份目錄的那顆事件（ADR-0099 §2 決勝用）。 */
  private deviceDirEvent: { created_at: number; id: string } | null = null;
  /**
   * 本機裝置金鑰，**建構時讀一次**（ADR-0322 S1）。
   * KV 不可用時 `getDeviceKey()` 每次都生新的一把（見該模組），不快取就會讓
   * 「我是誰」在同一個 session 內飄移——目錄裡簽的是 A、`selfDevicePk()` 回 B。
   */
  private readonly deviceKey = getDeviceKey();
  /**
   * 本機裝置 id，**建構時讀一次**。`getDeviceId()` 在 KV 不可用時會**每次回一個新的隨機值**
   * （它只在整段 try 拋出時才回固定的 "dev"，而 KV 的 get/set 各自吞掉例外）
   * ⇒ 每呼叫一次就是一台「不同的裝置」。這與 `deviceKey` 是同一類陷阱。
   */
  private readonly deviceIdCached = getDeviceId();
  /** 已回報過的目錄衝突（避免同一份重複洗版；同 `fsNoticed` 的去重理由）。 */
  private conflictNoticed = "";
  /** 已送出的最新「已讀」水位訊息 id（避免重複送已讀回條）。
   *  鍵：1:1 為對方 pubkey；群組為 `<groupId>:<發訊者pubkey>`（每位發訊者各一條水位，ADR-0095）。 */
  private readonly lastReadSent = new Map<string, string>();
  /** 已讀回條開關（opt-in，預設關；關閉時不送也不顯示他人已讀——互惠）。 */
  private readReceipts = false;
  // 訊息去重（審查 P1-4）：有界，逐出最舊；儲存層與 UI 層另有去重兜底。
  private readonly seenMsg = new BoundedSet<string>(8192, 4096);
  /** 檔案訊息關聯（ADR-0093）：傳輸 id → {對話, 訊息 id}；用來把 P2P 位元組與中繼 metadata
   *  對到同一則檔案訊息（避免收到 metadata 又收到位元組時重出兩則）。本 session 記憶體狀態。 */
  private readonly fileMsgByTid = new Map<string, { contact: PubkeyHex; msgId: string }>();
  /** 群訊扇出追蹤（ADR-0095）：每個 wrap 的 event id → 該群訊的送出狀態（多 wrap 共用一個 state）。 */
  private readonly fanout = new Map<string, { convo: string; messageId: string; pending: number; ok: boolean }>();
  /**
   * 未讀數（ADR-0110）：對話 → 未讀則數。**增量維護**，不是每收一則訊息就重掃全部歷史。
   *
   * ADR-0108 的初版實作在每一則收訊時重算「所有對話的所有訊息」——在 LocalStorage 下
   * 等於重新解析每個對話的完整歷史（實測 5 萬則的對話光載入就 47ms）。開機時全量算一次，
   * 之後收訊 +1、清未讀歸零，皆為 O(1)。
   */
  private readonly unread = new Map<string, number>();
  /** 每個對話最新一則**他人**訊息的時間（ADR-0110）：讓 `clearUnread` 免掃全對話即可推進水位。 */
  private readonly lastIncomingAt = new Map<string, number>();
  /**
   * 收件箱水位（ADR-0109 S4）：中繼 URL → 該座送過的最大外層 `created_at`（秒）。
   * 供重連時做增量抓取（`since`）。逐中繼——不同中繼的事件集合不同，共用全域水位會漏事件。
   * 只在記憶體：session 內重連走增量，App 重啟仍全量抓一次。
   */
  private readonly inboxWatermark = new Map<string, number>();
  /**
   * 檔案塊的逐中繼水位（P1／ADR-0294 §1.2）。**與 `inboxWatermark` 分開**——
   * 共用會讓較快前進的 DM 水位跳掉檔案塊，見 {@link fileSince}。
   */
  private readonly fileWatermark = new Map<string, number>();
  private contacts: {
    pubkey: PubkeyHex;
    name: string;
    relayUrl?: string;
    alias?: string;
    notifySound?: string;
    avatar?: string;
    title?: string;
  }[];
  /** 自己的廣播頭像（ADR-0154）：null＝從未設定；""＝已移除（持續廣播移除記號）。 */
  private myAvatar: string | null = null;
  /** 自己的企業頭銜（ADR-0158）：三態語意同 myAvatar。 */
  private myTitle: string | null = null;
  private blocked: { pubkey: PubkeyHex; name: string }[];
  /** 訊息請求（ADR-0121）：陌生人傳來訊息但你還沒接受。**不是聯絡人。** */
  private requests: { pubkey: PubkeyHex; name: string; relayUrl?: string; avatar?: string; title?: string }[];
  private groups: Group[];
  private readonly transfer: WebRtcTransfer;
  private readonly call: WebRtcCall | SdkCall;
  private handlers: ChatBackendEvents | null = null;
  private heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
  private renderTimer: ReturnType<typeof setInterval> | undefined;
  /** 可靠訊息（kind 1059 DM/群訊/群控）的節流外送匣（ADR-0041）。 */
  private readonly outbox: Outbox;
  /** 事件 id → 冗餘送出時「拒收算數」的座（ADR-0378：引導座不算；ADR-0382 §6：對方 10050 各座全部拒收才算） */
  private readonly okRoute = new Map<string, { voters: Set<string | undefined> }>();
  private pumpTimer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly storage: AppStorage,
    connector: RelayConnector,
    name?: string,
    pool?: RelayPoolOptions,
  ) {
    this.homeUrl = normalizeRelayUrl(pool?.relayUrl);
    this.originalHomeUrl = this.homeUrl;
    const drain = normalizeRelayUrl(pool?.drainUrl);
    this.drainUrl = drain !== this.homeUrl ? drain : undefined;
    this.cloudSync = pool?.cloudSync;
    this.onHomeMigrate = pool?.onHomeMigrate;
    this.homeDeadMs = pool?.homeDeadMs ?? 24 * 3600_000;
    this.appVersion = pool?.appVersion;
    this.retireDelayFn = pool?.retireDelayMs;
    this.connectorFor = pool?.connectorFor;
    this.shardingBase = normalizeRelayUrl(pool?.shardingBase); // ADR-0241：設定＝分片模式
    this.maintainerPubkey = pool?.maintainerPubkey;
    this.publicIndexRelays = [
      ...new Set((pool?.publicIndexRelays ?? []).map((u) => normalizeRelayUrl(u)).filter((u): u is string => u !== undefined)),
    ];
    this.publicInboxRelays = [
      ...new Set((pool?.publicInboxRelays ?? []).map((u) => normalizeRelayUrl(u)).filter((u): u is string => u !== undefined)),
    ];
    this.orgAdminPubkey = pool?.orgAdminPubkey;
    this.orgJoinToken = pool?.orgJoinToken; // ADR-0156
    this.orgEscrowSelf = pool?.orgEscrow === true; // ADR-0163
    this.orgOwnerFlag = pool?.orgOwner === true;
    this.orgInviteToken = pool?.orgInviteToken;
    this.turnServers = pool?.turnServers;
    // 公共 TURN 保底（ADR-0243）：企業已配**非空**靜態 turnServers 時**不抓**（避免多一個第三方
    // 元資料方）；否則由 home relay 推導 `/turn` 端點（或呼叫端明指）。停用旗標＝完全不打。
    const hasStaticTurn = (pool?.turnServers?.length ?? 0) > 0;
    this.turnEndpoints =
      pool?.disablePublicTurn || hasStaticTurn
        ? []
        : turnEndpointCandidates(this.homeUrl, pool?.anchors ?? [], pool?.turnEndpoint, {
            // 企業身分（有組織管理者或自己是企業主）不後備到公共錨點——把判斷寫在這裡，
            // 而不是依賴呼叫端「剛好沒傳 anchors」。
            enterprise: pool?.orgAdminPubkey !== undefined || pool?.orgOwner === true,
          });
    this.onHomeSwitched = pool?.onHomeSwitched;
    for (const a of pool?.anchors ?? []) {
      const norm = normalizeRelay(a);
      if (norm && norm !== this.homeUrl) this.bootstrapSeats.add(norm);
    }
    this.lastList = storage.loadBootstrapList();
    for (const r of this.lastList?.relays ?? []) {
      const norm = normalizeRelay(r);
      if (norm && norm !== this.homeUrl) this.bootstrapSeats.add(norm);
    }
    let identity = storage.loadIdentity();
    if (pool?.nsecOverride) {
      // B5（ADR-0053）：私鑰由 OS 金鑰庫提供，不落 localStorage identity blob。
      identity = { nsec: pool.nsecOverride, name: name?.trim() || identity?.name || "我" };
    } else if (!identity) {
      // 🔴 ADR-0122：呼叫端知道這應該是誰，卻拿不到金鑰 → **絕不產生新的**。
      // 靜默產生＝把使用者換成另一個人，還會用新身分覆蓋掉他原本的資料。
      if (pool?.expectPubkey) throw new Error(IDENTITY_UNAVAILABLE);
      const sk = generateSecretKey();
      identity = { nsec: nsecEncode(sk), name: name?.trim() || "我" };
      storage.saveIdentity(identity);
    } else if (name && name.trim() && name.trim() !== identity.name) {
      identity = { ...identity, name: name.trim() };
      storage.saveIdentity(identity);
    }
    this.sk = nsecDecode(identity.nsec);
    const pubkey = getPublicKey(this.sk);
    if (pool?.expectPubkey && pubkey !== pool.expectPubkey) throw new Error(IDENTITY_MISMATCH);
    // ADR-0241：分片模式下 home＝自己的訊息片（`<base>/s/<自己前綴>`）。pubkey 到此才知 → 此處才定 homeUrl，
    // 解「AUTH 早於選 DO」的雞生蛋（客戶端知道自己的 npub）。home 連線改由 connectorFor 建到自己的片（見下）。
    if (this.shardingBase) {
      this.homeUrl = this.shardUrlOf(pubkey);
      this.originalHomeUrl = this.homeUrl;
    }
    // ADR-0164：以本機記住的狀態 seed（尤其離線須從第一拍就靜默）；未提供＝預設 online/空。
    this.self = { pubkey, name: identity.name, status: pool?.initialStatus ?? "online", statusMessage: pool?.initialStatusMessage ?? "" };
    this.invisible = pool?.initialInvisible ?? false; // ADR-0180：建構即隱身 → 首拍 beat() 直接靜默（離職接管不洩漏上線）
    this.selfNpub = npubEncode(pubkey);
    this.selfNsec = identity.nsec;
    this.contacts = storage.loadContacts();
    this.fsState = storage.loadFsState(); // ADR-0245：前向保密狀態
    this.pruneFs(); // 開機即執行刪除紀律：修剪逾 grace 的舊 EK
    this.noteDevice(this.deviceIdCached, "local"); // ADR-0321：本機恆在清單上
    this.myAvatar = storage.loadSelfAvatar(); // ADR-0154：開機廣播帶上頭像（或移除記號）
    this.myTitle = storage.loadSelfTitle(); // ADR-0158：企業頭銜同理
    this.blocked = storage.loadBlocked();
    this.requests = storage.loadRequests();
    this.groups = storage.loadGroups();
    this.outbox = new Outbox({
      // 上一次被回「中繼滿了」（`blocked: ceiling:`／`quota:`）的重送也送到健康的引導座（ADR-0378）
      send: (evt, opts) => this.publishAddressed(evt, opts?.elsewhere === true),
      onDrop: (evt, reason) => {
        // 快照發佈失敗（拒收/重試耗盡）→ 清節流記錄讓 30 分後重試（審查修正 #5）。
        if (evt.kind === SNAPSHOT_KIND) {
          this.clearSnapshotThrottle();
          // 🔴 原本這裡只有下面那行 `console.warn`，而 `markFailed` 畫的是**訊息列**的紅色
          // 重試圖示——快照沒有訊息列，所以它什麼都不會畫。結果是設定頁顯示「備份已開啟」，
          // 實際上一顆都沒上去，使用者換機還原時才發現。那是純本機優先產品裡最貴的資料損失。
          //
          // 最常見的成因是企業自架站的 `allowedKinds` 沒收 kind 30078（見 OPERATOR-TODO），
          // 而那在拒收端只回一個沒人看的 `OK false`。
          this.recordBackup({ ok: false, reason });
        }
        // 明確拒收或重試耗盡 → 標記該訊息為傳送失敗（ADR-0095：UI 顯示紅色重試圖示）。
        console.warn(`[outbox] 事件 ${evt.id.slice(0, 8)}… 未送達：${reason}`);
        this.markFailed(evt.id);
      },
    });
    // ADR-0241：分片模式下 home 連線改由 connectorFor 建到「自己的訊息片」（注入的 connector 是給
    // 單一 relay 的舊路徑）；仍用同一組 handlers/auth（auth 綁自己的片 URL）。
    this.homeConnector = this.shardingBase && this.homeUrl && this.connectorFor ? this.connectorFor(this.homeUrl) : connector;
    this.client = this.openHome();
    this.transfer = new WebRtcTransfer(
      this.sk,
      {
      publishSignal: (evt) => this.publishAddressed(evt),
      onOutgoingProgress: (peer, id, sent, total) => this.handlers?.onFileProgress?.(peer, id, sent, total),
      // ADR-0363：收檔進度走**同一個**回呼——`id` 兩邊都是傳輸 id（＝訊息的 `file.id`），
      // UI 端只要更新那一則的 `sent` 即可，不必為方向各寫一套。
      onIncomingProgress: (peer, id, received, total) =>
        this.handlers?.onFileProgress?.(peer, id, received, total),
      onIncoming: (peer, file) => {
        if (this.isBlocked(peer)) return;
        this.ensureKnown(peer); // ADR-0121：陌生人傳檔同樣只進請求區

        this.onFileBytes(peer, file);
      },
      onTyping: (peer) => {
        if (!this.isBlocked(peer)) this.handlers?.onTyping(peer);
      },
      onPresence: (peer, p) => {
        // ADR-0088 (e)：P2P 收到的在線狀態與 relay 心跳**同源處理**（同一套判離線狀態機，
        // 避免雙來源閃爍）。同源就必須**同樣完整**——ADR-0109 的兩件事這裡都要有：
        //   1. 自報節奏（`p.hb`）→ 容忍窗依對方節奏算，否則閒置者（5 分鐘一則）被誤判離線；
        //   2. IDLE→ACTIVE 的喚醒補發 → 否則「唯一在線的聯絡人只走 P2P」時我永遠不會加速。
        if (this.isBlocked(peer)) return;
        const wasIdle = !this.anyContactOnline();
        this.presence.observe(peer, nowSec(), p.hb);
        this.statuses.set(peer, { s: p.s as PresenceState, m: p.m, np: p.np });
        if (wasIdle && this.anyContactOnline()) {
          this.beat();
          this.scheduleBeat();
        }
      },
      onError: (peer, reason) => this.handlers?.onFileError?.(peer, reason),
      // ADR-0213 直連狀態 ＋ ADR-0344 路徑（direct/relay/unknown）一併轉發給前端。
      onConnectionState: (peer, connected, path) => this.handlers?.onPeerConnection?.(peer, connected, path),
      // ADR-0433 階段二：通道一開就送在線狀態（帶新格式能力）。只送聯絡人（同心跳）；隱身時不送——對方就照舊用舊格式送來
      onChannelOpen: (peer) => {
        if (this.isContact(peer)) this.sendPresenceState(peer);
      },
      },
      () => this.rtcConfig(),
      // ADR-0347：收檔大檔串流落盤（OPFS）。
      // ⚠ 帶 `origin` 的儲存槽檔案（ADR-0161）回 `null` ⇒ 走記憶體——企業主端要拿整份
      // 位元組才落得了盤。無 OPFS 的環境 `opfsFileSink()` 回 undefined ⇒ 整個不掛。
      this.buildFileSink(pool?.streamLargeFiles, pool?.fileSink),
      // ADR-0433 階段二：新格式收檔的落盤暫存（沒有 OPFS＝記憶體，只宣告 `s1`）
      pool?.streamLargeFiles === false ? undefined : opfsStreamStore(),
    );
    this.call = new (USE_SDK_CALL ? SdkCall : WebRtcCall)(
      this.sk,
      {
        publishCallSignal: (evt) => this.publishAddressed(evt),
        onState: (peer, state, media) => this.handlers?.onCallState?.(peer, state, media),
        onMedia: (local, remote) => this.handlers?.onCallMedia?.(local, remote),
        onCamera: (facing) => this.handlers?.onCallCamera?.(facing),
        onLocalStream: (stream) => this.handlers?.onCallLocalStream?.(stream),
        onRemoteStream: (stream) => this.handlers?.onCallRemoteStream?.(stream),
        onError: (reason) => this.handlers?.onFileError?.(this.self.pubkey, reason),
        onFailed: (peer, reason) => this.handlers?.onCallFailed?.(peer, reason), // ADR-0243：通話失敗提示
        onIcePath: (peer, path) => this.handlers?.onCallIcePath?.(peer, path), // ADR-0344：直連 vs 經 TURN
      },
      () => this.rtcConfig(),
      (pubkey) => this.isBlocked(pubkey),
    );
  }

  /**
   * 建 home 連線（建構時、以及 `stop()` 之後再 `start()` 時；ADR-0399）。
   * 同一組 handlers：收件、OK、NIP-42 AUTH（A 層健檢在這裡記「這座要求認證」）。
   */
  private openHome(): CloseableRelayClient {
    return this.homeConnector(
      {
        onEvent: (_sub, event) => this.onEvent(event, this.homeUrl),
        onOk: (id, accepted, message) => this.onRelayOk(this.originalHomeUrl, id, accepted, message),
        // NIP-42 AUTH（ADR-0057）：回應挑戰；認證成功後重掛訂閱（解「訂閱早於認證」）。
        authSigner: (challenge) => {
          // A 層健檢（ADR-0275）：收到挑戰＝這座 relay 要求認證＝收件匣不是公開可讀。
          // 零成本——正常連線就看得到，不需任何探測。
          if (this.homeUrl) recordAuthObservation(this.homeUrl, true);
          return buildAuthEvent(challenge, this.homeUrl ?? "", this.sk);
        },
        onAuthenticated: (client) => this.subscribeOn(client, this.homeUrl),
      },
      (state, unavailable) => this.onConnection(state, unavailable),
    );
  }

  start(handlers: ChatBackendEvents): void {
    this.handlers = handlers;
    // ADR-0399：同一個實例 stop 過又 start（桌面版 StrictMode 的開發模式就會這樣）——關掉的 home 連線要重建
    if (this.homeClosed) {
      this.client = this.openHome();
      this.homeClosed = false;
    }
    // P1（ADR-0294 §1.2）：**必須在 resubscribe 之前**建好 tid→訊息索引。
    // 訂閱一掛上，中繼就可能立刻把 TTL 內的檔案塊全推過來（記憶體網路是同步送達）；
    // 索引若還沒建好，`onFileBytes` 查不到既有訊息 ⇒ 去重失效、又跳一次「另存新檔」。
    // 這是把它放在下方歷史回放裡的第一版沒修好的原因。
    this.sweepExpired(); // ADR-0408：關機期間到期的，先清掉再回放歷史
    this.hydrateFileIndex();
    // 同一個理由（ADR-0404）：已存訊息的 rumor id 也要先進去重集合，否則補推來的舊訊息會再走一次
    // `onMessage`。下方歷史回放仍照舊交付 `onHistory`（重複加入去重集合無害）。
    this.hydrateSeenMessages();
    this.resubscribe();
    this.beat();
    this.broadcastProfile(); // ADR-0061：把自己的顯示名稱廣播給聯絡人
    this.maybeSendOrgJoin(); // ADR-0156：入職請求（名冊尚未收錄自己時，每次開機重送直到入冊）
    this.broadcastGroups(); // ADR-0068：管理員把自建群組快照廣播給成員（換機自癒）
    this.maybePublishSnapshot(); // ADR-0071：雲端快照（開機檢查；內容有變＋每日至多一次）
    this.publishDeviceReport(); // ADR-0397：讓自己的其他裝置知道這台跑哪一版、讀得懂什麼
    this.reconcileCloudOff(); // 審查修正 #6：關閉狀態的雲端殘留對帳
    this.pruneCalendarOnStart(); // ADR-0264 §10：清掉過久的過去行程
    this.sweepReminders(); // ADR-0266：App 關著時錯過的提醒，開起來還在寬限窗內就補說一聲
    // 提醒 tick（ADR-0266）：純本機、零中繼流量。30 秒一次——提醒的粒度是分鐘，
    // 每秒掃只是白費電；30 秒最壞遲到半分鐘，感受不到。
    this.remindTimer = setInterval(() => {
      this.sweepReminders();
      this.touchOnline(false); // PRD §9：App 開著的期間也要續命，否則長時間開著會被誤判成離線
    }, 30_000);
    this.snapTimer = setInterval(() => this.maybePublishSnapshot(), 30 * 60_000);
    this.scheduleBeat();
    this.renderTimer = setInterval(() => {
      this.emitContacts();
      this.maybeSucceedHome(); // home 長期離線 → 自動遞補健康引導座（ADR-0039）
      this.maybeMigrateHome(); // home 死亡逾門檻 → durable 搬家通知（ADR-0069 T2）
      this.emitRelayPool(); // stale 隨時間推移改變；簽章防抖，沒變不發
    }, 1000);
    // 外送匣節流泵（ADR-0041）：以固定間隔在併發上限內送出、退避重試、丟棄逾時在途。
    this.pumpTimer = setInterval(() => this.outbox.pump(), 200);
    // 公共 TURN 保底（ADR-0243）：開機抓一次短期憑證，並於 6h 前刷新（Cloudflare 預設 TTL 1 天）。
    // 抓不到/未配 secret 皆 no-op（退回純 STUN），不阻塞其餘啟動流程。
    if (this.turnEndpoints.length > 0) void this.refreshPublicTurn(); // 抓完會自己依 TTL 重排（ADR-0342 §2）
    this.emitContacts();
    this.emitMutes(); // ADR-0242 階段③：把同步來的每對話靜音交給 UI 初始化
    // 回放本機持久化的歷史訊息：每對話一次批次交付（避免逐則 O(n²) 狀態更新與全開視窗）。
    for (const c of this.contacts) {
      const msgs = this.storage.loadMessages(c.pubkey);
      if (msgs.length === 0) continue;
      for (const m of msgs) this.seenMsg.add(m.id);
      handlers.onHistory?.(c.pubkey, msgs.map(storedToChat));
    }
    // 回放持久化的回應（並標記已見，避免 relay 重送時重複處理）
    for (const r of this.storage.loadReactions()) {
      this.seenMsg.add(r.id);
      handlers.onReaction?.(r.messageId, r.emoji, r.mine);
    }
    // 回放已收回的訊息（一般＝佔位；無痕＝整行移除，ADR-0234）
    for (const id of this.storage.loadDeleted()) {
      handlers.onUnsend?.(id);
    }
    for (const id of this.storage.loadPurged()) {
      handlers.onUnsend?.(id, true);
    }
    // 回放群組與其歷史訊息（同樣批次交付）
    this.emitGroups();
    for (const g of this.groups) {
      const msgs = this.storage.loadMessages(g.id);
      if (msgs.length === 0) continue;
      for (const m of msgs) this.seenMsg.add(m.id);
      handlers.onHistory?.(g.id, msgs.map(storedToChat));
    }
    this.emitBlocked();
    this.emitRequests(); // ADR-0121：重載後請求區仍在
    // ADR-0108：未讀由儲存推導 → 重新載入後徽章仍在。開機時全量重算一次（ADR-0110：僅此一次）。
    this.recountAllUnread();
    this.emitUnread();
  }

  /** 是不是錨點池裡的中繼（同主機）：分片基底、原本的 home、錨點與引導清單座。 */
  private isAnchorUrl(url: string): boolean {
    const host = hostOf(url);
    if (host === undefined) return false;
    const anchors = [this.shardingBase, this.originalHomeUrl, ...this.bootstrapSeats];
    return anchors.some((a) => a !== undefined && hostOf(a) === host);
  }

  /** 某 pubkey 的訊息片 URL（ADR-0241）：`<base>/s/<prefix>`。僅分片模式有意義；`base` 預設自己這座（ADR-0383）。 */
  private shardUrlOf(pubkey: string, base = this.shardingBase): string {
    return `${base}${shardPath(pubkey)}`;
  }

  /** 錨點網址所屬那座的分片基底（ADR-0383）：自己這座回 `shardingBase`，別座回 `wss://host`；不是錨點回 undefined。 */
  private anchorBaseOf(url: string): string | undefined {
    if (!this.isAnchorUrl(url)) return undefined;
    if (this.shardingBase !== undefined && hostOf(url) === hostOf(this.shardingBase)) return this.shardingBase;
    try {
      return new URL(url).origin;
    } catch {
      return undefined;
    }
  }

  /** 分片模式下所有錨點的分片基底（ADR-0383）：自己這座排第一，同主機只留一個。 */
  private anchorBases(): string[] {
    const out: string[] = [];
    for (const u of [this.shardingBase, this.originalHomeUrl, ...this.bootstrapSeats]) {
      const base = u === undefined ? undefined : this.anchorBaseOf(u);
      if (base !== undefined && !out.includes(base)) out.push(base);
    }
    return out;
  }

  /**
   * 不知道對方在哪座錨點時（只有裸 npub、沒有帶內提示），另外要寄的各座分片（ADR-0383）：
   * 每座錨點上對方的分片各一份，排除主路由。知道在哪座（提示在錨點上）或提示在錨點池外的不多寄。
   */
  private unknownAnchorShards(to: PubkeyHex): string[] {
    if (!this.shardingBase) return [];
    const known = this.contacts.find((c) => c.pubkey === to) ?? this.requests.find((r) => r.pubkey === to);
    if (normalizeRelayUrl(known?.relayUrl) !== undefined) return [];
    const primary = this.shardUrlOf(to);
    return this.anchorBases()
      .map((base) => this.shardUrlOf(to, base))
      .filter((u) => u !== primary);
  }

  /** presence 獨立層 URL（ADR-0241）：`<base>/presence`。非分片模式回 undefined。 */
  private presenceUrl(): string | undefined {
    return this.shardingBase ? `${this.shardingBase}${PRESENCE_PATH}` : undefined;
  }

  /**
   * 聯絡人分在別座錨點時，那幾座的 presence 層（ADR-0383）：心跳只發到自己這座，要看別座的人在不在線就得去那座訂。
   * 只看提示在錨點上的聯絡人——沒有提示的還不知道在哪座，等帶內提示學到再連。
   */
  private foreignPresenceUrls(): string[] {
    if (!this.shardingBase) return [];
    const out = new Set<string>();
    for (const c of this.contacts) {
      const hinted = normalizeRelayUrl(c.relayUrl);
      const base = hinted === undefined ? undefined : this.anchorBaseOf(hinted);
      if (base !== undefined && base !== this.shardingBase) out.add(`${base}${PRESENCE_PATH}`);
    }
    return [...out];
  }

  /** 是不是某座錨點的 presence 層（自己這座或 foreignPresenceUrls 的其中一座）。 */
  private isPresenceUrl(url: string | undefined): boolean {
    if (!this.shardingBase || url === undefined) return false;
    return url === this.presenceUrl() || this.foreignPresenceUrls().includes(url);
  }

  /**
   * 路由到聯絡人的目標 relay（非 home 時回 URL、home 時回 undefined）。
   * - 分片模式（ADR-0241）：由 **pubkey 直接算** `shard(對方)`，免 hint（收件匣天然同片）。
   * - 單一 relay 模式：用聯絡人的 relay hint（ADR-0034/0035）。
   */
  private foreignUrlOf(contact: { pubkey: string; relayUrl?: string }): string | undefined {
    if (this.shardingBase) {
      // ADR-0382 §6：錨點池**以外**的中繼（從對方 10050 查到、或手動 `npub@relay`）優先——
      // 第三方客戶端的使用者不會去讀錨點分片。錨點上的提示（Cinderous 使用者）照舊由公鑰推算分片。
      const hinted = normalizeRelayUrl(contact.relayUrl);
      if (hinted !== undefined && !this.isAnchorUrl(hinted)) return hinted !== this.homeUrl ? hinted : undefined;
      // ADR-0383：提示在別座錨點（對方被分到另一座）→ 用那座的分片；沒有提示先寄自己這座（其他座見 unknownAnchorShards）
      const url = this.shardUrlOf(contact.pubkey, (hinted !== undefined ? this.anchorBaseOf(hinted) : undefined) ?? this.shardingBase);
      return url !== this.homeUrl ? url : undefined; // 同片＝home
    }
    const url = normalizeRelayUrl(contact.relayUrl);
    return url && url !== this.homeUrl ? url : undefined;
  }

  /** effective home 的連線：未遞補時為原始 this.client，遞補後為對應引導座。 */
  private homeClient(): CloseableRelayClient {
    if (this.homeUrl && this.homeUrl !== this.originalHomeUrl) {
      return this.poolClient(this.homeUrl) ?? this.client;
    }
    return this.client;
  }

  /** 取得（必要時建立）外部 relay 連線；單 relay 模式回傳 undefined。 */
  private poolClient(url: string): RelayConnection | undefined {
    if (!this.connectorFor) return undefined;
    let client = this.relayPool.get(url);
    if (!client) {
      client = this.connectorFor(url)(
        {
          onEvent: (_sub, event) => this.onEvent(event, url),
          // 🔴 外部連線也要處理 OK（ADR-0378）：分片模式下寄給別人的訊息走的正是**對方訊息片**這條連線，
          // 冗餘廣播的引導座、單一 relay 模式的聯絡人 hint 也是。少了這一行，那些 OK（收下或拒收）全部被丟掉，
          // 外送匣等 30 秒後把它當成已送達——拒收的訊息不會變紅，收下的也不會標成「已送中繼」。
          onOk: (id, accepted, message) => this.onRelayOk(url, id, accepted, message),
          // NIP-42 AUTH（ADR-0057）：外部 relay 的挑戰回應 + 認證後重掛該 relay 訂閱。
          authSigner: (challenge) => buildAuthEvent(challenge, url, this.sk),
          onAuthenticated: (client) => this.subscribeOn(client, url),
        },
        // 外部 relay 重連後重掛該 relay 的訂閱；不驅動 UI 主連線指示（ADR-0034）。
        (state) => {
          this.trackRelayState(url, state);
          if (state === "online") this.resubscribeRelay(url);
        },
      );
      this.relayPool.set(url, client);
      // onStatus 可能在註冊前同步觸發（測試替身）；註冊後補發一次 pool 快照。
      this.emitRelayPool();
    }
    return client;
  }

  /**
   * Addressed 事件（帶收件人 `p` tag）→ 收件人的 relay；無 hint 退回 home。
   * 主路由離線時，冗餘廣播到健康引導座（ADR-0036 雙發一般化為 ADR-0039 有界冗餘）。
   */
  /**
   * 可靠訊息（kind 1059 DM/群訊/群控）改走節流外送匣：以 OK 確認、暫時失敗退避重試、
   * 重連補送（ADR-0041）。延遲敏感的信令/輸入中仍走 {@link publishAddressed} 直送。
   */
  private publishReliable(evt: NostrEvent): void {
    this.outbox.enqueue(evt);
    this.outbox.pump(); // 立即嘗試送出（在併發上限內）；其餘由泵計時器與 OK 回覆續送。
  }

  /**
   * 任何一條連線（home、對方訊息片、引導座、presence）收到的 `OK`（ADR-0041／0058；ADR-0378 起外部連線也走這裡）。
   *
   * 同一顆事件可能送到好幾座（冗餘廣播、「中繼滿了」之後改送引導座）：外送匣以第一個「確認」或「永久拒收」為準，
   * 之後的 `OK` 找不到那一筆就忽略；`markSent` 同理（扇出紀錄只消費一次）。沒有排進外送匣的事件（信令、心跳）直接略過。
   *
   * 🔴 冗餘座的**拒收**不算數：只有主路由（收件人的訊息片／home）的拒收會讓外送匣重試或判失敗。冗餘座可能是企業白名單站、
   * 也可能正好滿了，主路由卻會收下（或離線中、重連後才送達）——拿冗餘座的「永久拒收」把訊息標紅是誤判。冗餘座的**收下**照樣算。
   */
  private onRelayOk(url: string | undefined, id: string, accepted: boolean, message: string): void {
    const route = this.okRoute.get(id);
    if (route !== undefined) {
      if (accepted) this.okRoute.delete(id);
      // 冗餘座的拒收不判；算數的座要**全部**拒收才判。紀錄留著——同一次送出的其他座（冗餘座）可能晚一步才回拒收
      else if (!route.voters.delete(url) || route.voters.size > 0) return;
    }
    this.outbox.onOk(id, accepted, message);
    if (accepted) this.markSent(id); // Tier 1（ADR-0058）：relay 接受＝已送中繼
    // 備份成功也要留痕——只記失敗的話，「從沒成功過」與「剛剛才成功」長得一樣。
    if (accepted && this.pendingSnapshotIds.delete(id)) this.recordBackup({ ok: true });
  }

  /**
   * `redundant`：上一次被回「中繼滿了」（ADR-0378）——除了主路由，也送到健康的引導座（與主路由離線時同一套 ADR-0039 有界冗餘）。
   * 收件人在引導座上也掛著收件匣，換一座就收得到。
   */
  private publishAddressed(evt: NostrEvent, redundant = false): void {
    const to = evt.tags.find((t) => t[0] === "p")?.[1];
    // ADR-0241：分片模式下**非聯絡人**（陌生人/群成員）也要路由到 `shard(對方)`，故用 pubkey 算，
    // 不只看聯絡人 hint。聯絡人給完整物件（帶 hint）供單一 relay 模式沿用。
    const contact = to ? (this.contacts.find((c) => c.pubkey === to) ?? this.requests.find((r) => r.pubkey === to)) : undefined;
    const url = to ? this.foreignUrlOf(contact ?? { pubkey: to }) : undefined;
    const primaryUrl = url ?? this.homeUrl;
    const primary = url ? this.poolClient(url) : this.homeClient();
    const seats =
      primaryUrl !== undefined && (redundant || this.relayStates.get(primaryUrl) === "offline") ? this.healthySeats(primaryUrl) : [];
    // ADR-0382 §6：對方 10050 上的其他收件中繼也各寄一份（同一顆事件，收件端依 id 去重）
    // ADR-0383：不知道對方在哪座錨點 → 每座錨點上對方的分片也各寄一份
    const extras =
      to !== undefined && to !== this.self.pubkey
        ? [...new Set([...this.unknownAnchorShards(to), ...(this.publicInbox.get(to) ?? [])])].filter((u) => u !== primaryUrl)
        : [];
    // 有冗餘座時先記下拒收算數的座（在 publish 之前：記憶體測試網路的 OK 是同步回來的），好讓 onRelayOk 分得出誰的拒收算數（ADR-0378）。
    // 引導座只是冗餘，拒收不算；對方 10050 上的各座、各錨點上對方的分片（ADR-0383）與主路由地位相同（排第一只是剛好），全部拒收才算
    if (seats.length > 0 || extras.length > 0) this.rememberRoute(evt.id, [primaryUrl, ...extras]);
    (primary ?? this.client).publish(evt); // 一律投入主路由（離線則入其重連佇列）
    for (const seat of seats) seat.publish(evt);
    for (const extra of extras) this.poolClient(extra)?.publish(evt);
    if (to !== undefined && to !== this.self.pubkey && evt.kind === KIND.OFFLINE_DM_GIFT_WRAP) this.ensurePublicRoute(to, evt);
  }

  /**
   * 記下某次冗餘送出時「拒收算數」的座（ADR-0378；ADR-0382 §6）：任一座收下就算成功，`voters` 全部拒收才判失敗。
   * 有上限，最舊的先丟（丟了只是退回「每一座的回覆都算」的舊行為）。
   */
  private rememberRoute(eventId: string, voters: (string | undefined)[]): void {
    this.okRoute.delete(eventId);
    this.okRoute.set(eventId, { voters: new Set(voters) });
    if (this.okRoute.size > OK_ROUTE_MAX) this.okRoute.delete(this.okRoute.keys().next().value!);
  }

  /**
   * 寄私訊給**沒有提示、或提示在錨點池外**的聯絡人／請求者：這個工作階段第一次寄時重查他的 10050（ADR-0382 §6），
   * 查到的收件中繼把同一顆事件補寄過去——他可能在我們上次查之後才設好收件中繼，或重開 App 後記憶體裡的清單沒了。
   * 提示在錨點上的（Cinderous 使用者）不查；不是聯絡人也不是請求者的（群組成員）不查。
   * 單座中繼模式（自架、企業）沒有錨點池，提示幾乎都是 Cinderous 使用者帶內告知的（ADR-0035）——只查完全沒有提示的。
   */
  private ensurePublicRoute(to: PubkeyHex, evt: NostrEvent): void {
    if (this.enrichedThisSession.has(to)) return;
    const known = this.contacts.find((c) => c.pubkey === to) ?? this.requests.find((r) => r.pubkey === to);
    if (!known) return;
    const hint = normalizeRelayUrl(known.relayUrl);
    if (hint !== undefined && (!this.shardingBase || this.isAnchorUrl(hint))) return;
    void this.enrichFromPublic(to).then((inbox) => {
      for (const url of inbox) this.poolClient(url)?.publish(evt);
    });
  }

  /** 健康的引導座（home + 錨點/清單座，狀態非 offline），排除 `exclude`，去重、上限 K。 */
  private healthySeats(exclude: string | undefined): CloseableRelayClient[] {
    // home 遞補後其 URL 亦在 bootstrapSeats，需去重避免對同一座重複 publish。
    const seen = new Set<string>(exclude ? [exclude] : []);
    const urls: string[] = [];
    // 分片模式（ADR-0241）的 home 是**我自己的**訊息片，收件人不在那裡掛收件匣——送過去對方收不到，
    // 卻會回 OK true 讓訊息被標成「已送中繼」（ADR-0378 讓外部連線處理 OK 之後才看得出來）。所以分片模式不把 home 當冗餘座。
    if (!this.shardingBase && this.homeUrl && !seen.has(this.homeUrl) && this.relayStates.get(this.homeUrl) !== "offline") {
      urls.push(this.homeUrl);
      seen.add(this.homeUrl);
    }
    for (const url of this.bootstrapSeats) {
      if (!seen.has(url) && this.relayStates.get(url) !== "offline") {
        urls.push(url);
        seen.add(url);
      }
    }
    const out: CloseableRelayClient[] = [];
    for (const url of urls) {
      const client = url === this.homeUrl ? this.homeClient() : this.poolClient(url);
      if (client) out.push(client);
      if (out.length >= REDUNDANT_K) break;
    }
    return out;
  }

  /** 對某個 relay 掛訂閱：完整收件箱 + 該 relay 上發心跳的聯絡人 presence。 */
  /**
   * 掛上這條連線的所有訂閱——**合併為單一 REQ**（ADR-0109 S3）。
   *
   * 過去是 9 個獨立的 REQ ＝ 每次（重）連線 9 個 DO request，而 `resubscribe()` 有 11 個
   * 呼叫點（含每加一個聯絡人）。NIP-01 的 REQ 本來就吃多個 filter（OR 語意），而：
   * - 本後端的 `onEvent` **完全忽略 subId**，一律依 `event.kind` 分派；
   * - 從不註冊 `onEose`、從不 `unsubscribe`；
   * - 中繼端 `buildEntry()` 已跨所有 filter 收集 kinds 建索引、`handleReq()` 已逐 filter
   *   重播並以 event id 去重。
   *
   * 故合併是純客戶端改動，語意完全不變。
   */
  private subscribeOn(client: RelayConnection, url: string | undefined): void {
    // ADR-0241：presence 獨立層——一條連線一次訂閱**全部**聯絡人心跳（`authors:[聯絡人]`），
    // 不必連每個聯絡人的訊息片。真隱身（ADR-0240）照樣不訂（不把聯絡人集合交出去）。訊息片則不再訂心跳。
    if (this.isPresenceUrl(url)) {
      const all = this.contacts.map((c) => c.pubkey);
      client.subscribe("all", this.hidden || all.length === 0 ? [] : [{ kinds: [KIND.HEARTBEAT], authors: all }]);
      return;
    }
    const authors = this.contacts
      .filter((c) => (this.foreignUrlOf(c) ?? this.homeUrl) === url)
      .map((c) => c.pubkey);
    const all = this.contacts.map((c) => c.pubkey);
    const me = [this.self.pubkey];
    const decls: SubDecl[] = [
      // F5：presence 心跳已彙整音樂狀態（np），不再單獨訂閱 MUSIC。
      // 真隱身（ADR-0240）：隱身時**不訂閱**聯絡人心跳——這條 `authors:[聯絡人]` 正是把
      // 你的**聯絡人集合**以真名交給中繼的洩漏（ADR-0237）。既有隱身只停「發布」（beat 早退），
      // 你卻還在訂閱別人 → 中繼照樣知道你有哪些聯絡人。補上這一側，隱身才名副其實：
      // 既不報自己、也不看別人 → 對中繼真正消失。訊息收發（收件匣 `#p:自己`）不受影響。
      // 分片模式：心跳改走 presence 獨立層（見上），訊息片不再訂心跳。真隱身時本就不訂。
      ...(this.shardingBase || this.hidden ? [] : [sub({ kinds: [KIND.HEARTBEAT], authors }, "n/a")]),
      // ADR-0245：FS 啟用時訂閱聯絡人的 EK 公告（kind 10040），學到他們當前 EK 好加密給他們。
      // 搭 presence 便車（同 authors:[聯絡人]、零新增隱私面）、隨真隱身同進退（隱身不訂）。
      ...(this.fsEnabled() && !this.hidden && authors.length > 0 ? [sub({ kinds: [EK_ANNOUNCE_KIND], authors }, "n/a")] : []),
      // ADR-0120：typing/nudge 已 NIP-59 封裝 → 外層作者是**一次性臨時金鑰**，`authors: all`
      // 永遠不會命中。改為只靠 `#p`（與 Gift Wrap 收件箱同形）。
      //
      // 🔴 副作用：過去是這個 `authors` 過濾器在擋陌生人。拿掉之後**任何人都能對你發 nudge**
      // （而 nudge 會震動裝置、跳通知）→ 把關移到 `senderOfSealed()`，見該處。
      //
      // 附帶好處：這兩個 REQ 不再把整份聯絡人清單交給中繼。
      sub({ kinds: [KIND.TYPING], "#p": me }, "n/a"),
      sub({ kinds: [KIND.NUDGE], "#p": me }, "n/a"),
      sub({ kinds: [KIND.OFFLINE_DM_GIFT_WRAP], "#p": me }, (u) => this.inboxSince(u)),
      // 自己的雲端快照（ADR-0071 J3）：接收合併恆開——換機還原不需任何前置設定。
      sub({ kinds: [SNAPSHOT_KIND], authors: me }, "n/a"),
      // ADR-0322 S1：自己的裝置目錄；ADR-0397 的裝置報告併在同一個 REQ（不多開訂閱）
      sub({ kinds: [DEVICE_DIRECTORY_KIND, DEVICE_REPORT_KIND], authors: me }, "n/a"),
      // 公開聯絡方式（ADR-0382）：開關狀態以 home 上自己發布的 10050／kind 0 為準，別台裝置切換的也讀得到
      ...(url !== undefined && url === this.originalHomeUrl
        ? [sub({ kinds: [PUBLIC_PROFILE_KIND, INBOX_RELAY_LIST_KIND], authors: me }, "n/a")]
        : []),
      sub({ kinds: [EK_ENVELOPE_KIND], authors: me }, "n/a"), // ADR-0322 S2：EK 的 per-device 分發
      sub({ kinds: [SDP_SIGNAL_KIND], "#p": me }, "n/a"),
      sub({ kinds: [CALL_SIGNAL_KIND], "#p": me }, "n/a"),
      sub({ kinds: [PRESENCE_SIGNAL_KIND], "#p": me }, "n/a"), // 封裝的在線狀態（ADR-0129）
      // 帶內引導清單（ADR-0039）：訂閱維護者簽章的 relay 清單事件。
      ...(this.maintainerPubkey ? [sub({ kinds: [RELAY_LIST_KIND], authors: [this.maintainerPubkey] }, "n/a")] : []),
      // 檔案塊（ADR-0162）：組織小檔案經 relay 暫存；未啟用的站不會有這類事件，訂閱無成本。
      // P1（ADR-0294 §1.2）：帶**自己的**水位。刻意不共用 `inboxSince`——那個水位只由
      // `OFFLINE_DM_GIFT_WRAP` 推進（見 `onEvent`），套到這裡會**跳掉比 DM 水位舊的檔案塊**，
      // 等於在修 bug 的過程中製造掉檔。
      sub({ kinds: [KIND.FILE_WRAP], "#p": me }, (u) => this.fileSince(u)),
      // 企業組織名冊（ADR-0047）：訂閱管理者＋共同管理者（ADR-0418）簽章的名冊事件。
      ...(this.orgAdminPubkey
        ? [sub({ kinds: [ORG_ROSTER_KIND], authors: rosterSigners(this.orgAdminPubkey, this.orgCoAdmins) }, "n/a")]
        : []),
      // 企業主（ADR-0156）：訂閱**自己**簽章的名冊——重啟後找回 lastRoster，自動核准不失憶；
      // 也訂共同管理者的（ADR-0418），下次發布才不會蓋掉他們的修改。
      ...(this.orgOwnerFlag
        ? [sub({ kinds: [ORG_ROSTER_KIND], authors: rosterSigners(this.self.pubkey, this.orgCoAdmins) }, "n/a")]
        : []),
    ];
    client.subscribe("all", planFilters(decls, url));
  }

  /**
   * 收件箱的增量抓取窗（ADR-0109 S4）：`since = 該中繼上收過的最大外層 created_at − 2 天`。
   *
   * **那個「− 2 天」不是保險，是必要的**：NIP-59 的 `jitteredPast()` 把 Gift Wrap 的**外層**
   * `created_at` 隨機往前推最多 `TIMESTAMP_JITTER_SECONDS`（2 天，隱私設計）。所以剛發出的
   * 訊息，其外層時戳可能落在兩天前——天真地用 `since = 上次連線時間` **會漏訊息**。
   *
   * 逐中繼追蹤（不同中繼的事件集合不同，共用全域水位會漏事件）。水位只在記憶體：session 內
   * 的重連走增量，App 重啟仍全量抓一次（重連遠比重啟頻繁，效益已大半取得，且不必動儲存層）。
   *
   * 註：這**不省 request**（一個 REQ 就是一個 request，回幾筆不影響），省的是 rows read／
   * DO duration／頻寬／啟動延遲——ADR-0107 讓收件箱翻倍後更有感。
   */
  private inboxSince(url: string | undefined): { since?: number } {
    const seen = url !== undefined ? this.inboxWatermark.get(url) : undefined;
    if (seen === undefined) return {}; // 沒水位（首次連上這座）→ 全量
    return { since: seen - TIMESTAMP_JITTER_SECONDS };
  }

  /**
   * 檔案塊的增量抓取窗（P1／ADR-0294 §1.2）：與 {@link inboxSince} 同一套邏輯，
   * 但**各自一個水位**。
   *
   * 為什麼不能共用：`inboxWatermark` 只由 `OFFLINE_DM_GIFT_WRAP` 推進。DM 通常比檔案頻繁，
   * 所以它的水位會跑在前面——拿它當檔案塊的 `since`，就會跳掉那之前的塊，**造成掉檔**。
   *
   * `− TIMESTAMP_JITTER_SECONDS` 的理由與收件匣相同：檔案塊也走 `sealAndWrap`，
   * 外層 `created_at` 被 `jitteredPast()` 隨機往前推最多 2 天。
   *
   * 同樣**只在記憶體**：這省的是重連時的重複下載，**不是**「重開 App 不重收」——
   * 後者靠 `StoredFileMeta.received` 這個持久化記號（見 `onFileBytes`）。
   */
  private fileSince(url: string | undefined): { since?: number } {
    const seen = url !== undefined ? this.fileWatermark.get(url) : undefined;
    if (seen === undefined) return {};
    return { since: seen - TIMESTAMP_JITTER_SECONDS };
  }

  /**
   * 從儲存重建 `tid → 訊息` 索引（P1／ADR-0294 §1.2）。
   *
   * `fileMsgByTid` 只在記憶體，重開 App 後是空的——於是中繼重送的塊會被當成新檔案，
   * 再走一次交付。**必須在 `resubscribe()` 之前**跑完，否則塊會比索引先到。
   *
   * 成本：開機一次、掃已知對話的訊息。與下方歷史回放的掃描重疊，但那個在訂閱之後，
   * 不能拿來替代（第一版就是這樣寫而沒修好）。
   */
  private hydrateFileIndex(): void {
    for (const c of this.contacts) {
      for (const m of this.storage.loadMessages(c.pubkey)) {
        if (m.file) this.fileMsgByTid.set(m.file.tid, { contact: c.pubkey, msgId: m.id });
      }
    }
    for (const g of this.groups) {
      for (const m of this.storage.loadMessages(g.id)) {
        if (m.file) this.fileMsgByTid.set(m.file.tid, { contact: g.id, msgId: m.id });
      }
    }
  }

  /**
   * 已存訊息與回應的 id 先進去重集合（ADR-0404）。**必須在 `resubscribe()` 之前**，理由同
   * {@link hydrateFileIndex}：訂閱一掛上，中繼可能立刻把收件匣推過來。下方歷史回放會再加一次，無害。
   */
  private hydrateSeenMessages(): void {
    for (const c of this.contacts) for (const m of this.storage.loadMessages(c.pubkey)) this.seenMsg.add(m.id);
    for (const g of this.groups) for (const m of this.storage.loadMessages(g.id)) this.seenMsg.add(m.id);
    for (const r of this.storage.loadReactions()) this.seenMsg.add(r.id);
  }

  private resubscribeRelay(url: string): void {
    const client = this.relayPool.get(url);
    if (client) this.subscribeOn(client, url);
  }

  private resubscribe(): void {
    this.subscribeOn(this.client, this.originalHomeUrl);
    if (!this.connectorFor) return;
    // ADR-0241：分片模式下另連 presence 獨立層（一條連線訂全部聯絡人心跳）。
    const pu = this.presenceUrl();
    if (pu) this.poolClient(pu);
    for (const url of this.foreignPresenceUrls()) this.poolClient(url); // ADR-0383：別座錨點上的聯絡人
    // 引導座（錨點/清單，ADR-0039）與聯絡人 hint 的外部 relay 都連線並掛訂閱。
    for (const url of this.bootstrapSeats) if (url !== this.homeUrl) this.poolClient(url);
    // 搬家排水（ADR-0066 H3）：舊 home 也連線——subscribeOn 會掛自家收件匣，收訊走既有去重。
    if (this.drainUrl && this.drainUrl !== this.homeUrl) this.poolClient(this.drainUrl);
    for (const c of this.contacts) {
      const url = this.foreignUrlOf(c);
      if (url) this.poolClient(url);
    }
    for (const [url, client] of this.relayPool) this.subscribeOn(client, url);
  }

  /** 採用帶內收到的維護者 relay 清單（ADR-0039）：驗簽已在 onEvent 完成。 */
  private adoptRelayList(doc: RelayListDoc): void {
    if (!shouldAdoptList(this.lastList, doc)) return;
    this.lastList = doc;
    this.storage.saveBootstrapList(doc);
    let added = false;
    for (const r of doc.relays) {
      const norm = normalizeRelay(r);
      if (norm && norm !== this.homeUrl && !this.bootstrapSeats.has(norm)) {
        this.bootstrapSeats.add(norm);
        added = true;
      }
    }
    if (added && this.connectorFor) {
      this.resubscribe(); // 新引導座連線並掛收件箱訂閱
      this.emitRelayPool();
    }
    this.scheduleRetirementIfNeeded(); // 清單標我的 home 為 draining/retired → T3 撤離（ADR-0069）
  }

  // ── 前向保密（ADR-0245，手動/opt-in）──────────────────────────────────────

  private persistFs(): void {
    this.storage.saveFsState(this.fsState);
    this.emitCapabilityGap(); // ADR-0397：開關前向保密、或別台同步過來，要求的能力就跟著變
  }
  /**
   * 自己的 EK 交給 SDK 的金鑰環處理（ADR-0434）：從 `fsState.keys` 建金鑰環（逐把驗證＋本機試解），`op` 動完轉回同一形狀。
   * 轉換失敗（存檔裡有壞資料）回 undefined：呼叫端退回原本的程式，`fsState` 不被改寫。
   */
  private viaEkKeyring(op: (ring: CinderEkKeyring) => void): StoredFsState["keys"] | undefined {
    const result = ekKeyringFromFsKeys(this.sk, this.fsState.keys);
    if (!("ring" in result)) {
      console.warn(`[fs] EK 金鑰環轉換失敗（${result.error}），沿用原本的程式`);
      return undefined;
    }
    op(result.ring);
    return fsKeysFromEkKeyring(result.ring);
  }

  /** grace 刪除紀律（ADR-0245）：修剪逾 grace 的舊 EK（回收＝FS 真正生效）；有變才寫回。開機/輪替時呼叫。 */
  private pruneFs(): void {
    const kept = this.viaEkKeyring((ring) => ring.prune()) ?? pruneFsKeys(this.fsState.keys, Date.now());
    if (kept.length === this.fsState.keys.length) return;
    this.fsState = { ...this.fsState, keys: kept };
    this.persistFs();
  }
  /** 前向保密是否已啟用（ADR-0245）：供 UI 顯示開關狀態。 */
  fsEnabled(): boolean {
    return this.fsState.enabled;
  }
  /**
   * 種子 → ML-KEM 金鑰對的記憶體快取（ADR-0365）。
   *
   * 儲存層只放 64-byte 種子（展開後 2400 bytes 會讓 ADR-0322 S2 的分發事件
   * 從 4.5 KB 漲到 110 KB）。展開一次約 0.3 ms，而 `fsDecryptCandidates()`
   * **每收一則訊息就會被呼叫一次**、且會逐把重試 ⇒ 不快取等於每則訊息重算好幾次。
   *
   * 鍵是種子字串本身：同一顆種子永遠導出同一對金鑰（`pqKeyFromSeed` 是決定性的）。
   */
  private readonly pqCache = new Map<string, PqKeyPair>();

  /** 展開某一把 EK 的後量子那一半；沒種子或種子壞掉回 undefined（＝這把只有古典）。 */
  private pqOf(key: { pq?: string }): PqKeyPair | undefined {
    if (!key.pq) return undefined;
    const hit = this.pqCache.get(key.pq);
    if (hit) return hit;
    const kp = pqKeyFromStored(key.pq);
    if (kp) this.pqCache.set(key.pq, kp);
    return kp;
  }

  /** 原本的生鑰方式（ADR-0434 轉換失敗時的退路）：古典＋後量子種子（ADR-0365）。 */
  private newFsKey(): StoredFsState["keys"][number] {
    const ek = generateEncryptionKey();
    return { nsec: nsecEncode(ek.sk), pk: ek.pk, at: Date.now(), pq: encodePqSeed(generatePqSeed()) };
  }

  /** 我當前的 EK（最新一把）；未啟用/無金鑰回 undefined。`pq` 為其後量子那一半（可能沒有）。 */
  private myCurrentEk(): { sk: SecretKey; pk: string; pq?: PqKeyPair } | undefined {
    const latest = [...this.fsState.keys].sort((a, b) => a.at - b.at).at(-1);
    if (!latest) return undefined;
    const pq = this.pqOf(latest);
    return { sk: nsecDecode(latest.nsec), pk: latest.pk, ...(pq ? { pq } : {}) };
  }
  /**
   * 解封候選私鑰：我的所有 EK（current＋grace 內舊把）＋身分金鑰（向後相容/退回）。
   *
   * 🔴 **古典與後量子必須成對交出**（ADR-0365）：混合式訊息要「同一把 EK 的兩半」
   * 才解得開，拆開來配對會得到一個根本不存在的組合。這裡每一項都來自同一個
   * `StoredFsKey`，配對是天然成立的——但任何人要改這個函式時得記得這件事。
   *
   * 身分金鑰那一項**沒有**後量子半邊：IK 是長期金鑰、沒有對應的 ML-KEM 種子，
   * 而加密到 IK 的訊息本來就是「對方不知道我有 FS」的退回路徑，不會是混合式。
   */
  private fsDecryptCandidates(): RecipientKeyLike[] {
    return fsRecipientKeys(this.fsState.keys, this.sk, (k) => this.pqOf(k)); // 與背景收件共用（ADR-0415）
  }
  /**
   * 送訊息的 FS 選項：啟用且有 EK 才回。encryptToFor＝收件人 learned EK
   * （不知則退回身分＝該則無 FS），自我副本用自己 EK。
   *
   * ADR-0365：知道對方那把 EK 的 ML-KEM 公鑰時，順帶交出去 ⇒ 該則走混合式封裝。
   * 學不到（對方沒升級／中繼扣住公告）就照舊走純古典——那是今天的基準線，不是退步。
   */
  private fsSendOpt(): { encryptToFor: (pk: PubkeyHex) => RecipientLike; myEk: string } | undefined {
    const my = this.myCurrentEk();
    if (!this.fsEnabled() || !my) return undefined;
    const selfPk = this.self.pubkey;
    return {
      myEk: my.pk,
      encryptToFor: (pk) => {
        // 自我副本：加密到自己的當前 EK，後量子那半直接用手上的公鑰（不必繞公告）。
        if (pk === selfPk) return my.pq ? { pk: my.pk, pq: my.pq.pk } : my.pk;
        const ek = this.fsState.contactEks[pk];
        if (!ek) return pk; // 不知其 EK → 退回身分金鑰（該則無 FS，既有行為）
        const pqB64 = this.fsState.contactPq?.[pk];
        const pq = pqB64 ? decodePqPublicKey(pqB64) : undefined;
        return pq ? { pk: ek, pq } : ek;
      },
    };
  }
  /**
   * Tier A 的 FS 選項（ADR-0318）：**只給 `encryptToFor`，刻意不給 `myEk`**。
   *
   * 1:1 會在 rumor 內嵌 `ek` hint 讓對方即時學到；但檔案 metadata 與行程的 `rumor.id`
   * 是跨成員／跨時間的識別碼（ADR-0095／0264 §9），把每 7 天輪替一次的值放進去
   * ⇒ 同一個行程補送前後會得到不同 id ＝ 重複行程 ＋ 孤兒 RSVP。hint 由 kind 10040 承擔。
   */
  private fsRetarget(): { encryptToFor: (pk: PubkeyHex) => RecipientLike } | Record<string, never> {
    const fs = this.fsSendOpt();
    return fs ? { encryptToFor: fs.encryptToFor } : {};
  }

  /**
   * 群訊專用（ADR-0326）：retarget ＋ **seal 層的 EK hint**。
   *
   * 為什麼群訊要多這一味：EK 只能從「他也是我的聯絡人」的 kind 10040 訂閱學到，
   * 而**加聯絡人是單方面的**（ADR-0317）⇒ 同群但沒加過的人，他的 EK 我**永遠**學不到、
   * 也不會隨時間改善（實測見 ADR-0326 §1）。seal 層 hint 讓群訊自己帶著發現機制，
   * 不必為此把群成員集合也交給中繼（那才是真正的代價）。
   */
  private fsRetargetGroup(): { encryptToFor?: (pk: PubkeyHex) => RecipientLike; myEk?: PubkeyHex } {
    const fs = this.fsSendOpt();
    if (!fs) return {};
    const myEk = this.myCurrentEk();
    return { encryptToFor: fs.encryptToFor, ...(myEk ? { myEk: myEk.pk } : {}) };
  }

  /**
   * 學到某聯絡人當前 EK（收 10040 或訊息內嵌 hint）；順帶 TOFU 釘選「此人用 FS」。
   *
   * `scheme` 是**這個來源說得出的機制**：
   * - kind 10040 `v:2`（帶 `pq`）⇒ `FS_CAPABILITY_PQ`
   * - kind 10040 `v:1` ⇒ `FS_CAPABILITY`（**真的能判降級**：他上週還在發 v2）
   * - 訊息內嵌的 `ek` hint ⇒ **`undefined`**，因為 hint 不帶版本
   *
   * 🔴 hint 那條**必須**是 `undefined`，不能塞 `FS_CAPABILITY` 充數（ADR-0365）。
   * 在只有一階的世界裡那樣做無害；`ek-pq-v1` 進來之後，拿 `ek-v1` 去
   * `pinAfterDeclare` 一個已釘在 `ek-pq-v1` 的對方會判成 `"weaker"` ⇒ 寫下降級證據
   * ⇒ 送訊時跳「對方退回較弱的機制」，**而對方只是傳了一則訊息給我**。
   */
  private learnContactEk(pubkey: PubkeyHex, ek: string, pq?: string, scheme?: string): void {
    const cur = this.fsState.pinned?.[pubkey];
    const next =
      scheme === undefined
        ? pinOnEvidence(cur, FS_CAPABILITY, Date.now())
        : pinAfterDeclare(cur, scheme, Date.now());
    const sameEk = this.fsState.contactEks[pubkey] === ek;
    // 🔴 ADR-0365：`ek` 與 `pq` 是一對，而「沒帶 pq」要看**來源說不說得出版本**。
    // - 帶了 `pq` → 用新的。
    // - 沒帶，且來源是**不帶版本的 hint**（`scheme === undefined`）且 `ek` 沒變 → **保留**。
    //   不保留的話每收一則 1:1 訊息就會把公告學到的 pq 洗掉 ⇒ 混合式永遠開不起來。
    // - 沒帶，且來源是**公告**（v1）→ **刪掉**。v1 是一句明確的「我沒有 pq」，
    //   不是資訊缺失。留著會繼續對他發混合式，而他若真的退版就解不開 ⇒ 永久丟訊。
    // - 沒帶且 `ek` 換了 → **刪掉**。把新 EK 配上舊 pq 會產生一個對方手上不存在的組合。
    const prevPq = this.fsState.contactPq?.[pubkey];
    const nextPq = pq ?? (scheme === undefined && sameEk ? prevPq : undefined);
    if (sameEk && nextPq === prevPq && cur !== undefined && sameFsPin(readPin(cur), next)) return;
    this.fsState = {
      ...this.fsState,
      contactEks: { ...this.fsState.contactEks, [pubkey]: ek },
      contactPq: nextPq
        ? { ...(this.fsState.contactPq ?? {}), [pubkey]: nextPq }
        : omitKey(this.fsState.contactPq, pubkey),
      pinned: { ...(this.fsState.pinned ?? {}), [pubkey]: next }, // 學到 EK＝證據他用 FS → 釘選
    };
    this.persistFs();
  }
  /**
   * TOFU 釘選（ADR-0245；ADR-0302 §3 起記強度）：見其簽章個人檔的 `fs` 宣告。
   *
   * 🔴 **基準只升不降**（`pinAfterDeclare`）。較弱的宣告不覆蓋釘選，只記進 `declared`
   * 供送訊時警告——否則攻擊者只要供應一份較舊的個人檔就能把基準拉低，釘選形同虛設。
   */
  private pinFs(pubkey: PubkeyHex, scheme: string): void {
    const wasUnsupported = this.fsState.unsupported?.[pubkey] !== undefined;
    const cur = this.fsState.pinned?.[pubkey];
    const next = pinAfterDeclare(cur, scheme, Date.now());
    if (cur !== undefined && sameFsPin(readPin(cur), next) && !wasUnsupported) return;
    this.fsState = {
      ...this.fsState,
      pinned: { ...(this.fsState.pinned ?? {}), [pubkey]: next },
      ...(wasUnsupported ? { unsupported: omitKey(this.fsState.unsupported, pubkey) } : {}),
    };
    this.persistFs();
  }
  /**
   * 對方**明示退場**（`fs=none`，ADR-0306 D3.3 硬退）：解除釘選。
   *
   * 這是唯一會解除釘選的路徑，且其安全性來自 ADR-0245 §81——`fs` 在**簽章個人檔**內、
   * **不可偽造** ⇒ 攻擊者無法偽造退場宣告來剝奪你的 FS，只能扣住對方的新個人檔，
   * 而那樣我們仍看到舊的 `ek-v1`、仍然警告 ⇒ **失敗方向落在安全側**。
   */
  private unpinFs(pubkey: PubkeyHex): void {
    if (!this.fsState.pinned?.[pubkey] && this.fsState.unsupported?.[pubkey] === undefined) return;
    this.fsState = {
      ...this.fsState,
      pinned: omitKey(this.fsState.pinned, pubkey),
      unsupported: omitKey(this.fsState.unsupported, pubkey),
    };
    this.persistFs();
  }
  /** 對方宣告了我們不支援的機制：記下原始字串，供送訊時給出**正確的**訊息（非降級）。 */
  private markFsUnsupported(pubkey: PubkeyHex, declared: string): void {
    if (this.fsState.unsupported?.[pubkey] === declared) return;
    this.fsState = { ...this.fsState, unsupported: { ...(this.fsState.unsupported ?? {}), [pubkey]: declared } };
    this.persistFs();
  }
  /**
   * 降級偵測（ADR-0245；ADR-0302 §3 擴充）。已釘選的聯絡人出現以下任一即回 true：
   *
   * 1. **無其 EK**（原判據）：送訊會退回靜態身分金鑰。
   * 2. **宣告的機制比釘選的弱**（新增）：他仍然有 EK，但那把 EK 屬於較弱的機制
   *    ——舊的布林判定看不出這一種，而攻擊者只要供應一份較舊的個人檔就做得到。
   */
  private fsWouldDowngrade(to: PubkeyHex): FsDowngradeReason | undefined {
    const pin = this.fsState.pinned?.[to];
    if (pin === undefined) return undefined;
    // 順序要緊：`rollback` 是**確定的**訊號（對方明說要用較弱的），
    // `noKey` 是**可能只是還沒同步**。兩者同時成立時說前者，因為它比較確定也比較嚴重。
    if (pinIsDowngraded(pin)) return "rollback";
    return this.fsState.contactEks[to] ? undefined : "noKey";
  }
  /** 多鑰解封並順帶學對方 EK（rumor 內嵌 hint）。取代裸 unwrapMessage——FS 未啟用時候選只有 IK＝行為不變。 */
  private openFs(event: NostrEvent): UnwrappedMessage {
    const opened = openWrapWithEks(event, this.fsDecryptCandidates());
    // rumor 內嵌 hint（1:1，ADR-0245）；seal 層 hint（群訊，ADR-0326——rumor.id 必須穩定，
    // 所以群訊的 hint 只能放 seal，那層是逐收件人的、且加密在 wrap 內）。
    const ek = ekHintOf(opened.rumor.tags) ?? ekHintOf(opened.sealTags);
    if (ek) this.learnContactEk(opened.sender, ek);
    return opened;
  }
  /**
   * 這一輪公告會不會帶 `pq`（ADR-0365）。兩個條件都要成立：
   *
   * 1. `EK_PQ_ANNOUNCE` 開著（順序紅線；見該常數）。
   * 2. **當前這把 EK 真的有種子**——舊版客戶端往返 ADR-0322 S2 的分發事件時會把
   *    `pq` 欄位丟掉（`parseKeys` 是逐欄位重建的），那時發 v2 等於公告一把自己解不開的金鑰。
   *
   * 🔴 個人檔的能力宣告（`myFsCapability`）**必須走同一個判斷**。宣告比實際做的多，
   * 就是 ADR-0302 §4 的那種謊；而且會讓對方釘在 `ek-pq-v1`、再從 v1 公告學到 EK 時
   * 被判成「退回較弱機制」。
   */
  private announcedPq(): string | undefined {
    const my = this.myCurrentEk();
    return EK_PQ_ANNOUNCE && my?.pq ? encodePqPublicKey(my.pq.pk) : undefined;
  }

  /** 我在簽章個人檔裡要宣告的 FS 能力。與 `announcedPq()` 同源，保證說到做到。 */
  private myFsCapability(): string {
    return this.announcedPq() ? FS_CAPABILITY_PQ : FS_CAPABILITY;
  }

  /** 發佈 kind 10040 EK 公告（IK 簽章、可取代）到 home＋pool——聯絡人訂 `authors:[我]` 學到我的當前 EK。 */
  private publishEkAnnounce(): void {
    const my = this.myCurrentEk();
    if (!my) return;
    const pq = this.announcedPq();
    const announce = buildEkAnnounce(this.sk, my.pk, pq ? { pq } : {});
    this.client.publish(announce);
    for (const c of this.relayPool.values()) c.publish(announce);
  }

  /**
   * 查某把公鑰公開的名稱與私訊收件中繼（ADR-0382 §6）。查的地方：對方的分片（Cinderous 使用者發在那裡；
   * 非分片模式＝自己的 home）與索引中繼（第三方客戶端的使用者多半在那裡）。每座走單次連線、等 EOSE 或逾時，
   * 查完就關。中繼不可信：只採用**驗簽通過、作者是對方**的事件，同 kind 取最新。
   */
  lookupPublic(pubkey: PubkeyHex): Promise<PublicProfile> {
    const connect = this.connectorFor;
    const home = this.shardingBase ? this.shardUrlOf(pubkey) : this.homeUrl;
    const targets = [...new Set([home, ...this.publicIndexRelays].filter((u): u is string => u !== undefined))];
    if (!connect || targets.length === 0) return Promise.resolve({ name: null, inboxRelays: [] });
    const filters = [{ kinds: [PUBLIC_PROFILE_KIND, INBOX_RELAY_LIST_KIND], authors: [pubkey] }];
    const best = new Map<number, NostrEvent>();
    // 認證用一次性金鑰（同 ADR-0190）：用身分金鑰的話，索引中繼就知道「誰在查誰」——社交圖譜
    const throwaway = generateSecretKey();
    return new Promise((resolve) => {
      const clients: CloseableRelayClient[] = [];
      let pending = targets.length;
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        for (const c of clients) c.close?.();
        const inbox = best.get(INBOX_RELAY_LIST_KIND);
        const profile = best.get(PUBLIC_PROFILE_KIND);
        resolve({
          name: profile ? readPublicName(profile) : null,
          inboxRelays: inbox ? (readInboxRelayList(inbox) ?? []) : [],
        });
      };
      const timer = setTimeout(finish, PUBLIC_LOOKUP_TIMEOUT_MS);
      for (const url of targets) {
        let eose = false;
        const client: CloseableRelayClient = connect(url)({
          onEvent: (_sub, e) => {
            if (e.pubkey !== pubkey || !filters[0]!.kinds.includes(e.kind) || !verifyEvent(e)) return;
            const prev = best.get(e.kind);
            if (!prev || e.created_at > prev.created_at) best.set(e.kind, e);
          },
          onEose: () => {
            if (eose) return;
            eose = true;
            if (--pending === 0) finish();
          },
          // 錨點要求先認證：認證前送的 REQ 會被 CLOSED，認證後同一個 subId 再送一次
          authSigner: (challenge) => buildAuthEvent(challenge, url, throwaway),
          onAuthenticated: (c) => c.subscribe("lookup", filters),
        });
        clients.push(client);
        client.subscribe("lookup", filters);
      }
    });
  }

  /**
   * 只拿到裸 npub 的人（加好友、陌生人來信）：背景查他公開的名稱與收件中繼（ADR-0382 §6）。
   * 名稱只取代 `npub1abc…` 佔位（ADR-0284 的自報名稱同一個位置；對方的加密個人檔之後照樣覆寫）；
   * 收件中繼只在**沒有任何提示、而且在錨點池外**時採用——使用者給的與帶內學到的（ADR-0035）都優先。
   */
  private async enrichFromPublic(pubkey: PubkeyHex): Promise<string[]> {
    // 防洪（ADR-0127 的同一個威脅）：陌生人可用大量 pubkey 來信，每個都會開兩條單次連線。
    // 超過上限就不查——名稱維持 npub，回信退回分片推算；之後再來信或使用者手動加時還有機會。
    const now = Date.now();
    this.enrichTimes = this.enrichTimes.filter((t) => now - t < 60_000);
    if (this.enrichTimes.length >= PUBLIC_ENRICH_PER_MINUTE) return [];
    this.enrichTimes.push(now);
    this.enrichedThisSession.add(pubkey);
    const found = await this.lookupPublic(pubkey);
    const inbox = [
      ...new Set(found.inboxRelays.map((u) => normalizeRelayUrl(u)).filter((u): u is string => u !== undefined && !this.isAnchorUrl(u))),
    ];
    if (inbox.length > 0) this.publicInbox.set(pubkey, inbox);
    const known = this.contacts.find((c) => c.pubkey === pubkey) ?? this.requests.find((r) => r.pubkey === pubkey);
    if (!known) return inbox;
    let changed = false;
    if (found.name && known.name === shortNpub(npubEncode(pubkey))) {
      this.storage.updateContactName(pubkey, found.name);
      changed = true;
    }
    const relay = inbox[0];
    if (!known.relayUrl && relay !== undefined) {
      this.storage.updateContactRelay(pubkey, relay);
      changed = true;
    }
    if (changed) {
      this.contacts = this.storage.loadContacts();
      this.requests = this.storage.loadRequests();
      this.resubscribe();
      this.emitContacts();
      this.emitRequests();
    }
    return inbox;
  }

  /**
   * 公開聯絡方式（ADR-0382）。狀態不存本機：以 home 上自己最新的 10050（有列中繼＝能聯絡我）
   * 與 kind 0（有 name＝公開名稱）為準——別台裝置切換的，這台讀到就跟著變。開機讀到之前顯示為關。
   */
  publicReach(): PublicReachState {
    const available = this.publicReachAvailable();
    return {
      available,
      contactable: available && this.ownInboxList !== undefined && (readInboxRelayList(this.ownInboxList)?.length ?? 0) > 0,
      publicName: available && this.ownPublicName !== undefined && readPublicName(this.ownPublicName) !== null,
    };
  }

  setPublicReach(change: { contactable?: boolean; publicName?: boolean }): void {
    if (!this.publicReachAvailable()) return;
    if (change.contactable !== undefined) this.publishContactable(change.contactable);
    if (change.publicName !== undefined) this.publishPublicName(change.publicName);
    this.syncPublicInbox();
    this.handlers?.onPublicReach?.(this.publicReach());
  }

  /** 企業身分鎖定漫遊（ADR-0044／0048）不提供；沒有 home 就沒有可公開的收件中繼。 */
  private publicReachAvailable(): boolean {
    return this.originalHomeUrl !== undefined && this.orgAdminPubkey === undefined && !this.orgOwnerFlag;
  }

  /** 設了公共收件中繼（home 在錨點上）：公開清單改列它們，不列主平面（ADR-0402） */
  private usesPublicInbox(): boolean {
    return this.publicInboxRelays.length > 0;
  }

  /**
   * 公開的 10050／10002 列哪些站：錨點上是公共收件中繼（ADR-0402）；自架的只列 home——
   * Cinderous 只在 home 與這些站讀收件匣，列別座＝寄到那裡的信沒人收（ADR-0382 §3）。
   */
  private publicInboxTargets(): string[] {
    if (this.usesPublicInbox()) return this.publicInboxRelays;
    return this.originalHomeUrl ? [this.originalHomeUrl] : [];
  }

  private publishContactable(on: boolean): void {
    const urls = on ? this.publicInboxTargets() : [];
    const at = laterThan(this.ownInboxList);
    const inbox = buildInboxRelayList(this.sk, urls, at);
    this.ownInboxList = inbox;
    this.publishPublic([inbox, buildOutboxRelayList(this.sk, urls, at)]);
  }

  private publishPublicName(on: boolean): void {
    const event = buildPublicName(this.sk, on ? this.self.name : null, laterThan(this.ownPublicName));
    this.ownPublicName = event;
    this.publishPublic([event]);
  }

  /**
   * 發到 home；索引中繼與公共收件中繼（ADR-0402：outbox 型客戶端照 10002 去那裡找名稱，關掉時那裡的舊清單也要換掉）
   * 走單次連線，只發布、不訂閱，發完一段時間後關掉。
   */
  private publishPublic(events: NostrEvent[]): void {
    const home = this.homeClient() ?? this.client;
    for (const e of events) home.publish(e);
    if (!this.connectorFor) return;
    const targets = new Set([...this.publicIndexRelays, ...(this.usesPublicInbox() ? this.publicInboxRelays : [])]);
    for (const url of targets) {
      const client: CloseableRelayClient = this.connectorFor(url)({
        authSigner: (challenge) => buildAuthEvent(challenge, url, this.sk),
      });
      for (const e of events) client.publish(e);
      const timer = setTimeout(() => {
        this.indexCloseTimers.delete(timer);
        client.close?.();
      }, PUBLIC_INDEX_LINGER_MS);
      this.indexCloseTimers.add(timer);
    }
  }

  /** 讀到 home 上自己發布的 10050／kind 0：較新的才採用；開著而且超過 7 天（或列的不是現在的 home）就重發。 */
  private receiveOwnPublic(event: NostrEvent): void {
    const isInbox = event.kind === INBOX_RELAY_LIST_KIND;
    const current = isInbox ? this.ownInboxList : this.ownPublicName;
    if (current !== undefined && current.created_at >= event.created_at) return;
    if (isInbox) this.ownInboxList = event;
    else this.ownPublicName = event;
    const state = this.publicReach();
    const stale = event.created_at < nowSec() - PUBLIC_REACH_REFRESH_SEC;
    if (isInbox && state.contactable) {
      // 列的不是現在該列的（換了 home、或升版前列的是 home 分片，ADR-0402）就重發
      const listed = readInboxRelayList(event) ?? [];
      const want = this.publicInboxTargets();
      if (stale || listed.length !== want.length || listed.some((u, i) => u !== want[i])) this.publishContactable(true);
    }
    if (!isInbox && state.publicName && stale) this.publishPublicName(true);
    if (isInbox) this.syncPublicInbox();
    this.handlers?.onPublicReach?.(this.publicReach());
  }

  /**
   * 「能聯絡我」開著時，在公共收件中繼收第三方寄來的信（ADR-0402）。只訂寄給自己的 1059：
   * 不訂心跳、快照、裝置目錄等，不把聯絡人與其他資料交給它；不認證——讀信用不到，認證只會把 IP 與身分綁在一起。
   * 收到的照一般收件匣處理（陌生人進請求區、依 id 去重）。關掉、或狀態變成關（別台裝置關的）就斷線。
   */
  private syncPublicInbox(): void {
    const want = new Set(
      this.usesPublicInbox() && this.connectorFor && this.publicReach().contactable ? this.publicInboxRelays : [],
    );
    for (const [url, client] of this.publicInboxClients) {
      if (want.has(url)) continue;
      client.close?.();
      this.publicInboxClients.delete(url);
    }
    for (const url of want) {
      if (this.publicInboxClients.has(url)) continue;
      const client: CloseableRelayClient = this.connectorFor!(url)({ onEvent: (_sub, event) => this.onEvent(event, url) });
      client.subscribe("inbox", [{ kinds: [KIND.OFFLINE_DM_GIFT_WRAP], "#p": [this.self.pubkey], ...this.inboxSince(url) }]);
      this.publicInboxClients.set(url, client);
    }
  }

  /** 啟用前向保密（ADR-0245，opt-in）：生成第一把 EK、掛 10040 訂閱、發 10040。冪等。 */
  enableFs(): void {
    if (this.fsState.enabled && this.myCurrentEk()) return;
    this.fsState = {
      ...this.fsState,
      enabled: true,
      enabledAt: Date.now(), // ADR-0334：使用者動作的時間，供多裝置 LWW
      retired: false, // ADR-0314：重新啟用即清掉退場旗標（否則個人檔會繼續宣告 "none"）
      // ADR-0365：順帶生一顆 64-byte 的後量子種子。**現在就生**而不等公告開關翻開，
      // 因為種子要先透過 ADR-0322 S2 分發到每一台裝置；等到要用才生，第一週會沒得用。
      // 沒公告 ⇒ 沒有人會拿它加密給我 ⇒ 現在生是零風險的。
      // ADR-0434：金鑰環的 `rotate()` 生的就是這種（古典＋種子）；轉換失敗才走原本的程式。
      keys: this.viaEkKeyring((ring) => ring.rotate()) ?? [...this.fsState.keys, this.newFsKey()],
    };
    this.persistFs();
    this.resubscribe(); // 掛上 `{kinds:[10040], authors:[聯絡人]}` 訂閱（搭 presence）
    this.publishEkAnnounce();
    this.publishEkEnvelope(); // ADR-0322 S2
    this.profileSentTo.clear(); // 重新廣播個人檔 → 聯絡人學到我的 FS capability（TOFU 釘選）
    this.broadcastProfile();
  }

  /**
   * 停用前向保密（ADR-0314）：**明示退場**，不是把宣告拿掉。
   *
   * 廣播 `fs: "none"` 而非讓欄位缺席——後者在收件端與「被攻擊剝除 EK」看起來一樣，
   * 會讓每個釘選過我的聯絡人永久看到一句關於我的假警報（ADR-0306 D3.3c 造 `FS_RETIRED`
   * 的全部理由）。
   *
   * **不刪金鑰**：停用當下仍有在途訊息加密到我的 EK（對方還沒學到我退場）。
   * 立刻刪＝那些訊息靜默消失。交給既有的 grace 修剪自然老化即可。
   */
  disableFs(): void {
    if (!this.fsState.enabled) return;
    // ADR-0334：蓋上時間戳——沒有它，這次停用會被另一台的舊快照以 OR 撤銷。
    this.fsState = { ...this.fsState, enabled: false, enabledAt: Date.now(), retired: true };
    this.persistFs();
    this.resubscribe(); // 卸掉 10040 訂閱
    this.profileSentTo.clear(); // 重播個人檔 → 聯絡人讀到 "none" 並解除釘選
    this.broadcastProfile();
  }

  /**
   * 記一次解封失敗（ADR-0316）。
   *
   * 密碼學上**無法**區分「我沒有正確的金鑰」與「這段密文是垃圾」——兩者都是 MAC 驗證失敗。
   * 唯一確定的方向是不對稱的：從未持有過 EK 時的失敗確定與 FS 無關。故 `hadEk` 決定進哪個桶，
   * 而 `maybeEkLoss` 的名字帶著「可能」。
   */
  private noteUndecryptable(event?: NostrEvent): void {
    const now = Date.now();
    const hadEk = this.fsState.keys.length > 0 || this.fsState.retired === true;
    const failures = recordFsFailure(this.fsState.failures ?? EMPTY_FS_FAILURE_LOG, now, hadEk);
    this.fsState = { ...this.fsState, failures };
    // ADR-0325：留著等 EK 同步回來再試。
    // **只留 `hadEk` 的那一桶**——從未持有過 EK 時的失敗確定與 FS 無關（ADR-0316 的不對稱），
    // 留下來永遠不會解得開，只是白白給攻擊者一個塞東西的地方。
    if (hadEk && event) {
      const prev = this.fsState.pending ?? [];
      const next = retainPendingFs(prev, { id: event.id, at: now, json: JSON.stringify(event) }, now);
      if (next !== prev) this.fsState = { ...this.fsState, pending: next };
    }
    this.persistFs();
    if (hadEk) this.handlers?.onFsUndecryptable?.(failures);
  }

  /**
   * EK 同步回來後，重試留著的密文（ADR-0325）。
   *
   * 🔴 **不能走 `onEvent()` 重放**：那裡第一件事就是 `seenBefore(event.id)`，而這些事件的 id
   * 早就在 `seenEvt` 裡了 ⇒ 重放會被自己的去重悄悄吃掉。故直接分派到對應的收件處理。
   *
   * 🔴 **先用 `openFs()` 試一次，成功才分派**：直接分派的話，還是解不開的那些會再次走進
   * `noteUndecryptable()` ⇒ **每次 EK 到貨就把失敗計數灌大一輪**，而那個數字是 ADR-0316
   * 給使用者看的東西。試一次的代價是多解一次，換掉一個會讓計數失去意義的迴圈。
   */
  private retryPendingFs(): void {
    const pending = this.fsState.pending ?? [];
    if (pending.length === 0) return;
    const stuck: PendingFsEvent[] = [];
    const ready: NostrEvent[] = [];
    for (const p of prunePendingFs(pending, Date.now())) {
      let evt: NostrEvent;
      try {
        evt = JSON.parse(p.json) as NostrEvent;
      } catch {
        continue; // 存壞了就丟掉，沒有補救價值
      }
      try {
        this.openFs(evt);
        ready.push(evt);
      } catch {
        stuck.push(p);
      }
    }
    if (ready.length === 0 && stuck.length === pending.length) return;
    this.fsState = { ...this.fsState, pending: stuck };
    this.persistFs();
    for (const evt of ready) {
      if (evt.kind === KIND.FILE_WRAP) this.receiveFileChunk(evt);
      else this.receiveDm(evt);
    }
  }

  /**
   * 某位群成員現在的 FS 狀態（ADR-0319）：**三態，且名稱帶著它真正的意思**。
   *
   * - `known`：我有他的 EK ⇒ 送給他的那一份有前向保密。
   * - `unknown`：我沒有他的 EK ⇒ 退回加密到身分。**這是常態，不是警告**——
   *   EK 只從「他也是我的聯絡人」的 10040 訂閱或他的 1:1 hint 學到，而加聯絡人是單方面的
   *   （ADR-0317）⇒ 同群但沒加過的人，本來就學不到。
   * - `lost`：**曾知現無**（`pinned && !contactEks`）——與 1:1 的降級條件相同，值得注意。
   *
   * 三態不合併成二元「安全／不安全」的理由同 ADR-0316 的兩桶：把不同的事實合併成一個
   * 紅色驚嘆號，會讓真正該注意的那一態失去意義。
   */
  fsPeerState(pubkey: PubkeyHex): "known" | "unknown" | "lost" {
    if (this.fsState.contactEks[pubkey]) return "known";
    return this.fsState.pinned?.[pubkey] !== undefined ? "lost" : "unknown";
  }

  /**
   * 記錄一次「看到某台裝置」（ADR-0321 E-lite）。首見即發 `onNewDevice`。
   *
   * 🔴 **看得到的是「會寫入的裝置」。** 中繼只按 `#p` 轉發，任何持有 nsec 的人都能
   * **純被動訂閱並解密**、不必宣告存在 ⇒ 只讀取的攻擊者這裡完全看不到。
   * 這個限制必須在 UI 說出來，否則使用者會把「清單只有一台」讀成「沒有人在偷看」。
   */
  private noteDevice(id: string, source: "local" | "snapshot" | "pairing"): void {
    if (!id) return;
    const now = Date.now();
    const list = this.storage.loadDevices();
    const existing = list.find((d) => d.id === id);
    if (existing) {
      if (now - existing.lastSeen < 60_000) return; // 節流：同一台一分鐘內不重複寫
      this.storage.saveDevices(list.map((d) => (d.id === id ? { ...d, lastSeen: now } : d)));
      this.emitDevices();
      return;
    }
    this.storage.saveDevices([...list, { id, firstSeen: now, lastSeen: now, source }]);
    this.emitDevices();
    // 本機那台不算「多了一台」——它就是使用者正在看的這台。
    if (source !== "local") this.handlers?.onNewDevice?.(id, source);
  }

  /**
   * 收到自己的裝置目錄（ADR-0322 S1）。
   *
   * ⚠ **分歧先判、再採用**：同版本內容不同或版本倒退 ⇒ 有人用你的 nsec 簽了另一份
   * （〈買不到什麼〉第 1 點）。S1 先發訊號，S4 再做完整呈現——但**不自動選邊**。
   */
  private receiveDeviceDirectory(event: NostrEvent): void {
    const incoming = readDeviceDirectory(event, this.sk);
    if (!incoming) return;
    const div = classifyDirectory(this.deviceDir, incoming);
    if (div.kind === "conflict") {
      // 去重：同一份經多座中繼到達會重複觸發，洗版會讓使用者無視它（同 fsNoticed 的理由）。
      const key = `${this.deviceDir?.v ?? 0}:${incoming.v}:${event.id}`;
      if (this.conflictNoticed !== key) {
        this.conflictNoticed = key;
        this.recordDirectoryConflict(incoming, div.reason);
        this.handlers?.onDeviceDirectoryConflict?.(this.deviceDir?.v ?? 0, incoming.v);
      }
      return; // 版本倒退：不採用（採用等於接受重放）
    }
    if (div.kind === "concurrent") {
      // 同版本分歧**不合併**（S5）：合併等於讓自我登記從另一扇門回來。
      // 以 ADR-0099 §2 的既有決勝規則選出唯一勝方，兩邊必然收斂到同一份。
      // 輸的那台不會失聯——它照舊走舊路徑，使用者在勝方按一次「授權」即可把它加回來。
      if (!incomingWins(this.deviceDirEvent, event)) return; // 我方勝：不動
      this.deviceDir = incoming;
      this.deviceDirEvent = { created_at: event.created_at, id: event.id };
      this.emitDevices();
      return;
    }
    if (this.deviceDir && incoming.v <= this.deviceDir.v) return;
    this.deviceDir = incoming;
    this.deviceDirEvent = { created_at: event.created_at, id: event.id };
    this.emitDevices();
    // ⚠ **刻意不在這裡把自己加進去**（S5）：那就是讓 S3 失效的自我登記。
    // 不在目錄內的裝置照舊走舊路徑，並由 `revocationState()` 回報 dual-track。
  }

  /**
   * 授權一台新裝置進入目錄（ADR-0322 S5）。
   *
   * **只有已在目錄內的裝置能授權**——這是論文（DIMVA 2021 §5.2）指出的承重點：
   * 授權憑證必須是**當期的短期狀態**，不能是長期祕密。一台**現役且活著**的裝置主動按下授權，
   * 正好具備那個性質；而自我登記（舊行為）只需要 nsec ＝ 長期祕密 ⇒ 一次外洩即永久可加裝置。
   *
   * ⚠ 這**擋不住**已經在你機器上有執行權的攻擊者（他可以直接操作這個 UI，
   * ADR-0303 §6.7-1b）。它擋的是「只拿到 nsec／磁碟映像、沒有你這台的活體參與」的那一類。
   */
  authorizeDevice(pk: PubkeyHex, label?: string): void {
    if (!this.deviceDir) return; // 還沒有目錄 → 先讓本機創世
    if (!inDirectory(this.deviceDir, this.deviceKey.pk)) return; // 本機不在目錄內＝沒有授權資格
    const next = withDevice(this.deviceDir, { pk, at: nowSec(), ...(label ? { label } : {}) });
    if (next === this.deviceDir) return;
    this.deviceDir = next;
    const evt = buildDeviceDirectory(this.sk, next);
    this.deviceDirEvent = { created_at: evt.created_at, id: evt.id };
    this.client.publish(evt);
    for (const c of this.relayPool.values()) c.publish(evt);
    this.publishEkEnvelope(); // 新裝置立刻拿得到當前 EK
    this.emitDevices();
  }

  /**
   * 記下一次目錄衝突（ADR-0322 S4）。
   *
   * **持久化**是刻意的：這是「你的身分私鑰可能已外洩」等級的事件，只彈一次對話框、
   * 重開就消失太輕了——使用者事後想確認「我到底看到了什麼」必須查得到。有界（保留最近 8 筆）。
   */
  private recordDirectoryConflict(incoming: DeviceDirectory, reason: "rollback"): void {
    const list = this.storage.loadDirectoryConflicts();
    const next = [
      ...list,
      {
        at: Date.now(),
        mineV: this.deviceDir?.v ?? 0,
        incomingV: incoming.v,
        reason,
        devicePks: incoming.devices.map((d) => d.pk),
      },
    ];
    this.storage.saveDirectoryConflicts(next.slice(-8));
  }

  /** 已記下的目錄衝突（ADR-0322 S4）：供設定頁常駐呈現，不是一次性提示。 */
  directoryConflicts(): StoredDirectoryConflict[] {
    return this.storage.loadDirectoryConflicts();
  }

  /**
   * **建立**裝置目錄（ADR-0322 S1；S5 修正：只做創世，不做自我登記）。
   *
   * 🔴 **原本這裡會把自己加進「已存在的」目錄，那讓 S3 的移除完全失效**——
   * 被移除的那台收到 v+1 後發現自己不在，就自己簽 v+2 加回來，而本機因為版本較新照單全收。
   * 實測顯示這整串**在 `removeDevice()` 的同一個呼叫堆疊裡就完成了**。
   * 撤銷與自我登記在同一個系統裡是互相抵銷的。
   *
   * ⇒ 現在只處理**創世**（目錄尚不存在）。加入既有目錄一律走 {@link authorizeDevice}
   * ——由一台**已在目錄內的現役裝置**主動授權，這正是 ADR-0303 §4.4 引論文要求的
   * 「授權憑證必須是當期的短期狀態，不能是長期祕密」。
   *
   * ⚠ 沒被授權的裝置**不會失聯**：它仍走舊路徑（快照帶 EK），而 `revocationState()`
   * 會如實回報 `dual-track`。撤銷要生效，前提就是使用者真的把每台都授權過。
   */
  private ensureSelfInDirectory(): void {
    if (this.deviceDir) return; // 已有目錄 → 只能被授權，不能自己加
    const next = withDevice(null, { pk: this.deviceKey.pk, id: this.deviceIdCached, at: nowSec() });
    this.deviceDir = next;
    const evt = buildDeviceDirectory(this.sk, next);
    this.deviceDirEvent = { created_at: evt.created_at, id: evt.id };
    this.client.publish(evt);
    for (const c of this.relayPool.values()) c.publish(evt);
    this.publishEkEnvelope(); // ADR-0322 S2：目錄變了 → 重新分發，否則新裝置永遠拿不到 EK
    this.emitDevices();
  }

  /** 觀測清單 ＋ 目錄狀態合併後發給 UI（ADR-0321／0322 S1）。 */
  private emitDevices(): void {
    this.handlers?.onDevices?.(this.devices());
    this.emitCapabilityGap(); // ADR-0397：目錄與觀測清單一變，缺口就可能跟著變
  }

  /**
   * 這一版讀得懂的機制（ADR-0397）：寫進裝置報告。
   * 🔴 加一種會改變別人怎麼加密給我的機制時，**這裡與 {@link requiredCapabilities} 要一起改**。
   */
  private ownCapabilities(): string[] {
    return [FS_CAPABILITY, FS_CAPABILITY_PQ];
  }

  /** 這個身分**正在公告**、所以每台裝置都要讀得懂的機制（ADR-0397）。沒開前向保密＝沒有要求。 */
  private requiredCapabilities(): string[] {
    return this.announcedPq() !== undefined ? [FS_CAPABILITY_PQ] : [];
  }

  /** 發自己的裝置報告（ADR-0397）：開機一次；可尋址、`d`＝裝置 id，中繼只留最新一份。 */
  private publishDeviceReport(): void {
    const evt = buildDeviceReport(this.sk, {
      id: this.deviceIdCached,
      pk: this.deviceKey.pk,
      ...(this.appVersion ? { ver: this.appVersion } : {}),
      caps: this.ownCapabilities(),
      at: nowSec(),
    });
    this.client.publish(evt);
    for (const c of this.relayPool.values()) c.publish(evt);
  }

  /** 收到自己某台裝置的報告（ADR-0397）。本機自己的那份略過；同一台只留較新的。 */
  private receiveDeviceReport(event: NostrEvent): void {
    const report = readDeviceReport(event, this.sk);
    if (!report || report.pk === this.deviceKey.pk) return;
    const prev = this.deviceReports.get(report.pk);
    if (prev && prev.at > report.at) return;
    this.deviceReports.set(report.pk, report);
    this.emitDevices();
  }

  /**
   * 自己有沒有裝置跟不上目前的加密方式（ADR-0397）。
   *
   * - `devices`：目錄內或觀測到的裝置（排除本機、已移除、久未出現），缺了 `required` 的哪些；
   *   **沒有報告**的標 `reported: false`——舊版本來就不發報告，而它們正是會永久丟訊的那群。
   * - `selfMissing`：別台宣告了、本機不認得的機制 ⇒ 這台該更新了。
   */
  capabilityGap(): CapabilityGap {
    const required = this.requiredCapabilities();
    const own = new Set(this.ownCapabilities());
    const selfMissing = [...new Set([...this.deviceReports.values()].flatMap((r) => r.caps.filter((c) => !own.has(c))))].sort();
    if (required.length === 0) return { required, devices: [], selfMissing };
    const observed = this.storage.loadDevices();
    const byId = new Map([...this.deviceReports.values()].map((r) => [r.id, r]));
    const devices: CapabilityGap["devices"] = [];
    const add = (pk: string | undefined, id: string | undefined, label: string | undefined) => {
      const report = (pk ? this.deviceReports.get(pk) : undefined) ?? (id ? byId.get(id) : undefined);
      const missing = required.filter((c) => !report?.caps.includes(c));
      if (missing.length === 0) return;
      const devicePk = pk ?? report?.pk;
      const deviceId = id ?? report?.id;
      devices.push({
        ...(devicePk ? { pk: devicePk } : {}),
        ...(deviceId ? { id: deviceId } : {}),
        ...(label ? { label } : {}),
        ...(report?.ver ? { ver: report.ver } : {}),
        reported: report !== undefined,
        missing,
      });
    };
    const seenIds = new Set<string>();
    for (const d of this.deviceDir?.devices ?? []) {
      if (d.pk === this.deviceKey.pk) continue;
      const id = d.id ?? this.deviceReports.get(d.pk)?.id;
      if (id) seenIds.add(id);
      const obs = id ? observed.find((o) => o.id === id) : undefined;
      if (obs && (obs.revoked || isDeviceStale(obs))) continue;
      add(d.pk, id, d.label);
    }
    for (const o of observed) {
      if (o.id === this.deviceIdCached || seenIds.has(o.id) || o.revoked || isDeviceStale(o)) continue;
      add(undefined, o.id, undefined);
    }
    return { required, devices, selfMissing };
  }

  private emitCapabilityGap(): void {
    if (!this.handlers?.onCapabilityGap) return;
    const gap = this.capabilityGap();
    this.emitIfChanged("capabilityGap", JSON.stringify(gap), () => this.handlers?.onCapabilityGap?.(gap));
  }

  /**
   * 發佈 EK 的 per-device 分發（ADR-0322 S2）：對目錄內每台裝置各加密一份當前 EK 清單。
   *
   * 沒有目錄（S1 尚未跑到）時**不發**——沒有收件人，發了也只是佔頻寬。
   */
  private publishEkEnvelope(): void {
    if (!this.fsState.enabled || !this.deviceDir || this.fsState.keys.length === 0) return;
    const evt = buildEkEnvelope(this.sk, this.deviceDir.devices.map((d) => d.pk), this.fsState.keys);
    this.client.publish(evt);
    for (const c of this.relayPool.values()) c.publish(evt);
  }

  /**
   * 收到 EK 分發（ADR-0322 S2）：以**本機裝置私鑰**解，合併進本機 EK 集合。
   *
   * 解不開＝這份不是給我的（我不在目錄內）——**那正是撤銷生效的樣子**，不是錯誤。
   */
  private receiveEkEnvelope(event: NostrEvent): void {
    const keys = openEkEnvelope(event, this.deviceKey.sk, this.self.pubkey);
    if (!keys || keys.length === 0) return;
    // ADR-0434：交給金鑰環合併（逐把驗證、ADR-0403 種子不洗掉、合併後修剪）
    let viaRing: StoredFsState["keys"] | undefined;
    let changedViaRing = false;
    try {
      viaRing = this.viaEkKeyring((ring) => {
        changedViaRing = ring.addKeys(keys);
      });
    } catch (error) {
      // 分發來的金鑰本身有問題（私鑰與公鑰不符、種子壞掉）：整份不收
      console.warn(`[fs] 收到的 EK 分發格式不正確，略過：${String(error)}`);
      return;
    }
    if (viaRing) {
      if (!changedViaRing) return;
      this.fsState = { ...this.fsState, keys: viaRing };
      this.persistFs();
      this.retryPendingFs(); // ADR-0325：EK 到貨 → 之前解不開的現在可能解得開
      return;
    }
    const byPk = new Map(this.fsState.keys.map((k) => [k.pk, k]));
    let changed = false;
    for (const k of keys) {
      // ADR-0403：已經有同一把時，只在**補得上種子**時才動。v0.0.15 以前解析分發時會丟掉 `pq`，
      // 那台升級後存檔裡仍是沒有種子的同一把；原本「已有就跳過」⇒ 種子要等下一次輪替才會出現，
      // 這段期間的混合式訊息（以及 ADR-0325 留著待補解的）全部永遠解不開。
      const had = byPk.get(k.pk);
      if (had && (had.pq || !k.pq)) continue;
      byPk.set(k.pk, had ? { ...had, pq: k.pq! } : k);
      changed = true;
    }
    if (!changed) return;
    this.fsState = { ...this.fsState, keys: pruneFsKeys([...byPk.values()], Date.now()) };
    this.persistFs();
    this.retryPendingFs(); // ADR-0325：EK 到貨 → 之前解不開的現在可能解得開
  }

  /**
   * 撤銷目前的三態（ADR-0322 S2；A+B+D 修正）。
   *
   * **以證據判定，不以推論判定**：舊路徑就是「EK 隨快照走」，而快照我們解得開、
   * 也知道是哪台發的 ⇒ 「某台的最近一份快照仍帶著 EK 私鑰」是**直接證據**。
   * 這比原本的「觀測到的裝置都在目錄內」精確，也**不受中繼扣住某台的影響**
   * （扣住只會讓證據晚到，不會讓它假陽性）。
   *
   * ⚠ **D：`active` 需要條件成立才敢宣稱**，不是「沒看到反例就算」。
   */
  revocationState(): { state: "unknown" | "dual-track" | "active"; devices?: string[] } {
    if (!this.deviceDir) return { state: "unknown" };
    if (!inDirectory(this.deviceDir, this.deviceKey.pk)) return { state: "unknown" }; // 本機還沒登記
    // ADR-0324：**證據會過期**。四個月前那份快照帶著 EK，不代表那台今天還讀得到新訊息
    // ——不排除它，這個狀態就永遠卡在 dual-track（同 S2a 抓過的單調卡死，只是換一扇門）。
    const stillOld = this.storage
      .loadDevices()
      .filter((d) => d.carriesEkKeys && !d.revoked && d.id !== this.deviceIdCached && !isDeviceStale(d))
      .map((d) => d.id);
    return stillOld.length > 0 ? { state: "dual-track", devices: stillOld } : { state: "active" };
  }

  /**
   * 本機**這一台**是否該停止把 EK 放進自己的快照（ADR-0322 S2）。
   *
   * ⚠ 刻意**不用** `revocationState()`：那會造成死鎖——A 因為看到 B 還帶著而繼續帶，
   * B 也因為看到 A 還帶著而繼續帶，誰都不先停。
   * ⇒ 這個決定必須是**單方面**的：只看「有沒有觀測得到、卻不在目錄內、且未被我移除的裝置」。
   * 那種裝置只能從快照拿 EK，貿然停掉會讓它靜默失聯；除此之外就可以停。
   */
  private shouldOmitFsKeys(): boolean {
    if (!this.deviceDir) return false;
    // ADR-0324：久未出現的不再擋住。不排除它，**撤銷對這台永遠不會生效**，而且完全靜默
    // ——那比「某台回來後要重新授權」嚴重得多，且後者看得見（清單上標著不在目錄內）。
    return this.devices().every((d) => d.inDirectory || d.revoked || d.stale);
  }

  /**
   * 移除一台裝置（ADR-0322 S3）：簽 v+1 目錄（不含它）＋**立刻輪替 EK**＋只分發給剩下的。
   *
   * ⚠ 三件事缺一不可：只改目錄，它手上的當前 EK 照樣能用到 grace 結束；
   * 只輪替不改目錄，新 EK 還是會分發給它。
   * ⚠ 不能移除自己——那只會讓這台把自己鎖在門外。
   */
  removeDevice(pk: PubkeyHex): void {
    if (pk === this.deviceKey.pk) return;
    const removedId = this.deviceDir?.devices.find((d) => d.pk === pk)?.id; // 目錄項移掉前先記
    const next = withoutDevice(this.deviceDir, pk);
    if (next === this.deviceDir) return;
    this.deviceDir = next;
    const evt = buildDeviceDirectory(this.sk, next);
    this.deviceDirEvent = { created_at: evt.created_at, id: evt.id };
    this.client.publish(evt);
    for (const c of this.relayPool.values()) c.publish(evt);
    // 標記已撤銷：不標的話它會被當成「還沒升級的裝置」⇒ 本機又把 EK 放回快照 ⇒ 它立刻拿回金鑰。
    if (removedId) {
      this.storage.saveDevices(
        this.storage.loadDevices().map((d) => (d.id === removedId ? { ...d, revoked: true } : d)),
      );
    }
    if (this.fsState.enabled) this.rotateEncryptionKey(); // 內含 publishEkEnvelope（只給剩下的）
    else this.publishEkEnvelope();
    this.emitDevices();
  }


  /**
   * 從清單裡忘掉一筆**觀測**（ADR-0324）：只刪本機紀錄，不動任何金鑰、不發任何事件。
   *
   * 這是給「觀測到但不在目錄內」的舊裝置用的——它們沒有目錄項，`removeDevice()` 找不到 pk，
   * 過去按下去是**靜默什麼都不做**（一個假裝有作用的按鈕）。
   *
   * 🔴 **在目錄內的一律拒絕**。對那些裝置「從清單移除」只會把它從你眼前藏起來，
   * 而它手上的授權原封不動——那是假的安全感，比看得見的髒清單糟得多。要斷它就走 `removeDevice()`。
   * 🔴 **不能忘掉自己**：下次啟動又會記回來，只是白白丟掉 `firstSeen`。
   */
  forgetDevice(id: string): void {
    if (!id || id === this.deviceIdCached) return;
    if (deviceIdInDirectory(this.deviceDir, id) === true) return;
    const list = this.storage.loadDevices();
    if (!list.some((d) => d.id === id)) return;
    this.storage.saveDevices(list.filter((d) => d.id !== id));
    this.emitDevices();
  }

  /** 目前的裝置目錄（ADR-0322 S1）；尚未建立回 null。 */
  deviceDirectory(): DeviceDirectory | null {
    return this.deviceDir;
  }

  /** 記錄某台的快照是否仍帶 EK 私鑰（ADR-0322 S2 的直接證據）。 */
  private noteEkCarrier(id: string, carries: boolean): void {
    if (!id) return;
    const list = this.storage.loadDevices();
    const cur = list.find((d) => d.id === id);
    if (!cur || cur.carriesEkKeys === carries) return;
    this.storage.saveDevices(list.map((d) => (d.id === id ? { ...d, carriesEkKeys: carries } : d)));
    this.emitDevices();
  }

  /** 觀測到的裝置清單（ADR-0321）。 */
  devices(): (StoredDevice & { inDirectory: boolean; isSelf: boolean; stale: boolean; ver?: string })[] {
    const selfId = this.deviceIdCached;
    const verById = new Map([...this.deviceReports.values()].flatMap((r) => (r.ver ? [[r.id, r.ver] as const] : [])));
    // ADR-0397：自報的版號（本機用自己的；別台用它的裝置報告；沒報＝不顯示）
    const verOf = (id: string) => (id === selfId ? this.appVersion : verById.get(id));
    return this.storage.loadDevices().map((d) => ({
      ...d,
      ...(verOf(d.id) ? { ver: verOf(d.id)! } : {}),
      isSelf: d.id === selfId,
      // ADR-0322 S1：觀測到但**不在目錄內**＝今天完全看不出來的那種東西。
      // ⚠ 目錄尚未建立時 `deviceIdInDirectory` 回 null＝**未知**，此時一律視為 true
      //   ——否則升級當下整份清單會被誤報成「不在目錄內」。
      inDirectory: d.id === selfId || (deviceIdInDirectory(this.deviceDir, d.id) ?? true),
      // ADR-0324：久未出現＝已被排除在撤銷判定之外，這件事使用者要看得到。
      stale: d.id !== selfId && isDeviceStale(d),
    }));
  }

  /** 本機裝置公鑰（ADR-0322 S1）：供 UI 顯示與比對。 */
  selfDevicePk(): string {
    return this.deviceKey.pk;
  }

  /**
   * 本機裝置金鑰的保護等級（ADR-0297 §6 紅線：**設定頁要如實顯示本機在哪一級**）。
   * 回報的是實作現況，不是平台能力——猜平台會給出比實情好看的答案。
   */
  deviceKeyTier(): DeviceKeyTier {
    return deviceKeyTier();
  }

  deviceKeyEverPlaintext(): boolean {
    return deviceKeyEverPlaintext();
  }

  /** 本裝置的解封失敗觀測（ADR-0316）。 */
  fsFailures(): FsFailureLog {
    return this.fsState.failures ?? EMPTY_FS_FAILURE_LOG;
  }

  /**
   * 自動輪替檢查（ADR-0313）：current EK 年齡達間隔即換一把。
   * 看年齡而非計時器——App 大部分時間關著，計時器在關閉期間不跑。
   */
  private maybeAutoRotateFs(): void {
    if (!this.fsState.enabled) return;
    if (!shouldRotateFs(this.fsState.keys, Date.now())) return;
    this.rotateEncryptionKey();
  }

  /** 手動更換加密金鑰（ADR-0245）：生成新 EK（保留舊把至 grace，供解在途）、發新 10040。需先啟用。 */
  rotateEncryptionKey(): void {
    if (!this.fsState.enabled) return;
    // ADR-0434：金鑰環的 `rotate()` 換一把（古典＋種子，ADR-0365）並順帶修剪；轉換失敗才走原本的程式
    const viaRing = this.viaEkKeyring((ring) => ring.rotate());
    this.fsState = { ...this.fsState, keys: viaRing ?? [...this.fsState.keys, this.newFsKey()] };
    this.persistFs();
    if (!viaRing) this.pruneFs(); // 換鑰時順帶修剪（前一輪逾 grace 的更舊 EK）
    this.publishEkAnnounce();
    this.publishEkEnvelope(); // ADR-0322 S2：新 EK 只送給目錄內的裝置
  }

  /**
   * 當前 WebRTC ICE 設定（ADR-0048/0243）：強制 TURN 政策生效時只走 relay 候選。
   * TURN 來源優先序：企業靜態 `turnServers`（若有，獨佔——不混公共，避第三方）＞公共 TURN 保底。
   */
  private rtcConfig(): RTCConfiguration | undefined {
    const staticTurn = this.turnServers && this.turnServers.length > 0 ? this.turnServers : undefined;
    return buildRtcConfig(this.forceTurn, staticTurn ?? this.publicTurnServers);
  }

  /** 蓋加入/更新時間（ADR-0242 OR-Set）：使用者新增聯絡人/群組時打時間戳，供跨裝置合併 LWW。 */
  private stampAt<T extends object>(item: T): T & { at: number } {
    return { ...item, at: Date.now() };
  }

  /** 寫一筆 OR-Set 墓碑（ADR-0242）：**使用者移除操作**才呼叫——跨裝置傳播刪除/離群/解封。 */
  private tombstone(set: OrSetName, key: string): void {
    this.storage.saveCrdtTombstones(set, [...this.storage.loadCrdtTombstones(set), { key, at: Date.now() }]);
  }

  /**
   * 抓公共 TURN 短期憑證（ADR-0243）。抓到才覆蓋，抓不到保留舊值/純 STUN——保底不拖垮通話。
   *
   * ⓪ **排程跟著 Worker 回報的 TTL 走**（ADR-0342 §2）：先前是寫死 6 小時，站方把 TTL
   * 縮短之後憑證會在客戶端不知情的情況下過期，TURN 形同失效。改用一次性計時器**每次重排**。
   *
   * ④ `allowPublicTurn` 關掉時直接不抓（ADR-0336 §4）——那正是「寧可打不通，也不要讓
   * 通話經過第三方」的意思。
   */
  private async refreshPublicTurn(): Promise<void> {
    if (this.turnEndpoints.length === 0 || !this.allowPublicTurn) return;
    // ADR-0356 §6：home 給不出來就依序問錨點——自架的 home 沒配 TURN 是常態，不是故障。
    const { servers, ttlSeconds } = await fetchTurnWithFallback(this.turnEndpoints, this.sk);
    // 🔴 `await` 之後要**重新檢查旗標**（審查發現 #4）。
    // 使用者可能在請求在途時關掉開關——`setAllowPublicTurn(false)` 清了憑證也清了計時器，
    // 若這裡不重查，在途的結果會把憑證寫回去、還把計時器重新排上，開關看起來沒作用。
    if (!this.allowPublicTurn) return;
    if (servers.length > 0) this.publicTurnServers = servers;
    // 抓失敗時 `ttlSeconds` 為 undefined ⇒ 退回預設節奏重試，不會就此停擺。
    this.scheduleTurnRefresh(turnRefreshDelayMs(ttlSeconds));
  }

  /** 重排下一次 TURN 刷新（一次性計時器；每次抓完依當次 TTL 重排）。 */
  private scheduleTurnRefresh(delayMs: number): void {
    if (this.turnTimer !== undefined) clearTimeout(this.turnTimer);
    this.turnTimer = setTimeout(() => void this.refreshPublicTurn(), delayMs);
  }

  /**
   * 這台要不要使用公共 TURN（ADR-0336 §4）。裝置層偏好，預設開。
   *
   * ⚠ 關掉**不等於匿名**：純 STUN 下 P2P 直連仍向對端揭露 IP。換掉的是「誰看得到」
   * ——Cloudflare 或聯絡人——不是「沒人看得到」。
   */
  setAllowPublicTurn(on: boolean): void {
    if (this.allowPublicTurn === on) return;
    this.allowPublicTurn = on;
    if (on) {
      void this.refreshPublicTurn();
      return;
    }
    // 關掉要**立刻生效**：清掉已快取的憑證，後續新建的連線就只剩 STUN。
    if (this.turnTimer !== undefined) clearTimeout(this.turnTimer);
    this.turnTimer = undefined;
    this.publicTurnServers = undefined;
  }

  /**
   * 身分輪替遷移（ADR-0052）：對名冊宣告的每筆「舊 npub → 新 npub」，若本機原本認得舊
   * npub（聯絡人或群成員），把 1:1 歷史與群組成員資格接續到新 npub，並通知 UI「◯◯ 已更新
   * 金鑰」。回傳是否有任何遷移發生（供 adoptRoster 決定是否重載聯絡人）。
   */
  private applyRotations(doc: OrgRosterDoc): boolean {
    const self = this.self.pubkey;
    const groups = this.storage.loadGroups();
    let migrated = false;
    for (const { from, to } of rosterRemap(doc)) {
      if (from === self || to === self) continue;
      const known = this.contacts.some((c) => c.pubkey === from) || groups.some((g) => g.members.includes(from));
      if (!known) continue;
      this.storage.remapContact(from, to);
      this.statuses.delete(from);
      const name =
        doc.members.find((m) => m.pubkey === to)?.name ??
        doc.members.find((m) => m.pubkey === from)?.name ??
        to.slice(0, 8);
      this.handlers?.onIdentityRotated?.(from, to, name);
      migrated = true;
    }
    return migrated;
  }

  /**
   * 採用帶內收到的管理者組織名冊（ADR-0047）：驗簽已在 onEvent 完成。
   * 工作身分聯絡人由名冊**權威管理**——移除名冊外者（撤銷/離職）、匯入名冊成員。
   */
  private adoptRoster(doc: OrgRosterDoc): void {
    if (!shouldAdoptRoster(this.lastRoster, doc)) return;
    this.lastRoster = doc;
    if (doc.policy) this.handlers?.onPolicy?.(doc.policy); // 企業政策（ADR-0048）
    this.emitOrgInfo(doc);
    this.forceTurn = doc.policy?.forceTurn === true; // 強制 TURN 生效於後續新建的 WebRTC 連線
    this.cloudBackupBlocked = doc.policy?.disableCloudBackup === true; // 禁止快照上雲（ADR-0071）
    const self = this.self.pubkey;
    // ADR-0052：先把本機認得的舊 npub 接續到新 npub（歷史/群資格遷移），再以在世成員對帳。
    let changed = this.applyRotations(doc);
    if (changed) this.contacts = this.storage.loadContacts();
    // 僅在世成員（排除已輪替的舊 npub）為權威通訊錄——舊 npub 於下方撤銷、新 npub 於下方匯入。
    const desired = doc.members.filter((m) => m.pubkey !== self && !m.supersededBy);
    const desiredKeys = new Set(desired.map((m) => m.pubkey));
    // 撤銷：移除名冊外的（非封鎖）聯絡人
    for (const c of this.contacts) {
      if (!desiredKeys.has(c.pubkey) && !this.isBlocked(c.pubkey)) {
        this.storage.removeContact(c.pubkey);
        this.statuses.delete(c.pubkey);
        changed = true;
      }
    }
    // 匯入：名冊成員（既有則略過；帶 relay hint）
    for (const m of desired) {
      if (this.isBlocked(m.pubkey) || this.contacts.some((c) => c.pubkey === m.pubkey)) continue;
      const hint = normalizeRelayUrl(m.relayUrl);
      this.storage.addContact({ pubkey: m.pubkey, name: m.name, ...(hint && hint !== this.homeUrl ? { relayUrl: hint } : {}) });
      changed = true;
    }
    if (changed) {
      this.contacts = this.storage.loadContacts();
      this.resubscribe();
      this.emitContacts();
    }
    this.reconcileOrgGroups(doc);
  }

  /** 組織資訊（ADR-0157）：公司名稱/歡迎詞/班表＋在世成員（供下班靜音判定）＋我是不是共同管理者（ADR-0418）。 */
  private emitOrgInfo(doc: OrgRosterDoc): void {
    this.handlers?.onOrgInfo?.({
      org: doc.org,
      members: rosterAllowlist(doc),
      ...(doc.welcome ? { welcome: doc.welcome } : {}),
      ...(doc.workHours ? { workHours: doc.workHours } : {}),
      ...(this.isOrgCoAdmin() ? { coAdmin: true } : {}),
    });
  }

  /** 我是不是這個組織的共同管理者（ADR-0418）：可以發布名冊，但不能改管理者名單。 */
  isOrgCoAdmin(): boolean {
    return this.orgAdminPubkey !== undefined && this.orgCoAdmins.includes(this.self.pubkey);
  }

  /**
   * 收到擁有者簽的名冊（ADR-0418）：比上次那份新才換共同管理者名單——與成員內容採用哪一份無關。
   * 名單變了就重訂閱（authors 跟著變；新列的共同管理者先前被丟掉的名冊會重新送來）。
   */
  private noteOwnerRoster(doc: OrgRosterDoc): void {
    if (doc.updatedAt <= this.ownerRosterAt) return;
    this.ownerRosterAt = doc.updatedAt;
    const next = doc.admins ?? [];
    const same = next.length === this.orgCoAdmins.length && next.every((pk) => this.orgCoAdmins.includes(pk));
    if (same) return;
    const wasCoAdmin = this.isOrgCoAdmin();
    this.orgCoAdmins = [...next];
    if (this.lastRoster) {
      const { admins: _old, ...rest } = this.lastRoster;
      this.lastRoster = next.length ? { ...rest, admins: [...next] } : rest;
    }
    this.resubscribe();
    if (this.lastRoster && wasCoAdmin !== this.isOrgCoAdmin()) this.emitOrgInfo(this.lastRoster);
  }

  /**
   * 組織群組對帳（ADR-0049）：加入名冊中含自己的群、移除名冊外的組織群。
   * 只動 `org` 旗標標記的名冊群——管理者自建的臨時群（admin 亦等於自身）不受影響。
   */
  private reconcileOrgGroups(doc: OrgRosterDoc): void {
    const adminPk = this.orgAdminPubkey;
    if (!adminPk) return;
    const self = this.self.pubkey;
    const orgGroups = doc.groups ?? [];
    const desiredIds = new Set(orgGroups.filter((g) => g.members.includes(self)).map((g) => g.id));
    let changed = false;
    for (const g of this.storage.loadGroups()) {
      if (g.org && !desiredIds.has(g.id)) {
        this.storage.removeGroup(g.id);
        changed = true;
      }
    }
    for (const og of orgGroups) {
      if (!og.members.includes(self)) continue;
      this.storage.saveGroup({
        id: og.id,
        name: og.name,
        admin: adminPk,
        members: og.members,
        org: true,
        ...(og.announce ? { announce: true } : {}),
      });
      changed = true;
    }
    if (changed) {
      this.groups = this.storage.loadGroups();
      this.emitGroups();
    }
  }

  private beat(): void {
    // 隱身（ADR-0088 (d)）或離線：完全不廣播在線信標（對方靠 60s 判離線）。
    if (this.hidden) return;
    // (e) P2P 卸載：對已開資料通道的聯絡人，**完整**在線狀態（含 s/m/np）直送資料通道、不經 relay。
    // `hb` 自報節奏（ADR-0109）：閒置時每 5 分鐘一則；不帶節奏收端會用固定短窗誤判離線。
    const cadenceMs = this.beatInterval();
    let allP2P = this.contacts.length > 0;
    for (const c of this.contacts) {
      const sent = this.transfer.sendPresence(c.pubkey, {
        s: this.self.status,
        m: this.self.statusMessage,
        np: this.nowPlaying,
        hb: cadenceMs,
      });
      if (!sent) allP2P = false;
    }
    // 心跳抑制（ADR-0088 (e)）：所有聯絡人都有活的 P2P 通道時，不再經 relay 廣播。
    if (allP2P) return;
    // 🔴 ADR-0129：relay 心跳降為**無內容存活信標**——只證明「我在線」＋節奏（`hb`），
    // **不再帶 s/m/np**。狀態內容改走封裝（見 broadcastPresenceState），relay 再也讀不到你的
    // 自訂狀態文字與正在聽的音樂。節奏本來就能從時戳觀察，明寫不構成新的元資料洩漏。
    const beacon = createHeartbeat(this.sk, { cadenceMs });
    // ADR-0241 分片模式：心跳只發到 presence 獨立層（聯絡人在該層一次訂全部）；不再灑各訊息片。
    const pu = this.presenceUrl();
    if (pu) {
      (this.poolClient(pu) ?? this.client).publish(beacon);
      return;
    }
    // 單一 relay（ADR-0034）：信標發到 pool 中所有 relay，對方未記錄我的 relay 也看得到我在線。
    this.client.publish(beacon);
    for (const client of this.relayPool.values()) client.publish(beacon);
  }

  /**
   * 送出當下在線狀態給某聯絡人（ADR-0129）：有 P2P 走資料通道，否則**封裝**走 relay
   *（僅在對方在線時——ephemeral 到不了離線的人，白費且多洩漏一則）。供「對方剛上線」的補送用。
   */
  private sendPresenceState(pubkey: PubkeyHex): void {
    if (this.hidden) return;
    const state = { s: this.self.status as PresenceState, m: this.self.statusMessage, np: this.nowPlaying, hb: this.beatInterval() };
    if (this.transfer.sendPresence(pubkey, state)) return; // P2P 直送
    if (this.presence.statusOf(pubkey, Date.now()) !== "online") return;
    this.publishAddressed(wrapPresenceState(state, this.sk, pubkey));
  }

  /**
   * 狀態改變時（ADR-0129）：把新狀態**封裝**送給每位「在線 ✕ 無 P2P」的聯絡人。
   *
   * P2P 的聯絡人由 `beat()` 的資料通道直送、離線的收不到 ephemeral——所以這裡只補「在線但沒 P2P」
   * 這個小集合。改變稀疏 ＋ 集合小 → 封裝的發佈量遠小於「每 60 秒 × 全部聯絡人」（否則會炸穿免費層）。
   */
  private broadcastPresenceState(): void {
    if (this.hidden) return;
    const state = { s: this.self.status as PresenceState, m: this.self.statusMessage, np: this.nowPlaying, hb: this.beatInterval() };
    for (const c of this.contacts) {
      if (this.transfer.hasOpenChannel(c.pubkey)) continue; // P2P 由 beat 直送
      if (this.presence.statusOf(c.pubkey, Date.now()) !== "online") continue; // 離線的收不到
      this.publishAddressed(wrapPresenceState(state, this.sk, c.pubkey));
    }
  }

  /**
   * 觀察到某人的在線信號（心跳信標 **或** 封裝狀態，ADR-0129）——共用「補送＋喚醒握手」。
   *
   * **兩個接收路徑都要走這裡**：我的補送（catch-up）會讓封裝 PRESENCE 比信標**先到**，若只在
   * 心跳路徑做喚醒，對方的 PRESENCE 先到就會把他提前標成在線，導致我收到他信標時 `wasIdle`
   * 已是 false、喚醒被抑制（實測踩過）。所以誰先到都在這裡觸發。
   *
   * `wasIdle`（全域：本來沒人在線）與 `wasOnline`（這位先前是否在線）都在 `observe` **之前**判。
   */
  private observeContactPresence(pubkey: PubkeyHex, observedAtSec: number, cadenceMs: number | undefined): void {
    const wasIdle = !this.anyContactOnline();
    const wasOnline = this.presence.statusOf(pubkey, Date.now()) === "online";
    this.presence.observe(pubkey, observedAtSec, cadenceMs);
    // 對方剛上線（離線→上線）→ 把我當下的狀態封裝補送給他（否則他只看得到我在線、卻沒有我的
    // 狀態文字/音樂——那些只在改變時發、他錯過了）。只補給聯絡人。一輪即止（第二次 observe 後
    // wasOnline 為真，不再回補）。
    if (!wasOnline && this.isContact(pubkey)) {
      this.sendPresenceState(pubkey);
      // 補送未送達的行程邀請（ADR-0264 §9）：他離線期間過期的邀請在這裡補回來。
      this.resendCalendarTo(pubkey);
    }
    // 喚醒握手（ADR-0109）：有人上線 → 立刻補發信標並切回 ACTIVE，讓對方一個 RTT 內看到我。
    // **只在 IDLE→ACTIVE 轉換時**——否則兩端互相觸發成風暴。
    if (wasIdle && this.anyContactOnline()) {
      this.beat();
      this.scheduleBeat();
    }
  }

  /** 是否有任一聯絡人在線（決定心跳快慢，ADR-0109）。 */
  private anyContactOnline(): boolean {
    const now = Date.now();
    return this.contacts.some((c) => this.presence.statusOf(c.pubkey, now) === "online");
  }

  /**
   * 目前的心跳節奏（ADR-0109）：有人在線 → 60 秒；沒人在線 → 5 分鐘。
   *
   * 閒置時的心跳是在**對空氣廣播**——這是中繼 request 的 92%，也是本專案免費額度的天花板。
   */
  private beatInterval(): number {
    return this.anyContactOnline() ? HEARTBEAT_ACTIVE_MS : HEARTBEAT_IDLE_MS;
  }

  /**
   * 以抖動間隔自我重排下一次心跳（F5：分散中繼負載）。
   * 節奏每次重新計算（ADR-0109）：有人在線 60 秒、沒人在線 5 分鐘。
   *
   * **必須先清掉既有計時器**——IDLE→ACTIVE 轉換時會重新呼叫本函式，若不清除，
   * 原本的閒置計時器會與新的快速計時器**並存**，變成兩條心跳鏈（成本不減反增）。
   */
  private scheduleBeat(): void {
    if (this.heartbeatTimer !== undefined) clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = setTimeout(() => {
      // ADR-0313：自動輪替掛在**排程 tick**而非 `beat()` 內部——`beat()` 對隱身/離線者
      // 直接 return，掛在裡面等於「隱身的人永遠不輪替」，而那正是最需要 FS 的一群人。
      this.maybeAutoRotateFs();
      this.ensureSelfInDirectory(); // ADR-0322 S1：等目錄先到再補自己，避免兩台同時建 v1
      this.beat();
      this.scheduleBeat();
    }, jitter(this.beatInterval()));
  }

  /** 跨 relay 事件去重：已見過回傳 true；容量超限折半清理（保留較新）。 */
  private seenBefore(id: string): boolean {
    if (this.seenEvt.has(id)) return true;
    this.seenEvt.add(id); // BoundedSet 自行修剪
    return false;
  }

  private onEvent(event: NostrEvent, url?: string): void {
    // 收件箱水位（ADR-0109 S4）：記錄**這座中繼**送過的最大外層 created_at，供下次重連做增量。
    // 刻意在去重之前更新——即使這顆事件已從別座中繼收過，它確實存在於**這座**中繼上，
    // 水位仍應前進（否則對這座中繼永遠抓全量）。
    if (url !== undefined && event.kind === KIND.OFFLINE_DM_GIFT_WRAP) {
      const prev = this.inboxWatermark.get(url) ?? 0;
      if (event.created_at > prev) this.inboxWatermark.set(url, event.created_at);
    }
    // 檔案塊自己的水位（P1／ADR-0294 §1.2）：同上理由在去重前更新，但**獨立一格**。
    if (url !== undefined && event.kind === KIND.FILE_WRAP) {
      const prev = this.fileWatermark.get(url) ?? 0;
      if (event.created_at > prev) this.fileWatermark.set(url, event.created_at);
    }
    if (this.seenBefore(event.id)) return;
    if (event.pubkey === this.self.pubkey && (event.kind === INBOX_RELAY_LIST_KIND || event.kind === PUBLIC_PROFILE_KIND)) {
      this.receiveOwnPublic(event); // ADR-0382
      return;
    }
    if (event.kind === EK_ANNOUNCE_KIND) {
      // ADR-0245：聯絡人的 EK 公告（kind 10040，IK 簽章）→ 學到其當前 EK（供加密給他們）。
      const read = readEkAnnounce(event);
      if (read && this.contacts.some((c) => c.pubkey === read.ik)) {
        // ADR-0302 §1（公告這半，2026-09-19 補）：版本不認得＝**對方升級了**，不是沒有 EK。
        // 兩者若都當成「沒學到」，升級的對方會被誤報成「疑似降級（可能正在被攻擊）」。
        if (read.kind === "newer") this.markFsUnsupported(read.ik, `ek-v${read.v}`);
        // ADR-0365：v2 公告多帶一個 `pq`（ML-KEM 公鑰）。v1 沒有 ⇒ `undefined` ⇒ 純古典。
        // 公告**帶得出版本**，所以這條路可以（也應該）判定機制：v2⇒pq、v1⇒古典。
        // 從 v2 退回 v1 是**真的降級訊號**，該讓 `pinIsDowngraded` 看見。
        else this.learnContactEk(read.ik, read.ek, read.pq, read.pq ? FS_CAPABILITY_PQ : FS_CAPABILITY);
      }
      return;
    }
    if (event.kind === SNAPSHOT_KIND) {
      this.receiveSnapshot(event); // 加密雲端快照（ADR-0071 J3）
      return;
    }
    if (event.kind === DEVICE_DIRECTORY_KIND) {
      this.receiveDeviceDirectory(event); // ADR-0322 S1：裝置目錄
      return;
    }
    if (event.kind === DEVICE_REPORT_KIND) {
      this.receiveDeviceReport(event); // ADR-0397：自己其他裝置的版本與能力
      return;
    }
    if (event.kind === EK_ENVELOPE_KIND) {
      this.receiveEkEnvelope(event); // ADR-0322 S2：EK 分發
      return;
    }
    if (event.kind === RELAY_LIST_KIND) {
      if (this.maintainerPubkey) {
        const doc = verifyRelayList(event, this.maintainerPubkey);
        if (doc) this.adoptRelayList(doc);
      }
      return;
    }
    if (event.kind === KIND.FILE_WRAP) {
      this.receiveFileChunk(event); // ADR-0162：組織檔案分塊
      return;
    }
    if (event.kind === ORG_ROSTER_KIND) {
      // 擁有者（信任根）＋共同管理者（ADR-0418）：成員認邀請碼裡的管理者，企業主認自己。
      const owner = this.orgAdminPubkey ?? (this.orgOwnerFlag ? this.self.pubkey : undefined);
      if (!owner) return;
      const doc = verifyOrgRoster(event, { owner, coAdmins: this.orgCoAdmins });
      if (!doc) return;
      if (event.pubkey === owner) this.noteOwnerRoster(doc);
      if (this.orgAdminPubkey) {
        this.adoptRoster(doc);
      } else {
        // ADR-0156：企業主找回自己簽章的名冊（重啟後 lastRoster 失憶的解方），也記下共同管理者發的（ADR-0418）。
        // 只記狀態，不走 adoptRoster 的通訊錄對帳（管理者的聯絡人不受名冊管理）。
        if (shouldAdoptRoster(this.lastRoster, doc)) {
          this.lastRoster = doc;
          // 名冊到位 → 清掉排隊中的入職請求（逐一核准併入）。
          if (this.pendingJoins.size > 0) {
            const queued = [...this.pendingJoins];
            this.pendingJoins.clear();
            for (const [pk, name] of queued) this.approveJoin(pk, name);
          }
        }
      }
      return;
    }
    switch (event.kind) {
      case KIND.HEARTBEAT: {
        // 🔴 ADR-0129：心跳現在是**無內容存活信標**，不再帶 s/m/np（那些改走封裝的 PRESENCE 事件）。
        // 舊版客戶端仍可能在 content 帶狀態 → 有內容就沿用（過渡相容），無內容就只更新在線與否。
        if (event.content) this.statuses.set(event.pubkey, decodePresence(event.content));
        this.observeContactPresence(event.pubkey, event.created_at, heartbeatCadenceMs(event));
        return;
      }
      case PRESENCE_SIGNAL_KIND: {
        // 封裝的在線狀態（ADR-0129）：解出真實寄件人與 {s,m,np}。只採用**聯絡人**的
        //（陌生人不得往你的介面注入在線狀態，比照 ADR-0121）。
        let opened;
        try {
          opened = readPresenceState(event, this.sk);
        } catch {
          return;
        }
        if (!this.isContact(opened.sender)) return;
        this.statuses.set(opened.sender, { s: opened.state.s, m: opened.state.m, np: opened.state.np });
        // 外層 created_at 被 jitter（不可用），以本機時間觀察在線；自報節奏供容忍窗。
        this.observeContactPresence(opened.sender, Math.floor(Date.now() / 1000), opened.state.hb);
        this.emitContacts();
        return;
      }
      case KIND.TYPING: {
        const sender = this.senderOfSealed(event, readTyping);
        if (sender) this.handlers?.onTyping(sender);
        return;
      }
      case KIND.NUDGE: {
        const sender = this.senderOfSealed(event, readNudge);
        if (sender) this.handlers?.onNudge(sender);
        return;
      }
      case KIND.OFFLINE_DM_GIFT_WRAP:
        this.receiveDm(event);
        return;
      case CALL_SIGNAL_KIND:
        this.call.onCallSignalEvent(event);
        return;
      case SDP_SIGNAL_KIND:
        this.transfer.onSignalEvent(event);
        return;
    }
  }

  /**
   * 解出封裝 ephemeral 事件（typing / nudge）的**真實寄件人**，並把關（ADR-0120）。
   *
   * ## 🔴 這裡的把關比封裝本身更容易被漏掉
   *
   * 封裝之後訂閱過濾器不能再帶 `authors`（外層作者是臨時金鑰）。而**過去正是那個
   * `authors: [聯絡人們]` 在擋陌生人**——拿掉它以後，任何人都能對你發 nudge，
   * 而 nudge 會**震動裝置、跳通知**。那是現成的騷擾管道。
   *
   * 漏掉這道把關不會有任何錯誤訊息，只是變得可被騷擾——所以有測試釘住。
   *
   * `read` 失敗＝舊版明文格式（未封裝）。**只收不發**（ADR-0120 決策 5）：收下不會讓自己
   * 洩漏任何東西，只是讓還沒更新的對方能繼續顯示打字狀態。所有客戶端更新後即可移除此退路。
   */
  private senderOfSealed(
    event: NostrEvent,
    read: (e: NostrEvent, sk: SecretKey) => PubkeyHex,
  ): PubkeyHex | undefined {
    let sender: PubkeyHex;
    try {
      sender = read(event, this.sk);
    } catch {
      sender = event.pubkey; // 過渡：舊版明文格式
    }
    if (this.isBlocked(sender)) return undefined;
    if (!this.contacts.some((c) => c.pubkey === sender)) return undefined; // 陌生人不得觸發 typing/nudge
    return sender;
  }

  private receiveDm(event: NostrEvent): void {
    let opened;
    try {
      opened = this.openFs(event); // ADR-0245：多鑰解封（我的 EK→IK）＋順帶學對方 EK；FS 未啟用時＝裸解
    } catch {
      this.noteUndecryptable(event); // ADR-0316 記一筆；ADR-0325 留著等 EK 回來再試
      return;
    }
    const { sender, rumor } = opened;

    // 以 **rumor.id** 去重（ADR-0107），不是外層 wrap id：給對方的那份與自封副本是兩顆
    // 不同的 wrap，但內層 rumor 相同。發送裝置送出時已把 rumor.id 記進 seenMsg，
    // 自己的自封副本回流時便在此自然丟棄——無需特例。
    // （同一顆外層事件的跨中繼重複，已由 onEvent 的 seenEvt 擋掉。）
    if (this.seenMsg.has(rumor.id)) return;
    this.seenMsg.add(rumor.id);

    /** 自封副本：這是**我自己**發出的訊息，經中繼回到我的另一台裝置（ADR-0107）。 */
    const selfCopy = sender === this.self.pubkey;
    if (!selfCopy && this.isBlocked(sender)) return;

    // 群組路由僅限「群訊/群控」——群組**回條**也帶 `g` tag（ADR-0095），必須落到下方回條處理，
    // 不能被這裡吞掉（否則發訊者永遠收不到群組送達/已讀）。
    const groupId = groupTarget(rumor);
    if (groupId && (rumor.kind === KIND.CHAT || rumor.kind === KIND.GROUP_CONTROL)) {
      this.receiveGroup(sender, rumor, groupId);
      return;
    }

    // emoji blob 請求／分塊（ADR-0223 backfill）：控制訊息、無對話目標——先處理，避免走下方
    // ensureKnown 而把「純索圖／收圖」誤生成訊息請求。回應/收取皆只對已知聯絡人。
    if (rumor.kind === KIND.ASSET_REQUEST) {
      this.sendAssetBlob(sender, rumor);
      return;
    }
    if (rumor.kind === KIND.ASSET_CHUNK) {
      const chunk = parseAssetChunk(rumor);
      if (chunk) this.receiveAssetChunk(sender, chunk);
      return;
    }

    // 自封副本的「對話」是**收件人**（rumor 內層 `to` tag），不是寄件人（寄件人就是我自己）。
    // 絕不可 ensureContact(自己)——那會在聯絡人清單裡生出一個「我」。
    //
    // `convo` 可能為 null：回應／收回／回條以 `e` tag 指定目標訊息，與對話無關，故不帶 `to`。
    // 它們必須在下方**先**處理完；只有真正要建立訊息的分支（檔案/文字）才強制要有 convo。
    const convo = selfCopy ? selfCopyTarget(rumor) : sender;
    // 自封副本＝**我**發給某人的訊息回到我的另一台裝置 → 那個人是我主動聯絡的 → 真聯絡人。
    // 別人發來的 → 走 `ensureKnown()`：不認識就進「訊息請求」，不是聯絡人清單（ADR-0121）。
    if (convo) {
      if (selfCopy) this.ensureContact(convo);
      else this.ensureKnown(convo);
    }
    if (!selfCopy) this.learnRelayHint(sender, rumor);

    if (rumor.kind === KIND.REACTION) {
      const target = reactionTarget(rumor);
      if (!target) return;
      // 自封副本＝我自己按的回應（在另一台裝置上按的）→ mine。
      this.storage.addReaction({ id: rumor.id, messageId: target, emoji: rumor.content, mine: selfCopy });
      this.handlers?.onReaction?.(target, rumor.content, selfCopy);
      return;
    }

    if (rumor.kind === KIND.DELETE) {
      const target = deletionTarget(rumor);
      if (!target) return;
      // 擁有者驗證（ADR-0233）：只有原寄件人能收回；無痕旗標（ADR-0234）一併傳遞。
      this.applyDeletion(target, sender, deletionTraceless(rumor));
      return;
    }

    // 共享行程（ADR-0263）：權威與新舊判定在 core，這裡只負責歸屬（1:1 的對話對象）。
    const calEvent = calendarEventOf(rumor);
    if (calEvent) {
      // 自封副本＝我在另一台裝置建的 → 對話對象是 rumor 的 `to`；否則就是寄件人。
      const to = rumor.tags.find((t) => t[0] === "to")?.[1];
      this.applyCalendar(calEvent, calEvent.groupId ? undefined : (selfCopy ? to : sender));
      // 送達回條（ADR-0264 §9 補送）：**沿用既有的 RECEIPT kind**，零新協定面。主揪據此
      // 知道誰已經拿到，才有辦法只補送給沒拿到的人（否則每次上線都得盲送給全體）。
      if (!selfCopy) {
        this.publishReliable(
          wrapReceipt("delivered", this.sk, calEvent.organizer, calEvent.id, {
            ...(calEvent.groupId ? { groupId: calEvent.groupId } : {}),
          }),
        );
      }
      return;
    }
    const rsvp = calendarRsvpOf(rumor);
    if (rsvp) {
      this.storage.setCalendarRsvp(rsvp.eventId, rsvp.by, rsvp.status, rsvp.updatedAt);
      this.handlers?.onCalendar?.(this.storage.loadCalendar());
      return;
    }

    const receipt = receiptOf(rumor);
    if (receipt) {
      // 行程的送達回條（ADR-0264 §9）：目標 id 命中我主揪的行程 → 記下這個人已拿到。
      // 放在訊息回條之前判斷——訊息與行程的 id 空間都是 rumor.id，命中行程就不是訊息。
      const mine = this.storage.loadCalendar().find((e) => e.id === receipt.messageId);
      if (mine && mine.organizer === this.self.pubkey) {
        this.storage.setCalendarDelivered(receipt.messageId, sender, rumor.created_at);
        this.handlers?.onCalendar?.(this.storage.loadCalendar());
        return;
      }
      // ADR-0058：標記自己訊息的送達/已讀；帶 groupId 者為群組回條（ADR-0095）。
      this.applyReceipt(sender, receipt.messageId, receipt.type, receipt.groupId);
      return;
    }

    const profile = parseProfile(rumor);
    if (profile) {
      // ADR-0245／0306 D3.3c：對方簽章個人檔的 FS 能力宣告（不可偽造）分四種處置。
      // 舊碼只做 `=== FS_CAPABILITY` 的精確比對，於是「明示退場」與「宣告了更新的機制」
      // 都掉進「沒有 FS」那一格——前者永遠解不掉釘選、後者被誤報為降級（ADR-0302 §2）。
      switch (readFsCapability(profile.fs)) {
        case "fs":
          this.pinFs(sender, profile.fs as string);
          break;
        case "retired":
          this.unpinFs(sender);
          break;
        case "unknown":
          this.markFsUnsupported(sender, profile.fs as string);
          break;
        case "absent":
          break; // 沒有宣告＝今天絕大多數聯絡人，行為不變
      }
      // ADR-0061：以對方自選暱稱更新顯示名稱（僅在變動時）。
      // **請求區的人也算**（ADR-0121）：否則請求清單只看得到 `npub1abc…`，使用者無從判斷；
      // 而且 `acceptRequest()` 會把那個陳舊的縮寫帶進聯絡人。
      const known =
        this.contacts.find((c) => c.pubkey === sender) ?? this.requests.find((r) => r.pubkey === sender);
      if (known) {
        let changed = false;
        if (profile.name && profile.name !== known.name) {
          this.storage.updateContactName(sender, profile.name);
          changed = true;
        }
        // ADR-0154：對方廣播的頭像。""＝移除記號 → 清掉；缺席＝無變更（不清不改）。
        const incoming = profile.avatar === "" ? undefined : profile.avatar;
        if (profile.avatar !== undefined && incoming !== known.avatar) {
          this.storage.updateContactAvatar(sender, incoming);
          changed = true;
        }
        // ADR-0158：對方廣播的企業頭銜（同 avatar 語意）。
        const incomingTitle = profile.title === "" ? undefined : profile.title;
        if (profile.title !== undefined && incomingTitle !== known.title) {
          this.storage.updateContactTitle(sender, incomingTitle);
          changed = true;
        }
        if (changed) {
          this.contacts = this.storage.loadContacts();
          this.requests = this.storage.loadRequests();
          this.emitContacts();
          this.emitRequests();
        }
      }
      // 尚未送過自己的個人檔給對方（例如對方單向加我）→ 回送一次，讓對方也學到我的暱稱。
      // **但只回給真正的聯絡人**（ADR-0121）：對還在請求區的陌生人回送，等於向他確認
      // 「這把金鑰是活的、有人在線上」——那是垃圾訊息發送者最想要的回饋。
      if (this.isContact(sender) && !this.profileSentTo.has(sender)) this.sendProfileTo(sender);
      return;
    }

    const orgJoin = parseOrgJoin(rumor);
    if (orgJoin) {
      // ADR-0156：入職請求——只有企業主身分、且權杖相符才處理（自動核准）。
      this.handleOrgJoin(sender, orgJoin);
      return;
    }

    // 以下分支要建立訊息 → 必須知道歸屬哪個對話。
    // 自封副本卻無 `to` 標記＝舊格式或損壞，無從歸檔（ADR-0107）。
    if (!convo) return;

    const fileMeta = parseFileMeta(rumor);
    if (fileMeta) {
      // 儲存槽存放（ADR-0161／審查修正）：改由 P2P file-begin 幀直接攜帶 `origin`，
      // 不再走 relay metadata——舊格式若殘留帶 slot 的 metadata 一律忽略、不建訊息。
      if (fileMeta.slot !== undefined) return;
      // 檔案 metadata（ADR-0093）：讓收件人**所有裝置**都知道有檔案；位元組另走 P2P。
      // 以 tid 去重（位元組可能已先到並建了訊息）；仍回送已送達回條讓 sender 有投遞可見度（G3）。
      // 自封副本 → 我的另一台裝置：看得到 metadata，但**沒有位元組、也沒有縮圖**
      //（位元組只走 P2P 到對方；縮圖是本機產物）——ADR-0093/0107 的刻意取捨。
      if (!this.fileMsgByTid.has(fileMeta.tid)) {
        this.ensureFileMessage(convo, fileMeta, {
          msgId: rumor.id,
          outgoing: selfCopy,
          sent: 0,
          at: msgTime(rumor), // ADR-0108
          ...(selfCopy ? { status: "sent" as const } : {}),
        });
        if (selfCopy) this.applyPendingReceipts(rumor.id);
        this.applyPendingDeletes(rumor.id); // 收回早於檔案訊息抵達（ADR-0233）
        if (!selfCopy) this.bumpUnread(convo, msgTime(rumor)); // O(1)（ADR-0110）
      }
      if (!selfCopy) this.publishReliable(wrapReceipt("delivered", this.sk, sender, rumor.id));
      return;
    }

    const expirySec = messageExpiry(rumor);
    const expiresAt = expirySec !== undefined ? expirySec * 1000 : undefined;
    const replyTo = threadRoot(rumor); // 對話串回覆（ADR-0051）
    const extra = {
      ...(expiresAt !== undefined ? { expiresAt } : {}),
      ...(replyTo !== undefined ? { replyTo } : {}),
      ...(alsoMain(rumor) ? { alsoMain: true } : {}), // 同傳主對話旗標（ADR-0232）
    };
    // 自封副本＝我在另一台裝置發的訊息 → outgoing，狀態 `sent`（它確實已進中繼）。
    // 之後對方的回條本來就定址給我 → **我的每一台裝置都收得到** → 狀態自動收斂為送達/已讀。
    const status = selfCopy ? ("sent" as const) : undefined;
    const message = {
      id: rumor.id,
      contact: convo,
      outgoing: selfCopy,
      text: rumor.content,
      at: msgTime(rumor), // ADR-0108：送出時間，非下載時間
      ...(status ? { status } : {}),
      ...extra,
    };
    if (!selfCopy) this.trackExpectedRefs(rumor.content); // ADR-0223 P2b：據此接受寄件者主動推播的 blob。
    this.storage.appendMessage(message);
    if (expiresAt !== undefined) this.armScrub(expiresAt); // ADR-0408
    this.handlers?.onMessage(convo, {
      id: rumor.id,
      outgoing: selfCopy,
      text: rumor.content,
      at: message.at,
      ...(status ? { status } : {}),
      ...extra,
    });
    this.applyPendingDeletes(rumor.id); // 收回早於訊息抵達（ADR-0233）：落地後驗證補套用
    if (!selfCopy) this.bumpUnread(convo, message.at); // 未讀 +1（O(1)，ADR-0110）
    if (selfCopy) {
      this.applyPendingReceipts(rumor.id); // 回條若比自封副本先到，在此補套用（ADR-0107）
      return; // 不對自己回送已送達回條
    }
    this.publishReliable(wrapReceipt("delivered", this.sk, sender, rumor.id)); // ADR-0058 Tier 2：已送達回條
  }

  /**
   * 暫存一筆「早到的回條」（ADR-0107）：目標訊息尚未抵達本機（自封副本還在路上）。
   * 有界（Map 保序 → 逐出最舊）：對永不抵達的目標（例如超過 7 天 TTL、或惡意灌入）不無限成長。
   */
  private deferReceipt(messageId: string, from: PubkeyHex, type: ReceiptType, groupId?: string): void {
    const queue = this.pendingReceipts.get(messageId) ?? [];
    queue.push({ from, type, ...(groupId ? { groupId } : {}) });
    this.pendingReceipts.set(messageId, queue);
    while (this.pendingReceipts.size > 1024) {
      const oldest = this.pendingReceipts.keys().next().value;
      if (oldest === undefined) break;
      this.pendingReceipts.delete(oldest);
    }
  }

  /**
   * 套用收回（NIP-09，ADR-0233）：**只接受原寄件人收回自己的訊息**。
   * 未驗證前任何人可指向任意 id——1:1 對端能讓你自己的訊息「被收回」、群組任何成員能刪
   * 任何人的訊息（UI 只擋按鈕，協定層曾無檢查）。作者判定：自己送的（outgoing）＝自己；
   * 群訊看 `sender`；1:1 進訊＝對話對象（`contact`）。
   * 目標尚未抵達（中繼回放順序亂）→ 暫存於等待區，訊息落地時驗證後補套用（比照 pendingReceipts）。
   */
  private applyDeletion(target: string, from: PubkeyHex, traceless?: boolean): void {
    const m = this.storage.findMessage(target);
    if (!m) {
      const queue = this.pendingDeletes.get(target) ?? [];
      if (!queue.some((q) => q.from === from)) queue.push({ from, ...(traceless ? { traceless: true } : {}) });
      this.pendingDeletes.set(target, queue);
      while (this.pendingDeletes.size > 1024) {
        const oldest = this.pendingDeletes.keys().next().value;
        if (oldest === undefined) break;
        this.pendingDeletes.delete(oldest);
      }
      return;
    }
    const author = m.outgoing ? this.self.pubkey : (m.sender ?? m.contact);
    if (author !== from) return; // 非原寄件人 → 拒收，不標記
    if (traceless) this.storage.markPurged(target); // 無痕（ADR-0234）：整行移除不留佔位
    else this.storage.markDeleted(target);
    this.handlers?.onUnsend?.(target, traceless);
  }

  /** 訊息落地後補套用等待中的收回（驗證同 {@link applyDeletion}）。 */
  private applyPendingDeletes(messageId: string): void {
    const queue = this.pendingDeletes.get(messageId);
    if (!queue) return;
    this.pendingDeletes.delete(messageId);
    for (const q of queue) this.applyDeletion(messageId, q.from, q.traceless);
  }

  /**
   * 緩存一則指向未知群組的訊息（ADR-0131）——群組實例化後由 {@link drainPendingGroup} 重放。
   *
   * 有界（每群 64、總群 32，FIFO 逐出）＋以 rumor.id 去重（跨中繼重複不重複緩存，避免重放時
   * `bumpUnread` 重複計數）。惡意假 `g` tag 只會佔一小段有界記憶體後被逐出，**從不重放、從不入庫**。
   */
  private deferGroupMsg(groupId: string, sender: PubkeyHex, rumor: Rumor): void {
    const queue = this.pendingGroupMsgs.get(groupId) ?? [];
    if (queue.some((m) => m.rumor.id === rumor.id)) return; // 去重
    queue.push({ sender, rumor });
    while (queue.length > MAX_PENDING_PER_GROUP) queue.shift();
    this.pendingGroupMsgs.set(groupId, queue);
    while (this.pendingGroupMsgs.size > MAX_PENDING_GROUPS) {
      const oldest = this.pendingGroupMsgs.keys().next().value;
      if (oldest === undefined) break;
      this.pendingGroupMsgs.delete(oldest);
    }
  }

  /**
   * 緩存一封被閘門擋下的入群邀請（ADR-0317）——邀請者被接受為聯絡人後由
   * {@link drainHeldInvites} 重放。
   *
   * 有界（每人 8、總人數 32，FIFO 逐出），形狀比照 ADR-0131 的 `pendingGroupMsgs`：
   * 惡意灌爆只會佔一小段有界記憶體後被逐出，**從不重放、從不入庫**。
   * ⚠ **只在記憶體**：重啟後未處理的邀請消失，需邀請者重邀（ADR-0317 已知限制）。
   */
  private holdGroupInvite(from: PubkeyHex, control: GroupControl): void {
    const queue = this.heldInvites.get(from) ?? [];
    if (queue.some((c) => c.id === control.id)) return; // 同一個群不重複緩存
    queue.push(control);
    while (queue.length > MAX_HELD_INVITES_PER_PEER) queue.shift();
    this.heldInvites.set(from, queue);
    while (this.heldInvites.size > MAX_PENDING_GROUPS) {
      const oldest = this.heldInvites.keys().next().value;
      if (oldest === undefined) break;
      this.heldInvites.delete(oldest);
    }
  }

  /** 接受某人為聯絡人後（ADR-0317）：重放他被擋下的入群邀請。 */
  private drainHeldInvites(from: PubkeyHex): void {
    const queue = this.heldInvites.get(from);
    if (!queue) return;
    this.heldInvites.delete(from); // 先刪，避免重放時又被閘門擋回來緩存
    for (const control of queue) this.applyControl(from, control);
  }

  /** 群組實例化後（ADR-0131）：把早到、緩存的群訊依送出時間重放；先刪緩存避免重放時又 defer 回去。 */
  private drainPendingGroup(groupId: string): void {
    const queue = this.pendingGroupMsgs.get(groupId);
    if (!queue) return;
    this.pendingGroupMsgs.delete(groupId);
    for (const m of [...queue].sort((a, b) => msgTime(a.rumor) - msgTime(b.rumor))) {
      this.receiveGroup(m.sender, m.rumor, groupId);
    }
  }

  /** 重放先前暫存的「早到回條」（ADR-0107）：自封副本抵達後，才有訊息可標。 */
  private applyPendingReceipts(messageId: string): void {
    const queue = this.pendingReceipts.get(messageId);
    if (!queue) return;
    this.pendingReceipts.delete(messageId); // 先刪再放，避免重放時又被 defer 回去
    for (const r of queue) this.applyReceipt(r.from, messageId, r.type, r.groupId);
  }

  /** 處理帶 `g` tag 的群組訊息/控制。訊息識別用 rumor.id（跨成員一致，ADR-0095）。 */
  private receiveGroup(sender: PubkeyHex, rumor: Rumor, groupId: string): void {
    this.learnRelayHint(sender, rumor); // 僅更新既有聯絡人；陌生成員不會被灌入（ADR-0036）
    if (rumor.kind === KIND.GROUP_CONTROL) {
      const control = parseGroupControl(rumor);
      if (control) this.applyControl(sender, control);
      return;
    }
    if (rumor.kind !== KIND.CHAT) return;
    if (this.isBlocked(sender)) return;
    const g = this.groups.find((gr) => gr.id === groupId);
    if (!g) {
      // 🔴 未知群組（尚未被加入）→ **緩存**，待 group-create/snapshot 實例化後重放（ADR-0131）。
      // NIP-59 jitter 讓群訊可能比 group-create **先到**——舊版直接丟棄＝一被加進群就漏掉開頭幾則。
      this.deferGroupMsg(groupId, sender, rumor);
      return;
    }
    if (!canPostToGroup(g, sender)) return; // 非成員/公告群非管理者不得發訊（ADR-0049）
    // 群組檔案（ADR-0124）：kind CHAT ＋ `g` tag ＋ `file` tag。位元組另走 P2P；
    // 這則 metadata 只是讓每位成員（的每一台裝置）都知道「有這個檔案」——與 1:1 同一套。
    const fileMeta = parseFileMeta(rumor);
    if (fileMeta) {
      const selfCopyFile = sender === this.self.pubkey;
      this.ensureFileMessage(groupId, fileMeta, {
        msgId: rumor.id,
        outgoing: selfCopyFile,
        sent: 0,
        at: msgTime(rumor), // ADR-0108：送出時間，非下載時間
        sender,
        ...(selfCopyFile ? { status: "sent" as const } : {}),
      });
      this.applyPendingDeletes(rumor.id); // 收回早於群組檔案訊息抵達（ADR-0233，審查修正）
      return;
    }

    const expirySec = messageExpiry(rumor);
    const expiresAt = expirySec !== undefined ? expirySec * 1000 : undefined;
    const mine = isMentioned(rumor, this.self.pubkey); // @提及我（ADR-0050）
    const replyTo = threadRoot(rumor); // 對話串回覆（ADR-0051）
    const extra = {
      sender,
      ...(expiresAt !== undefined ? { expiresAt } : {}),
      ...(mine ? { mentionsMe: true } : {}),
      ...(replyTo !== undefined ? { replyTo } : {}),
      ...(alsoMain(rumor) ? { alsoMain: true } : {}), // 同傳主對話旗標（ADR-0232）
    };
    // 群訊識別用**內層 rumor.id**（跨成員一致、openWrap 已驗雜湊）；外層 wrap id 每人不同，
    // 拿來當 id 會讓回條/引用對不回發訊者（ADR-0095 修正；`eventId` 僅用於 wrap 去重）。
    const id = rumor.id;
    // 自封副本＝我在另一台裝置發的群訊（ADR-0107）：群訊原本只扇出給**其他**成員，
    // 於是自己的另一台裝置看不到自己發的群訊。標為 outgoing/`sent`，且不對自己回條。
    const selfCopy = sender === this.self.pubkey;
    const status = selfCopy ? ("sent" as const) : undefined;
    const body = {
      id,
      outgoing: selfCopy,
      text: rumor.content,
      at: msgTime(rumor), // ADR-0108：送出時間，非下載時間
      ...(status ? { status } : {}),
      ...extra,
    };
    if (!selfCopy) this.trackExpectedRefs(rumor.content); // ADR-0223 P2b：接受寄件者推播的 blob。
    this.storage.appendMessage({ ...body, contact: groupId });
    if (expiresAt !== undefined) this.armScrub(expiresAt); // ADR-0408
    this.handlers?.onMessage(groupId, body);
    this.applyPendingDeletes(id); // 收回早於群訊抵達（ADR-0233）：落地後驗證補套用
    if (!selfCopy) this.bumpUnread(groupId, body.at); // 未讀 +1（O(1)，ADR-0110）
    if (selfCopy) {
      this.applyPendingReceipts(id); // 其他成員的回條可能比自封副本先到
      return;
    }
    // 分級送達回條（ADR-0095）：小群（≤GROUP_RECEIPT_COUNT_MAX）才回；大群完全不記（零額外流量）。
    if (groupReceiptMode(g.members.length) !== "off") {
      this.publishReliable(wrapReceipt("delivered", this.sk, sender, id, { groupId }));
    }
  }

  private applyControl(from: PubkeyHex, control: GroupControl): void {
    const exists = this.groups.some((g) => g.id === control.id);
    if ((control.type === "group-create" || control.type === "group-snapshot") && !exists) {
      // 授權/同意檢查：封鎖者不得拉你入群；你不在名單就不加入。
      // 快照對白紙裝置＝實例化（ADR-0068 換機自癒），守門同 create。
      if (this.isBlocked(from)) return;
      if (!control.members.includes(this.self.pubkey)) return;
      // ADR-0317：入群邀請的同意閘門。過去這裡沒有聯絡人檢查——同一個陌生人走 DM 進不來
      // （ADR-0121 請求區），走群組卻長驅直入。擋下**不是丟掉**：緩存 ＋ 邀請者進請求區，
      // 使用者接受他時邀請就會生效（見 acceptRequest）。
      if (!this.isContact(from) && !this.groupInviteFromAnyone()) {
        this.holdGroupInvite(from, control);
        this.ensureKnown(from); // 他就是「一個想聯繫你的陌生人」——沿用既有那塊 UI
        this.handlers?.onGroupInviteHeld?.(from, control.name);
        return;
      }
      // 管理者強制為驗證後的寄件人（不信任 payload 的 admin 欄位）；
      // 不自動把其他成員塞進個人聯絡人（避免被強行灌入聯絡人清單）。
      // ADR-0242：實例化群組打時間戳——重新被邀入時 at 較新 → 蓋過舊的離群墓碑（復活）。
      this.storage.saveGroup(this.stampAt({ id: control.id, name: control.name, admin: from, members: control.members }));
      this.groups = this.storage.loadGroups();
      this.emitGroups();
      this.drainPendingGroup(control.id); // ADR-0131：重放在 group-create 之前先到的群訊
      return;
    }
    if (control.type === "group-create") return; // 已存在：不重複建立（對帳走快照）
    const g = this.groups.find((gr) => gr.id === control.id);
    if (!g) return;
    const updated = applyGroupControl(g, control, from);
    if (!updated.members.includes(this.self.pubkey)) this.storage.removeGroup(g.id);
    else this.storage.saveGroup(updated);
    this.groups = this.storage.loadGroups();
    this.emitGroups();
  }

  private emitGroups(): void {
    this.handlers?.onGroups?.(this.groups.map((g) => ({ ...g, members: [...g.members] })));
  }

  private isBlocked(pubkey: PubkeyHex): boolean {
    return this.blocked.some((b) => b.pubkey === pubkey);
  }

  /** 從解密後的 rumor 學習寄件人的 relay hint（ADR-0035）；變動時更新並重掛訂閱。 */
  private learnRelayHint(sender: PubkeyHex, rumor: Rumor): void {
    const url = normalizeRelayUrl(relayHintOf(rumor));
    if (url === undefined) return; // 無 hint 或非法：不動現有值
    // 與自己 home 相同時存為「無 hint」（路由等價）。
    const next = url !== this.homeUrl ? url : undefined;
    // **請求區的人也要學 hint**（ADR-0121）：他們是「還沒接受的陌生人」，但你一旦按下接受，
    // 回信就得直達他所在的中繼。這個 hint 只在 rumor（已解密的內層）裡，錯過就沒有第二次。
    const known = this.contacts.find((c) => c.pubkey === sender) ?? this.requests.find((r) => r.pubkey === sender);
    if (!known || known.relayUrl === next) return;
    this.storage.updateContactRelay(sender, next);
    this.contacts = this.storage.loadContacts();
    this.requests = this.storage.loadRequests();
    this.resubscribe();
  }

  private isContact(pubkey: PubkeyHex): boolean {
    return this.contacts.some((c) => c.pubkey === pubkey);
  }

  /**
   * 有人從外部聯絡我（訊息、傳檔）——**不認識就進「訊息請求」，不是聯絡人清單**（ADR-0121）。
   *
   * 過去這裡直接 `ensureContact()`：任何知道你 npub 的人傳一則訊息，就**自動成為你的聯絡人**
   * ——會跳通知、能 nudge 你（震動）、能看到你的上線狀態。沒有任何確認步驟，因為
   * 「好友請求」這個概念在專案裡根本不存在。
   *
   * 現在他停在請求區：**不跳通知、不能 nudge、不訂閱他的上線狀態、不回送我的個人檔**。
   * 訊息照收（Nostr 上擋不掉——中繼一定會轉發指名你的 1059），但由你決定要不要理他。
   */
  private ensureKnown(pubkey: PubkeyHex): void {
    if (this.isBlocked(pubkey) || this.isContact(pubkey)) return;
    if (this.requests.some((r) => r.pubkey === pubkey)) return;
    this.storage.addRequest({ pubkey, name: shortNpub(npubEncode(pubkey)) });
    this.requests = this.storage.loadRequests();
    void this.enrichFromPublic(pubkey); // ADR-0382 §6：第三方來信沒有帶內提示，回信要靠他公開的收件中繼
    // 防洪（ADR-0127）：超過上限 → FIFO 逐出最舊的請求，連同其訊息與封存一起清
    //（走 declineRequest 的同一條清理路徑）。否則陌生人可用大量 pubkey 把請求區與儲存撐爆。
    while (this.requests.length > MAX_REQUESTS) {
      const oldest = this.requests[0];
      if (!oldest) break;
      this.storage.removeRequest(oldest.pubkey);
      this.storage.removeContact(oldest.pubkey); // 清訊息／封存
      this.requests = this.storage.loadRequests();
    }
    this.emitRequests();
  }

  /** 接受訊息請求（ADR-0121）：請求 → 聯絡人。此後才會通知、才收得到 nudge、才看得到上線狀態。 */
  acceptRequest(pubkey: PubkeyHex): void {
    const req = this.requests.find((r) => r.pubkey === pubkey);
    if (!req || this.isBlocked(pubkey)) return;
    this.storage.removeRequest(pubkey);
    // 把請求期間學到的 relay hint（ADR-0035）一起帶過來——否則回信只會走 home relay。
    this.storage.addContact(this.stampAt({ pubkey, name: req.name, ...(req.relayUrl ? { relayUrl: req.relayUrl } : {}) }));
    this.requests = this.storage.loadRequests();
    this.contacts = this.storage.loadContacts();
    this.resubscribe(); // 現在才訂閱他的上線心跳
    this.recountUnread(pubkey); // 接受後未讀才算數（請求期間刻意不點亮徽章）
    this.drainHeldInvites(pubkey); // ADR-0317：你接受的人就能拉你進群——重放他被擋下的邀請
    this.emitRequests();
    this.emitContacts();
    // ADR-0382 §6：請求建立時查不到收件中繼的（第三方之後才設好），接受時再查一次——接下來就要回信了
    if (!req.relayUrl) void this.enrichFromPublic(pubkey);
    this.sendProfileTo(pubkey); // ADR-0061：接受了才把自己的暱稱給他
  }

  /** 刪除訊息請求（ADR-0121）：連同他傳來的訊息一起清掉。不封鎖——他還能再傳一次。 */
  declineRequest(pubkey: PubkeyHex): void {
    this.storage.removeRequest(pubkey);
    this.storage.removeContact(pubkey); // 不是聯絡人 → 這裡的作用是**清掉他的訊息與封存**
    this.requests = this.storage.loadRequests();
    this.emitRequests();
  }

  /** 全部刪除訊息請求（ADR-0127 防洪）：被灌爆時一次清空，連同所有訊息／封存。不封鎖。 */
  clearRequests(): void {
    for (const r of this.requests) {
      this.storage.removeRequest(r.pubkey);
      this.storage.removeContact(r.pubkey);
    }
    this.requests = this.storage.loadRequests();
    this.emitRequests();
  }

  private emitRequests(): void {
    this.handlers?.onRequests?.(this.requests.map((r) => ({ pubkey: r.pubkey, name: r.name })));
  }

  private ensureContact(pubkey: PubkeyHex): void {
    if (this.isBlocked(pubkey)) return;
    if (this.contacts.some((c) => c.pubkey === pubkey)) return;
    const contact = this.stampAt({ pubkey, name: shortNpub(npubEncode(pubkey)) });
    this.storage.addContact(contact);
    this.contacts = this.storage.loadContacts();
    this.resubscribe();
    this.emitContacts();
  }

  /** 以 `npub…` 或 `npub…@wss://…`（亦可空白分隔）新增聯絡人；hint 供多中繼路由。 */
  addContact(input: string, relayUrl?: string): void {
    // ADR-0281：切分規則共用 core 的 `parseContactInput`——先前這裡內嵌一份，行動端 QR 掃描
    // 另寫一份「只認裸 npub」的檢查，導致掃桌面 QR（`npub@wss://…`）被打回。
    const { npub: rawNpub, hint: inlineHint, name: selfReported } = parseContactInput(input);
    const pubkey = npubDecode(rawNpub);
    // 自我防呆（ADR-0055）：不得加自己作用中身分（跨身分連結風險；App 層另擋其他自身身分）。
    if (pubkey === this.self.pubkey || this.isBlocked(pubkey) || this.contacts.some((c) => c.pubkey === pubkey)) return;
    const hint = normalizeRelayUrl(relayUrl ?? inlineHint);
    // 對方已在請求區（他先加了我）：手動貼 npub 加他＝接受。否則會另建一個 `npub1abc…` 佔位的聯絡人、
    // 請求留著不清，而對方這次已送過個人檔、不會再送——名字要等他重開才補得回來（2026-10-30 實機）。
    if (this.requests.some((r) => r.pubkey === pubkey)) {
      this.acceptRequest(pubkey);
      if (hint && hint !== this.homeUrl) {
        this.storage.updateContactRelay(pubkey, hint);
        this.contacts = this.storage.loadContacts();
      }
      return;
    }
    this.storage.addContact(
      this.stampAt({
        pubkey,
        // ADR-0284：QR 帶來的自報名稱優先於 `npub1abc…` 佔位。對方接受後回送的個人檔
        // 仍會覆寫它（ADR-0061 的既有路徑），所以這只是「接受之前」的更好預設值。
        name: selfReported || shortNpub(rawNpub),
        ...(hint && hint !== this.homeUrl ? { relayUrl: hint } : {}),
      }),
    );
    this.contacts = this.storage.loadContacts();
    this.resubscribe();
    this.emitContacts();
    this.sendProfileTo(pubkey); // ADR-0061：加好友時把自己的顯示名稱送給對方
    if (!hint) void this.enrichFromPublic(pubkey); // ADR-0382 §6：裸 npub → 查他公開的名稱與收件中繼
  }

  removeContact(pubkey: PubkeyHex): void {
    this.tombstone("contacts", pubkey); // ADR-0242：使用者刪除 → 跨裝置傳播（修刪除復活）
    this.storage.removeContact(pubkey);
    this.statuses.delete(pubkey); // 釋放狀態快取，避免殘留
    this.contacts = this.storage.loadContacts();
    this.resubscribe();
    this.emitContacts();
  }

  /**
   * 設定/清除聯絡人本地暱稱（ADR-0148）：只寫本機儲存並重發聯絡人清單——**不廣播、不送對方/中繼站**。
   * 空字串或 undefined＝清除，退回廣播名。
   */
  setContactAlias(pubkey: PubkeyHex, alias: string | undefined): void {
    this.storage.setContactAlias(pubkey, alias, Date.now()); // ADR-0242 階段②：帶編輯時間供跨裝置 LWW
    this.contacts = this.storage.loadContacts();
    this.emitContacts();
  }

  /**
   * 設定/清除依聯絡人通知音效（ADR-0149）：只寫本機儲存並重發聯絡人清單——**不廣播、不送對方/中繼站**。
   * 空/undefined＝清除，播放退回全域預設。
   */
  setContactNotifySound(pubkey: PubkeyHex, soundId: string | undefined): void {
    this.storage.setContactNotifySound(pubkey, soundId, Date.now()); // ADR-0242 階段②
    this.contacts = this.storage.loadContacts();
    this.emitContacts();
  }

  /** 每對話靜音（ADR-0217/0242 階段③）：寫進跨裝置同步設定（逐鍵 LWW），隨快照傳到其他裝置。 */
  setConvoMuted(convoId: string, muted: boolean): void {
    const prefs = this.storage.loadSyncedPrefs();
    this.storage.saveSyncedPrefs({ ...prefs, [MUTE_PREFIX + convoId]: { v: muted ? "1" : "", at: Date.now() } });
    this.emitMutes();
  }

  /** 入群邀請閘門（ADR-0317）：`true`（**預設**）＝任何人可把我加進群組；`false`＝只有聯絡人。 */
  groupInviteFromAnyone(): boolean {
    return this.storage.loadSyncedPrefs()[GROUP_INVITE_PREF]?.v !== "contacts";
  }

  /** 設定入群邀請閘門（ADR-0317）：寫進跨裝置同步設定——身分層級的隱私決定，不該只在一台生效。 */
  setGroupInviteFromAnyone(anyone: boolean): void {
    const prefs = this.storage.loadSyncedPrefs();
    this.storage.saveSyncedPrefs({ ...prefs, [GROUP_INVITE_PREF]: { v: anyone ? "" : "contacts", at: Date.now() } });
  }

  /** 目前靜音的對話集合（ADR-0242 階段③）。 */
  mutedConvos(): string[] {
    return mutedConvosOf(this.storage.loadSyncedPrefs()); // 與背景收件共用（ADR-0415）
  }

  /**
   * 一次性遷移（ADR-0242 階段③）：把本機既有的每對話靜音（舊版存 desktop groupPrefs）種進同步設定，
   * **僅在該鍵尚不存在時**——避免蓋掉其他裝置已同步的「解除靜音」（v 空的鍵仍算存在、不再種）。
   */
  seedMutesIfAbsent(convoIds: string[]): void {
    const prefs = this.storage.loadSyncedPrefs();
    const next = { ...prefs };
    let changed = false;
    for (const id of convoIds) {
      const key = MUTE_PREFIX + id;
      if (!(key in prefs)) {
        next[key] = { v: "1", at: Date.now() };
        changed = true;
      }
    }
    if (changed) {
      this.storage.saveSyncedPrefs(next);
      this.emitMutes();
    }
  }

  private emitMutes(): void {
    this.handlers?.onMutes?.(this.mutedConvos());
  }

  /**
   * 設定/移除自己的廣播頭像（ADR-0154）：落地本機 → 比照改名（ADR-0144）清掉「已送過」
   * 記號全量重播。移除持久化為 `""`（繼續廣播移除記號，晚上線的聯絡人也會清掉舊圖）。
   * 格式不合（非白名單 data URI 或超長）回 false 不套用——縮圖產生端壞掉時的最後防線。
   */
  setSelfAvatar(avatar: string | undefined): boolean {
    const next = avatar || ""; // undefined/"" 統一為移除記號
    if (next !== "" && !validAvatarDataUri(next)) return false;
    if (next === this.myAvatar) return true; // 無變更不重播
    this.myAvatar = next;
    this.storage.saveSelfAvatar(next);
    this.profileSentTo.clear();
    this.broadcastProfile();
    return true;
  }

  /** 自己目前的廣播頭像（ADR-0154）；未設定或已移除回 undefined。 */
  selfAvatar(): string | undefined {
    return this.myAvatar || undefined;
  }

  /**
   * 設定/移除自己的企業頭銜（ADR-0158）：清洗（收斂空白/截斷 24 字）→ 落地 →
   * 比照改名清 profileSentTo 全量重播。空/undefined＝移除（持久化 "" 持續廣播移除記號）。
   */
  setSelfTitle(title: string | undefined): void {
    const next = title ? sanitizeTitle(title) : "";
    if (next === this.myTitle) return; // 無變更不重播
    this.myTitle = next;
    this.storage.saveSelfTitle(next);
    this.profileSentTo.clear();
    this.broadcastProfile();
  }

  /** 自己目前的企業頭銜（ADR-0158）；未設定或已移除回 undefined。 */
  selfTitle(): string | undefined {
    return this.myTitle || undefined;
  }

  blockContact(pubkey: PubkeyHex): void {
    const existing =
      this.contacts.find((c) => c.pubkey === pubkey) ?? this.requests.find((r) => r.pubkey === pubkey);
    const name = existing?.name ?? shortNpub(npubEncode(pubkey));
    // ADR-0242：封鎖＝兩個 OR-Set 操作——封鎖元素帶時間、並對聯絡人寫墓碑（他離開聯絡人集合）。
    this.tombstone("contacts", pubkey);
    this.storage.blockContact(this.stampAt({ pubkey, name })); // 也會清掉請求（ADR-0121）
    this.statuses.delete(pubkey);
    this.blocked = this.storage.loadBlocked();
    this.contacts = this.storage.loadContacts();
    this.requests = this.storage.loadRequests();
    this.emitRequests();
    this.resubscribe();
    this.emitContacts();
    this.emitBlocked();
  }

  unblockContact(pubkey: PubkeyHex): void {
    this.tombstone("blocked", pubkey); // ADR-0242：解封 → 跨裝置傳播（修解封不傳播；G-Set→OR-Set）
    this.storage.unblockContact(pubkey);
    this.blocked = this.storage.loadBlocked();
    this.emitBlocked();
  }

  /**
   * 清除指向某座 relay 的所有聯絡人 hint（ADR-0036 後續）：
   * 相關聯絡人改回 home 路由，關閉該座連線並自 pool 移除。
   */
  clearRelayHint(url: string): void {
    const norm = normalizeRelayUrl(url);
    if (!norm) return;
    for (const c of this.contacts) {
      if (this.foreignUrlOf(c) === norm) this.storage.updateContactRelay(c.pubkey, undefined);
    }
    this.contacts = this.storage.loadContacts();
    this.relayPool.get(norm)?.close?.();
    this.relayPool.delete(norm);
    this.relayStates.delete(norm);
    this.offlineSince.delete(norm);
    this.resubscribe(); // presence 分組回到 home
    this.emitRelayPool();
  }

  /** 確認保留某座 stale relay：重置離線計時，暫時隱藏警告（ADR-0036 後續）。 */
  acknowledgeRelayStale(url: string): void {
    const norm = normalizeRelayUrl(url);
    if (!norm || !this.offlineSince.has(norm)) return;
    this.offlineSince.set(norm, Date.now());
    this.emitRelayPool();
  }

  /**
   * home 連續離線超過門檻且有健康引導座時，自動遞補 effective home（ADR-0039）。
   * 只切換 effective home（不拆原始連線）：presence 分組、hint 廣播、分享字串隨之更新。
   */
  private maybeSucceedHome(): void {
    if (!this.connectorFor || !this.homeUrl) return;
    const since = this.offlineSince.get(this.homeUrl);
    if (since === undefined || Date.now() - since <= RELAY_STALE_MS) return;
    const healthy = [...this.bootstrapSeats].find(
      (u) => u !== this.homeUrl && this.relayStates.get(u) === "online",
    );
    if (!healthy) return;
    this.homeUrl = healthy;
    this.resubscribe();
    this.beat(); // 立即在新 home 廣播在線
    if (this.handlers) this.onHomeSwitched?.(healthy);
  }

  /**
   * 搬家目標（ADR-0069）：清單序首個 accepting 且 ok 且**在線**且 ≠ 原 home——
   * 決定性選座讓同帳號多台裝置各自搬也選到同一座（緩解 split-brain）；
   * 清單沒涵蓋的錨點座接在其後作為保底。
   */
  private pickMigrationTarget(): string | undefined {
    const entries = this.lastList ? listEntries(this.lastList) : [];
    const known = new Set(entries.map((e) => e.url));
    for (const url of this.bootstrapSeats) {
      if (!known.has(url)) entries.push({ url, accepting: true, weight: 1, status: "ok" });
    }
    for (const e of entries) {
      if (!e.accepting || e.status !== "ok") continue;
      const url = normalizeRelayUrl(e.url);
      if (!url || url === this.originalHomeUrl) continue;
      if (this.relayStates.get(url) === "online") return url;
    }
    return undefined;
  }

  /** home（profile 所指的原始座）離線起點；跨 session 以 localStorage 持久化（不可用時退回本 session）。 */
  private homeDownSince(): number | undefined {
    const url = this.originalHomeUrl;
    if (!url) return undefined;
    const key = `nb.homeDownAt.${this.self.pubkey.slice(0, 8)}`;
    if (this.relayStates.get(url) === "online") {
      try {
        localStorage.removeItem(key);
      } catch {
        /* 忽略 */
      }
      return undefined;
    }
    const mem = this.offlineSince.get(url);
    if (mem === undefined) return undefined; // 尚未觀察到離線（connecting 不算死）
    try {
      const raw = localStorage.getItem(key);
      const persisted = raw ? Number(raw) : Number.NaN;
      if (Number.isFinite(persisted)) return Math.min(persisted, mem);
      localStorage.setItem(key, String(mem));
      return mem;
    } catch {
      return mem;
    }
  }

  /** T2（ADR-0069）：home 持續死亡逾門檻且有健康目標 → durable 搬家通知（一次性）。 */
  private maybeMigrateHome(): void {
    if (!this.onHomeMigrate || this.migrateFired || !this.originalHomeUrl) return;
    const downAt = this.homeDownSince();
    if (downAt === undefined || Date.now() - downAt <= this.homeDeadMs) return;
    const target = this.pickMigrationTarget();
    if (!target) return;
    this.migrateFired = true;
    this.onHomeMigrate(target, "dead");
  }

  /** T3（ADR-0069）：採用的清單把我的 home 標 draining/retired → 分批隨機延遲後撤離。 */
  private scheduleRetirementIfNeeded(): void {
    if (!this.onHomeMigrate || this.migrateFired || this.retireTimer !== undefined) return;
    if (!this.originalHomeUrl || !this.lastList) return;
    const mine = listEntries(this.lastList).find((e) => e.url === this.originalHomeUrl);
    if (!mine || mine.status === "ok") return;
    const delay = this.retireDelayFn?.() ?? Math.floor(Math.random() * 6 * 3600_000);
    this.retireTimer = setTimeout(() => {
      if (this.migrateFired) return;
      const target = this.pickMigrationTarget();
      if (!target) return;
      this.migrateFired = true;
      this.onHomeMigrate?.(target, "retired");
    }, delay);
  }

  /** 記錄某座 relay 的狀態與連續離線起點，並發出 pool 快照。 */
  private trackRelayState(url: string, state: ConnectionState): void {
    this.relayStates.set(url, state);
    if (state === "offline") {
      if (!this.offlineSince.has(url)) this.offlineSince.set(url, Date.now());
    } else if (state === "online") {
      this.offlineSince.delete(url);
    }
    this.emitRelayPool();
  }

  private relayEntry(url: string, home: boolean): { url: string; state: ConnectionState; home: boolean; stale: boolean } {
    const since = this.offlineSince.get(url);
    return {
      url,
      state: this.relayStates.get(url) ?? "connecting",
      home,
      stale: since !== undefined && Date.now() - since > RELAY_STALE_MS,
    };
  }

  /** 通知 relay pool（home 優先）各座連線狀態；快照沒變則靜默（防抖）。 */
  private emitRelayPool(): void {
    if (!this.handlers?.onRelayPool) return;
    const list = [
      this.relayEntry(this.homeUrl ?? "", true),
      ...[...this.relayPool.keys()]
        .filter((url) => url !== this.homeUrl)
        .map((url) => this.relayEntry(url, false)),
    ];
    const sig = list.map((r) => `${r.url}|${r.state}|${r.stale}`).join(",");
    this.emitIfChanged("relayPool", sig, () => this.handlers?.onRelayPool?.(list));
  }

  private emitBlocked(): void {
    this.handlers?.onBlocked?.(this.blocked.map((b) => ({ pubkey: b.pubkey, name: b.name })));
  }

  private onConnection(state: ConnectionState, unavailable?: RelayUnavailable): void {
    this.trackRelayState(this.originalHomeUrl ?? "", state);
    this.handlers?.onConnection?.(state, unavailable);
    // 離線缺口（PRD §9／ADR-0364）：連上的那一刻先算，再把「我在線」的時刻蓋掉。
    // 順序不能反——蓋掉之後就再也算不出來了。
    if (state === "online") {
      this.reportOfflineGap();
      this.touchOnline(true);
    }
    // 重連成功後重新訂閱並發送心跳（記憶體網路的 RelayClient 不會自動重送訂閱；SDK 的會，同樣的 filter 再訂一次不多送，ADR-0398）
    if (state === "online" && this.handlers) {
      this.resubscribe();
      this.beat();
      this.outbox.onReconnect(); // 補送重連前未確認的可靠訊息（ADR-0041）
      // A 層健檢（ADR-0275）：連上後短暫等待——期間若沒收到 AUTH 挑戰（`authSigner` 會回填 true），
      // 即判定這座 relay **不要求認證**＝任何人都能訂閱 `#p: 你` 的收件匣、取得你每則訊息的
      // 到達時間與訊息量（內容仍加密）。這是最重要的警訊，而它零成本。
      const url = this.homeUrl;
      if (url) {
        setTimeout(() => {
          if (loadRelayCheck(url)?.requiresAuth === undefined) recordAuthObservation(url, false);
        }, AUTH_OBSERVE_MS);
      }
    }
  }

  private emitContacts(): void {
    if (!this.handlers) return;
    const now = Date.now();
    const contacts: Contact[] = this.contacts.map((c) => {
      // ADR-0119 修正：改用 `statusOf()`（容忍窗＝2.5 × 對方**自報**的心跳節奏，ADR-0109）。
      // 舊版硬比 90 秒（＝3× 舊的 30 秒心跳）——但 ADR-0109 之後閒置聯絡人每 **300 秒**才發一次
      // 心跳，90 秒的窗會把「在線但閒置」的人判成離線（每 5 分鐘只亮 90 秒，一直閃）。
      // 引擎當時還自相矛盾：決定我方心跳快慢的 `anyContactOnline()` 用的是正確的 statusOf()。
      const online = this.presence.statusOf(c.pubkey, now) === "online";
      const payload = this.statuses.get(c.pubkey);
      return {
        pubkey: c.pubkey,
        name: c.name,
        ...(c.alias ? { alias: c.alias } : {}), // ADR-0148：本地暱稱（有設才帶）
        ...(c.notifySound ? { notifySound: c.notifySound } : {}), // ADR-0149：依聯絡人通知音效
        ...(c.avatar ? { avatar: c.avatar } : {}), // ADR-0154：對方廣播的頭像
        ...(c.title ? { title: c.title } : {}), // ADR-0158：對方廣播的企業頭銜
        status: online ? payload?.s ?? "online" : "offline",
        statusMessage: (online ? payload?.m : undefined) ?? "",
        nowPlaying: (online ? payload?.np : undefined) ?? "",
      };
    });
    // 只在實際內容變動時才通知（避免每秒無謂的 React 重渲染）。
    this.emitIfChanged("contacts", JSON.stringify(contacts), () => this.handlers?.onContacts(contacts));
  }

  /** 內容簽章防抖：同一頻道簽章未變則不重發（收斂 emitContacts/emitRelayPool 的重複樣式）。 */
  private emitIfChanged(channel: string, sig: string, emit: () => void): void {
    if (this.emitSigs.get(channel) === sig) return;
    this.emitSigs.set(channel, sig);
    emit();
  }

  setStatus(status: Status, message?: string): void {
    const wasHidden = this.hidden;
    this.self.status = status;
    if (message !== undefined) this.self.statusMessage = message;
    // ADR-0422：狀態「隱身」（offline）就是真隱身——進出時與 setInvisible 同樣重建訂閱。
    if (this.hidden !== wasHidden) this.applyHidden();
    else if (!this.hidden) {
      this.beat(); // 存活信標（P2P 完整狀態 + relay 無內容信標）
      this.broadcastPresenceState(); // ADR-0129：改變的狀態封裝給在線✕無P2P 的聯絡人
    }
  }

  /**
   * 真隱身是否生效（ADR-0240＋ADR-0422）：設定旗標（離職接管 ADR-0180）**或**狀態選「隱身」。
   * 生效時既不廣播自己，也不訂閱聯絡人心跳（聯絡人集合不交給中繼）。
   */
  private get hidden(): boolean {
    return this.invisible || this.self.status === "offline";
  }

  /** 隱身進出的共同動作：重建訂閱；進入時清 presence 立即變灰，離開時重新廣播。 */
  private applyHidden(): void {
    this.resubscribe();
    if (this.hidden) {
      this.presence.clear();
      this.emitContacts();
    } else {
      this.beat();
      this.broadcastPresenceState(); // 復出：重新封裝送出當下狀態（ADR-0129）
    }
  }

  /**
   * 隱身開關。開＝**真隱身**（ADR-0088 (d) ＋ ADR-0240）：既不廣播自己（`beat()` 早退），
   * 也**不訂閱聯絡人心跳**（不把聯絡人集合交給中繼，ADR-0237）——對中繼真正消失。仍正常收發訊息。
   * 關＝立即復出（重掛心跳訂閱＋重新廣播）。
   */
  setInvisible(invisible: boolean): void {
    const wasHidden = this.hidden;
    this.invisible = invisible;
    // 重建訂閱（ADR-0240）：隱身時移除心跳 filter（聯絡人不上中繼）、復出時加回。
    // 不再收心跳 → 立即讓所有聯絡人在我眼中變離線（不等 60s 逾時），清乾淨再重繪。
    if (this.hidden !== wasHidden) this.applyHidden();
  }

  setNowPlaying(text: string): void {
    // 無變化不重播（ADR-0252）：自動偵測輪詢與手動重複失焦的天然去重。
    if (text === this.nowPlaying) return;
    // F5：音樂彙整進在線狀態；ADR-0129：改變時封裝送出（relay 不再明文看到你在聽什麼）。
    this.nowPlaying = text;
    this.beat(); // P2P 聯絡人即時直送（零 relay 成本）＋存活信標
    // 封裝節流（ADR-0252）：自動偵測會讓「改變稀疏」的前提失效（每 3-4 分鐘換歌）。
    // 「在線✕無 P2P」集合的封裝發佈壓在每 5 分鐘最多一次；窗內變更掛尾端補發最新值——
    // 聽歌時段的額度增量上限 ≈ 12×K/小時（K＝該集合大小），對 P2P 聯絡人仍即時。
    const since = Date.now() - this.npSealedAt;
    if (since >= RelayChatBackend.NP_SEALED_GAP_MS) {
      this.npSealedAt = Date.now();
      this.broadcastPresenceState();
    } else if (this.npSealedTimer === undefined) {
      this.npSealedTimer = setTimeout(() => {
        this.npSealedTimer = undefined;
        this.npSealedAt = Date.now();
        this.broadcastPresenceState();
      }, RelayChatBackend.NP_SEALED_GAP_MS - since);
    }
  }

  /**
   * 更改顯示名稱（ADR-0144）：更新記憶體→落地本機（nsec 不明文，只更名，ADR-0112）→ 把新名
   * 廣播給所有聯絡人（ADR-0061）。空白或未變動則忽略。
   */
  setSelfName(name: string): void {
    const trimmed = name.trim();
    if (!trimmed || trimmed === this.self.name) return;
    this.self.name = trimmed;
    this.storage.saveIdentity({ nsec: "", name: trimmed });
    // 清掉「已送過 profile」記號，讓每個聯絡人都重新收到新名字（否則 sendProfileTo 會略過）。
    this.profileSentTo.clear();
    this.broadcastProfile();
    if (this.publicReach().publicName) this.publishPublicName(true); // ADR-0382：公開的名稱跟著改
  }

  sendMessage(to: PubkeyHex, text: string, ttlSeconds?: number, mentions?: PubkeyHex[], replyTo?: string, alsoMain?: boolean): void {
    // 你主動回覆一個請求＝你接受了他（ADR-0121）。不接受就送訊息會很怪：對方在你的清單裡
    // 永遠是「請求」，你卻在跟他聊天。**主動聯絡的人就是聯絡人。**
    if (this.requests.some((r) => r.pubkey === to)) this.acceptRequest(to);
    // 送出時間固定一次（ADR-0108）：同一個值既寫進 rumor.created_at、也當本機 `at`。
    // 否則發送裝置存毫秒 `Date.now()`、其他裝置存 `created_at * 1000`（秒截斷），
    // 同一則訊息會差最多 999ms → 已讀水位比較就不精確了。
    const now = nowSec();
    const disappearAt = ttlSeconds ? now + ttlSeconds : undefined;
    // ADR-0245 降級偵測：已釘選 FS 的聯絡人卻無其 EK → 不靜默退回靜態，發警告（訊息仍送出，非靜默）。
    // ADR-0306 D3.3c：先問「對方是不是升級到我們不支援的機制」——那不是降級，
    // 說成降級＝把「你該更新」講成「對方可能被攻擊」（ADR-0302 §4 的紅線）。
    // ⚠ 存的是**原始字串**，判定在此處**重算**——不可把「不支援」當成結論存起來：
    // 日後我們新增支援時那筆記錄還在，就會繼續叫使用者「請更新」，直到對方重送個人檔為止。
    const declared = this.fsState.unsupported?.[to];
    // ADR-0302 §4（完整形態，2026-09-19）：三種情況三句話，**不得混用**。
    // 🔴 `rollback` 是 ADR-0302 §3 帶進來的新情況，而既有的降級文案對它**字面為假**——
    // 那句話說「還沒收到他的目前金鑰／以一般方式加密／稍後會自動更新」，
    // 但退回較弱機制的對方我們**有**他的金鑰、訊息**有**加密、而且它**不會**自己好。
    const notice: "unsupported" | "downgrade" | "rollback" | undefined =
      declared !== undefined && readFsCapability(declared) === "unknown"
        ? "unsupported"
        : this.fsWouldDowngrade(to) === "rollback"
          ? "rollback"
          : this.fsWouldDowngrade(to) === "noKey"
            ? "downgrade"
            : undefined;
    // 去重（每則都插一次會洗版，而洗版直接導致無視＝揭露失效）：
    // 只在**該聯絡人的警告種類改變時**才通知一次。狀況復原（→ undefined）也記，
    // 這樣之後若又出事，會再說一次——否則使用者永遠看不到第二次。
    // ⚠ 去重刻意放在引擎層而非兩端 UI：兩端各自去重必然漂移。記憶體內即可，
    // 不需持久化——重啟後重講一次是可接受的（寧可多說，不可漏說）。
    if (this.fsNoticed.get(to) !== notice) {
      this.fsNoticed.set(to, notice);
      if (notice === "unsupported") this.handlers?.onFsUnsupported?.(to, declared as string);
      else if (notice === "rollback") this.handlers?.onFsRollback?.(to);
      else if (notice === "downgrade") this.handlers?.onFsDowngrade?.(to);
    }
    const fs = this.fsSendOpt(); // ADR-0245：啟用 FS 時加密到收件人 EK＋內嵌我的 EK（不知對方 EK 則退回身分）
    const wrapped = wrapMessage(text, this.sk, to, {
      now,
      ...(disappearAt !== undefined ? { disappearAt } : {}),
      // 組織保留政策（ADR-0160）：閱後即焚不受影響（disappearAt 語意優先）。
      ...(disappearAt === undefined ? this.orgExpiration(now) : {}),
      ...(this.homeUrl ? { relayHint: this.homeUrl } : {}),
      ...(mentions && mentions.length > 0 ? { mentions } : {}),
      ...(replyTo ? { replyTo } : {}),
      ...(replyTo && alsoMain ? { alsoMain: true } : {}),
      ...(fs ? { fs } : {}),
    });
    const id = wrapped.id; // 內層 rumor id（ADR-0107）：對方與自己的其他裝置都指涉同一則
    const extra = {
      ...(disappearAt !== undefined ? { expiresAt: disappearAt * 1000 } : {}),
      ...(replyTo ? { replyTo } : {}),
      ...(replyTo && alsoMain ? { alsoMain: true } : {}),
    };
    const message = { id, contact: to, outgoing: true, text, at: now * 1000, status: "sending" as const, ...extra };
    this.seenMsg.add(id); // 自封副本回流到本機時據此丟棄（ADR-0107）
    this.storage.appendMessage(message);
    if (extra.expiresAt !== undefined) this.armScrub(extra.expiresAt); // ADR-0408
    this.handlers?.onMessage(to, { id, outgoing: true, text, at: message.at, status: "sending" as const, ...extra });
    // 先存後送：確保同步（測試網路）回來的 OK/回條找得到已存訊息才更新狀態（ADR-0058）。
    this.publishWrapped(to, id, wrapped);
    this.pushReferencedBlobs(to, text); // ADR-0223 P2b：首次推播引用到的 blob（免對端等 backfill）。
  }

  /**
   * 把對話鍵解析成**收件人清單**（ADR-0119）。
   *
   * `groupId` **不是 pubkey**（16 bytes hex vs 32）。過去 `sendReaction`／`unsendMessage`
   * 直接把對話鍵當 pubkey 丟進 NIP-44 → **群組裡按回應或收回訊息直接拋錯**（桌面與行動端皆然）。
   * 群組**無共用金鑰**（ADR-0027），所以正確做法是**扇給每位其他成員**——與群訊同一套。
   */
  private recipientsOf(convo: string): PubkeyHex[] | null {
    const group = this.groups.find((g) => g.id === convo);
    if (!group) return [convo]; // 1:1
    const others = group.members.filter((m) => m !== this.self.pubkey);
    return others.length > 0 ? others : null; // 空群：沒有人可送
  }

  sendReaction(to: PubkeyHex, messageId: string, emoji: string): void {
    const recipients = this.recipientsOf(to);
    if (!recipients) return;
    // FS（ADR-0315 第 3 步）：逐位收件人 retarget。解不開＝少看到一個 emoji（fail-safe），
    // 與收回訊息那條 fail-open 不同——這也是它可以做、收回不做的理由。
    const wrapped = wrapReaction(emoji, this.sk, recipients, messageId, this.fsRetarget());
    // 回應不追蹤送出狀態（無 tick）→ 直接送；含自封副本讓自己的其他裝置也看得到（ADR-0107）。
    for (const evt of wrapped.events) this.publishReliable(evt);
    this.publishReliable(wrapped.selfCopy);
    this.seenMsg.add(wrapped.id);
    this.storage.addReaction({ id: wrapped.id, messageId, emoji, mine: true });
    this.handlers?.onReaction?.(messageId, emoji, true);
  }

  /** 本 session 已送過個人檔的對象（避免收到對方個人檔時來回反覆傳送）。 */
  private readonly profileSentTo = new Set<PubkeyHex>();

  /** ADR-0061：把自己的顯示名稱與頭像（加密個人檔）送給某聯絡人；帶 home hint（ADR-0066）。 */
  private sendProfileTo(pubkey: PubkeyHex): void {
    this.profileSentTo.add(pubkey);
    // 頭像（ADR-0154）/頭銜（ADR-0158）：null＝從未設定 → 欄位缺席（不影響對方）；""＝移除記號照送。
    const profile = {
      name: this.self.name,
      ...(this.myAvatar !== null ? { avatar: this.myAvatar } : {}),
      ...(this.myTitle !== null ? { title: this.myTitle } : {}),
      // ADR-0245：FS 啟用時宣告 capability（IK 簽章、不可偽造）→ 對方 TOFU 釘選、降級偵測。
      // ADR-0314 三態：啟用＝`ek-v1`／停用過＝`none`（明示退場）／從未啟用＝欄位缺席。
      // 「從未啟用」是絕大多數使用者——對他們送 `none` 等於向全網宣告一件沒發生過的事。
      // ADR-0365：啟用那一格再分兩級（`ek-v1`／`ek-pq-v1`），由 `myFsCapability()` 與實際公告同源決定。
      ...(this.fsEnabled() ? { fs: this.myFsCapability() } : this.fsState.retired ? { fs: FS_RETIRED } : {}),
    };
    // hint 讓「每次開機廣播」同時成為全聯絡人的路由刷新——搬家後自動改道、陳舊自癒。
    this.publishReliable(wrapProfile(profile, this.sk, pubkey, this.homeUrl ? { relayHint: this.homeUrl } : {}));
  }

  /** 廣播自己的顯示名稱給所有聯絡人（開機時，讓既有聯絡人也學到暱稱）。 */
  private broadcastProfile(): void {
    for (const c of this.contacts) this.sendProfileTo(c.pubkey);
  }

  /** 每群每日至多一次的快照節流（非敏感時間戳；localStorage 不可用時放行、僅靠 session 一次）。 */
  private groupSnapshotDue(groupId: string): boolean {
    const key = `nb.groupSnapAt.${this.self.pubkey.slice(0, 8)}.${groupId}`;
    try {
      const last = Number(localStorage.getItem(key) ?? 0);
      if (Date.now() - last < 86_400_000) return false;
      localStorage.setItem(key, String(Date.now()));
      return true;
    } catch {
      return true;
    }
  }

  /**
   * ADR-0068：管理員開機把自建群組的權威快照廣播給成員——nsec 換機的成員（白紙裝置）
   * 收到即重建群組，既有成員冪等對帳。組織群排除（名冊已是更強權威，ADR-0049）。
   */
  private broadcastGroups(): void {
    for (const g of this.groups) {
      if (g.admin !== this.self.pubkey || g.org) continue;
      const recipients = g.members.filter((m) => m !== this.self.pubkey);
      if (recipients.length === 0 || !this.groupSnapshotDue(g.id)) continue;
      const control: GroupControl = { type: "group-snapshot", id: g.id, name: g.name, admin: g.admin, members: g.members };
      for (const evt of wrapGroupControl(control, this.sk, recipients, this.homeUrl ? { relayHint: this.homeUrl } : {})) {
        this.publishReliable(evt);
      }
    }
  }

  /**
   * 合併自己的雲端快照（ADR-0071 J3）：交換律語意——多台裝置的快照任意順序合併
   * 收斂一致。補回的對話以 onHistory 重放（App 端僅在該對話尚未載入時採用）。
   */
  private receiveSnapshot(event: NostrEvent): void {
    if (event.pubkey !== this.self.pubkey) return; // 只信自己的快照
    // ADR-0321：快照的 `d` tag ＝ 發佈它的 deviceId（ADR-0071 既有欄位，零協定變更）。
    // 放在解密之前——**即使內容解不開或無變更，那台裝置存在過這件事仍然成立**。
    const fromDevice = event.tags.find((t) => t[0] === "d")?.[1] ?? "";
    this.noteDevice(fromDevice, "snapshot");
    const plain = openSnapshotEvent(event, this.sk);
    if (!plain) return;
    const content = parseSnapshotContent(plain);
    if (!content) return;
    // ADR-0322 S2（A）：**直接證據**——這台的快照還帶著 EK 私鑰＝它還在走舊路徑。
    // 記在裝置紀錄上；它之後改帶空清單時會被覆蓋成 false（狀態會自己復原）。
    this.noteEkCarrier(fromDevice, (content.fs?.keys.length ?? 0) > 0);
    this.handlers?.onCloudSyncMode?.(content.mode); // 模式隨快照傳播（App 端決定是否採用，審查修正 #1）
    // ADR-0334：已撤銷的裝置不得對 FS 開關投票——它的快照留在中繼上，那台不必還在線上。
    const revoked = this.storage.loadDevices().some((d) => d.id === fromDevice && d.revoked === true);
    const fsBefore = this.fsState.enabled;
    const { changed, convos } = mergeSnapshotContent(this.storage, content, revoked ? { fromRevokedDevice: true } : {});
    if (!changed) return;
    this.contacts = this.storage.loadContacts();
    this.blocked = this.storage.loadBlocked();
    this.groups = this.storage.loadGroups();
    this.fsState = this.storage.loadFsState(); // ADR-0245：快照可能帶來其他裝置共享的 EK（多裝置 FS）
    // ADR-0334：合併真的把開關翻掉時要告訴 UI。原本沒有這條 ⇒ **設定頁顯示「關」而引擎是「開」**，
    // 靜默不一致到下次重新登入為止——那正是這個專案一路在防的「假的開關」。
    if (this.fsState.enabled !== fsBefore) this.handlers?.onFsEnabled?.(this.fsState.enabled);
    this.retryPendingFs(); // ADR-0325：同上，快照帶回來的 EK 也要觸發重試
    this.resubscribe(); // 新聯絡人的 hint／新群組成員的 presence 分組（含 FS 啟用後的 10040 訂閱）
    this.emitContacts();
    this.emitGroups();
    this.emitBlocked();
    this.emitMutes(); // ADR-0242 階段③：快照可能帶來其他裝置的靜音變更
    if (this.fsEnabled() && this.myCurrentEk()) this.publishEkAnnounce(); // 同步來的 current EK → 發 10040 讓聯絡人學到
    for (const convo of convos) {
      const msgs = this.storage.loadMessages(convo);
      for (const m of msgs) this.seenMsg.add(m.id);
      this.handlers?.onHistory?.(convo, msgs.map(storedToChat));
      this.recountUnread(convo); // 快照注入了訊息 → 該對話的未讀需重算（ADR-0110）
    }
    if (convos.length > 0) this.emitUnread();
  }

  private snapshotThrottleKey(deviceId: string): string {
    return `nb.snapPub.${this.self.pubkey.slice(0, 8)}.${deviceId}`;
  }

  /** 快照發佈節流（ADR-0071）：內容有變＋每日至多一次；localStorage 不可用時放行。 */
  private snapshotDue(contentHash: string): boolean {
    const key = this.snapshotThrottleKey(this.cloudSync?.deviceId ?? "");
    try {
      const raw = localStorage.getItem(key);
      const last = raw ? (JSON.parse(raw) as { at: number; hash: string }) : undefined;
      if (last && (last.hash === contentHash || Date.now() - last.at < 86_400_000)) return false;
      localStorage.setItem(key, JSON.stringify({ at: Date.now(), hash: contentHash }));
      return true;
    } catch {
      return true;
    }
  }

  /** 快照發佈失敗時清除節流記錄，讓下次 30 分檢查重試（審查修正 #5：TOCTOU 回滾）。 */
  private clearSnapshotThrottle(): void {
    try {
      localStorage.removeItem(this.snapshotThrottleKey(this.cloudSync?.deviceId ?? ""));
    } catch {
      /* 忽略 */
    }
  }

  /** 備份狀態的儲存鍵（每身分一份；裝置無關——換裝置看到的是「這個身分」的備份狀況）。 */
  private backupStateKey(): string {
    return `nb.backupState.${this.self.pubkey.slice(0, 8)}`;
  }

  /** 記下一次備份的成敗。失敗保留上次成功的時間——那正是使用者最需要知道的數字。 */
  private recordBackup(r: { ok: boolean; reason?: string }): void {
    try {
      const prev = this.cloudBackupState();
      const next: CloudBackupState = r.ok
        ? { lastOkAt: Date.now() }
        : {
            ...(prev.lastOkAt !== undefined ? { lastOkAt: prev.lastOkAt } : {}),
            lastFailAt: Date.now(),
            ...(r.reason ? { lastFailReason: r.reason } : {}),
          };
      localStorage.setItem(this.backupStateKey(), JSON.stringify(next));
    } catch {
      /* 無痕模式：這一版記不住，不影響備份本身 */
    }
    this.handlers?.onCloudBackup?.(this.cloudBackupState());
  }

  /**
   * 這個身分的雲端備份狀況（ADR-0071／2026-09-18 稽核）。
   *
   * 🔴 存在的理由是**讓沉默變得看得見**。在此之前，快照被拒只有一行 `console.warn`，
   * 而設定頁照樣顯示「備份已開啟」——兩者長得一模一樣，使用者要到換機還原那天才發現
   * 一顆都沒上去。有了「上次成功於」，沒動靜自己會說話。
   */
  cloudBackupState(): CloudBackupState {
    try {
      const raw = localStorage.getItem(this.backupStateKey());
      return raw ? (JSON.parse(raw) as CloudBackupState) : {};
    } catch {
      return {};
    }
  }

  /**
   * 這條連線上，離線留言在中繼能活多久（毫秒）。
   *
   * 企業自架站可由名冊政策拉長或縮短（ADR-0160）；公共站就是 NIP-40 的 7 天（ADR-0065）。
   * 寄件端要用它判斷「這則是不是已經過期了」（PRD §9／ADR-0364）。
   */
  messageTtlMs(): number {
    const ttl = policyTtlSeconds(this.lastRoster?.policy);
    return ttl !== undefined ? ttl * 1000 : DEFAULT_MESSAGE_TTL_MS;
  }

  /** 「我在線」的時刻的儲存鍵（每身分一份）。 */
  private lastOnlineKey(): string {
    return `nb.lastOnline.${this.self.pubkey.slice(0, 8)}`;
  }

  /**
   * 記下「此刻我在線」。`force` 時忽略節流（剛連上那一刻要準）。
   *
   * 節流成 5 分鐘一次：這個值的用途是判斷**天**等級的離線，寫得再密也沒有額外精度，
   * 而 30 秒一次 localStorage 寫入是一天 2880 次的無謂損耗。
   */
  private touchOnline(force: boolean): void {
    const now = Date.now();
    if (!force && now - this.lastOnlineWriteAt < 5 * 60_000) return;
    this.lastOnlineWriteAt = now;
    try {
      localStorage.setItem(this.lastOnlineKey(), String(now));
    } catch {
      /* 無痕模式：這一版記不住，不影響通訊本身 */
    }
  }

  /**
   * 離線太久 → 提示可能有訊息缺口（PRD §9 後半／ADR-0364）。
   *
   * 🔴 這是**推論，不是偵測**。中繼刪掉的 Gift Wrap 不會留下任何痕跡，重新上線也拉不回來——
   * 協定層沒有「你錯過了 N 則」這種信號可言。所以只能拿自己的「上次在線時刻」推，
   * 而且必須照實說成推論（文案是「可能」）。
   *
   * 一次啟動只說一次：網路不穩時 `onConnection('online')` 會反覆觸發，每次都說等於洗版。
   */
  private reportOfflineGap(): void {
    // ① 只算一次——算完緊接著就會被 `touchOnline` 蓋掉，證據只存在這一瞬間。
    if (!this.offlineGapChecked) {
      this.offlineGapChecked = true;
      try {
        const raw = localStorage.getItem(this.lastOnlineKey());
        const last = raw ? Number(raw) : undefined;
        if (last !== undefined && Number.isFinite(last)) {
          this.pendingOfflineGap = offlineGapMs(last, this.messageTtlMs());
        }
      } catch {
        /* 讀不到就沒有依據，寧可不說 */
      }
    }
    // ② 算出來之後**等到有人接**才送。
    //
    // 🔴 `onStatus` 可能在 `start()` 把 handlers 掛上**之前**就同步觸發（測試替身會，
    // 生產環境的 WS 在極快連上時也會）。把「算過了」直接當成「說過了」的話，
    // 通知會落進一個還不存在的 handler，而證據已經被蓋掉——缺口就此永遠消失。
    const notify = this.handlers?.onOfflineGap;
    if (this.pendingOfflineGap === undefined || !notify) return;
    const gap = this.pendingOfflineGap;
    this.pendingOfflineGap = undefined;
    notify(gap);
  }

  /**
   * 關閉狀態對帳（審查修正 #6）：曾發佈過快照（留有節流記錄）但現在未啟用備份
   * → 開機補發 purge。切關當下的 flush 競態由此兜底，「已關閉＝雲端零殘留」最終一致。
   */
  private reconcileCloudOff(): void {
    if (this.cloudSync) return;
    try {
      const deviceId = getDeviceId();
      const key = this.snapshotThrottleKey(deviceId);
      if (localStorage.getItem(key) !== null) {
        localStorage.removeItem(key);
        this.purgeCloudSnapshot(deviceId);
      }
    } catch {
      /* localStorage 不可用（測試/受限環境）：略過 */
    }
  }

  /** 開機/定時檢查：內容有變且未達每日上限才發佈快照（ADR-0071 J2）。 */
  private maybePublishSnapshot(): void {
    if (!this.cloudSync || this.cloudBackupBlocked) return;
    // ADR-0322 S2：撤銷生效（所有觀測到的裝置都在目錄內）後才停止把 EK 私鑰放進快照。
    // 雙軌期間照舊帶——否則還沒升級的自己的裝置會**靜默收不到新 EK**。
    const content = buildSnapshotContent(this.storage, this.cloudSync.mode, {
      ...(this.shouldOmitFsKeys() ? { omitFsKeys: true } : {}),
    });
    const hash = JSON.stringify({ ...content, at: 0 }); // 比對不含產生時間
    if (!this.snapshotDue(hash)) return;
    const evt = buildSnapshotEvent(JSON.stringify(content), this.sk, this.cloudSync.deviceId);
    // 記下 id：`onOk` 是所有事件共用的，沒有這張表就分不出哪一顆 OK 是快照的。
    this.pendingSnapshotIds.add(evt.id);
    this.publishReliable(evt);
  }

  /**
   * NIP-62 清除請求（ADR-0260）：對**每一座已知的中繼**送出「刪掉我的一切」。
   *
   * ## 為什麼要逐座、且每座簽一顆
   *
   * relay 端會驗 `relay` tag 是否指向自己（不可逆的動作採 fail-closed，見 core `vanish.ts`）
   * ——所以不能簽一顆到處發，得針對每座簽一顆帶該座 URL 的。這也讓「我只想清掉某一座」
   * 天然可行（未來若要做，選 URL 即可）。
   *
   * ## 誠實邊界
   *
   * 回傳的是**請求已送出**的 URL，不是「已刪除」——刪除發生在別人的機器上，客戶端無從證實。
   * 離線的座會走既有重連佇列（`publish` 的行為），但若使用者此後不再連該座，那份請求就不會
   * 到達；UI 措辭不得暗示保證。
   */
  requestVanish(): string[] {
    const urls = new Set<string>();
    if (this.homeUrl) urls.add(this.homeUrl);
    if (this.originalHomeUrl) urls.add(this.originalHomeUrl);
    for (const url of this.relayPool.keys()) urls.add(url);
    for (const url of this.bootstrapSeats) urls.add(url);

    const sent: string[] = [];
    for (const url of urls) {
      // 單 relay 模式（無 `connectorFor`）下 `poolClient` 回 undefined → 退回基礎連線；
      // 那條連線連的就是 home，故只有 home URL 該走它。
      const client = url === this.homeUrl || url === this.originalHomeUrl ? this.homeClient() : this.poolClient(url);
      if (!client) continue;
      client.publish(buildVanishRequest(url, this.sk));
      sent.push(url);
    }
    return sent;
  }

  /** 立即備份（設定面板「立即備份」；跳過節流）。 */
  publishSnapshotNow(): void {
    if (!this.cloudSync || this.cloudBackupBlocked) return;
    const content = buildSnapshotContent(this.storage, this.cloudSync.mode);
    this.publishReliable(buildSnapshotEvent(JSON.stringify(content), this.sk, this.cloudSync.deviceId));
  }

  /**
   * 自訂資產庫／墓碑變更後呼叫（ADR-0224）：內容有變且未達節流上限即重發快照，讓自己其他裝置同步庫與刪除。
   * 搭 ADR-0071 既有快照班車與節流（內容有變＋每日至多一次）——最終一致，不即時、不繞省流設計。
   */
  resyncAssets(): void {
    this.maybePublishSnapshot();
  }

  /** 關閉雲端快照＝立即清除 relay 上此裝置的快照（purge；「已關閉」必須立即為真）。 */
  purgeCloudSnapshot(deviceId: string): void {
    this.publishReliable(buildSnapshotPurge(this.sk, deviceId));
  }

  /** 清掉已到期限時訊息的本機明文，並排下一次（ADR-0408）。 */
  private sweepExpired(): void {
    if (this.scrubTimer !== undefined) clearTimeout(this.scrubTimer);
    this.scrubTimer = undefined;
    this.scrubAt = undefined;
    const { next } = this.storage.scrubExpired(Date.now());
    if (next !== undefined) this.armScrub(next);
  }

  /** 新的限時訊息進來時，到期時刻比已排的早才改排（ADR-0408）。 */
  private armScrub(at: number): void {
    if (this.scrubAt !== undefined && this.scrubAt <= at) return;
    if (this.scrubTimer !== undefined) clearTimeout(this.scrubTimer);
    this.scrubAt = at;
    // 上限約 24.8 天：截斷的那一次醒來會掃到「還沒到期」，再排下一段。
    const delay = Math.min(Math.max(at - Date.now(), 0) + 50, 2 ** 31 - 1);
    this.scrubTimer = setTimeout(() => this.sweepExpired(), delay);
  }

  /** 寫入並廣播訊息狀態（只前進，由儲存層守門）。 */
  private setMsgStatus(convo: string, messageId: string, status: MessageStatus): void {
    this.storage.setMessageStatus(convo, messageId, status);
    this.handlers?.onMessageStatus?.(convo, messageId, status);
  }

  /**
   * Tier 1（ADR-0058）：relay 接受某事件＝已送中繼。1:1 與群訊都走扇出（任一 OK 即 sent）。
   * **自封副本不在 `fanout` 裡**（ADR-0107）——它成功與否不影響狀態。
   */
  private markSent(eventId: string): void {
    const fan = this.fanout.get(eventId);
    if (!fan) return;
    this.fanout.delete(eventId);
    fan.pending -= 1;
    if (fan.ok) return;
    fan.ok = true; // 任一 wrap 進了中繼即視為已送出
    this.setMsgStatus(fan.convo, fan.messageId, "sent");
  }

  /**
   * 送出失敗（ADR-0095）：外送匣重試耗盡或被明確拒收。需**所有**（定址給對方的）wrap
   * 都放棄且無任一成功才算失敗——群訊部分成員送達仍算送出；1:1 只有一顆，語意等同直接標 failed。
   */
  private markFailed(eventId: string): void {
    const fan = this.fanout.get(eventId);
    if (!fan) return;
    this.fanout.delete(eventId);
    fan.pending -= 1;
    if (fan.ok || fan.pending > 0) return; // 已有成功、或還有 wrap 在途 → 先不判失敗
    this.setMsgStatus(fan.convo, fan.messageId, "failed");
  }

  /** 套用收到的送達/已讀回條到自己送出的訊息（ADR-0058；群組見 ADR-0095）。 */
  private applyReceipt(from: PubkeyHex, messageId: string, type: ReceiptType, groupId?: string): void {
    if (groupId) {
      this.applyGroupReceipt(from, messageId, type, groupId);
      return;
    }
    if (type === "read") {
      if (!this.readReceipts) return; // 互惠：自己關閉已讀就不顯示他人已讀
      // 水位：把該對話中、時間不晚於目標訊息的自己訊息全標為已讀。
      const msgs = this.storage.loadMessages(from);
      const target = msgs.find((m) => m.id === messageId);
      if (!target) {
        this.deferReceipt(messageId, from, "read"); // 回條早於自封副本（ADR-0107）
        return;
      }
      // 水位＝把時間不晚於目標的自己訊息全標為已讀。**一次批次**（ADR-0110）：
      // 逐則呼叫時，持久化層每則都要重寫整個對話 → O(k×n)（實測 5 萬則歷史下凍結 3.5 秒）。
      const ids = msgs.filter((m) => m.outgoing && m.at <= target.at && m.status !== "read").map((m) => m.id);
      for (const id of this.storage.setMessageStatusBulk(from, ids, "read")) {
        this.handlers?.onMessageStatus?.(from, id, "read");
      }
      return;
    }
    // 目標訊息尚未抵達本機（自封副本可能還在路上——中繼回放順序是亂的）→ 暫存，稍後重放。
    if (!this.storage.loadMessages(from).some((m) => m.id === messageId)) {
      this.deferReceipt(messageId, from, "delivered");
      return;
    }
    this.setMsgStatus(from, messageId, "delivered");
  }

  /**
   * 群組回條（ADR-0095）：記在該訊息的**每成員回條表**（誰送達/誰已讀），而非單一 scalar。
   * 大群（mode off）直接丟棄——我們本來就不送、也不該接受別人塞進來的回條。
   * 已讀仍受互惠開關約束（自己關已讀就不收別人的已讀）。已讀採水位語意（含更早的自己訊息）。
   */
  private applyGroupReceipt(from: PubkeyHex, messageId: string, type: ReceiptType, groupId: string): void {
    const group = this.groups.find((g) => g.id === groupId);
    if (!group) return;
    if (groupReceiptMode(group.members.length) === "off") return; // 大群不記
    if (!group.members.includes(from)) return; // 非成員的回條不收
    if (type === "read" && !this.readReceipts) return; // 互惠

    const msgs = this.storage.loadMessages(groupId);
    const target = msgs.find((m) => m.id === messageId);
    // 目標群訊尚未抵達本機（自封副本還在路上）→ 暫存，待它抵達時重放（ADR-0107）。
    if (!target) {
      this.deferReceipt(messageId, from, type, groupId);
      return;
    }
    // 送達只標該則；已讀採水位（把不晚於目標的自己訊息一併標為此成員已讀）。
    // 同樣走批次（ADR-0110）——群組水位逐則寫回一樣是 O(k×n)。
    const ids = msgs
      .filter((m) => m.outgoing && (type === "delivered" ? m.id === messageId : m.at <= target.at))
      .map((m) => m.id);
    for (const [id, receipts] of this.storage.setMessageReceiptBulk(groupId, ids, from, type)) {
      this.handlers?.onMessageReceipts?.(groupId, id, receipts);
    }
  }

  /**
   * 開啟對話時呼叫（ADR-0058 Tier 3）：啟用已讀回條時送「已讀到最新」水位回條。
   * 群組（ADR-0095）：小群才送——且回條要**分別送給每位發訊者**（群訊來自多人），
   * 每人各一則指向「他最新那則」的水位回條；大群完全不送。
   */
  /**
   * 從儲存重算某個對話的未讀數與最新收訊時間（ADR-0108/0110）。
   *
   * 這是 **O(該對話長度)**，所以**只在必要時**呼叫：開機、快照合併、對話變動。
   * 收訊的熱路徑走 {@link bumpUnread}（O(1)）——原本每收一則訊息就重掃**所有對話的所有訊息**
   * （ADR-0108 的實作缺陷），在 LocalStorage 下等於重新解析每個對話的完整歷史。
   */
  private recountUnread(convo: string): void {
    const mark = this.storage.loadReadAt()[convo] ?? 0;
    let unread = 0;
    let latest = 0;
    for (const m of this.storage.loadMessages(convo)) {
      if (m.outgoing) continue;
      if (m.at > latest) latest = m.at;
      if (m.at > mark) unread += 1;
    }
    this.lastIncomingAt.set(convo, latest);
    if (unread > 0) this.unread.set(convo, unread);
    else this.unread.delete(convo);
  }

  /** 全量重算（僅開機與快照合併後）。 */
  private recountAllUnread(): void {
    for (const c of this.contacts) this.recountUnread(c.pubkey);
    for (const g of this.groups) this.recountUnread(g.id);
  }

  /** 收到一則他人訊息：未讀 +1、推進最新收訊時間（O(1)，ADR-0110）。 */
  private bumpUnread(convo: string, at: number): void {
    if (at > (this.lastIncomingAt.get(convo) ?? 0)) this.lastIncomingAt.set(convo, at);
    // 訊息請求**不點亮未讀徽章**（ADR-0121）：徽章和通知是同一條注意力管道，
    // 陌生人不該碰得到。他的存在由「請求區」呈現，那裡有你要做的決定。
    // （`recountAllUnread()` 只掃聯絡人與群組 → 重載後本來就不會算他；兩邊要一致。）
    if (this.requests.some((r) => r.pubkey === convo)) return;
    if (at <= (this.storage.loadReadAt()[convo] ?? 0)) return; // 晚到的舊訊息：水位之下＝已讀
    this.unread.set(convo, (this.unread.get(convo) ?? 0) + 1);
    this.emitUnread();
  }

  private emitUnread(): void {
    this.handlers?.onUnread?.(Object.fromEntries(this.unread));
  }

  /**
   * 清除某對話的未讀＝推進本機已讀水位（ADR-0108）。
   *
   * **一律持久化，與「是否送已讀回條」無關。** 這兩件事不同：已讀回條是**隱私選擇**
   * （告訴對方我讀了，opt-in 預設關）；本機水位是 **UX**（記得自己讀到哪，應永遠有效）。
   * 若把水位掛在 `markRead()` 上，大多數使用者（回條關閉）的未讀狀態就永遠不會被保存。
   */
  clearUnread(convo: string): void {
    const latest = this.lastIncomingAt.get(convo) ?? 0; // 增量維護（ADR-0110）→ 免掃全對話
    if (latest === 0) return; // 無收訊 → 沒有水位可推進
    this.storage.setReadAt(convo, latest); // 單調遞增，倒退忽略
    if (!this.unread.has(convo)) return;
    this.unread.delete(convo);
    this.emitUnread();
  }

  markRead(convo: PubkeyHex): void {
    this.clearUnread(convo); // 本機水位一律推進（ADR-0108）——與下方的回條設定無關
    if (!this.readReceipts) return; // 已讀回條：opt-in（ADR-0058 互惠）
    // 🔴 請求區的訊息**絕不送已讀回條**（ADR-0121）：那等於向垃圾訊息發送者回報
    // 「這個 npub 是活的、有人真的讀了」——那正是他最想要的東西。看，但不要回話。
    if (this.requests.some((r) => r.pubkey === convo)) return;
    const group = this.groups.find((g) => g.id === convo);
    if (group) {
      if (groupReceiptMode(group.members.length) === "off") return; // 大群不記
      // 每位發訊者的最新一則＝送給他的已讀水位。
      const latestBy = new Map<PubkeyHex, string>();
      for (const m of this.storage.loadMessages(convo)) {
        if (m.outgoing || !m.sender || m.sender === this.self.pubkey) continue;
        latestBy.set(m.sender, m.id);
      }
      for (const [author, msgId] of latestBy) {
        const key = `${convo}:${author}`;
        if (this.lastReadSent.get(key) === msgId) continue; // 已送過同一水位
        this.lastReadSent.set(key, msgId);
        this.publishReliable(wrapReceipt("read", this.sk, author, msgId, { groupId: convo }));
      }
      return;
    }
    const incoming = this.storage.loadMessages(convo).filter((m) => !m.outgoing);
    const latest = incoming[incoming.length - 1];
    if (!latest || this.lastReadSent.get(convo) === latest.id) return; // 無收訊或已送過同一水位
    this.lastReadSent.set(convo, latest.id);
    this.publishReliable(wrapReceipt("read", this.sk, convo, latest.id));
  }

  /** 設定已讀回條開關（opt-in + 互惠；ADR-0058）。 */
  setReadReceipts(enabled: boolean): void {
    this.readReceipts = enabled;
  }

  unsendMessage(to: PubkeyHex, messageId: string, traceless?: boolean): void {
    const mark = (): void => {
      // 無痕（ADR-0234）＝整行移除不留佔位；一般＝佔位「訊息已收回」。
      if (traceless) this.storage.markPurged(messageId);
      else this.storage.markDeleted(messageId);
      this.handlers?.onUnsend?.(messageId, traceless);
    };
    const recipients = this.recipientsOf(to);
    if (!recipients) {
      // 空群仍要在本機收回（否則使用者按了收回卻什麼都沒發生）。
      mark();
      return;
    }
    const wrapped = wrapDeletion(this.sk, recipients, messageId, traceless ? { traceless } : {});
    // 自封副本是**必要**的（ADR-0107）：否則在手機收回的訊息，仍留在自己的電腦上。
    for (const evt of wrapped.events) this.publishReliable(evt);
    this.publishReliable(wrapped.selfCopy);
    this.seenMsg.add(wrapped.id);
    mark();
  }

  sendFile(
    to: PubkeyHex,
    file: OutgoingFile | OutgoingFileStream,
    opts: { thumb?: string; savedPath?: string } = {},
  ): string {
    // 🔴 群組（ADR-0124）：`to` 是 groupId（32 字元），不是 pubkey（64 字元）。
    // 直接往下走會把它丟進 NIP-44 → `second arg must be public key`，**當場爆炸**。
    // 而 UI 從來沒擋過群組裡的 📎，所以這是使用者點得到的路徑。
    const group = this.groups.find((g) => g.id === to);
    if (group) return this.sendGroupFile(group, file, opts);

    // 位元組預設走 P2P；組織政策 relayFilesMaxMb（ADR-0162）啟用且對象為名冊在世成員、
    // 檔案 ≤ 上限時改走 relay 加密分塊（離線也送得到）。metadata 訊息兩種路徑皆照發。
    // ⚠ relay 暫存需要**整份位元組**（要加密成分塊），所以惰性來源（ADR-0346）不走這條。
    // 不是限制：上限 relayFilesMaxMb ≤ 16 MB，而惰性來源存在的理由就是檔案大到不該進 RAM。
    const size = fileSizeOf(file);
    const relayMb = this.lastRoster?.policy?.relayFilesMaxMb;
    const viaRelay =
      "bytes" in file &&
      !!relayMb &&
      size <= relayMb * 1024 * 1024 &&
      !!this.lastRoster?.members.some((m) => m.pubkey === to && !m.supersededBy);
    const tid = viaRelay ? this.transfer.newTransferId() : this.transfer.sendFile(to, file);
    const meta = { tid, name: file.name, size, mime: file.mime };
    const now = nowSec(); // 同一個送出時間寫進 rumor 也當本機 `at`（ADR-0108）
    const wrapped = wrapFileMessage(this.sk, to, meta, {
      now,
      ...this.orgExpiration(now), // ADR-0160
      ...(this.homeUrl ? { relayHint: this.homeUrl } : {}),
      ...this.fsRetarget(), // ADR-0318：檔名/大小/MIME 是真正敏感的欄位
    });
    const id = wrapped.id;
    this.seenMsg.add(id);
    // 訊息 id＝metadata 的 rumor id（ADR-0107，供回條與自己的其他裝置對得上）；file.id＝tid。
    this.ensureFileMessage(to, meta, { msgId: id, outgoing: true, sent: 0, status: "sending", at: now * 1000 });
    if (opts.thumb) this.setFileThumb(to, id, opts.thumb);
    // 送出端原檔路徑（ADR-0103）：原生選檔才有；讓自己送出的圖片重載後也讀得回原圖。
    if (opts.savedPath) this.storage.setFileSavedPath(to, id, opts.savedPath);
    this.publishWrapped(to, id, wrapped);
    if (viaRelay) {
      // 分塊經外送匣節流背景送出；無逐塊進度——送端直接標傳輸完成（ADR-0162 已知限制）。
      const parts = splitFileChunks(file.bytes);
      for (let seq = 0; seq < parts.length; seq++) {
        this.publishReliable(
          wrapFileChunk(
            { tid, seq, total: parts.length, name: file.name, mime: file.mime, data: parts[seq]! },
            this.sk,
            to,
            { now, ...this.orgExpiration(now) },
          ),
        );
      }
      this.handlers?.onFileProgress?.(to, tid, file.bytes.length, file.bytes.length);
    }
    return tid;
  }

  /**
   * 群組傳檔（ADR-0124）：**metadata 扇給每位成員、位元組對每位成員各走一條 P2P**。
   *
   * 群組沒有共用金鑰（ADR-0027），所以「送給群組」在協定層不存在——只有「分別送給每一位」。
   * 而位元組**必須送 N 份**：P2P 沒有群播，明文又不能上中繼。這是隱私的代價。
   */
  private sendGroupFile(
    group: Group,
    file: OutgoingFile | OutgoingFileStream,
    opts: { thumb?: string; savedPath?: string } = {},
  ): string {
    if (!canPostToGroup(group, this.self.pubkey)) return ""; // 公告群僅管理者可發（ADR-0049）
    const members = group.members.filter((m) => m !== this.self.pubkey);

    // **所有成員共用同一個 tid**：metadata 只有一個（rumor 跨成員共用），若每條 P2P 各自產 id，
    // 收件端就對不回同一則訊息——位元組到了，卻不知道它屬於哪一則。
    const tid = this.transfer.newTransferId();
    for (const m of members) this.transfer.sendFile(m, file, tid);

    const meta = { tid, name: file.name, size: fileSizeOf(file), mime: file.mime };
    const now = nowSec();
    const wrapped = wrapGroupFile(meta, this.sk, this.self.pubkey, group, {
      now,
      ...this.orgExpiration(now), // ADR-0160
      ...(this.homeUrl ? { relayHint: this.homeUrl } : {}),
      ...this.fsRetargetGroup(), // ADR-0320 逐位成員決定；ADR-0326 順帶用 seal 層送出我的 EK
    });
    const id = wrapped.id;
    this.seenMsg.add(id);
    this.ensureFileMessage(group.id, meta, {
      msgId: id,
      outgoing: true,
      sent: 0,
      status: "sending",
      at: now * 1000,
      sender: this.self.pubkey, // 群訊要知道誰發的
    });
    if (opts.thumb) this.setFileThumb(group.id, id, opts.thumb);
    if (opts.savedPath) this.storage.setFileSavedPath(group.id, id, opts.savedPath);
    this.publishWrapped(group.id, id, wrapped);
    return tid;
  }

  /** 回填某圖片訊息的縮圖（ADR-0102）：由前端產生（需 canvas），只存本機、不外送。 */
  setFileThumb(contact: PubkeyHex, messageId: string, thumb: string): void {
    this.storage.setFileThumb(contact, messageId, thumb);
    this.handlers?.onFileThumb?.(contact, messageId, thumb);
  }

  /**
   * 建立（或取回）一則檔案訊息（ADR-0093）：以 `tid` 去重——中繼 metadata 與 P2P 位元組
   * 任一先到都只產生一則訊息。持久化僅存 metadata（無位元組），並 emit 給 UI。回傳訊息 id。
   */
  private ensureFileMessage(
    contact: PubkeyHex,
    meta: { tid: string; name: string; size: number; mime: string },
    opts: {
      msgId: string;
      outgoing: boolean;
      sent: number;
      status?: MessageStatus;
      at?: number;
      /** 群組檔案（ADR-0124）：發送者 pubkey——否則群裡分不出是誰傳的。 */
      sender?: PubkeyHex;
    },
  ): string {
    const existing = this.fileMsgByTid.get(meta.tid);
    if (existing) return existing.msgId;
    // ADR-0108：時間取自 metadata 的 rumor（送出時間）。位元組先於 metadata 抵達時無 rumor
    // 可依（P2P 直連，本來就是即時的）→ 退回本機時間。
    const at = opts.at ?? Date.now();
    const stored: StoredMessage = {
      id: opts.msgId,
      contact,
      outgoing: opts.outgoing,
      text: "",
      at,
      file: { tid: meta.tid, name: meta.name, size: meta.size, mime: meta.mime },
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.sender ? { sender: opts.sender } : {}), // 群組檔案（ADR-0124）
    };
    this.storage.appendMessage(stored);
    this.fileMsgByTid.set(meta.tid, { contact, msgId: opts.msgId });
    this.handlers?.onMessage(contact, {
      id: opts.msgId,
      outgoing: opts.outgoing,
      text: "",
      at,
      ...(opts.sender ? { sender: opts.sender } : {}), // 群組檔案（ADR-0124）
      file: { id: meta.tid, name: meta.name, mime: meta.mime, size: meta.size, sent: opts.sent, incoming: !opts.outgoing },
      ...(opts.status ? { status: opts.status } : {}),
    });
    return opts.msgId;
  }

  /** 收到 P2P 檔案位元組（ADR-0093）：關聯到檔案訊息（位元組可能早於 metadata），交 App 另存。 */
  /**
   * relay 檔案分塊（ADR-0162）：解密 → 驗塊 → 重組；收齊走既有 onFileBytes 收檔路徑
   * （儲存槽/另存/縮圖全部照舊）。只收**聯絡人**的塊（組織內功能；陌生人塊＝垃圾儲存向量）。
   */
  private receiveFileChunk(event: NostrEvent): void {
    let opened;
    try {
      opened = this.openFs(event); // ADR-0245：多鑰解封（我的 EK→IK）＋順帶學對方 EK；FS 未啟用時＝裸解
    } catch {
      this.noteUndecryptable(event); // ADR-0316 記一筆；ADR-0325 留著等 EK 回來再試
      return;
    }
    const { sender, rumor } = opened;
    if (this.isBlocked(sender) || !this.contacts.some((c) => c.pubkey === sender)) return;
    const chunk = parseFileChunk(rumor);
    if (!chunk) return;
    // 審查修正：收端**重新驗證**組織政策的大小上限（發送端的 relayFilesMaxMb 只是自律，
    // 改過的客戶端可繞過）。有政策時以其換算最大塊數；無政策（非組織聯絡人）沿用核心硬上限。
    const maxMb = this.lastRoster?.policy?.relayFilesMaxMb;
    if (maxMb !== undefined && chunk.total > Math.ceil((maxMb * 1024 * 1024) / FILE_CHUNK_BYTES)) return;
    let asm = this.chunkAsm.get(chunk.tid);
    if (!asm) {
      this.sweepChunkAsm(); // 先回收逾時的不完整重組（審查修正：避免一格永久佔用卡死）
      if (this.chunkAsm.size >= 8) {
        // P2 同源（ADR-0294 §1.3）：併發上限也曾是靜默丟棄。這裡連追蹤格都沒有，
        // 所以**立刻**報錯（不像逾時那條要等 TTL）——否則這個檔案永遠不會有任何訊號。
        this.handlers?.onFileError?.(sender, `file_busy:${chunk.name}`);
        return;
      }
      asm = { sender, name: chunk.name, mime: chunk.mime, total: chunk.total, parts: new Map(), at: nowSec() };
      this.chunkAsm.set(chunk.tid, asm);
    }
    if (asm.sender !== sender || asm.total !== chunk.total) return; // 塊間不一致＝丟棄
    asm.parts.set(chunk.seq, chunk.data);
    if (asm.parts.size < asm.total) return;
    // 收齊 → 重組 → 走既有收檔路徑。
    this.chunkAsm.delete(chunk.tid);
    let size = 0;
    for (const p of asm.parts.values()) size += p.length;
    const bytes = new Uint8Array(size);
    let off = 0;
    for (let i = 0; i < asm.total; i++) {
      const part = asm.parts.get(i);
      if (!part) return; // 理論不可能（size 檢查過）；防禦
      bytes.set(part, off);
      off += part.length;
    }
    // ADR-0347：relay 暫存路徑自己把位元組組好（上限 ≤ 16 MB），永遠走記憶體。
    this.onFileBytes(sender, { id: chunk.tid, name: asm.name, mime: asm.mime, size: bytes.length, bytes });
  }

  // ── emoji blob backfill（ADR-0223 Model B P2a-3b）──────────────────────────

  /** 向 `to` 索取 blob（收端見 ref 但快取無）；同 hash 節流窗內不重送，記入已請求集。 */
  requestAsset(to: PubkeyHex, hash: string): void {
    if (!/^[0-9a-f]{64}$/.test(hash)) return;
    const prev = this.assetRequested.get(hash);
    const now = nowSec();
    if (prev !== undefined && now - prev < RelayChatBackend.ASSET_REQUEST_TTL_SEC) return; // 節流
    this.assetRequested.set(hash, now);
    this.publishReliable(wrapAssetRequest(hash, this.sk, to));
  }

  /** 回應 blob 請求：查本機快取命中即分塊回傳（回已知聯絡人，或自己另一台裝置＝跨裝置 backfill，ADR-0224）。 */
  private sendAssetBlob(sender: PubkeyHex, rumor: Rumor): void {
    if (sender !== this.self.pubkey && !this.contacts.some((c) => c.pubkey === sender)) return;
    const req = parseAssetRequest(rumor);
    if (!req) return;
    const blob = this.storage.loadAssetBlobs().find((b) => b.hash === req.hash);
    if (!blob) return; // 沒有就不回（收端會退回占位/字面）
    if (blob.data.length > BLOB_MAX_BYTES) return; // ADR-0226：超過傳輸能力，不做註定被丟棄的傳輸
    const parts = splitAssetChunks(blob.data);
    parts.forEach((data, seq) => {
      this.publishReliable(wrapAssetChunk({ hash: req.hash, seq, total: parts.length, data }, this.sk, sender));
    });
  }

  /** 收 blob 分塊：只收自己請求過的 hash；收齊→驗整合性→入快取→通知重繪。 */
  private receiveAssetChunk(sender: PubkeyHex, chunk: AssetChunk): void {
    // 只收「已請求」或「訊息曾引用」的 hash（ADR-0223）：擋未經參照的主動灌入。
    if (!this.assetRequested.has(chunk.hash) && !this.expectedBlobs.has(chunk.hash)) return;
    let asm = this.assetAsm.get(chunk.hash);
    if (!asm) {
      this.sweepChunkAsm();
      if (this.assetAsm.size >= 8) return; // 併發重組上限（防記憶體）
      asm = { sender, total: chunk.total, parts: new Map(), at: nowSec() };
      this.assetAsm.set(chunk.hash, asm);
    }
    if (asm.sender !== sender || asm.total !== chunk.total) return; // 塊間不一致＝丟棄
    asm.parts.set(chunk.seq, chunk.data);
    if (asm.parts.size < asm.total) return;
    this.assetAsm.delete(chunk.hash);
    const chunks: AssetChunk[] = [...asm.parts.entries()].map(([seq, data]) => ({
      hash: chunk.hash,
      seq,
      total: asm!.total,
      data,
    }));
    const data = reassembleAssetChunks(chunks); // 內含 contentHash 整合性驗證
    if (data === null) return; // 不齊/掉包
    if (!rasterWithinPixelBounds(data)) return; // ADR-0226：超大像素 GIF 不入快取
    this.assetRequested.delete(chunk.hash);
    this.expectedBlobs.delete(chunk.hash);
    const next = cacheBlobs(this.storage.loadAssetBlobs(), [{ hash: chunk.hash, data }], BLOB_CACHE_MAX);
    this.storage.saveAssetBlobs(next);
    this.handlers?.onAssetCached?.(chunk.hash);
  }

  /** 收到訊息時記下其引用的 blob hash（ADR-0223 P2b）：據此接受寄件者的主動推播。有界 FIFO。 */
  private trackExpectedRefs(text: string): void {
    for (const entry of Object.values(splitAssetManifest(text).manifest)) {
      if (!entry.ref) continue;
      if (this.expectedBlobs.size >= RelayChatBackend.EXPECTED_BLOBS_MAX) {
        const oldest = this.expectedBlobs.values().next().value;
        if (oldest !== undefined) this.expectedBlobs.delete(oldest);
      }
      this.expectedBlobs.add(entry.ref);
    }
  }

  /** 首次推播（ADR-0223 P2b）：送訊息時把引用到的 blob 主動推給對象（per 對象去重）。 */
  private pushReferencedBlobs(to: PubkeyHex, text: string): void {
    const refs = Object.values(splitAssetManifest(text).manifest)
      .map((e) => e.ref)
      .filter((r): r is string => typeof r === "string");
    if (refs.length === 0) return;
    let sent = this.sentBlobs.get(to);
    const blobs = this.storage.loadAssetBlobs();
    for (const ref of refs) {
      if (sent?.has(ref)) continue;
      const blob = blobs.find((b) => b.hash === ref);
      if (!blob) continue;
      if (blob.data.length > BLOB_MAX_BYTES) continue; // ADR-0226：超過傳輸能力，不送（維持占位）
      const parts = splitAssetChunks(blob.data);
      parts.forEach((data, seq) => {
        this.publishReliable(wrapAssetChunk({ hash: ref, seq, total: parts.length, data }, this.sk, to));
      });
      if (!sent) {
        sent = new Set();
        this.sentBlobs.set(to, sent);
      }
      sent.add(ref);
    }
  }

  /** 回收逾時未收齊的分塊重組（審查修正）：防單一聯絡人以殘缺傳輸永久佔滿 8 格。 */
  /**
   * 回收逾時的不完整重組。
   *
   * **P2（ADR-0294 §1.3）：丟棄前必須報錯。** 過去這裡是靜默 `delete`——缺一塊就
   * 「`onFileBytes` 不觸發、`onFileError` 也不觸發」，殘骸 120 秒後無聲消失。結果是
   * 寄件者看到「已送出」（ADR-0041 只保證中繼收下）、收件者什麼都沒有、**雙方都不知道**。
   * 那正是 ADR-0264 §8 為行事曆解掉的那類靜默分歧。
   *
   * 為什麼在 TTL 到期時報、而不是更早：**無法預知某一塊不會再來**（亂序、重連補抓都正常）。
   * TTL 是「等不到了」的唯一可判定時點。
   */
  private sweepChunkAsm(): void {
    const cutoff = nowSec() - RelayChatBackend.CHUNK_ASM_TTL_SEC;
    for (const [tid, asm] of this.chunkAsm) {
      if (asm.at >= cutoff) continue;
      this.chunkAsm.delete(tid);
      // 帶上缺了幾塊：使用者不需要知道 seq，但「10 塊只到 7 塊」比「失敗」有用得多。
      this.handlers?.onFileError?.(asm.sender, `file_incomplete:${asm.name}:${asm.parts.size}/${asm.total}`);
    }
    for (const [hash, asm] of this.assetAsm) if (asm.at < cutoff) this.assetAsm.delete(hash); // ADR-0223
  }

  private onFileBytes(peer: PubkeyHex, file: ReceivedFile): void {
    // 儲存槽存放（ADR-0161／審查修正）：`origin` 隨 P2P 幀本身到達 → 直接判定為存放，
    // 不進聊天訊息流、無競態。只收**名冊在世成員**（企業主端）；其餘忽略（不塞垃圾）。
    if (file.origin !== undefined) {
      // ADR-0347：儲存槽落盤需要整份位元組。工廠對帶 `origin` 的檔案回 `null`
      //（見 `RelayChatBackend` 建構 sink 之處）⇒ 這裡恆有位元組；防禦性檢查避免
      // 日後改動時靜默丟掉企業主的檔案。
      if (!file.bytes) {
        this.handlers?.onFileError?.(peer, `儲存槽檔案 ${file.id} 缺少位元組，未落盤`);
        return;
      }
      if (this.orgOwnerFlag && this.lastRoster?.members.some((m) => m.pubkey === peer && !m.supersededBy)) {
        this.handlers?.onSlotDeposit?.(peer, {
          tid: file.id,
          name: file.name,
          mime: file.mime,
          origin: file.origin,
          bytes: file.bytes,
        });
      }
      return;
    }
    const existing = this.fileMsgByTid.get(file.id);
    const msgId = existing?.msgId ?? `bf-${file.id}`;
    // P1（ADR-0294 §1.2）：這台裝置已經收過這份位元組 → **不再交付一次**。
    //
    // 中繼不因送達而刪、檔案塊訂閱是唯一會累積的儲存型 kind，所以重開 App 後 TTL 內的塊
    // 會全部再來一輪。過去這裡無條件往下走，桌面端的 `saveIncomingFile` 就再跳一次「另存新檔」。
    // 記號存在 `StoredFileMeta.received`（持久化）——`savedPath` 不能當記號，使用者可能按取消。
    if (existing && this.storage.loadMessages(existing.contact).some((m) => m.id === msgId && m.file?.received)) {
      return;
    }
    if (!existing) {
      // 位元組先到：以位元組自帶的 metadata 先建一則（sent=size＝位元組已在本機）。
      this.ensureFileMessage(
        peer,
        { tid: file.id, name: file.name, size: file.size, mime: file.mime },
        { msgId, outgoing: false, sent: file.size },
      );
    }
    // 交 App：跳「另存新檔」對話框、寫入使用者選定路徑後以 setFileSavedPath 回填（App 不保管位元組）。
    //
    // 🔴 第一個參數是**對話鍵**，不是 peer（ADR-0124）。App 拿它當 convo 用
    //（`patchFileByMsgId(prev, pk, …)`、`setFileThumb(pk, …)`），介面上它也叫 `contact`。
    // 1:1 時 peer 就是對話鍵，所以一直沒事；但**群組檔案的對話鍵是 groupId**——傳 peer
    // 會讓收到的位元組被寫進「跟那位成員的 1:1 對話」，而不是群組裡。
    const convo = existing?.contact ?? peer;
    const deliver = this.handlers?.onFileBytes;
    if (!deliver) return; // 沒有交付對象＝什麼都沒發生，**不得留下記號**（見下）
    deliver(convo, msgId, file);
    // P1：記號的語意是「位元組**確實交付給 App 了**」。因此：
    //  - 沒有 `onFileBytes` handler 時不標記；
    //  - 交付**之後**才標記。
    //
    // 第一版反過來寫（先標再交付，理由是「交付中崩潰就不會重跳另存」），把語意變成
    // 「試過了」——結果被既有測試抓到：`relay 檔案暫存` 那條裡有個 handler 為 noop 的實例
    // 先收到塊、寫下記號，真正要收檔的實例就**永遠拿不到那個檔案**。
    // 殘留風險：交付與標記之間崩潰 ⇒ 下次重開再跳一次另存。那比「永遠收不到」輕得多。
    this.storage.markFileReceived(convo, msgId);
  }

  /** 回填某檔案訊息收檔後的本機儲存路徑（ADR-0093）：App 另存完成後呼叫，持久化路徑。 */
  setFileSavedPath(contact: PubkeyHex, messageId: string, savedPath: string): void {
    this.storage.setFileSavedPath(contact, messageId, savedPath);
  }

  /**
   * 存入公司儲存槽（ADR-0161，員工端）：位元組走現有 P2P、metadata 帶 `slot` 標記——
   * 兩端不建聊天訊息、不發自封副本（自己的其他裝置無需知道）。
   */
  depositFile(to: PubkeyHex, file: OutgoingFile, origin: string): string {
    // 審查修正：儲存槽存放的 `origin` **隨 P2P file-begin 幀傳**（不再另發 relay metadata）——
    // 收端從幀本身即知是存放，消除「位元組先於 metadata 到達」的競態與 pendingSlots 無界成長。
    // 存放只在企業主在線時 P2P 直送（ADR-0161 佇列），無離線遞送需求，故不需 relay metadata。
    return this.transfer.sendFile(to, file, undefined, origin);
  }

  /**
   * 管理者佈建（ADR-0047）：以自身金鑰簽章並發布組織名冊到中繼；
   * 回傳供 relay `allowedAuthors` 佈建的 pubkey 清單。只有把此身分 pubkey 設為
   * `adminPubkey` 的成員會採用此名冊。
   */
  publishRoster(
    org: string,
    members: OrgMember[],
    policy?: OrgPolicy,
    groups?: OrgGroup[],
    profile?: { welcome?: string; workHours?: OrgWorkHours; admins?: PubkeyHex[] },
  ): PubkeyHex[] {
    // 共同管理者（ADR-0418）：用自己的金鑰簽；不能改管理者名單（admins 不寫進去），
    // 也不能把任何一位管理者移出在世成員——那份名冊會被所有人丟掉，所以直接拒絕。
    if (this.isOrgCoAdmin()) {
      const live = new Set(members.filter((m) => !m.supersededBy).map((m) => m.pubkey));
      if (!this.orgCoAdmins.every((pk) => live.has(pk))) throw new Error("roster-drops-admin");
      const doc: OrgRosterDoc = {
        org,
        members,
        ...(policy ? { policy } : {}),
        ...(groups && groups.length > 0 ? { groups } : {}),
        ...(profile?.welcome ? { welcome: profile.welcome } : {}),
        ...(profile?.workHours ? { workHours: profile.workHours } : {}),
        updatedAt: Math.max(nowSec(), (this.lastRoster?.updatedAt ?? 0) + 1),
      };
      this.client.publish(signOrgRoster(doc, this.sk));
      // 自己也照成員流程採用（通訊錄、群組、政策）；管理者名單沿用擁有者的
      this.adoptRoster({ ...doc, ...(this.orgCoAdmins.length ? { admins: [...this.orgCoAdmins] } : {}) });
      return rosterAllowlist(doc);
    }
    // ADR-0156：首份名冊發佈前排隊的入職請求（權杖已驗）自動併入，並補上聯絡人互通。
    const merged = [...members];
    if (this.pendingJoins.size > 0) {
      const queued = [...this.pendingJoins];
      this.pendingJoins.clear();
      for (const [pk, name] of queued) {
        // 審查修正：首發前才被封鎖者不得進簽章名冊/allowlist（與 handleOrgJoin 到達時的
        // isBlocked 檢查一致）——否則管理者以為封鎖了，對方仍取得公司站寫入權與全員可見。
        if (this.isBlocked(pk)) continue;
        if (!merged.some((m) => m.pubkey === pk)) merged.push({ pubkey: pk, name });
        this.ensureJoinContact(pk, name);
      }
    }
    const doc: OrgRosterDoc = {
      org,
      members: merged,
      ...(policy ? { policy } : {}),
      ...(groups && groups.length > 0 ? { groups } : {}),
      // 公司設定（ADR-0157）：歡迎詞/班表隨名冊簽章分發。
      ...(profile?.welcome ? { welcome: profile.welcome } : {}),
      ...(profile?.workHours ? { workHours: profile.workHours } : {}),
      // 共同管理者（ADR-0418）：沒給＝沿用現有名單（自動核准入職等路徑不該洗掉它）；給空陣列＝清空
      ...((profile?.admins ?? this.lastRoster?.admins)?.length ? { admins: [...(profile?.admins ?? this.lastRoster?.admins ?? [])] } : {}),
      // ADR-0156：嚴格遞增——同一秒內連續核准（多名員工同時貼碼入職）時，`updatedAt` 相同
      // 會讓 NIP-01 取代語意 tie-break 不收斂（中繼可能拒收較新份、成員端 shouldAdopt 也不採用）。
      updatedAt: Math.max(nowSec(), (this.lastRoster?.updatedAt ?? 0) + 1),
    };
    const evt = signOrgRoster(doc, this.sk);
    this.client.publish(evt);
    // 自身也記錄，避免採用自己較舊的。用驗證後的版本：共同管理者名單已清洗（不是在世成員的濾掉，ADR-0418）
    const signed = verifyOrgRoster(evt, this.self.pubkey) ?? doc;
    this.lastRoster = signed;
    this.noteOwnerRoster(signed);
    // 管理者本機立即對帳，否則因 lastRoster 已設而不會再採用自己的名冊、看不到剛發布的群。
    if (this.applyRotations(doc)) {
      // ADR-0052：管理者自身若也認得被輪替的舊 npub，一併接續。
      this.contacts = this.storage.loadContacts();
      this.emitContacts();
    }
    this.reconcileOrgGroups(doc);
    return rosterAllowlist(doc);
  }

  /**
   * 入職請求送出（ADR-0156 成員側）：名冊尚未包含自己 → 把 `{name, token}` 加密送給
   * 管理者。每次開機呼叫一次；lastRoster 只在記憶體，故已在冊者開機仍可能重送——
   * 冪等（管理者對已在冊者忽略），把「管理者離線／先建成員後發名冊」等時序全化為自癒。
   */
  private maybeSendOrgJoin(): void {
    const admin = this.orgAdminPubkey;
    if (!admin || !this.orgJoinToken) return;
    if (this.lastRoster?.members.some((m) => m.pubkey === this.self.pubkey)) return; // 已在冊
    // ADR-0163：公司帳號附上 nsec 託管（整包 E2E 給管理者）；一般工作身分不帶。
    const escrow = this.orgEscrowSelf && this.selfNsec ? { nsec: this.selfNsec } : {};
    this.publishReliable(
      wrapOrgJoin(
        { name: this.self.name, token: this.orgJoinToken, ...escrow },
        this.sk,
        admin,
        this.homeUrl ? { relayHint: this.homeUrl } : {},
      ),
    );
  }

  /**
   * 入職請求處理（ADR-0156 管理者側）：只有企業主身分、權杖相符才理會——權杖是
   * capability，撿到管理者 npub 的人不能憑空入冊。名冊已到位 → 立即核准；
   * 首份名冊尚未發佈 → 排隊（發佈時自動併入）。
   */
  private handleOrgJoin(sender: PubkeyHex, join: { name: string; token: string; nsec?: string }): void {
    if (!this.orgOwnerFlag || !this.orgInviteToken || join.token !== this.orgInviteToken) return;
    if (sender === this.self.pubkey || this.isBlocked(sender)) return;
    // ADR-0163：金鑰託管——nsec 必須對回寄件人 pubkey（防塞入他人金鑰）；相符才交 App 持久化。
    if (join.nsec) {
      try {
        if (getPublicKey(nsecDecode(join.nsec)) === sender) {
          this.handlers?.onOrgEscrow?.({ pubkey: sender, name: join.name, nsec: join.nsec, relayUrl: this.homeUrl ?? "" });
        }
      } catch {
        /* 壞 nsec：忽略託管，入職照常 */
      }
    }
    if (this.lastRoster) this.approveJoin(sender, join.name);
    else this.pendingJoins.set(sender, join.name);
  }

  /** 核准入職（ADR-0156）：併入名冊重新簽發（已在冊者跳過），並確保成為聯絡人（互送個人檔）。 */
  private approveJoin(pubkey: PubkeyHex, name: string): void {
    const r = this.lastRoster;
    if (!r) return;
    if (this.isBlocked(pubkey)) return; // 審查修正：封鎖者不核准入冊（與 handleOrgJoin 一致）
    if (!r.members.some((m) => m.pubkey === pubkey)) {
      // 公司設定（ADR-0157）一併帶上——自動核准重發不得洗掉歡迎詞/班表。
      this.publishRoster(r.org, [...r.members, { pubkey, name }], r.policy, r.groups, {
        ...(r.welcome ? { welcome: r.welcome } : {}),
        ...(r.workHours ? { workHours: r.workHours } : {}),
      });
    }
    this.ensureJoinContact(pubkey, name);
  }

  /** 現行名冊（ADR-0157，企業主）：名冊管理視窗預填用；未發佈/找回前為 null。 */
  currentRoster(): OrgRosterDoc | null {
    return this.lastRoster;
  }

  /**
   * 組織保留政策的外層過期（ADR-0160）：名冊政策有 `messageTtlDays` 才蓋
   * （成員＝採用的名冊；企業主＝自己發佈的名冊）；未設回空物件（沿用預設 7 天）。
   */
  private orgExpiration(now: number): { expiration: number } | Record<string, never> {
    const ttl = policyTtlSeconds(this.lastRoster?.policy);
    return ttl !== undefined ? { expiration: now + ttl } : {};
  }

  /** 新成員直接成為管理者的聯絡人（帶名冊名，非 shortNpub），並清掉可能先到的訊息請求。 */
  private ensureJoinContact(pubkey: PubkeyHex, name: string): void {
    if (this.isBlocked(pubkey) || this.contacts.some((c) => c.pubkey === pubkey)) return;
    this.storage.addContact({ pubkey, name });
    this.storage.removeRequest(pubkey);
    this.contacts = this.storage.loadContacts();
    this.requests = this.storage.loadRequests();
    this.resubscribe();
    this.emitContacts();
    this.emitRequests();
    this.sendProfileTo(pubkey); // 名字/頭像（ADR-0061/0154）立即互通
  }

  createGroup(name: string, memberPubkeys: PubkeyHex[]): void {
    // 去重（審查發現）：`Set` 保序，自己排第一。原本只濾掉自己、**不去重**，於是
    // (a) 重複的 pubkey 會計入人數上限 ⇒ 15 個不同的人可能因為傳了重複而被擋；
    // (b) 重複成員會留在清單裡 ⇒ **扇出對同一個人送兩次**（既有問題，一併修）。
    const members = [...new Set([this.self.pubkey, ...memberPubkeys])];
    // 人數上限（ADR-0303 A3：N=15）。per-device session 後一則群訊扇出為 O(N×D)，
    // 而中繼實際負載**未量測** ⇒ 先緊後放寬（可逆），不先寬後收緊（那是拿走使用者已有的東西）。
    // ⚠ **不建立**而非默默裁掉超額成員——裁掉是**靜默的資料損失**：
    // 使用者以為那些人在群裡，實際上不在。
    // ⚠ 只擋新增：既有超額群組（舊版沒有上限）完全不受影響。
    if (groupSizeExceeded(members.length)) return;
    const group: Group = this.stampAt({ id: newGroupId(), name: name.trim() || "群組", admin: this.self.pubkey, members });
    this.storage.saveGroup(group);
    this.groups = this.storage.loadGroups();
    for (const m of members) if (m !== this.self.pubkey) this.ensureContact(m);
    const control: GroupControl = {
      type: "group-create",
      id: group.id,
      name: group.name,
      admin: group.admin,
      members,
    };
    this.publishControl(control, members.filter((m) => m !== this.self.pubkey));
    this.emitGroups();
  }

  sendGroupMessage(groupId: string, text: string, mentions?: PubkeyHex[], replyTo?: string, alsoMain?: boolean): void {
    const group = this.groups.find((g) => g.id === groupId);
    if (!group) return;
    if (!canPostToGroup(group, this.self.pubkey)) return; // 公告群僅管理者可發（ADR-0049）
    // 只保留確實在群內的提及對象（避免對非成員扇出 p-tag）。
    const validMentions = mentions?.filter((pk) => group.members.includes(pk)) ?? [];
    // id＝內層 rumor id：**跨成員一致**（外層 wrap id 每人不同），送達/已讀回條才對得回來（ADR-0095）。
    const now = nowSec(); // 同一個送出時間寫進 rumor 也當本機 `at`（ADR-0108）
    const wrapped = wrapGroupMessage(text, this.sk, this.self.pubkey, group, {
      now,
      ...this.orgExpiration(now), // ADR-0160：組織保留政策
      ...(this.homeUrl ? { relayHint: this.homeUrl } : {}),
      ...(validMentions.length > 0 ? { mentions: validMentions } : {}),
      ...(replyTo ? { replyTo } : {}),
      ...(replyTo && alsoMain ? { alsoMain: true } : {}),
      ...this.fsRetargetGroup(), // ADR-0320 逐位成員決定；ADR-0326 順帶用 seal 層送出我的 EK
    });
    this.seenMsg.add(wrapped.id);
    const id = wrapped.id;
    const extra = {
      sender: this.self.pubkey,
      ...(replyTo ? { replyTo } : {}),
      ...(replyTo && alsoMain ? { alsoMain: true } : {}),
    };
    const status = "sending" as const;
    const message = { id, contact: groupId, outgoing: true, text, at: now * 1000, status, ...extra };
    this.storage.appendMessage(message);
    this.handlers?.onMessage(groupId, { id, outgoing: true, text, at: message.at, status, ...extra });
    // 扇出腿計狀態（ADR-0095）；另含一份自封副本讓自己的其他裝置也看得到（ADR-0107）。
    this.publishWrapped(groupId, id, wrapped);
    // ADR-0223 P2b：把引用到的 blob 推給每位成員（per 成員去重；無群播故逐一）。
    for (const m of group.members) if (m !== this.self.pubkey) this.pushReferencedBlobs(m, text);
  }

  /**
   * 群控扇出（ADR-0107）：收件人一律**外加自己**。
   *
   * 沒有這一步，自己的其他裝置**不知道群組存在**——`receiveGroup` 會以「未知群組」丟棄
   * 群訊的自封副本，讓群訊自封形同無效（群控只發給成員，從不含自己）。
   *
   * 另一台裝置由 `applyControl` 以 `from = 自己` 處理，語意自然正確：建群時 admin 就是自己；
   * 離群 → 那台也離群；增/刪成員 → 那台同步收斂。皆為冪等。
   */
  private publishControl(control: GroupControl, recipients: PubkeyHex[]): void {
    const hint = this.homeUrl ? { relayHint: this.homeUrl } : {};
    for (const evt of wrapGroupControl(control, this.sk, [...recipients, this.self.pubkey], hint)) {
      this.publishReliable(evt);
    }
  }

  /**
   * 送出一則訊息的全部 Gift Wrap（ADR-0107）。
   *
   * 送出狀態**只追蹤定址給對方的 wrap**（`events`）：`sent` 的語意是「已進中繼、在往對方的路上」。
   * 若把自封副本也算進去，會出現「只有自封副本成功、給對方的那份失敗」卻標成 `sent` 的謊報。
   * 自封副本因此是 best-effort——它的 event id 不在 `fanout` 裡，放棄時 `markFailed` 找不到、
   * 自然不影響狀態。
   */
  /**
   * 建立/修改/取消共享行程（ADR-0263）。`groupId` 給群組行程，`contact` 給 1:1。
   *
   * **主揪權威**：`action` 為 `update`／`cancel` 時，只有原主揪送出的才會被收端採納
   * （`applyCalendarChange` 是執行點）；這裡也先擋一次，避免送出注定被忽略的事件。
   *
   * 回傳行程 id（`create` 時為新 id）；無法送出回 undefined。
   */
  calendarPublish(
    target: { groupId: string } | { contact: PubkeyHex },
    input: CalendarEventInput,
    opts: { action?: CalendarAction; eventId?: string } = {},
  ): string | undefined {
    const action = opts.action ?? "create";
    const now = nowSec();
    if (action !== "create") {
      const existing = this.storage.loadCalendar().find((e) => e.id === opts.eventId);
      if (!existing || existing.organizer !== this.self.pubkey) return undefined; // 非主揪：不送
    }
    const wrapped = "groupId" in target
      ? (() => {
          const group = this.groups.find((g) => g.id === target.groupId);
          if (!group) return undefined;
          return wrapGroupCalendarEvent(input, this.sk, group, {
            now,
            action,
            ...(opts.eventId ? { eventId: opts.eventId } : {}),
            ...this.orgExpiration(now),
            ...this.fsRetarget(), // ADR-0318：加密到各成員的 EK；rumor 不動（id 是 RSVP 的對應鍵）
          });
        })()
      : wrapCalendarEvent(input, this.sk, target.contact, {
          now,
          action,
          ...(opts.eventId ? { eventId: opts.eventId } : {}),
          ...this.orgExpiration(now),
          ...this.fsRetarget(), // ADR-0318
        });
    if (!wrapped) return undefined;

    const id = action === "create" ? wrapped.id : opts.eventId!;
    // 先落本機（本機是真實來源，ADR-0263 §1.2）——送出成功與否不影響自己看得到。
    this.applyCalendar({
      id,
      action,
      title: input.title,
      start: input.start,
      ...(input.end !== undefined ? { end: input.end } : {}),
      ...(input.location ? { location: input.location } : {}),
      ...(input.description ? { description: input.description } : {}),
      ...("groupId" in target ? { groupId: target.groupId } : {}),
      organizer: this.self.pubkey,
      updatedAt: now,
    }, "contact" in target ? target.contact : undefined);

    for (const evt of wrapped.events) this.publishReliable(evt);
    this.publishReliable(wrapped.selfCopy); // 自己的其他裝置（ADR-0107）
    return id;
  }

  /**
   * 回覆某行程（ADR-0263）。送給誰由 {@link rsvpAudience} 決定——大群只送主揪，
   * 把每輪從 O(N²) 降回 O(N)（見 core `calendar.ts` 的說明）。
   */
  calendarRsvp(eventId: string, status: RsvpStatus): void {
    const event = this.storage.loadCalendar().find((e) => e.id === eventId);
    if (!event) return;
    const members = event.groupId
      ? (this.groups.find((g) => g.id === event.groupId)?.members ?? [])
      : [event.organizer, event.contact ?? "", this.self.pubkey].filter(Boolean);
    const now = nowSec();
    const audience = rsvpAudience(members, event.organizer, this.self.pubkey);
    const wrapped = wrapCalendarRsvp(eventId, status, this.sk, audience, {
      now,
      ...(event.groupId ? { groupId: event.groupId } : {}),
      ...this.orgExpiration(now),
      ...this.fsRetarget(), // ADR-0318
    });
    this.storage.setCalendarRsvp(eventId, this.self.pubkey, status, now);
    this.handlers?.onCalendar?.(this.storage.loadCalendar());
    for (const evt of wrapped.events) this.publishReliable(evt);
    this.publishReliable(wrapped.selfCopy);
  }

  /**
   * 補送未送達的行程邀請（ADR-0263 §1.5／ADR-0264 §9）。
   *
   * ## 為什麼需要這個
   *
   * 中繼只保存 7 天（ADR-0065）。「約三個月後的事、對方離線 8 天」＝ gift wrap 過期 →
   * **對方永遠收不到這個邀請**，而群組以為事情講定了、沒有任何訊號顯示他少了東西。
   * 這是行事曆與聊天訊息的真正差異：**資料的有效期比傳輸的 TTL 長**。
   * Outbox（ADR-0041）不覆蓋這個——它保證的是「中繼收下了」，不是「對方拿到了」。
   *
   * ## 判斷「還沒拿到」
   *
   * `delivered` 沒有他，且他也沒 RSVP（有回覆＝顯然拿到了，那是更強的證據）。
   * 只補**未來**的行程——過去的補了也沒意義。
   */
  /**
   * 開機清理過期行程（ADR-0264 §10）。**光靠寫入路徑不夠**——一筆過去行程會隨時間變舊，
   * 但沒有任何寫入會碰到它；不在開機掃一次，過去的行程就只增不減。
   */
  /**
   * 開機清一次過久的過去行程（ADR-0264 §10）。
   * 只在真的清到東西時才回推 UI——沒清到就沒有狀態變化，不必多一次 render。
   */
  private pruneCalendarOnStart(): void {
    if (this.storage.pruneCalendar(nowSec()) > 0) this.handlers?.onCalendar?.(this.storage.loadCalendar());
  }

  private resendCalendarTo(pubkey: PubkeyHex): void {
    const now = nowSec();
    for (const e of this.storage.loadCalendar()) {
      if (e.organizer !== this.self.pubkey) continue; // 只有主揪補送自己的
      if ((e.end ?? e.start) < now) continue; // 過去的不補
      if (e.delivered?.[pubkey] !== undefined || e.rsvps?.[pubkey] !== undefined) continue; // 已拿到
      // 群組行程只補給仍在群內的人；1:1 只補給那位對象。
      if (e.groupId) {
        if (!this.groups.find((g) => g.id === e.groupId)?.members.includes(pubkey)) continue;
      } else if (e.contact !== pubkey) continue;
      // 節流：同一個 (行程, 對象) 在窗內只補一次。對方是舊版客戶端／不回回條時，
      // 這條是唯一擋住「每次上線都重送」的東西。記憶體即可——重啟後至多多補一次。
      const key = `${e.id}|${pubkey}`;
      const last = this.calResent.get(key) ?? 0;
      if (Date.now() - last < CALENDAR_RESEND_THROTTLE_MS) continue;
      this.calResent.set(key, Date.now());
      const wrapped = wrapCalendarEvent(
        {
          title: e.title,
          start: e.start,
          ...(e.end !== undefined ? { end: e.end } : {}),
          ...(e.location ? { location: e.location } : {}),
          ...(e.description ? { description: e.description } : {}),
        },
        this.sk,
        pubkey,
        // `now` 與 `groupId` 都必須還原成原件的值——rumor 的雜湊就是行程 id，
        // 差一個 tag 或差一秒，補送出去的就是「另一個行程」而不是同一個。
        { now: e.updatedAt, ...(e.groupId ? { groupId: e.groupId } : {}), ...this.orgExpiration(now) },
      );
      // ⚠ 只送給他那一份，**不送自封副本**——自封副本會在自己的其他裝置上被當成新建，
      // 而 `updatedAt` 沿用原值故不會覆蓋內容，但白白多一顆事件。
      for (const evt of wrapped.events) this.publishReliable(evt);
    }
  }

  /** 目前所有行程（依 start 升冪）。 */
  calendarList(): StoredCalendarEvent[] {
    return this.storage.loadCalendar();
  }

  /**
   * 設定提醒提前量（ADR-0266）。**這個方法刻意什麼網路動作都不做**——ADR-0263 §1.4 給
   * 提醒畫的紅線就是零中繼成本，而提醒設定本來就只是自己的事（也不能進 rumor，否則會
   * 改變行程 id）。
   */
  calendarRemind(eventId: string, lead: number | undefined): void {
    this.storage.setCalendarReminder(eventId, lead);
    this.handlers?.onCalendar?.(this.storage.loadCalendar());
  }

  /**
   * 掃一次到期的提醒（ADR-0266）。由**一個週期 tick** 驅動，而不是每筆行程一個
   * `setTimeout`——後者對「三個月後」的行程是壞的：`setTimeout` 的延遲是 32 位元毫秒
   * （上限約 24.8 天），超過就溢位成**立刻觸發**，於是三個月後的會議在你設定的當下就叫你。
   *
   * 開機時也跑一次：App 關著錯過的提醒，開起來若還在寬限窗內仍該說一聲。
   */
  private sweepReminders(): void {
    const due = dueReminders(this.storage.loadCalendar(), nowSec(), this.self.pubkey);
    if (due.length === 0) return;
    for (const e of due) {
      // 先記再發：發送端若丟例外，也不該讓同一個提醒每個 tick 重來一次。
      this.storage.markCalendarReminded(e.id, e.start);
      this.handlers?.onCalendarReminder?.(e);
    }
    this.handlers?.onCalendar?.(this.storage.loadCalendar());
  }

  /**
   * 套用一則行程變更到本機（權威與新舊判定在 core 的 `applyCalendarChange`）。
   * 收端與自己送出時共用同一條路——**兩邊分歧就是 bug 的溫床**。
   */
  private applyCalendar(incoming: CalendarEvent, contact?: PubkeyHex): void {
    const existing = this.storage.loadCalendar().find((e) => e.id === incoming.id);
    const next = applyCalendarChange(existing as CalendarEvent | undefined, incoming);
    if (next === undefined) return; // 忽略（非主揪／較舊／無原行程）
    if (next === null) {
      this.storage.removeCalendarEvent(incoming.id);
    } else {
      this.storage.upsertCalendarEvent({
        id: next.id,
        title: next.title,
        start: next.start,
        ...(next.end !== undefined ? { end: next.end } : {}),
        ...(next.location ? { location: next.location } : {}),
        ...(next.description ? { description: next.description } : {}),
        ...(next.groupId ? { groupId: next.groupId } : {}),
        ...(contact ? { contact } : {}),
        organizer: next.organizer,
        updatedAt: next.updatedAt,
      });
    }
    this.handlers?.onCalendar?.(this.storage.loadCalendar());
  }

  private publishWrapped(convo: string, messageId: string, wrapped: WrappedMessage): void {
    this.trackFanout(convo, messageId, wrapped.events);
    for (const evt of wrapped.events) this.publishReliable(evt);
    this.publishReliable(wrapped.selfCopy);
  }

  /**
   * 追蹤扇出的送出狀態（ADR-0095）：把每個 wrap 的 event id 對回同一則訊息。
   * 任一 OK → `sent`（樂觀：至少進了中繼）；全部放棄 → `failed`。
   * 1:1 亦走此路（events 長度為 1），與群訊語意相同。
   */
  private trackFanout(convo: string, messageId: string, events: NostrEvent[]): void {
    if (events.length === 0) {
      this.setMsgStatus(convo, messageId, "failed"); // 無其他成員可送＝送不出去
      return;
    }
    const state = { convo, messageId, pending: events.length, ok: false };
    for (const evt of events) this.fanout.set(evt.id, state);
  }

  leaveGroup(groupId: string): void {
    const group = this.groups.find((g) => g.id === groupId);
    if (!group) return;
    // 含自己（ADR-0107）：在一台裝置離群 → 自己的其他裝置也離群。
    this.publishControl({ type: "group-leave", id: groupId }, group.members.filter((m) => m !== this.self.pubkey));
    this.tombstone("groups", groupId); // ADR-0242：離群 → 跨裝置傳播（修離群復活）
    this.storage.removeGroup(groupId);
    this.groups = this.storage.loadGroups();
    this.emitGroups();
  }

  /** 管理者新增群組成員（M9 成員管理）：既有成員收 group-add、新成員收 group-create 以實例化群。 */
  addGroupMember(groupId: string, pubkey: PubkeyHex): void {
    const group = this.groups.find((g) => g.id === groupId);
    if (!group || group.admin !== this.self.pubkey) return; // 僅管理者可管理成員
    if (group.org) return; // 組織群由名冊權威管理（ADR-0049），不手動增/移
    if (group.members.includes(pubkey)) return;
    const members = [...group.members, pubkey];
    this.storage.saveGroup({ ...group, members });
    this.groups = this.storage.loadGroups();
    this.ensureContact(pubkey);
    // 新成員補送既有行程（ADR-0264 §9）：無伺服器端房間＝沒有歷史重播（ADR-0027），
    // 不補的話新成員的行事曆就是空的，而群組以為他知道。
    this.resendCalendarTo(pubkey);
    const hint = this.homeUrl ? { relayHint: this.homeUrl } : {};
    // 既有成員 ＋ 自己的其他裝置（ADR-0107）收 group-add。
    this.publishControl(
      { type: "group-add", id: groupId, member: pubkey },
      group.members.filter((m) => m !== this.self.pubkey),
    );
    // 新成員尚無此群，送 group-create 讓其實例化（帶完整成員清單）。不含自己：我已有此群。
    const create: GroupControl = { type: "group-create", id: groupId, name: group.name, admin: this.self.pubkey, members };
    for (const evt of wrapGroupControl(create, this.sk, [pubkey], hint)) this.publishReliable(evt);
    this.emitGroups();
  }

  /** 管理者移除群組成員（M9）：所有原成員（含被移除者）收 group-remove。 */
  removeGroupMember(groupId: string, pubkey: PubkeyHex): void {
    const group = this.groups.find((g) => g.id === groupId);
    if (!group || group.admin !== this.self.pubkey) return; // 僅管理者
    if (group.org) return; // 組織群由名冊權威管理（ADR-0049），不手動增/移
    if (pubkey === this.self.pubkey) return; // 管理者自身請用離開/解散
    if (!group.members.includes(pubkey)) return;
    const members = group.members.filter((m) => m !== pubkey);
    this.storage.saveGroup({ ...group, members });
    this.groups = this.storage.loadGroups();
    // 收件人含被移除者（令其客戶端退群）與自己的其他裝置（ADR-0107）。
    this.publishControl(
      { type: "group-remove", id: groupId, member: pubkey },
      group.members.filter((m) => m !== this.self.pubkey),
    );
    this.emitGroups();
  }

  startCall(to: PubkeyHex, media: CallMedia): void {
    this.call.startCall(to, media);
  }
  acceptCall(): void {
    this.call.accept();
  }
  rejectCall(): void {
    this.call.reject();
  }
  hangupCall(): void {
    this.call.hangup();
  }
  /** 視訊畫質檔位（ADR-0337）：通話中即時生效，無通話時記住供下一通。 */
  setVideoQuality(quality: VideoQuality): void {
    this.call.setVideoQuality(quality);
  }
  /** 通話中改自己這一方的型態（ADR-0338）；不會讓對端開鏡頭。 */
  setCallMedia(media: CallMedia): void {
    this.call.setLocalMedia(media);
  }
  /** 這通能不能改型態（ADR-0338 §4）：舊版對端沒有視訊 m-line 就不行。 */
  canChangeCallMedia(): boolean {
    return this.call.canChangeMedia();
  }
  /** 切換鏡頭（ADR-0339）：手機翻面或桌面選裝置。 */
  setCamera(selection: CameraSelection): void {
    this.call.setCamera(selection);
  }

  sendTyping(to: PubkeyHex): void {
    // F5 卸載：P2P 通道已開時走 Data Channel，否則退回中繼。
    if (this.transfer.sendTyping(to)) return;
    this.publishAddressed(createTyping(this.sk, to));
  }

  /**
   * 收檔落盤工廠（ADR-0347）。平台傳 `false` 即關閉；無 OPFS 亦回 undefined。
   * 儲存槽檔案（帶 `origin`，ADR-0161）永遠走記憶體——企業主端要整份位元組才落得了盤。
   */
  private buildFileSink(enabled: boolean | undefined, custom: OpenFileSink | undefined): OpenFileSink | undefined {
    if (enabled === false) return undefined;
    const factory = custom ?? opfsFileSink();
    if (!factory) return undefined;
    return (meta) => (meta.origin !== undefined ? null : factory(meta));
  }

  /** 開啟對話時主動建立 P2P 通道（讓後續輸入中等狀態可卸載中繼）。 */
  connectPeer(to: PubkeyHex): void {
    if (this.isBlocked(to)) return;
    // 直連是盡力而為（ADR-0210）：沒有 WebRTC 的環境（node 測試、CLI）不建，也不丟例外到 UI
    if (typeof RTCPeerConnection === "undefined") return;
    this.transfer.connect(to);
  }

  /** 重測與某聯絡人的 ICE 路徑（ADR-0344）：直連／經 TURN 中繼／判不出來。 */
  refreshIcePath(to: PubkeyHex): Promise<IcePath> {
    return this.transfer.refreshIcePath(to);
  }

  /**
   * 送檔前的把關（ADR-0344 §後續行動 1）：大檔會不會經 TURN 中繼送出？
   *
   * ⚠ **不涵蓋走 relay 暫存的企業檔案**（ADR-0162）——那條路徑根本不碰 TURN，而且上限
   * `relayFilesMaxMb` ≤ 16 MB，遠低於本門檻，故不可能同時成立，無需特別排除。
   */
  async checkFileSend(to: PubkeyHex, sizeBytes: number): Promise<RelayFileWarning | null> {
    // 群組（ADR-0124）：`to` 是 groupId，位元組逐一扇出給每位成員（自己除外）。
    const group = this.groups.find((g) => g.id === to);
    const targets = group ? group.members.filter((m) => m !== this.self.pubkey) : [to];
    const paths = await Promise.all(targets.map((pk) => this.transfer.refreshIcePath(pk)));
    return relayFileWarningFor(sizeBytes, paths);
  }

  sendNudge(to: PubkeyHex): void {
    this.publishAddressed(createNudge(this.sk, to)); // ADR-0120：封裝，不再用真名廣播指名事件
  }

  stop(): void {
    for (const timer of this.indexCloseTimers) clearTimeout(timer);
    this.indexCloseTimers.clear();
    if (this.heartbeatTimer) clearTimeout(this.heartbeatTimer);
    if (this.npSealedTimer !== undefined) clearTimeout(this.npSealedTimer);
    if (this.renderTimer) clearInterval(this.renderTimer);
    if (this.pumpTimer) clearInterval(this.pumpTimer);
    if (this.snapTimer) clearInterval(this.snapTimer);
    if (this.remindTimer) clearInterval(this.remindTimer);
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.retireTimer !== undefined) clearTimeout(this.retireTimer);
    if (this.scrubTimer !== undefined) clearTimeout(this.scrubTimer);
    this.scrubTimer = undefined;
    this.scrubAt = undefined;
    this.outbox.clear();
    this.transfer.close();
    this.call.close();
    // **關閉所有中繼連線**（ADR-0119）。舊版只清計時器、不關 socket——而 `close()` 是**唯一**
    // 會設 `stopped = true` 的地方，於是登出/切換身分後那些 WebSocket 會**永遠自動重連**。
    // 行動端每次登入都先 `stop()` 再建新後端 → 孤兒 socket 隨身分切換累積。
    this.client.close?.();
    this.homeClosed = true;
    for (const client of this.relayPool.values()) client.close?.();
    this.relayPool.clear();
    for (const client of this.publicInboxClients.values()) client.close?.();
    this.publicInboxClients.clear();
    this.handlers = null;
  }
}
