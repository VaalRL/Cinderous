// App 的 EK 轉接層（ADR-0434；SDK ADR 0151、0152）：`fsState.keys` ⇄ SDK 的 `CinderEkKeyring`。
//
// 🔴 磁碟格式不動：`fsState` 仍是唯一的真相。每次要動自己的 EK（換鑰、修剪、合併其他裝置分發來的）時，
//    才從 `fsState.keys` 建一個金鑰環，動完轉回同一形狀寫回去。
// 🔴 轉換照 ADR-0434 的遷移規則：逐把驗證 → 本機試解 → 轉回比對；任何一步不對就回 `null`，
//    呼叫端退回原本的程式，`fsState` 不被改寫。
//
// 只管「自己的 EK 的生命週期」。聯絡人的 EK、釘選、解封候選（`fsRecipientKeys`，與背景收件共用，ADR-0415）不經過這裡。
import { CinderEkKeyring, Identity } from "@cinderous/client";
export type { CinderEkKeyring } from "@cinderous/client";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { EkKey } from "./ek-envelope.js";
import { pqKeyFromStored } from "./hybrid-kem.js";
import { generateSecretKey, getPublicKey, nsecDecode, nsecEncode, type SecretKey } from "./keys.js";
import { sealAndWrap } from "./nip59.js";

export type EkKeyringFailure = "bad-key" | "pk-mismatch" | "bad-seed" | "self-test" | "round-trip";

export interface EkKeyringOptions {
  now?: () => number;
}

/**
 * 從 `fsState.keys` 建金鑰環。`keys` 可以是空的（未啟用或已退場：之後 `rotate()` 生第一把）。
 * 失敗回 `{ error }`，呼叫端要退回原本的程式。
 */
export function ekKeyringFromFsKeys(
  identitySk: SecretKey,
  keys: readonly EkKey[],
  opts: EkKeyringOptions = {},
): { ring: CinderEkKeyring } | { error: EkKeyringFailure } {
  const stored: { sk: string; at: number; pq?: string }[] = [];
  for (const k of keys) {
    let sk: Uint8Array;
    try {
      sk = nsecDecode(k.nsec);
    } catch {
      return { error: "bad-key" };
    }
    if (!Number.isFinite(k.at)) return { error: "bad-key" };
    if (getPublicKey(sk) !== k.pk) return { error: "pk-mismatch" };
    // 壞種子不得丟掉後照常匯入（ADR-0434 規則 2）：那會讓公告退回 v1，釘選過我的人全部報降級
    if (k.pq !== undefined && pqKeyFromStored(k.pq) === undefined) return { error: "bad-seed" };
    stored.push({ sk: bytesToHex(sk), at: k.at, ...(k.pq ? { pq: k.pq } : {}) });
  }
  const identity = Identity.fromNsec(nsecEncode(identitySk));
  const ring = CinderEkKeyring.fromState(identity, JSON.stringify({ v: 1, keys: stored, pins: {}, seen: {} }), {
    engines: ["cinder-ek"], // App 沒有雙棘輪（ADR-0434）
    ...(opts.now ? { now: opts.now } : {}),
  });
  if (!selfTest(ring, keys)) return { error: "self-test" };
  if (!sameKeys(fsKeysFromEkKeyring(ring), keys)) return { error: "round-trip" };
  return { ring };
}

/** 金鑰環轉回 `fsState.keys` 的形狀（`{ nsec, pk, at, pq? }`）。 */
export function fsKeysFromEkKeyring(ring: CinderEkKeyring): EkKey[] {
  return ring.exportEkKeys();
}

/**
 * 本機試解（ADR-0434 規則 3）：對每一把 EK 各封一則測試 wrap（有種子就走混合式），金鑰環要用 EK 解開、內容相同。
 * 只在本機、不上網。
 */
function selfTest(ring: CinderEkKeyring, keys: readonly EkKey[]): boolean {
  const probe = generateSecretKey();
  for (const k of keys) {
    const pq = k.pq ? pqKeyFromStored(k.pq) : undefined;
    const content = `ek-self-test:${k.pk}`;
    const wrap = sealAndWrap({ kind: 14, created_at: Math.floor(Date.now() / 1000), tags: [], content }, probe, pq ? { pk: k.pk, pq: pq.pk } : k.pk, {
      kind: 1059,
      tags: [],
    });
    try {
      const opened = ring.open(wrap);
      if (opened.via !== "ek" || opened.rumor.content !== content) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** 依 `pk` 比對：集合相同、`at` 相同、`pq` 相同（ADR-0434 規則 4）。 */
export function sameKeys(a: readonly EkKey[], b: readonly EkKey[]): boolean {
  if (a.length !== b.length) return false;
  const byPk = new Map(b.map((k) => [k.pk, k]));
  return a.every((k) => {
    const o = byPk.get(k.pk);
    return o !== undefined && o.at === k.at && o.pq === k.pq && o.nsec === k.nsec;
  });
}
