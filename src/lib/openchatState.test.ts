import { describe, expect, it } from "vitest";
import { OPEN_CHAT_MAX_ADMINS, OPEN_CHAT_MAX_MEMBERS } from "./openchat";
import {
  OPEN_CHAT_MESSAGE_LIMIT,
  appendOpenMessage,
  normalizeMessage,
  normalizeOpenChatMessage,
  normalizeOpenChatState,
  normalizeRoom,
  type OpenChatMessage,
} from "./openchatState";
import { mergeRemoteRoom, peerIsMember, sanitizeRemoteRoom } from "./openchatRemote";

const seat = (n: number, role = "member", peerId = `peer-${n}`) => ({
  id: `seat-${n}`,
  peerId,
  role,
  userNumber: n,
  joinedAt: n,
});

const roomPayload = (members: unknown[] = [seat(1, "owner")]) => ({
  id: "room-1",
  name: "Lobby",
  code: "ABC123",
  ownerId: "seat-1",
  members,
  createdAt: 1,
});

describe("normalizeRoom", () => {
  it("accepts a well-formed snapshot", () => {
    const room = normalizeRoom(roomPayload());
    expect(room?.name).toBe("Lobby");
    expect(room?.ownerId).toBe("seat-1");
  });

  it("rejects non-objects and missing ids", () => {
    expect(normalizeRoom(null)).toBeNull();
    expect(normalizeRoom({ name: "x" })).toBeNull();
  });

  it("drops members with missing identity fields", () => {
    const room = normalizeRoom(roomPayload([seat(1, "owner"), { id: "x" }]));
    expect(room?.members).toHaveLength(1);
  });

  it("keeps exactly one owner, demoting duplicates", () => {
    const room = normalizeRoom(roomPayload([seat(1, "owner"), seat(2, "owner")]));
    expect(room?.members.filter((m) => m.role === "owner")).toHaveLength(1);
  });

  it("de-duplicates seat ids and user numbers", () => {
    const room = normalizeRoom(roomPayload([seat(1, "owner"), seat(1), seat(2)]));
    expect(room?.members).toHaveLength(2);
  });

  it("enforces the 500 member cap", () => {
    const many = [seat(1, "owner"), ...Array.from({ length: 600 }, (_, i) => seat(i + 2))];
    expect(normalizeRoom(roomPayload(many))?.members).toHaveLength(OPEN_CHAT_MAX_MEMBERS);
  });

  it("enforces the 30 admin cap", () => {
    const many = [
      seat(1, "owner"),
      ...Array.from({ length: 40 }, (_, i) => seat(i + 2, "admin")),
    ];
    const room = normalizeRoom(roomPayload(many));
    expect(room?.members.filter((m) => m.role === "admin")).toHaveLength(OPEN_CHAT_MAX_ADMINS);
  });

  it("drops an owner id that is not a member", () => {
    const room = normalizeRoom({ ...roomPayload(), ownerId: "ghost" });
    expect(room?.ownerId).toBe("seat-1");
  });

  it("bounds the rules and banned words", () => {
    const room = normalizeRoom({
      ...roomPayload(),
      rules: "r".repeat(2000),
      bannedWords: Array.from({ length: 300 }, (_, i) => `w${i}`),
    });
    expect(room?.rules.length).toBeLessThanOrEqual(500);
    expect(room?.bannedWords.length).toBeLessThanOrEqual(100);
  });
});

describe("sanitizeRemoteRoom", () => {
  it("accepts a valid snapshot for the expected room", () => {
    expect(sanitizeRemoteRoom(roomPayload(), "room-1")).not.toBeNull();
  });

  it("rejects a snapshot for a different room", () => {
    expect(sanitizeRemoteRoom(roomPayload(), "room-2")).toBeNull();
  });

  it("rejects a room with no members", () => {
    expect(sanitizeRemoteRoom({ ...roomPayload(), members: [] }, "room-1")).toBeNull();
  });

  it("rejects a snapshot whose owner is not an owner-role member", () => {
    const payload = { ...roomPayload(), members: [seat(1, "member")], ownerId: "seat-1" };
    expect(sanitizeRemoteRoom(payload, "room-1")).toBeNull();
  });
});

describe("mergeRemoteRoom", () => {
  const local = normalizeRoom(roomPayload([seat(1, "owner"), seat(2, "member", "my-peer")]))!;

  it("keeps our seat's peer id when a peer tries to reassign it", () => {
    const hostile = normalizeRoom(roomPayload([seat(1, "owner"), seat(2, "admin", "attacker")]))!;
    const merged = mergeRemoteRoom(local, hostile, "seat-2");
    expect(merged.members.find((m) => m.id === "seat-2")?.peerId).toBe("my-peer");
    // a legitimate role change still applies
    expect(merged.members.find((m) => m.id === "seat-2")?.role).toBe("admin");
  });

  it("accepts the remote snapshot when our seat is untouched", () => {
    const remote = normalizeRoom(roomPayload([seat(1, "owner"), seat(2, "member", "my-peer"), seat(3)]))!;
    const merged = mergeRemoteRoom(local, remote, "seat-2");
    expect(merged.members).toHaveLength(3);
  });

  it("falls back to the remote room when we have no local copy", () => {
    const remote = normalizeRoom(roomPayload())!;
    expect(mergeRemoteRoom(undefined, remote, "seat-1").id).toBe("room-1");
  });
});

