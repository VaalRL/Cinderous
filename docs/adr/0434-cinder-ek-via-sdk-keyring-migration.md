# 0434. Cinder EK 改用 SDK 的 CinderEkKeyring：本機金鑰遷移

- 狀態：已接受 (Accepted)——使用者 2026-12-23 同意
- 日期：2026-12-23
- 相關文件：ADR-0245（手動啟用前向保密）、ADR-0302（釘選記強度）、ADR-0313（自動輪替）、ADR-0314（明示退場）、ADR-0322（裝置目錄與 per-device EK 分發）、ADR-0325（待補解）、ADR-0334（啟用狀態 LWW）、ADR-0365（後量子混合式）、ADR-0370（協定搬到 SDK）、ADR-0403（種子不得被洗掉）、ADR-0415（背景收件共用候選金鑰）、ADR-0432（重複清單結論）；cinderous-sdk ADR 0010、0014

## 背景與問題

ADR-0432 把 Cinder EK 列為「另開 ADR」：要搬使用者本機存的 EK 私鑰，搬錯就解不開舊訊息。

先講查到的事實：

- **協定層已經是同一份。** ADR-0370 之後，App 的 `packages/core/src/subkey.ts`、`ek-envelope.ts`、`device-directory.ts`、`hybrid-kem.ts` 都只是轉出 `@cinderous/client/protocol`（`packages/core/package.json:20` 釘 `v0.95.0`）。kind 10040 的內容、EK 封裝（kind `EK_ENVELOPE_KIND`）、輪替與 grace 常數、`pruneFsKeys`、`openWrapWithEks` 兩邊都是同一段程式。
- **沒共用的是「持有金鑰」那一層。** App 在 `relay-backend.ts` 裡自己管 `fsState`；SDK 另有 `CinderEkKeyring`（`src/crypto/cinder-ek.ts`）。兩者的**儲存形狀不同**。

所以這份 ADR 要回答兩件事：線上格式有沒有差（決定對方要不要過渡），本機格式怎麼搬（決定會不會丟金鑰）。

### 對照表

