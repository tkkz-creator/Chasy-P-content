import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CornerDownRight, MessageSquare, Radio, Send, X } from "lucide-react";
import { useT } from "../i18n/I18nProvider";
import {
  SQUARE_MAX_HOPS,
  SQUARE_MESSAGE_LIMIT,
  SQUARE_POST_MAX,
  SQUARE_REPLY_LIMIT,
  squareHandle,
  threadsFrom,
  type SquarePost,
} from "../lib/square";
import { previewText, type ReplyDraft } from "../lib/replies";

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
}: SquarePanelProps) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const [replyDraft, setReplyDraft] = useState<ReplyDraft | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const feedRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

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
  const sendReply = () => {
    const body = replyBody.trim();
    if (!body) return;
    const cached = replyDraft ? byId.get(replyDraft.messageId) : undefined;
    const parent = cached && cached.kind === "reply" && cached.replyTo
      ? byId.get(cached.replyTo) ?? cached
      : cached;
    if (parent) onReply(parent, body);
    else onPost(body);
    setReplyBody("");
    setReplyDraft(null);
  };

  return (
    <div className="square-panel">
      <header className="chat-header">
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
            <div className="group-avatar intro-group"><MessageSquare size={26} /></div>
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
              onClick={() => { setReplyDraft(null); setReplyBody(""); }}
              aria-label={t("messages.cancelReply")}
              title={t("messages.cancelReply")}
            >
              <X size={13} />
            </button>
          </div>
        )}
        <div className="composer">
          <div className="composer-field">
            <textarea
              ref={composerRef}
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
            <span className={draft.length >= SQUARE_POST_MAX ? "at-limit" : ""}>
              {draft.length}/{SQUARE_POST_MAX}
            </span>
          </div>
          <button
            className="send-button"
            disabled={!draft.trim()}
            onClick={sendPost}
            aria-label={t("square.post")}
          >
            <Send size={18} />
          </button>
        </div>
        {replyDraft && (
          <div className="composer square-reply-composer">
            <div className="composer-field">
              <input
                value={replyBody}
                maxLength={SQUARE_REPLY_LIMIT}
                placeholder={t("square.replyPlaceholder", { name: handle })}
                onChange={(event) => setReplyBody(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    sendReply();
                  }
                  if (event.key === "Escape") {
                    setReplyDraft(null);
                    setReplyBody("");
                  }
                }}
              />
              <span className={replyBody.length >= SQUARE_REPLY_LIMIT ? "at-limit" : ""}>
                {replyBody.length}/{SQUARE_REPLY_LIMIT}
              </span>
            </div>
            <button className="send-button" disabled={!replyBody.trim()} onClick={sendReply} aria-label={t("square.reply")}>
              <Send size={18} />
            </button>
          </div>
        )}
        <p className="square-footnote">
          {t("square.relayFootnote", { max: SQUARE_MESSAGE_LIMIT, hops: SQUARE_MAX_HOPS })}
        </p>
      </div>
    </div>
  );
}
