import { describe, expect, it } from "vitest";
import {
  BANNED_WORD_PLACEHOLDER,
  MAX_BANNED_WORDS,
  containsBannedWord,
  maskBannedWords,
  normalizeBannedWords,
} from "./moderation";

describe("normalizeBannedWords", () => {
  it("trims, lowercases and de-duplicates", () => {
    expect(normalizeBannedWords([" Spam ", "spam", "EGGS"])).toEqual(["spam", "eggs"]);
  });

  it("ignores non-string and empty entries", () => {
    expect(normalizeBannedWords([null, 42, "  ", "ok"])).toEqual(["ok"]);
  });

  it("returns [] for non-arrays", () => {
    expect(normalizeBannedWords(undefined)).toEqual([]);
    expect(normalizeBannedWords("spam")).toEqual([]);
  });

  it("caps the number of words", () => {
    const many = Array.from({ length: MAX_BANNED_WORDS + 25 }, (_, i) => `w${i}`);
    expect(normalizeBannedWords(many)).toHaveLength(MAX_BANNED_WORDS);
  });
});

describe("maskBannedWords", () => {
  const banned = ["spam", "bad word"];

  it("replaces only the banned word, keeping the rest of the message", () => {
    expect(maskBannedWords("buy spam now", banned)).toBe(`buy ${BANNED_WORD_PLACEHOLDER} now`);
  });

  it("uses exactly five asterisks regardless of word length", () => {
    expect(maskBannedWords("spam", ["spam"])).toBe(BANNED_WORD_PLACEHOLDER);
    expect(maskBannedWords("bad word", ["bad word"])).toBe(BANNED_WORD_PLACEHOLDER);
  });

  it("is case-insensitive", () => {
    expect(maskBannedWords("SpAm", ["spam"])).toBe(BANNED_WORD_PLACEHOLDER);
  });

  it("masks every occurrence", () => {
    expect(maskBannedWords("spam and spam", ["spam"])).toBe(
      `${BANNED_WORD_PLACEHOLDER} and ${BANNED_WORD_PLACEHOLDER}`
    );
  });

  it("prefers the longest matching term", () => {
    expect(maskBannedWords("bad word", ["bad", "bad word"])).toBe(BANNED_WORD_PLACEHOLDER);
  });

  it("does not corrupt surrounding punctuation", () => {
    expect(maskBannedWords("Hello, spam! Bye.", ["spam"])).toBe(
      `Hello, ${BANNED_WORD_PLACEHOLDER}! Bye.`
    );
  });

  it("catches a term embedded in a longer run of letters", () => {
    expect(maskBannedWords("verybadwordhere", ["badword"])).toBe(
      `very${BANNED_WORD_PLACEHOLDER}here`
    );
  });

  it("leaves text untouched when nothing matches", () => {
    expect(maskBannedWords("totally fine", ["spam"])).toBe("totally fine");
  });

  it("leaves text untouched when the list is empty", () => {
    expect(maskBannedWords("anything", [])).toBe("anything");
  });

  it("handles an empty string", () => {
    expect(maskBannedWords("", ["spam"])).toBe("");
  });

  it("masks a short term that stands alone as a whole word", () => {
    expect(maskBannedWords("aa", ["aa"])).toBe(BANNED_WORD_PLACEHOLDER);
    expect(maskBannedWords("say aa now", ["aa"])).toBe(`say ${BANNED_WORD_PLACEHOLDER} now`);
  });

  it("does not mask a short term embedded in a longer word", () => {
    // < 3 characters only match on whole-word boundaries, to avoid mangling
    // ordinary words that happen to contain a short banned substring.
    expect(maskBannedWords("aaaa", ["aa"])).toBe("aaaa");
    expect(maskBannedWords("class pass", ["as"])).toBe("class pass");
  });

  it("terminates on repeated overlapping candidates", () => {
    expect(maskBannedWords("x".repeat(500), ["xx"])).toBe("x".repeat(500));
    // Contiguous masked characters collapse into a single placeholder.
    expect(maskBannedWords("abab".repeat(100), ["abab"])).toBe(BANNED_WORD_PLACEHOLDER);
  });

  it("treats regex metacharacters literally", () => {
    expect(maskBannedWords("a.b.c", ["a.b"])).toBe(`${BANNED_WORD_PLACEHOLDER}.c`);
    expect(maskBannedWords("x(y)z", ["("])).toBe("x(y)z");
  });
});

describe("containsBannedWord", () => {
  it("detects a banned word case-insensitively", () => {
    expect(containsBannedWord("has SPAM in it", ["spam"])).toBe(true);
  });

  it("is false when nothing matches", () => {
    expect(containsBannedWord("clean", ["spam"])).toBe(false);
  });
});
