/**
 * The three connection codes Chasy P hands out.
 *
 * Each kind has its own length so a code is recognisable at a glance and a
 * mistyped one is rejected before it reaches the network:
 *
 *   friend invite ........ 6 characters
 *   Open Chat room ....... 7 characters
 *   data migration ....... 8 characters
 *
 * Everything here is pure so the generator, normaliser and validator can be
 * tested without a browser.
 */

/** 26 letters + 10 digits; codes are uppercase only. */
export const CODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export const FRIEND_CODE_LENGTH = 6;
export const OPEN_CHAT_CODE_LENGTH = 7;
export const TRANSFER_CODE_LENGTH = 8;

export type CodeKind = "friend" | "openchat" | "transfer";

export const CODE_LENGTH: Record<CodeKind, number> = {
  friend: FRIEND_CODE_LENGTH,
  openchat: OPEN_CHAT_CODE_LENGTH,
  transfer: TRANSFER_CODE_LENGTH,
};

/** Fills the array with random indices into `alphabet`, without modulo bias. */
function randomIndexes(length: number, alphabetLength: number): number[] {
  const out: number[] = [];
  // 256 is not a multiple of 36, so values in the tail would over-represent the
  // first few characters. Reject them and draw again instead.
  const limit = Math.floor(256 / alphabetLength) * alphabetLength;
  while (out.length < length) {
    const bytes = new Uint8Array(length * 2);
    crypto.getRandomValues(bytes);
    for (const value of bytes) {
      if (value >= limit) continue;
      out.push(value % alphabetLength);
      if (out.length === length) break;
    }
  }
  return out;
}

/** A fresh code of the requested kind. */
export function makeCode(kind: CodeKind, random?: () => number): string {
  const length = CODE_LENGTH[kind];
  if (random) {
    return Array.from(
      { length },
      () => CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)] ?? "A"
    ).join("");
  }
  return randomIndexes(length, CODE_ALPHABET.length)
    .map((index) => CODE_ALPHABET[index])
    .join("");
}

/** Uppercases, strips separators and truncates to the kind's length. */
export function normalizeCode(value: unknown, kind: CodeKind): string {
  if (typeof value !== "string") return "";
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, CODE_LENGTH[kind]);
}

/** True when the value is exactly the right length for its kind. */
export function isValidCode(value: unknown, kind: CodeKind): boolean {
  return normalizeCode(value, kind).length === CODE_LENGTH[kind];
}

/**
 * Accepts a code that may have been typed with the old, uniform length.
 *
 * Codes are peer ids, not stored records, so a friend who still holds a
 * six-character invite simply keeps working: anything between the shortest and
 * longest length is passed through untouched after normalisation.
 */
export function coerceAnyCode(value: unknown, kind: CodeKind): string {
  const normalized = normalizeCode(value, kind);
  if (normalized.length === CODE_LENGTH[kind]) return normalized;
  // Tolerate the previous length for invites and rooms created before the split.
  const legacy = typeof value === "string"
    ? value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, FRIEND_CODE_LENGTH)
    : "";
  return normalized || legacy;
}
