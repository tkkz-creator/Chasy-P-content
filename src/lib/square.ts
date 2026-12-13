/**
 * Public Square, peer-to-peer.
 *
 * The square is one shared room that everybody can post in, but it has no server
 * and no database: posts travel through the same neighbour links friend chats
 * use, like a bucket relay. A post is handed to every connected friend, and each
 * of them hands it on to *their* friends, until everybody has seen it.
 *
 * That means the square only moves while you have Chasy P open with the square
 * in view — see `bucketRelayActive`. While you are reading a friend chat, the
 * relay is paused and posts wait in memory until you come back.
 *
 * Everything here is pure so the merge, the history cap and the relay rules can
 * be tested without a browser.
 */

/** One shared room id; the square is not discoverable, it is simply "the" room. */
export const SQUARE_ROOM_ID = "square";
export const SQUARE_POST_MAX = 500;
/** Replies are shorter: they sit inside a thread. */
export const SQUARE_REPLY_LIMIT = 300;
export const SQUARE_NICKNAME_MAX = 12;
export const SQUARE_TAG_DIGITS = 4;

/** The square keeps 500 entries; the oldest ones are dropped first. */
export const SQUARE_MESSAGE_LIMIT = 500;

/**
 * How far a post travels: 2 hops is "me → my friend → their friend", which
 * covers a friend-of-a-friend without flooding the whole network.
 */
export const SQUARE_MAX_HOPS = 2;

/** How many times one device may pass the same post on. */
export const SQUARE_MAX_RELAY_COPIES = 4;

/**
 * Bounds on the in-memory relay buffers, so a chatty network cannot grow the
 * heap without limit while the square is closed.
 */
export const SQUARE_INBOX_LIMIT = 600;
export const SQUARE_SEEN_LIMIT = 4000;
export const SQUARE_QUEUE_LIMIT = 200;

export type SquarePost = {
  id: string;
  kind: "post" | "reply";
  nickname: string;
  tag: string;
  body: string;
  /** Id of the post this answers, or null for a top-level post. */
  replyTo: string | null;
  /** Hashed author id — the preimage never leaves the device. */
  senderHash: string;
  sentAt: number;
  /** Hop count when this copy was received; 0 for own posts. */
  hops: number;
};

export type SquareRelay = {
  /** Posts heard from neighbours but not shown yet (square closed). */
  inbox: SquarePost[];
  /** Everything this device has already handled, oldest first. */
  seen: string[];
  /** Copies this device still has to hand on, counted per post id. */
  relayCopies: Record<string, number>;
};

export type SquareHandle = { nickname: string; tag: string };

export const emptySquareRelay = (): SquareRelay => ({ inbox: [], seen: [], relayCopies: {} });

/**
 * Everything the square needs at runtime for one account.
 *
 * Deliberately *not* part of the persisted app data: the square exists only in
 * the memory of the instance that has it open. When the last tab closes the
 * heap goes with it, so the conversation is gone for everyone.
 */
export type SquareMemory = { posts: SquarePost[]; relay: SquareRelay };

const memory = new Map<string, SquareMemory>();

/** The live state for an account, created on first use. */
export function squareMemoryFor(ownerId: string): SquareMemory {
  const existing = memory.get(ownerId);
  if (existing) return existing;
  const fresh: SquareMemory = { posts: [], relay: emptySquareRelay() };
  memory.set(ownerId, fresh);
  return fresh;
}

/**
 * Forgets the square for one account, or for everybody when called with no id.
 *
 * Used when the user erases the device and by the tests, which have to simulate
 * a fresh page load directly (unmounting React does not clear a module).
 */
export function clearSquareMemory(ownerId?: string): void {
  if (ownerId === undefined) memory.clear();
  else memory.delete(ownerId);
}

/** `user1#4821` */
export function squareHandle(handle: SquareHandle | null | undefined): string {
  if (!handle) return "";
  const nickname = handle.nickname.slice(0, SQUARE_NICKNAME_MAX);
  const tag = handle.tag.replace(/\D/g, "").slice(0, SQUARE_TAG_DIGITS) || "0000";
  return `${nickname}#${tag}`;
}

