import { describe, expect, it } from "vitest";
import { executableExtensions, findExternal, runExternal } from "./external.js";

describe("外部子指令（ADR-0428）", () => {
  it("依 PATH 順序找，第一個找到的勝出", () => {
    const files = new Set(["/b/cinder-abeacomm", "/c/cinder-abeacomm"]);
    const found = findExternal("abeacomm", {
      env: { PATH: "/a:/b:/c" },
      platform: "linux",
      isExecutable: (p) => files.has(p),
    });
    expect(found).toBe("/b/cinder-abeacomm");
  });

  it("找不到 → undefined；PATH 的空項目（目前目錄）不找", () => {
    const seen: string[] = [];
    const found = findExternal("abeacomm", {
      env: { PATH: ":/a::" },
      platform: "linux",
      isExecutable: (p) => (seen.push(p), false),
    });
    expect(found).toBeUndefined();
    expect(seen).toEqual(["/a/cinder-abeacomm"]);
  });

  it("相對路徑的 PATH 項目（. 、bin、Windows 的 \\tools 或 C:tools）不找", () => {
    const seen: string[] = [];
    findExternal("abeacomm", { env: { PATH: ".:bin:./x:/ok" }, platform: "linux", isExecutable: (p) => (seen.push(p), false) });
    expect(seen).toEqual(["/ok/cinder-abeacomm"]);
    const seenWin: string[] = [];
    findExternal("abeacomm", {
      env: { Path: ".;.\\bin;\\tools;C:tools;C:\\ok;\\\\srv\\share", PATHEXT: ".EXE" },
      platform: "win32",
      isExecutable: (p) => (seenWin.push(p), false),
    });
    expect(seenWin).toEqual(["C:\\ok\\cinder-abeacomm.exe", "\\\\srv\\share\\cinder-abeacomm.exe"]);
  });

  it("Windows：依 PATHEXT 找 .exe／.com，不找批次檔", () => {
    expect(executableExtensions("win32", { PATHEXT: ".COM;.EXE;.BAT;.CMD;.VBS;.JS" })).toEqual([".com", ".exe"]);
    expect(executableExtensions("win32", { PATHEXT: ".CMD;.BAT" })).toEqual([".exe"]);
    expect(executableExtensions("linux", { PATHEXT: ".EXE" })).toEqual([""]);
    const seen: string[] = [];
    const found = findExternal("abeacomm", {
      env: { Path: "C:\\tools\\;D:\\bin", PATHEXT: ".CMD;.EXE" },
      platform: "win32",
      isExecutable: (p) => (seen.push(p), p === "D:\\bin\\cinder-abeacomm.exe"),
    });
    expect(found).toBe("D:\\bin\\cinder-abeacomm.exe");
    expect(seen).toEqual(["C:\\tools\\cinder-abeacomm.exe", "D:\\bin\\cinder-abeacomm.exe"]);
  });

  it("執行：參數原封不動、傳回子行程的結束碼", async () => {
    const code = await runExternal(process.execPath, ["-e", "process.exit(process.argv[1] === 'a b;c' ? 7 : 1)", "a b;c"]);
    expect(code).toBe(7);
  });

  it("執行不了 → 拋錯（main 會回非預期錯誤）", async () => {
    await expect(runExternal("/definitely/not/here/cinder-x", [])).rejects.toThrow();
  });
});
