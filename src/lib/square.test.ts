import { describe, expect, it } from "vitest";
import {
  SQUARE_MAX_HOPS,
  SQUARE_MAX_RELAY_COPIES,
  SQUARE_MESSAGE_LIMIT,
  SQUARE_POST_MAX,
  SQUARE_ROOM_ID,
  bucketRelayActive,
  drainInbox,
  emptySquareRelay,
  markSeen,
  mergeSquarePosts,
  normalizeSquarePost,
  noteRelay,
  gateFor,
  canCarry,
  queueSquarePosts,
  relayCopy,
  senderHash,
  shouldRelay,
  squareHandle,
  threadsFrom,
  type SquarePost,
} from "./square";

const post = (over: Partial<SquarePost> = {}): SquarePost => ({
  id: "p1",
  kind: "post",
  nickname: "user1",
  tag: "4821",
  body: "hello",
  replyTo: null,
  senderHash: "abc",
  sentAt: 1000,
  hops: 0,
  ...over,
});

describe("square handles", () => {
  it("formats nickname#tag", () => {
    expect(squareHandle({ nickname: "user1", tag: "4821" })).toBe("user1#4821");
    expect(squareHandle(null)).toBe("");
  });

  it("hashes senders without leaking the input", () => {
    expect(senderHash("account-1")).toBe(senderHash("account-1"));
    expect(senderHash("account-1")).not.toBe(senderHash("account-2"));
    expect(senderHash("account-1")).not.toContain("account");
  });
});

describe("post normalisation", () => {
  it("keeps a well-formed post", () => {
    expect(normalizeSquarePost(post())).toMatchObject({ id: "p1", body: "hello", hops: 0 });
  });

  it("rejects posts without an id or body", () => {
    expect(normalizeSquarePost(null)).toBeNull();
    expect(normalizeSquarePost({ body: "x" })).toBeNull();
    expect(normalizeSquarePost({ id: "a", body: "   " })).toBeNull();
    expect(normalizeSquarePost("nope")).toBeNull();
  });

  it("clamps hostile values", () => {
    const mapped = normalizeSquarePost({
      id: "a",
      body: "x".repeat(SQUARE_POST_MAX + 50),
      nickname: "<script>",
      tag: "12ab34",
      hops: 99,
      sentAt: Number.NaN,
      replyTo: 42,
    })!;
    expect(mapped.body).toHaveLength(SQUARE_POST_MAX);
    expect(mapped.nickname).toBe("user");
    expect(mapped.tag).toBe("1234");
    expect(mapped.hops).toBe(SQUARE_MAX_HOPS);
    expect(mapped.replyTo).toBeNull();
    expect(Number.isFinite(mapped.sentAt)).toBe(true);
  });

  it("treats a post with a parent as a reply", () => {
    expect(normalizeSquarePost(post({ replyTo: "parent" }))!.kind).toBe("reply");
  });
});