/** Short, stable id for a sender; the preimage never leaves the device. */
export function senderHash(seed: string): string {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(7, "0");
}

const text = (value: unknown, max: number): string =>
  typeof value === "string" ? value.slice(0, max) : "";

/**
 * Coerces an untrusted post (from the wire, or from older local storage) into a
 * safe one. Returns null when there is nothing usable, so one bad packet can
 * never break the feed.
 */
export function normalizeSquarePost(input: unknown): SquarePost | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const id = text(record.id, 80);
  const body = text(record.body, SQUARE_POST_MAX);
  if (!id || !body.trim()) return null;
  const kind = record.kind === "reply" ? "reply" : "post";
  const nickname = text(record.nickname, SQUARE_NICKNAME_MAX) || "user";
  const tag = text(record.tag, 8).replace(/\D/g, "").slice(0, SQUARE_TAG_DIGITS) || "0000";
  const sentAt = typeof record.sentAt === "number" && Number.isFinite(record.sentAt)
    ? Math.floor(record.sentAt)
    : Date.now();
  const hopsRaw = typeof record.hops === "number" ? Math.floor(record.hops) : 0;
  const replyTo = typeof record.replyTo === "string" && record.replyTo ? record.replyTo.slice(0, 80) : null;
  return {
    id,
    kind: replyTo ? "reply" : kind,
    nickname: /^[A-Za-z0-9_]+$/.test(nickname) ? nickname : "user",
    tag,
    body,
    replyTo,
    senderHash: text(record.senderHash, 40),
    sentAt,
    hops: Math.min(Math.max(hopsRaw, 0), SQUARE_MAX_HOPS),
  };
}

/**
 * Merges incoming posts into the history.
 *
 * De-duplicates by id, keeps the order stable by send time, and drops the oldest
 * entries once the history is longer than `limit` — the square shows the newest
 * 500 and forgets the rest.
 */
export function mergeSquarePosts(
  current: SquarePost[],
  incoming: SquarePost[],
  limit = SQUARE_MESSAGE_LIMIT
): SquarePost[] {
  const byId = new Map<string, SquarePost>();
  for (const post of current) byId.set(post.id, post);
  for (const post of incoming) {
    const existing = byId.get(post.id);
    // A post we already know never gets replaced: the first copy is the one the
    // author signed, later copies only differ in hop count.
    if (!existing) byId.set(post.id, post);
  }
  const merged = Array.from(byId.values()).sort((a, b) => a.sentAt - b.sentAt);
  return merged.length > limit ? merged.slice(merged.length - limit) : merged;
}

/** True when this post should still be handed on by this device. */
export function shouldRelay(post: SquarePost, relay: SquareRelay): boolean {
  if (post.hops >= SQUARE_MAX_HOPS) return false;
  if ((relay.relayCopies[post.id] ?? 0) >= SQUARE_MAX_RELAY_COPIES) return false;
  return true;
}

/** The counter slot for a post, opened when the post is accepted. */
export const RELAY_COPIES_IDLE = 1;

/** True when this device may carry a freshly accepted post (counters are pre-opened). */
export function canCarry(relay: SquareRelay, postId: string): boolean {
  return (relay.relayCopies[postId] ?? RELAY_COPIES_IDLE) < SQUARE_MAX_RELAY_COPIES;
}

/** The copy this device hands to a neighbour. */
export function relayCopy(post: SquarePost): SquarePost {
  return { ...post, hops: post.hops + 1 };
}

/** Records one relay copy, keeping the per-post counters bounded. */
export function noteRelay(relay: SquareRelay, postId: string): SquareRelay {
  const next = { ...relay.relayCopies, [postId]: (relay.relayCopies[postId] ?? 0) + 1 };
  const keys = Object.keys(next);
  if (keys.length > SQUARE_SEEN_LIMIT) {
    for (const key of keys.slice(0, keys.length - SQUARE_SEEN_LIMIT)) delete next[key];
  }
  return { ...relay, relayCopies: next };
}

