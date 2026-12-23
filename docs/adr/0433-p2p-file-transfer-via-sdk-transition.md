# 0433. P2P 檔案傳輸改用 SDK 的 transfer：線上格式過渡

- 狀態：已接受 (Accepted)——使用者 2026-12-23 同意
- 日期：2026-12-23
- 相關文件：ADR-0093（檔案持久化）、ADR-0124（群組傳檔共用 tid）、ADR-0161（儲存槽 `origin`）、ADR-0162（組織檔案經 relay 分塊）、
  ADR-0213（直連晶片）、ADR-0342／0344（TURN 成本把關、ICE 路徑）、ADR-0345／0346／0347／0349（串流、惰性來源、收檔落盤、Tauri 原生暫存）、
  ADR-0355（續傳與整檔校驗）、ADR-0363（收檔進度）、ADR-0384（信令碰撞）、ADR-0432（重複清單結論）；
  cinderous-sdk ADR 0009（PeerNode）、0015（`FileTransfer`）、0026（`StreamTransfer`）、0147（配對 kind 三階段過渡）、0149（`CallManager`、ICE 路徑）

## 背景與問題

ADR-0432 把「P2P 檔案傳輸」列為另開 ADR：App 與 SDK 各有一套，線上格式不相容。
App 已經用 `@cinderous/client` v0.95.0。信令（kind 21000）與 relay 檔案塊（1060／43）早就轉出 SDK 的實作（`packages/core/src/signaling.ts`、`file-relay.ts`）。
剩下的重複是 **DataChannel 上的檔案協定**：App 的 `packages/core/src/datachannel.ts` 加 `packages/engine/src/backend/webrtc.ts`，
對上 SDK 的 `src/transfer/*` 加 `src/peer/peer-node.ts`。

新舊版 App 會同時在線很久。換格式時，舊版對新版、新版對舊版都要能傳檔，而且舊版不能因為收到看不懂的位元組而在對話裡跳 ⚠。

### 線上差異（逐項查過程式碼）

行號是 2026-12-23 的工作樹。App 路徑相對 Cinder repo；SDK 路徑相對 cinderous-sdk-dev。

