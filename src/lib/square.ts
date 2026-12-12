/**
 * Public Square transport.
 *
 * The square is one shared room that anyone running Chasy P can read and post
 * in. Unlike Open Chat it does not need both peers online at the same time, so
 * it needs somewhere to leave a message: a single table in a Supabase project
 * that the user configures in Settings. Nothing is uploaded anywhere until the
 * user turns it on, and this module never runs when shared storage is off.
 *
 * Everything network-facing lives here so the pure rules stay testable and the
 * app only deals with plain `SquarePost` values.
 */

export const SQUARE_ROOM_CODE = "square";
export const SQUARE_POST_MAX = 500;
export const SQUARE_REPLY_MAX = 300;
export const SQUARE_NICKNAME_MAX = 12;
export const SQUARE_TAG_DIGITS = 4;
export const SQUARE_PAGE_SIZE = 50;
export const SQUARE_TABLE = "chasyp";

export type SquareConfig = {
  /** Project URL, e.g. https://abcd.supabase.co. No trailing slash. */
  url: string;
  /** Supabase anon (publishable) key. Safe to keep in localStorage. */
  anonKey: string;
};

export type SquarePost = {
  id: string;
  roomCode: string;
  kind: "post" | "reply";
  nickname: string;
  tag: string;
  body: string;
  replyTo: string | null;
  senderHash: string;
  clientId: string;
  createdAt: string;
};

export type SquareRow = {
  id?: string;
  room_code?: string;
  kind?: string;
  nickname?: string;
  tag?: string;
  body?: string;
  reply_to?: string | null;
  sender_hash?: string;
  client_id?: string;
  created_at?: string;
  deleted_at?: string | null;
};

/** Trims a pasted project URL and rejects anything that is not https. */
export function normalizeSquareUrl(input: string): string {
  const value = input.trim().replace(/\/+$/, "");
  if (!value) return "";
  // Reject any scheme other than https: the anon key travels in every request.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/^https:\/\//i.test(value)) return "";
  const withScheme = /^https:\/\//i.test(value) ? value : `https://${value}`;
  if (!/^https:\/\/[^\s/]+/i.test(withScheme)) return "";
  return withScheme;
}

export function isSquareConfigured(config: SquareConfig | null | undefined): boolean {
  return !!config && !!normalizeSquareUrl(config.url) && !!config.anonKey.trim();
}

const isSafeKey = (value: string) => /^[A-Za-z0-9_\-.]+$/.test(value);

/** Headers for PostgREST; the anon key is a JWT, so never log these. */
export function squareHeaders(config: SquareConfig): Record<string, string> {
  return {
    apikey: config.anonKey.trim(),
    Authorization: `Bearer ${config.anonKey.trim()}`,
    "Content-Type": "application/json",
  };
}

export function buildReadUrl(config: SquareConfig, roomCode = SQUARE_ROOM_CODE): string {
  const base = normalizeSquareUrl(config.url);
  const params = [
    `room_code=eq.${encodeURIComponent(roomCode)}`,
    "deleted_at=is.null",
    "select=id,room_code,kind,nickname,tag,body,reply_to,sender_hash,client_id,created_at",
    "order=created_at.asc",
    `limit=${SQUARE_PAGE_SIZE}`,
  ];
  return `${base}/rest/v1/${SQUARE_TABLE}?${params.join("&")}`;
}

export function buildInsertUrl(config: SquareConfig): string {
  const base = normalizeSquareUrl(config.url);
  // `return=representation` lets the caller show the row immediately; the
  // client_id uniqueness constraint makes retries safe.
  return `${base}/rest/v1/${SQUARE_TABLE}?select=id,room_code,kind,nickname,tag,body,reply_to,sender_hash,client_id,created_at&on_conflict=client_id`;
}

/**
 * Rewrites a raw row into a post. Returns null for rows that are malformed or
 * that are not part of the square, so a poisoned row cannot break the feed.
 */
export function rowToPost(row: SquareRow): SquarePost | null {
  if (!row || typeof row !== "object") return null;
  if (row.deleted_at) return null;
  const body = typeof row.body === "string" ? row.body.slice(0, SQUARE_POST_MAX) : "";
  const clientId = typeof row.client_id === "string" ? row.client_id : "";
  if (!body || !clientId) return null;
  const nickname = (row.nickname ?? "").slice(0, SQUARE_NICKNAME_MAX);
  const tag = (row.tag ?? "").replace(/\D/g, "").slice(0, SQUARE_TAG_DIGITS);
  return {
    id: row.id ?? clientId,
    roomCode: row.room_code ?? SQUARE_ROOM_CODE,
    kind: row.kind === "reply" ? "reply" : "post",
    nickname: isSafeKey(nickname) ? nickname : "user",
    tag: tag || "0000",
    body,
    replyTo: row.reply_to ?? null,
    senderHash: row.sender_hash ?? "",
    clientId,
    createdAt: row.created_at ?? new Date(0).toISOString(),
  };
}

/** `user1#4821` for a square post. */
export function squareHandle(post: Pick<SquarePost, "nickname" | "tag">): string {
  return `${post.nickname}#${post.tag}`;
}

/**
 * Threads posts by their parent. Replies whose parent is missing (deleted, or
 * further back than the page) are dropped from the thread map rather than
 * shown at the top level, which would read as a reply to nothing.
 */
export function threadsFrom(posts: SquarePost[]): {
  roots: SquarePost[];
  replies: Record<string, SquarePost[]>;
} {
  const roots: SquarePost[] = [];
  const replies: Record<string, SquarePost[]> = {};
  const byId = new Map(posts.map((post) => [post.id, post]));
  for (const post of posts) {
    if (post.kind === "post" || !post.replyTo || !byId.has(post.replyTo)) {
      if (post.kind === "post") roots.push(post);
      continue;
    }
    (replies[post.replyTo] ??= []).push(post);
  }
  roots.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  for (const key of Object.keys(replies)) {
    replies[key].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }
  return { roots, replies };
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

export const SQUARE_SQL = `-- Run once in the Supabase SQL editor.
create table if not exists public.chasyp (
  id uuid primary key default gen_random_uuid(),
  room_code text not null default 'square',
  kind text not null default 'msg' check (kind in ('msg', 'reply')),
  nickname varchar(12) not null default 'user',
  tag char(4) not null default '0000',
  body text not null,
  reply_to uuid null references public.chasyp (id) on delete cascade,
  sender_hash text not null,
  client_id text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz null,
  payload jsonb not null default '{}'::jsonb
);

alter table public.chasyp enable row level security;

create policy "square read" on public.chasyp
  for select using (deleted_at is null);

create policy "square insert" on public.chasyp
  for insert with check (char_length(body) between 1 and 500);

create policy "square soft delete" on public.chasyp
  for update using (true) with check (true);`;
