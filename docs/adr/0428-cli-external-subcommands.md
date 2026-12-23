# 0428. `cinder` CLI 的外部子指令轉接（`cinder <名稱>` → PATH 上的 `cinder-<名稱>`）

- 狀態：已接受（2026-12-23 實作，見文末「實作紀錄」）
- 日期：2026-12-23
- 相關文件：ADR-0098（無頭 CLI＋AI 接取邊界）、ADR-0404（CLI 的 agent 私人頻道）、ADR-0405（CLI 發布與說明）；
  cinderous-sdk ADR 0145（Cinderous ABeacomm 提案）

## 背景與問題

使用者（2026-12-23）規劃一個獨立應用 **Cinderous ABeacomm**（AI Beacon Communication，見 SDK ADR 0145）：
讓兩台電腦上不同的 agent 互相溝通，主人在 Cinderous App 核准一次、時限內不逐則審核。
使用者問 CLI 能不能直接共用 `cinder`。

把 ABeacomm 寫進 `apps/cli` 有三個問題：

1. **底層不同**：`cinder` 用 App 引擎（`@cinderous/engine`）；ABeacomm 以 cinderous-sdk 為基礎。
2. **發布方式衝突**：`cinder` 是單一個 `cinder.mjs`、只需 Node 22（ADR-0405）；ABeacomm 要用 PTY 包住 agent 的終端，
   需要 `node-pty` 這類各平台各自編譯的原生模組。
3. **repo 規則**：本 repo 公開；使用者定的規則是新專案先在私人 `-dev` repo 開發。

但使用者希望對外仍是同一個 `cinder` 指令。

## 考量的選項

- **A. 把 ABeacomm 寫進 `apps/cli`**：上述三個問題全中。
- **B. 完全分開的指令**（只叫 `cinder-abeacomm` 或另取名）：可行，但使用者要記兩個入口。
- **C. git 式外部子指令**：`cinder` 遇到不認得的子指令就到 PATH 找 `cinder-<名稱>` 執行（`git foo` → `git-foo` 同理）。

## 決策

採 **C**。規則：

1. 解析參數時，**先看第一個位置參數**。它不是內建子指令（`whoami`／`send`／`listen`／`ask`／`keygen`／`serve`／`help`）時，
   到 PATH 找 `cinder-<名稱>`（Windows 依 `PATHEXT` 也找 `.cmd`／`.exe`）。
   - 這一步要在處理 `--help`／`--version` 之前，否則 `cinder abeacomm --help` 會印出 `cinder` 自己的說明
     （目前 `parseArgs` 先看這兩個旗標）。
2. 找到就以子行程執行，**其餘參數原封不動**轉交、stdin／stdout／stderr 直接接上，`cinder` 以子行程的結束碼結束。
3. **不轉交任何私鑰**：`cinder` 不把 `CINDER_NSEC`、`--nsec-file` 等解讀後傳過去；子程式自己讀需要的金鑰。
   環境變數照常繼承（這是一般子行程行為，不特別過濾）。
4. 找不到就照現狀報「未知指令」（結束碼 64），訊息加一句「找不到 `cinder-<名稱>`」。
5. 名稱只接受 `[a-z0-9-]`，避免路徑或 shell 字元被拿去組指令；一律以參數陣列呼叫、不經 shell。
6. `cinder --help` 加一行說明外部子指令，並提示 ABeacomm 另外安裝。

## 理由

- 使用者只記 `cinder` 一個入口；沒裝外部程式的人完全不受影響，`cinder.mjs` 仍是單一檔案。
- ABeacomm 的相依、發版節奏、repo 可見性都跟本 repo 脫鉤。
- 轉接本身很小（找檔＋子行程），不需要外掛 API；共用的部分（核准協定）改由 SDK 提供，不在 CLI 間互相呼叫。

## 後果

- 正面：一個指令入口；`cinder` 的發布方式與安全邊界不變。
- 負面 / 已知殘餘風險：PATH 上任何叫 `cinder-*` 的程式都能被 `cinder <名稱>` 叫起——與 git 相同的信任模型，
  `cinder` 本身不提升權限、不傳私鑰，風險等同使用者直接執行該程式。
- 後續行動 / 待辦：實作時改 `apps/cli/src/args.ts`／`main.ts` 並補測試；`ask --approve` 的核准協定抽進 cinderous-sdk 後，
  `apps/cli` 改用 SDK 的版本（另開 ADR）。

## 實作紀錄（2026-12-23）

- `apps/cli/src/args.ts`：`parseArgs` 最先看**第一個 token**（`argv[0]`）：不是旗標、也不是內建指令時，
  名稱合法（`[a-z0-9][a-z0-9-]{0,63}`）就回 `{ cmd: "external", name, args: argv.slice(1) }`，不合法報「未知指令」。
  - 只看第一個 token、不看「第一個位置參數」：`cinder --relay x foo` 的旗標屬於 `cinder`，不知道該不該一起轉交，乾脆不轉。
- `apps/cli/src/external.ts`：
  - `findExternal`：依 PATH 順序找；**PATH 的空項目與相對路徑（`.`、`bin`；Windows 的 `\tools`、`C:tools`）都不找**——它們都相對於目前目錄，避免在不信任的目錄（例如剛 clone 的 repo）被同名程式劫持（相對路徑部分為 2026-12-23 審查後補上）。
  - **修正 §1**：Windows 依 `PATHEXT` 只找 `.exe`／`.com`，**不找 `.cmd`／`.bat`**。Node 不經 shell 執行不了批次檔，
    經 shell 又會讓參數被 `cmd.exe` 解讀（CVE-2024-27980 一類），與 §5「不經 shell」衝突。外部子指令在 Windows 要是原生執行檔
    （ABeacomm 本來就是）。
  - `runExternal`：`spawn(path, args, { stdio: "inherit", shell: false })`，回子行程結束碼（被訊號結束回 1）；
    執行期間 `cinder` 忽略 SIGINT，由子行程決定怎麼結束。
- `main.ts`：在讀私鑰之前分派；找不到 → `✖ 未知指令：<名稱>（…PATH 上也找不到 cinder-<名稱>…）`，結束碼 64。
- 測試：`args.test.ts` 2 項（轉交與不合法名稱）、`external.test.ts` 5 項（PATH 順序、空項目、PATHEXT、參數原封不動與結束碼、執行失敗）。
- 手動驗證：把 ABeacomm 的 release 執行檔放上 PATH，`cinder abeacomm --version`／`--help` 印出 ABeacomm 自己的內容，
  `cinder abeacomm bogus` 回 ABeacomm 的 64。
