/**
 * Display names for Open Chat and the Public Square.
 *
 * Open Chat is anonymous, so a member gets a short user-chosen nickname plus a
 * four-digit discriminator: `user1#4821`. The tag is generated once per
 * identity and room and then persisted, so the same person keeps the same
 * handle while they stay in a room, and two people who both pick `user1` stay
 * distinguishable.
 *
 * Direct (friend) chats keep the plain nickname — see `directLabel`.
 */

/** Letters, digits and underscore; 3–12 characters. */
export const NICKNAME_MIN = 3;
export const NICKNAME_MAX = 12;
export const NICKNAME_PATTERN = /^[A-Za-z0-9_]{3,12}$/;
export const NICKNAME_TAG_DIGITS = 4;
export const NICKNAME_TAG_MIN = 1000;
export const NICKNAME_TAG_MAX = 9999;

/**
 * Default nickname handed to a new seat before the member picks one. Two-letter
 * `user` plus the seat number, matching the `user1` shape the UI expects.
 */
export function defaultNickname(userNumber: number): string {
  const n = Number.isFinite(userNumber) && userNumber > 0 ? Math.floor(userNumber) : 1;
  return `user${n}`;
}

export function isValidNickname(value: string): boolean {
  return NICKNAME_PATTERN.test(value);
}

/** Trims and strips characters that the pattern would reject. */
export function sanitizeNickname(value: string): string {
  return value
    .trim()
    .replace(/[^A-Za-z0-9_]/g, "")
    .slice(0, NICKNAME_MAX);
}

/**
 * Four random digits, 1000–9999 (never a leading zero, so the tag always reads
 * as a four-digit number).
 */
export function randomTag(random: () => number = Math.random): number {
  const span = NICKNAME_TAG_MAX - NICKNAME_TAG_MIN + 1;
  const value = Math.floor(random() * span);
  return NICKNAME_TAG_MIN + Math.min(Math.max(value, 0), span - 1);
}

/**
 * Picks a tag that is not already used by another seat with the same nickname
 * in this room. Falls back to any free tag, then to a deterministic one, so
 * this always terminates even with a degenerate random source.
 */
export function nextTag(
  nickname: string,
  taken: Array<{ nickname: string; tag: number }>,
  random: () => number = Math.random
): number {
  const used = new Set(taken.filter((item) => item.nickname === nickname).map((item) => item.tag));
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const candidate = randomTag(random);
    if (!used.has(candidate)) return candidate;
  }
  for (let candidate = NICKNAME_TAG_MIN; candidate <= NICKNAME_TAG_MAX; candidate += 1) {
    if (!used.has(candidate)) return candidate;
  }
  return NICKNAME_TAG_MIN;
}

export type Handle = { nickname: string; tag: number };

/** `user1#4821` */
export function openChatLabel(handle: Handle | null | undefined, userNumber: number): string {
  if (!handle) return defaultNickname(userNumber);
  const nickname = isValidNickname(handle.nickname) ? handle.nickname : defaultNickname(userNumber);
  const tag = Number.isFinite(handle.tag) ? Math.floor(handle.tag) : randomTag();
  return `${nickname}#${String(tag).padStart(NICKNAME_TAG_DIGITS, "0")}`;
}

/** Main (direct) chat shows the plain nickname, without the discriminator. */
export function directLabel(nickname: string | null | undefined): string {
  const value = (nickname ?? "").trim();
  return value || "user";
}

/**
 * Stable tag for a seat whose handle was never stored (older data, or a peer
 * that has not picked a nickname yet): hashing the peer id keeps the label the
 * same across reloads instead of flickering to a new number every time.
 */
export function hashTag(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const span = NICKNAME_TAG_MAX - NICKNAME_TAG_MIN + 1;
  return NICKNAME_TAG_MIN + (Math.abs(hash) % span);
}

/**
 * Reads a persisted handle, ignoring junk from older versions or bad storage.
 * `seed` (usually the peer id) makes the fallback tag deterministic.
 */
export function normalizeHandle(input: unknown, userNumber: number, seed = ""): Handle {
  if (!input || typeof input !== "object") {
    return { nickname: defaultNickname(userNumber), tag: seed ? hashTag(seed) : randomTag() };
  }
  const record = input as { nickname?: unknown; tag?: unknown };
  const nickname =
    typeof record.nickname === "string" && isValidNickname(record.nickname)
      ? record.nickname
      : defaultNickname(userNumber);
  const rawTag = typeof record.tag === "number" ? record.tag : Number(record.tag);
  const tag =
    Number.isFinite(rawTag) && rawTag >= NICKNAME_TAG_MIN && rawTag <= NICKNAME_TAG_MAX
      ? Math.floor(rawTag)
      : seed
        ? hashTag(`${seed}:${nickname}`)
        : randomTag();
  return { nickname, tag };
}
