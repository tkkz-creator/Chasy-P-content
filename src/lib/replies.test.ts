import { describe, expect, it } from "vitest";
import {
  REPLY_PREVIEW_MAX,
  orphanedReplyIds,
  previewText,
  replyFields,
  replyPreview,
  toReplyDraft,
} from "./replies";

const message = {
  id: "m1",
  senderId: "them",
  senderName: "Yuki",
  text: "  hello\n\n  there  ",
  kind: "text",
  sentAt: 1,
};

describe("reply previews", () => {
  it("collapses whitespace for the quote strip", () => {
    expect(previewText("hello\n\nthere   friend")).toBe("hello there friend");
  });

  it("truncates long text with an ellipsis", () => {
    const long = "x".repeat(REPLY_PREVIEW_MAX + 40);
    const result = previewText(long);
    expect(result.length).toBeLessThanOrEqual(REPLY_PREVIEW_MAX);
    expect(result.endsWith("…")).toBe(true);
  });

  it("leaves short text untouched", () => {
    expect(previewText("short")).toBe("short");
    expect(previewText("")).toBe("");
  });

  it("prefers the live parent over the snapshot", () => {
    const preview = replyPreview(message, { senderName: "Old", text: "old text" }, "gone");
    expect(preview).toEqual({ senderName: "Yuki", text: "hello there" });
  });

  it("falls back to the snapshot when the parent is gone", () => {
    const preview = replyPreview(null, { senderName: "Yuki", text: "deleted parent" }, "gone");
    expect(preview).toEqual({ senderName: "Yuki", text: "deleted parent" });
  });

  it("falls back to the placeholder when nothing is known", () => {
    expect(replyPreview(undefined, undefined, "Message deleted")).toEqual({
      senderName: "",
      text: "Message deleted",
    });
    expect(replyPreview(null, { senderName: "", text: "" }, "gone").text).toBe("gone");
  });

  it("labels your own message with your name", () => {
    expect(toReplyDraft(message, "you", false)).toEqual({
      messageId: "m1",
      senderName: "Yuki",
      text: "hello there",
      kind: "text",
    });
    expect(toReplyDraft({ ...message, senderId: "me" }, "you", true).senderName).toBe("you");
  });

  it("only persists reply fields when a draft exists", () => {
    expect(replyFields(null)).toEqual({});
    expect(replyFields(toReplyDraft(message, "you", false))).toEqual({
      replyTo: "m1",
      replyPreview: { senderName: "Yuki", text: "hello there" },
    });
  });

  it("finds replies whose parent is no longer loaded", () => {
    const messages = [
      { id: "a" },
      { id: "b", replyTo: "a" },
      { id: "c", replyTo: "missing" },
    ];
    expect(orphanedReplyIds(messages)).toEqual(["c"]);
  });
});
