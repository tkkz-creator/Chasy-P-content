import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, CornerDownRight, MessageSquare, RefreshCw, Send } from "lucide-react";
import { useT } from "../i18n/I18nProvider";
import {
  SQUARE_POST_MAX,
  SQUARE_REPLY_MAX,
  squareHandle,
  threadsFrom,
  type SquarePost,
} from "../lib/square";

/** Wall clock for a post, using the app locale. */
function formatPostTime(iso: string, locale: string): string {
  const at = Date.parse(iso);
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
  /** Posts cached locally; the panel never talks to the network itself. */
  posts: SquarePost[];
  /** This device's handle in the square. */
  handle: string;
  /** Shared storage is configured and switched on for this identity. */
  configured: boolean;
  busy: boolean;
  error: string;
  mySenderHash: string;
  onRefresh: () => void;
  onPost: (body: string) => void;
  onReply: (parent: SquarePost, body: string) => void;
  onOpenSettings: () => void;
  locale: string;
};

/**
 * The Public Square feed: one shared room, threaded replies, no member list.
 * Only posts are rendered here; loading and posting live in the app shell so
 * the transport can be swapped or disabled without touching this view.
 */
export function SquarePanel({
  posts,
  handle,
  configured,
  busy,
  error,
  mySenderHash,
  onRefresh,
  onPost,
  onReply,
  onOpenSettings,
  locale,
}: SquarePanelProps) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<SquarePost | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const replyRef = useRef<HTMLInputElement | null>(null);

  const { roots, replies } = useMemo(() => threadsFrom(posts), [posts]);

  useEffect(() => {
    setReplyTo(null);
    setReplyDraft("");
  }, [configured]);

  const sendPost = () => {
    const body = draft.trim();
    if (!body) return;
    onPost(body);
    setDraft("");
  };

  const sendReply = () => {
    const body = replyDraft.trim();
    if (!body || !replyTo) return;
    onReply(replyTo, body);
    setReplyDraft("");
    setReplyTo(null);
  };

  if (!configured) {
    return (
      <div className="square-panel">
        <header className="chat-header square-header">
          <div className="group-avatar header-group"><MessageSquare size={18} /></div>
          <div className="chat-heading">
            <strong>{t("square.title")}</strong>
            <small>{t("square.subtitle")}</small>
          </div>
          <button className="icon-button" onClick={onOpenSettings} aria-label={t("common.settings")}>
            <AlertTriangle size={18} />
          </button>
        </header>
        <div className="square-empty">
          <MessageSquare size={34} />
          <h3>{t("square.emptyTitle")}</h3>
          <p>{t("square.connectRequired")}</p>
          <button className="primary-button" onClick={onOpenSettings}>
            {t("square.enable")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="square-panel">
      <header className="chat-header square-header">
        <div className="group-avatar header-group"><MessageSquare size={18} /></div>
        <div className="chat-heading">
          <strong>{t("square.title")}</strong>
          <small>{handle ? t("square.postingAs", { name: handle }) : t("square.subtitle")}</small>
        </div>
        <button
          className="icon-button"
          onClick={onRefresh}
          disabled={busy}
          aria-label={t("common.retry")}
          title={t("square.refresh")}
        >
          <RefreshCw size={17} className={busy ? "spinning" : ""} />
        </button>
      </header>

      <div className="square-rules-strip">
        <AlertTriangle size={14} />
        <span>{t("square.rulesBody")}</span>
      </div>

      {error && <p className="square-error danger-text">{error}</p>}

      <div className="square-feed">
        {posts.length === 0 && (
          <div className="square-empty">
            <MessageSquare size={30} />
            <h3>{t("square.emptyTitle")}</h3>
            <p>{t("square.emptyBody")}</p>
          </div>
        )}
        {roots.map((post) => {
          const thread = replies[post.id] ?? [];
          const mine = post.senderHash && post.senderHash === mySenderHash;
          return (
            <article key={post.id} className="square-post">
              <header>
                <strong className="square-handle">{squareHandle(post)}</strong>
                {mine && <em className="oc-you">{t("common.you")}</em>}
                <time>{formatPostTime(post.createdAt, locale)}</time>
              </header>
              <p className="square-body">{post.body}</p>
              <div className="square-post-actions">
                <button
                  className="text-button"
                  onClick={() => {
                    setReplyTo(post);
                    setReplyDraft("");
                    setTimeout(() => replyRef.current?.focus(), 0);
                  }}
                >
                  <CornerDownRight size={14} />
                  {thread.length > 0 ? t("square.replies", { count: thread.length }) : t("square.reply")}
                </button>
              </div>

              {thread.length > 0 && (
                <ul className="square-thread">
                  {thread.map((reply) => (
                    <li key={reply.id}>
                      <header>
                        <strong className="square-handle">{squareHandle(reply)}</strong>
                        {reply.senderHash === mySenderHash && (
                          <em className="oc-you">{t("common.you")}</em>
                        )}
                        <time>{formatPostTime(reply.createdAt, locale)}</time>
                      </header>
                      <p className="square-body">{reply.body}</p>
                    </li>
                  ))}
                </ul>
              )}

              {replyTo?.id === post.id && (
                <div className="square-reply-box">
                  <input
                    ref={replyRef}
                    className="text-input"
                    value={replyDraft}
                    maxLength={SQUARE_REPLY_MAX}
                    placeholder={t("square.replyPlaceholder", { name: handle })}
                    onChange={(event) => setReplyDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        sendReply();
                      }
                      if (event.key === "Escape") setReplyTo(null);
                    }}
                  />
                  <button className="primary-button small" onClick={sendReply} disabled={!replyDraft.trim() || busy}>
                    <Send size={14} /> {t("square.reply")}
                  </button>
                  <button className="text-button" onClick={() => setReplyTo(null)}>
                    <ArrowLeft size={13} /> {t("common.cancel")}
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>

      <div className="square-composer">
        <textarea
          className="text-input"
          rows={2}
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
        <div className="square-composer-actions">
          <span className="char-count">
            {draft.length}/{SQUARE_POST_MAX}
          </span>
          <button className="primary-button small" onClick={sendPost} disabled={!draft.trim() || busy}>
            <Send size={14} /> {t("square.post")}
          </button>
        </div>
      </div>
    </div>
  );
}