| 項目 | App（Cinder repo） | SDK `CinderEkKeyring`（cinderous-sdk-dev） | 一樣嗎 |
|---|---|---|---|
| 輪替週期 | `maybeAutoRotateFs` 用 `shouldRotateFs(keys, now)` 預設值（`relay-backend.ts:2507-2511`） | `rotateIfDue` 用 `shouldRotateFs(..., FS_ROTATE_INTERVAL_MS)`（`cinder-ek.ts:120,169-172`） | 一樣：7 天（`subkey.ts:112`） |
| Grace 與刪除 | `pruneFs` → `pruneFsKeys(keys, now)`（`relay-backend.ts:1519-1524`）；輪替後才修剪（`:2528`） | `rotateIfDue` 內 `pruneFsKeys`，並清零 ML-KEM 快取（`cinder-ek.ts:173-181`） | 規則一樣：7 天（`subkey.ts:102,135-139`）。SDK 多了清零快取 |
| 新金鑰的後量子種子 | 一律生種子（`relay-backend.ts:1981-1983, 2521-2523`） | `postQuantum` 預設 true 才生（`cinder-ek.ts:119,261`） | 預設一樣 |
| kind 10040 `content` | `buildEkAnnounce(sk, pk, {pq})` → `ekAnnounceContent`（`relay-backend.ts:1747-1754`；`subkey.ts:385-438`） | `ekAnnounceContent(pk, {pq})`（`cinder-ek.ts:194`） | **一樣**：v1 `{v:1,ek}`、v2 `{v:2,ek,pq}` |
| kind 10040 `tags` | `[]`（`subkey.ts:411`） | `[engineCapabilityTag()]` ＝ `["crypto_engines","cinder-ek","double-ratchet"]`（`cinder-ek.ts:193`；`presets.ts:15,32`） | **不一樣**，見下 |
| 公告帶 v2 的條件 | `EK_PQ_ANNOUNCE && 當前這把真有種子`（`relay-backend.ts:1736-1739`） | 當前這把有種子（`cinder-ek.ts:188`） | 實質一樣（`EK_PQ_ANNOUNCE = true`，`subkey.ts:488`）。App `relay-backend.ts:178` 註解說「預設關著」已過時 |
| 1:1 訊息的 EK hint | rumor 內 `ek` 標籤；檔案／行程刻意不帶（`fsRetarget`，`:1601-1604`）；群訊放 seal 層（`:1614-1619`） | `seal` 一律在 rumor 帶 hint（`cinder-ek.ts:205`） | 格式一樣（`withEkHint`），**放的位置規則**只有 App 有 |
| EK 封裝（per-device 分發） | `buildEkEnvelope`／`openEkEnvelope`（`relay-backend.ts:2330-2366`），內容是 `EkKey[]` ＝ `{nsec,pk,at,pq?}`（`ek-envelope.ts:31-50`） | 金鑰環**沒有**封裝功能 | 格式只有一種（SDK protocol） |
| 解封候選 | 所有 EK（含 pq 半邊）＋身分金鑰（`inbox-watch.ts:44-56`） | 依新到舊試 EK，失敗再 `identity.openWrap`（`cinder-ek.ts:210-227`） | 等價 |
| 防降級 | TOFU 釘選，記強度；來源可為 10040、hint、**簽章個人檔 `fs`**；有 `unsupported`、`retired`、明示退場解釘（`:1634-1715`） | 只從傳進 `seal` 的 10040 釘選；多了 `seen` 防重放（較舊公告直接拒絕）（`cinder-ek.ts:229-252`） | 規則同源（`pinAfterDeclare`／`pinIsDowngraded`），**涵蓋面不同** |
| 學到對方 EK 的快取 | `contactEks`、`contactPq`，成對更新（`storage/types.ts:524-534`；`relay-backend.ts:1634-1660`） | 不快取；每次 `seal` 要呼叫端給 10040 事件 | 不同 |
| 私鑰儲存形狀 | `StoredFsKey { nsec, pk, at, pq? }`（`storage/types.ts:494-507`） | `StoredEk { sk(hex), at, pq? }`（`cinder-ek.ts:70-77`） | **不同**：`nsec` vs hex、App 多存 `pk` |
| 整包狀態形狀 | `StoredFsState`：`enabled`、`enabledAt`、`keys`、`contactEks`、`contactPq`、`pinned`（值可為舊的 `true`）、`unsupported`、`retired`、`failures`、`pending`（`storage/types.ts:509-578`） | `KeyringState { v:1, keys, pins, seen }`（`cinder-ek.ts:79-85`） | **不同** |
| 儲存位置 | Web：localStorage 鍵 `nb.<ns>.fsState`，以 dek 加密（`storage/local.ts:129-131,180,507-513`）；桌面：隨 META 加密 blob（`apps/desktop/src/native/tauri-storage.ts:523-527`）；CLI：`apps/cli/src/state-dir.ts`（未逐行確認） | SDK 不碰儲存，`exportState()` 交給 App 加密保存（`cinder-ek.ts:5,157-161`） | — |
| 同步路徑 | 雲端快照合併 EK（by pk union＋修剪，種子不得被洗掉）（`cloud-snapshot.ts:143-152,371-425`）；配對捆包（`pair-bundle.ts:78,213`） | 無 | 只有 App 有 |
| 還原時的驗證 | 寬鬆：壞種子就當純古典（`relay-backend.ts:1540-1547`） | 嚴格：任一把種子壞、`keys` 為空、釘選不是物件，整個 `fromState` 丟例外（`cinder-ek.ts:142-153`） | 不同 |

### 線上格式結論

