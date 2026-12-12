/**
 * Integrity checks for remote Open Chat room snapshots.
 *
 * A room snapshot arrives from another peer and is fully attacker-controlled:
 * it can claim extra members, an inflated admin count, a different owner, or a
 * seat id that belongs to someone else. These checks reduce it to something
 * safe to merge before it can be written to local state.
 */

import {
  OPEN_CHAT_MAX_ADMINS,
  OPEN_CHAT_MAX_MEMBERS,
  type OpenChatRoom,
} from "./openchat";
import { normalizeRoom } from "./openchatState";

export function sanitizeRemoteRoom(input: unknown, expectedRoomId: string): OpenChatRoom | null {
  const room = normalizeRoom(input);
  if (!room) return null;
  // Never allow a snapshot to bleed into a different room's slot.
  if (!expectedRoomId || room.id !== expectedRoomId) return null;
  if (room.members.length === 0) return null;
  if (room.members.length > OPEN_CHAT_MAX_MEMBERS) return null;
  if (room.members.filter((member) => member.role === "admin").length > OPEN_CHAT_MAX_ADMINS) return null;
  if (!room.ownerId) return null;
  const owner = room.members.find((member) => member.id === room.ownerId);
  if (!owner || owner.role !== "owner") return null;
  return room;
}

/** True when `peerId` occupies a seat in this room. */
export function peerIsMember(room: OpenChatRoom, peerId: string): boolean {
  return !!peerId && room.members.some((member) => member.peerId === peerId);
}

/**
 * Merges a validated remote snapshot into the local room.
 *
 * The occupant of a seat cannot be changed by a peer claiming that seat: if the
 * snapshot reassigns *our* seat to a different peer id we keep the local
 * occupant, which stops a member from hijacking another member's seat id.
 */
export function mergeRemoteRoom(
  local: OpenChatRoom | undefined,
  remote: OpenChatRoom,
  mySeatId: string | null
): OpenChatRoom {
  if (!local) return remote;
  if (!mySeatId) return remote;

  const localSeat = local.members.find((member) => member.id === mySeatId);
  if (!localSeat) return remote;

  const remoteSeat = remote.members.find((member) => member.id === mySeatId);
  if (!remoteSeat || remoteSeat.peerId === localSeat.peerId) return remote;

  return {
    ...remote,
    members: remote.members.map((member) =>
      member.id === mySeatId ? { ...member, peerId: localSeat.peerId } : member
    ),
  };
}