| 項目 | App（現行） | SDK | 相容？ |
|---|---|---|---|
| 信令 kind 與格式 | kind 21000，NIP-59，JSON `Signal`；直接用 SDK 的 `createSignal`／`readSignal`（`packages/core/src/signaling.ts:3-15`，`webrtc.ts:311,332,448`） | 同一個 `SDP_SIGNAL_KIND = 21000` 與 `sealAndWrap`（`src/protocol/signaling.ts:7,45-59`，`src/peer/peer-node.ts:389-401`） | **相同**。SDP 層談得起來 |
| 信令訂閱 | `relay-backend.ts:1376` 訂 21000，交給 `WebRtcTransfer.onSignalEvent`（`relay-backend.ts:2990-2991`） | `PeerNode` 自己訂 21000 與 20079（`peer-node.ts:216`） | 同一個 App 裡兩者並存會**搶同一顆 offer** |
| 碰撞（glare）誰讓步 | 公鑰**較大**的讓步（`webrtc.ts:457-463`，ADR-0384） | 公鑰**較小**的讓步（`peer-node.ts:496-497`） | **相反** |
| DataChannel label | `"buddy"`，預設選項（`webrtc.ts:436`） | `"cinderous"`，`ordered: true`（`peer-node.ts:247`） | 兩邊收方都不看 label（`webrtc.ts:429`，`peer-node.ts:300-302`） |
| 通道上的框 | 不分框。控制訊息是 JSON 字串；分塊是二進位（`datachannel.ts:588-593`） | 每則訊息先切成 17 位元組框頭的框：`[0]=版本 1`、8 位元組訊息 id、序號、總數（`src/peer/frames.ts:1-16`）；字串一律丟掉（`peer-node.ts:323`） | **不相容** |
| 檔案訊息 | `file-begin`／`file-resume`／`file-end` JSON（`datachannel.ts:8-50`），協定版本 `v=2`（`datachannel.ts:56`） | `FileTransfer`：`0xCF`＋類型 1–6（offer／accept／reject／chunk／end／done）（`src/transfer/file-transfer.ts:4-10`）；`StreamTransfer`：`0xCB`＋線路版本 1＋紀錄（`src/transfer/stream.ts:5-14,21-23`） | **不相容** |
| 分塊框 | `[0x01][idLen][id ASCII][seq u32 BE][資料]`（`datachannel.ts:61,72-83`） | `0xCF`：`[0xCF][4][id 16 B][offset u64 BE][資料]`（`file-transfer.ts:8,254-259`）；`0xCB`：DATA 紀錄 `[索引 u32][位移 u64][資料]`（`stream.ts:13`） | **不相容** |
| 分塊大小 | 16,384 B（`webrtc.ts:126`） | `FileTransfer` 64 KiB（`file-transfer.ts:27`）；`StreamTransfer` 64 KiB、累積 64 KiB 才送一則（`stream.ts:25,27`）；`PeerNode` 再切成 16 KiB 框（`frames.ts:9`） | 不同 |
| 傳輸 id | App 產生的 ASCII，`f<毫秒>_<序號>`（`webrtc.ts:282-284`）；群組共用同一個（ADR-0124） | `FileTransfer` 只收 32 字元小寫 hex（`file-transfer.ts:167,229`）；`StreamTransfer` 收 `[A-Za-z0-9._:-]{1,128}`（`stream.ts:58`） | App 的 tid 進得了 `StreamTransfer`，進不了 `FileTransfer` |
| 握手 | 送方送 `file-begin` 就開始送分塊；只有重試時等 `file-resume` 400 ms（`webrtc.ts:120,667-673`） | `FileTransfer`：offer 後等 accept 最多 30 秒（`file-transfer.ts:33,232-236`）；`StreamTransfer`：OPEN 等 15 秒、READY、逐檔 HAVE（`stream.ts:41`） | 不同 |
| 整檔校驗 | SHA-256 hex，`file-end`；**只在對方回過 `file-resume` v≥2 時才送**（`webrtc.ts:587-590,692`）。收方由 sink 算（`datachannel.ts:871-887`） | `FileTransfer`：一定送 end，收方回 done，送方收到才算完成（`file-transfer.ts:264-268`）；`StreamTransfer`：送前就要知道 `sha256`（`stream.ts:144-152`） | 不同 |
| 背壓 | 1 MiB 高水位＋`bufferedamountlow` 事件＋250 ms 保險計時器（`webrtc.ts:125,137,652-663`） | `PeerNode` 4 MiB 高水位、每 10 ms 輪詢（`peer-node.ts:36,312`）；`StreamTransfer` 另有收方給的 4 MiB 信用視窗（`stream.ts:29`） | 不同（不影響互通） |
| P2P 打不通時 | 不自動改道。檔案只走 P2P；只有組織政策 `relayFilesMaxMb` 時改走 relay 分塊 1060／43（`relay-backend.ts:4737-4782`，ADR-0162） | 8 秒沒開或 ICE failed，整條通道改走 kind 20079 中繼框（`peer-node.ts:24,26,335-337`），每分鐘預設 100 框（約每秒 80 KB） | **語意不同** |
| 走中繼的大檔 | 經 TURN（或判不出）且 > 50 MB 時**提示**、不擋（`file-gate.ts:32,49-57`） | `relayed-websocket`（20079）且 > 20 MB 時**丟例外**（`file-transfer.ts:225-227`，`peer-node.ts:34`）；不分辨 TURN | 不同的「中繼」 |
| 收方上限 | 會落盤 1 GiB、不落盤 100 MiB、< 8 MiB 不落盤、同時 16 檔（`datachannel.ts:485-490`） | `FileTransfer` 100 MB 且最後整檔讀進記憶體（`file-transfer.ts:29,105-108`）；`StreamTransfer` 進儲存 64 GiB、≤ 1 MiB 留記憶體（`stream.ts:31,33`） | 不同 |
| 續傳 | 收方問宿主 `resumeOffset`，對齊分塊邊界，回 `file-resume`（`datachannel.ts:741-776`）；送方中斷後重排最多 3 次（`webrtc.ts:123,645-650`） | `FileTransfer`：`PartialFileStore.size(id)`，續傳時把已收部分**整份讀回**重算雜湊（`file-transfer.ts:362-368`）；`StreamTransfer`：`readRange` 分段重算（`stream.ts:1020-1029`） | 不同 |
| 暫存 | `FileSink.write(offset, chunk)`，可隨機位移寫（`datachannel.ts:205-220`）；OPFS `cinder-inbox/<tid>.part`（`packages/engine/src/storage/opfs-file-sink.ts:22-28`）；Tauri 原生暫存（`apps/desktop/src/native/inbox-sink.ts:17-20`） | `append` 只能從 0 連續寫（`file-transfer.ts:62-71`）；`StreamingFileStore` 鍵是**整檔 SHA-256**（`stream.ts:991,1020`），可選 `commit`、`localPath`（`stream.ts:75-89`） | 鍵與寫法都不同，舊的半截檔接不上新格式 |