- kind 10040 的 `content`、EK hint、EK 封裝、gift wrap 與混合式封裝：**完全相同**，同一份程式產生。對方不需要過渡。
- **唯一差異是 10040 的 `tags`。** 金鑰環的公告會宣告 `crypto_engines: cinder-ek, double-ratchet`。App 沒有 Double Ratchet。若 App 直接用 `buildAnnounce()`，SDK 端的對方依 SDK ADR 0014 可能選 Double Ratchet 和我們談，我們接不住。**這不能照用**：SDK 要先讓 `buildAnnounce` 能指定宣告的引擎（或 App 不帶標籤）。
- `readEkAnnounce` 不看 `tags`（`subkey.ts:517-556`），所以標籤有沒有都不影響今天的 App 讀者。

### SDK 缺、App 需要的東西

| 缺口 | 放哪 | 理由 |
|---|---|---|
| 指定公告宣告哪些引擎 | SDK | 不然 App 會謊報支援 Double Ratchet |
| 加入外來金鑰（封裝分發、雲端快照合併，且不能把種子洗成沒有） | SDK（`addKeys`／`merge`，規則照 ADR-0403） | 合併規則是金鑰環自己的不變量 |
| 匯出 `EkKey[]`（`nsec` 形）給封裝用 | SDK | 封裝格式本來就在 SDK |
| `fromState` 吃舊的 `true` 釘選（走 `readPin`） | SDK | 舊快照會一直送 `true` 過來（`storage/types.ts:539-541`） |
| 空金鑰環（未啟用／已退場、金鑰已老化掉）的表示法 | SDK | 今天 `keys` 為空就丟例外（`cinder-ek.ts:149`） |
| 學到對方 EK 的快取（`contactEks`／`contactPq` 成對）、從 hint 學 | SDK 或 App，**未決** | SDK 目前要求每次給公告事件；App 的模型是快取 |
| 個人檔 `fs` 宣告釘選、`unsupported`、`retired`、明示退場解釘 | App | 個人檔是 App 的格式 |
| 多收件人（群訊、檔案、行程）的 retarget 與 hint 放置規則 | App | 與 `rumor.id` 穩定性綁在一起（ADR-0318、0326） |
| 裝置目錄、撤銷三態、快照是否帶 EK（`shouldOmitFsKeys`） | App（目錄格式已在 SDK protocol） | 是 App 的多裝置政策 |
| `failures`、`pending`（裝置本地，不上雲） | App | 裝置本地觀測 |
| 啟用狀態與 LWW（`enabled`／`enabledAt`） | App | 使用者決定 |

## 考量的選項

### A. 全面改存 `exportState()`，舊 `fsState.keys` 刪掉

- 要搬本機資料、改雲端快照與配對捆包的格式。
- 舊版客戶端（另一台裝置或降版）讀不懂新格式 ⇒ 同步過去就沒有 EK ⇒ 訊息靜默解不開（`storage/types.ts:661-665` 講的那種）。
- SDK 缺口太多，搬完 App 還是要自己管一半狀態。不採用。

### B. 磁碟格式不動；執行時把 `StoredFsState.keys` 轉成金鑰環（轉接層）

- 載入時 `nsec → hex`、丟掉 `pk`、`pinned` 過 `readPin`；存回時反向轉，`pk` 用私鑰重算。
- 金鑰環只在記憶體。磁碟上的 `nb.<ns>.fsState`、快照、捆包、封裝格式都不變。
- 降版天然安全：舊版讀到的還是同一份 `fsState`。
- 代價：要等 SDK 補上上表「SDK」那幾列，否則轉接層會漏掉合併與封裝。

### C. 維持現狀

- 協定已共用，重複的只剩約 200 行狀態管理。風險最低，但兩份金鑰環邏輯會繼續各自演化（例如 SDK 有 `seen` 防重放、App 沒有）。

## 決策

採用 **B**，分三步。第 3 步（改磁碟格式）不在這次範圍，只先寫好規則。

