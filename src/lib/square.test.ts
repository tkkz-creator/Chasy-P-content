import { describe, expect, it } from "vitest";
import {
  SQUARE_PAGE_SIZE,
  SQUARE_POST_MAX,
  SQUARE_ROOM_CODE,
  buildInsertUrl,
  buildReadUrl,
  isSquareConfigured,
  normalizeSquareUrl,
  rowToPost,
  senderHash,
  squareHandle,
  squareHeaders,
  threadsFrom,
  type SquarePost,
} from "./square";

const config = { url: "https://demo.supabase.co/", anonKey: " anon-key " };

const post = (over: Partial<SquarePost>): SquarePost => ({
  id: "p1",
  roomCode: SQUARE_ROOM_CODE,
  kind: "post",
  nickname: "user1",
  tag: "4821",
  body: "hello",
  replyTo: null,
  senderHash: "abc",
  clientId: "c1",
  createdAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

describe("square configuration", () => {
  it("normalises a pasted project url", () => {
    expect(normalizeSquareUrl(" https://demo.supabase.co/ ")).toBe("https://demo.supabase.co");
    expect(normalizeSquareUrl("demo.supabase.co")).toBe("https://demo.supabase.co");
    expect(normalizeSquareUrl("")).toBe("");
    // Plain http is refused: the anon key would travel in clear text.
    expect(normalizeSquareUrl("http://demo.supabase.co")).toBe("");
    expect(normalizeSquareUrl("ftp://demo.supabase.co")).toBe("");
  });

  it("treats a half-filled config as off", () => {
    expect(isSquareConfigured(null)).toBe(false);
    expect(isSquareConfigured({ url: "", anonKey: "" })).toBe(false);
    expect(isSquareConfigured({ url: "demo.supabase.co", anonKey: "" })).toBe(false);
    expect(isSquareConfigured({ url: "", anonKey: "anon-key" })).toBe(false);
    expect(isSquareConfigured(config)).toBe(true);
  });

  it("trims the key out of headers", () => {
    const headers = squareHeaders(config);
    expect(headers.apikey).toBe("anon-key");
    expect(headers.Authorization).toBe("Bearer anon-key");
  });

  it("builds bounded, filtered read urls", () => {
    const url = buildReadUrl(config);
    expect(url.startsWith("https://demo.supabase.co/rest/v1/chasyp?")).toBe(true);
    expect(url).toContain(`room_code=eq.${SQUARE_ROOM_CODE}`);
    expect(url).toContain("deleted_at=is.null");
    expect(url).toContain(`limit=${SQUARE_PAGE_SIZE}`);
    expect(url).toContain("order=created_at.asc");
  });

  it("asks for the inserted row back and dedupes on client_id", () => {
    const url = buildInsertUrl(config);
    expect(url).toContain("on_conflict=client_id");
    expect(url).toContain("select=");
  });
});

describe("square rows", () => {
  it("maps a row to a post", () => {
    const mapped = rowToPost({
      id: "abc",
      room_code: SQUARE_ROOM_CODE,
      kind: "reply",
      nickname: "user9",
      tag: "1234",
      body: "hi there",
      reply_to: "parent",
      sender_hash: "h",
      client_id: "c1",
      created_at: "2026-02-02T00:00:00.000Z",
    });
    expect(mapped).toMatchObject({ id: "abc", kind: "reply", replyTo: "parent", tag: "1234" });
  });

  it("drops deleted, empty and malformed rows", () => {
    expect(rowToPost({ body: "x", client_id: "c", deleted_at: "2026-01-01T00:00:00Z" })).toBeNull();
    expect(rowToPost({ body: "", client_id: "c" })).toBeNull();
    expect(rowToPost({ body: "x" })).toBeNull();
    expect(rowToPost({})).toBeNull();
  });

  it("clamps hostile values instead of trusting them", () => {
    const mapped = rowToPost({
      body: "x".repeat(SQUARE_POST_MAX + 100),
      client_id: "c",
      nickname: "n".repeat(40),
      tag: "12ab34",
      kind: "weird",
    })!;
    expect(mapped.body).toHaveLength(SQUARE_POST_MAX);
    expect(mapped.nickname).toHaveLength(12);
    expect(mapped.tag).toBe("1234");
    expect(mapped.kind).toBe("post");
  });

  it("falls back when the nickname contains unsafe characters", () => {
    expect(rowToPost({ body: "x", client_id: "c", nickname: "<script>" })!.nickname).toBe("user");
  });

  it("formats a handle", () => {
    expect(squareHandle({ nickname: "user1", tag: "4821" })).toBe("user1#4821");
  });
});

describe("threading", () => {
  it("groups replies under their parent and keeps roots newest first", () => {
    const posts = [
      post({ id: "a", createdAt: "2026-01-01T00:00:00.000Z" }),
      post({ id: "b", createdAt: "2026-01-02T00:00:00.000Z" }),
      post({ id: "r1", kind: "reply", replyTo: "a", createdAt: "2026-01-03T00:00:00.000Z" }),
      post({ id: "r2", kind: "reply", replyTo: "a", createdAt: "2026-01-04T00:00:00.000Z" }),
    ];
    const { roots, replies } = threadsFrom(posts);
    expect(roots.map((item) => item.id)).toEqual(["b", "a"]);
    expect(replies.a.map((item) => item.id)).toEqual(["r1", "r2"]);
    expect(replies.b).toBeUndefined();
  });

  it("drops replies whose parent is not on the page", () => {
    const { roots, replies } = threadsFrom([post({ id: "r", kind: "reply", replyTo: "gone" })]);
    expect(roots).toHaveLength(0);
    expect(replies).toEqual({});
  });
});

describe("sender hash", () => {
  it("is stable and hides the input", () => {
    expect(senderHash("account-1")).toBe(senderHash("account-1"));
    expect(senderHash("account-1")).not.toBe(senderHash("account-2"));
    expect(senderHash("account-1")).not.toContain("account");
  });
});
