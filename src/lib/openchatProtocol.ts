/**
 * Open Chat wire protocol.
 *
 * Rooms are anonymous and identified by a 6-character code. Peers join a
 * rendezvous peer id derived from the code, and the room owner acts as a relay
 * so 500-member rooms never need a full mesh.
 *
 * Packets:
 *   oc-intro   joining peer announces itself to the owner
 *   oc-welcome owner replies with the room snapshot (member's seat included)
 *   oc-sync    owner broadcasts an updated room snapshot
 *   oc-msg     a room message
 *   oc-leave   member leaves voluntarily
 *   oc-kick    owner removes a seat
 *   oc-remove  owner tells a removed seat it was removed
 */

import type { OpenChatRoom, OpenChatRole } from "./openchat";
import type { OpenChatMessage } from "./openchatState";

export const OPEN_CHAT_PEER_PREFIX = "chsyp-oc-";

export type OpenChatSeat = {
  id: string;
  peerId: string;
  userNumber: number;
  joinedAt: number;
  /** In-room handle: short nickname plus a four-digit discriminator. */
  nickname?: string;
  tag?: number;
};

export type OpenChatPacket =
  | {
      type: "oc-intro";
      roomCode: string;
      requestId: string;
      memberId: string;
      peerId: string;
      userNumber: number;
      nickname?: string;
      tag?: number;
    }
  | {
      type: "oc-welcome";
      roomCode: string;
      requestId: string;
      roomName: string;
      topic: string;
      rules: string;
      bannedWords: string[];
      members: OpenChatSeat[];
      seatId: string;
      userNumber: number;
    }
  | {
      type: "oc-sync";
      roomCode: string;
      roomName: string;
      topic: string;
      rules: string;
      bannedWords: string[];
      members: OpenChatSeat[];
    }
  | { type: "oc-msg"; roomCode: string; message: OpenChatMessage }
  | { type: "oc-leave"; roomCode: string; seatId: string; peerId: string }
  | { type: "oc-kick"; roomCode: string; seatId: string; peerId: string; byName: string }
  | { type: "oc-remove"; roomCode: string; seatId: string };

export function rendezvousId(roomCode: string): string {
  return `${OPEN_CHAT_PEER_PREFIX}${roomCode.toLowerCase()}`;
}

export function roleLabel(role: OpenChatRole): string {
  return role === "owner" ? "Owner" : role === "admin" ? "Administrator" : "Member";
}

export function seatToMember(seat: OpenChatSeat, role: OpenChatRole) {
  return { ...seat, role };
}

export function roomToSyncPayload(room: OpenChatRoom): Extract<OpenChatPacket, { type: "oc-sync" }> {
  return {
    type: "oc-sync",
    roomCode: room.code,
    roomName: room.name,
    topic: room.topic,
    rules: room.rules,
    bannedWords: room.bannedWords,
    members: room.members.map(({ id, peerId, userNumber, joinedAt }) => ({
      id,
      peerId,
      userNumber,
      joinedAt,
    })),
  };
}