1. **SDK 先補**（另開 SDK ADR）：`buildAnnounce` 可指定引擎；`addKeys`（ADR-0403 規則）；`exportEkKeys()`（`EkKey[]`）；`fromState` 接受舊 `true` 釘選；空金鑰環。發版後 App 升相依。
2. **App 改用轉接層**：`relay-backend.ts` 的 EK 持有、輪替、修剪、解封候選改交給金鑰環；`fsState` 仍是唯一的磁碟真相。每次 `persistFs()` 都寫回同一形狀。封裝分發、快照合併在 `fsState` 上做完後，重建金鑰環（`fromState`）。
3. **若日後要改磁碟格式**，照下面的遷移規則，不准跳步。

### 本機私鑰遷移規則（第 2 步的轉換與第 3 步都適用）

1. **讀舊格式**：從 `fsState.keys` 取出每把 `{nsec, pk, at, pq?}`。
2. **逐把驗證再匯入**：
   - `nsecDecode(nsec)` 成功，且 `getPublicKey(sk) === pk`。不符就**整批中止**，照舊用 `fsState`，記一筆本機錯誤。
   - 有 `pq` 時 `pqKeyFromStored(pq)` 要成功。失敗時**不得**丟掉種子後照常匯入：那會讓公告退回 v1，釘選過我的人全部報降級。改為中止遷移、維持舊路徑（App 今天把壞種子當純古典，這行為先保留）。
   - `keys` 為空：不建金鑰環（未啟用或已退場）。
3. **證明解得開**：對每一把匯入的 EK，用它的公鑰（古典；有種子就再做一次混合式）封一則本機測試 wrap，交給金鑰環 `open()`，要回 `via: 'ek'`。任何一把失敗就中止。這一步只在本機、不上網。
4. **存回並比對**：金鑰環轉回 `StoredFsKey[]`，與原本的 `fsState.keys` 依 `pk` 比對：集合相同、`at` 相同、`pq` 相同。不同就中止。
5. **刪舊格式（只有第 3 步才有）**：
   - 雙寫至少一個版本週期，且不少於 **輪替週期＋grace（14 天）**，期間新舊兩處都寫。
   - 只有在「降版到遷移前版本」不再支援之後，才停止寫舊處。
   - 舊處的金鑰本來就會因 grace 老化掉；**停止寫舊處之前，任何仍在 grace 內的金鑰都不得從任一處刪除**。
   - 雲端快照與配對捆包的格式要另外過渡（舊版另一台裝置會讀），不能跟本機一起切。
6. **降版回滾**：第 2 步沒有改磁碟格式，降版就是讀同一份 `fsState`。第 3 步雙寫期間降版，舊版讀舊處，最多少掉「雙寫期間別台分發過來、只寫進新處」的金鑰 ⇒ 所以分發與合併也必須雙寫。

### 要寫的測試

- **黃金向量（golden vectors）**：從**現行版本**的程式產生固定的 `StoredFsState` 夾具，涵蓋：古典單把；古典＋種子；current＋grace 內舊把；已過 grace 的把；ADR-0403 那種沒種子的同一把；`pinned` 含 `true` 與 `{scheme,at,declared}`；`keys: []`。每把附上一則用現行 App 送出路徑封給它的 wrap。不用真實使用者資料。
  - 轉換後金鑰環 `open()` 每則都要 `via: 'ek'` 且明文相同。
  - 轉回 `StoredFsState` 後與原夾具 JSON 相等（`pk` 由私鑰重算也要相等）。
- **往返對等**：同一份 `fsState`，金鑰環 `buildAnnounce()`（指定只宣告 `cinder-ek`）與 App `buildEkAnnounce` 的 `content` 字串相等；`openEkEnvelope` 解出的金鑰轉進金鑰環再匯出，與原 `EkKey[]` 相等。
- **輪替與修剪等價**：用假時鐘跑 30 天，App 現行路徑與金鑰環路徑每天的金鑰集合相同。
- **壞資料**：`pk` 不符、壞種子、亂碼 nsec，都要中止且 `fsState` 不被改寫。
- **降版**：新版存檔後用舊版讀取器（`local.ts` 的 `read<StoredFsState>`）讀，金鑰集合不變。
- 既有的 `ek-pq.test.ts`、`group-fs-coverage.test.ts`、`relay-backend.test.ts`、`cloud-snapshot.test.ts`、`pair-bundle.test.ts` 全過。

