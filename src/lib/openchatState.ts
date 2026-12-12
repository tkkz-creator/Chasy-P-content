/**
 * Local state + normalisation for Open Chat.
 *
 * All of this is pure so that untrusted room snapshots received over the wire
 * can be coerced into a safe shape before they touch React state.
 */

import { normalizeBannedWords } from "./moderation";
import {
  OPEN_CHAT_MAX_ADMINS,
  OPEN_CHAT_MAX_MEMBERS,
  normalizeRoomName,
  normalizeRoomRules,
  normalizeRoomTopic,
  type OpenChatMember,
  type OpenChatRoom,
  type OpenChatRole,
} from "./openchat";
import { sanitizeRemoteRoom } from "./openchatRemote";
import { normalizeHandle } from "./nickname";

export type OpenChatMessageKind = "text" | "system";

export type OpenChatMessage = {
  id: string;
  roomId: string;
  /** Seat id of the author; empty for system notices. */
  seatId: string;
  /** Anonymous number of the author; 0 for system notices. */
  userNumber: number;
  /**
   * Author handle as shown in the room (`user1#4821`). Stored with the message
   * so history keeps the name the author had when they sent it; never the
   * Chasy P account nickname.
   */
  senderName?: string;
  /** Id of the message this one quotes, for the inline reply preview. */
  replyTo?: string;
  /** Snapshot of the quoted author and text, so the quote survives deletion. */
  replyPreview?: { senderName: string; text: string };
  text: string;
  kind: OpenChatMessageKind;
  sentAt: number;
};

export type OpenChatState = {
  /** Rooms this account has joined, keyed by room id. */
  rooms: Record<string, OpenChatRoom>;
  /** This account's seat in each room, keyed by room id. */
  membership: Record<
    string,
    { memberId: string; userNumber: number; peerId: string; nickname?: string; tag?: number }
  >;
  /** Message history per room (bounded). */
  messages: Record<string, OpenChatMessage[]>;
  /** Last time this seat sent, for slow mode. */
  lastSentAt: Record<string, number>;
  /** Host-side ban list: roomId -> banned peer ids. */
  bans: Record<string, string[]>;
};

export const OPEN_CHAT_MESSAGE_LIMIT = 300;
export const OPEN_CHAT_ROOM_LIMIT = 5;

export const emptyOpenChatState = (): OpenChatState => ({
  rooms: {},
  membership: {},
  messages: {},
  lastSentAt: {},
  bans: {},
});

const text = (value: unknown, max: number): string =>
  typeof value === "string" ? value.slice(0, max) : "";

const num = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

const ROLE_VALUES: OpenChatRole[] = ["owner", "admin", "member"];

function normalizeRole(value: unknown): OpenChatRole {
  return ROLE_VALUES.includes(value as OpenChatRole) ? (value as OpenChatRole) : "member";
}

function normalizeMember(value: unknown): OpenChatMember | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = text(record.id, 80);
  const peerId = text(record.peerId, 80);
  const userNumber = num(record.userNumber);
  if (!id || !peerId || !userNumber) return null;
  const handle = normalizeHandle({ nickname: record.nickname, tag: record.tag }, userNumber, peerId);
  return {
    id,
    peerId,
    role: normalizeRole(record.role),
    userNumber,
    joinedAt: num(record.joinedAt),
    nickname: handle.nickname,
    tag: handle.tag,
  };
}

/** Coerces members: de-dupes ids/numbers, enforces caps, keeps exactly one owner. */
export function normalizeMembers(input: unknown): OpenChatMember[] {
  if (!Array.isArray(input)) return [];
  const seenIds = new Set<string>();
  const seenNumbers = new Set<number>();
  const out: OpenChatMember[] = [];
  let owners = 0;
  let admins = 0;

  for (const raw of input) {
    const member = normalizeMember(raw);
    if (!member) continue;
    if (seenIds.has(member.id) || seenNumbers.has(member.userNumber)) continue;
    if (out.length >= OPEN_CHAT_MAX_MEMBERS) break;

    let role = member.role;
    if (role === "owner") {
      if (owners >= 1) role = "admin";
      else owners += 1;
    }
    if (role === "admin") {
      if (admins >= OPEN_CHAT_MAX_ADMINS) role = "member";
      else admins += 1;
    }
    if (role === "member") {
      // nothing extra
    }
    seenIds.add(member.id);
    seenNumbers.add(member.userNumber);
    out.push({ ...member, role });
  }
  return out;
}

export function normalizeRoom(value: unknown): OpenChatRoom | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = text(record.id, 80);
  if (!id) return null;
  const members = normalizeMembers(record.members);
  const ownerId = text(record.ownerId, 80);
  return {
    id,
    name: normalizeRoomName(record.name) || "Untitled room",
    topic: normalizeRoomTopic(record.topic),
    code: text(record.code, 12).toUpperCase(),
    ownerId: members.some((member) => member.id === ownerId) ? ownerId : members[0]?.id ?? "",
    members,
    rules: normalizeRoomRules(record.rules),
    bannedWords: normalizeBannedWords(record.bannedWords),
    createdAt: num(record.createdAt),
  };
}