### 混用時實際會發生什麼

信令相同，所以舊版 App 的 `WebRtcTransfer` 和新版的 `PeerNode` **連得上**。問題出在通道上：

- 舊版 App 收到 SDK 的框：二進位一律當分塊解（`datachannel.ts:590-592`）。框頭第一個位元組 `0x01` 剛好等於 App 的分塊類型，
  解出隨機的 id ⇒ `未知檔案分塊 id`（`datachannel.ts:685`）⇒ `onFileError`（`relay-backend.ts:942`）⇒ 對話裡跳一行 ⚠（`apps/desktop/src/App.tsx:1592-1595`）。
- SDK 收到 App 的訊息：字串直接丟（`peer-node.ts:323`）。App 的分塊第一個位元組也是 `0x01`，會被當成框；框頭欄位是 App 的 id 字元與序號。
  推測多半因總數過大被丟掉，或留在組裝器裡 60 秒後清掉（`frames.ts:18-20,53-57`）。**實際行為未確認**，沒有寫測試跑。
- 另一條通道路線也不行：舊版的 `ondatachannel` 會**蓋掉** `peer.dc`（`webrtc.ts:429,465`）。對舊版多開一條 `"cinderous"` 通道，舊版的輸入中、在線、傳檔都會跑到新通道上壞掉。

### SDK 缺、App 需要的東西