## 後果

- 正面：線上格式不變，聯絡人不用過渡。磁碟格式不變，降版安全。EK 持有邏輯只剩一份，SDK 的 `seen` 防重放與快取清零 App 也能拿到。
- 負面：要先等 SDK 補 API、發版。轉接層每次合併後要重建金鑰環（展開種子約 0.3 ms／把，有快取，未實測整體影響）。

### 風險

- **謊報 Double Ratchet**：照用 `buildAnnounce()` 會讓 SDK 端對方選我們不支援的引擎。SDK 補參數之前不得用它發公告。
- **`fromState` 太嚴**：一把壞種子讓整個金鑰環載不起來 ⇒ 若不中止回退，會變成「只剩身分金鑰」，FS 訊息全部解不開。
- **`seen` 防重放的新行為**：App 今天不檢查 10040 的 `created_at` 先後。改用後，時鐘偏差大的對方可能被判成重放而送不出去。需要觀察，**未確認**實際發生率。
- **種子被洗掉**：合併若沒照 ADR-0403，混合式訊息永久解不開，且公告退回 v1 讓別人報降級。
- **雲端快照同步到舊版裝置**：第 3 步若連快照格式一起改，舊版裝置會靜默失去 EK。
- **pk 重算**：存回時若不重算或重算錯，`contactEks` 對不上、封裝分發錯把。測試要守。

### 未確認

- CLI（`apps/cli/src/state-dir.ts`）與行動版的 `fsState` 落地細節，只確認了 Web（`local.ts`）與桌面（`tauri-storage.ts`）。
- SDK 端是否已有使用者真的用 `CinderEkKeyring.exportState()` 存過資料（若有，SDK 自己也要相容舊形狀）。
- `crypto_engines` 標籤目前在 SDK 對方實際怎麼選引擎（只讀了 `presets.ts`，沒讀協商流程）。
- 學到對方 EK 的快取要放 SDK 還是 App，留待第 1 步的 SDK ADR 決定。

## 實作紀錄（2026-12-23，第 1、2 步）

- **SDK**：v0.96.0（SDK ADR 0151：`engines`、`exportEkKeys`、`addKeys`、空金鑰環、舊布林釘選）與 v0.97.0（SDK ADR 0152）。
  實作 App 這端時發現清單少了兩項：手動換鑰（不管到期沒）與只修剪，補成 `rotate()`、`prune()`；空金鑰環 `rotate()`＝重新啟用。
- **App**：
  - `packages/core/src/ek-keyring.ts`：`ekKeyringFromFsKeys()` 照上面的遷移規則 1～4（逐把驗證、本機試解、轉回比對），失敗回 `{ error }`；`fsKeysFromEkKeyring()` 轉回同一形狀。
  - `relay-backend.ts` 的 `pruneFs`、`enableFs`、`rotateEncryptionKey`、`receiveEkEnvelope` 改走 `viaEkKeyring()`；轉換失敗才退回原本的程式（保留為退路）。
    收到的 EK 分發本身有問題（私鑰與公鑰不符、種子壞掉）時整份不收——原本會照收。
  - **沒有換的**：解封候選仍用 `fsRecipientKeys`（與背景收件共用，ADR-0415）；10040 公告仍用 App 的 `buildEkAnnounce`（公告的 `crypto_engines` 標籤留到之後另議）；聯絡人的 EK、釘選、`seen` 不經過金鑰環。
- **測試**：`ek-keyring.test.ts` 12 項——黃金向量 `golden/ek-keyring.golden.json`（古典單把、古典＋種子、current＋grace 內舊把、ADR-0403 沒種子的同一把、空的；每把附一則照現行送出路徑封的 wrap）、
  壞資料四種、30 天輪替修剪等價、重新啟用、降版讀取。全套測試沒有任何一次走到退路。