describe("peerIsMember", () => {
  const r = normalizeRoom(roomPayload([seat(1, "owner", "peer-a")]))!;
  it("matches a seated peer", () => expect(peerIsMember(r, "peer-a")).toBe(true));
  it("rejects a stranger", () => expect(peerIsMember(r, "peer-z")).toBe(false));
  it("rejects an empty peer id", () => expect(peerIsMember(r, "")).toBe(false));
});

describe("messages", () => {
  const msg = (id: string, sentAt: number): OpenChatMessage => ({
    id,
    roomId: "room-1",
    seatId: "seat-1",
    userNumber: 1,
    text: "hi",
    kind: "text",
    sentAt,
  });

  it("ignores duplicate message ids", () => {
    const first = appendOpenMessage([], msg("a", 1));
    expect(appendOpenMessage(first, msg("a", 1))).toHaveLength(1);
  });

  it("keeps messages ordered by timestamp", () => {
    let list: OpenChatMessage[] = [];
    list = appendOpenMessage(list, msg("b", 2));
    list = appendOpenMessage(list, msg("a", 1));
    expect(list.map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("caps history length", () => {
    let list: OpenChatMessage[] = [];
    for (let i = 0; i < OPEN_CHAT_MESSAGE_LIMIT + 50; i += 1) list = appendOpenMessage(list, msg(`m${i}`, i));
    expect(list).toHaveLength(OPEN_CHAT_MESSAGE_LIMIT);
  });

  it("normalizes an untrusted message", () => {
    const parsed = normalizeMessage({ id: "x", roomId: "room-1", text: 5, sentAt: -1 });
    expect(parsed?.text).toBe("");
    expect(parsed?.sentAt).toBe(0);
    expect(normalizeMessage({ roomId: "room-1" })).toBeNull();
  });
});

describe("normalizeOpenChatState", () => {
  it("returns an empty state for junk input", () => {
    expect(normalizeOpenChatState(null).rooms).toEqual({});
    expect(normalizeOpenChatState("nope").membership).toEqual({});
  });

  it("keeps valid buckets and drops invalid ones", () => {
    const state = normalizeOpenChatState({
      rooms: { "room-1": roomPayload(), bad: { name: "no id" } },
      membership: { "room-1": { memberId: "seat-1", userNumber: 1, peerId: "p" }, bad: {} },
      messages: { "room-1": [{ id: "m1", roomId: "room-1", sentAt: 1 }], bad: "no" },
      bans: { "room-1": ["peer-9", 42] },
    });
    expect(Object.keys(state.rooms)).toEqual(["room-1"]);
    expect(Object.keys(state.membership)).toEqual(["room-1"]);
    expect(state.messages["room-1"]).toHaveLength(1);
    expect(state.bans["room-1"]).toEqual(["peer-9"]);
  });
});

describe("normalizeOpenChatMessage (wire input)", () => {
  it("rejects anything without an id", () => {
    expect(normalizeOpenChatMessage(null, "ABC123")).toBeNull();
    expect(normalizeOpenChatMessage({ text: "hi" }, "ABC123")).toBeNull();
  });

  it("clamps text, keeps the room id and repairs a bad timestamp", () => {
    const message = normalizeOpenChatMessage(
      { id: "m1", text: "x".repeat(5000), sentAt: Number.NaN, roomId: "OTHER" },
      "ABC123"
    )!;
    expect(message.text).toHaveLength(2000);
    expect(message.roomId).toBe("OTHER");
    expect(Number.isFinite(message.sentAt)).toBe(true);
  });

  it("coerces a nested reply snapshot instead of trusting it", () => {
    const message = normalizeOpenChatMessage(
      {
        id: "m2",
        text: "quote me",
        replyTo: "m1",
        replyPreview: { senderName: { evil: true }, text: 42 },
      },
      "ABC123"
    )!;
    expect(message.replyTo).toBe("m1");
    expect(message.replyPreview).toBeUndefined();
  });

  it("keeps a usable reply snapshot", () => {
    const message = normalizeOpenChatMessage(
      { id: "m3", text: "ok", replyPreview: { senderName: "user2#1234", text: "hello" } },
      "ABC123"
    )!;
    expect(message.replyPreview).toEqual({ senderName: "user2#1234", text: "hello" });
  });
});