/**
 * Whether the bucket relay may run right now.
 *
 * The square only relays while it is the thing on screen: another chat in front
 * of it pauses the relay, and opening the square again resumes it. `visible`
 * covers the browser tab being hidden or the window losing focus.
 */
export function bucketRelayActive(input: {
  squareOpen: boolean;
  visible: boolean;
  activeConversationId: string;
}): boolean {
  return input.squareOpen && input.visible && input.activeConversationId === SQUARE_ROOM_ID;
}

/**
 * Applies the relay pause/resume to a queue: while paused nothing is taken out
 * of the inbox, and nothing new is accepted beyond the buffer limit.
 */
export function queueSquarePosts(relay: SquareRelay, posts: SquarePost[]): SquareRelay {
  const known = new Set(relay.seen);
  const inbox = relay.inbox.slice();
  for (const post of posts) {
    if (known.has(post.id) || inbox.some((item) => item.id === post.id)) continue;
    inbox.push(post);
  }
  return {
    ...relay,
    inbox: inbox.length > SQUARE_INBOX_LIMIT ? inbox.slice(inbox.length - SQUARE_INBOX_LIMIT) : inbox,
  };
}

/**
 * Opens the relay slot for posts this device is about to carry, so the copy
 * budget and the `seen` list stay one operation.
 */
export function gateFor(relay: SquareRelay, ids: string[]): SquareRelay {
  const seen = [...relay.seen];
  const known = new Set(seen);
  const relayCopies = { ...relay.relayCopies };
  for (const id of ids) {
    if (!known.has(id)) { known.add(id); seen.push(id); }
    if (relayCopies[id] === undefined) relayCopies[id] = RELAY_COPIES_IDLE;
  }
  const keys = Object.keys(relayCopies);
  if (keys.length > SQUARE_SEEN_LIMIT) {
    for (const key of keys.slice(0, keys.length - SQUARE_SEEN_LIMIT)) delete relayCopies[key];
  }
  return {
    ...relay,
    seen: seen.length > SQUARE_SEEN_LIMIT ? seen.slice(seen.length - SQUARE_SEEN_LIMIT) : seen,
    relayCopies,
  };
}

/** Marks posts as handled, keeping the seen list bounded and newest-last. */
export function markSeen(relay: SquareRelay, ids: string[]): SquareRelay {
  const seen = [...relay.seen];
  const known = new Set(seen);
  for (const id of ids) if (!known.has(id)) { known.add(id); seen.push(id); }
  return {
    ...relay,
    seen: seen.length > SQUARE_SEEN_LIMIT ? seen.slice(seen.length - SQUARE_SEEN_LIMIT) : seen,
  };
}

/** Drains the inbox (called when the square becomes visible again). */
export function drainInbox(relay: SquareRelay): { relay: SquareRelay; posts: SquarePost[] } {
  // Everything goes in one pass: `queueSquarePosts` already bounds the inbox, so
  // taking a fixed slice here would silently lose the overflow forever.
  const posts = relay.inbox;
  const drained = new Set(posts.map((item) => item.id));
  return {
    relay: { ...relay, inbox: relay.inbox.filter((item) => !drained.has(item.id)) },
    posts,
  };
}

/**
 * Threads posts by their parent; orphans stay visible as top-level posts.
 *
 * Roots are ordered newest-last, exactly like the stored feed: a new post is
 * appended to the bottom of the conversation instead of being pushed to the top,
 * which matches every other chat in the app.
 */
export function threadsFrom(posts: SquarePost[]): {
  roots: SquarePost[];
  replies: Record<string, SquarePost[]>;
} {
  const byId = new Set(posts.map((post) => post.id));
  const roots: SquarePost[] = [];
  const replies: Record<string, SquarePost[]> = {};
  for (const post of posts) {
    if (post.kind === "post" || !post.replyTo || !byId.has(post.replyTo)) {
      roots.push(post);
      continue;
    }
    (replies[post.replyTo] ??= []).push(post);
  }
  roots.sort((a, b) => a.sentAt - b.sentAt);
  for (const key of Object.keys(replies)) replies[key].sort((a, b) => a.sentAt - b.sentAt);
  return { roots, replies };
}
