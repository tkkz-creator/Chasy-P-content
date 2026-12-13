import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AlertTriangle, ArrowLeft, CornerDownRight, MessageSquare, Radio, Send, X } from "lucide-react";
import { SquareArt } from "./Illustrations";
import { useT } from "../i18n/I18nProvider";
import {
  SQUARE_MAX_HOPS,
  SQUARE_POST_MAX,
  SQUARE_REPLY_LIMIT,
  squareHandle,
  threadsFrom,
  type SquarePost,
} from "../lib/square";
import { previewText, type ReplyDraft } from "../lib/replies";
import { useAutoGrow } from "../lib/useAutoGrow";

/** Wall clock for a post, using the app locale. */
function formatPostTime(at: number, locale: string): string {
  if (!Number.isFinite(at)) return "";
  try {
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(at);
  } catch {
    return new Date(at).toISOString().slice(0, 16).replace("T", " ");
  }
}

export type SquarePanelProps = {
  posts: SquarePost[];
  handle: string;
  mySenderHash: string;
  /** True while the relay is running (square on screen and the tab visible). */
  relayActive: boolean;
  onPost: (body: string) => void;
  onReply: (parent: SquarePost, body: string) => void;
  locale: string;
  /** Leaves the Plaza on a narrow screen, back to the section list. */
  onBack?: () => void;
};

/**
 * The Public Square: one shared room filled by the peer-to-peer bucket relay.
 *
 * It uses the same bubble layout as friend and group chats (`message-line`) so
 * the whole app reads as one product, and it quotes its parent the same way.
 */