| App 需要 | SDK 現況 | 放哪裡 |
|---|---|---|
| OPFS 收檔暫存（ADR-0347） | 只有 `StreamingFileStore` 介面與記憶體實作 | **App**。平台相關；寫一個 OPFS 版 `StreamingFileStore`（`append`＝寫在目前大小、`readRange`、`commit`） |
| Tauri 原生暫存（ADR-0349） | 同上；`localPath`（SDK ADR 0089）剛好對得上「另存時只 rename」 | **App**。Rust 端 `inbox::valid_handle` 要收 SHA-256 檔名（**未確認**現行規則收不收 64 字元 hex） |
| 不落盤時的 100 MiB 上限、< 8 MiB 留記憶體 | `inlineBytes`、`maxEntryBytes` 可設；沒有 store 就拒收大檔 | **App** 設定。沒有 OPFS（私密模式）時要給一個有上限的記憶體 store，才不會從「收得到」退成「拒收」 |
| 儲存槽 `origin` 檔一律在記憶體（ADR-0161） | `inlineBytes` 是每個 `purpose` 一個值 | **App**。用另一個 `purpose` 處理儲存槽檔 |
| TURN 成本提示（50 MB，分 relay／unknown，只提示）（ADR-0342／0344） | `FileTransfer` 的 20 MB 只看 20079、而且是丟例外；SDK 已有 `IcePathTracker`（`src/call/ice-path.ts`，SDK ADR 0149） | 提示政策**留 App**（產品決定）。`ice-path.ts` 可另案改轉出 SDK 的 |
| 進度（ADR-0363），每 150 ms 節流 | `StreamTransfer` 送方 `onProgress`、收方 `onProgress`（`stream.ts:240-256,280-290`），不節流 | 節流**留 App**（同現在） |
| 群組共用 tid（ADR-0124）、relay metadata 用 tid 對訊息（ADR-0093） | `StreamEntry.id` 收得下 App 的 tid | 不用改。`entry.id = tid` |
| 中斷後重排、最多 3 次 | `StreamTransfer` 中斷丟 `StreamInterruptedError`；`P2PStreamQueue` 有持久化佇列 | 先**留 App** 的 outbox 重排。`P2PStreamQueue` 要不要用另案（它綁 `PeerNode` 與否**未確認**） |
| 邊送邊算雜湊 | `StreamEntry.sha256` 要事先知道 ⇒ 1 GiB 的檔要**多讀一遍** | **SDK** 可考慮加「送完才給雜湊」的選項；或 App 接受多讀一遍。待決定 |
| 強制 TURN（`iceTransportPolicy: "relay"`，ADR-0048） | `PeerNode` 建連線只傳 `iceServers`（`peer-node.ts:279-280`） | 只有改用 `PeerNode` 才相關 ⇒ **SDK** 要先補 |
| 碰撞讓步規則一致 | 與 App 相反 | 只有改用 `PeerNode` 才相關 ⇒ 兩邊另開 ADR 對齊 |
| P2P 打不通時不自動走中繼 | `PeerNode` 會自動改走 20079 | 只有改用 `PeerNode` 才相關。自動改道會讓檔案位元組上中繼、吃同一身分的事件預算，是產品決定，不該順手帶進來 |

## 考量的選項

- **選項 A：不換。** 兩份實作留著。之後 App 修的傳檔問題 SDK 拿不到，反之亦然。
- **選項 B：整個換成 SDK 的 `PeerNode`＋`StreamTransfer`。** 連線、信令、碰撞、改道全部交給 SDK。
  代價：21000 兩個消費者要先收斂；讓步規則相反；強制 TURN 失效；拿不到 `pc` 做 ICE 路徑探測（`PeerNode` 有沒有對外給 `pc`**未確認**）；
  P2P 失敗會自動走 20079；輸入中、在線、震動（`datachannel.ts` 的 JSON）也要搬到新通道。對舊版的通道一律是亂碼。風險面太大。
- **選項 C：連線層留在 App，只把「檔案協定」換成 SDK 的 `StreamTransfer`（0xCB）。**
  `WebRtcTransfer` 的 `RTCPeerConnection`、信令、`"buddy"` 通道、碰撞規則、ICE 路徑、輸入中與在線都不動。
  在 `"buddy"` 通道上包一個 `ByteChannel`（`file-transfer.ts:37-43`），`StreamTransfer` 跑在它上面。
  收到二進位時看第一個位元組分流：`0x01` 走舊的 `DataChannelReceiver`，`0xCB` 走 `StreamTransfer`。字串照舊。
- **選項 D：同一條連線多開一條 `"cinderous"` 通道給 SDK。** 舊版 `ondatachannel` 會蓋掉 `peer.dc`（`webrtc.ts:429,465`），對舊版開不得。排除。
- **選項 E：換成 SDK 的 `FileTransfer`（0xCF）。** id 只收 32 hex，群組 tid 進不去；收完整檔讀進記憶體、100 MB 上限；續傳時把已收部分整份讀回。
  App 已經做到 1 GiB 串流落盤，換過去是倒退。SDK ADR 0026 也說新程式傳大檔用 `StreamTransfer`。排除。

## 決策

採**選項 C**，分四個階段，仿 SDK ADR 0147 的做法：先兩種都聽，再照對方的格式送，最後才停舊的。

### 能力宣告

