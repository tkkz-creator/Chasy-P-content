import { describe, expect, it } from "vitest";
import {
  NICKNAME_MAX,
  NICKNAME_TAG_MAX,
  NICKNAME_TAG_MIN,
  defaultNickname,
  directLabel,
  hashTag,
  isValidNickname,
  nextTag,
  normalizeHandle,
  openChatLabel,
  randomTag,
  sanitizeNickname,
} from "./nickname";

/** Deterministic stand-in for Math.random: walks a fixed sequence of numbers. */
const sequence = (values: number[], fallback = 0.5) => {
  let index = 0;
  return () => values[index++] ?? fallback;
};

describe("nickname rules", () => {
  it("accepts 3–12 letters, digits and underscores", () => {
    expect(isValidNickname("abc")).toBe(true);
    expect(isValidNickname("user_1")).toBe(true);
    expect(isValidNickname("A".repeat(12))).toBe(true);
  });

  it("rejects short, long and non-ASCII values", () => {
    expect(isValidNickname("ab")).toBe(false);
    expect(isValidNickname("A".repeat(13))).toBe(false);
    expect(isValidNickname("has space")).toBe(false);
    expect(isValidNickname("ゆき")).toBe(false);
    expect(isValidNickname("")).toBe(false);
  });

  it("sanitises what a member types into something storable", () => {
    expect(sanitizeNickname("  yu-ki  ")).toBe("yuki");
    expect(sanitizeNickname("a!b@c#d")).toBe("abcd");
    expect(sanitizeNickname("x".repeat(40))).toHaveLength(NICKNAME_MAX);
  });

  it("derives the default handle from the seat number", () => {
    expect(defaultNickname(1)).toBe("user1");
    expect(defaultNickname(12)).toBe("user12");
    // Junk numbers fall back to seat 1 rather than producing `userNaN`.
    expect(defaultNickname(0)).toBe("user1");
    expect(defaultNickname(Number.NaN)).toBe("user1");
  });

  it("always produces a four-digit tag with no leading zero", () => {
    expect(randomTag(() => 0)).toBe(NICKNAME_TAG_MIN);
    expect(randomTag(() => 0.999999)).toBe(NICKNAME_TAG_MAX);
    for (let i = 0; i < 200; i += 1) {
      const tag = randomTag();
      expect(tag).toBeGreaterThanOrEqual(1000);
      expect(tag).toBeLessThanOrEqual(9999);
    }
  });

  it("avoids tags already used by the same nickname", () => {
    const taken = [{ nickname: "user1", tag: 1000 }];
    // First candidate collides, second is free.
    const tag = nextTag("user1", taken, sequence([(1000 - NICKNAME_TAG_MIN) / 9000, 0.5]));
    expect(tag).not.toBe(1000);
  });

  it("reuses a tag that is only taken by a different nickname", () => {
    const taken = [{ nickname: "someone", tag: 1000 }];
    const tag = nextTag("user1", taken, sequence([(1000 - NICKNAME_TAG_MIN) / 9000]));
    expect(tag).toBe(1000);
  });

  it("still terminates when randomness is degenerate", () => {
    const taken = Array.from({ length: 100 }, (_, index) => ({ nickname: "user1", tag: 2000 + index }));
    const tag = nextTag("user1", taken, () => 0);
    expect(taken.some((item) => item.tag === tag)).toBe(false);
  });

  it("formats handles as nickname#NNNN", () => {
    expect(openChatLabel({ nickname: "user1", tag: 4821 }, 1)).toBe("user1#4821");
    expect(openChatLabel({ nickname: "user9", tag: 42 }, 9)).toBe("user9#0042");
  });

  it("falls back to the default nickname when the handle is missing or invalid", () => {
    expect(openChatLabel(null, 2)).toBe("user2");
    // An invalid nickname falls back to the default, but the tag is kept so the
    // label stays unique inside the room.
    expect(openChatLabel({ nickname: "", tag: 1000 }, 3)).toBe("user3#1000");
    expect(openChatLabel({ nickname: "bad name", tag: 1000 }, 4)).toBe("user4#1000");
    expect(openChatLabel(undefined, 5)).toBe("user5");
  });

  it("keeps direct chats to the plain nickname", () => {
    expect(directLabel("  yu_ki ")).toBe("yu_ki");
    expect(directLabel("")).toBe("user");
    expect(directLabel(undefined)).toBe("user");
  });

  it("normalises persisted handles without throwing on junk", () => {
    expect(normalizeHandle({ nickname: "abc", tag: 1234 }, 1)).toEqual({ nickname: "abc", tag: 1234 });
    expect(normalizeHandle(null, 2).nickname).toBe("user2");
    expect(normalizeHandle("nope", 3).nickname).toBe("user3");
    expect(normalizeHandle({ nickname: "abc", tag: 12 }, 1).tag).toBeGreaterThanOrEqual(1000);
    expect(normalizeHandle({ nickname: "abc", tag: "1234" }, 1).tag).toBe(1234);
  });

  it("gives unmigrated seats a stable tag derived from their peer id", () => {
    const first = normalizeHandle(null, 2, "chsyp-peer-abc");
    const second = normalizeHandle(undefined, 2, "chsyp-peer-abc");
    expect(first.tag).toBe(second.tag);
    expect(hashTag("chsyp-peer-abc")).toBe(first.tag);
    expect(normalizeHandle(null, 2, "chsyp-peer-xyz").tag).not.toBe(first.tag);
  });
});
