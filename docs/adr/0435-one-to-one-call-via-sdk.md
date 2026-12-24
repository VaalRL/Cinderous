# 0435. 一對一通話改用 SDK 的 `CallManager`

- 狀態：提議中 (Proposed)——程式完成；**真機驗收（排在 2026-12-24）通過後才改成已接受、合併**
- 日期：2026-12-23
- 相關文件：ADR-0243（通話失敗提示）、ADR-0337（畫質）、ADR-0339（換鏡頭）、ADR-0344（ICE 路徑）、ADR-0424（實機驗收）、ADR-0425（連按換鏡頭）、ADR-0432（重複清單結論）；
  cinderous-sdk ADR 0016（通話執行期）、0141、0149（補齊 App 的能力）

## 背景與問題

ADR-0432 記下：SDK ADR 0149 補齊了 App 一對一通話的能力，但換過去要真機驗收。這份 ADR 記實作方式與驗收清單。

## 決策

- 新增 `packages/engine/src/backend/sdk-call.ts` 的 `SdkCall`：對外的形狀與 `WebRtcCall` 相同，`relay-backend.ts` 只換建構的那一行。
  - 信令：App 的連線層照舊收 kind 21002，交給 `CallManager.ingest()`（`subscribe: false`）；送出經 `publishAddressed`。
  - ICE 設定（STUN／TURN、企業強制 TURN 的 `iceTransportPolicy`）：在 `rtc` 工廠裡併入 App 當下的 `rtcConfig()`，所以每通電話都用當時的設定（同舊版）。
    因此不用 SDK 的 `iceTransportPolicy` 選項（那是建構時固定的）。
  - `RTCPeerConnection`、`getUserMedia` 都是用到時才碰：node 測試與 CLI 沒有 WebRTC，建構時不能丟例外。
  - ICE 路徑：SDK 只回報路徑，`SdkCall` 補上對象。
- `relay-backend.ts` 的 `USE_SDK_CALL = true`；舊的 `WebRtcCall` 留著當退路，驗收通過後另一個 PR 刪掉。
- 掛斷後狀態停在 `ended`（同舊版），UI 照舊據此關閉通話視窗。

## 真機驗收清單（Pixel 8a 測試版＋這台電腦桌面版）

- 語音、視訊：撥號、響鈴、接聽、拒接、掛斷、對方忙線。
- 聲音與畫面：`getStats` 的音量與解碼影格數持續增加、截圖畫面在動；品質由使用者親自通一次確認。
- 換鏡頭：前後切換、連按兩次（不漏關鏡頭）、鏡頭被占用時。
- 通話中語音 ⇄ 視訊切換。
- ICE 路徑：同 Wi-Fi 應為直連；開「只走 TURN」應為 `relay`；手機改走行動網路。
- 斷線：通話中關掉一邊的網路，另一邊看到「連線中斷」提示。

## 後果

- 正面：一對一通話只剩一份實作（驗收後）；SDK 修的問題 App 直接受益。
- 負面：驗收前有兩份實作。
- 測試：`sdk-call.test.ts` 4 項（語音全程、視訊換鏡頭、`rtcConfig` 併入、封鎖的人不響鈴），用從 SDK 移植的假 WebRTC。