export function normalizeMessage(value: unknown): OpenChatMessage | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = text(record.id, 80);
  const roomId = text(record.roomId, 80);
  if (!id || !roomId) return null;
  const kind: OpenChatMessageKind = record.kind === "system" ? "system" : "text";
  return {
    id,
    roomId,
    seatId: text(record.seatId, 80),
    userNumber: num(record.userNumber),
    senderName: text(record.senderName, 40) || undefined,
    replyTo: text(record.replyTo, 80) || undefined,
    replyPreview:
      record.replyPreview && typeof record.replyPreview === "object"
        ? {
            senderName: text((record.replyPreview as Record<string, unknown>).senderName, 40),
            text: text((record.replyPreview as Record<string, unknown>).text, 200),
          }
        : undefined,
    text: text(record.text, 2000),
    kind,
    sentAt: num(record.sentAt),
  };
}

export function appendOpenMessage(
  list: OpenChatMessage[] | undefined,
  message: OpenChatMessage
): OpenChatMessage[] {
  const current = list ?? [];
  if (current.some((item) => item.id === message.id)) return current;
  const next = [...current, message].sort((a, b) => a.sentAt - b.sentAt);
  return next.length > OPEN_CHAT_MESSAGE_LIMIT ? next.slice(-OPEN_CHAT_MESSAGE_LIMIT) : next;
}

/**
 * Coerces a message that arrived over the wire (or from old storage).
 *
 * Neighbours are untrusted: without this an oversized text, a non-numeric
 * timestamp or a nested object in `replyPreview` would reach React state and the
 * history cap would count junk. Returns null when there is nothing usable.
 */
export function normalizeOpenChatMessage(
  input: unknown,
  roomId: string
): OpenChatMessage | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const id = text(record.id, 80);
  if (!id) return null;
  const kind: OpenChatMessageKind = record.kind === "system" ? "system" : "text";
  const replyPreviewRaw =
    record.replyPreview && typeof record.replyPreview === "object"
      ? (record.replyPreview as Record<string, unknown>)
      : null;
  const replyPreview = replyPreviewRaw
    ? (() => {
        const senderName = text(replyPreviewRaw.senderName, 40);
        const quoted = text(replyPreviewRaw.text, 200);
        return senderName || quoted ? { senderName, text: quoted } : undefined;
      })()
    : undefined;
  return {
    id,
    roomId: text(record.roomId, 80) || roomId,
    seatId: text(record.seatId, 80),
    userNumber: num(record.userNumber),
    senderName: text(record.senderName, 40) || undefined,
    replyTo: text(record.replyTo, 80) || undefined,
    replyPreview,
    text: text(record.text, 2000),
    kind,
    sentAt: typeof record.sentAt === "number" && Number.isFinite(record.sentAt)
      ? Math.floor(record.sentAt)
      : Date.now(),
  };
}

export function normalizeOpenChatState(input: unknown): OpenChatState {
  const base = emptyOpenChatState();
  if (!input || typeof input !== "object") return base;
  const record = input as Record<string, unknown>;

  const roomsSource = record.rooms;
  if (roomsSource && typeof roomsSource === "object") {
    Object.entries(roomsSource as Record<string, unknown>).forEach(([key, value]) => {
      const room = normalizeRoom(value);
      if (room) base.rooms[key] = room;
    });
  }

  const membershipSource = record.membership;
  if (membershipSource && typeof membershipSource === "object") {
    Object.entries(membershipSource as Record<string, unknown>).forEach(([key, value]) => {
      if (!value || typeof value !== "object") return;
      const item = value as Record<string, unknown>;
      const memberId = text(item.memberId, 80);
      if (!memberId) return;
      const userNumber = num(item.userNumber);
      const handle = normalizeHandle(
        { nickname: item.nickname, tag: item.tag },
        userNumber,
        text(item.peerId, 80) || memberId
      );
      base.membership[key] = {
        memberId,
        userNumber,
        peerId: text(item.peerId, 80),
        nickname: handle.nickname,
        tag: handle.tag,
      };
    });
  }

  const messagesSource = record.messages;
  if (messagesSource && typeof messagesSource === "object") {
    Object.entries(messagesSource as Record<string, unknown>).forEach(([key, value]) => {
      if (!Array.isArray(value)) return;
      const list: OpenChatMessage[] = [];
      value.forEach((raw) => {
        const message = normalizeMessage(raw);
        if (message) list.push(message);
      });
      base.messages[key] = list.slice(-OPEN_CHAT_MESSAGE_LIMIT);
    });
  }

  const lastSentSource = record.lastSentAt;
  if (lastSentSource && typeof lastSentSource === "object") {
    Object.entries(lastSentSource as Record<string, unknown>).forEach(([key, value]) => {
      const at = num(value);
      if (at) base.lastSentAt[key] = at;
    });
  }

  const bansSource = record.bans;
  if (bansSource && typeof bansSource === "object") {
    Object.entries(bansSource as Record<string, unknown>).forEach(([key, value]) => {
      if (!Array.isArray(value)) return;
      base.bans[key] = value.filter((item): item is string => typeof item === "string").slice(0, 500);
    });
  }

  return base;
}

export { sanitizeRemoteRoom };