- 用 P2P 通道上的 `presence` 訊息多帶一個欄位，例如 `fx: ["s1"]`（＝聽得懂 `StreamTransfer` 線路版本 1，用途 `cinder.file`）。
  舊版收 `presence` 只取 `s`／`m`／`np`／`hb`（`datachannel.ts:610-611`），多的欄位安靜略過，不會報錯。
- 能力記在 `PeerConn` 上，跟著通道。換新連線（ADR-0384 的 `replacePeer`）就重新等宣告。
- 通道一開要立刻送一則 `presence`，不然第一個檔會走舊格式。**現在通道開啟時會不會馬上送 presence 未確認**，實作時要查 `beat()` 與 `onConnectionState` 的呼叫順序，必要時補一則。
- 不用 `file-begin`／`file-resume` 的 `v` 來宣告：`file-resume` 只在收方會落盤（≥ 8 MiB）時才回（`datachannel.ts:741-776`），小檔永遠等不到。
  但 `DC_PROTOCOL_VERSION` 可以照升 3 當作輔助訊號；舊版對 `v≥2` 的處理都是 `>= 2` 判斷，3 不會壞（`datachannel.ts:614`，`webrtc.ts:373`）。

### 階段

- **階段零（SDK，可選）**：決定要不要讓 `StreamEntry` 在送完才給雜湊（見上表「邊送邊算雜湊」）。不做也能進階段一，只是大檔要多讀一遍。
- **階段一（App vN）：兩種都收，還是只送舊的。**
  - `"buddy"` 通道的二進位依第一個位元組分流（`0x01` 舊、`0xCB` 新、其他一律安靜丟掉，不報 ⚠）。
  - `StreamTransfer.handle("cinder.file", …)`：OPFS／Tauri 的 `StreamingFileStore`、記憶體 store（100 MiB 上限）、`inlineBytes = 8 MiB`、`maxEntryBytes = 1 GiB`；
    `onEntry` 接到既有的 `onFileBytes`（`relay-backend.ts:5044`）；`onProgress` 接到既有的節流與 `onFileProgress`。另一個用途處理 `origin` 檔。
  - 開始送能力宣告。
  - **送檔仍一律用舊格式。** 這一版只是讓收方先準備好，萬一新收方有問題，送方還沒換，沒人受影響。
- **階段二（App vN+1）：照對方的格式送。**
  - 對方宣告過 `s1` ⇒ 用 `StreamTransfer` 送（`entry.id = tid`，`meta = { name, mime, origin? }`）；沒宣告 ⇒ 舊格式。
  - 一個群組裡新舊成員混著時，各自用各自的格式；tid 都一樣（ADR-0124）。
  - 中斷後的重排照舊，同一個對象第二次送沿用同一個格式。
  - 送大檔前的 TURN 提示（`relayFileWarningFor`）照舊，與格式無關。
- **階段三（之後，另行決定時間）：停送舊格式。** 條件是線上幾乎看不到舊版。要配合 `version-check` 的最低版本提示，
  因為停送之後，舊版就收不到新版傳的 P2P 檔。
- **階段四：停收舊格式。** 刪掉 `datachannel.ts` 的檔案部分與 `webrtc.ts` 的分塊送出管線，只留輸入中／在線／震動的 JSON。

### 暫存的過渡

- 舊格式的半截檔（`cinder-inbox/<tid>.part`）接不上新格式：新格式的鍵是整檔 SHA-256。階段二之後同一個檔若在換格式時剛好中斷，會從頭送一次。可以接受。
- 新暫存放不同的檔名規則（例如 `<sha256>.spart`），免得和舊的 `.part` 互相誤認。開機清理（`sweepInboxFiles` 與 Rust `inbox_sweep`）兩種都要掃。
- 收完之後的「另存新檔」流程（ADR-0093）不變：`onEntry` 交出位元組（小檔）或暫存 handle／`stagedPath`（大檔）。

### 不做的事

- 不改用 `PeerNode`，不採用 20079 自動改道。要做的話另開 ADR，前提是 SDK 先補強制 TURN、對外提供 ICE 路徑、兩邊讓步規則對齊。
- 不動 relay 檔案塊（1060／43）：它本來就是 SDK 的實作。
- 不動通話（`WebRtcCall`，ADR-0432 另案）。

