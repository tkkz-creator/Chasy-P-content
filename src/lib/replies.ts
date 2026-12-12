/**
 * Quoted replies.
 *
 * A reply stores the id of the message it answers plus a small snapshot of the
 * quoted author and text. The snapshot matters because the quoted message can be
 * deleted (or fall out of the rolling history window) while the reply is still
 * on screen — the reply must keep reading correctly without the original.
 */

export const REPLY_PREVIEW_MAX = 120;

export type QuotableMessage = {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  kind?: string;
  sentAt: number;
};

export type ReplyPreview = { senderName: string; text: string };

export type ReplyDraft = {
  messageId: string;
  senderName: string;
  text: string;
  /** Reaction used to render the composer banner; kept out of the message. */
  kind: string;
};

/** Collapses whitespace and shortens a message for the quote strip. */
export function previewText(text: string, max = REPLY_PREVIEW_MAX): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/**
 * What a reply shows for its parent. Falls back to the snapshot when the parent
 * is gone, and to a placeholder when even that is missing.
 */
export function replyPreview(
  parent: QuotableMessage | null | undefined,
  snapshot: ReplyPreview | undefined,
  fallback: string
): ReplyPreview {
  if (parent) return { senderName: parent.senderName, text: previewText(parent.text) };
  if (snapshot && (snapshot.senderName || snapshot.text)) {
    return { senderName: snapshot.senderName, text: previewText(snapshot.text) };
  }
  return { senderName: "", text: fallback };
}

/** Builds the draft the composer shows after "Reply" is chosen. */
export function toReplyDraft(message: QuotableMessage, selfName: string, isMine: boolean): ReplyDraft {
  return {
    messageId: message.id,
    senderName: isMine ? selfName : message.senderName,
    text: previewText(message.text),
    kind: message.kind ?? "text",
  };
}

/**
 * Fields to persist on a sent message when replying. Returns an empty object for
 * a normal message so callers can spread it unconditionally.
 */
export function replyFields(
  draft: ReplyDraft | null
): { replyTo?: string; replyPreview?: ReplyPreview } {
  if (!draft) return {};
  return {
    replyTo: draft.messageId,
    replyPreview: { senderName: draft.senderName, text: draft.text },
  };
}

/** Drops replies whose parent has been deleted locally, as the UI expects. */
export function orphanedReplyIds<T extends { id: string; replyTo?: string }>(messages: T[]): string[] {
  const ids = new Set(messages.map((message) => message.id));
  return messages
    .filter((message) => message.replyTo && !ids.has(message.replyTo))
    .map((message) => message.id);
}
