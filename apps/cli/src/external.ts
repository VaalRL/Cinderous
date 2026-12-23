// 外部子指令（ADR-0428）：`cinder <名稱>` → PATH 上的 `cinder-<名稱>`。
//
// 安全邊界：
//  - 名稱已在 args.ts 驗過（小寫英數與 `-`），這裡只在 PATH 的目錄裡組檔名，**不經 shell**、以參數陣列呼叫。
//  - **不轉交私鑰**：cinder 不讀 `--nsec-file`／`CINDER_NSEC` 再傳過去；子程式自己讀需要的金鑰。
//    環境變數照常繼承（一般子行程行為）。
//  - Windows 不找 `.cmd`／`.bat`：Node 不經 shell 執行不了批次檔，經 shell 又會讓參數被 cmd.exe 解讀
//    （CVE-2024-27980 那一類問題）。外部子指令在 Windows 要是 `.exe`／`.com`。

import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { posix, win32 } from "node:path";

export interface FindOptions {
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  /** 是否為可執行的一般檔案（測試時換掉） */
  isExecutable?: (path: string) => boolean;
}

function defaultIsExecutable(path: string, platform: NodeJS.Platform): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (platform !== "win32") accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Windows 依 PATHEXT 找的副檔名（排除批次檔）；其他平台不加副檔名。 */
export function executableExtensions(platform: NodeJS.Platform, env: Record<string, string | undefined>): string[] {
  if (platform !== "win32") return [""];
  const raw = env.PATHEXT ?? env.Pathext ?? ".COM;.EXE";
  const exts = raw
    .split(";")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e === ".exe" || e === ".com");
  return exts.length > 0 ? [...new Set(exts)] : [".exe"];
}

/** 依 PATH 順序找 `cinder-<名稱>`；找不到回 undefined。 */
export function findExternal(name: string, opts: FindOptions): string | undefined {
  const { env, platform } = opts;
  const isExecutable = opts.isExecutable ?? ((p: string) => defaultIsExecutable(p, platform));
  // Windows 的環境變數名稱不分大小寫；node 的 process.env 會處理，測試給的物件可能是 Path
  const pathVar = env.PATH ?? env.Path ?? "";
  const sep = platform === "win32" ? ";" : ":";
  const join_ = (dir: string, file: string) => (platform === "win32" ? `${dir.replace(/[\\/]+$/, "")}\\${file}` : posix.join(dir, file));
  for (const dir of pathVar.split(sep)) {
    // 空字串與相對路徑（`.`、`bin`）都相對於目前目錄：不找，避免在不信任的目錄（例如剛 clone 的 repo）
    // 被同名程式劫持（審查 2026-12-23）
    const isAbsolute = platform === "win32" ? win32.isAbsolute(dir) && /^([a-zA-Z]:[\\/]|\\\\)/.test(dir) : posix.isAbsolute(dir);
    if (dir.trim() === "" || !isAbsolute) continue;
    for (const ext of executableExtensions(platform, env)) {
      const candidate = join_(dir, `cinder-${name}${ext}`);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return undefined;
}

/**
 * 執行外部子指令：stdio 直接接上，回傳子行程的結束碼（被訊號結束時回 1）。
 * 子行程執行期間 cinder 自己忽略 Ctrl+C：同一個終端的 Ctrl+C 子行程也會收到，由它決定怎麼結束。
 */
export function runExternal(path: string, args: string[]): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const ignore = () => {};
    process.on("SIGINT", ignore);
    const child = spawn(path, args, { stdio: "inherit", shell: false, windowsHide: false });
    child.on("error", (e) => {
      process.off("SIGINT", ignore);
      reject(e);
    });
    child.on("exit", (code) => {
      process.off("SIGINT", ignore);
      resolvePromise(code ?? 1);
    });
  });
}