## 後果

- 正面：
  - 檔案協定只剩 SDK 一份（階段四之後）。SDK 的 `StreamTransfer` 有每檔校驗、信用視窗背壓、跨重開續傳、惡意對端測試（SDK ADR 0026）。
  - 不需要動連線層，ADR-0384、0344、0213 的行為不變。
  - 新舊版在階段一到三之間都能互傳；舊版不會看到假的 ⚠。
- 負面：
  - 階段一到三之間，`webrtc.ts`／`datachannel.ts` 的檔案程式和 SDK 的同時存在，比現在更多。
  - 換格式的那一刻剛好中斷的檔要從頭送。
  - 若不做階段零，大檔送前要多讀一遍算雜湊，手機上明顯（**未量測**）。
  - 階段三之後，沒升級的人收不到新版傳的 P2P 檔。
- 風險與要實機測的：
  - **DataChannel 單則大小**：`StreamTransfer` 預設一則最多約 64 KiB。WebView2、WKWebView（macOS Tauri、iOS Capacitor）、Android WebView、WebKitGTK 能收多大**未確認**。
    先把 `chunkBytes`／`flushBytes` 設在 16 KiB 左右（扣掉框頭），和現在一樣，實機確認後再調。
  - **背壓**：`ByteChannel.send` 要沿用 ADR-0345 的 `bufferedamountlow`＋保險計時器，不要改回輪詢。兩層背壓（通道緩衝與信用視窗）一起跑時的吞吐要量。
  - **能力判斷錯誤**：誤把舊版當新版，舊版就會跳「資料通道二進位框架非法」⚠（`datachannel.ts:679`）。要有自動測試：舊版收端遇到 `0xCB` 的行為；新版收端遇到未知首位元組安靜丟棄。
  - **互通矩陣**（實機）：舊→新、新→舊、新→新、群組新舊混合；小檔（< 8 MiB）、大檔（數百 MB 到 1 GiB）；中途斷 Wi-Fi、切 4G、App 重開後續傳；ADR-0384 換連線後續傳。
  - **暫存**：OPFS 配額不足、私密模式（沒有 OPFS）退記憶體；Tauri 原生暫存的檔名驗證；開機清理不誤刪進行中的檔。
  - **TURN**：`forceTurn` 時大檔的提示與實際流量；群組扇出時任一成員走 TURN 的提示。
  - **行動端背景**：傳到一半切到背景、被系統暫停後回來，`StreamTransfer` 的 60 秒閒置逾時（`stream.ts:39`）會不會比現在更早放棄。
- 未確認清單：
  - SDK 框解 App 分塊時的確切結果（丟掉或佔住 60 秒）。
  - `PeerNode` 是否對外提供 `pc`、`P2PStreamQueue` 是否綁 `PeerNode`。
  - 通道一開是否立刻送 `presence`。
  - Tauri `inbox::valid_handle` 是否收 64 字元 hex 檔名。
  - 各 WebView 的 DataChannel 單則上限。
  - App 自己的 relay 是否放行 kind 20079（只有選項 B 才相關）。

## 實作紀錄（2026-12-23，階段一）

- `packages/core/src/datachannel.ts`：二進位依第一個位元組分流——`0x01` 舊格式分塊、`0xCB` 交給 `onStreamFrame`、其他安靜丟掉（原本會報「二進位框架非法」，舊測試已改）。
  `presence` 多一個 `fx`（收方只收字串、每個 16 字以內、最多 8 個）。
- `packages/core/src/dc-stream.ts`：`createDcStream()` 在同一條 "buddy" 通道上掛 SDK `StreamTransfer`，用途 `cinder.file`；
  `onEntry` 交出 `ReceivedFile`（`name`／`mime`／`origin` 只收字串、截長度），`onProgress` 接既有的節流與 `onIncomingProgress`。
