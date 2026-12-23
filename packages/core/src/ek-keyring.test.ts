// ADR-0434：App 的 EK 轉接層（`fsState.keys` ⇄ SDK `CinderEkKeyring`）。
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { EkKey } from "./ek-envelope.js";
import { ekKeyringFromFsKeys, fsKeysFromEkKeyring, sameKeys } from "./ek-keyring.js";
import { encodePqSeed, generatePqSeed, pqKeyFromStored } from "./hybrid-kem.js";
import { generateSecretKey, getPublicKey, nsecDecode, nsecEncode } from "./keys.js";
import { sealAndWrap, type NostrEvent } from "./index.js";
import { FS_GRACE_MS, FS_ROTATE_INTERVAL_MS, generateEncryptionKey, pruneFsKeys, shouldRotateFs } from "./subkey.js";

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;
const FILE = fileURLToPath(new URL("./golden/ek-keyring.golden.json", import.meta.url));

/** 照 App 現行的生鑰方式（`enableFs`／`rotateEncryptionKey`）生一把 */
function appKey(at: number, seed = true): EkKey {
  const ek = generateEncryptionKey();
  return { nsec: nsecEncode(ek.sk), pk: ek.pk, at, ...(seed ? { pq: encodePqSeed(generatePqSeed()) } : {}) };
}

/** 照 App 現行的送出路徑封給某一把 EK（有種子就混合式） */
function sealTo(key: EkKey, content: string): NostrEvent {
  const pq = key.pq ? pqKeyFromStored(key.pq) : undefined;
  return sealAndWrap({ kind: 14, created_at: Math.floor(T0 / 1000), tags: [], content }, generateSecretKey(), pq ? { pk: key.pk, pq: pq.pk } : key.pk, {
    kind: 1059,
    tags: [],
  });
}

interface GoldenCase {
  name: string;
  keys: EkKey[];
  wraps: { pk: string; content: string; event: NostrEvent }[];
}

function makeGolden(): { identitySk: string; cases: GoldenCase[] } {
  const current = appKey(T0);
  const old = appKey(T0 - 3 * DAY);
  const classic = appKey(T0, false);
  const seeded = appKey(T0);
  const { pq: _drop, ...seedless } = seeded;
  const cases: { name: string; keys: EkKey[] }[] = [
    { name: "古典單把", keys: [classic] },
    { name: "古典＋種子", keys: [seeded] },
    { name: "current＋grace 內舊把", keys: [old, current] },
    { name: "ADR-0403 沒種子的同一把", keys: [seedless] },
    { name: "keys 為空", keys: [] },
  ];
  return {
    identitySk: nsecEncode(generateSecretKey()),
    cases: cases.map((c) => ({ ...c, wraps: c.keys.map((k, i) => ({ pk: k.pk, content: `${c.name}#${i}`, event: sealTo(k, `${c.name}#${i}`) })) })),
  };
}

describe("黃金向量（ADR-0434）", () => {
  if (process.env.UPDATE_EK_GOLDEN === "1") writeFileSync(FILE, `${JSON.stringify(makeGolden(), null, 2)}\n`);
  const golden = JSON.parse(readFileSync(FILE, "utf8")) as ReturnType<typeof makeGolden>;
  const identitySk = nsecDecode(golden.identitySk);

  for (const c of golden.cases) {
    it(`${c.name}：轉成金鑰環後每則都用 EK 解開、內容相同；轉回與原本相等`, () => {
      const result = ekKeyringFromFsKeys(identitySk, c.keys, { now: () => T0 });
      expect("ring" in result).toBe(true);
      if (!("ring" in result)) return;
      for (const w of c.wraps) {
        const opened = result.ring.open(w.event);
        expect(opened.via).toBe("ek");
        expect(opened.rumor.content).toBe(w.content);
      }
      expect(sameKeys(fsKeysFromEkKeyring(result.ring), c.keys)).toBe(true);
      expect(result.ring.hasKeys).toBe(c.keys.length > 0);
    });
  }
});

describe("壞資料一律中止、不改輸入（ADR-0434 規則 2）", () => {
  const sk = generateSecretKey();
  const good = appKey(T0);
  const cases: [string, EkKey, string][] = [
    ["pk 不符", { ...good, pk: getPublicKey(generateSecretKey()) }, "pk-mismatch"],
    ["壞種子", { ...good, pq: "AAAA" }, "bad-seed"],
    ["亂碼 nsec", { ...good, nsec: "nsec1garbage" }, "bad-key"],
    ["時間不是數字", { ...good, at: Number.NaN }, "bad-key"],
  ];
  for (const [name, bad, error] of cases) {
    it(name, () => {
      const keys = [good, bad];
      const before = JSON.stringify(keys);
      expect(ekKeyringFromFsKeys(sk, keys)).toEqual({ error });
      expect(JSON.stringify(keys)).toBe(before);
    });
  }
});

describe("輪替與修剪等價（ADR-0434）", () => {
  it("假時鐘跑 30 天：App 現行路徑與金鑰環路徑每天的金鑰數量與時間相同", () => {
    let now = T0;
    const sk = generateSecretKey();
    let legacy: EkKey[] = [appKey(now)];
    let viaRing: EkKey[] = [...legacy];
    for (let day = 0; day < 30; day++) {
      now += DAY;
      // App 現行：開機修剪、到期輪替（maybeAutoRotateFs → rotateEncryptionKey → pruneFs）
      legacy = pruneFsKeys(legacy, now);
      if (shouldRotateFs(legacy, now)) legacy = pruneFsKeys([...legacy, appKey(now)], now);
      // 金鑰環路徑
      const r = ekKeyringFromFsKeys(sk, viaRing, { now: () => now });
      if (!("ring" in r)) throw new Error(r.error);
      r.ring.prune();
      if (shouldRotateFs(fsKeysFromEkKeyring(r.ring), now)) r.ring.rotate();
      viaRing = fsKeysFromEkKeyring(r.ring);
      expect(viaRing.map((k) => k.at).sort()).toEqual(legacy.map((k) => k.at).sort());
    }
    expect(FS_ROTATE_INTERVAL_MS).toBe(7 * DAY);
    expect(FS_GRACE_MS).toBe(7 * DAY);
  });

  it("空金鑰環 rotate()＝重新啟用：生一把帶種子的 EK，App 舊讀取器讀得懂", () => {
    const r = ekKeyringFromFsKeys(generateSecretKey(), [], { now: () => T0 });
    if (!("ring" in r)) throw new Error(r.error);
    r.ring.rotate();
    const [k] = fsKeysFromEkKeyring(r.ring);
    expect(k!.at).toBe(T0);
    expect(getPublicKey(nsecDecode(k!.nsec))).toBe(k!.pk);
    expect(pqKeyFromStored(k!.pq!)).toBeDefined();
  });
});

describe("降版（ADR-0434）", () => {
  it("金鑰環寫回的形狀就是 StoredFsKey：舊版直接讀 JSON、用 nsec 解封得開", () => {
    const key = appKey(T0);
    const r = ekKeyringFromFsKeys(generateSecretKey(), [key], { now: () => T0 + DAY });
    if (!("ring" in r)) throw new Error(r.error);
    r.ring.rotate();
    const saved = JSON.parse(JSON.stringify({ enabled: true, keys: fsKeysFromEkKeyring(r.ring) })) as { keys: EkKey[] };
    expect(saved.keys.every((k) => Object.keys(k).every((f) => ["nsec", "pk", "at", "pq"].includes(f)))).toBe(true);
    expect(saved.keys.map((k) => k.pk)).toContain(key.pk);
  });
});
