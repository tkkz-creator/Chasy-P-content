/**
 * Pure, dependency-free sanitizers for values that arrive over the wire.
 *
 * Everything received from a peer is untrusted: a malicious client can send any
 * JSON shape it likes. These helpers coerce that input into the exact types the
 * UI renders, so a bad payload can never reach the render tree.
 *
 * Kept free of React/DOM imports so they can be unit-tested directly.
 */

export const MAX_AVATAR_DATA_URL_LENGTH = 48 * 1024;
const AVATAR_DATA_URL_RE = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const COLOR_RE = /^#[0-9A-Fa-f]{3,8}$/;
const PEER_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Truncates an untrusted string, returning "" for non-strings. */
export function safeString(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

/** A finite, non-negative timestamp; 0 when the value is unusable. */
export function safeTimestamp(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

/** An identifier we are willing to store or compare against. */
export function safeId(value: unknown): string {
  if (typeof value !== "string") return "";
  return ID_RE.test(value) ? value : "";
}

/** A PeerJS id. PeerJS ids are limited to a conservative charset. */
export function safePeerId(value: unknown): string {
  if (typeof value !== "string") return "";
  return PEER_ID_RE.test(value) ? value : "";
}

export function safeColor(value: unknown): string {
  if (typeof value !== "string") return "#315CFF";
  return COLOR_RE.test(value) ? value : "#315CFF";
}

/**
 * Only accept a base64 image data URL of an allowed type and bounded size.
 * Rejecting anything else prevents both junk rendering and oversized payloads
 * being persisted into localStorage.
 */
export function safeAvatarUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length > MAX_AVATAR_DATA_URL_LENGTH) return null;
  return AVATAR_DATA_URL_RE.test(value) ? value : null;
}

export function safeBoolean(value: unknown): boolean {
  return value === true;
}