- `webrtc.ts`：第一個 0xCB 框到時才建收方；通道關閉時中斷進行中的工作階段；每則 `presence` 帶 `fx: ["s1"]`；
  記下對方有沒有宣告（`peerStreamCapable`），**送檔仍一律用舊格式**。
- **與上面決策的差異**：這一版的暫存是記憶體（單檔上限 100 MiB，8 MiB 以內直接交出位元組），OPFS／Tauri 的落盤暫存延到階段二之前補上。
  所以能力字串 `s1` 的意思是「新格式、單檔 100 MiB 以內」。落盤補上後宣告新的能力字串，送方只在對方宣告過、且檔案不超過該能力的上限時才用新格式；超過就走舊格式。
- **還沒做（階段二之前要做）**：通道一開就送一則 `presence`（現在要等下一次心跳，閒置時最多 5 分鐘）；落盤暫存與開機清理；送方。
- 測試：core 8 項（真的 SDK 送方經假通道送小檔、9 MiB 大檔、超過上限拒收、meta 消毒、別的用途拒收、分流、`fx` 解析、舊讀者相容），engine 2 項（`fx` 送出與不往上傳、新格式檔經 `webrtc.ts` 收下）。

### 階段二（2026-12-23，草稿 PR；真機互傳驗收通過後才合併）

- **落盤暫存**：`packages/engine/src/storage/opfs-stream-store.ts`，SDK `StreamingFileStore` 的 OPFS 實作。
  - 檔名 `cinder-inbox/stream-<雜湊>.part`：開機清理（`sweepInboxFiles`，24 小時）順便收掉沒傳完的半截檔。
  - 同一個檔案的寫入共用一個開著的 writable（OPFS 每次 `createWritable({ keepExistingData: true })` 都複製整個檔案，每塊重開會是 O(n²)）。
    代價：寫到一半 App 被殺，還沒關檔的那一段會丟，續傳從上次關檔處開始（正確，只是重送一段）。
  - 沒有 OPFS 就用記憶體暫存，只宣告 `s1`。Tauri 桌面版也在 webview 的 OPFS 暫存。
- **收齊後**：大檔從暫存複製進 App 原本的落腳處（`OpenFileSink`：OPFS 或 Tauri 原生暫存區），之後的另存流程不變。
  代價是大檔多寫一次磁碟；換到的是 UI 與另存完全不用改。帶 `origin` 的儲存槽檔案與 8 MiB 以下的小檔照舊交出位元組。
- **能力**：`s1`＝新格式、記憶體暫存、單檔 100 MiB；`s2`＝新格式、落盤暫存、單檔 1 GiB（同舊格式）。有落盤暫存就宣告兩個。
- **通道一開就送在線狀態**（`onChannelOpen` → `sendPresenceState`，只送聯絡人）：對方馬上知道能力，不必等最多 5 分鐘的心跳。
  隱身時不送，對方就照舊用舊格式送來。
- **送方**：對方宣告過能力、檔案又不超過那個能力的上限時，`flush` 改走 `DcStream.sendFile`（SDK `StreamTransfer`，整檔雜湊用 `hashSource` 分段算）；
  其他情況照舊。中斷（`StreamInterruptedError`）排回 outbox，通道再開時重送，大檔由 SDK 續傳；其他失敗同舊格式回報。
  新格式的框經 `sendWithBackpressure`：緩衝超過 1 MiB 就等排空（事件＋250 ms 保險計時器）。
- `webrtc.ts` 的 `SEND_STREAM_FORMAT = true`：真機驗收出問題時改成 false 就退回只送舊格式（收仍兩種都收）。
- 已知限制：通道剛開、還沒收到對方在線狀態之前就排著的檔，照舊用舊格式送；續傳時的進度只算這次送的部分（從 0 開始顯示）。
- 測試：`dc-stream.test.ts` +4、`webrtc.test.ts` +5、`opfs-stream-store.test.ts` 6。
- **待真機驗收**：新版之間互傳小檔、9 MiB、200 MiB（走 `s2`）、傳到一半斷線再續傳；新版與 v0.0.24 互傳（新版要照舊用舊格式送）。