export function SquarePanel({
  posts,
  handle,
  mySenderHash,
  relayActive,
  onPost,
  onReply,
  locale,
  onBack,
}: SquarePanelProps) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const [replyDraft, setReplyDraft] = useState<ReplyDraft | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const feedRef = useRef<HTMLDivElement | null>(null);
  // One composer serves both modes, so the ref has to accept either element.
  const composerRef = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
  // The post field grows with the draft, like the friend and Open Chat ones.
  useAutoGrow(composerRef as RefObject<HTMLTextAreaElement | null>, draft, 120);

  const { roots, replies } = useMemo(() => threadsFrom(posts), [posts]);
  const byId = useMemo(() => new Map(posts.map((post) => [post.id, post])), [posts]);

  useEffect(() => {
    const node = feedRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [posts.length]);

  useEffect(() => {
    setReplyDraft(null);
    setReplyBody("");
  }, [handle]);

  const sendPost = () => {
    const body = draft.trim();
    if (!body) return;
    onPost(body);
    setDraft("");
  };

  const beginReply = (post: SquarePost) => {
    setReplyDraft({
      messageId: post.id,
      senderName: squareHandle(post),
      text: previewText(post.body),
      kind: post.kind,
    });
    setReplyBody("");
    composerRef.current?.focus();
  };

  /**
   * Sends the quoted reply.
   *
   * If the parent vanished from the history while the user was typing, the text
   * is still posted as a top-level entry instead of being dropped silently, and
   * a reply to a reply climbs to the thread root so every thread stays one level
   * deep and nothing ends up orphaned.
   */
  // Entering reply mode swaps the field, so focus has to follow it.
  useEffect(() => {
    if (replyDraft) composerRef.current?.focus();
  }, [replyDraft]);

  const cancelReply = () => {
    setReplyDraft(null);
    setReplyBody("");
    // The textarea remounts when the mode flips; focus it on the next frame.
    window.setTimeout(() => composerRef.current?.focus(), 0);
  };

  const sendReply = () => {
    const body = replyBody.trim();
    if (!body) return;
    const cached = replyDraft ? byId.get(replyDraft.messageId) : undefined;
    const parent = cached && cached.kind === "reply" && cached.replyTo
      ? byId.get(cached.replyTo) ?? cached
      : cached;
    if (parent) onReply(parent, body);
    else onPost(body);
    cancelReply();
  };

  return (
    <div className="square-panel">
      <header className="chat-header">
        {onBack && (
          <button className="icon-button mobile-back" onClick={onBack} aria-label={t("messages.backToList")}>
            <ArrowLeft size={20} />
          </button>
        )}
        <div className="group-avatar header-group"><MessageSquare size={18} /></div>
        <div className="chat-heading">
          <h1>{t("square.title")}</h1>
          <p className={relayActive ? "online-copy" : ""}>
            <Radio size={12} />{" "}
            {relayActive
              ? t("square.relayOn", { name: handle })
              : t("square.relayPaused", { name: handle })}
          </p>
        </div>
      </header>

      <div className="oc-rules-strip square-rules-strip" role="note">
        <AlertTriangle size={12} />
        <span>{t("square.rulesBody")}</span>
      </div>

      <div className="message-scroll square-feed" ref={feedRef}>
        {roots.length === 0 && (
          <div className="conversation-intro">
            <div className="intro-art"><SquareArt size={96} /></div>
            <h2>{t("square.emptyTitle")}</h2>
            <p>{t("square.emptyBody")}</p>
          </div>
        )}
        {roots.map((post) => {
          const thread = replies[post.id] ?? [];
          const mine = !!post.senderHash && post.senderHash === mySenderHash;
          return (
            <div key={post.id} className="square-thread-block">
              <div className={`message-line ${mine ? "mine" : ""}`}>
                <div className="message-bubble">
                  <small className="sender-name square-handle">{squareHandle(post)}</small>
                  <p className="message-body">
                    {post.body}
                  </p>
                  <small className="message-meta">
                    {formatPostTime(post.sentAt, locale)}
                    {post.hops > 0 && <span>· {t("square.hops", { count: post.hops })}</span>}
                    <button
                      className="copy-msg-btn"
                      onClick={() => beginReply(post)}
                      aria-label={t("square.replyAction")}
                      title={t("square.replyAction")}
                    >
                      <CornerDownRight size={11} />
                    </button>
                  </small>
                </div>
              </div>

              {thread.length > 0 && (
                <ul className="square-replies">
                  {thread.map((reply) => (
                    <li key={reply.id} className={`message-line ${reply.senderHash === mySenderHash ? "mine" : ""} reply`}>
                      <div className="message-bubble">
                        <small className="sender-name square-handle">{squareHandle(reply)}</small>
                        <p className="message-body">{reply.body}</p>
                        <small className="message-meta">{formatPostTime(reply.sentAt, locale)}</small>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      <div className="square-footer">
        {replyDraft && (
          <div className="composer-reply">
            <CornerDownRight size={13} />
            <span className="composer-reply-copy">
              <strong>{replyDraft.senderName}</strong>
              <span>{replyDraft.text}</span>
            </span>
            <button
              type="button"
              className="icon-button tiny"
              onClick={cancelReply}
              aria-label={t("messages.cancelReply")}
              title={t("messages.cancelReply")}
            >
              <X size={13} />
            </button>
          </div>
        )}
        {/*
          One composer, two modes. Replying used to render a *second* field below
          the post field, so choosing "reply" (especially on your own post) left
          two stacked input boxes. Now the same field switches over: the banner
          above names the quoted author, the send button posts the reply, and
          Escape returns to writing a new post.
        */}
        <div className="composer">
          <div className="composer-field">
            {replyDraft ? (
              <input
                ref={composerRef as RefObject<HTMLInputElement>}
                value={replyBody}
                maxLength={SQUARE_REPLY_LIMIT}
                placeholder={t("square.replyPlaceholder", { name: handle })}
                aria-label={t("square.replyPlaceholder", { name: handle })}
                onChange={(event) => setReplyBody(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    sendReply();
                  }
                  if (event.key === "Escape") cancelReply();
                }}
              />
            ) : (
              <textarea
                ref={composerRef as RefObject<HTMLTextAreaElement>}
                rows={1}
                value={draft}
                maxLength={SQUARE_POST_MAX}
                placeholder={t("square.placeholder", { name: handle })}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    sendPost();
                  }
                }}
              />
            )}
            <span
              className={
                (replyDraft ? replyBody.length >= SQUARE_REPLY_LIMIT : draft.length >= SQUARE_POST_MAX)
                  ? "at-limit"
                  : ""
              }
            >
              {replyDraft
                ? `${replyBody.length}/${SQUARE_REPLY_LIMIT}`
                : `${draft.length}/${SQUARE_POST_MAX}`}
            </span>
          </div>
          <button
            className="send-button"
            disabled={replyDraft ? !replyBody.trim() : !draft.trim()}
            onClick={replyDraft ? sendReply : sendPost}
            aria-label={replyDraft ? t("square.reply") : t("square.post")}
            title={replyDraft ? t("square.reply") : t("square.post")}
          >
            <Send size={18} />
          </button>
        </div>
        <p className="square-footnote">
          {t("square.relayFootnote", { hops: SQUARE_MAX_HOPS })}
        </p>
      </div>
    </div>
  );
}