describe("history", () => {
  it("de-duplicates by id and keeps the author's copy", () => {
    const merged = mergeSquarePosts(
      [post({ body: "original" })],
      [post({ body: "later copy", hops: 2 })]
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].body).toBe("original");
  });

  it("orders by send time", () => {
    const merged = mergeSquarePosts([], [
      post({ id: "b", sentAt: 2 }),
      post({ id: "a", sentAt: 1 }),
    ]);
    expect(merged.map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("shows at most 500 entries and drops the oldest", () => {
    const many = Array.from({ length: SQUARE_MESSAGE_LIMIT + 40 }, (_, index) =>
      post({ id: `p${index}`, sentAt: index })
    );
    const merged = mergeSquarePosts([], many);
    expect(merged).toHaveLength(SQUARE_MESSAGE_LIMIT);
    // The first 40 (oldest) are gone; the newest survives.
    expect(merged[0].id).toBe("p40");
    expect(merged.at(-1)!.id).toBe(`p${SQUARE_MESSAGE_LIMIT + 39}`);
  });

  it("respects a custom limit", () => {
    const merged = mergeSquarePosts([], [post({ id: "a" }), post({ id: "b", sentAt: 2000 })], 1);
    expect(merged.map((item) => item.id)).toEqual(["b"]);
  });
});

describe("bucket relay", () => {
  it("only relays while the square is the visible conversation", () => {
    expect(
      bucketRelayActive({ squareOpen: true, visible: true, activeConversationId: SQUARE_ROOM_ID })
    ).toBe(true);
    expect(
      bucketRelayActive({ squareOpen: true, visible: true, activeConversationId: "friend:1" })
    ).toBe(false);
    expect(
      bucketRelayActive({ squareOpen: false, visible: true, activeConversationId: SQUARE_ROOM_ID })
    ).toBe(false);
    expect(
      bucketRelayActive({ squareOpen: true, visible: false, activeConversationId: SQUARE_ROOM_ID })
    ).toBe(false);
  });

  it("stops at the hop limit", () => {
    const relay = emptySquareRelay();
    expect(shouldRelay(post({ hops: SQUARE_MAX_HOPS - 1 }), relay)).toBe(true);
    expect(shouldRelay(post({ hops: SQUARE_MAX_HOPS }), relay)).toBe(false);
  });

  it("increments hops on each hand-off", () => {
    expect(relayCopy(post({ hops: 1 })).hops).toBe(2);
  });

  it("stops after the copy budget is spent", () => {
    let relay = emptySquareRelay();
    for (let index = 0; index < SQUARE_MAX_RELAY_COPIES; index += 1) {
      expect(shouldRelay(post(), relay)).toBe(true);
      relay = noteRelay(relay, "p1");
    }
    expect(shouldRelay(post(), relay)).toBe(false);
  });

  it("buffers posts while the square is closed and drains them later", () => {
    let relay = queueSquarePosts(emptySquareRelay(), [post({ id: "a" }), post({ id: "b" })]);
    // Repeats are ignored.
    relay = queueSquarePosts(relay, [post({ id: "a" })]);
    expect(relay.inbox.map((item) => item.id)).toEqual(["a", "b"]);

    const drained = drainInbox(relay);
    expect(drained.posts.map((item) => item.id)).toEqual(["a", "b"]);
    expect(drained.relay.inbox).toHaveLength(0);
  });

  it("never buffers a post it has already handled", () => {
    const relay = queueSquarePosts(markSeen(emptySquareRelay(), ["a"]), [post({ id: "a" })]);
    expect(relay.inbox).toHaveLength(0);
  });
});

describe("threading", () => {
  it("groups replies under their parent and appends roots newest-last", () => {
    const { roots, replies } = threadsFrom([
      post({ id: "a", sentAt: 1 }),
      post({ id: "b", sentAt: 2 }),
      post({ id: "r1", kind: "reply", replyTo: "a", sentAt: 3 }),
      post({ id: "r2", kind: "reply", replyTo: "a", sentAt: 4 }),
    ]);
    // Newest last: the feed appends, it does not push to the top.
    expect(roots.map((item) => item.id)).toEqual(["a", "b"]);
    expect(replies.a.map((item) => item.id)).toEqual(["r1", "r2"]);
  });

  it("keeps a reply whose parent has aged out visible", () => {
    const { roots } = threadsFrom([post({ id: "r", kind: "reply", replyTo: "gone" })]);
    expect(roots.map((item) => item.id)).toEqual(["r"]);
  });
});

describe("regressions", () => {
  it("lets a device hand on the first post it has accepted", () => {
    // Ingest opens the relay slot; before that fix every fresh post had a copy
    // count of 0 >= 4 ... no: it was `shouldRelay` on a missing counter.
    const relay = gateFor(emptySquareRelay(), ["p1"]);
    expect(canCarry(relay, "p1")).toBe(true);
    expect(shouldRelay(post({ id: "p1", hops: 0 }), relay)).toBe(true);
  });

  it("stops carrying once the copy budget is spent", () => {
    let relay = gateFor(emptySquareRelay(), ["p1"]);
    for (let index = 0; index < 4; index += 1) relay = noteRelay(relay, "p1");
    expect(canCarry(relay, "p1")).toBe(false);
    expect(shouldRelay(post({ id: "p1", hops: 0 }), relay)).toBe(false);
  });

  it("drains everything the inbox holds instead of a fixed slice", () => {
    const many = Array.from({ length: 250 }, (_, index) => post({ id: `q${index}`, sentAt: index }));
    const relay = queueSquarePosts(emptySquareRelay(), many);
    const drained = drainInbox(relay);
    // The old fixed slice of 200 left 50 posts stranded in the inbox for good.
    expect(drained.posts).toHaveLength(250);
    expect(drained.relay.inbox).toHaveLength(0);
  });

  it("keeps the newest messages when the inbox overflows", () => {
    const many = Array.from({ length: 700 }, (_, index) => post({ id: `q${index}`, sentAt: index }));
    const relay = queueSquarePosts(emptySquareRelay(), many);
    expect(relay.inbox).toHaveLength(600);
    expect(relay.inbox.at(-1)!.id).toBe("q699");
  });
});
