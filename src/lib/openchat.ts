/**
 * Pure rules for the Open Chat feature.
 *
 * Open Chat rooms are anonymous, publicly discoverable rooms. Everything in
 * this module is a plain function so the invariants (member cap, admin cap,
 * anonymous naming, ownership transfer) can be unit-tested without a browser.
 */

import { OPEN_CHAT_CODE_LENGTH as OPEN_CHAT_ROOM_CODE_LENGTH } from "./codes";
import { openChatLabel } from "./nickname";

export const OPEN_CHAT_MAX_MEMBERS = 500;
export const OPEN_CHAT_MAX_ADMINS = 30;
export const OPEN_CHAT_MAX_ROOMS_PER_USER = 5;
export const OPEN_CHAT_NAME_MAX = 30;
export const OPEN_CHAT_RULES_MAX = 500;
export const OPEN_CHAT_TOPIC_MAX = 80;
/** Re-exported so room codes stay in one place with the other code kinds. */
export const OPEN_CHAT_CODE_LENGTH = OPEN_CHAT_ROOM_CODE_LENGTH;
export const OPEN_CHAT_OWNER_NAME = "Owner";

/** Slow mode: minimum gap between messages from one anonymous seat. */
export const OPEN_CHAT_SLOW_MODE_SECONDS = 5;

export type OpenChatRole = "owner" | "admin" | "member";

export const OPEN_CHAT_ROLE_LABELS: Record<OpenChatRole, string> = {
  owner: "Owner",
  admin: "Administrator",
  member: "Member",
};

export type OpenChatMember = {
  /** Stable per-room seat id. Never a nickname — Open Chat is anonymous. */
  id: string;
  peerId: string;
  role: OpenChatRole;
  /** Assigned display number, e.g. 1 for "user1". */
  userNumber: number;
  joinedAt: number;
  /**
   * Member-chosen short nickname. Never the Chasy P account name: Open Chat
   * stays anonymous, this is only an in-room handle.
   */
  nickname?: string;
  /** Four-digit discriminator so `user1#4821` stays unique inside a room. */
  tag?: number;
};

export type OpenChatRoom = {
  id: string;
  name: string;
  topic: string;
  code: string;
  ownerId: string;
  members: OpenChatMember[];
  rules: string;
  bannedWords: string[];
  createdAt: number;
};

export type OpenChatMembership = {
  roomId: string;
  /** The local owner account that joined this room. */
  ownerId: string;
  myMemberId: string;
  userNumber: number;
  code: string;
  joinedAt: number;
  /** This seat's handle, persisted so the tag never changes while in a room. */
  nickname?: string;
  tag?: number;
};

/** "User: 1" — kept for compatibility; prefer `seatLabel`. */
export function anonymousLabel(userNumber: number): string {
  const n = Number.isFinite(userNumber) && userNumber > 0 ? Math.floor(userNumber) : 1;
  return `User: ${n}`;
}

/**
 * Display name for a seat: `user1#4821` once a handle is known, otherwise the
 * plain `user1` default. Never reveals the account nickname.
 */
export function seatLabel(
  member: { userNumber: number; nickname?: string; tag?: number } | null | undefined,
  fallbackNumber = 1
): string {
  const number = member?.userNumber ?? fallbackNumber;
  return openChatLabel(
    member && member.nickname ? { nickname: member.nickname, tag: member.tag ?? 0 } : null,
    number
  );
}

/** Lowest unused positive integer, so numbers stay compact as people leave. */
export function nextUserNumber(members: OpenChatMember[]): number {
  const used = new Set(members.map((member) => member.userNumber));
  let candidate = 1;
  while (used.has(candidate)) candidate += 1;
  return candidate;
}

export function countRoles(room: OpenChatRoom): { owner: number; admin: number; member: number } {
  return room.members.reduce(
    (acc, member) => {
      if (member.role === "owner") acc.owner += 1;
      else if (member.role === "admin") acc.admin += 1;
      else acc.member += 1;
      return acc;
    },
    { owner: 0, admin: 0, member: 0 }
  );
}

export function adminCount(room: OpenChatRoom): number {
  return room.members.filter((member) => member.role === "admin").length;
}

export function canAddMember(room: OpenChatRoom): boolean {
  return room.members.length < OPEN_CHAT_MAX_MEMBERS;
}

export function canPromoteToAdmin(room: OpenChatRoom): boolean {
  return adminCount(room) < OPEN_CHAT_MAX_ADMINS;
}

export function isOwner(room: OpenChatRoom, memberId: string): boolean {
  const member = room.members.find((item) => item.id === memberId);
  return !!member && member.role === "owner";
}

export function isAdminOrOwner(room: OpenChatRoom, memberId: string): boolean {
  const member = room.members.find((item) => item.id === memberId);
  return !!member && (member.role === "owner" || member.role === "admin");
}

export type ModerationResult = { ok: true } | { ok: false; reason: string };

/** Room governance powers: rules, banned words, bans, promotion. */
export function canModerate(room: OpenChatRoom, memberId: string): boolean {
  return isAdminOrOwner(room, memberId);
}

/**
 * Owner-only transfer of ownership (e.g. when the owner leaves), promoting the
 * longest-standing administrator if there is one.
 */
export function transferOwnership(room: OpenChatRoom, leavingMemberId: string): OpenChatRoom {
  const remaining = room.members.filter((member) => member.id !== leavingMemberId);
  const successor =
    remaining.find((member) => member.role === "admin") ??
    remaining.slice().sort((a, b) => a.joinedAt - b.joinedAt)[0];
  if (!successor) return { ...room, members: remaining, ownerId: "" };
  return {
    ...room,
    ownerId: successor.id,
    members: remaining.map((member) =>
      member.id === successor.id ? { ...member, role: "owner" as const } : member
    ),
  };
}

export function normalizeRoomCode(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, OPEN_CHAT_CODE_LENGTH);
}

export function isValidRoomCode(value: unknown): boolean {
  return normalizeRoomCode(value).length === OPEN_CHAT_CODE_LENGTH;
}

export function normalizeRoomName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, OPEN_CHAT_NAME_MAX);
}

export function normalizeRoomRules(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.slice(0, OPEN_CHAT_RULES_MAX);
}

export function normalizeRoomTopic(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, OPEN_CHAT_TOPIC_MAX);
}

/** Simple per-seat rate limit for slow mode. Returns ms remaining, 0 when free. */
export function slowModeWaitMs(lastSentAt: number, now: number, enabled: boolean): number {
  if (!enabled) return 0;
  const elapsed = now - lastSentAt;
  const window = OPEN_CHAT_SLOW_MODE_SECONDS * 1000;
  return elapsed >= window ? 0 : window - elapsed;
}

/**
 * Removes a member and, if they were the owner, hands the room to a successor.
 * Returns the room plus whether the room should be considered abandoned.
 */
export function removeMember(room: OpenChatRoom, memberId: string): { room: OpenChatRoom; abandoned: boolean } {
  const target = room.members.find((member) => member.id === memberId);
  if (!target) return { room, abandoned: room.members.length === 0 };
  if (target.role === "owner") {
    const next = transferOwnership(room, memberId);
    return { room: next, abandoned: next.members.length === 0 };
  }
  return { room: { ...room, members: room.members.filter((member) => member.id !== memberId) }, abandoned: false };
}
