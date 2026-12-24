# 0437. 用 ESLint 鎖住模組邊界與漏掉的 Promise

- 狀態：已接受
- 日期：2026-12-24
- 相關文件：ADR-0235（相依弱點掃描）、Cinderous SDK ADR 0153（確定性檢查）

## 背景與問題

2026-12-24 的開發環境健檢發現這個 repo 沒有 linter，卻有 31 處 `eslint-disable` 註解——它們不對應任何在跑的規則，等於沒作用。同時：

- 套件的分層（core 最底層；engine 不碰介面層；app 之間互不依賴）只寫在文件與慣例裡，沒有工具把關。實測現況零違規，但沒有東西阻止下一次違規。
- 漏掉 `await` 的 Promise 型別檢查抓不到，只能靠測試或真機才發現。
- React hooks 的相依陣列靠人工審查。

## 決定

1. 根目錄加 `eslint.config.mjs`，**只開工具決定得了的少數規則**，不管風格：
   - 模組邊界（`no-restricted-imports`）：core 不依賴其他工作區套件；engine 不依賴 brand／i18n／theme 與任何 app；介面層套件不依賴 engine；中繼只依賴 core；app 之間不互相依賴。
   - `@typescript-eslint/no-floating-promises`、`no-misused-promises`。
   - `react-hooks/rules-of-hooks`、`react-hooks/exhaustive-deps`。
   - `no-await-in-loop`、`no-explicit-any`、`no-var-requires`：既有的 `eslint-disable` 註解引用的就是這幾條，開起來讓那些註解重新有意義。
   - 用不到的 `eslint-disable` 註解算錯誤。
2. **既有違規列入基準清單** `.github/eslint-suppressions.json`（53 個檔案、122 處：`no-await-in-loop` 104、`rules-of-hooks` 12、`exhaustive-deps` 3、`no-floating-promises` 3），不在這次修。新程式碼不得再增加；修掉一處後用 `eslint --prune-suppressions` 更新清單。
3. `pnpm lint`（`--max-warnings 0`）接進 CI 的 TypeScript job，排在 typecheck 之後。
4. 不在任何 `tsconfig.json` 裡的檔案（各套件的 `*.config.ts`、`relay/bootstrap`、`relay/ops`、`relay/src/dev-server.ts`）沒有型別資訊，只跑不需要型別的規則。

## 沒有做的事

- 沒有加 formatter，也沒有開風格類規則：全庫重排的 diff 太大，與這次的目的無關。
- 沒有修基準清單裡的 122 處。其中 `apps/website` 的 12 處 `rules-of-hooks` 多半是 `useCopy` 這個名字像 hook 的一般函式，要改名還是豁免留待之後決定。
- `engine` 依賴 `@cinderous/relay` 的型別（19 處）維持現狀，沒有設限。

## 驗證

- `pnpm lint`：通過，約 31 秒。
- 探針：在 core 引入 engine、在 engine 引入 desktop、在 desktop 引入 mobile、漏掉 `await`，四種都被擋下。
- `apps/desktop/src/App.tsx` 移除兩則用不到的 `eslint-disable`（其中一則的說明文字保留成一般註解）；桌面版型別檢查通過。
- `pnpm install --frozen-lockfile`、`pnpm audit --prod --audit-level low` 通過（新增的都是開發相依）。
