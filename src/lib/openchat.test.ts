import { describe, expect, it } from "vitest";
import {
  OPEN_CHAT_MAX_ADMINS,
  OPEN_CHAT_MAX_MEMBERS,
  adminCount,
  anonymousLabel,
  canAddMember,
  canModerate,
  canPromoteToAdmin,
  isValidRoomCode,
  nextUserNumber,
  normalizeRoomCode,
  normalizeRoomName,
  removeMember,
  transferOwnership,
  type OpenChatMember,
  type OpenChatRoom,
} from "./openchat";

const member = (n: number, role: OpenChatMember["role"] = "member", joinedAt = n): OpenChatMember => ({
  id: `seat-${n}`,
  peerId: `peer-${n}`,
  role,
  userNumber: n,
  joinedAt,
});

const room = (members: OpenChatMember[]): OpenChatRoom => ({
  id: "room-1",
  name: "Lobby",
  topic: "",
  code: "ABC123",
  ownerId: members[0]?.id ?? "",
  members,
  rules: "",
  bannedWords: [],
  createdAt: 1,
});

describe("anonymousLabel", () => {
  it("formats as 'User: N'", () => {
    expect(anonymousLabel(1)).toBe("User: 1");
    expect(anonymousLabel(42)).toBe("User: 42");
  });

  it("falls back to 1 for invalid input", () => {
    expect(anonymousLabel(0)).toBe("User: 1");
    expect(anonymousLabel(-3)).toBe("User: 1");
    expect(anonymousLabel(Number.NaN)).toBe("User: 1");
  });
});

describe("nextUserNumber", () => {
  it("starts at 1 for an empty room", () => {
    expect(nextUserNumber([])).toBe(1);
  });

  it("fills the lowest free number", () => {
    expect(nextUserNumber([member(1), member(3)])).toBe(2);
  });

  it("appends after a contiguous run", () => {
    expect(nextUserNumber([member(1), member(2)])).toBe(3);
  });
});

describe("member and admin caps", () => {
  it("allows joining while under the member cap", () => {
    expect(canAddMember(room([member(1, "owner")]))).toBe(true);
  });

  it("blocks joining at exactly 500 members", () => {
    const members = [member(1, "owner"), ...Array.from({ length: 499 }, (_, i) => member(i + 2))];
    expect(members).toHaveLength(OPEN_CHAT_MAX_MEMBERS);
    expect(canAddMember(room(members))).toBe(false);
  });

  it("allows promotion while under the admin cap", () => {
    expect(canPromoteToAdmin(room([member(1, "owner")]))).toBe(true);
  });

  it("blocks promotion at 30 administrators", () => {
    const admins = Array.from({ length: OPEN_CHAT_MAX_ADMINS }, (_, i) => member(i + 2, "admin"));
    const r = room([member(1, "owner"), ...admins, member(100)]);
    expect(adminCount(r)).toBe(OPEN_CHAT_MAX_ADMINS);
    expect(canPromoteToAdmin(r)).toBe(false);
  });

  it("does not count the owner towards the admin cap", () => {
    expect(adminCount(room([member(1, "owner"), member(2, "admin")]))).toBe(1);
  });
});

describe("permissions", () => {
  const r = room([member(1, "owner"), member(2, "admin"), member(3)]);

  it("lets the owner and admins moderate", () => {
    expect(canModerate(r, "seat-1")).toBe(true);
    expect(canModerate(r, "seat-2")).toBe(true);
  });

  it("does not let a plain member moderate", () => {
    expect(canModerate(r, "seat-3")).toBe(false);
  });

  it("does not let an unknown seat moderate", () => {
    expect(canModerate(r, "seat-999")).toBe(false);
  });
});

describe("removeMember / transferOwnership", () => {
  it("removes a plain member", () => {
    const r = room([member(1, "owner"), member(2)]);
    const { room: next, abandoned } = removeMember(r, "seat-2");
    expect(next.members.map((m) => m.id)).toEqual(["seat-1"]);
    expect(abandoned).toBe(false);
  });

  it("promotes an admin when the owner leaves", () => {
    const r = room([member(1, "owner"), member(2, "admin", 5), member(3)]);
    const { room: next } = removeMember(r, "seat-1");
    expect(next.ownerId).toBe("seat-2");
    expect(next.members.find((m) => m.id === "seat-2")?.role).toBe("owner");
  });

  it("promotes the longest-standing member when no admin exists", () => {
    const r = room([member(1, "owner"), member(2, "member", 9), member(3, "member", 4)]);
    const next = transferOwnership(r, "seat-1");
    expect(next.ownerId).toBe("seat-3");
  });

  it("reports an abandoned room when the last member leaves", () => {
    const r = room([member(1, "owner")]);
    const { room: next, abandoned } = removeMember(r, "seat-1");
    expect(next.members).toHaveLength(0);
    expect(abandoned).toBe(true);
  });
});

describe("room code and name normalisation", () => {
  it("uppercases and strips invalid code characters", () => {
    expect(normalizeRoomCode("ab-12 3cde")).toBe("AB123CD");
  });

  it("validates a 7-character code", () => {
    expect(isValidRoomCode("abc1234")).toBe(true);
    expect(isValidRoomCode("abc123")).toBe(false);
  });

  it("collapses whitespace in room names", () => {
    expect(normalizeRoomName("  My   Room  ")).toBe("My Room");
  });

  it("truncates long room names", () => {
    expect(normalizeRoomName("x".repeat(100)).length).toBe(30);
  });
});
