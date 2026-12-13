import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
// PeerJS assigns a random id when constructed with an empty string.
import Peer, { type DataConnection } from "peerjs";
import { Modal, ModalHeader } from "./components/Modal";
import { TermsDialog } from "./components/TermsDialog";
import { BroadcastArt, ConversationArt, InviteArt } from "./components/Illustrations";
import { SquarePanel } from "./components/SquarePanel";
import {
  OpenChatLobby,
  OpenChatMembersDialog,
  OpenChatRulesDialog,
  OpenChatSettingsDialog,
} from "./components/OpenChatDialogs";
import { maskBannedWords, normalizeBannedWords } from "./lib/moderation";
import {
  OPEN_CHAT_MAX_ADMINS,
  OPEN_CHAT_MAX_MEMBERS,
  OPEN_CHAT_MAX_ROOMS_PER_USER,
  adminCount,
  seatLabel,
  canAddMember,
  canModerate,
  canPromoteToAdmin,
  isValidRoomCode,
  normalizeRoomCode,
  removeMember as removeRoomMember,
  slowModeWaitMs,
  type OpenChatRoom,
} from "./lib/openchat";
import {
  appendOpenMessage,
  emptyOpenChatState,
  normalizeOpenChatMessage,
  normalizeOpenChatState,
  type OpenChatMessage,
  type OpenChatState,
} from "./lib/openchatState";
import { mergeRemoteRoom, sanitizeRemoteRoom } from "./lib/openchatRemote";
import {
  rendezvousId,
  roomToSyncPayload,
  type OpenChatPacket,
} from "./lib/openchatProtocol";
import {
  acceptTerms,
  hasAcceptedCurrentTerms,
  loadTerms,
  removeTerms,
  saveTerms,
  TERMS_VERSION,
  type TermsRecord,
} from "./lib/terms";
import { safeAvatarUrl, safeColor, safeId, safePeerId, safeString, safeTimestamp } from "./lib/sanitize";

import { useLocale, useT } from "./i18n/I18nProvider";
import { defaultNickname, isValidNickname, nextTag, sanitizeNickname } from "./lib/nickname";
import {
  SQUARE_MESSAGE_LIMIT,
  SQUARE_POST_MAX,
  SQUARE_REPLY_LIMIT,
  canCarry,
  clearSquareMemory,
  drainInbox,
  gateFor,
  mergeSquarePosts,
  normalizeSquarePost,
  squareMemoryFor,
  type SquareMemory,
  noteRelay,
  queueSquarePosts,
  relayCopy,
  senderHash,
  shouldRelay,
  squareHandle,
  type SquareHandle,
  type SquarePost,
} from "./lib/square";
import {
  previewText,
  replyFields,
  replyPreview,
  toReplyDraft,
  type QuotableMessage,
  type ReplyDraft,
  type ReplyPreview,
} from "./lib/replies";
import {
  FRIEND_CODE_LENGTH,
  TRANSFER_CODE_LENGTH,
  isValidCode,
  makeCode,
  normalizeCode,
} from "./lib/codes";
import { LOCALES, LOCALE_LABELS, type Locale } from "./i18n";
import { tGlobal } from "./i18n";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  Ban,
  BellRing,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  CornerDownRight,
  Crown,
  Database,
  DoorOpen,
  Download,
  Ellipsis,
  Eraser,
  EyeOff,
  FileUp,
  Image as ImageIcon,
  Info,
  Link as LinkIcon,
  ListChecks,
  LockKeyhole,
  Mail,
  MessageCircle,
  MessageSquare,
  Monitor,
  Moon,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  ScrollText,
  Search,
  Send,
  Settings,
  Shield,
  ShieldOff,
  Smile,
  SmartphoneNfc,
  Sun,
  Trash2,
  UserPlus,
  Users,
  UserX,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";

/* ---------------------------------- types --------------------------------- */

type Profile = {
  id: string;
  peerId: string;
  nickname: string;
  bio: string;
  color: string;
  createdAt: number;
  avatarImage?: string | null;
};

type Friend = Profile & {
  addedAt: number;
  relation: "active" | "blocked" | "blockedByThem";
  deleteRequest?: { id: string; direction: "in" | "out"; requestedAt: number };
};

type MessageKind = "text" | "sticker" | "deletion-log";

type ChatMessage = {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  text: string;
  kind: MessageKind;
  sentAt: number;
  status: "queued" | "sent";
  pendingFor?: string[];
  /** Id of the message this one quotes, for the inline reply preview. */
  replyTo?: string;
  /** Snapshot of the quoted author + text, so the quote survives deletion. */
  replyPreview?: { senderName: string; text: string };
};

type Group = {
  id: string;
  name: string;
  creatorId: string;
  members: Profile[];
  createdAt: number;
};

type ControlAction = "group-sync" | "group-delete" | "group-leave" | "messages-deleted" | "friend-removed";

type DeletionPayload = {
  chatId: string;
  scope: "direct" | "group";
  entries: { id: string; sentAt: number }[];
};

type OutboxItem = {
  id: string;
  ownerId: string;
  toId: string;
  toPeerId: string;
  action: ControlAction;
  payload: unknown;
};

type GroupDeletionJob = {
  id: string;
  groupId: string;
  senderId: string;
  senderName: string;
  entries: { id: string; sentAt: number }[];
  pendingFor: string[];
  createdAt: number;
};

type Tombstone = {
  accountId: string;
  peerId: string;
  targets: { id: string; peerId: string }[];
};

/**
 * The persisted part of the square.
 *
 * Only the handle is stored. Posts, the relay inbox and everything else live in
 * `squareMemory` — ordinary runtime memory that dies with the tab — because the
 * square is meant to exist only while somebody has it open. Nothing is written
 * to localStorage, so closing the app clears the conversation for good.
 */
type SquareState = {
  /** This account's square handle; the only part that survives a reload. */
  handle?: SquareHandle;
  lastReadAt?: number;
};

type LocalData = {
  version: 1;
  accounts: Profile[];
  friends: Record<string, Friend[]>;
  messages: Record<string, Record<string, ChatMessage[]>>;
  groups: Record<string, Group[]>;
  receipts: Record<string, Record<string, number>>;
  presence: Record<string, Record<string, number>>;
  groupDeletions: Record<string, GroupDeletionJob[]>;
  outbox: OutboxItem[];
  tombstones: Tombstone[];
  /** Open Chat rooms this device has joined, keyed by local account id. */
  openChat?: Record<string, OpenChatState>;
  /** Public Square cache + shared-storage settings, keyed by local account id. */
  square?: Record<string, SquareState>;
};

type Drafts = Record<string, Record<string, string>>;
type ReadState = Record<string, Record<string, number>>;
type Theme = "light" | "dark" | "system";

type TransferPayload = {
  kind: "chsyp-transfer";
  version: 1;
  data: LocalData;
  drafts: Drafts;
  readState: ReadState;
  theme: Theme;
  linksEnabled: boolean;
  longMessages: boolean;
  showFriendIcons: boolean;
};

type TransferWire =
  | { t: "hello" }
  | { t: "begin"; total: number }
  | { t: "chunk"; i: number; s: string }
  | { t: "end" }
  | { t: "ack" };

type Hop = { hops: number; via: string };

type Packet =
  | { type: "hello"; profile: Profile; hidden?: boolean; avatarImage?: string | null }
  | { type: "chat"; message: ChatMessage }
  | ({ type: "group-chat"; message: ChatMessage; group: Group } & Hop)
  | ({ type: "group-control"; eventId: string; senderId: string; action: ControlAction; payload: unknown; group: Group } & Hop)
  | { type: "message-ack"; messageId: string }
  | { type: "typing"; senderId: string; chatId: string; scope: "direct" | "group" }
  | { type: "visibility"; senderId: string; hidden: boolean }
  | { type: "avatar-share"; senderId: string; avatarImage: string | null }
  | { type: "read"; senderId: string; chatId: string; upTo: number }
  | { type: "friend-block"; senderId: string }
  | { type: "friend-unblock"; senderId: string }
  | { type: "delete-request"; requestId: string; senderId: string }
  | { type: "delete-reject"; requestId: string; senderId: string }
  | { type: "delete-confirm"; requestId: string; senderId: string }
  | { type: "purge-request"; requestId: string; senderId: string }
  | { type: "purge-reject"; requestId: string; senderId: string }
  | { type: "purge-confirm"; requestId: string; senderId: string }
  | { type: "control"; eventId: string; senderId: string; action: ControlAction; payload: unknown }
  | { type: "control-ack"; eventId: string }
  | { type: "account-deleted"; senderId: string; peerId: string }
  | { type: "account-deleted-ack"; senderId: string }
  | { type: "invite-intro"; profile: Profile }
  | { type: "square-post"; post: SquarePost };

/* -------------------------------- constants ------------------------------- */

const STORAGE_KEY = "chsyp-local-v1";
/**
 * Per-account key naming the one tab that currently owns the square relay.
 * Written as `tabId|timestamp`; a lease older than the timeout is up for grabs.
 */
/** Message the host page listens for to update its own tab title. */
const SQUARE_TITLE_MESSAGE = "chasyp:title";

const SQUARE_OWNER_KEY = "chsyp-square-owner-";
const SQUARE_OWNER_TIMEOUT_MS = 6_000;
const SQUARE_OWNER_POLL_MS = 2_000;
/** Per-tab identity: survives a reload, unlike a random id in memory. */
const SQUARE_TAB_KEY = "chsyp-square-tab";

/** True when the tab named in a lease value is still alive and current. */
function squareOwnerAlive(value: string): boolean {
  const [tabId, stamp] = value.split("|");
  if (!tabId) return false;
  const at = Number(stamp);
  if (!Number.isFinite(at) || Date.now() - at > SQUARE_OWNER_TIMEOUT_MS) return false;
  return true;
}
const DRAFTS_KEY = "chsyp-drafts-v1";
const READ_KEY = "chsyp-read-v1";
const THEME_KEY = "chsyp-theme-v1";
const LINKS_KEY = "chsyp-links-v1";
const LONG_MSG_KEY = "chsyp-longmsg-v1";
const SHOW_ICONS_KEY = "chsyp-showicons-v1";
const SESSION_KEY = "chsyp-active-account";
const INVITE_PREFIX = "chsyp-invite-";
const TRANSFER_PREFIX = "chsyp-xfer-";
const TRANSFER_CHUNK = 14000;
const MSG_LIMIT_SHORT = 100;
const MSG_LIMIT_LONG = 500;
const MONTH = 30 * 24 * 60 * 60 * 1000;
const DIRECT_LIMIT = 100;
const GROUP_PER_MEMBER = 50;
const OUTBOX_LIMIT = 300;
const GROUP_DELETION_LIMIT = 200;
const MAX_HOPS = 3;
const NAME_RE = /^[A-Za-z0-9_-]{1,15}$/;
const COLORS = ["#F15A3A", "#315CFF", "#7A55D9", "#0C8B74", "#D4860B"];
const URL_RE = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+\.[a-z]{2,}[^\s<>"']*)/gi;
const TRAILING_PUNCTUATION_RE = /[.,!?;:)\]}'"”’]+$/;

const EMOJI_GROUPS: { name: string; icon: string; emojis: string[] }[] = [
  { name: "Smileys", icon: "😀", emojis: ["😀","😃","😄","😁","😆","😅","🤣","😂","🙂","🙃","😉","😊","😇","🥰","😍","🤩","😘","😗","😚","😙","😋","😛","😜","🤪","😝","🤗","🤭","🤫","🤔","🤐","😐","😑","😶","😏","😒","🙄","😬","😌","😔","😪","😴","😷","🤒","🤕","🥵","🥶","🥴","😵","🤯","🤠","🥳","😎","🤓","🧐","😕","😟","🙁","😮","😯","😲","😳","🥺","😦","😨","😰","😥","😢","😭","😱","😖","😣","😞","😓","😩","😫","🥱","😤","😡","🤬","😈","💀","🤡","👻","👽","🤖"] },
  { name: "Gestures", icon: "👍", emojis: ["👍","👎","👌","🤌","🤏","✌️","🤞","🤟","🤘","🤙","👈","👉","👆","👇","☝️","✋","🤚","🖐️","🖖","👋","🤝","🙏","✍️","💪","🦾","🙌","👐","🤲","👏","🫶","🤛","🤜","✊","👊","🫰","🫵","💅","👂","👀","🧠","🫀"] },
  { name: "Hearts", icon: "❤️", emojis: ["❤️","🧡","💛","💚","💙","💜","🖤","🤍","🤎","💔","❣️","💕","💞","💓","💗","💖","💘","💝","💟","♥️","💌","💋","🫂","👼","💐","🌹","🌷","🌸","💫","⭐","🌟","✨","💥","🔥","🎉","🎊","🎁","🎈"] },
  { name: "Animals", icon: "🐶", emojis: ["🐶","🐱","🐭","🐹","🐰","🦊","🐻","🐼","🐨","🐯","🦁","🐮","🐷","🐸","🐵","🙈","🙉","🙊","🐔","🐧","🐦","🐤","🦆","🦅","🦉","🦇","🐺","🐗","🐴","🦄","🐝","🐛","🦋","🐌","🐞","🐢","🐍","🐙","🦑","🦀","🐬","🐳","🐟","🦈","🐊","🐘","🦒","🦓","🐄","🐑","🐕","🐈","🕊️","🦕"] },
  { name: "Food", icon: "🍎", emojis: ["🍎","🍐","🍊","🍋","🍌","🍉","🍇","🍓","🫐","🍈","🍒","🍑","🥭","🍍","🥥","🥝","🍅","🥑","🍆","🥔","🥕","🌽","🌶️","🥒","🥬","🥦","🧄","🧅","🍄","🥜","🌰","🍞","🥐","🥖","🥯","🧀","🥚","🍳","🥞","🧇","🥓","🍔","🍟","🍕","🌭","🥪","🌮","🌯","🥗","🍝","🍜","🍲","🍣","🍱","🍙","🍚","🍛","🍤","🍦","🍩","🍪","🎂","🍰","🧁","🍫","🍬","🍭","🍯","🍺","🍻","🥂","🍷","🥃","🍸","☕","🍵","🧋","🥤","🧃","🍶"] },
  { name: "Activity", icon: "⚽", emojis: ["⚽","🏀","🏈","⚾","🥎","🎾","🏐","🏉","🥏","🎱","🪀","🏓","🏸","🏒","🏑","🥍","🏏","🥅","⛳","🪁","🏹","🎣","🤿","🥊","🥋","🎽","🛹","🛼","🛷","⛸️","🥌","🎿","⛷️","🏂","🏋️","🤸","🤺","🤾","🏌️","🏇","🧘","🏃","🚴","🚵","🎮","🕹️","🎲","🧩","🎯","🎳","🎪","🎨","🎬","🎤","🎧","🎼","🎹","🥁","🎸","🎺","🎻","🪕"] },
  { name: "Travel", icon: "✈️", emojis: ["🚗","🚕","🚙","🚌","🚎","🏎️","🚓","🚑","🚒","🚐","🛻","🚚","🚛","🚜","🦯","🦽","🛵","🏍️","🛺","🚲","🛴","🚨","🚔","🚍","🚞","🚝","🚄","🚅","🚈","🚂","🚆","🚇","🚊","🚉","✈️","🛫","🛬","🛩️","💺","🚁","🚟","🚠","🛰️","🚀","🛸","🛶","⛵","🚤","🛥️","🛳️","⛴️","🚢","⚓","🗺️","🗿","🗽","🗼","🏰","🏯","🎡","🎢","🎠","⛲","⛱️","🏖️","🏝️","🏜️","🌋","⛰️","🏔️","🗻","🏕️","⛺","🏠","🏡","🏢","🏥","🏦","🏨","🏫","🌆","🌇","🌃","🌉","🌌"] },
  { name: "Objects", icon: "💡", emojis: ["⌚","📱","💻","⌨️","🖥️","🖨️","🖱️","💽","💾","💿","📷","📸","📹","🎥","📞","☎️","📟","📠","📺","📻","🧭","⏰","⏲️","⏱️","🕰️","⌛","⏳","📡","🔋","🔌","💡","🔦","🕯️","🧯","🛢️","💸","💵","💴","💶","💷","🪙","💰","💳","💎","⚖️","🪜","🧰","🔧","🔨","⚒️","🛠️","⛏️","🔩","⚙️","🧱","⛓️","🧲","💣","🧨","🔪","🗡️","🛡️","🚬","⚰️","🔮","📿","🧿","💈","⚗️","🔭","🔬","🕳️","💊","💉","🩸","🩹","🩺","🌡️","🧹","🧺","🧻","🚽","🚿","🛁","🧼","🪒","🧴","🔑","🗝️","🚪","🪑","🛋️","🛏️","🧸","🖼️","🛍️","🎀","📦","📫","📮","✏️","✒️","🖋️","🖊️","🖌️","🖍️","📝","📄","📃","📑","📊","📈","📉","📆","📅","📇","🗃️","🗄️","📋","📁","📂","🗂️","🗞️","📰","📓","📔","📒","📕","📗","📘","📙","📚","📖","🔖","🔗","📎","🖇️","📐","📏","🧮","📌","📍","✂️","🔍","🔎","🔐","🔒","🔓"] },
  { name: "Symbols", icon: "✅", emojis: ["✅","❌","❎","✔️","☑️","🔘","🔴","🟠","🟡","🟢","🔵","🟣","⚫","⚪","🟤","🔺","🔻","🔸","🔹","🔶","🔷","🔳","🔲","▪️","▫️","◼️","◻️","⬛","⬜","🟥","🟧","🟨","🟩","🟦","🟪","⭕","🛑","⛔","🚫","💯","💢","💬","👁️‍🗨️","🗨️","🗯️","💭","💤","♻️","⚠️","🚸","☢️","☣️","⬆️","↗️","➡️","↘️","⬇️","↙️","⬅️","↖️","↕️","↔️","↩️","↪️","🔃","🔄","🔙","🔚","🔛","🔜","🔝","🎵","🎶","➕","➖","➗","✖️","♾️","‼️","⁉️","❓","❔","❕","❗","〰️","🔞","🔅","🔆","🆗","🆕","🆒","🆓","🆙","🔤","🔡","🔠","🈁","🚻","🚹","🚺","🚼","🅿️","♿","🈳","🈵","🕐","🕑","🕒","🕓"] },
];

const QUICK_STICKERS = ["👍", "❤️", "😂", "🎉", "👋", "✨", "🤝", "😮", "🔥", "✅"];

/* -------------------------- safe storage wrappers ------------------------- */

function safeStorageGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function safeStorageSet(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* ignore */ }
}
function safeStorageRemove(key: string): void {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}
function safeSessionGet(key: string): string | null {
  try { return sessionStorage.getItem(key); } catch { return null; }
}
function safeSessionSet(key: string, value: string): void {
  try { sessionStorage.setItem(key, value); } catch { /* ignore */ }
}
function safeSessionRemove(key: string): void {
  try { sessionStorage.removeItem(key); } catch { /* ignore */ }
}

/* -------------------------------- utilities ------------------------------- */

const emptyData = (): LocalData => ({
  version: 1,
  accounts: [],
  friends: {},
  messages: {},
  groups: {},
  receipts: {},
  presence: {},
  groupDeletions: {},
  outbox: [],
  tombstones: [],
  openChat: {},
});

function uid() {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function makeProfile(nickname: string, bio: string, avatarImage?: string | null): Profile {
  const id = uid();
  const colorIndex = nickname.split("").reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return {
    id,
    peerId: `chsyp-user-${id}`,
    nickname,
    bio,
    color: COLORS[colorIndex % COLORS.length],
    createdAt: Date.now(),
    avatarImage: avatarImage || undefined,
  };
}

function threadLimit(isGroup: boolean, memberCount: number) {
  return isGroup ? Math.max(GROUP_PER_MEMBER, memberCount * GROUP_PER_MEMBER) : DIRECT_LIMIT;
}

function pruneThread(messages: ChatMessage[], limit: number) {
  const cutoff = Date.now() - MONTH;
  return messages
    .filter((message) => message.sentAt >= cutoff)
    .sort((a, b) => a.sentAt - b.sentAt)
    .slice(-limit);
}

function pruneOwnerThreads(draft: LocalData, ownerId: string) {
  const threads = draft.messages[ownerId];
  if (!threads) return;
  const ownerGroups = draft.groups[ownerId] ?? [];
  Object.keys(threads).forEach((chatId) => {
    const group = ownerGroups.find((item) => item.id === chatId);
    threads[chatId] = pruneThread(threads[chatId] ?? [], threadLimit(!!group, group?.members.length ?? 0));
  });
}

function pruneEverything(draft: LocalData) {
  Object.keys(draft.messages).forEach((ownerId) => pruneOwnerThreads(draft, ownerId));
  const cutoff = Date.now() - MONTH;
  Object.keys(draft.groupDeletions ?? {}).forEach((ownerId) => {
    draft.groupDeletions[ownerId] = (draft.groupDeletions[ownerId] ?? [])
      .filter((job) => job.createdAt >= cutoff && job.pendingFor.length > 0);
  });
}

/** Coerces one stored/incoming profile. Returns null when unusable. */
function normalizeProfile(input: unknown): Profile | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const id = safeId(record.id);
  const peerId = safePeerId(record.peerId);
  const nickname = safeString(record.nickname, 15);
  if (!id || !peerId || !nickname) return null;
  return {
    id,
    peerId,
    nickname,
    bio: safeString(record.bio, 200),
    color: safeColor(record.color),
    createdAt: safeTimestamp(record.createdAt),
    avatarImage: safeAvatarUrl(record.avatarImage) ?? undefined,
  };
}

function normalizeFriend(input: unknown): Friend | null {
  const profile = normalizeProfile(input);
  if (!profile) return null;
  const record = input as Record<string, unknown>;
  const relation = record.relation;
  const safeRelation: Friend["relation"] =
    relation === "blocked" || relation === "blockedByThem" ? relation : "active";
  const request = record.deleteRequest;
  let deleteRequest: Friend["deleteRequest"];
  if (request && typeof request === "object") {
    const item = request as Record<string, unknown>;
    const requestId = safeId(item.id);
    const direction = item.direction === "in" || item.direction === "out" ? item.direction : null;
    if (requestId && direction) {
      deleteRequest = {
        id: requestId,
        direction,
        requestedAt: safeTimestamp(item.requestedAt),
      };
    }
  }
  return {
    ...profile,
    addedAt: safeTimestamp(record.addedAt),
    relation: safeRelation,
    deleteRequest,
  };
}

function normalizeMessageRecord(input: unknown, chatId: string): ChatMessage | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const id = safeId(record.id);
  const senderId = safeId(record.senderId);
  if (!id || !senderId) return null;
  const kind = record.kind;
  const safeKind: MessageKind =
    kind === "sticker" || kind === "deletion-log" ? kind : "text";
  const pending = Array.isArray(record.pendingFor)
    ? record.pendingFor.filter((item): item is string => typeof item === "string").slice(0, 500)
    : undefined;
  return {
    id,
    chatId: safeString(record.chatId, 80) || chatId,
    senderId,
    senderName: safeString(record.senderName, 40),
    text: safeString(record.text, 2000),
    kind: safeKind,
    sentAt: safeTimestamp(record.sentAt),
    status: record.status === "queued" ? "queued" : "sent",
    pendingFor: pending,
    replyTo: typeof record.replyTo === "string" ? safeId(record.replyTo) || undefined : undefined,
    replyPreview:
      record.replyPreview && typeof record.replyPreview === "object"
        ? (() => {
            const preview = record.replyPreview as Record<string, unknown>;
            const senderName = safeString(preview.senderName, 40);
            const text = safeString(preview.text, 200);
            return senderName || text ? { senderName, text } : undefined;
          })()
        : undefined,
  };
}

function normalizeGroup(input: unknown): Group | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const id = safeId(record.id);
  const creatorId = safeId(record.creatorId);
  if (!id || !creatorId) return null;
  const members = Array.isArray(record.members)
    ? record.members
        .map((member) => normalizeProfile(member))
        .filter((member): member is Profile => !!member)
        .slice(0, 500)
    : [];
  return {
    id,
    name: safeString(record.name, 80) || "Group",
    creatorId,
    members,
    createdAt: safeTimestamp(record.createdAt),
  };
}

function normalizeGroupDeletion(input: unknown): GroupDeletionJob | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const id = safeId(record.id);
  const groupId = safeId(record.groupId);
  const senderId = safeId(record.senderId);
  if (!id || !groupId || !senderId) return null;
  const entries = Array.isArray(record.entries)
    ? record.entries
        .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object")
        .map((entry) => ({ id: safeId(entry.id), sentAt: safeTimestamp(entry.sentAt) }))
        .filter((entry) => !!entry.id)
    : [];
  const pendingFor = Array.isArray(record.pendingFor)
    ? record.pendingFor.filter((item): item is string => typeof item === "string")
    : [];
  return {
    id,
    groupId,
    senderId,
    senderName: safeString(record.senderName, 40),
    entries,
    pendingFor,
    createdAt: safeTimestamp(record.createdAt),
  };
}

/**
 * Coerces any stored or imported blob into a valid LocalData.
 *
 * Every field is validated: this function is the only barrier between
 * attacker-controlled JSON (an imported backup, a received transfer) and the
 * React render tree, so it must never pass a value through untouched.
 */
function normalizeData(input: unknown): LocalData {
  const parsed = input as Partial<LocalData> | null;
  if (!parsed || !Array.isArray(parsed.accounts)) return emptyData();

  const accounts = parsed.accounts
    .map((account) => normalizeProfile(account))
    .filter((account): account is Profile => !!account)
    .slice(0, 5);
  const next: LocalData = {
    ...emptyData(),
    version: 1,
    accounts,
    friends: {},
    messages: {},
    groups: {},
    receipts: {},
    presence: {},
    groupDeletions: {},
    outbox: [],
    tombstones: [],
    openChat: {},
    square: {},
  };

  const recordOf = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

  Object.entries(recordOf(parsed.friends)).forEach(([ownerId, list]) => {
    if (!safeId(ownerId) || !Array.isArray(list)) return;
    next.friends[ownerId] = list
      .map((friend) => normalizeFriend(friend))
      .filter((friend): friend is Friend => !!friend);
  });

  Object.entries(recordOf(parsed.messages)).forEach(([ownerId, threads]) => {
    if (!safeId(ownerId)) return;
    const out: Record<string, ChatMessage[]> = {};
    Object.entries(recordOf(threads)).forEach(([chatId, list]) => {
      if (!safeId(chatId) || !Array.isArray(list)) return;
      out[chatId] = list
        .map((message) => normalizeMessageRecord(message, chatId))
        .filter((message): message is ChatMessage => !!message);
    });
    next.messages[ownerId] = out;
  });

  Object.entries(recordOf(parsed.groups)).forEach(([ownerId, list]) => {
    if (!safeId(ownerId) || !Array.isArray(list)) return;
    next.groups[ownerId] = list
      .map((group) => normalizeGroup(group))
      .filter((group): group is Group => !!group);
  });

  Object.entries(recordOf(parsed.receipts)).forEach(([ownerId, entries]) => {
    if (!safeId(ownerId)) return;
    const out: Record<string, number> = {};
    Object.entries(recordOf(entries)).forEach(([friendId, at]) => {
      if (safeId(friendId)) out[friendId] = safeTimestamp(at);
    });
    next.receipts[ownerId] = out;
  });

  Object.entries(recordOf(parsed.presence)).forEach(([ownerId, entries]) => {
    if (!safeId(ownerId)) return;
    const out: Record<string, number> = {};
    Object.entries(recordOf(entries)).forEach(([friendId, at]) => {
      if (safeId(friendId)) out[friendId] = safeTimestamp(at);
    });
    next.presence[ownerId] = out;
  });

  Object.entries(recordOf(parsed.groupDeletions)).forEach(([ownerId, list]) => {
    if (!safeId(ownerId) || !Array.isArray(list)) return;
    next.groupDeletions[ownerId] = list
      .map((job) => normalizeGroupDeletion(job))
      .filter((job): job is GroupDeletionJob => !!job);
  });

  if (Array.isArray(parsed.outbox)) {
    next.outbox = parsed.outbox
      .filter((item): item is OutboxItem => !!item && typeof item === "object")
      .map((item) => ({
        id: safeId((item as OutboxItem).id),
        ownerId: safeId((item as OutboxItem).ownerId),
        toId: safeId((item as OutboxItem).toId),
        toPeerId: safePeerId((item as OutboxItem).toPeerId),
        action: (item as OutboxItem).action,
        payload: (item as OutboxItem).payload,
      }))
      .filter((item) => item.id && item.ownerId && item.toId && item.toPeerId)
      .slice(-OUTBOX_LIMIT);
  }

  if (Array.isArray(parsed.tombstones)) {
    next.tombstones = parsed.tombstones
      .filter((item): item is Tombstone => !!item && typeof item === "object")
      .map((item) => ({
        accountId: safeId(item.accountId),
        peerId: safePeerId(item.peerId),
        targets: Array.isArray(item.targets)
          ? item.targets
              .map((target) => ({ id: safeId(target?.id), peerId: safePeerId(target?.peerId) }))
              .filter((target) => !!target.id && !!target.peerId)
          : [],
      }))
      .filter((item) => item.accountId && item.peerId && item.targets.length > 0);
  }

  Object.entries(recordOf(parsed.openChat)).forEach(([ownerId, state]) => {
    if (!safeId(ownerId)) return;
    next.openChat![ownerId] = normalizeOpenChatState(state);
  });

  Object.entries(recordOf(parsed.square)).forEach(([ownerId, state]) => {
    if (!safeId(ownerId)) return;
    next.square![ownerId] = normalizeSquareState(state);
  });

  pruneEverything(next);
  return next;
}

/**
 * Coerces the stored square record.
 *
 * Posts from an older build are explicitly dropped: the square is memory-only,
 * so whatever a previous version left in localStorage must not reappear.
 */
function normalizeSquareState(input: unknown): SquareState {
  const record =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const rawHandle =
    record.handle && typeof record.handle === "object"
      ? (record.handle as Record<string, unknown>)
      : null;
  const handle =
    rawHandle && typeof rawHandle.nickname === "string" && isValidNickname(rawHandle.nickname)
      ? {
          nickname: rawHandle.nickname,
          tag: String(rawHandle.tag ?? "").replace(/\D/g, "").slice(0, 4) || "0000",
        }
      : undefined;
  return {
    handle,
    lastReadAt: typeof record.lastReadAt === "number" ? safeTimestamp(record.lastReadAt) : 0,
  };
}

function loadData(): LocalData {
  try {
    return normalizeData(JSON.parse(safeStorageGet(STORAGE_KEY) || "null"));
  } catch {
    return emptyData();
  }
}

function loadDrafts(): Drafts {
  try {
    return JSON.parse(safeStorageGet(DRAFTS_KEY) || "{}") as Drafts;
  } catch {
    return {};
  }
}

function loadRead(): ReadState {
  try {
    return JSON.parse(safeStorageGet(READ_KEY) || "{}") as ReadState;
  } catch {
    return {};
  }
}

function loadTheme(): Theme {
  const stored = safeStorageGet(THEME_KEY);
  return stored === "dark" || stored === "light" || stored === "system" ? stored : "system";
}

function applyTheme(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

function loadLinksEnabled(): boolean {
  const stored = safeStorageGet(LINKS_KEY);
  return stored === null ? true : stored === "1";
}

function loadLongMessages(): boolean {
  return safeStorageGet(LONG_MSG_KEY) === "1";
}

function loadShowFriendIcons(): boolean {
  const stored = safeStorageGet(SHOW_ICONS_KEY);
  return stored === null ? true : stored === "1";
}

type TextPart = { kind: "text"; value: string } | { kind: "link"; href: string; label: string };

function linkifyText(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let lastIndex = 0;
  URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_RE.exec(text))) {
    let raw = match[0];
    let end = match.index + raw.length;
    const trimmed = raw.match(TRAILING_PUNCTUATION_RE);
    if (trimmed) {
      raw = raw.slice(0, raw.length - trimmed[0].length);
      end -= trimmed[0].length;
    }
    if (!raw) continue;
    if (match.index > lastIndex) parts.push({ kind: "text", value: text.slice(lastIndex, match.index) });
    const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    parts.push({ kind: "link", href, label: raw });
    lastIndex = end;
  }
  if (lastIndex < text.length) parts.push({ kind: "text", value: text.slice(lastIndex) });
  return parts.length ? parts : [{ kind: "text", value: text }];
}

function copyText(text: string): Promise<boolean> {
  try {
    const result = navigator.clipboard?.writeText(text);
    if (result && typeof result.then === "function") return result.then(() => true).catch(() => false);
  } catch {
    /* fallback */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return Promise.resolve(ok);
  } catch {
    return Promise.resolve(false);
  }
}

function formatTime(timestamp: number) {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(timestamp);
}

function formatListTime(timestamp: number) {
  const date = new Date(timestamp);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return formatTime(timestamp);
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(timestamp);
}

function formatDateDivider(timestamp: number) {
  const date = new Date(timestamp);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Today";
  return new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(timestamp);
}

function formatLastSeen(timestamp: number) {
  if (!timestamp) return "never";
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return tGlobal("time.minutesShort", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return tGlobal("time.hoursShort", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 30) return tGlobal("time.daysShort", { count: days });
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(timestamp);
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/**
 * Crops an uploaded image to a 1:1 square on HTML5 canvas and reduces quality/dimension
 * iteratively until strictly within the 20 KB (20,480 bytes) limit.
 */
function processAvatarFile(file: File): Promise<{ dataUrl: string; bytes: number }> {
  return new Promise((resolve, reject) => {
    const type = (file.type || "").toLowerCase();
    if (!["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(type)) {
      reject(new Error(tGlobal("validation.imageType")));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(tGlobal("validation.readFailed")));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error(tGlobal("validation.decodeFailed")));
      img.onload = () => {
        const minDim = Math.min(img.width, img.height);
        const sx = (img.width - minDim) / 2;
        const sy = (img.height - minDim) / 2;
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error(tGlobal("validation.canvas")));
          return;
        }

        const MAX_BYTES = 20 * 1024; // 20 KB = 20,480 bytes
        let size = Math.min(160, minDim);
        let quality = 0.88;

        const render = (s: number, q: number) => {
          canvas.width = s;
          canvas.height = s;
          ctx.clearRect(0, 0, s, s);
          ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, s, s);
          return canvas.toDataURL("image/jpeg", q);
        };

        let result = render(size, quality);
        let approxBytes = Math.round((result.length - 22) * 0.75);

        while (approxBytes > MAX_BYTES && quality > 0.25) {
          quality -= 0.08;
          result = render(size, quality);
          approxBytes = Math.round((result.length - 22) * 0.75);
        }

        while (approxBytes > MAX_BYTES && size > 48) {
          size -= 16;
          quality = 0.7;
          result = render(size, quality);
          approxBytes = Math.round((result.length - 22) * 0.75);
        }

        resolve({ dataUrl: result, bytes: approxBytes });
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

/* ------------------------------- primitives ------------------------------- */

/** The quoted parent of a reply; one component so every chat quotes alike. */
function ReplyQuote({
  parent,
  preview,
}: {
  parent?: QuotableMessage | null;
  preview?: ReplyPreview | null;
}) {
  const t = useT();
  const quote = replyPreview(parent, preview ?? undefined, t("messages.deletedParent"));
  return (
    <span className="reply-quote">
      <CornerDownRight size={11} />
      <span className="reply-quote-body">
        {quote.senderName && <strong>{quote.senderName}</strong>}
        <span>{quote.text}</span>
      </span>
    </span>
  );
}

function MessageText({ text, linksEnabled }: { text: string; linksEnabled: boolean }) {
  const t = useT();
  if (!linksEnabled) return <span>{text}</span>;
  const parts = linkifyText(text);
  if (parts.length === 1 && parts[0].kind === "text") return <span>{text}</span>;
  return (
    <span>
      {parts.map((part, index) =>
        part.kind === "link" ? (
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            referrerPolicy="no-referrer"
            className="message-link"
            title={t("messages.linkTitle", { href: part.href })}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {part.label}
          </a>
        ) : (
          <span key={index}>{part.value}</span>
        )
      )}
    </span>
  );
}

function Avatar({
  profile,
  customImage,
  size = "md",
  preventSave = false,
}: {
  profile: Pick<Profile, "nickname" | "color">;
  customImage?: string | null;
  size?: "sm" | "md" | "lg" | "xl";
  preventSave?: boolean;
}) {

  if (customImage) {
    return (
      <div
        className={`avatar avatar-${size} avatar-img`}
        style={{
          backgroundImage: `url(${customImage})`,
          backgroundColor: profile.color,
        }}
        aria-label={`${profile.nickname} icon`}
        onContextMenu={preventSave ? (e) => e.preventDefault() : undefined}
        draggable={false}
      />
    );
  }
  return (
    <div
      className={`avatar avatar-${size}`}
      style={{ backgroundColor: profile.color }}
      aria-label={`${profile.nickname} icon`}
    >
      {profile.nickname.charAt(0) || "?"}
    </div>
  );
}

function BrandMark({ compact = false }: { compact?: boolean }) {
  const t = useT();
  return (
    <div className="brand-lockup" aria-label={t("app.name")}>
      <span className="brand-mark"><MessageCircle size={compact ? 17 : 20} strokeWidth={2.5} /></span>
      <span className={compact ? "brand-name compact" : "brand-name"}>{t("app.name")}</span>
    </div>
  );
}

// Modal / ModalHeader live in their own module so new dialogs can share the
// focus trap and unique title ids. Re-exported here for existing call sites.
function ProfileFields({
  nickname,
  bio,
  onNickname,
  onBio,
  existingNames = [],
}: {
  nickname: string;
  bio: string;
  onNickname: (value: string) => void;
  onBio: (value: string) => void;
  existingNames?: string[];
}) {
  const t = useT();
  const normalizedNames = existingNames.map((name) => name.toLowerCase());
  const invalidName = nickname.length > 0 && !NAME_RE.test(nickname);
  const duplicate = normalizedNames.includes(nickname.toLowerCase());
  return (
    <div className="form-stack">
      <label className="field-label" htmlFor="nickname">{t("field.nickname")}</label>
      <div className={`field-shell ${invalidName || duplicate ? "invalid" : ""}`}>
        <input
          id="nickname"
          value={nickname}
          onChange={(event) => onNickname(event.target.value.slice(0, 15))}
          placeholder={t("field.nicknamePlaceholder")}
          autoComplete="off"
          spellCheck={false}
        />
        <span>{nickname.length}/15</span>
      </div>
      <p className="field-hint">
        {duplicate ? t("field.nicknameDuplicate") : t("field.nicknameHint")}
      </p>

      <label className="field-label" htmlFor="bio">{t("field.profile")}</label>
      <div className="field-shell textarea-shell">
        <textarea
          id="bio"
          value={bio}
          onChange={(event) => onBio(event.target.value.slice(0, 100))}
          placeholder={t("field.profilePlaceholder")}
          rows={4}
        />
        <span>{bio.length}/100</span>
      </div>
    </div>
  );
}

/* ------------------------------- onboarding ------------------------------- */

function Onboarding({
  onCreate,
  theme,
  onTheme,
  onTransfer,
  termsAccepted,
  onAcceptTerms,
}: {
  onCreate: (profile: Profile) => void;
  theme: Theme;
  onTheme: (theme: Theme) => void;
  onTransfer: () => void;
  termsAccepted: boolean;
  onAcceptTerms: () => void;
}) {
  const t = useT();
  const [step, setStep] = useState<"landing" | "profile" | "safety">("landing");
  const [nickname, setNickname] = useState("");
  const [bio, setBio] = useState("");
  const [age, setAge] = useState(false);
  const [risk, setRisk] = useState(false);
  const [availability, setAvailability] = useState(false);
  const [termsChecked, setTermsChecked] = useState(false);
  const [showTerms, setShowTerms] = useState(false);

  const profileValid = NAME_RE.test(nickname) && bio.length <= 100;
  void termsAccepted;
  const restart = () => {
    setStep("landing");
    setAge(false);
    setRisk(false);
    setAvailability(false);
    setTermsChecked(false);
  };

  return (
    <main className="onboarding-shell">
      <div className="onboarding-grid" aria-hidden="true" />
      <header className="onboarding-header">
        <BrandMark />
        <ThemeSwitch theme={theme} onTheme={onTheme} compact />
      </header>
      <AnimatePresence mode="wait">
        {step === "landing" && (
          <motion.section key="landing" className="landing-composition" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, y: -12 }}>
            <div className="landing-copy">
              <p className="overline"><Radio size={14} /> {t("onboarding.overline")}</p>
              <h1>{t("app.name")}</h1>
              <p className="landing-headline">{t("onboarding.headline")}</p>
              <p className="landing-support">{t("onboarding.support")}</p>
              <div className="landing-features">
                <div><span><LockKeyhole size={14} /></span><p><strong>{t("onboarding.feature1.title")}</strong> {t("onboarding.feature1.body")}</p></div>
                <div><span><Radio size={14} /></span><p><strong>{t("onboarding.feature2.title")}</strong> {t("onboarding.feature2.body")}</p></div>
                <div><span><Database size={14} /></span><p><strong>{t("onboarding.feature3.title")}</strong> {t("onboarding.feature3.body")}</p></div>
              </div>
              <div className="landing-actions">
                <button className="primary-button landing-cta" onClick={() => setStep("profile")}>{t("onboarding.setup")} <ArrowLeft className="arrow-forward" size={18} /></button>
                <button className="secondary-button landing-cta" onClick={onTransfer}><SmartphoneNfc size={16} /> {t("onboarding.transfer")}</button>
              </div>
            </div>
            <div className="signal-visual" aria-label={t("onboarding.illustration")}>
              <motion.div className="signal-orbit orbit-one" animate={{ rotate: 360 }} transition={{ duration: 24, repeat: Infinity, ease: "linear" }} />
              <motion.div className="signal-orbit orbit-two" animate={{ rotate: -360 }} transition={{ duration: 18, repeat: Infinity, ease: "linear" }} />
              <motion.div className="peer-node node-a" animate={{ y: [0, -10, 0] }} transition={{ duration: 4, repeat: Infinity }}><span>A</span></motion.div>
              <motion.div className="peer-node node-b" animate={{ y: [0, 10, 0] }} transition={{ duration: 4, repeat: Infinity, delay: 0.5 }}><span>B</span></motion.div>
              <motion.div className="signal-line" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: 0.5, duration: 1 }} />
              <div className="visual-caption"><LockKeyhole size={15} /> {t("onboarding.encrypted")}</div>
            </div>
          </motion.section>
        )}

        {step === "profile" && (
          <motion.section key="profile" className="setup-stage" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }}>
            <button className="text-button back-button" onClick={() => setStep("landing")}><ArrowLeft size={16} /> {t("common.back")}</button>
            <div className="step-indicator"><span className="active" /> <span /></div>
            <p className="overline">{t("onboarding.identityOverline")}</p>
            <h1>{t("onboarding.identityTitle")}</h1>
            <p className="setup-support">{t("onboarding.identitySupport")}</p>
            <div className="profile-preview">
              <Avatar profile={{ nickname: nickname || "?", color: COLORS[(nickname.charCodeAt(0) || 0) % COLORS.length] }} size="lg" />
              <div><strong>{nickname || "Your nickname"}</strong><span>{bio || "Your profile will appear here."}</span></div>
            </div>
            <ProfileFields nickname={nickname} bio={bio} onNickname={setNickname} onBio={setBio} />
            <div className="setup-actions">
              <button className="primary-button wide" disabled={!profileValid} onClick={() => setStep("safety")}>{t("common.continue")}</button>
            </div>
          </motion.section>
        )}

        {step === "safety" && (
          <motion.section key="safety" className="setup-stage" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }}>
            <button className="text-button back-button" onClick={() => setStep("profile")}><ArrowLeft size={16} /> {t("common.back")}</button>
            <div className="step-indicator"><span className="active" /> <span className="active" /></div>
            <p className="overline warning"><Shield size={14} /> {t("onboarding.beforeOverline")}</p>
            <h1>{t("onboarding.beforeTitle")}</h1>
            <p className="setup-support">{t("onboarding.beforeSupport")}</p>
            <div className="consent-list">
              <label className={age ? "consent-row checked" : "consent-row"}>
                <input type="checkbox" checked={age} onChange={(event) => setAge(event.target.checked)} />
                <span className="custom-check">{age && <Check size={15} />}</span>
                <span><strong>{t("onboarding.age")}</strong><small>{t("onboarding.ageDetail")}</small></span>
              </label>
              <label className={risk ? "consent-row checked" : "consent-row"}>
                <input type="checkbox" checked={risk} onChange={(event) => setRisk(event.target.checked)} />
                <span className="custom-check">{risk && <Check size={15} />}</span>
                <span><strong>{t("onboarding.risk")}</strong><small>{t("onboarding.riskDetail")}</small></span>
              </label>
              <label className={availability ? "consent-row checked" : "consent-row"}>
                <input type="checkbox" checked={availability} onChange={(event) => setAvailability(event.target.checked)} />
                <span className="custom-check">{availability && <Check size={15} />}</span>
                <span><strong>{t("onboarding.availability")}</strong><small>{t("onboarding.availabilityDetail")}</small></span>
              </label>
            </div>
            <label className={termsChecked ? "consent-row checked" : "consent-row"}>
              <input
                type="checkbox"
                checked={termsChecked}
                onChange={(event) => {
                  setTermsChecked(event.target.checked);
                  if (event.target.checked) onAcceptTerms();
                }}
              />
              <span className="custom-check">{termsChecked && <Check size={15} />}</span>
              <span>
                <strong>{t("onboarding.terms")}</strong>
                <small>{t("onboarding.termsDetail")}</small>
              </span>
            </label>
            {/*
              The Terms must be reachable on first use. The link sits directly
              under the consent it belongs to (it used to be a hard-coded
              English button above the heading, outside the section a reader
              looks at when ticking the box).
            */}
            <button className="text-button terms-link" onClick={() => setShowTerms(true)}>
              <ScrollText size={14} /> {t("terms.readFull")}
            </button>
            <div className="setup-actions two-up consent-actions">
              <button className="secondary-button" onClick={restart}>{t("onboarding.disagree")}</button>
              <button
                className="primary-button"
                disabled={!age || !risk || !availability || !termsChecked}
                onClick={() => onCreate(makeProfile(nickname, bio))}
              >
                {t("onboarding.agree")}
              </button>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showTerms && <TermsDialog mode="review" onAccept={onAcceptTerms} onClose={() => setShowTerms(false)} />}
      </AnimatePresence>
      <footer className="onboarding-footer">{[t("label.localOnly"), t("onboarding.iframe")].join(" · ")}</footer>
    </main>
  );
}

/* --------------------------------- dialogs -------------------------------- */

function ToggleRow({
  icon,
  title,
  description,
  checked,
  onChange,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {

  return (
    <label className="toggle-row">
      <span className="toggle-icon">{icon}</span>
      <span className="toggle-copy"><strong>{title}</strong><small>{description}</small></span>
      <span className={checked ? "toggle-switch on" : "toggle-switch"} role="switch" aria-checked={checked}>
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
        <span className="toggle-knob" />
      </span>
    </label>
  );
}

function ThemeSwitch({ theme, onTheme, compact = false }: { theme: Theme; onTheme: (theme: Theme) => void; compact?: boolean }) {
  const t = useT();
  const options: { value: Theme; icon: React.ReactNode; label: string }[] = [
    { value: "light", icon: <Sun size={14} />, label: "Standard" },
    { value: "dark", icon: <Moon size={14} />, label: "Dark" },
    { value: "system", icon: <Monitor size={14} />, label: "Auto" },
  ];
  return (
    <div className={compact ? "theme-switch compact" : "theme-switch"} role="group" aria-label={t("theme.groupLabel")}>
      {options.map((option) => (
        <button
          key={option.value}
          className={theme === option.value ? "active" : ""}
          onClick={() => onTheme(option.value)}
          title={option.label}
          aria-pressed={theme === option.value}
        >
          {option.icon}{!compact && <span>{option.label}</span>}
        </button>
      ))}
    </div>
  );
}

function AddFriendDialog({
  onClose,
  inviteCode,
  inviteStatus,
  onGenerate,
  onJoin,
  onCopy,
}: {
  onClose: () => void;
  inviteCode: string;
  inviteStatus: string;
  onGenerate: () => void;
  onJoin: (code: string) => void;
  onCopy: (text: string, label: string) => void;
}) {
  const t = useT();
  const [mode, setMode] = useState<"share" | "join">("share");
  const [code, setCode] = useState("");
  useEffect(() => {
    if (mode === "share" && !inviteCode) onGenerate();
  }, [mode, inviteCode, onGenerate]);
  const shareText = inviteCode ? t("add.shareText", { code: inviteCode }) : "";
  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="modal-title">
      <ModalHeader title={t("identity.addFriend")} subtitle={t("add.subtitle")} onClose={onClose} />
      <div className="segmented-control">
        <button className={mode === "share" ? "active" : ""} onClick={() => setMode("share")}>{t("add.shareTab")}</button>
        <button className={mode === "join" ? "active" : ""} onClick={() => setMode("join")}>{t("add.joinTab")}</button>
      </div>
      {mode === "share" ? (
        <div className="invite-content">
          <p className="small-label">{t("add.temporary")}</p>
          <div className="invite-code">
            {inviteCode || "·".repeat(FRIEND_CODE_LENGTH)}
            <button className="icon-button" disabled={!inviteCode} onClick={() => onCopy(inviteCode, t("toast.codeCopied"))} aria-label={t("common.copyCode")}><Copy size={18} /></button>
          </div>
          <p className="invite-status"><span className={inviteCode ? "pulse-dot" : ""} />{inviteStatus || t("add.opening")}</p>
          {inviteCode && (
            <div className="share-actions">
              <button className="secondary-button small" onClick={() => onCopy(shareText, t("toast.invitationCopied"))}><Copy size={14} /> {t("add.copyShare")}</button>
            </div>
          )}
        </div>
      ) : (
        <form className="invite-content" onSubmit={(event) => { event.preventDefault(); onJoin(code); }}>
          <label className="small-label" htmlFor="invite-code">{t("add.codeLabel")}</label>
          <input
            id="invite-code"
            className="code-input"
            value={code}
            onChange={(event) => setCode(normalizeCode(event.target.value, "friend"))}
            placeholder={t("field.codePlaceholder")}
            inputMode="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={FRIEND_CODE_LENGTH}
            autoFocus
          />
          <button
            className="primary-button wide"
            disabled={!isValidCode(code, "friend")}
          >
            {t("add.connect")}
          </button>
          {inviteStatus && <p className="invite-status centered">{inviteStatus}</p>}
        </form>
      )}
      <div className="technical-note"><Info size={16} /><p>{t("add.technical")}</p></div>
    </Modal>
  );
}

function CreateAccountDialog({ accounts, onClose, onCreate }: { accounts: Profile[]; onClose: () => void; onCreate: (profile: Profile) => void }) {
  const t = useT();
  const [nickname, setNickname] = useState("");
  const [bio, setBio] = useState("");
  const [accepted, setAccepted] = useState(false);
  const unique = !accounts.some((account) => account.nickname.toLowerCase() === nickname.toLowerCase());
  const valid = NAME_RE.test(nickname) && unique && bio.length <= 100 && accepted;
  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="modal-title">
      <ModalHeader title={t("identity.createTitle")} subtitle={t("identity.count", { count: accounts.length })} onClose={onClose} />
      <ProfileFields nickname={nickname} bio={bio} onNickname={setNickname} onBio={setBio} existingNames={accounts.map((account) => account.nickname)} />
      <label className="mini-consent"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} /> <span>{t("identity.consent")}</span></label>
      <button className="primary-button wide" disabled={!valid} onClick={() => onCreate(makeProfile(nickname, bio))}>{t("identity.create")}</button>
    </Modal>
  );
}

function EditProfileDialog({
  account,
  accounts,
  onClose,
  onSave,
}: {
  account: Profile;
  accounts: Profile[];
  onClose: () => void;
  onSave: (nickname: string, bio: string, avatarImage: string | null) => void;
}) {
  const t = useT();
  const [nickname, setNickname] = useState(account.nickname);
  const [bio, setBio] = useState(account.bio);
  const [avatarImage, setAvatarImage] = useState<string | null>(account.avatarImage ?? null);
  const [pendingImage, setPendingImage] = useState<{ dataUrl: string; bytes: number } | null>(null);
  const [consentAgreed, setConsentAgreed] = useState(false);
  const [imageError, setImageError] = useState("");
  const [processing, setProcessing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const otherNames = accounts.filter((item) => item.id !== account.id).map((item) => item.nickname);
  const unique = !otherNames.some((name) => name.toLowerCase() === nickname.toLowerCase());
  const valid = NAME_RE.test(nickname) && unique && bio.length <= 100;

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setImageError("");
    setProcessing(true);
    try {
      const result = await processAvatarFile(file);
      setPendingImage(result);
      setConsentAgreed(false);
    } catch (err: unknown) {
      setImageError(err instanceof Error ? err.message : t("validation.processFailed"));
    } finally {
      setProcessing(false);
      event.target.value = "";
    }
  };

  const applyPendingImage = () => {
    if (!pendingImage || !consentAgreed) return;
    setAvatarImage(pendingImage.dataUrl);
    setPendingImage(null);
    setConsentAgreed(false);
  };

  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="modal-title">
      <ModalHeader title={t("identity.editTitle")} subtitle={t("identity.editSubtitle")} onClose={onClose} />
      
      <div className="avatar-edit-card">
        <div className="avatar-preview-row">
          <Avatar
            profile={{ nickname: nickname || "?", color: account.color }}
            customImage={pendingImage ? pendingImage.dataUrl : avatarImage}
            size="lg"
          />
          <div className="avatar-preview-text">
            <strong>{t("identity.icon")}</strong>
            <small>
              {pendingImage
                ? t("identity.preview", { size: formatBytes(pendingImage.bytes) })
                : avatarImage
                  ? t("identity.iconActive")
                  : t("identity.iconDefault")}
            </small>
          </div>
        </div>

        {pendingImage ? (
          <div className="avatar-consent-box">
            <label className="avatar-consent-check">
              <input
                type="checkbox"
                checked={consentAgreed}
                onChange={(e) => setConsentAgreed(e.target.checked)}
              />
              <span>
                <strong>{t("identity.iconAgreement")}</strong> {t("identity.iconAgreementBody")}
              </span>
            </label>
            <div className="avatar-edit-actions">
              <button
                type="button"
                className="primary-button small"
                disabled={!consentAgreed}
                onClick={applyPendingImage}
              >
                {t("identity.iconApply")}
              </button>
              <button
                type="button"
                className="secondary-button small"
                onClick={() => { setPendingImage(null); setConsentAgreed(false); }}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="avatar-edit-actions">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={handleFile}
            />
            <button
              type="button"
              className="secondary-button small"
              disabled={processing}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImageIcon size={14} /> {avatarImage ? t("identity.iconChange") : t("identity.iconUpload")}
            </button>
            {avatarImage && (
              <button
                type="button"
                className="secondary-button small danger-text"
                onClick={() => setAvatarImage(null)}
              >
                <Trash2 size={14} /> {t("identity.iconRemove")}
              </button>
            )}
          </div>
        )}
        {imageError && <p className="field-hint danger-text">{imageError}</p>}
      </div>

      <ProfileFields nickname={nickname} bio={bio} onNickname={setNickname} onBio={setBio} existingNames={otherNames} />
      <button
        className="primary-button wide"
        disabled={!valid || pendingImage !== null}
        onClick={() => onSave(nickname, bio, avatarImage)}
      >
        {t("identity.save")}
      </button>
    </Modal>
  );
}

function GroupDialog({ active, friends, onClose, onCreate }: { active: Profile; friends: Friend[]; onClose: () => void; onCreate: (name: string, ids: string[]) => void }) {
  const t = useT();
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const eligible = friends.filter((friend) => friend.relation === "active");
  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="modal-title">
      <ModalHeader title={t("groups.startTitle")} subtitle={t("groups.startSubtitle")} onClose={onClose} />
      <label className="field-label" htmlFor="group-name">{t("groups.name")}</label>
      <div className="field-shell"><input id="group-name" value={name} onChange={(event) => setName(event.target.value.slice(0, 30))} placeholder={t("groups.namePlaceholder")} /><span>{name.length}/30</span></div>
      <p className="small-label member-label">{t("common.members")}</p>
      <div className="member-picker">
        {eligible.length === 0 && <p className="empty-picker">{t("groups.addFriendsFirst")}</p>}
        {eligible.map((friend) => {
          const checked = selected.includes(friend.id);
          return (
            <button key={friend.id} className={checked ? "member-row selected" : "member-row"} onClick={() => setSelected((current) => checked ? current.filter((id) => id !== friend.id) : [...current, friend.id])}>
              <Avatar profile={friend} size="sm" /><span>{friend.nickname}</span><span className="member-check">{checked && <Check size={15} />}</span>
            </button>
          );
        })}
      </div>
      <button className="primary-button wide" disabled={!name.trim() || selected.length < 2} onClick={() => onCreate(name.trim(), selected)}>Create with {selected.length + 1} members</button>
      <p className="dialog-footnote">
        {t("groups.footnote", { name: active.nickname, perMember: GROUP_PER_MEMBER })}
      </p>
    </Modal>
  );
}

function EmojiPicker({
  onInsert,
  onSendSticker,
  onClose,
}: {
  onInsert: (emoji: string) => void;
  onSendSticker: (emoji: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [category, setCategory] = useState(0);
  const [asSticker, setAsSticker] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      if ((target as HTMLElement)?.closest?.(".composer-icon")) return;
      onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [onClose]);

  return (
    <motion.div
      ref={panelRef}
      className="emoji-picker"
      initial={{ opacity: 0, y: 8, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.97 }}
    >
      <div className="emoji-head">
        <strong>{t("emoji.title")}</strong>
        <label className="sticker-toggle">
          <input type="checkbox" checked={asSticker} onChange={(event) => setAsSticker(event.target.checked)} />
          <span>{t("emoji.sendSticker")}</span>
        </label>
        <button type="button" className="icon-button" onClick={onClose} aria-label={t("emoji.close")}><X size={16} /></button>
      </div>
      <div className="quick-stickers">
        {QUICK_STICKERS.map((sticker) => (
          <button type="button" key={sticker} onClick={() => onSendSticker(sticker)} title={t("emoji.sendNow")}>{sticker}</button>
        ))}
      </div>
      <div className="emoji-tabs">
        {EMOJI_GROUPS.map((group, index) => (
          <button type="button" key={group.name} className={index === category ? "active" : ""} onClick={() => setCategory(index)} title={group.name}>
            {group.icon}
          </button>
        ))}
      </div>
      <div className="emoji-grid">
        {EMOJI_GROUPS[category].emojis.map((emoji) => (
          <button type="button" key={emoji} onClick={() => (asSticker ? onSendSticker(emoji) : onInsert(emoji))}>{emoji}</button>
        ))}
      </div>
    </motion.div>
  );
}

function TransferDialog({
  mode,
  snapshot,
  onClose,
  onReceive,
  onCopy,
  onEraseAfterSend,
}: {
  mode: "send" | "receive";
  snapshot: () => TransferPayload;
  onClose: () => void;
  onReceive: (payload: TransferPayload) => boolean;
  onCopy: (text: string, label: string) => void;
  onEraseAfterSend: () => void;
}) {
  const t = useT();
  const [code, setCode] = useState("");
  const [entry, setEntry] = useState("");
  const [phase, setPhase] = useState<"idle" | "waiting" | "busy" | "done" | "error">(mode === "send" ? "waiting" : "idle");
  const [status, setStatus] = useState(mode === "send" ? t("transfer.opening") : "");
  const [progress, setProgress] = useState(0);
  const peerRef = useRef<Peer | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const cleanup = useCallback(() => {
    try { peerRef.current?.destroy(); } catch { /* ignore */ }
    peerRef.current = null;
  }, []);

  useEffect(() => cleanup, [cleanup]);

  useEffect(() => {
    if (mode !== "send") return;
    let cancelled = false;

    const open = (attempt: number) => {
      if (cancelled || attempt > 4) return;
      const next = makeCode("transfer");
      setCode(next);
      const peer = new Peer(`${TRANSFER_PREFIX}${next}`, { debug: 0 });
      peerRef.current = peer;

      peer.on("open", () => {
        if (cancelled) return;
        setPhase("waiting");
        setStatus(t("transfer.ready"));
      });

      peer.on("connection", (conn) => {
        conn.on("data", (raw) => {
          if (cancelled) return;
          const wire = raw as TransferWire;

          if (wire?.t === "ack") {
            setPhase("done");
            setStatus(t("transfer.done"));
            return;
          }
          if (wire?.t !== "hello") return;

          setPhase("busy");
          setStatus(t("transfer.sending"));
          let text: string;
          try {
            text = JSON.stringify(snapshotRef.current());
          } catch {
            setPhase("error");
            setStatus(t("transfer.readFailed"));
            return;
          }
          const chunks: string[] = [];
          for (let i = 0; i < text.length; i += TRANSFER_CHUNK) chunks.push(text.slice(i, i + TRANSFER_CHUNK));
          conn.send({ t: "begin", total: chunks.length } satisfies TransferWire);
          chunks.forEach((s, i) => conn.send({ t: "chunk", i, s } satisfies TransferWire));
          conn.send({ t: "end" } satisfies TransferWire);
          setProgress(100);
        });
      });

      peer.on("error", (error) => {
        if (cancelled) return;
        if (error.type === "unavailable-id") {
          peer.destroy();
          open(attempt + 1);
        } else {
          setPhase("error");
          setStatus(t("transfer.failedShort"));
        }
      });
    };

    open(0);
    return () => { cancelled = true; };
  }, [mode]);

  const startReceive = () => {
    if (entry.length !== 6) return;
    cleanup();
    setPhase("busy");
    setProgress(0);
    setStatus(t("transfer.looking"));
    const peer = new Peer("", { debug: 0 });
    peerRef.current = peer;
    let expected = 0;
    const parts: string[] = [];

    peer.on("open", () => {
      const conn = peer.connect(`${TRANSFER_PREFIX}${entry}`, { reliable: true, metadata: { kind: "transfer" } });
      const timeout = window.setTimeout(() => {
        if (!conn.open) {
          setPhase("error");
          setStatus(t("transfer.notFound"));
          conn.close();
        }
      }, 12000);

      conn.on("open", () => {
        window.clearTimeout(timeout);
        setStatus(t("transfer.connected"));
        conn.send({ t: "hello" } satisfies TransferWire);
      });

      conn.on("data", (raw) => {
        const wire = raw as TransferWire;
        if (wire?.t === "begin") {
          expected = wire.total;
          parts.length = 0;
          return;
        }
        if (wire?.t === "chunk") {
          parts[wire.i] = wire.s;
          if (expected) setProgress(Math.round((parts.filter(Boolean).length / expected) * 100));
          return;
        }
        if (wire?.t !== "end") return;
        const filled = parts.filter((part) => typeof part === "string").length;
        if (!expected || filled !== expected) {
          setPhase("error");
          setStatus(t("transfer.incomplete"));
          return;
        }
        try {
          const payload = JSON.parse(parts.join("")) as TransferPayload;
          if (payload?.kind !== "chsyp-transfer") throw new Error("shape");
          if (!onReceive(payload)) throw new Error("empty");
          conn.send({ t: "ack" } satisfies TransferWire);
          setPhase("done");
          setStatus(t("transfer.received"));
        } catch {
          setPhase("error");
          setStatus(t("transfer.unreadable"));
        }
      });

      conn.on("error", () => {
        setPhase("error");
        setStatus(t("transfer.failed"));
      });
    });

    peer.on("error", () => {
      setPhase("error");
      setStatus(t("transfer.signalFailed"));
    });
  };

  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="modal-title">
      <ModalHeader
        title={mode === "send" ? t("settings.transfer") : t("transfer.receiveTitle")}
        subtitle={mode === "send"
          ? t("transfer.sendSubtitle")
          : t("transfer.receiveSubtitle")}
        onClose={onClose}
      />

      {mode === "send" ? (
        <div className="invite-content">
          <p className="small-label">{t("transfer.code")}</p>
          <div className="invite-code">
            {code || "·".repeat(TRANSFER_CODE_LENGTH)}
            <button className="icon-button" disabled={!code} onClick={() => onCopy(code, t("toast.codeCopied"))} aria-label={t("common.copyCode")}><Copy size={18} /></button>
          </div>
          <p className="invite-status">
            <span className={phase === "waiting" ? "pulse-dot" : ""} />{status}
          </p>
          {phase === "busy" && <div className="xfer-bar"><span style={{ width: `${progress}%` }} /></div>}
          {phase === "done" && (
            <div className="xfer-done">
              <CheckCircle2 size={16} />
              <p>{t("transfer.doneBody")}</p>
              <button className="danger-button small" onClick={onEraseAfterSend}><Eraser size={14} /> {t("delete.erase")}</button>
            </div>
          )}
        </div>
      ) : (
        <form className="invite-content" onSubmit={(event) => { event.preventDefault(); startReceive(); }}>
          <label className="small-label" htmlFor="xfer-code">{t("transfer.codeLabel")}</label>
          <input
            id="xfer-code"
            className="code-input"
            value={entry}
            onChange={(event) => setEntry(normalizeCode(event.target.value, "transfer"))}
            placeholder={t("field.codePlaceholder")}
            inputMode="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={TRANSFER_CODE_LENGTH}
            autoFocus
            disabled={phase === "busy" || phase === "done"}
          />
          {phase !== "done" && (
            <button
              className="primary-button wide"
              disabled={!isValidCode(entry, "transfer") || phase === "busy"}
            >
              {phase === "busy" ? "Receiving…" : t("transfer.receive")}
            </button>
          )}
          {phase === "busy" && progress > 0 && <div className="xfer-bar"><span style={{ width: `${progress}%` }} /></div>}
          {status && <p className={phase === "error" ? "invite-status centered danger-text" : "invite-status centered"}>{status}</p>}
          {phase === "done" && <button type="button" className="primary-button wide" onClick={onClose}>{t("transfer.start")}</button>}
        </form>
      )}

      <div className="technical-note">
        <Info size={16} />
        <p>{t("transfer.technical")}</p>
      </div>
    </Modal>
  );
}

function SettingsDialog({
  theme,
  onTheme,
  linksEnabled,
  onLinksEnabled,
  showFriendIcons,
  onShowFriendIcons,
  longMessages,
  onLongMessages,
  storageBytes,
  pendingOutbox,
  pendingGroupNotices,
  pendingNotices,
  deliveredNotices,
  noticeState,
  friendCount,
  connectedCount,
  networkState,
  onNotifyNow,
  onClose,
  onExport,
  onImport,
  onTransfer,
  onEraseDevice,
  onShowTerms,
  termsAccepted,
  locale,
  onLocale,
  square,
  onSquareNickname,
}: {
  theme: Theme;
  onTheme: (theme: Theme) => void;
  linksEnabled: boolean;
  onLinksEnabled: (value: boolean) => void;
  showFriendIcons: boolean;
  onShowFriendIcons: (value: boolean) => void;
  longMessages: boolean;
  onLongMessages: (value: boolean) => void;
  storageBytes: number;
  pendingOutbox: number;
  pendingGroupNotices: number;
  pendingNotices: number;
  deliveredNotices: number;
  noticeState: "idle" | "online" | "retrying";
  friendCount: number;
  connectedCount: number;
  networkState: string;
  onNotifyNow: () => void;
  onClose: () => void;
  onExport: () => void;
  onImport: () => void;
  onTransfer: () => void;
  onEraseDevice: () => void;
  onShowTerms: () => void;
  termsAccepted: boolean;
  locale: Locale;
  onLocale: (locale: Locale) => void;
  square: SquareState | undefined;
  onSquareNickname: (nickname: string) => void;
}) {
  const t = useT();
  const [squareNick, setSquareNick] = useState(square?.handle?.nickname ?? "");
  const [squareNotice, setSquareNotice] = useState("");
  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="modal-title">
      <ModalHeader title={t("common.settings")} subtitle={t("settings.subtitle")} onClose={onClose} />
      <p className="small-label">{t("settings.appearance")}</p>
      <ThemeSwitch theme={theme} onTheme={onTheme} />
      <p className="settings-hint">{t("settings.appearanceHint")}</p>

      <p className="small-label section-gap">{t("settings.messagesIcons")}</p>
      <div className="form-stack">
        <ToggleRow
          icon={<ImageIcon size={17} />}
          title={t("settings.showIcons")}
          description={t("settings.showIconsDetail")}
          checked={showFriendIcons}
          onChange={onShowFriendIcons}
        />
        <ToggleRow
          icon={<LinkIcon size={17} />}
          title={t("settings.links")}
          description={t("settings.linksDetail")}
          checked={linksEnabled}
          onChange={onLinksEnabled}
        />
        <ToggleRow
          icon={<Pencil size={17} />}
          title={t("settings.longMessages", { count: MSG_LIMIT_LONG })}
          description={t("settings.longMessagesDetail", { short: MSG_LIMIT_SHORT, long: MSG_LIMIT_LONG })}
          checked={longMessages}
          onChange={onLongMessages}
        />
      </div>

      <p className="small-label section-gap">{t("settings.language")}</p>
      <div className="form-stack">
        <label className="field">
          <span>{t("common.language")}</span>
          <select
            className="text-input"
            value={locale}
            onChange={(event) => onLocale(event.target.value as Locale)}
          >
            {LOCALES.map((code) => (
              <option key={code} value={code}>{LOCALE_LABELS[code]}</option>
            ))}
          </select>
          <small className="field-hint">{t("settings.languageHint")}</small>
        </label>
      </div>

      <p className="small-label section-gap">{t("settings.sharedStorage")}</p>
      <p className="settings-hint">{t("settings.sharedStorageDetail")}</p>
      <div className="form-stack">
        <p className="settings-hint">{t("settings.sharedStorageNickname")}</p>
        <div className="square-nickname-row">
          <input
            className="text-input"
            value={squareNick}
            maxLength={12}
            aria-label={t("settings.sharedStorageNickname")}
            placeholder={square?.handle ? squareHandle(square.handle) : "user1"}
            onChange={(event) => setSquareNick(event.target.value)}
          />
          <button
            className="secondary-button small"
            disabled={!isValidNickname(sanitizeNickname(squareNick))}
            onClick={() => {
              onSquareNickname(sanitizeNickname(squareNick));
              setSquareNotice(t("oc.nicknameSaved"));
            }}
          >
            {t("common.save")}
          </button>
        </div>
        {squareNotice && <p className="field-hint">{squareNotice}</p>}
      </div>

      <p className="small-label section-gap">{t("settings.connection")}</p>
      <div className="diagnostics">
        <div><span className="dot" data-state={networkState} /><strong>{networkState === "online" ? t("network.signallingOnline") : networkState}</strong><small>{t("network.broker")}</small></div>
        <div><Activity size={15} /><strong>{connectedCount} / {friendCount}</strong><small>{t("network.friendsConnected")}</small></div>
        <div><Mail size={15} /><strong>{pendingOutbox + pendingGroupNotices}</strong><small>{t("network.queuedNotices")}</small></div>
      </div>

      {pendingNotices > 0 ? (
        <div className="notice-panel">
          <div className="notice-head">
            <BellRing size={16} />
            <div>
              <strong>{pendingNotices} former friend{pendingNotices === 1 ? "" : "s"} still to notify</strong>
              <small>
                {noticeState === "online"
                  ? t("settings.noticeChecking")
                  : noticeState === "retrying"
                    ? t("settings.noticeRetrying")
                    : t("settings.noticeIdle")}
                {deliveredNotices > 0 ? ` ${t("settings.deliveredSession", { count: deliveredNotices })}` : ""}
              </small>
            </div>
          </div>
          <p className="settings-hint">{t("settings.noticeExplain")}</p>
          <button className="secondary-button wide" onClick={onNotifyNow}><RefreshCw size={15} /> {t("settings.notifyNow")}</button>
        </div>
      ) : (
        <div className="notice-panel clear">
          <CheckCircle2 size={16} />
          <div><strong>{t("settings.noNotices")}</strong><small>{t("settings.noNoticesDetail")}</small></div>
        </div>
      )}

      <p className="small-label section-gap">Local data · {formatBytes(storageBytes)} used</p>
      <div className="action-list">
        <button onClick={onTransfer}><SmartphoneNfc size={18} /><span><strong>{t("settings.transfer")}</strong><small>{t("settings.transferHint")}</small></span></button>
        <button onClick={onExport}><Download size={18} /><span><strong>{t("settings.export")}</strong><small>{t("settings.exportHint")}</small></span></button>
        <button onClick={onImport}><FileUp size={18} /><span><strong>{t("settings.import")}</strong><small>{t("settings.importHint")}</small></span></button>
        <button className="danger-text" onClick={onEraseDevice}><Eraser size={18} /><span><strong>{t("delete.erase")}</strong><small>{t("settings.eraseHint")}</small></span></button>
      </div>

      <p className="small-label section-gap">{t("settings.legal")}</p>
      <div className="action-list compact-actions">
        <button onClick={onShowTerms}>
          <ScrollText size={18} />
          <span>
            <strong>{t("terms.title")}</strong>
            <small>
              Version {TERMS_VERSION} · {termsAccepted ? t("settings.termsAccepted") : t("settings.termsNotAccepted")}
            </small>
          </span>
        </button>
      </div>

      <div className="technical-note"><Info size={16} /><p>Retention: direct chats keep {DIRECT_LIMIT} entries, groups keep members × {GROUP_PER_MEMBER}. Anything older than 30 days is removed automatically. Deletion logs count toward these limits. A friend is only removed unilaterally if a deletion request was submitted and they remained offline for 1 month without connecting.</p></div>
    </Modal>
  );
}

function TimedOutDeletionsDialog({
  timedOutFriends,
  seenAt,
  onClose,
  onFinalize,
}: {
  timedOutFriends: Friend[];
  seenAt: (friendId: string, addedAt: number) => number;
  onClose: () => void;
  onFinalize: (friend: Friend) => void;
}) {
  const t = useT();
  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="modal-title">
      <ModalHeader
        title={t("delete.timedOutTitle")}
        subtitle={t("delete.timedOutSubtitle")}
        onClose={onClose}
      />
      {timedOutFriends.length === 0 ? (
        <p className="modal-copy">{t("delete.timedOutEmpty")}</p>
      ) : (
        <div className="stale-list">
          {timedOutFriends.map((friend) => (
            <div key={friend.id}>
              <Avatar profile={friend} size="sm" />
              <span className="stale-body">
                <strong>{friend.nickname}</strong>
                <small><Clock size={11} /> Request sent {formatLastSeen(friend.deleteRequest?.requestedAt || 0)} · last reached {formatLastSeen(seenAt(friend.id, friend.addedAt))}</small>
              </span>
              <button className="danger-button small" onClick={() => onFinalize(friend)}><Trash2 size={14} /> {t("delete.finalize")}</button>
            </div>
          ))}
        </div>
      )}
      <div className="technical-note"><Info size={16} /><p>{t("delete.timedOutNote")}</p></div>
    </Modal>
  );
}

function GroupInfoDialog({
  group,
  active,
  friends,
  ephemeralAvatars,
  showFriendIcons,
  hasMessages,
  onClose,
  onAdd,
  onDelete,
  onLeave,
  onClearHistory,
  onSelectMessages,
  onExport,
}: {
  group: Group;
  active: Profile;
  friends: Friend[];
  ephemeralAvatars: Record<string, string>;
  showFriendIcons: boolean;
  hasMessages: boolean;
  onClose: () => void;
  onAdd: (ids: string[]) => void;
  onDelete: () => void;
  onLeave: () => void;
  onClearHistory: () => void;
  onSelectMessages: () => void;
  onExport: () => void;
}) {
  const t = useT();
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const isCreator = group.creatorId === active.id;
  const eligible = friends.filter((friend) => friend.relation === "active" && !group.members.some((member) => member.id === friend.id));
  const directLinks = group.members.filter((member) => member.id !== active.id && friends.some((friend) => friend.id === member.id && friend.relation === "active"));
  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="modal-title">
      <ModalHeader title={group.name} subtitle={t("groups.headerCountDynamic", { count: group.members.length, keeps: group.members.length * GROUP_PER_MEMBER })} onClose={onClose} />
      {!adding ? (
        <>
          <div className="group-member-list">
            {group.members.map((member) => {
              const direct = member.id === active.id || friends.some((friend) => friend.id === member.id && friend.relation === "active");
              const memberAvatar = member.id === active.id
                ? active.avatarImage
                : showFriendIcons
                  ? ephemeralAvatars[member.id]
                  : undefined;
              return (
                <div key={member.id}>
                  <Avatar profile={member} customImage={memberAvatar} size="sm" preventSave={member.id !== active.id} />
                  <span>
                    <strong>{member.nickname}</strong>
                    <small>{member.id === group.creatorId ? "Creator" : member.id === active.id ? "You" : direct ? (member.bio || t("groups.directLink")) : t("groups.reachedThroughMembers")}</small>
                  </span>
                  {!direct && member.id !== active.id && <span className="relay-chip" title={t("groups.relayChip")}>{t("groups.relayed")}</span>}
                </div>
              );
            })}
          </div>
          {directLinks.length < group.members.length - 1 && (
            <p className="relay-note"><Radio size={12} /> {group.members.length - 1 - directLinks.length} member{group.members.length - 1 - directLinks.length === 1 ? "" : "s"} are not your friend. Chasy P relays their messages through members you can reach — keep this tab open to help forward theirs.</p>
          )}
          <div className="action-list compact-actions">
            {isCreator && <button disabled={eligible.length === 0} onClick={() => setAdding(true)}><UserPlus size={18} /><span><strong>{t("groups.addMembers")}</strong><small>{t("groups.addMembersHint")}</small></span></button>}
            <button disabled={!hasMessages} onClick={onSelectMessages}><ListChecks size={18} /><span><strong>{t("groups.selectMessages")}</strong><small>{t("groups.deleteChosen")}</small></span></button>
            <button disabled={!hasMessages} onClick={onExport}><Download size={18} /><span><strong>{t("groups.export")}</strong><small>{t("groups.exportHint")}</small></span></button>
            <button disabled={!hasMessages} onClick={onClearHistory}><Eraser size={18} /><span><strong>{t("groups.clearHistory")}</strong><small>{t("groups.clearHistoryHint")}</small></span></button>
            <button onClick={onLeave}><DoorOpen size={18} /><span><strong>{t("groups.leave")}</strong><small>{isCreator ? t("groups.leaveCreatorHint") : t("groups.leaveHint")}</small></span></button>
            {isCreator && <button className="danger-text" onClick={onDelete}><Trash2 size={18} /><span><strong>{t("groups.deleteGroup")}</strong><small>{t("groups.deleteGroupHint")}</small></span></button>}
          </div>
        </>
      ) : (
        <>
          <button className="text-button back-button inline-back" onClick={() => setAdding(false)}><ArrowLeft size={16} /> {t("common.members")}</button>
          <div className="member-picker tall-picker">
            {eligible.map((friend) => {
              const checked = selected.includes(friend.id);
              return <button key={friend.id} className={checked ? "member-row selected" : "member-row"} onClick={() => setSelected((current) => checked ? current.filter((id) => id !== friend.id) : [...current, friend.id])}><Avatar profile={friend} size="sm" /><span>{friend.nickname}</span><span className="member-check">{checked && <Check size={15} />}</span></button>;
            })}
          </div>
          <button className="primary-button wide" disabled={!selected.length} onClick={() => { onAdd(selected); setAdding(false); setSelected([]); }}>Add {selected.length || ""} {selected.length === 1 ? "member" : "members"}</button>
        </>
      )}
    </Modal>
  );
}

/* ----------------------------------- app ---------------------------------- */

function App() {
  const t = useT();
  const { locale, setLocale } = useLocale();
  const [data, setData] = useState<LocalData>(loadData);
  const [drafts, setDrafts] = useState<Drafts>(loadDrafts);
  const [readState, setReadState] = useState<ReadState>(loadRead);
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [linksEnabled, setLinksEnabled] = useState<boolean>(loadLinksEnabled);
  const [showFriendIcons, setShowFriendIcons] = useState<boolean>(loadShowFriendIcons);
  const [longMessages, setLongMessages] = useState<boolean>(loadLongMessages);
  const messageLimit = longMessages ? MSG_LIMIT_LONG : MSG_LIMIT_SHORT;

  const firstAccountId = data.accounts[0]?.id ?? "";
  const [activeId, setActiveId] = useState(() => safeSessionGet(SESSION_KEY) || firstAccountId);
  const [selected, setSelected] = useState<string>("");
  const [mobileChat, setMobileChat] = useState(false);
  const [section, setSection] = useState<"friends" | "groups" | "open" | "square">("friends");
  /**
   * Switch section and, on a narrow screen, move to the pane in one step. The
   * sidebar uses `hidden` only below 760px, where a section with no conversation
   * selected would otherwise leave the pane blank.
   */
  const goToSection = (next: "friends" | "groups" | "open" | "square") => {
    setSection(next);
    // The Plaza has no conversation rows to tap, so on a narrow screen it has to
    // open the pane immediately. The other sections stay list-first.
    setMobileChat(next === "square");
  };
  const [search, setSearch] = useState("");
  // Square hooks live here, above every early return, so the hook order is the
  // same on the onboarding screen (which returns before the shell renders).
  // Long-press / right-click action sheet target and the pending quote.
  const [messageActions, setMessageActions] = useState<ChatMessage | null>(null);
  const [replyDraft, setReplyDraft] = useState<ReplyDraft | null>(null);
  const longPressRef = useRef<{ timer: number; fired: boolean } | null>(null);
  const [modal, setModal] = useState<
    | "add" | "account" | "edit-profile" | "delete-account" | "group" | "group-info"
    | "friend-actions" | "about" | "import" | "settings" | "erase-device"
    | "clear-history" | "purge-request" | "timed-out-deletions"
    | "transfer-send" | "transfer-receive" | null
  >(null);
  const [accountMenu, setAccountMenu] = useState(false);
  const [inviteCode, setInviteCode] = useState("");
  const [inviteStatus, setInviteStatus] = useState("");
  const [networkState, setNetworkState] = useState<"connecting" | "online" | "offline">("connecting");
  const [onlinePeers, setOnlinePeers] = useState<Set<string>>(new Set());
  const [peerHidden, setPeerHidden] = useState<Record<string, boolean>>({});
  // Ephemeral in-memory avatar store: friendId -> dataUrl. NEVER stored in localStorage or backup!
  const [ephemeralAvatars, setEphemeralAvatars] = useState<Record<string, string>>({});
  const [messageText, setMessageText] = useState("");
  const [showEmoji, setShowEmoji] = useState(false);
  const [toast, setToast] = useState("");
  const [incomingDelete, setIncomingDelete] = useState<{ friendId: string; requestId: string } | null>(null);
  const [incomingPurge, setIncomingPurge] = useState<{ friendId: string; requestId: string } | null>(null);
  const [importText, setImportText] = useState("");
  const [selectionMode, setSelectionMode] = useState(false);
  const [checkedMessages, setCheckedMessages] = useState<string[]>([]);
  const [typing, setTyping] = useState<Record<string, { chatId: string; at: number }>>({});
  const [atBottom, setAtBottom] = useState(true);
  const [notifyTick, setNotifyTick] = useState(0);
  const [noticeState, setNoticeState] = useState<"idle" | "online" | "retrying">("idle");
  const [deliveredNotices, setDeliveredNotices] = useState(0);

  /* --------------------------- terms and open chat ------------------------ */
  const [terms, setTerms] = useState<TermsRecord>(loadTerms);
  const [termsReview, setTermsReview] = useState(false);
  // First-run acceptance is gated before an identity (and therefore a record) exists.
  const [onboardingTermsAccepted, setOnboardingTermsAccepted] = useState(false);
  const [ocLobbyOpen, setOcLobbyOpen] = useState(false);
  const [ocActiveRoomId, setOcActiveRoomId] = useState("");
  const [ocSettingsOpen, setOcSettingsOpen] = useState(false);
  const [ocMembersOpen, setOcMembersOpen] = useState(false);
  const [ocRulesOpen, setOcRulesOpen] = useState(false);
  const [ocComposerText, setOcComposerText] = useState("");
  const [ocReplyDraft, setOcReplyDraft] = useState<ReplyDraft | null>(null);
  const [ocHint, setOcHint] = useState("");
  const [ocBusy, setOcBusy] = useState("");
  const ocPeersRef = useRef<Map<string, Peer>>(new Map());
  /**
   * Every Open Chat connection this seat holds, keyed by the *remote* peer id.
   *
   * PeerJS keeps its own map, but the key it uses differs between inbound and
   * outbound connections and is not part of its public typings. Routing by our
   * own registry is what lets a host answer a join it received rather than only
   * connections it dialled itself.
   */
  const ocLinksRef = useRef<Map<string, DataConnection>>(new Map());
  const ocFeedRef = useRef<HTMLDivElement | null>(null);

  const dataRef = useRef(data);
  const draftsRef = useRef(drafts);
  const activeIdRef = useRef(activeId);
  const peerRef = useRef<Peer | null>(null);
  const invitePeerRef = useRef<Peer | null>(null);
  const connectionsRef = useRef<Map<string, DataConnection>>(new Map());
  /** True only while the square is on screen; the bucket relay runs then. */
  const squareRelayActiveRef = useRef(false);
  const packetHandlerRef = useRef<((packet: Packet, conn: DataConnection, ownerId: string) => void) | null>(null);
  const squareReceiveRef = useRef<((post: unknown) => void) | null>(null);
  const openHandlerRef = useRef<((conn: DataConnection, ownerId: string) => void) | null>(null);
  const connectToRef = useRef<((peerId: string) => DataConnection | null) | null>(null);
  const forceDialRef = useRef<Set<string>>(new Set());
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);
  const messageScrollRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastTypingSent = useRef(0);

  dataRef.current = data;
  draftsRef.current = drafts;
  activeIdRef.current = activeId;

  const mutate = useCallback((recipe: (draft: LocalData) => void) => {
    setData((current) => {
      const draft = structuredClone(current);
      recipe(draft);
      return draft;
    });
  }, []);

  /* ------------------------------ persistence ----------------------------- */

  useEffect(() => {
    safeStorageSet(STORAGE_KEY, JSON.stringify(data));
    dataRef.current = data;
  }, [data]);

  useEffect(() => {
    safeStorageSet(DRAFTS_KEY, JSON.stringify(drafts));
    draftsRef.current = drafts;
  }, [drafts]);

  useEffect(() => {
    safeStorageSet(READ_KEY, JSON.stringify(readState));
  }, [readState]);

  useEffect(() => {
    safeStorageSet(THEME_KEY, theme);
    applyTheme(theme);
    if (theme !== "system") return;
    const query = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!query) return;
    const listener = () => applyTheme("system");
    query.addEventListener?.("change", listener);
    return () => query.removeEventListener?.("change", listener);
  }, [theme]);

  useEffect(() => {
    safeStorageSet(LINKS_KEY, linksEnabled ? "1" : "0");
  }, [linksEnabled]);

  useEffect(() => {
    safeStorageSet(LONG_MSG_KEY, longMessages ? "1" : "0");
  }, [longMessages]);

  useEffect(() => {
    safeStorageSet(SHOW_ICONS_KEY, showFriendIcons ? "1" : "0");
  }, [showFriendIcons]);

  useEffect(() => {
    const syncOtherTabs = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY && event.newValue) setData(loadData());
      if (event.key === DRAFTS_KEY && event.newValue) setDrafts(loadDrafts());
      if (event.key === READ_KEY && event.newValue) setReadState(loadRead());
      if (event.key === THEME_KEY && event.newValue) setTheme(loadTheme());
      if (event.key === LINKS_KEY) setLinksEnabled(loadLinksEnabled());
      if (event.key === LONG_MSG_KEY) setLongMessages(loadLongMessages());
      if (event.key === SHOW_ICONS_KEY) setShowFriendIcons(loadShowFriendIcons());
    };
    window.addEventListener("storage", syncOtherTabs);
    return () => window.removeEventListener("storage", syncOtherTabs);
  }, []);

  useEffect(() => {
    const removeExpired = () => mutate((draft) => pruneEverything(draft));
    const timer = window.setInterval(removeExpired, 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [mutate]);

  useEffect(() => {
    if (activeId && data.accounts.some((account) => account.id === activeId)) {
      safeSessionSet(SESSION_KEY, activeId);
      return;
    }
    const fallback = data.accounts[0]?.id ?? "";
    setActiveId(fallback);
    if (fallback) safeSessionSet(SESSION_KEY, fallback);
    else safeSessionRemove(SESSION_KEY);
  }, [activeId, data.accounts]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  /* ---------------------- visibility (document.hidden) -------------------- */

  useEffect(() => {
    const handleVisibility = () => {
      const isHidden = document.hidden;
      connectionsRef.current.forEach((conn) => {
        if (conn.open && activeIdRef.current) {
          conn.send({
            type: "visibility",
            senderId: activeIdRef.current,
            hidden: isHidden,
          } satisfies Packet);
        }
      });
    };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleVisibility);
    window.addEventListener("blur", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleVisibility);
      window.removeEventListener("blur", handleVisibility);
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setTyping((current) => {
        const cutoff = Date.now() - 4000;
        const next = Object.fromEntries(Object.entries(current).filter(([, info]) => info.at > cutoff));
        return Object.keys(next).length === Object.keys(current).length ? current : next;
      });
    }, 1200);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
      if (event.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA") {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
      if (event.key === "Escape") {
        setShowEmoji(false);
        setAccountMenu(false);
        setSelectionMode(false);
        setCheckedMessages([]);
        if ((event.target as HTMLElement | null)?.tagName === "INPUT") setSearch("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* ------------------------------ derived data ---------------------------- */

  const active = data.accounts.find((account) => account.id === activeId);
  const friends = useMemo(() => (active ? data.friends[active.id] ?? [] : []), [active, data.friends]);
  const groups = useMemo(() => (active ? data.groups[active.id] ?? [] : []), [active, data.groups]);
  const selectedFriend = selected.startsWith("friend:") ? friends.find((friend) => friend.id === selected.slice(7)) : undefined;
  const selectedGroup = selected.startsWith("group:") ? groups.find((group) => group.id === selected.slice(6)) : undefined;
  const selectedChatId = selectedFriend?.id ?? selectedGroup?.id ?? "";
  const messages = useMemo(
    () => (active && selectedChatId ? (data.messages[active.id]?.[selectedChatId] ?? []).slice().sort((a, b) => a.sentAt - b.sentAt) : []),
    [active, selectedChatId, data.messages]
  );

  const storageBytes = useMemo(
    () => JSON.stringify(data).length + JSON.stringify(drafts).length + JSON.stringify(readState).length,
    [data, drafts, readState]
  );

  /* --------------------------- drafts & read state ------------------------ */

  useEffect(() => {
    if (!active || !selectedChatId) {
      setMessageText("");
      return;
    }
    setMessageText(draftsRef.current[active.id]?.[selectedChatId] ?? "");
  }, [active?.id, selectedChatId]);

  const updateDraft = useCallback((value: string) => {
    setMessageText(value);
    const ownerId = activeIdRef.current;
    if (!ownerId || !selectedChatId) return;
    setDrafts((prev) => ({ ...prev, [ownerId]: { ...(prev[ownerId] ?? {}), [selectedChatId]: value } }));
  }, [selectedChatId]);

  const forgetChatMeta = useCallback((ownerId: string, chatId: string) => {
    setDrafts((prev) => {
      if (!prev[ownerId]?.[chatId]) return prev;
      const next = { ...prev, [ownerId]: { ...prev[ownerId] } };
      delete next[ownerId][chatId];
      return next;
    });
    setReadState((prev) => {
      if (prev[ownerId]?.[chatId] === undefined) return prev;
      const next = { ...prev, [ownerId]: { ...prev[ownerId] } };
      delete next[ownerId][chatId];
      return next;
    });
  }, []);

  const lastMessageAt = messages.at(-1)?.sentAt ?? 0;
  useEffect(() => {
    if (!active || !selectedChatId || !lastMessageAt) return;
    setReadState((prev) => {
      if ((prev[active.id]?.[selectedChatId] ?? 0) >= lastMessageAt) return prev;
      return { ...prev, [active.id]: { ...(prev[active.id] ?? {}), [selectedChatId]: lastMessageAt } };
    });
    if (selectedFriend) {
      const conn = connectionsRef.current.get(selectedFriend.peerId);
      conn?.send({ type: "read", senderId: active.id, chatId: selectedFriend.id, upTo: lastMessageAt } satisfies Packet);
    }
  }, [active?.id, selectedChatId, selectedFriend?.peerId, lastMessageAt]);

  const unreadCounts = useMemo(() => {
    if (!active) return {} as Record<string, number>;
    const counts: Record<string, number> = {};
    const threads = data.messages[active.id] ?? {};
    const read = readState[active.id] ?? {};
    Object.entries(threads).forEach(([chatId, list]) => {
      const lastRead = read[chatId] ?? 0;
      const unread = list.filter((message) => message.senderId !== active.id && message.sentAt > lastRead).length;
      if (unread) counts[chatId] = unread;
    });
    return counts;
  }, [data.messages, readState, active]);

  const totalUnread = useMemo(() => Object.values(unreadCounts).reduce((sum, n) => sum + n, 0), [unreadCounts]);

  /* ------------------- title with notification dot ------------------------ */

  /**
   * Keeps this document's title in step and tells the hosting page about it.
   *
   * The app usually runs inside an iframe on chasyp.pages.dev, which is a
   * different origin, so writing `parent.document.title` throws. The parent is
   * notified with `postMessage` instead — that is the only channel that works
   * across origins, and it is what lets the outer page show "1 online" or a
   * notification dot in the browser tab.
   */
  useEffect(() => {
    // The title screen gets a leading dot as soon as anything is unread, which
    // also fires when a friend's message arrives. The parent page is told about
    // it below.
    const title = totalUnread > 0 ? t("static.brandCompact") : t("app.name");
    document.title = title;

    // Cross-origin safe: never touch parent.document, post a message instead.
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(
          {
            type: SQUARE_TITLE_MESSAGE,
            source: "chasyp",
            title,
            unread: totalUnread,
            /** True while a notification marker should show in the host tab. */
            pending: totalUnread > 0,
            // `"*"` is required: the host page's origin is not known ahead of
            // time, and the payload carries no private data.
          },
          "*"
        );
      }
    } catch {
      /* no parent, or postMessage is unavailable */
    }
  }, [totalUnread]);

  /* ----------------- 1-month offline friend deletion rule ----------------- */

  /**
   * ONLY friends for whom a removal request has been submitted AND who have not
   * gone online even once for 1 month (30 days) since that request was made.
   * If no removal request was submitted, friends remain indefinitely!
   */
  const timedOutRemovalFriends = useMemo(() => {
    if (!active) return [];
    const now = Date.now();
    return friends.filter((friend) => {
      if (friend.relation !== "active") return false;
      if (friend.deleteRequest?.direction !== "out") return false;
      const reqAt = friend.deleteRequest.requestedAt || 0;
      if (!reqAt || now - reqAt < MONTH) return false;
      const lastSeen = Math.max(data.presence[active.id]?.[friend.id] ?? 0, friend.addedAt ?? 0);
      const hasBeenOnlineSince = lastSeen > reqAt || onlinePeers.has(friend.peerId);
      return !hasBeenOnlineSince;
    });
  }, [active, friends, data.presence, onlinePeers]);

  const lastSeenOf = useCallback((friendId: string, addedAt: number) => {
    if (!active) return addedAt;
    return Math.max(data.presence[active.id]?.[friendId] ?? 0, addedAt ?? 0);
  }, [active, data.presence]);

  /* ------------------------------ data helpers ---------------------------- */

  const ensureOwnerBuckets = (draft: LocalData, ownerId: string) => {
    draft.friends[ownerId] ??= [];
    draft.messages[ownerId] ??= {};
    draft.groups[ownerId] ??= [];
    draft.receipts[ownerId] ??= {};
    draft.presence[ownerId] ??= {};
    draft.groupDeletions[ownerId] ??= [];
  };

  const addOrUpdateFriend = useCallback((ownerId: string, profile: Profile) => {
    mutate((draft) => {
      ensureOwnerBuckets(draft, ownerId);
      const list = draft.friends[ownerId];
      const existing = list.find((friend) => friend.id === profile.id || friend.peerId === profile.peerId);
      if (existing) {
        existing.nickname = profile.nickname;
        existing.bio = profile.bio;
        existing.color = profile.color;
        existing.peerId = profile.peerId;
        if (existing.relation === "blockedByThem") existing.relation = "active";
      } else {
        list.push({ ...profile, addedAt: Date.now(), relation: "active" });
      }
    });
  }, [mutate]);

  const removeFriendLocally = useCallback((ownerId: string, friendId: string) => {
    const removedGroups = (dataRef.current.groups[ownerId] ?? []).filter((group) => group.creatorId === friendId).map((group) => group.id);
    mutate((draft) => {
      draft.friends[ownerId] = (draft.friends[ownerId] ?? []).filter((friend) => friend.id !== friendId);
      if (draft.messages[ownerId]) delete draft.messages[ownerId][friendId];
      if (draft.receipts[ownerId]) delete draft.receipts[ownerId][friendId];
      if (draft.presence[ownerId]) delete draft.presence[ownerId][friendId];
      draft.groups[ownerId] = (draft.groups[ownerId] ?? [])
        .filter((group) => group.creatorId !== friendId)
        .map((group) => ({ ...group, members: group.members.filter((member) => member.id !== friendId) }));
      removedGroups.forEach((groupId) => { if (draft.messages[ownerId]) delete draft.messages[ownerId][groupId]; });
      draft.groupDeletions[ownerId] = (draft.groupDeletions[ownerId] ?? [])
        .filter((job) => !removedGroups.includes(job.groupId))
        .map((job) => ({ ...job, pendingFor: job.pendingFor.filter((id) => id !== friendId) }))
        .filter((job) => job.pendingFor.length > 0);
      draft.outbox = draft.outbox.filter((item) => !(item.ownerId === ownerId && item.toId === friendId));
    });
    forgetChatMeta(ownerId, friendId);
    removedGroups.forEach((groupId) => forgetChatMeta(ownerId, groupId));
    if (activeIdRef.current === ownerId && selected === `friend:${friendId}`) setSelected("");
  }, [mutate, selected, forgetChatMeta]);

  const queueControl = useCallback((ownerId: string, friend: Pick<Friend, "id" | "peerId">, action: ControlAction, payload: unknown) => {
    const item: OutboxItem = { id: uid(), ownerId, toId: friend.id, toPeerId: friend.peerId, action, payload };
    mutate((draft) => {
      draft.outbox.push(item);
      if (draft.outbox.length > OUTBOX_LIMIT) draft.outbox = draft.outbox.slice(-OUTBOX_LIMIT);
    });
    const conn = connectionsRef.current.get(friend.peerId);
    if (conn?.open) conn.send({ type: "control", eventId: item.id, senderId: ownerId, action, payload } satisfies Packet);
  }, [mutate]);

  const queueGroupDeletion = useCallback((ownerId: string, groupId: string, senderId: string, senderName: string, entries: { id: string; sentAt: number }[], pendingFor: string[]) => {
    const targets = Array.from(new Set(pendingFor)).filter((id) => id !== ownerId);
    if (!targets.length) return;
    mutate((draft) => {
      ensureOwnerBuckets(draft, ownerId);
      const list = draft.groupDeletions[ownerId];
      list.push({ id: uid(), groupId, senderId, senderName, entries, pendingFor: targets, createdAt: Date.now() });
      if (list.length > GROUP_DELETION_LIMIT) draft.groupDeletions[ownerId] = list.slice(-GROUP_DELETION_LIMIT);
    });
  }, [mutate]);

  const upsertIncomingGroup = useCallback((ownerId: string, group: Group) => {
    mutate((draft) => {
      ensureOwnerBuckets(draft, ownerId);
      const list = draft.groups[ownerId];
      const index = list.findIndex((item) => item.id === group.id);
      if (index === -1) {
        list.push(group);
        return;
      }
      const existing = list[index];
      if (existing.creatorId === group.creatorId && existing.createdAt === group.createdAt) list[index] = group;
    });
  }, [mutate]);

  const appendMessage = useCallback((ownerId: string, message: ChatMessage) => {
    mutate((draft) => {
      ensureOwnerBuckets(draft, ownerId);
      const thread = draft.messages[ownerId][message.chatId] ?? [];
      if (thread.some((item) => item.id === message.id)) return;
      thread.push(message);
      const group = (draft.groups[ownerId] ?? []).find((item) => item.id === message.chatId);
      draft.messages[ownerId][message.chatId] = pruneThread(thread, threadLimit(!!group, group?.members.length ?? 0));
    });
  }, [mutate]);

  const hasMessage = useCallback((ownerId: string, chatId: string, messageId: string) => {
    return (dataRef.current.messages[ownerId]?.[chatId] ?? []).some((item) => item.id === messageId);
  }, []);

  const applyDeletionLogs = useCallback((ownerId: string, senderId: string, senderName: string, payload: DeletionPayload) => {
    const threadId = payload.scope === "group" ? payload.chatId : senderId;
    const thread = dataRef.current.messages[ownerId]?.[threadId] ?? [];
    const ids = new Set(
      payload.entries
        .map((entry) => thread.find((message) => message.id === entry.id))
        .filter((message): message is ChatMessage => !!message && message.senderId === senderId && message.kind !== "deletion-log")
        .map((message) => message.id)
    );
    if (!ids.size) return false;
    mutate((draft) => {
      const list = draft.messages[ownerId]?.[threadId];
      if (!list) return;
      list.forEach((message, index) => {
        if (!ids.has(message.id)) return;
        list[index] = {
          id: message.id,
          chatId: threadId,
          senderId,
          senderName,
          text: "",
          kind: "deletion-log",
          sentAt: message.sentAt,
          status: "sent",
        };
      });
      pruneOwnerThreads(draft, ownerId);
    });
    return true;
  }, [mutate]);

  /* --------------------------------- terms -------------------------------- */

  const termsSatisfied = hasAcceptedCurrentTerms(terms.records, activeId);
  const termsNeedsUpdate = !termsSatisfied && terms.records.some((record) => record.accountId === activeId);

  const handleAcceptTerms = () => {
    if (!activeId) return;
    const next = acceptTerms(terms.records, activeId);
    setTerms(next);
    saveTerms(next);
    setTermsReview(false);
    setToast(t("terms.acceptedToast"));
  };

  /* ------------------------------- open chat ------------------------------ */

  const activeOpenChat = useMemo<OpenChatState>(
    () => (active ? data.openChat?.[active.id] ?? emptyOpenChatState() : emptyOpenChatState()),
    [active, data.openChat]
  );
  const ocRoom = ocActiveRoomId ? activeOpenChat.rooms[ocActiveRoomId] : undefined;
  const ocMembership = ocActiveRoomId ? activeOpenChat.membership[ocActiveRoomId] : undefined;
  const ocMyMember = ocRoom && ocMembership
    ? ocRoom.members.find((member) => member.id === ocMembership.memberId)
    : undefined;
  const ocMessages = ocActiveRoomId ? activeOpenChat.messages[ocActiveRoomId] ?? [] : [];
  const ocMySeatId = ocMembership?.memberId ?? "";
  const ocIsOwner = ocMyMember?.role === "owner";
  const ocJoinedRooms = useMemo(() => Object.values(activeOpenChat.rooms), [activeOpenChat.rooms]);
  const ocCanModerate = !!ocRoom && !!ocMySeatId && canModerate(ocRoom, ocMySeatId);
  /** This seat's display handle, e.g. `user1#4821`; plain `user1` until renamed. */
  const myHandleLabel = seatLabel(ocMyMember ?? ocMembership, ocMembership?.userNumber ?? 1);

  /** Writes only this account's Open Chat slice, leaving other identities alone. */
  const ocMutate = useCallback(
    (recipe: (state: OpenChatState) => void) => {
      const ownerId = activeIdRef.current;
      if (!ownerId) return;
      mutate((draft) => {
        if (!draft.openChat) draft.openChat = {};
        if (!draft.openChat[ownerId]) draft.openChat[ownerId] = emptyOpenChatState();
        recipe(draft.openChat[ownerId]);
      });
    },
    [mutate]
  );

  const ocAppendMessage = useCallback(
    (roomId: string, message: OpenChatMessage) => {
      ocMutate((state) => {
        state.messages[roomId] = appendOpenMessage(state.messages[roomId], message);
      });
    },
    [ocMutate]
  );

  /**
   * Looks up an open connection to a peer.
   *
   * PeerJS 1.5 stores connections in a private Map (`peer._connections`), while
   * older releases exposed a plain `connections` object, and the public typings
   * only declare the getter-less form. Support both layouts and never throw.
   */
  const ocConnectionTo = useCallback((targetPeerId: string): DataConnection | undefined => {
    const known = ocLinksRef.current.get(targetPeerId);
    if (known?.open) return known;
    if (known) ocLinksRef.current.delete(targetPeerId);
    const peer = ocPeersRef.current.get(targetPeerId);
    if (!peer) return undefined;
    const loose = peer as unknown as {
      _connections?: unknown;
      connections?: unknown;
    };
    const store = loose._connections ?? loose.connections;
    let list: DataConnection[] | undefined;
    if (store instanceof Map) {
      list = (store as Map<string, DataConnection[]>).get(targetPeerId);
    } else if (store && typeof store === "object") {
      list = (store as Record<string, DataConnection[] | undefined>)[targetPeerId];
    }
    return list?.find((conn) => conn.open);
  }, []);

  const ocRoomSnapshot = useCallback((roomId: string) => {
    const ownerId = activeIdRef.current;
    return ownerId ? dataRef.current.openChat?.[ownerId]?.rooms[roomId] : undefined;
  }, []);

  /**
   * Delivers one packet to every room member we can reach directly.
   *
   * Each member dials the host on join, and the host keeps a connection to every
   * member, so a direct `send` reaches them all. Anything a member cannot reach
   * directly goes out through the addressed relay below instead.
   */
  const ocBroadcast = useCallback(
    (roomId: string, packet: OpenChatPacket, exceptPeerId?: string) => {
      const room = ocRoomSnapshot(roomId);
      if (!room) return;
      room.members.forEach((member) => {
        if (member.peerId === exceptPeerId) return;
        const conn = ocConnectionTo(member.peerId);
        if (conn) conn.send({ packet, from: activeIdRef.current });
      });
    },
    [ocRoomSnapshot]
  );

  /**
   * Star topology: members are only connected to the host, so anything a member
   * sends is addressed to a peer id and the host forwards it here.
   */
  const ocRoute = useCallback((_roomId: string, targetPeerId: string, packet: OpenChatPacket) => {
    const ownerId = activeIdRef.current;
    const conn = ocConnectionTo(targetPeerId);
    if (conn) {
      conn.send({ packet, from: ownerId });
      return true;
    }
    return false;
  }, [ocConnectionTo]);

  /**
   * Sends a packet by seat: direct when we are the host, otherwise relayed to
   * the host once with a target so the host can forward it.
   */
  const ocSendToSeat = useCallback(
    (roomId: string, targetPeerId: string, packet: OpenChatPacket) => {
      const ownerId = activeIdRef.current;
      const room = ocRoomSnapshot(roomId);
      if (!room) return;
      const mine = ownerId ? dataRef.current.openChat?.[ownerId]?.membership[roomId] : undefined;
      const mySeat = mine ? room.members.find((member) => member.id === mine.memberId) : undefined;
      if (mySeat?.role === "owner") {
        ocRoute(roomId, targetPeerId, packet);
        return;
      }
      const hostSeat = room.members.find((member) => member.role === "owner");
      if (!hostSeat || hostSeat.peerId === targetPeerId) return;
      const hostConn = ocConnectionTo(hostSeat.peerId);
      // The envelope key must match what the receiver reads (`target`). It used
      // to be `relayTo`, so the host never recognised the packet as a relay and
      // silently dropped it — two guests could not talk to each other.
      if (hostConn?.open) {
        const { relayTo: _legacy, ...clean } = packet as OpenChatPacket & { relayTo?: string };
        hostConn.send({ packet: clean, target: targetPeerId, from: ownerId });
      }
    },
    [ocConnectionTo, ocRoomSnapshot, ocRoute]
  );

  /**
   * Pushes a packet to the whole room from this device's point of view: direct
   * to every peer we can reach, and through the host for the rest.
   *
   * Members cannot see each other, so a member's post used to reach only the
   * host (which echoed it back to nobody). Now the host fans it out, and every
   * peer that *can* be reached directly is reached directly.
   */
  const ocDeliver = useCallback(
    (roomId: string, packet: OpenChatPacket) => {
      const ownerId = activeIdRef.current;
      const room = ocRoomSnapshot(roomId);
      if (!room) return;
      const mine = ownerId ? dataRef.current.openChat?.[ownerId]?.membership[roomId] : undefined;
      const mySeat = mine ? room.members.find((member) => member.id === mine.memberId) : undefined;
      const myPeerId = mySeat?.peerId ?? "";
      room.members.forEach((member) => {
        if (!member.peerId || member.peerId === myPeerId) return;
        const conn = ocConnectionTo(member.peerId);
        if (conn) conn.send({ packet, from: ownerId });
        else ocSendToSeat(roomId, member.peerId, packet);
      });
    },
    [ocConnectionTo, ocRoomSnapshot, ocSendToSeat]
  );

  const ocSystemNotice = useCallback(
    (roomId: string, text: string) => {
      ocAppendMessage(roomId, {
        id: uid(),
        roomId,
        seatId: "",
        userNumber: 0,
        text,
        kind: "system",
        sentAt: Date.now(),
      });
    },
    [ocAppendMessage]
  );

  const ocSyncRoom = useCallback(
    (roomId: string) => {
      const room = ocRoomSnapshot(roomId);
      if (!room) return;
      ocBroadcast(roomId, roomToSyncPayload(room));
    },
    [ocBroadcast, ocRoomSnapshot]
  );

  /** Builds a welcome packet for a seat that already exists in the room. */
  const ocWelcomeFor = (
    room: OpenChatRoom,
    seat: { id: string; userNumber: number },
    requestId: string
  ): OpenChatPacket => ({
    type: "oc-welcome",
    roomCode: room.id,
    requestId,
    roomName: room.name,
    topic: room.topic,
    rules: room.rules,
    bannedWords: room.bannedWords,
    members: room.members,
    seatId: seat.id,
    userNumber: seat.userNumber,
  });

  /**
   * Handles a join request. Only the room's host acts on it; the packet is
   * ignored by everybody else, so a member cannot seat anyone.
   */
  const ocHandleIntro = useCallback(
    (packet: Extract<OpenChatPacket, { type: "oc-intro" }>) => {
      const ownerId = activeIdRef.current;
      const state = ownerId ? dataRef.current.openChat?.[ownerId] : undefined;
      const room = state?.rooms[packet.roomCode];
      if (!room || !ownerId) return;
      const mySeat = state?.membership[packet.roomCode];
      const me = room.members.find((member) => member.id === mySeat?.memberId);
      if (!me || me.role !== "owner") return;

      if ((state?.bans[packet.roomCode] ?? []).includes(packet.peerId)) {
        ocRoute(room.id, packet.peerId, { type: "oc-remove", roomCode: room.id, seatId: "" });
        return;
      }

      const existing = room.members.find((member) => member.peerId === packet.peerId);
      if (existing) {
        ocRoute(room.id, packet.peerId, ocWelcomeFor(room, existing, packet.requestId));
        return;
      }

      if (!canAddMember(room)) {
        ocRoute(room.id, packet.peerId, { type: "oc-remove", roomCode: room.id, seatId: "" });
        setOcHint(t("oc.roomFull", { count: OPEN_CHAT_MAX_MEMBERS }));
        return;
      }

      const usedNumbers = new Set(room.members.map((member) => member.userNumber));
      let userNumber = 1;
      while (usedNumbers.has(userNumber)) userNumber += 1;
      const nickname =
        typeof packet.nickname === "string" && isValidNickname(packet.nickname)
          ? packet.nickname
          : defaultNickname(userNumber);
      const tag = nextTag(
        nickname,
        room.members
          .filter((item): item is typeof item & { nickname: string; tag: number } =>
            typeof item.nickname === "string" && typeof item.tag === "number"
          )
          .map((item) => ({ nickname: item.nickname, tag: item.tag }))
      );
      const member = {
        id: uid(),
        peerId: packet.peerId,
        role: "member" as const,
        userNumber,
        nickname,
        tag,
        joinedAt: Date.now(),
      };
      const nextRoom: OpenChatRoom = { ...room, members: [...room.members, member] };

      ocMutate((current) => {
        current.rooms[room.id] = nextRoom;
        current.messages[room.id] = appendOpenMessage(current.messages[room.id], {
          id: uid(),
          roomId: room.id,
          seatId: "",
          userNumber: 0,
          text: t("oc.joined", { name: seatLabel(member) }),
          kind: "system",
          sentAt: Date.now(),
        });
      });

      ocRoute(room.id, packet.peerId, ocWelcomeFor(nextRoom, member, packet.requestId));
      ocBroadcast(room.id, roomToSyncPayload(nextRoom), packet.peerId);
    },
    [ocBroadcast, ocMutate, ocRoute]
  );

  /**
   * Accepts a room message, masking banned words with the room's own list.
   *
   * `fromPeerId` is the peer the packet actually arrived from. A member may only
   * speak for its own seat; the host is the one hop that may forward somebody
   * else's message, so it passes the author's roster peer id instead.
   */
  const ocHandleMessage = useCallback(
    (roomId: string, message: OpenChatMessage, fromPeerId: string) => {
      const ownerId = activeIdRef.current;
      const state = ownerId ? dataRef.current.openChat?.[ownerId] : undefined;
      const room = state?.rooms[roomId];
      if (!room) return;
      const isMine = state?.membership[roomId]?.memberId === message.seatId;
      const author = room.members.find((member) => member.id === message.seatId);
      if (!author && !isMine) return;
      // A member must not be able to post as somebody else: the handle comes from
      // the roster, and the author seat must match the peer that sent it.
      // The host re-broadcasts other members' posts after checking them itself,
      // so a message forwarded by the host is accepted even though it arrives on
      // the host connection rather than the author's own. Only the real host peer
      // id earns that trust, so nobody else can vouch for somebody else's seat.
      const hostPeerId = room.members.find((member) => member.role === "owner")?.peerId ?? "";
      const vouchedByHost = !!hostPeerId && fromPeerId === hostPeerId;
      if (!isMine && !vouchedByHost && (!author || !fromPeerId || author.peerId !== fromPeerId)) return;
      if (author && (state?.bans[roomId] ?? []).includes(author.peerId)) return;
      const safe = normalizeOpenChatMessage(message, roomId);
      if (!safe) return;
      const mineHandle = state?.membership[roomId];
      const senderName = isMine
        ? mineHandle
          ? `${mineHandle.nickname ?? ""}#${String(mineHandle.tag ?? "").padStart(4, "0")}`
          : safe.senderName
        : author
          ? `${author.nickname ?? ""}#${String(author.tag ?? "").padStart(4, "0")}`
          : safe.senderName;
      const text = safe.kind === "system" ? safe.text : maskBannedWords(safe.text, room.bannedWords);
      // Quoted text is masked with the same list, otherwise a muted word would
      // survive inside a reply's quote strip.
      const replyPreview = safe.replyPreview
        ? { ...safe.replyPreview, text: maskBannedWords(safe.replyPreview.text, room.bannedWords) }
        : undefined;
      ocAppendMessage(roomId, {
        ...safe,
        roomId,
        senderName,
        replyPreview,
        text,
      });
    },
    [ocAppendMessage]
  );

  /** Applies an owner-issued room snapshot (membership, roles, rules, words). */
  const ocApplySync = useCallback(
    (payload: Extract<OpenChatPacket, { type: "oc-sync" }>, roomId: string) => {
      const ownerId = activeIdRef.current;
      const state = ownerId ? dataRef.current.openChat?.[ownerId] : undefined;
      if (!state) return;
      const local = state.rooms[roomId];
      const seatId = state.membership[roomId]?.memberId ?? null;
      const remote = sanitizeRemoteRoom(
        {
          id: roomId,
          name: payload.roomName,
          topic: payload.topic,
          rules: payload.rules,
          bannedWords: payload.bannedWords,
          code: local?.code ?? roomId,
          createdAt: local?.createdAt ?? Date.now(),
          ownerId: "",
          members: payload.members,
        },
        roomId
      );
      if (!remote) return;

      const merged = mergeRemoteRoom(local, remote, seatId);
      if (seatId && !merged.members.some((member) => member.id === seatId)) {
        ocMutate((current) => {
          delete current.rooms[roomId];
          delete current.membership[roomId];
          delete current.messages[roomId];
          delete current.lastSentAt[roomId];
        });
        setOcActiveRoomId("");
        setOcHint(t("oc.removedFromRoom"));
        return;
      }
      ocMutate((current) => {
        current.rooms[roomId] = merged;
        const membership = current.membership[roomId];
        const seat = membership ? merged.members.find((member) => member.id === membership.memberId) : undefined;
        if (membership && seat) {
          current.membership[roomId] = {
            ...membership,
            userNumber: seat.userNumber,
            nickname: seat.nickname ?? membership.nickname,
            tag: seat.tag ?? membership.tag,
          };
        }
      });
    },
    [ocMutate]
  );

  /**
   * Forgets a room locally.
   *
   * `dropPlaceholder` is used when leaving a join attempt that never got a seat:
   * a seated room is kept so it can be reopened from the lobby.
   */
  const ocLeaveRoomLocally = useCallback(
    (roomId: string, notice: string, dropPlaceholder = true) => {
      ocMutate((current) => {
        if (dropPlaceholder) {
          delete current.rooms[roomId];
          delete current.membership[roomId];
          delete current.messages[roomId];
          delete current.lastSentAt[roomId];
        }
      });
      setOcActiveRoomId("");
      setOcSettingsOpen(false);
      setOcMembersOpen(false);
      setOcHint(notice);
    },
    [ocMutate]
  );

  /** Back to the room list without leaving; removes a seatless placeholder. */
  const ocBackToRooms = () => {
    setMobileChat(false);
    setSection("open");
    if (ocRoom && !ocMembership) ocLeaveRoomLocally(ocRoom.id, "", true);
  };

  /** Removes a seat, reassigning ownership if the Owner left. */
  const ocRemoveSeat = useCallback(
    (roomId: string, seatId: string, reason: string) => {
      const room = ocRoomSnapshot(roomId);
      const seat = room?.members.find((member) => member.id === seatId);
      if (!room || !seat) return;
      const { room: nextRoom } = removeRoomMember(room, seatId);
      ocMutate((current) => {
        current.rooms[roomId] = nextRoom;
        current.messages[roomId] = appendOpenMessage(current.messages[roomId], {
          id: uid(),
          roomId,
          seatId: "",
          userNumber: 0,
          text: `${seatLabel(seat)} ${reason}.`,
          kind: "system",
          sentAt: Date.now(),
        });
      });
      ocRoute(roomId, seat.peerId, { type: "oc-remove", roomCode: roomId, seatId });
      ocBroadcast(roomId, roomToSyncPayload(nextRoom), seat.peerId);
    },
    [ocBroadcast, ocMutate, ocRoomSnapshot, ocRoute]
  );

  /** Single entry point for every inbound Open Chat packet. */
  const ocHandlePacket = useCallback(
    (raw: unknown, roomId: string, fromPeerId = "") => {
      if (!raw || typeof raw !== "object") return;
      const envelope = raw as { packet?: unknown; target?: unknown };
      const packet = (envelope.packet ?? raw) as OpenChatPacket;
      if (!packet || typeof packet !== "object" || typeof packet.type !== "string") return;
      if (!packet.type.startsWith("oc-")) return;

      const ownerId = activeIdRef.current;
      const state = ownerId ? dataRef.current.openChat?.[ownerId] : undefined;
      const room = state?.rooms[roomId];
      if (!room) return;

      // Host relay: forward a member's packet to its addressed recipient. Only
      // the host acts on it, and only towards a peer that is really in the room.
      const relayTarget = typeof envelope.target === "string" ? envelope.target : "";
      if (relayTarget) {
        const mine = state?.membership[roomId]?.memberId;
        const mySeat = room.members.find((member) => member.id === mine);
        if (mySeat?.role === "owner" && room.members.some((member) => member.peerId === relayTarget)) {
          ocRoute(roomId, relayTarget, packet);
        }
        return;
      }

      if ("roomCode" in packet && packet.roomCode !== roomId) return;

      const mySeatForControl = room.members.find(
        (member) => member.id === state?.membership[roomId]?.memberId
      );
      const iAmHost = mySeatForControl?.role === "owner";

      switch (packet.type) {
        case "oc-intro":
          ocHandleIntro(packet);
          // Seating changes the roster for everyone; the host publishes it.
          if (iAmHost) ocSyncRoom(roomId);
          return;
        case "oc-welcome": {
          const snapshot = sanitizeRemoteRoom(
            {
              id: roomId,
              name: packet.roomName,
              topic: packet.topic,
              rules: packet.rules,
              bannedWords: packet.bannedWords,
              code: room.code,
              createdAt: room.createdAt,
              members: packet.members,
              ownerId: "",
            },
            roomId
          );
          const mySeat = snapshot?.members.find((member) => member.id === packet.seatId);
          if (!snapshot || !mySeat) return;
          ocMutate((current) => {
            current.rooms[roomId] = { ...snapshot, code: room.code };
            current.membership[roomId] = {
              memberId: packet.seatId,
              userNumber: mySeat.userNumber,
              peerId: mySeat.peerId,
              nickname: mySeat.nickname,
              tag: mySeat.tag,
            };
          });
          setOcBusy("");
          return;
        }
        case "oc-sync":
          ocApplySync(packet, roomId);
          return;
        case "oc-msg": {
          // The host re-broadcasts on behalf of the author, so it passes the
          // roster peer id; everybody else vouches only for themselves.
          const authorPeerId =
            room.members.find((member) => member.id === packet.message?.seatId)?.peerId ?? "";
          ocHandleMessage(roomId, packet.message, iAmHost ? authorPeerId : fromPeerId);
          // Star topology: the host is the only node every member is connected
          // to, so it re-broadcasts a member's message to the other members.
          if (iAmHost) {
            const authorPeerId =
              room.members.find((member) => member.id === packet.message.seatId)?.peerId ?? "";
            if (authorPeerId && authorPeerId !== mySeatForControl?.peerId) {
              ocBroadcast(roomId, packet, authorPeerId);
            }
          }
          return;
        }
        case "oc-remove": {
          const mine = state?.membership[roomId]?.memberId;
          if (packet.seatId && packet.seatId !== mine) return;
          ocLeaveRoomLocally(roomId, "You were removed from that room.");
          return;
        }
        case "oc-leave":
        case "oc-kick":
          // Only the host maintains the roster; members learn it from oc-sync.
          if (!iAmHost) return;
          ocRemoveSeat(roomId, packet.seatId, packet.type === "oc-kick" ? "was removed by a moderator" : "left");
          return;
        default:
          return;
      }
    },
    [ocApplySync, ocHandleIntro, ocHandleMessage, ocLeaveRoomLocally, ocMutate, ocRemoveSeat, ocRoute]
  );

  const ocHandlePacketRef = useRef(ocHandlePacket);
  ocHandlePacketRef.current = ocHandlePacket;


  /**
   * Per-room transport.
   *
   * Host: claims a peer id derived from the room code and relays all traffic,
   * so a 500-member room never needs a full mesh.
   * Member: dials the host and re-announces itself periodically.
   */
  useEffect(() => {
    if (!active || !ocRoom) return;
    const roomId = ocRoom.id;
    const roomCode = ocRoom.code;
    const isRoomOwner = ocMyMember?.role === "owner";
    // A pending join has no seat yet; the host assigns one in the welcome.
    const mySeat = {
      memberId: ocMembership?.memberId ?? "",
      userNumber: ocMembership?.userNumber ?? 0,
      nickname: ocMembership?.nickname,
      tag: ocMembership?.tag,
    };
    let disposed = false;
    const peer = new Peer(isRoomOwner ? rendezvousId(roomCode) : "", { debug: 0 });
    const hostPeerId = rendezvousId(roomCode);

    const attach = (conn: DataConnection) => {
      // Every connection this room uses must be reachable from both sides.
      // `ocConnectionTo` finds connections in PeerJS's own map, and that map is
      // keyed by the peer *we* dialled — so an inbound connection has to be
      // registered under the remote peer's id, not under the room's host id.
      // Without this the host could never answer a join: it received the intro
      // and then had no way to send the welcome back, so joiners never entered.
      ocPeersRef.current.set(conn.peer, peer);
      ocLinksRef.current.set(conn.peer, conn);
      conn.on("data", (payload) => {
        if (disposed) return;
        ocHandlePacketRef.current?.(payload, roomId, conn.peer);
      });
      conn.on("error", () => undefined);
      conn.on("close", () => {
        if (ocLinksRef.current.get(conn.peer) === conn) ocLinksRef.current.delete(conn.peer);
      });
      return conn;
    };

    const introduce = (conn: DataConnection) => {
      if (!conn.open) return;
      conn.send({
        packet: {
          type: "oc-intro",
          roomCode,
          requestId: uid(),
          memberId: mySeat.memberId,
          peerId: peer.id,
          userNumber: mySeat.userNumber,
          nickname: mySeat.nickname,
          tag: mySeat.tag,
        } satisfies OpenChatPacket,
        from: activeIdRef.current,
      });
    };

    const dialHost = () => {
      if (disposed || isRoomOwner || !peer.open) return;
      const existing = ocConnectionTo(hostPeerId);
      if (existing?.open) {
        introduce(existing);
        return;
      }
      const conn = attach(peer.connect(hostPeerId, { reliable: true }));
      conn.on("open", () => {
        if (disposed) return;
        ocPeersRef.current.set(hostPeerId, peer);
        introduce(conn);
      });
    };

    peer.on("open", () => {
      if (disposed) return;
      setOcBusy("");
      dialHost();
    });
    peer.on("connection", (conn) => {
      if (disposed) return;
      attach(conn);
    });
    peer.on("error", (error) => {
      if (disposed) return;
      if (error.type === "peer-unavailable") setOcBusy(t("oc.hostOffline"));
      else if (error.type === "unavailable-id") setOcBusy(t("oc.hostedElsewhere"));
    });

    const retry = window.setInterval(() => {
      if (disposed) return;
      if (isRoomOwner) return;
      dialHost();
    }, 12000);

    return () => {
      disposed = true;
      window.clearInterval(retry);
      if (ocPeersRef.current.get(hostPeerId)?.id === peer.id) ocPeersRef.current.delete(hostPeerId);
      ocLinksRef.current.clear();
      try { peer.destroy(); } catch { /* ignore */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, ocRoom?.id, ocRoom?.code, ocIsOwner]);

  useEffect(() => {
    const node = ocFeedRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [ocMessages.length, ocActiveRoomId]);

  /* --------------------------- open chat actions -------------------------- */

  const ocCreateRoom = (name: string, topic: string, rules: string) => {
    if (!active) return;
    if (ocJoinedRooms.length >= OPEN_CHAT_MAX_ROOMS_PER_USER) {
      setOcHint(t("oc.tooManyRooms", { count: OPEN_CHAT_MAX_ROOMS_PER_USER }));
      return;
    }
    const code = makeCode("openchat");
    const seatId = uid();
    // The host's own seat has to carry the *real* peer id, which is the
    // lowercased rendezvous id. Storing the raw upper-case code here meant the
    // host could never reach itself, and every other member failed the roster's
    // "author seat must match the sending peer" check for host-authored packets.
    const hostPeerId = rendezvousId(code);
    // Each new room hands the owner a default handle; they can rename in settings.
    const handle = { nickname: defaultNickname(1), tag: nextTag(defaultNickname(1), []) };
    const room: OpenChatRoom = {
      id: code,
      name,
      topic,
      code,
      ownerId: seatId,
      members: [
        {
          id: seatId,
          peerId: hostPeerId,
          role: "owner",
          userNumber: 1,
          nickname: handle.nickname,
          tag: handle.tag,
          joinedAt: Date.now(),
        },
      ],
      rules,
      bannedWords: [],
      createdAt: Date.now(),
    };
    ocMutate((current) => {
      current.rooms[code] = room;
      current.membership[code] = {
        memberId: seatId,
        userNumber: 1,
        peerId: room.members[0].peerId,
        nickname: handle.nickname,
        tag: handle.tag,
      };
      current.messages[code] = [{
        id: uid(),
        roomId: code,
        seatId: "",
        userNumber: 0,
        text: t("oc.roomCreated", { code }),
        kind: "system",
        sentAt: Date.now(),
      }];
    });
    setOcActiveRoomId(code);
    setOcLobbyOpen(false);
    setOcHint("");
  };

  const ocJoinRoom = (rawCode: string) => {
    if (!active) return;
    const code = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(code)) {
      setOcHint(t("oc.joinInvalid"));
      return;
    }
    if (activeOpenChat.rooms[code]) {
      setOcActiveRoomId(code);
      setOcLobbyOpen(false);
      return;
    }
    if (ocJoinedRooms.length >= OPEN_CHAT_MAX_ROOMS_PER_USER) {
      setOcHint(t("oc.tooManyRooms", { count: OPEN_CHAT_MAX_ROOMS_PER_USER }));
      return;
    }
    setOcBusy(t("oc.joinBusy"));
    ocMutate((current) => {
      current.rooms[code] = {
        id: code,
        name: t("oc.roomCodeTitle", { code }),
        topic: "",
        code,
        ownerId: "",
        members: [],
        rules: "",
        bannedWords: [],
        createdAt: Date.now(),
      };
      current.messages[code] = [];
    });
    setOcActiveRoomId(code);
    setOcLobbyOpen(false);
  };

  const ocSendMessage = (raw: string) => {
    const text = raw.trim();
    if (!ocRoom || !ocMembership || !active) return;
    const state = activeOpenChat;
    if ((state.bans[ocRoom.id] ?? []).includes(ocMembership.peerId)) {
      setOcHint(t("oc.banned"));
      return;
    }
    if (!text) return;
    if (text.length > MSG_LIMIT_LONG) {
      setOcHint(t("oc.tooLong", { count: MSG_LIMIT_LONG }));
      return;
    }
    const wait = slowModeWaitMs(state.lastSentAt[ocRoom.id] ?? 0, Date.now(), true);
    if (wait > 0) {
      setOcHint(t("oc.slowWait", { seconds: Math.ceil(wait / 1000) }));
      return;
    }

    // If the quoted message fell out of the history while the user was typing,
    // send their text anyway rather than dropping it.
    const quoted = ocReplyDraft ? ocMessages.some((item) => item.id === ocReplyDraft.messageId) : false;
    const message: OpenChatMessage = {
      id: uid(),
      roomId: ocRoom.id,
      seatId: ocMembership.memberId,
      userNumber: ocMembership.userNumber,
      senderName: myHandleLabel,
      ...replyFields(quoted ? ocReplyDraft : null),
      text: maskBannedWords(text, ocRoom.bannedWords),
      kind: "text",
      sentAt: Date.now(),
    };
    ocAppendMessage(ocRoom.id, message);
    ocMutate((current) => {
      current.lastSentAt[ocRoom.id] = Date.now();
    });
    setOcComposerText("");
    setOcReplyDraft(null);
    ocDeliver(ocRoom.id, { type: "oc-msg", roomCode: ocRoom.id, message });
  };

  /**
   * Renames this seat in the active room. The tag is kept when the nickname is
   * unchanged and re-rolled only when it would collide with the same nickname
   * already in the room, so members stay recognisable.
   */
  const ocRenameSelf = (raw: string) => {
    if (!ocRoom || !ocMembership) return;
    const nickname = sanitizeNickname(raw);
    if (!isValidNickname(nickname)) {
      setOcHint(t("oc.nicknameInvalid"));
      return;
    }
    const others = ocRoom.members
      .filter((member): member is typeof member & { nickname: string; tag: number } =>
        member.id !== ocMembership.memberId
        && typeof member.nickname === "string"
        && typeof member.tag === "number"
      )
      .map((member) => ({ nickname: member.nickname, tag: member.tag }));
    const clash = others.some((item) => item.nickname === nickname);
    const tag = clash ? nextTag(nickname, others) : ocMembership.tag ?? nextTag(nickname, others);
    const nextRoom: OpenChatRoom = {
      ...ocRoom,
      members: ocRoom.members.map((member) =>
        member.id === ocMembership.memberId ? { ...member, nickname, tag } : member
      ),
    };
    ocMutate((current) => {
      current.rooms[ocRoom.id] = nextRoom;
      const mine = current.membership[ocRoom.id];
      if (mine) current.membership[ocRoom.id] = { ...mine, nickname, tag };
    });
    ocBroadcast(ocRoom.id, roomToSyncPayload(nextRoom));
    setOcHint(t("oc.nicknameSaved"));
  };

  const beginReplyOpenChat = (message: OpenChatMessage) => {
    if (!active) return;
    // Threads stay one level deep: quoting a quote targets the thread root, so a
    // reply can never be orphaned by its own parent scrolling out of history.
    const root =
      message.replyTo && message.kind !== "system"
        ? ocMessages.find((item) => item.id === message.replyTo) ?? message
        : message;
    setOcReplyDraft(
      toReplyDraft(
        {
          id: root.id,
          senderId: root.seatId,
          senderName: root.senderName ?? myHandleLabel,
          text: root.text,
          kind: root.kind,
          sentAt: root.sentAt,
        },
        t("common.you"),
        root.seatId === ocMySeatId
      )
    );
  };

  const startLongPressOpenChat = (message: OpenChatMessage) => {
    longPressRef.current?.timer && window.clearTimeout(longPressRef.current.timer);
    const timer = window.setTimeout(() => {
      longPressRef.current = { timer: 0, fired: true };
      beginReplyOpenChat(message);
    }, 500);
    longPressRef.current = { timer, fired: false };
  };

  const ocPromote = (seatId: string) => {
    if (!ocRoom || !ocIsOwner) return;
    if (!canPromoteToAdmin(ocRoom)) {
      setOcHint(t("oc.adminLimit", { count: OPEN_CHAT_MAX_ADMINS }));
      return;
    }
    const target = ocRoom.members.find((member) => member.id === seatId);
    if (!target || target.role !== "member") return;
    const nextRoom: OpenChatRoom = {
      ...ocRoom,
      members: ocRoom.members.map((member) =>
        member.id === seatId ? { ...member, role: "admin" as const } : member
      ),
    };
    ocMutate((current) => {
      current.rooms[ocRoom.id] = nextRoom;
    });
    ocSystemNotice(ocRoom.id, t("oc.promoted", { name: seatLabel(target) }));
    ocBroadcast(ocRoom.id, roomToSyncPayload(nextRoom));
  };

  const ocDemote = (seatId: string) => {
    if (!ocRoom || !ocIsOwner) return;
    const target = ocRoom.members.find((member) => member.id === seatId);
    if (!target || target.role !== "admin") return;
    const nextRoom: OpenChatRoom = {
      ...ocRoom,
      members: ocRoom.members.map((member) =>
        member.id === seatId ? { ...member, role: "member" as const } : member
      ),
    };
    ocMutate((current) => {
      current.rooms[ocRoom.id] = nextRoom;
    });
    ocSystemNotice(ocRoom.id, t("oc.demoted", { name: seatLabel(target) }));
    ocBroadcast(ocRoom.id, roomToSyncPayload(nextRoom));
  };

  const ocKick = (seatId: string) => {
    if (!ocRoom || !ocCanModerate) return;
    if (seatId === ocMySeatId) return;
    const target = ocRoom.members.find((member) => member.id === seatId);
    if (!target) return;
    // Ban the peer id so the same device cannot walk straight back in.
    ocMutate((current) => {
      const list = current.bans[ocRoom.id] ?? [];
      if (!list.includes(target.peerId)) {
        current.bans[ocRoom.id] = [...list, target.peerId].slice(-500);
      }
    });
    ocRemoveSeat(ocRoom.id, seatId, ocIsOwner ? t("oc.kickedByOwnerVerb") : t("oc.kickedByAdminVerb"));
  };

  const ocUpdateSettings = (patch: {
    name?: string;
    topic?: string;
    rules?: string;
    bannedWords?: string[];
  }) => {
    if (!ocRoom || !ocCanModerate) return;
    const nextRoom: OpenChatRoom = {
      ...ocRoom,
      name: patch.name ?? ocRoom.name,
      topic: patch.topic ?? ocRoom.topic,
      rules: patch.rules ?? ocRoom.rules,
      bannedWords: patch.bannedWords ? normalizeBannedWords(patch.bannedWords) : ocRoom.bannedWords,
    };
    ocMutate((current) => {
      current.rooms[ocRoom.id] = nextRoom;
    });
    ocSyncRoom(ocRoom.id);
    setOcSettingsOpen(false);
    setOcHint(t("oc.settingsSaved"));
  };

  const ocLeaveRoom = () => {
    if (!ocRoom || !ocMembership) return;
    const seat = ocMembership.memberId;
    ocBrowserBroadcastLeave(ocRoom.id, seat);
    if (ocIsOwner) {
      const remaining = ocRoom.members.filter((member) => member.id !== seat);
      if (remaining.length > 0) {
        const { room: nextRoom } = removeRoomMember(ocRoom, seat);
        ocMutate((current) => {
          current.rooms[ocRoom.id] = nextRoom;
        });
        ocBroadcast(ocRoom.id, roomToSyncPayload(nextRoom));
      }
    } else {
      // Remove our seat from the roster we already hold, then tell the host.
      const nextRoom: OpenChatRoom = { ...ocRoom, members: ocRoom.members.filter((m) => m.id !== seat) };
      ocMutate((current) => {
        current.rooms[ocRoom.id] = nextRoom;
      });
      ocSendToSeat(ocRoom.id, ocRoom.members.find((m) => m.role === "owner")?.peerId ?? "", {
        type: "oc-leave",
        roomCode: ocRoom.id,
        seatId: seat,
        peerId: ocMembership.peerId,
      });
      ocBroadcast(ocRoom.id, roomToSyncPayload(nextRoom));
    }
    ocLeaveRoomLocally(ocRoom.id, "You left the room.");
  };

  const ocDeleteRoom = () => {
    if (!ocRoom || !ocIsOwner) return;
    ocBroadcast(ocRoom.id, { type: "oc-remove", roomCode: ocRoom.id, seatId: "" });
    ocLeaveRoomLocally(ocRoom.id, "Room deleted.");
  };

  /** Announces the leave to the host before the transport tears down. */
  const ocBrowserBroadcastLeave = (roomId: string, seatId: string) => {
    const room = ocRoomSnapshot(roomId);
    if (!room) return;
    const hostSeat = room.members.find((member) => member.role === "owner");
    if (!hostSeat) return;
    const conn = ocConnectionTo(hostSeat.peerId);
    if (conn) {
      conn.send({
        packet: { type: "oc-leave", roomCode: roomId, seatId, peerId: "" } satisfies OpenChatPacket,
        from: activeIdRef.current,
      });
    }
  };

  /* -------------------------------- transport ----------------------------- */

  const openConnFor = useCallback((ownerId: string, peerId: string) => {
    const friend = (dataRef.current.friends[ownerId] ?? []).find((item) => item.peerId === peerId);
    if (!friend || friend.relation !== "active") return undefined;
    const conn = connectionsRef.current.get(peerId);
    return conn?.open ? conn : undefined;
  }, []);

  const myPeerId = useCallback((ownerId: string) => {
    return dataRef.current.accounts.find((account) => account.id === ownerId)?.peerId ?? "";
  }, []);

  const forwardGroupPacket = useCallback((ownerId: string, packet: Packet & Hop, group: Group) => {
    const me = myPeerId(ownerId);
    const nextHops = (packet.hops ?? 0) + 1;
    const pending: string[] = [];
    if (nextHops <= MAX_HOPS) {
      group.members.forEach((member) => {
        if (member.id === ownerId || member.peerId === me || member.peerId === packet.via) return;
        const conn = openConnFor(ownerId, member.peerId);
        if (conn) conn.send({ ...packet, hops: nextHops, via: me } satisfies Packet & Hop);
        else pending.push(member.id);
      });
    }
    return pending;
  }, [myPeerId, openConnFor]);

  const flushForConnection = useCallback((conn: DataConnection, ownerId: string) => {
    const snapshot = dataRef.current;
    const friend = (snapshot.friends[ownerId] ?? []).find((item) => item.peerId === conn.peer);
    if (!friend || friend.relation === "blocked") return;
    const me = snapshot.accounts.find((account) => account.id === ownerId)?.peerId ?? "";

    const direct = snapshot.messages[ownerId]?.[friend.id] ?? [];
    direct.filter((message) => message.status === "queued" && message.kind !== "deletion-log").forEach((message) => {
      conn.send({ type: "chat", message: { ...message, status: "sent" } } satisfies Packet);
    });

    const delivered: string[] = [];
    const handedOff: string[] = [];
    Object.values(snapshot.messages[ownerId] ?? {}).flat().forEach((message) => {
      if (!message.pendingFor?.length) return;
      const group = (snapshot.groups[ownerId] ?? []).find((item) => item.id === message.chatId);
      if (!group) return;
      const isTarget = message.pendingFor.includes(friend.id);
      if (!isTarget && !group.members.some((member) => member.id === friend.id)) return;
      conn.send({ type: "group-chat", message: { ...message, status: "sent" }, group, hops: 1, via: me } satisfies Packet & Hop);
      (isTarget ? delivered : handedOff).push(message.id);
    });

    snapshot.outbox.filter((item) => item.ownerId === ownerId && item.toId === friend.id).forEach((item) => {
      conn.send({ type: "control", eventId: item.id, senderId: ownerId, action: item.action, payload: item.payload } satisfies Packet);
    });

    const deletionJobs = snapshot.groupDeletions[ownerId] ?? [];
    const resolvedJobIds: string[] = [];
    if (deletionJobs.length) {
      const ownerGroups = snapshot.groups[ownerId] ?? [];
      deletionJobs.forEach((job) => {
        const jobGroup = ownerGroups.find((item) => item.id === job.groupId);
        if (!jobGroup || !jobGroup.members.some((member) => member.id === friend.id)) return;
        const payload: DeletionPayload = { chatId: job.groupId, scope: "group", entries: job.entries };
        conn.send({ type: "group-control", eventId: uid(), senderId: job.senderId, action: "messages-deleted", payload, group: jobGroup, hops: 0, via: me } satisfies Packet & Hop);
        if (job.pendingFor.includes(friend.id)) resolvedJobIds.push(job.id);
      });
    }

    mutate((draft) => {
      const thread = draft.messages[ownerId]?.[friend.id] ?? [];
      thread.forEach((message) => { if (message.status === "queued" && message.kind !== "deletion-log") message.status = "sent"; });
      Object.values(draft.messages[ownerId] ?? {}).flat().forEach((message) => {
        if (handedOff.includes(message.id)) {
          message.pendingFor = [];
          message.status = "sent";
          return;
        }
        if (!delivered.includes(message.id)) return;
        message.pendingFor = (message.pendingFor ?? []).filter((id) => id !== friend.id);
        if (message.pendingFor.length === 0) message.status = "sent";
      });
      if (resolvedJobIds.length) {
        draft.groupDeletions[ownerId] = (draft.groupDeletions[ownerId] ?? [])
          .map((job) => (resolvedJobIds.includes(job.id)
            ? { ...job, pendingFor: job.pendingFor.filter((id) => id !== friend.id) }
            : job))
          .filter((job) => job.pendingFor.length > 0);
      }
    });
  }, [mutate]);

  openHandlerRef.current = (conn, ownerId) => {
    const profile = dataRef.current.accounts.find((account) => account.id === ownerId);
    if (!profile) return;
    conn.send({
      type: "hello",
      profile,
      hidden: document.hidden,
      avatarImage: profile.avatarImage || null,
    } satisfies Packet);
    flushForConnection(conn, ownerId);
  };

  packetHandlerRef.current = (packet, conn, ownerId) => {
    const snapshot = dataRef.current;
    const ownerFriends = snapshot.friends[ownerId] ?? [];
    const neighbour = ownerFriends.find((item) => item.peerId === conn.peer);
    if (!neighbour) {
      conn.close();
      return;
    }

    if (packet.type === "hello") {
      if (neighbour.relation === "blocked") {
        conn.send({ type: "friend-block", senderId: ownerId } satisfies Packet);
        window.setTimeout(() => conn.close(), 80);
        return;
      }
      if (packet.hidden !== undefined) {
        setPeerHidden((prev) => ({ ...prev, [conn.peer]: packet.hidden! }));
      }
      if (packet.avatarImage) {
        setEphemeralAvatars((prev) => ({ ...prev, [packet.profile.id]: packet.avatarImage! }));
      }
      mutate((draft) => {
        const target = (draft.friends[ownerId] ?? []).find((item) => item.id === packet.profile.id);
        if (target) {
          target.nickname = packet.profile.nickname;
          target.bio = packet.profile.bio;
          target.color = packet.profile.color;
        }
      });
      flushForConnection(conn, ownerId);
      return;
    }

    if (neighbour.relation !== "active") return;

    if (packet.type === "visibility") {
      setPeerHidden((prev) => ({ ...prev, [conn.peer]: packet.hidden }));
      return;
    }

    if (packet.type === "avatar-share") {
      setEphemeralAvatars((prev) => {
        if (!packet.avatarImage) {
          const next = { ...prev };
          delete next[packet.senderId];
          return next;
        }
        return { ...prev, [packet.senderId]: packet.avatarImage };
      });
      return;
    }

    if (packet.type === "square-post") {
      // Bucket relay: store it now, hand it on if the square is in view.
      squareReceiveRef.current?.(packet.post);
      return;
    }

    if (packet.type === "chat") {
      if (packet.message.senderId !== neighbour.id) return;
      appendMessage(ownerId, { ...packet.message, chatId: neighbour.id, status: "sent", pendingFor: [] });
      conn.send({ type: "message-ack", messageId: packet.message.id } satisfies Packet);
      return;
    }

    if (packet.type === "group-chat") {
      const group = packet.group;
      if (!group || !group.members.some((member) => member.id === ownerId)) return;
      if (!group.members.some((member) => member.id === packet.message.senderId)) return;
      upsertIncomingGroup(ownerId, group);
      if (hasMessage(ownerId, packet.message.chatId, packet.message.id)) {
        conn.send({ type: "message-ack", messageId: packet.message.id } satisfies Packet);
        return;
      }
      const pending = forwardGroupPacket(ownerId, packet, group);
      appendMessage(ownerId, { ...packet.message, status: "sent", pendingFor: pending });
      conn.send({ type: "message-ack", messageId: packet.message.id } satisfies Packet);
      return;
    }

    if (packet.type === "group-control") {
      const group = packet.group;
      if (!group || !group.members.some((member) => member.id === ownerId)) return;
      if (packet.action === "messages-deleted") {
        const senderName = group.members.find((member) => member.id === packet.senderId)?.nickname ?? neighbour.nickname;
        const payload = packet.payload as DeletionPayload;
        const changed = applyDeletionLogs(ownerId, packet.senderId, senderName, payload);
        if (changed) {
          const stillPending = forwardGroupPacket(ownerId, packet, group);
          if (stillPending.length) queueGroupDeletion(ownerId, group.id, packet.senderId, senderName, payload.entries, stillPending);
        }
      }
      return;
    }

    if (packet.type === "message-ack") {
      mutate((draft) => {
        Object.values(draft.messages[ownerId] ?? {}).flat().forEach((message) => {
          if (message.id === packet.messageId) message.status = "sent";
        });
      });
      return;
    }

    if (packet.type === "typing") {
      const localChatId = packet.scope === "group" ? packet.chatId : neighbour.id;
      setTyping((current) => ({ ...current, [neighbour.id]: { chatId: localChatId, at: Date.now() } }));
      return;
    }

    if (packet.type === "read") {
      if (packet.chatId !== ownerId || packet.senderId !== neighbour.id) return;
      mutate((draft) => {
        ensureOwnerBuckets(draft, ownerId);
        const previous = draft.receipts[ownerId][neighbour.id] ?? 0;
        if (packet.upTo > previous) draft.receipts[ownerId][neighbour.id] = packet.upTo;
      });
      return;
    }

    if (packet.type === "friend-block") {
      mutate((draft) => {
        const friend = (draft.friends[ownerId] ?? []).find((item) => item.id === packet.senderId);
        if (friend && friend.relation !== "blocked") friend.relation = "blockedByThem";
      });
      setToast(t("toast.blockedByFriend"));
      window.setTimeout(() => conn.close(), 80);
      return;
    }

    if (packet.type === "friend-unblock") {
      mutate((draft) => {
        const friend = (draft.friends[ownerId] ?? []).find((item) => item.id === packet.senderId);
        if (friend?.relation === "blockedByThem") friend.relation = "active";
      });
      return;
    }

    if (packet.type === "delete-request") {
      if (packet.senderId !== neighbour.id) return;
      mutate((draft) => {
        const target = (draft.friends[ownerId] ?? []).find((item) => item.id === packet.senderId);
        if (target) target.deleteRequest = { id: packet.requestId, direction: "in", requestedAt: Date.now() };
      });
      if (ownerId === activeIdRef.current) setIncomingDelete({ friendId: neighbour.id, requestId: packet.requestId });
      return;
    }

    if (packet.type === "delete-reject") {
      mutate((draft) => {
        const friend = (draft.friends[ownerId] ?? []).find((item) => item.id === packet.senderId);
        if (friend?.deleteRequest?.id === packet.requestId) delete friend.deleteRequest;
      });
      setToast(t("toast.keptConnection"));
      return;
    }

    if (packet.type === "delete-confirm") {
      removeFriendLocally(ownerId, packet.senderId);
      setToast(t("toast.deletedConnection"));
      return;
    }

    if (packet.type === "purge-request") {
      if (packet.senderId !== neighbour.id) return;
      if (ownerId === activeIdRef.current) setIncomingPurge({ friendId: neighbour.id, requestId: packet.requestId });
      return;
    }

    if (packet.type === "purge-reject") {
      setToast(t("toast.purgeDeclined"));
      return;
    }

    if (packet.type === "purge-confirm") {
      mutate((draft) => {
        if (draft.messages[ownerId]) delete draft.messages[ownerId][packet.senderId];
      });
      forgetChatMeta(ownerId, packet.senderId);
      setToast(t("toast.purgeDone"));
      return;
    }

    if (packet.type === "control") {
      if (packet.action === "group-sync") {
        const group = packet.payload as Group;
        if (group.members.some((member) => member.id === ownerId)) upsertIncomingGroup(ownerId, group);
        else mutate((draft) => { draft.groups[ownerId] = (draft.groups[ownerId] ?? []).filter((item) => item.id !== group.id); });
      }
      if (packet.action === "group-delete") {
        const groupId = String(packet.payload);
        mutate((draft) => {
          draft.groups[ownerId] = (draft.groups[ownerId] ?? []).filter((group) => group.id !== groupId);
          if (draft.messages[ownerId]) delete draft.messages[ownerId][groupId];
          draft.groupDeletions[ownerId] = (draft.groupDeletions[ownerId] ?? []).filter((job) => job.groupId !== groupId);
        });
        forgetChatMeta(ownerId, groupId);
      }
      if (packet.action === "group-leave") {
        const groupId = String(packet.payload);
        const ownerGroup = (snapshot.groups[ownerId] ?? []).find((group) => group.id === groupId);
        if (ownerGroup?.creatorId === ownerId) {
          const updated = { ...ownerGroup, members: ownerGroup.members.filter((member) => member.id !== packet.senderId) };
          upsertIncomingGroup(ownerId, updated);
          ownerFriends
            .filter((friend) => updated.members.some((member) => member.id === friend.id))
            .forEach((friend) => queueControl(ownerId, friend, "group-sync", updated));
        }
      }
      if (packet.action === "messages-deleted") {
        applyDeletionLogs(ownerId, packet.senderId, neighbour.nickname, packet.payload as DeletionPayload);
      }
      if (packet.action === "friend-removed") {
        removeFriendLocally(ownerId, packet.senderId);
        setToast(t("friend.removedOffline", { name: neighbour.nickname }));
      }
      conn.send({ type: "control-ack", eventId: packet.eventId } satisfies Packet);
      return;
    }

    if (packet.type === "control-ack") {
      mutate((draft) => { draft.outbox = draft.outbox.filter((item) => item.id !== packet.eventId); });
      return;
    }

    if (packet.type === "account-deleted") {
      const gone = ownerFriends.find((item) => item.id === packet.senderId);
      if (gone && gone.peerId === packet.peerId) {
        removeFriendLocally(ownerId, packet.senderId);
        setToast(t("friend.accountDeleted", { name: gone.nickname }));
      }
      conn.send({ type: "account-deleted-ack", senderId: ownerId } satisfies Packet);
      return;
    }
  };

  useEffect(() => {
    if (!active) {
      setNetworkState("offline");
      return;
    }
    let disposed = false;
    let currentPeer: Peer | null = null;
    let idRetryTimer: number | null = null;
    setNetworkState("connecting");
    setOnlinePeers(new Set());
    setPeerHidden({});
    setEphemeralAvatars({});
    connectionsRef.current.clear();

    const attachConnection = (conn: DataConnection) => {
      conn.on("open", () => {
        if (disposed) return;
        const existing = connectionsRef.current.get(conn.peer);
        if (existing?.open && existing !== conn) {
          conn.close();
          return;
        }
        connectionsRef.current.set(conn.peer, conn);
        setOnlinePeers((current) => new Set(current).add(conn.peer));
        mutate((draft) => {
          ensureOwnerBuckets(draft, active.id);
          const seen = draft.friends[active.id].find((item) => item.peerId === conn.peer);
          if (seen) draft.presence[active.id][seen.id] = Date.now();
        });
        // Send our visibility state and active custom avatar immediately
        conn.send({ type: "visibility", senderId: active.id, hidden: document.hidden } satisfies Packet);
        if (active.avatarImage) {
          conn.send({ type: "avatar-share", senderId: active.id, avatarImage: active.avatarImage } satisfies Packet);
        }
        openHandlerRef.current?.(conn, active.id);
      });
      conn.on("data", (payload) => packetHandlerRef.current?.(payload as Packet, conn, active.id));
      conn.on("close", () => {
        if (connectionsRef.current.get(conn.peer) === conn) connectionsRef.current.delete(conn.peer);
        setOnlinePeers((current) => {
          const next = new Set(current);
          next.delete(conn.peer);
          return next;
        });
        setPeerHidden((current) => {
          const next = { ...current };
          delete next[conn.peer];
          return next;
        });
        const friend = dataRef.current.friends[activeIdRef.current]?.find((item) => item.peerId === conn.peer);
        if (friend) {
          setEphemeralAvatars((prev) => {
            if (!prev[friend.id]) return prev;
            const next = { ...prev };
            delete next[friend.id];
            return next;
          });
        }
      });
      conn.on("error", () => undefined);
      return conn;
    };

    const connectTo = (peerId: string) => {
      if (!currentPeer?.open || disposed) return null;
      const existing = connectionsRef.current.get(peerId);
      if (existing?.open) return existing;
      return attachConnection(currentPeer.connect(peerId, { reliable: true, metadata: { kind: "friend", from: active.id } }));
    };
    connectToRef.current = connectTo;

    const connectFriends = () => {
      const currentFriends = dataRef.current.friends[active.id] ?? [];
      currentFriends.forEach((friend) => {
        if (friend.relation !== "active") return;
        const ordered = active.peerId < friend.peerId;
        if (!ordered && !forceDialRef.current.has(friend.peerId)) return;
        if (connectTo(friend.peerId)?.open) forceDialRef.current.delete(friend.peerId);
      });
    };

    const reconnectTimer = window.setInterval(connectFriends, 7000);

    const spawn = (attempt: number) => {
      if (disposed) return;
      const peer = new Peer(active.peerId, { debug: 0 });
      currentPeer = peer;
      peerRef.current = peer;

      peer.on("open", () => {
        if (disposed || currentPeer !== peer) return;
        setNetworkState("online");
        connectFriends();
      });
      peer.on("connection", attachConnection);
      peer.on("disconnected", () => {
        if (disposed || currentPeer !== peer) return;
        setNetworkState("offline");
        window.setTimeout(() => {
          if (!disposed && currentPeer === peer && !peer.destroyed) {
            try { peer.reconnect(); } catch { /* ignore */ }
          }
        }, 2500);
      });
      peer.on("error", (error) => {
        if (disposed || currentPeer !== peer) return;
        if (error.type === "unavailable-id") {
          setNetworkState("offline");
          if (attempt < 5) {
            idRetryTimer = window.setTimeout(() => {
              if (disposed) return;
              peer.destroy();
              spawn(attempt + 1);
            }, 2000 * (attempt + 1));
          } else {
            setToast(t("toast.onlineIdTaken"));
          }
        } else if (["network", "server-error", "socket-error", "socket-closed"].includes(error.type)) {
          setNetworkState("offline");
        }
      });
    };

    spawn(0);

    return () => {
      disposed = true;
      if (idRetryTimer !== null) window.clearTimeout(idRetryTimer);
      window.clearInterval(reconnectTimer);
      connectionsRef.current.forEach((conn) => conn.close());
      connectionsRef.current.clear();
      connectToRef.current = null;
      forceDialRef.current.clear();
      currentPeer?.destroy();
      if (peerRef.current === currentPeer) peerRef.current = null;
    };
  }, [active?.id, active?.peerId]);

  const pendingNotices = useMemo(
    () => data.tombstones.reduce((sum, tombstone) => sum + tombstone.targets.length, 0),
    [data.tombstones]
  );
  const tombstoneSignature = `${data.tombstones.map((item) => `${item.peerId}:${item.targets.map((target) => target.peerId).join(",")}`).join("|")}#${notifyTick}`;

  useEffect(() => {
    if (!data.tombstones.length) return;
    let cancelled = false;
    const peers: Peer[] = [];
    const timers: number[] = [];
    const inFlight = new Set<string>();

    const settle = (tombstonePeerId: string, targetPeerId: string) => {
      mutate((draft) => {
        const marker = draft.tombstones.find((item) => item.peerId === tombstonePeerId);
        if (marker) marker.targets = marker.targets.filter((item) => item.peerId !== targetPeerId);
        draft.tombstones = draft.tombstones.filter((item) => item.targets.length > 0);
      });
      setDeliveredNotices((n) => n + 1);
    };

    const notifyTargets = (peer: Peer, tombstone: Tombstone) => {
      const current = dataRef.current.tombstones.find((item) => item.peerId === tombstone.peerId);
      current?.targets.forEach((target) => {
        if (inFlight.has(target.peerId)) return;
        inFlight.add(target.peerId);
        let conn: DataConnection;
        try {
          conn = peer.connect(target.peerId, { reliable: true, metadata: { kind: "account-deletion" } });
        } catch {
          inFlight.delete(target.peerId);
          return;
        }
        const release = () => {
          inFlight.delete(target.peerId);
          window.clearTimeout(giveUp);
          try { conn.close(); } catch { /* ignore */ }
        };
        const giveUp = window.setTimeout(release, 9000);
        conn.on("open", () => {
          if (cancelled) return release();
          conn.send({ type: "account-deleted", senderId: tombstone.accountId, peerId: tombstone.peerId } satisfies Packet);
        });
        conn.on("data", (payload) => {
          if ((payload as Packet).type !== "account-deleted-ack") return;
          release();
          settle(tombstone.peerId, target.peerId);
          setToast(t("toast.formerFriendTold"));
        });
        conn.on("error", release);
        conn.on("close", () => inFlight.delete(target.peerId));
      });
    };

    const peer = new Peer("", { debug: 0 });
    peers.push(peer);
    peer.on("open", () => {
      if (cancelled) return;
      setNoticeState("online");
      const run = () => {
        if (cancelled) return;
        dataRef.current.tombstones.forEach((tombstone) => notifyTargets(peer, tombstone));
      };
      run();
      timers.push(window.setInterval(run, 20000));
    });
    peer.on("disconnected", () => {
      if (cancelled) return;
      setNoticeState("retrying");
      try { peer.reconnect(); } catch { /* ignore */ }
    });
    peer.on("error", () => {
      if (!cancelled) setNoticeState("retrying");
    });

    return () => {
      cancelled = true;
      timers.forEach((id) => { window.clearInterval(id); window.clearTimeout(id); });
      peers.forEach((item) => { try { item.destroy(); } catch { /* ignore */ } });
    };
  }, [tombstoneSignature, mutate]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: atBottom ? "smooth" : "auto", block: "end" });
  }, [messages.length, selected, atBottom]);

  useEffect(() => {
    setSelected("");
    setMobileChat(false);
    setAccountMenu(false);
    setEphemeralAvatars({});
    setPeerHidden({});
  }, [activeId]);

  useEffect(() => {
    setSelectionMode(false);
    setCheckedMessages([]);
    setShowEmoji(false);
    setAtBottom(true);
  }, [selected]);

  /* -------------------------------- actions ------------------------------- */

  const notify = (text: string) => setToast(text);

  const handleCopy = (text: string, label = "Copied") => {
    if (!text) return;
    copyText(text).then((ok) => notify(ok ? label : t("common.copyFailed")));
  };

  /** Records Terms acceptance for a brand-new identity at creation time. */
  const recordTermsFor = (accountId: string) => {
    const next = acceptTerms(loadTerms().records, accountId);
    setTerms(next);
    saveTerms(next);
  };

  const createFirstAccount = (profile: Profile) => {
    mutate((draft) => {
      draft.accounts.push(profile);
      ensureOwnerBuckets(draft, profile.id);
    });
    if (onboardingTermsAccepted) recordTermsFor(profile.id);
    setActiveId(profile.id);
  };

  const createAdditionalAccount = (profile: Profile) => {
    if (dataRef.current.accounts.length >= 5) return;
    mutate((draft) => {
      draft.accounts.push(profile);
      ensureOwnerBuckets(draft, profile.id);
    });
    // The create dialog requires its own consent checkbox, so record it here
    // rather than prompting a second time straight afterwards.
    recordTermsFor(profile.id);
    setActiveId(profile.id);
    setModal(null);
    notify(t("identity.created"));
  };

  const saveProfile = (nickname: string, bio: string, avatarImage: string | null) => {
    if (!active) return;
    const currentAccount = active;
    mutate((draft) => {
      const account = draft.accounts.find((item) => item.id === currentAccount.id);
      if (!account) return;
      account.nickname = nickname;
      account.bio = bio;
      account.avatarImage = avatarImage || undefined;
      Object.keys(draft.groups).forEach((ownerId) => {
        draft.groups[ownerId] = draft.groups[ownerId].map((group) => ({
          ...group,
          members: group.members.map((member) => member.id === currentAccount.id ? { ...member, nickname, bio, avatarImage: avatarImage || undefined } : member),
        }));
      });
    });
    connectionsRef.current.forEach((conn) => {
      if (conn.open) {
        conn.send({ type: "hello", profile: { ...currentAccount, nickname, bio, avatarImage: avatarImage || undefined } } satisfies Packet);
        conn.send({ type: "avatar-share", senderId: currentAccount.id, avatarImage: avatarImage || null } satisfies Packet);
      }
    });
    setModal(null);
    notify(t("identity.saved"));
  };

  const deleteActiveAccount = () => {
    if (!active) return;
    const accountId = active.id;
    const targets = (data.friends[accountId] ?? []).map((friend) => ({ id: friend.id, peerId: friend.peerId }));
    connectionsRef.current.forEach((conn) => {
      if (conn.open) conn.send({ type: "account-deleted", senderId: accountId, peerId: active.peerId } satisfies Packet);
    });
    mutate((draft) => {
      if (targets.length) draft.tombstones.push({ accountId, peerId: active.peerId, targets });
      draft.accounts = draft.accounts.filter((account) => account.id !== accountId);
      delete draft.friends[accountId];
      delete draft.messages[accountId];
      delete draft.groups[accountId];
      delete draft.receipts[accountId];
      delete draft.presence[accountId];
      delete draft.groupDeletions[accountId];
      draft.outbox = draft.outbox.filter((item) => item.ownerId !== accountId);
      Object.keys(draft.friends).forEach((ownerId) => {
        draft.friends[ownerId] = draft.friends[ownerId].filter((friend) => friend.id !== accountId);
      });
      Object.keys(draft.groups).forEach((ownerId) => {
        const removedGroupIds = draft.groups[ownerId].filter((group) => group.creatorId === accountId).map((group) => group.id);
        draft.groups[ownerId] = draft.groups[ownerId]
          .filter((group) => group.creatorId !== accountId)
          .map((group) => ({ ...group, members: group.members.filter((member) => member.id !== accountId) }));
        removedGroupIds.forEach((groupId) => { if (draft.messages[ownerId]) delete draft.messages[ownerId][groupId]; });
      });
      Object.keys(draft.groupDeletions).forEach((ownerId) => {
        draft.groupDeletions[ownerId] = (draft.groupDeletions[ownerId] ?? [])
          .map((job) => ({ ...job, pendingFor: job.pendingFor.filter((id) => id !== accountId) }))
          .filter((job) => job.pendingFor.length > 0);
      });
    });
    setDrafts((prev) => { const next = { ...prev }; delete next[accountId]; return next; });
    setReadState((prev) => { const next = { ...prev }; delete next[accountId]; return next; });
    setActiveId(data.accounts.find((account) => account.id !== accountId)?.id ?? "");
    setModal(null);
    notify(targets.length ? t("identity.deletedWithNotices") : t("identity.deleted"));
  };

  const eraseDevice = () => {
    connectionsRef.current.forEach((conn) => conn.close());
    connectionsRef.current.clear();
    // The square is memory-only, so erasing the device has to drop it too.
    clearSquareMemory();
    [STORAGE_KEY, DRAFTS_KEY, READ_KEY, THEME_KEY, LINKS_KEY, LONG_MSG_KEY, SHOW_ICONS_KEY].forEach((key) => safeStorageRemove(key));
    safeSessionRemove(SESSION_KEY);
    removeTerms();
    setTerms({ version: 1, records: [] });
    setData(emptyData());
    setDrafts({});
    setReadState({});
    setActiveId("");
    setSelected("");
    setModal(null);
    notify(t("toast.erasedAll"));
  };

  const finishInvite = useCallback((profile: Profile) => {
    const owner = dataRef.current.accounts.find((account) => account.id === activeIdRef.current);
    if (!owner) return;
    if (profile.id === owner.id) {
      setInviteStatus(t("add.cannotAddSelf"));
      return;
    }
    const localIdentity = dataRef.current.accounts.find((account) => account.id === profile.id);
    if (localIdentity) {
      mutate((draft) => {
        ensureOwnerBuckets(draft, owner.id);
        ensureOwnerBuckets(draft, localIdentity.id);
        if (!draft.friends[owner.id].some((friend) => friend.id === localIdentity.id)) {
          draft.friends[owner.id].push({ ...localIdentity, addedAt: Date.now(), relation: "active" });
        }
        if (!draft.friends[localIdentity.id].some((friend) => friend.id === owner.id)) {
          draft.friends[localIdentity.id].push({ ...owner, addedAt: Date.now(), relation: "active" });
        }
      });
    } else {
      addOrUpdateFriend(owner.id, profile);
    }
    setInviteStatus(t("add.connectedName", { name: profile.nickname }));
    notify(t("add.friendNow", { name: profile.nickname }));
    if (owner.peerId < profile.peerId) window.setTimeout(() => connectToRef.current?.(profile.peerId), 300);
  }, [addOrUpdateFriend, mutate]);

  const generateInvite = useCallback(() => {
    const owner = dataRef.current.accounts.find((account) => account.id === activeIdRef.current);
    if (!owner) return;
    invitePeerRef.current?.destroy();
    const code = makeCode("friend");
    setInviteCode(code);
    setInviteStatus(t("add.openingShort"));
    const invitePeer = new Peer(`${INVITE_PREFIX}${code}`, { debug: 0 });
    invitePeerRef.current = invitePeer;
    invitePeer.on("open", () => setInviteStatus(t("add.readyShort")));
    invitePeer.on("connection", (conn) => {
      conn.on("open", () => conn.send({ type: "invite-intro", profile: owner } satisfies Packet));
      conn.on("data", (payload) => {
        const packet = payload as Packet;
        if (packet.type === "invite-intro") finishInvite(packet.profile);
      });
    });
    invitePeer.on("error", (error) => {
      if (error.type === "unavailable-id") {
        setInviteStatus(t("add.busyShort"));
        window.setTimeout(generateInvite, 300);
      } else setInviteStatus(t("add.failedShort"));
    });
  }, [finishInvite]);

  const joinInvite = (code: string) => {
    const owner = dataRef.current.accounts.find((account) => account.id === activeIdRef.current);
    const peer = peerRef.current;
    if (!owner || !peer?.open) {
      setInviteStatus(t("add.offline"));
      return;
    }
    setInviteStatus(t("add.lookingShort"));
    const conn = peer.connect(`${INVITE_PREFIX}${code}`, { reliable: true, metadata: { kind: "invite" } });
    const timeout = window.setTimeout(() => {
      if (!conn.open) {
        setInviteStatus(t("add.notFoundShort"));
        conn.close();
      }
    }, 9000);
    conn.on("open", () => {
      window.clearTimeout(timeout);
      conn.send({ type: "invite-intro", profile: owner } satisfies Packet);
    });
    conn.on("data", (payload) => {
      const packet = payload as Packet;
      if (packet.type === "invite-intro") finishInvite(packet.profile);
    });
    conn.on("error", () => setInviteStatus(t("add.connectionFailedShort")));
  };

  const closeAddDialog = () => {
    invitePeerRef.current?.destroy();
    invitePeerRef.current = null;
    setInviteCode("");
    setInviteStatus("");
    setModal(null);
  };

  const markAllRead = () => {
    if (!active) return;
    const threads = data.messages[active.id] ?? {};
    const stamps = Object.fromEntries(
      Object.entries(threads)
        .map(([chatId, list]) => [chatId, list.at(-1)?.sentAt ?? 0])
        .filter(([, at]) => (at as number) > 0)
    );
    if (!Object.keys(stamps).length) {
      notify(t("toast.nothingUnread"));
      return;
    }
    setReadState((prev) => ({ ...prev, [active.id]: { ...(prev[active.id] ?? {}), ...stamps } }));
    notify(t("toast.allRead"));
  };

  const exportConversation = () => {
    if (!active || !selectedChatId) return;
    const lines = messages.map((message) => {
      const who = message.senderId === active.id ? active.nickname : message.senderName;
      const stamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(message.sentAt);
      const body = message.kind === "deletion-log" ? t("messages.deletedBody") : message.kind === "sticker" ? t("export.sticker", { text: message.text }) : message.text;
      return `[${stamp}] ${who}: ${body}`;
    });
    const header = `Chasy P conversation export — ${conversationName}\nExported ${new Date().toLocaleString()}\n${"-".repeat(40)}\n`;
    try {
      const blob = new Blob([header + lines.join("\n") + "\n"], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Chasy_P-${conversationName.replace(/[^a-z0-9-_]+/gi, "_") || "conversation"}.txt`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(t("toast.exported"));
    } catch {
      notify(t("toast.exportTextBlocked"));
    }
  };

  const exportData = () => {
    try {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Chasy_P-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(t("toast.backupExported"));
    } catch {
      notify(t("toast.backupBlocked"));
    }
  };

  const applyImport = (raw: string) => {
    try {
      const parsed = normalizeData(JSON.parse(raw));
      if (!parsed.accounts.length) throw new Error("empty");
      safeStorageSet(STORAGE_KEY, JSON.stringify(parsed));
      safeStorageRemove(DRAFTS_KEY);
      safeStorageRemove(READ_KEY);
      setData(parsed);
      setDrafts({});
      setReadState({});
      setActiveId(parsed.accounts[0]?.id ?? "");
      setSelected("");
      setModal(null);
      setImportText("");
      notify(t("toast.restored"));
    } catch {
      notify(t("toast.importFailed"));
    }
  };

  const handleImportFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => applyImport(String(reader.result));
    reader.onerror = () => notify(t("toast.importReadFailed"));
    reader.readAsText(file);
  };

  const transferSnapshot = useCallback((): TransferPayload => ({
    kind: "chsyp-transfer",
    version: 1,
    data: dataRef.current,
    drafts: draftsRef.current,
    readState,
    theme,
    linksEnabled,
    longMessages,
    showFriendIcons,
  }), [readState, theme, linksEnabled, longMessages, showFriendIcons]);

  const applyTransfer = useCallback((payload: TransferPayload) => {
    const parsed = normalizeData(payload.data);
    if (!parsed.accounts.length) return false;
    safeStorageSet(STORAGE_KEY, JSON.stringify(parsed));
    safeStorageSet(DRAFTS_KEY, JSON.stringify(payload.drafts ?? {}));
    safeStorageSet(READ_KEY, JSON.stringify(payload.readState ?? {}));
    setData(parsed);
    setDrafts(payload.drafts ?? {});
    setReadState(payload.readState ?? {});
    if (["light", "dark", "system"].includes(payload.theme)) setTheme(payload.theme);
    if (typeof payload.linksEnabled === "boolean") setLinksEnabled(payload.linksEnabled);
    if (typeof payload.longMessages === "boolean") setLongMessages(payload.longMessages);
    if (typeof payload.showFriendIcons === "boolean") setShowFriendIcons(payload.showFriendIcons);
    setActiveId(parsed.accounts[0]?.id ?? "");
    setSelected("");
    notify(t("toast.transferReceived"));
    return true;
  }, []);

  /* ----------------------------- messaging ------------------------------- */

  const sendTypingSignal = useCallback(() => {
    const now = Date.now();
    if (now - lastTypingSent.current < 1500) return;
    lastTypingSent.current = now;
    const ownerId = activeIdRef.current;
    const snapshot = dataRef.current;
    if (!selectedChatId || !ownerId) return;
    const group = (snapshot.groups[ownerId] ?? []).find((item) => item.id === selectedChatId);
    if (group) {
      group.members.forEach((member) => {
        if (member.id === ownerId) return;
        openConnFor(ownerId, member.peerId)?.send({ type: "typing", senderId: ownerId, chatId: group.id, scope: "group" } satisfies Packet);
      });
      return;
    }
    const friend = (snapshot.friends[ownerId] ?? []).find((item) => item.id === selectedChatId);
    if (friend) openConnFor(ownerId, friend.peerId)?.send({ type: "typing", senderId: ownerId, chatId: friend.id, scope: "direct" } satisfies Packet);
  }, [selectedChatId, openConnFor]);

  const dispatchGroupMessage = (base: ChatMessage, group: Group) => {
    if (!active) return [];
    const me = active.peerId;
    const unreachable: string[] = [];
    group.members
      .filter((member) => member.id !== active.id)
      .forEach((member) => {
        const direct = openConnFor(active.id, member.peerId);
        if (direct) {
          direct.send({ type: "group-chat", message: { ...base, status: "sent" }, group, hops: 0, via: me } satisfies Packet & Hop);
          return;
        }
        const relay = group.members.find((other) => other.id !== active.id && other.id !== member.id && openConnFor(active.id, other.peerId));
        const relayConn = relay ? openConnFor(active.id, relay.peerId) : undefined;
        if (relayConn) relayConn.send({ type: "group-chat", message: { ...base, status: "sent" }, group, hops: 0, via: me } satisfies Packet & Hop);
        else unreachable.push(member.id);
      });
    return unreachable;
  };

  const sendMessage = (text: string, kind: "text" | "sticker") => {
    if (!active || (!selectedFriend && !selectedGroup) || !text.trim() || text.length > messageLimit) return;
    const base: ChatMessage = {
      id: uid(),
      chatId: selectedChatId,
      senderId: active.id,
      senderName: active.nickname,
      text: text.trim(),
      kind,
      sentAt: Date.now(),
      status: "queued",
      ...replyFields(replyDraft),
    };

    if (selectedFriend) {
      if (selectedFriend.relation !== "active") return;
      const conn = connectionsRef.current.get(selectedFriend.peerId);
      const canSend = Boolean(conn?.open);
      const message: ChatMessage = { ...base, status: canSend ? "sent" : "queued" };
      appendMessage(active.id, message);
      if (canSend && conn) conn.send({ type: "chat", message } satisfies Packet);
    } else if (selectedGroup) {
      const unreachable = dispatchGroupMessage(base, selectedGroup);
      appendMessage(active.id, { ...base, pendingFor: unreachable, status: unreachable.length ? "queued" : "sent" });
    }

    updateDraft("");
    setShowEmoji(false);
    setAtBottom(true);
  };

  useEffect(() => {
    setReplyDraft(null);
  }, [selectedChatId]);

  const submitMessage = (event: FormEvent) => {
    event.preventDefault();
    sendMessage(messageText, "text");
    setReplyDraft(null);
  };

  /**
   * Opens the Reply / Copy / Delete sheet. Used by right-click on desktop and a
   * ~500 ms press on touch, where a long press would otherwise start a text
   * selection instead.
   */
  const startLongPress = (message: ChatMessage) => {
    if (selectionMode) return;
    longPressRef.current?.timer && window.clearTimeout(longPressRef.current.timer);
    const timer = window.setTimeout(() => {
      longPressRef.current = { timer: 0, fired: true };
      setMessageActions(message);
    }, 500);
    longPressRef.current = { timer, fired: false };
  };

  const endLongPress = () => {
    const current = longPressRef.current;
    if (current?.timer) window.clearTimeout(current.timer);
    longPressRef.current = null;
  };

  const beginReply = (message: ChatMessage) => {
    if (!active) return;
    setReplyDraft(toReplyDraft(message, t("common.you"), message.senderId === active.id));
    setMessageActions(null);
    composerInputRef.current?.focus();
  };

  const broadcastDeletions = (removed: ChatMessage[]) => {
    if (!active) return;
    const authored = removed.filter((message) => message.senderId === active.id && message.kind !== "deletion-log");
    if (!authored.length) return;
    const entries = authored.map((message) => ({ id: message.id, sentAt: message.sentAt }));

    if (selectedFriend) {
      queueControl(active.id, selectedFriend, "messages-deleted", {
        chatId: selectedFriend.id,
        scope: "direct",
        entries,
      } satisfies DeletionPayload);
      return;
    }

    if (selectedGroup) {
      const payload: DeletionPayload = { chatId: selectedGroup.id, scope: "group", entries };
      const me = active.peerId;
      const unresolved: string[] = [];
      selectedGroup.members
        .filter((member) => member.id !== active.id)
        .forEach((member) => {
          const direct = openConnFor(active.id, member.peerId);
          if (direct) {
            direct.send({ type: "group-control", eventId: uid(), senderId: active.id, action: "messages-deleted", payload, group: selectedGroup, hops: 0, via: me } satisfies Packet & Hop);
            return;
          }
          const relay = selectedGroup.members.find((other) => other.id !== active.id && other.id !== member.id && openConnFor(active.id, other.peerId));
          const relayConn = relay ? openConnFor(active.id, relay.peerId) : undefined;
          if (relayConn) {
            relayConn.send({ type: "group-control", eventId: uid(), senderId: active.id, action: "messages-deleted", payload, group: selectedGroup, hops: 0, via: me } satisfies Packet & Hop);
            return;
          }
          unresolved.push(member.id);
        });
      if (unresolved.length) queueGroupDeletion(active.id, selectedGroup.id, active.id, active.nickname, entries, unresolved);
    }
  };

  const deleteCheckedMessages = () => {
    if (!active || !selectedChatId || !checkedMessages.length) return;
    const removed = messages.filter((message) => checkedMessages.includes(message.id));
    mutate((draft) => {
      const thread = draft.messages[active.id]?.[selectedChatId];
      if (!thread) return;
      draft.messages[active.id][selectedChatId] = thread.filter((message) => !checkedMessages.includes(message.id));
    });
    broadcastDeletions(removed);
    const authored = removed.filter((message) => message.senderId === active.id && message.kind !== "deletion-log").length;
    setCheckedMessages([]);
    setSelectionMode(false);
    notify(authored ? t("messages.deletedSummary", { deleted: removed.length, logs: authored }) : t("messages.deletedHereSummary", { deleted: removed.length }));
  };

  const deleteSingleMessage = (message: ChatMessage) => {
    if (!active || !selectedChatId) return;
    mutate((draft) => {
      const thread = draft.messages[active.id]?.[selectedChatId];
      if (!thread) return;
      draft.messages[active.id][selectedChatId] = thread.filter((item) => item.id !== message.id);
    });
    broadcastDeletions([message]);
    notify(message.kind === "deletion-log" ? t("messages.deleteLog") : t("friends.deletedMessage"));
  };

  const clearMyHistory = () => {
    if (!active || !selectedChatId) return;
    const removed = messages.slice();
    mutate((draft) => {
      if (draft.messages[active.id]) delete draft.messages[active.id][selectedChatId];
    });
    broadcastDeletions(removed);
    forgetChatMeta(active.id, selectedChatId);
    setModal(null);
    setSelectionMode(false);
    setCheckedMessages([]);
    notify(t("delete.historyCleared"));
  };

  const requestPurge = () => {
    if (!active || !selectedFriend) return;
    const conn = connectionsRef.current.get(selectedFriend.peerId);
    if (!conn?.open) {
      notify(t("toast.eraseBothOnline"));
      return;
    }
    conn.send({ type: "purge-request", requestId: uid(), senderId: active.id } satisfies Packet);
    setModal(null);
    notify(t("toast.purgeSent"));
  };

  const answerPurge = (accept: boolean) => {
    if (!active || !incomingPurge) return;
    const friend = friends.find((item) => item.id === incomingPurge.friendId);
    const conn = friend ? connectionsRef.current.get(friend.peerId) : undefined;
    if (!friend || !conn?.open) {
      notify(t("toast.friendMustBeOnline"));
      setIncomingPurge(null);
      return;
    }
    conn.send({
      type: accept ? "purge-confirm" : "purge-reject",
      requestId: incomingPurge.requestId,
      senderId: active.id,
    } as Packet);
    if (accept) {
      mutate((draft) => {
        if (draft.messages[active.id]) delete draft.messages[active.id][friend.id];
      });
      forgetChatMeta(active.id, friend.id);
    }
    setIncomingPurge(null);
    notify(accept ? t("toast.purgeBoth") : t("toast.purgeKept"));
  };

  const blockFriend = () => {
    if (!active || !selectedFriend) return;
    const conn = connectionsRef.current.get(selectedFriend.peerId);
    if (conn?.open) conn.send({ type: "friend-block", senderId: active.id } satisfies Packet);
    mutate((draft) => {
      const friend = (draft.friends[active.id] ?? []).find((item) => item.id === selectedFriend.id);
      if (friend) friend.relation = "blocked";
    });
    window.setTimeout(() => conn?.close(), 80);
    setModal(null);
    notify(t("toast.blocked"));
  };

  const unblockFriend = () => {
    if (!active || !selectedFriend) return;
    const peerId = selectedFriend.peerId;
    mutate((draft) => {
      const friend = (draft.friends[active.id] ?? []).find((item) => item.id === selectedFriend.id);
      if (friend) friend.relation = "active";
    });
    forceDialRef.current.add(peerId);
    const conn = connectToRef.current?.(peerId);
    if (conn?.open) {
      conn.send({ type: "friend-unblock", senderId: active.id } satisfies Packet);
      forceDialRef.current.delete(peerId);
    } else {
      conn?.on("open", () => {
        conn.send({ type: "friend-unblock", senderId: active.id } satisfies Packet);
        forceDialRef.current.delete(peerId);
      });
    }
    setModal(null);
    notify(t("toast.unblocked"));
  };

  const requestDeleteFriend = () => {
    if (!active || !selectedFriend) return;
    const requestedAt = Date.now();
    const requestId = uid();
    const conn = connectionsRef.current.get(selectedFriend.peerId);
    if (conn?.open) {
      conn.send({ type: "delete-request", requestId, senderId: active.id } satisfies Packet);
    }
    mutate((draft) => {
      const friend = (draft.friends[active.id] ?? []).find((item) => item.id === selectedFriend.id);
      if (friend) friend.deleteRequest = { id: requestId, direction: "out", requestedAt };
    });
    setModal(null);
    notify(conn?.open ? t("toast.deleteRequested") : t("toast.deleteRequestedOffline"));
  };

  /**
   * Finalize removal when friend has not gone online even once for 1 month
   * after the deletion request was submitted. Unilateral, no consent needed.
   */
  const finalizeTimedOutRemoval = (friend: Friend) => {
    if (!active) return;
    const name = friend.nickname;
    queueControl(active.id, friend, "friend-removed", { at: Date.now() });
    removeFriendLocally(active.id, friend.id);
    notify(t("friend.removedAfterMonth", { name }));
  };

  const answerDeleteRequest = (accept: boolean) => {
    if (!active || !incomingDelete) return;
    const friend = friends.find((item) => item.id === incomingDelete.friendId);
    const conn = friend ? connectionsRef.current.get(friend.peerId) : undefined;
    if (!friend || !conn?.open) {
      notify(t("toast.friendMustBeOnline"));
      return;
    }
    conn.send({ type: accept ? "delete-confirm" : "delete-reject", requestId: incomingDelete.requestId, senderId: active.id } as Packet);
    if (accept) removeFriendLocally(active.id, friend.id);
    else mutate((draft) => {
      const target = (draft.friends[active.id] ?? []).find((item) => item.id === friend.id);
      if (target) delete target.deleteRequest;
    });
    setIncomingDelete(null);
    notify(accept ? t("toast.deletedConnection") : t("toast.connectionKept"));
  };

  const createGroup = (name: string, memberIds: string[]) => {
    if (!active) return;
    const members: Profile[] = [
      active,
      ...friends
        .filter((friend) => memberIds.includes(friend.id))
        .map(({ id, peerId, nickname, bio, color, createdAt, avatarImage }) => ({ id, peerId, nickname, bio, color, createdAt, avatarImage })),
    ];
    const group: Group = { id: uid(), name, creatorId: active.id, members, createdAt: Date.now() };
    mutate((draft) => {
      ensureOwnerBuckets(draft, active.id);
      draft.groups[active.id].push(group);
    });
    friends.filter((friend) => memberIds.includes(friend.id)).forEach((friend) => queueControl(active.id, friend, "group-sync", group));
    setModal(null);
    setSection("groups");
    setSelected(`group:${group.id}`);
    setMobileChat(true);
  };

  const addGroupMembers = (memberIds: string[]) => {
    if (!active || !selectedGroup || selectedGroup.creatorId !== active.id) return;
    const additions = friends.filter((friend) => memberIds.includes(friend.id));
    const updated: Group = {
      ...selectedGroup,
      members: [
        ...selectedGroup.members,
        ...additions
          .filter((friend) => !selectedGroup.members.some((member) => member.id === friend.id))
          .map(({ id, peerId, nickname, bio, color, createdAt, avatarImage }) => ({ id, peerId, nickname, bio, color, createdAt, avatarImage })),
      ],
    };
    upsertIncomingGroup(active.id, updated);
    updated.members.filter((member) => member.id !== active.id).forEach((member) => {
      const friend = friends.find((item) => item.id === member.id);
      if (friend) queueControl(active.id, friend, "group-sync", updated);
    });
  };

  const deleteOrLeaveGroup = (action: "delete" | "leave") => {
    if (!active || !selectedGroup) return;
    const groupId = selectedGroup.id;
    if (action === "delete" && selectedGroup.creatorId === active.id) {
      selectedGroup.members.filter((member) => member.id !== active.id).forEach((member) => {
        const friend = friends.find((item) => item.id === member.id);
        if (friend) queueControl(active.id, friend, "group-delete", groupId);
      });
    } else if (selectedGroup.creatorId === active.id) {
      const remaining = selectedGroup.members.filter((member) => member.id !== active.id);
      const updated: Group = { ...selectedGroup, creatorId: remaining[0]?.id ?? "", members: remaining };
      remaining.forEach((member) => {
        const friend = friends.find((item) => item.id === member.id);
        if (friend) queueControl(active.id, friend, "group-sync", updated);
      });
    } else {
      const creator = friends.find((friend) => friend.id === selectedGroup.creatorId);
      if (creator) queueControl(active.id, creator, "group-leave", groupId);
    }
    mutate((draft) => {
      draft.groups[active.id] = (draft.groups[active.id] ?? []).filter((group) => group.id !== groupId);
      if (draft.messages[active.id]) delete draft.messages[active.id][groupId];
      draft.groupDeletions[active.id] = (draft.groupDeletions[active.id] ?? []).filter((job) => job.groupId !== groupId);
    });
    forgetChatMeta(active.id, groupId);
    setSelected("");
    setMobileChat(false);
    setModal(null);
  };

  const toggleChecked = (id: string) => {
    setCheckedMessages((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const onScrollMessages = () => {
    const node = messageScrollRef.current;
    if (!node) return;
    setAtBottom(node.scrollHeight - node.scrollTop - node.clientHeight < 80);
  };

  const query = search.trim().toLowerCase();
  const messageMatches = useMemo(() => {
    if (!query || !active) return {} as Record<string, number>;
    const out: Record<string, number> = {};
    Object.entries(data.messages[active.id] ?? {}).forEach(([chatId, list]) => {
      const count = list.filter((message) => message.kind !== "deletion-log" && message.text.toLowerCase().includes(query)).length;
      if (count) out[chatId] = count;
    });
    return out;
  }, [query, data.messages, active]);

  const filteredFriends = useMemo(
    () => friends.filter((friend) =>
      !query
      || `${friend.nickname} ${friend.bio}`.toLowerCase().includes(query)
      || (messageMatches[friend.id] ?? 0) > 0
    ),
    [friends, query, messageMatches]
  );
  const filteredGroups = useMemo(
    () => groups.filter((group) =>
      !query
      || group.name.toLowerCase().includes(query)
      || (messageMatches[group.id] ?? 0) > 0
    ),
    [groups, query, messageMatches]
  );
  const onlineFriendCount = friends.filter((friend) => friend.relation === "active" && onlinePeers.has(friend.peerId)).length;

  /* ------------------------------ public square ----------------------------- */

  const squareState = active ? data.square?.[active.id] : undefined;
  const squarePosts = active ? squareMemoryFor(active.id).posts : [];
  const squareSenderHash = active ? senderHash(active.id) : "";
  const squareHandleLabel = squareState?.handle ? squareHandle(squareState.handle) : "user1#0000";
  /** Writes only this account's persisted square slice (just the handle). */
  const squareMutate = useCallback(
    (recipe: (state: SquareState) => void) => {
      const ownerId = activeIdRef.current;
      if (!ownerId) return;
      mutate((draft) => {
        if (!draft.square) draft.square = {};
        if (!draft.square[ownerId]) draft.square[ownerId] = {};
        recipe(draft.square[ownerId]);
      });
    },
    [mutate]
  );

  /**
   * Writes this account's *runtime* square state.
   *
   * The square lives only in the memory of whichever instance has it open, so
   * this never goes through `data` and is therefore never persisted. The bump
   * exists purely to re-render the feed.
   */
  const [, bumpSquare] = useState(0);
  const squareMemoryWrite = useCallback(
    (ownerId: string, recipe: (state: SquareMemory) => void) => {
      recipe(squareMemoryFor(ownerId));
      bumpSquare((value) => value + 1);
    },
    []
  );

  /** The square hands out a handle on first use, exactly like Open Chat seats. */
  const ensureSquareHandle = useCallback(() => {
    if (activeIdRef.current && !dataRef.current.square?.[activeIdRef.current]?.handle) {
      squareMutate((state) => {
        const nickname = defaultNickname(1);
        state.handle = { nickname, tag: String(nextTag(nickname, [])).slice(0, 4) };
      });
    }
  }, [squareMutate]);

  /**
   * Adds posts to the history (newest last) and records them as seen, so the
   * same post is never stored or relayed twice.
   */
  const squareIngest = useCallback(
    (posts: SquarePost[]) => {
      const ownerId = activeIdRef.current;
      if (!ownerId || !posts.length) return;
      squareMemoryWrite(ownerId, (state) => {
        state.posts = mergeSquarePosts(state.posts, posts, SQUARE_MESSAGE_LIMIT);
        // Seen + relay slot in one step: a post we hold must still be carriable.
        state.relay = gateFor(state.relay, posts.map((post) => post.id));
      });
    },
    [squareMemoryWrite]
  );

  /**
   * Hands a post to every connected neighbour.
   *
   * This is the bucket relay: each friend who receives it stores it and passes
   * it on in turn, up to `SQUARE_MAX_HOPS`. It only runs while the square is on
   * screen — see `squareRelayActive`.
   */
  const squareFanOut = useCallback(
    (post: SquarePost) => {
      const copy = relayCopy(post);
      let sent = 0;
      for (const friend of dataRef.current.friends[activeIdRef.current ?? ""] ?? []) {
        if (friend.relation !== "active") continue;
        const conn = connectionsRef.current.get(friend.peerId);
        if (!conn?.open) continue;
        try {
          conn.send({ type: "square-post", post: copy } satisfies Packet);
          sent += 1;
        } catch {
          /* a dead link is retried the next time the square relays */
        }
      }
      const ownerId = activeIdRef.current;
      if (sent > 0 && ownerId) {
        squareMemoryWrite(ownerId, (state) => {
          // The slot was opened on ingest; counting here keeps it honest.
          state.relay = canCarry(state.relay, post.id)
            ? noteRelay(state.relay, post.id)
            : state.relay;
        });
      }
      return sent;
    },
    [squareMemoryWrite]
  );

  const squareSend = useCallback(
    (body: string, kind: "post" | "reply", replyTo: SquarePost | null) => {
      if (!active) return;
      const limit = kind === "reply" ? SQUARE_REPLY_LIMIT : SQUARE_POST_MAX;
      const trimmed = body.trim().slice(0, limit);
      if (!trimmed) return;
      // Resolve the handle synchronously: a first post would otherwise be signed
      // with the placeholder while `ensureSquareHandle` settled in the next render.
      const handle =
        dataRef.current.square?.[activeIdRef.current ?? ""]?.handle ??
        (() => {
          const nickname = defaultNickname(1);
          return { nickname, tag: String(nextTag(nickname, [])).slice(0, 4) };
        })();
      ensureSquareHandle();
      const post: SquarePost = {
        id: uid(),
        kind,
        nickname: handle.nickname,
        tag: handle.tag,
        body: trimmed,
        replyTo: replyTo?.id ?? null,
        senderHash: squareSenderHash,
        sentAt: Date.now(),
        hops: 0,
      };
      squareIngest([post]);
      squareFanOut(post);
    },
    [active, ensureSquareHandle, squareFanOut, squareSenderHash, squareIngest]
  );

  /**
   * Receives a relayed post from a neighbour: store it, then pass it on while
   * the square is in front of the user. While another chat is open the post is
   * only buffered, and `squareResumeRelay` drains that buffer when the square
   * comes back.
   */
  const squareReceive = useCallback(
    (raw: unknown) => {
      const post = normalizeSquarePost(raw);
      const ownerId = activeIdRef.current;
      if (!post || !ownerId) return;
      const state = squareMemoryFor(ownerId);
      if (state.relay.seen.includes(post.id)) return;
      if (state.posts.some((item) => item.id === post.id)) return;

      if (!squareRelayActiveRef.current) {
        // Relay is paused (another conversation is in front): hold it in memory.
        squareMemoryWrite(ownerId, (current) => {
          current.relay = queueSquarePosts(current.relay, [post]);
        });
        return;
      }

      squareIngest([post]);
      if (shouldRelay(post, state.relay)) squareFanOut(post);
    },
    [squareFanOut, squareIngest, squareMemoryWrite]
  );

  /**
   * Called when the square becomes visible again: drains everything that
   * arrived while it was closed, stores it, and relays it onward.
   */
  const squareResumeRelay = useCallback(() => {
    const ownerId = activeIdRef.current;
    if (!ownerId) return;
    const state = squareMemoryFor(ownerId);
    if (!state.relay.inbox.length) return;
    const { relay, posts } = drainInbox(state.relay);
    squareMemoryWrite(ownerId, (current) => {
      current.relay = relay;
    });
    if (!posts.length) return;
    squareIngest(posts);
    for (const post of posts) {
      if (shouldRelay(post, relay)) squareFanOut(post);
    }
  }, [squareFanOut, squareIngest, squareMemoryWrite]);

  squareReceiveRef.current = squareReceive;

  /**
   * The bucket relay only runs while the square is on screen *and* the tab is
   * visible. Opening a friend chat, a group or Open Chat flips this off, and the
   * posts that arrive meanwhile wait in the inbox until the square returns.
   */
  /**
   * The square belongs to exactly one open instance.
   *
   * Every tab races for a per-tab key; the one that claims it is the relay
   * owner, and the others keep their own memory but stay passive until the
   * owner goes away. This is what makes "only the instance that has it open"
   * literal: with no tab open, nothing is relayed and nothing is kept.
   */
  // A reload must not lose the lease, so the tab id lives in sessionStorage,
  // which is scoped to this tab and survives reloads but not a closed tab.
  const squareTabId = (() => {
    const stored = safeSessionGet(SQUARE_TAB_KEY);
    if (stored) return stored;
    const fresh = uid();
    safeSessionSet(SQUARE_TAB_KEY, fresh);
    return fresh;
  })();
  const [squareTabHidden, setSquareTabHidden] = useState<boolean>(() => !!document.hidden);
  const [squareRelayOwner, setSquareRelayOwner] = useState(false);
  const squareRelayOwnerRef = useRef(false);

  useEffect(() => {
    const claim = () => {
      const key = `${SQUARE_OWNER_KEY}${active?.id ?? ""}`;
      const mine = squareTabId;
      let owner = "";
      try { owner = safeStorageGet(key) ?? ""; } catch { /* ignore */ }
      const live = owner === mine || !owner || !squareOwnerAlive(owner);
      if (live) {
        try { safeStorageSet(key, `${mine}|${Date.now()}`); } catch { /* ignore */ }
      }
      squareRelayOwnerRef.current = live;
      setSquareRelayOwner(live);
    };
    claim();
    const timer = window.setInterval(claim, SQUARE_OWNER_POLL_MS);
    const onVisible = () => setSquareTabHidden(!!document.hidden);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", claim);
    const onStorage = (event: StorageEvent) => {
      if (event.key === `${SQUARE_OWNER_KEY}${active?.id ?? ""}`) claim();
    };
    window.addEventListener("storage", onStorage);
    // Hand the lease back when this tab goes away, so the next one is instant.
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", claim);
      window.removeEventListener("storage", onStorage);
      if (squareRelayOwnerRef.current) {
        const key = `${SQUARE_OWNER_KEY}${activeIdRef.current ?? ""}`;
        if ((safeStorageGet(key) ?? "").startsWith(squareTabId)) safeStorageRemove(key);
      }
    };
  }, [active?.id, squareTabId]);

  const squareRelayOpen =
    section === "square" &&
    termsSatisfied &&
    squareRelayOwner &&
    !squareTabHidden &&
    (typeof document === "undefined" || document.visibilityState !== "hidden");

  useEffect(() => {
    squareRelayActiveRef.current = squareRelayOpen;
    if (squareRelayOpen) squareResumeRelay();
  }, [squareRelayOpen, squareResumeRelay]);

  useEffect(() => {
    const onVisibility = () => {
      squareRelayActiveRef.current =
        squareRelayOpen && document.visibilityState !== "hidden";
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [squareRelayOpen]);

  /* --------------------------------- render ------------------------------- */

  if (!active && data.accounts.length === 0) {
    return (
      <>
        <Onboarding
          onCreate={createFirstAccount}
          theme={theme}
          onTheme={setTheme}
          onTransfer={() => setModal("transfer-receive")}
          termsAccepted={onboardingTermsAccepted}
          onAcceptTerms={() => setOnboardingTermsAccepted(true)}
        />
        <AnimatePresence>
          {modal === "transfer-receive" && (
            <TransferDialog
              mode="receive"
              snapshot={transferSnapshot}
              onClose={() => setModal(null)}
              onReceive={applyTransfer}
              onCopy={handleCopy}
              onEraseAfterSend={eraseDevice}
            />
          )}
        </AnimatePresence>
        <AnimatePresence>
          {toast && <motion.div className="toast" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}><CheckCircle2 size={17} />{toast}</motion.div>}
        </AnimatePresence>
      </>
    );
  }
  if (!active) return null;

  const peerOnline = selectedFriend ? onlinePeers.has(selectedFriend.peerId) && selectedFriend.relation === "active" : false;
  const peerIsAway = peerOnline && selectedFriend ? peerHidden[selectedFriend.peerId] === true : false;
  const groupOnlineCount = selectedGroup?.members.filter((member) => member.id === active.id || onlinePeers.has(member.peerId)).length ?? 0;
  const conversationName = selectedFriend?.nickname ?? selectedGroup?.name ?? "";
  const conversationProfile = selectedFriend ?? (selectedGroup ? { nickname: selectedGroup.name, color: "#171A21" } : null);
  const chatLimit = selectedGroup ? selectedGroup.members.length * GROUP_PER_MEMBER : DIRECT_LIMIT;
  const composerLocked = Boolean(selectedFriend && selectedFriend.relation !== "active");
  const ocAvailable = Boolean(active);

  // Read-only gate shown when this identity has not accepted the current Terms
  // (a restored backup, or new Terms). Declining leaves the app read-only.
  const termsGateOpen = !termsSatisfied;
  const theirReceipt = selectedFriend ? data.receipts[active.id]?.[selectedFriend.id] ?? 0 : 0;

  const typingNow = Object.entries(typing).filter(([, info]) => info.chatId === selectedChatId && Date.now() - info.at <= 4000);
  const typingLabel = typingNow.length
    ? selectedGroup
      ? `${typingNow
          .map(
            ([accountId]) =>
              selectedGroup.members.find((member) => member.id === accountId)?.nickname ??
              t("messages.typingSomeone")
          )
          .join(", ")} typing…`
      : "typing…"
    : "";

  return (
    <main className={termsGateOpen ? "app-shell app-locked" : "app-shell"}>
      {termsGateOpen && (
        <div className="terms-lock" role="region" aria-label={t("terms.requiredTitle")}>
          <div className="terms-lock-card">
            <ScrollText size={20} />
            <div>
              <strong>{t("terms.lock.title")}</strong>
              <p>{t("terms.lock.body", { version: TERMS_VERSION })}</p>
              <button className="primary-button small" onClick={() => setTermsReview(true)}>
                {t("terms.lock.action")}
              </button>
            </div>
          </div>
        </div>
      )}
      <aside className={`sidebar ${mobileChat ? "mobile-hidden" : ""}`}>
        <div className="sidebar-topbar">
          <BrandMark compact />
          <div className="topbar-actions">
            <div className="network-badge" title={t("network.title", { state: networkState })}>
              <span className={`network-dot ${networkState}`} />
              <span>{networkState === "online" ? t("network.onlineCount", { count: onlineFriendCount }) : networkState}</span>
            </div>
            <button className="icon-button" onClick={() => setModal("settings")} aria-label={t("common.settings")}><Settings size={18} /></button>
          </div>
        </div>

        <div className="identity-strip">
          <button className="identity-button" onClick={() => setAccountMenu((open) => !open)}>
            <Avatar profile={active} customImage={active.avatarImage} size="md" />
            <span><strong>{active.nickname}</strong><small>{active.bio || "No profile yet"}</small></span>
            <ChevronDown size={17} />
          </button>
          <button className="icon-button prominent" onClick={() => setModal("add")} aria-label={t("identity.addFriend")}><UserPlus size={19} /></button>
          <AnimatePresence>
            {accountMenu && (
              <motion.div className="account-menu" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
                <p className="menu-label">{t("identity.switch")}</p>
                {data.accounts.map((account) => (
                  <button key={account.id} className={account.id === active.id ? "account-option active" : "account-option"} onClick={() => setActiveId(account.id)}>
                    <Avatar profile={account} customImage={account.avatarImage} size="sm" /><span>{account.nickname}</span>{account.id === active.id && <Check size={15} />}
                  </button>
                ))}
                <div className="menu-divider" />
                <button onClick={() => { setModal("edit-profile"); setAccountMenu(false); }}><Pencil size={16} /> {t("identity.edit")}</button>
                <button disabled={data.accounts.length >= 5} onClick={() => { setModal("account"); setAccountMenu(false); }}><Plus size={16} /> {t("identity.new")} <small>{data.accounts.length}/5</small></button>
                <button disabled={totalUnread === 0} onClick={() => { markAllRead(); setAccountMenu(false); }}><CheckCheck size={16} /> {t("identity.markAllRead")} {totalUnread > 0 && <small>{totalUnread}</small>}</button>
                <button onClick={() => { setModal("settings"); setAccountMenu(false); }}><Settings size={16} /> {t("common.settings")}</button>
                <button onClick={() => { setModal("about"); setAccountMenu(false); }}><Info size={16} /> {t("identity.about")}</button>
                <button className="danger-text" onClick={() => { setModal("delete-account"); setAccountMenu(false); }}><Trash2 size={16} /> {t("identity.delete")}</button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="sidebar-tools">
          <div className="search-box">
            <Search size={17} />
            <input ref={searchInputRef} value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("friends.search")} />
            {search && <button className="icon-button tiny" onClick={() => setSearch("")} aria-label={t("messages.clearSearch")}><X size={14} /></button>}
          </div>
          {/*
            On a portrait/narrow screen the sidebar and the chat pane swap with
            `mobile-visible`, so choosing a section has to open the pane too —
            otherwise the Plaza (which has no conversation row to click) stayed
            hidden behind a `display: none` pane.
          */}
          <div className="list-tabs">
            <button className={section === "friends" ? "active" : ""} onClick={() => goToSection("friends")}><MessageCircle size={16} /> {t("friends.tab")} <span>{friends.length}</span></button>
            <button className={section === "groups" ? "active" : ""} onClick={() => goToSection("groups")}><Users size={16} /> {t("groups.tab")} <span>{groups.length}</span></button>
            <button className={section === "open" ? "active" : ""} onClick={() => goToSection("open")}><Radio size={16} /> {t("oc.tab")} <span>{ocJoinedRooms.length}</span></button>
            <button className={section === "square" ? "active" : ""} onClick={() => goToSection("square")}><MessageSquare size={16} /> {t("square.tab")}</button>
          </div>
        </div>

        <div
          className="conversation-list"
          aria-label={
            section === "friends"
              ? t("list.friends")
              : section === "groups"
                ? t("list.groups")
                : section === "square"
                  ? t("square.title")
                  : t("list.openChat")
          }
        >
          {section === "open" && ocJoinedRooms.map((room) => {
            const membership = activeOpenChat.membership[room.id];
            const last = activeOpenChat.messages[room.id]?.at(-1);
            const online = room.members.length;
            return (
              <button
                key={room.id}
                className={ocActiveRoomId === room.id ? "conversation-row active" : "conversation-row"}
                onClick={() => {
                  setOcActiveRoomId(room.id);
                  setOcHint("");
                  setMobileChat(true);
                }}
              >
                <div className="group-avatar oc-room-avatar"><Radio size={17} /></div>
                <span className="row-content">
                  <span className="row-title">
                    <strong>{room.name}</strong>
                    <span className="row-meta">
                      <time>{last ? formatListTime(last.sentAt) : ""}</time>
                      <span className="oc-count-badge">{online}/{OPEN_CHAT_MAX_MEMBERS}</span>
                    </span>
                  </span>
                  <span className="row-preview">
                    {last
                      ? `${last.kind === "system" ? "" : `${last.senderName}: `}${last.text}`
                      : room.topic || t("oc.waitingPeople", { code: room.code })}
                  </span>
                  <span className="row-chips">
                    {membership && room.members.find((m) => m.id === membership.memberId)?.role === "owner" && (
                      <span className="oc-owner-chip"><Crown size={9} /> {t("common.owner")}</span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
          {section === "friends" && filteredFriends.map((friend) => {
            const isOnline = onlinePeers.has(friend.peerId) && friend.relation === "active";
            const isAway = isOnline && peerHidden[friend.peerId] === true;
            const isActiveOnline = isOnline && !isAway;
            const last = data.messages[active.id]?.[friend.id]?.at(-1);
            const unread = unreadCounts[friend.id] ?? 0;
            const hits = messageMatches[friend.id] ?? 0;
            const hasTimedOutRemoval = timedOutRemovalFriends.some((item) => item.id === friend.id);
            const preview = friend.relation === "blocked"
              ? t("friends.blockedByYou")
              : friend.relation === "blockedByThem"
                ? t("friends.blockedByThem")
                : last
                  ? last.kind === "deletion-log"
                    ? t("friends.deletedMessage")
                    : `${last.senderId === active.id ? t("friends.you") : ""}${last.kind === "sticker" ? t("friends.sticker") : last.text}`
                  : friend.bio || (isActiveOnline ? t("friends.previewOnline") : isAway ? t("friends.previewAway") : "Offline");
            return (
              <button key={friend.id} className={selected === `friend:${friend.id}` ? "conversation-row active" : "conversation-row"} onClick={() => { setSelected(`friend:${friend.id}`); setMobileChat(true); }}>
                <div className="avatar-status">
                  <Avatar
                    profile={friend}
                    customImage={showFriendIcons ? ephemeralAvatars[friend.id] : undefined}
                    size="md"
                    preventSave={true}
                  />
                  <span
                    className={
                      isActiveOnline
                        ? "presence online"
                        : isAway
                          ? "presence away"
                          : "presence"
                    }
                    title={
                      isActiveOnline
                        ? t("friends.onlineActive")
                        : isAway
                          ? t("friends.awayDetail")
                          : t("friends.offlineLastReached", { time: formatLastSeen(lastSeenOf(friend.id, friend.addedAt)) })
                    }
                  >
                    {!isOnline && <WifiOff size={8} />}
                    {isAway && <EyeOff size={7} />}
                  </span>
                </div>
                <span className="row-content">
                  <span className="row-title"><strong>{friend.nickname}</strong><span className="row-meta"><time>{last ? formatListTime(last.sentAt) : ""}</time>{unread > 0 && <span className="unread-badge">{unread}</span>}</span></span>
                  <span className="row-preview">{preview}</span>
                  <span className="row-chips">
                    {hasTimedOutRemoval && <span className="stale-chip"><Clock size={9} /> {t("friends.offlineChip")}</span>}
                    {query && hits > 0 && <span className="match-chip">{hits} message{hits === 1 ? "" : "s"} match</span>}
                  </span>
                </span>
                {last?.status === "queued" && <span className="queue-mark" title={t("friends.queued")} />}
              </button>
            );
          })}
          {section === "groups" && filteredGroups.map((group) => {
            const last = data.messages[active.id]?.[group.id]?.at(-1);
            const countOnline = group.members.filter((member) => member.id === active.id || onlinePeers.has(member.peerId)).length;
            const unread = unreadCounts[group.id] ?? 0;
            const hits = messageMatches[group.id] ?? 0;
            return (
              <button key={group.id} className={selected === `group:${group.id}` ? "conversation-row active" : "conversation-row"} onClick={() => { setSelected(`group:${group.id}`); setMobileChat(true); }}>
                <div className="group-avatar"><Users size={18} /></div>
                <span className="row-content">
                  <span className="row-title"><strong>{group.name}</strong><span className="row-meta"><time>{last ? formatListTime(last.sentAt) : ""}</time>{unread > 0 && <span className="unread-badge">{unread}</span>}</span></span>
                  <span className="row-preview">{last ? (last.kind === "deletion-log" ? t("friends.lastDeletedMessage", { name: last.senderName }) : t("friends.previewLine", { name: last.senderId === active.id ? t("common.you") : last.senderName, text: last.kind === "sticker" ? t("friends.sticker") : last.text })) : t("groups.onlineCount", { count: countOnline, total: group.members.length })}</span>
                  {query && hits > 0 && <span className="match-chip">{hits} message{hits === 1 ? "" : "s"} match</span>}
                </span>
                {last?.status === "queued" && <span className="queue-mark" />}
              </button>
            );
          })}
          {section === "open" && ocJoinedRooms.length === 0 && (
            <div className="empty-list">
              <Radio size={24} />
              <strong>{t("oc.noRooms")}</strong>
              <p>{t("oc.noRoomsBody")}</p>
              <button className="text-button" onClick={() => setOcLobbyOpen(true)}>
                <Plus size={15} /> {t("oc.createOrJoin")}
              </button>
            </div>
          )}
          {((section === "friends" && filteredFriends.length === 0) || (section === "groups" && filteredGroups.length === 0)) && (
            <div className="empty-list">
              {section === "friends" ? <InviteArt size={72} className="list-art" /> : <Users size={24} />}
              <strong>{query ? t("friends.nothingFound") : section === "friends" ? t("friends.empty.title") : t("groups.empty.title")}</strong>
              <p>{query ? t("friends.tryAnother") : section === "friends" ? t("friends.empty.body") : t("groups.empty.body")}</p>
              {!query && <button className="text-button" onClick={() => setModal(section === "friends" ? "add" : "group")}><Plus size={15} /> {section === "friends" ? t("identity.addFriend") : t("groups.create")}</button>}
            </div>
          )}
        </div>
        <AnimatePresence>
          {timedOutRemovalFriends.length > 0 && (
            <motion.button
              className="timed-out-strip"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              onClick={() => setModal("timed-out-deletions")}
            >
              <Clock size={15} />
              <span><strong>{timedOutRemovalFriends.length} deletion request{timedOutRemovalFriends.length === 1 ? "" : "s"} timed out</strong><small>{t("delete.stripBody")}</small></span>
              <ChevronDown size={15} className="strip-arrow" />
            </motion.button>
          )}
        </AnimatePresence>
        {/* Open Chat shows this only once it has rooms: the empty state carries
            its own create button, so there is never a duplicate. */}
        {section !== "square" && (section !== "open" || ocJoinedRooms.length > 0) && (
          <button
            className="new-group-button"
            onClick={() => (section === "open" ? setOcLobbyOpen(true) : setModal("group"))}
          >
            <Plus size={17} /> {section === "open" ? t("oc.newRoomButton") : t("groups.new")}
          </button>
        )}
      </aside>

      <section className={`chat-pane ${mobileChat ? "mobile-visible" : ""}`}>
        {section === "square" ? (
          <SquarePanel
            posts={squarePosts}
            handle={squareHandleLabel}
            mySenderHash={squareSenderHash}
            relayActive={squareRelayOpen}
            onPost={(body) => squareSend(body, "post", null)}
            onReply={(parent, body) => squareSend(body, "reply", parent)}
            locale={locale}
            onBack={() => setMobileChat(false)}
          />
        ) : section === "open" ? (
          ocRoom ? (
            <>
              <header className="chat-header">
                <button
                  className="icon-button mobile-back"
                  onClick={ocBackToRooms}
                  aria-label={t("oc.backToRooms")}
                >
                  <ArrowLeft size={20} />
                </button>
                <div className="group-avatar header-group"><Radio size={18} /></div>
                <div className="chat-heading">
                  <h1>{ocRoom.name}</h1>
                  <p className={ocRoom.members.length > 0 ? "online-copy" : ""}>
                    <Wifi size={12} />{" "}
                    {t("oc.roomMeta", { count: ocRoom.members.length, max: OPEN_CHAT_MAX_MEMBERS, code: ocRoom.code })} ·{" "}
                    {adminCount(ocRoom)}/{OPEN_CHAT_MAX_ADMINS}
                  </p>
                </div>
                <button className="icon-button" onClick={() => setOcRulesOpen(true)} aria-label={t("oc.rules")}><ScrollText size={18} /></button>
                <button className="icon-button" onClick={() => setOcMembersOpen(true)} aria-label={t("common.members")}><Users size={19} /></button>
                <button className="icon-button" onClick={() => setOcSettingsOpen(true)} aria-label={t("oc.roomSettings")}><Settings size={19} /></button>
              </header>

              {ocRoom.topic && <p className="oc-topic-strip">{ocRoom.topic}</p>}
              {ocRoom.rules && (
                <button className="oc-rules-strip" onClick={() => setOcRulesOpen(true)}>
                  <ScrollText size={12} /> {t("oc.rulesStrip")}
                </button>
              )}
              {ocHint && <p className="oc-hint-strip">{ocHint}</p>}

              <div className="message-scroll oc-feed" ref={ocFeedRef}>
                {ocRoom.members.length === 0 && (
                  <div className="conversation-intro">
                    <div className="group-avatar intro-group"><Radio size={26} /></div>
                    <h2>{t("oc.connectingHost")}</h2>
                    <p>{t("oc.waitingHost")}</p>
                    <button className="secondary-button" onClick={ocBackToRooms}>
                      {t("oc.backToRooms")}
                    </button>
                  </div>
                )}
                {ocMessages.map((message, index) => {
                  const previous = ocMessages[index - 1];
                  const showDate =
                    !previous ||
                    new Date(previous.sentAt).toDateString() !== new Date(message.sentAt).toDateString();
                  if (message.kind === "system") {
                    return (
                      <div key={message.id}>
                        {showDate && <div className="date-divider"><span>{formatDateDivider(message.sentAt)}</span></div>}
                        <div className="oc-system-notice"><Info size={12} /> {message.text}</div>
                      </div>
                    );
                  }
                  const mine = message.seatId === ocMySeatId;
                  const role = ocRoom.members.find((member) => member.id === message.seatId)?.role;
                  return (
                    <div key={message.id}>
                      {showDate && <div className="date-divider"><span>{formatDateDivider(message.sentAt)}</span></div>}
                      <div
                        className={`oc-message ${mine ? "mine" : ""}`}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          beginReplyOpenChat(message);
                        }}
                        onTouchStart={() => startLongPressOpenChat(message)}
                        onTouchEnd={endLongPress}
                        onTouchMove={endLongPress}
                        onTouchCancel={endLongPress}
                      >
                        <div className={`oc-message-head ${role ?? "member"}`}>
                          {message.senderName}
                          {role === "owner" && <span className="oc-role-tag owner"><Crown size={9} /> {t("common.owner")}</span>}
                          {role === "admin" && <span className="oc-role-tag admin"><Shield size={9} /> {t("common.admin")}</span>}
                          {mine && <span className="oc-role-tag you">{t("common.you")}</span>}
                          <time>{formatTime(message.sentAt)}</time>
                          <button
                            className="copy-msg-btn"
                            onClick={(event) => { event.stopPropagation(); beginReplyOpenChat(message); }}
                            aria-label={t("messages.replyAction")}
                          >
                            <CornerDownRight size={11} />
                          </button>
                        </div>
                        {message.replyTo && (
                          <ReplyQuote
                            preview={message.replyPreview}
                            parent={(() => {
                              const found = ocMessages.find((item) => item.id === message.replyTo);
                              return found
                                ? {
                                    id: found.id,
                                    senderId: found.seatId,
                                    senderName: found.senderName ?? "",
                                    text: found.text,
                                    sentAt: found.sentAt,
                                  }
                                : undefined;
                            })()}
                          />
                        )}
                        <p className="oc-message-body">{message.text}</p>
                      </div>
                    </div>
                  );
                })}
                <div />
              </div>

              <form
                className="composer"
                onSubmit={(event) => {
                  event.preventDefault();
                  ocSendMessage(ocComposerText);
                }}
              >
                {ocReplyDraft && (
                  <div className="composer-reply">
                    <CornerDownRight size={13} />
                    <span className="composer-reply-copy">
                      <strong>{ocReplyDraft.senderName}</strong>
                      <span>{ocReplyDraft.text}</span>
                    </span>
                    <button
                      type="button"
                      className="icon-button tiny"
                      onClick={() => setOcReplyDraft(null)}
                      aria-label={t("messages.cancelReply")}
                    >
                      <X size={13} />
                    </button>
                  </div>
                )}
                <div className="composer-field">
                  <input
                    value={ocComposerText}
                    onChange={(event) => setOcComposerText(event.target.value.slice(0, MSG_LIMIT_LONG))}
                    placeholder={t("oc.messageAs", { name: myHandleLabel })}
                    aria-label={t("messages.openChatLabel")}
                  />
                  <span className={ocComposerText.length >= MSG_LIMIT_LONG ? "at-limit" : ""}>
                    {ocComposerText.length}/{MSG_LIMIT_LONG}
                  </span>
                </div>
                <button
                  className="send-button"
                  disabled={!ocComposerText.trim()}
                  aria-label={t("oc.send")}
                >
                  <Send size={18} />
                </button>
              </form>
            </>
          ) : (
            <div className="empty-conversation">
              <motion.div className="empty-signal art" animate={{ scale: [1, 1.04, 1] }} transition={{ duration: 3.8, repeat: Infinity }}>
                <BroadcastArt size={92} />
              </motion.div>
              <p className="overline">{t("oc.title")}</p>
              <h2>{t("oc.emptyTitle")}</h2>
              <p>{t("oc.emptyBodyAdmins", { count: OPEN_CHAT_MAX_ADMINS })}</p>
              <button className="secondary-button desktop-empty-action" onClick={() => setOcLobbyOpen(true)}>
                <Plus size={17} /> {t("oc.createOrJoin")}
              </button>
            </div>
          )
        ) : !selectedFriend && !selectedGroup ? (
          <div className="empty-conversation">
            <motion.div className="empty-signal art" animate={{ scale: [1, 1.04, 1] }} transition={{ duration: 3.8, repeat: Infinity }}><ConversationArt size={92} /></motion.div>
            <p className="overline">{t("messages.yourSpace")}</p>
            <h2>{t("messages.choose")}</h2>
            <p>{t("about.retention.line", { direct: DIRECT_LIMIT, perMember: GROUP_PER_MEMBER })}</p>
            <button className="secondary-button desktop-empty-action" onClick={() => setModal("add")}><UserPlus size={17} /> {t("messages.addSomeone")}</button>
            <p className="shortcut-hint">{t("messages.shortcutHint")}</p>
          </div>
        ) : (
          <>
            {selectionMode ? (
              <header className="chat-header selection-header">
                <button className="icon-button" onClick={() => { setSelectionMode(false); setCheckedMessages([]); }} aria-label={t("messages.cancelSelection")}><X size={20} /></button>
                <div className="chat-heading">
                  <h1>{checkedMessages.length} selected</h1>
                  <p>{t("messages.selectionHint")}</p>
                </div>
                <button className="text-button" onClick={() => setCheckedMessages(messages.map((message) => message.id))}>{t("messages.selectAll")}</button>
                <button className="icon-button danger-icon" disabled={!checkedMessages.length} onClick={deleteCheckedMessages} aria-label={t("messages.deleteSelected")}><Trash2 size={19} /></button>
              </header>
            ) : (
              <header className="chat-header">
                <button className="icon-button mobile-back" onClick={() => setMobileChat(false)} aria-label={t("messages.backToList")}><ArrowLeft size={20} /></button>
                {conversationProfile && (selectedFriend ? (
                  <Avatar
                    profile={conversationProfile}
                    customImage={showFriendIcons ? ephemeralAvatars[selectedFriend.id] : undefined}
                    size="md"
                    preventSave={true}
                  />
                ) : (
                  <div className="group-avatar header-group"><Users size={18} /></div>
                ))}
                <div className="chat-heading">
                  <h1>{conversationName}</h1>
                  {typingLabel ? (
                    <p className="typing-copy"><span className="typing-dots"><i /><i /><i /></span>{typingLabel}</p>
                  ) : selectedFriend ? (
                    <p
                      className={
                        peerOnline
                          ? peerIsAway
                            ? "away-copy"
                            : "online-copy"
                          : ""
                      }
                    >
                      {selectedFriend.relation === "blocked" ? (
                        t("friends.blockedByYou")
                      ) : selectedFriend.relation === "blockedByThem" ? (
                        "Connection paused"
                      ) : peerOnline ? (
                        peerIsAway ? (
                          <><EyeOff size={12} /> {t("friends.away")}</>
                        ) : (
                          <><Wifi size={12} /> {t("friends.onlineActive")}</>
                        )
                      ) : (
                        <><WifiOff size={12} /> {t("friends.lastSeen", { time: formatLastSeen(lastSeenOf(selectedFriend.id, selectedFriend.addedAt)) })}</>
                      )}
                    </p>
                  ) : (
                    <p>{groupOnlineCount} of {selectedGroup?.members.length} online</p>
                  )}
                </div>
                <button className="icon-button" disabled={!messages.length} onClick={() => setSelectionMode(true)} aria-label={t("groups.selectMessages")}><ListChecks size={19} /></button>
                <button className="icon-button" onClick={() => setModal(selectedFriend ? "friend-actions" : "group-info")} aria-label={t("messages.options")}><Ellipsis size={21} /></button>
              </header>
            )}

            <div className="message-scroll" ref={messageScrollRef} onScroll={onScrollMessages}>
              {messages.length === 0 && (
                <div className="conversation-intro">
                  {conversationProfile && (selectedFriend ? (
                    <Avatar
                      profile={conversationProfile}
                      customImage={showFriendIcons ? ephemeralAvatars[selectedFriend.id] : undefined}
                      size="xl"
                      preventSave={true}
                    />
                  ) : (
                    <div className="group-avatar intro-group"><Users size={26} /></div>
                  ))}
                  <h2>{conversationName}</h2>
                  <p>{selectedFriend ? selectedFriend.bio || "This is the beginning of your direct conversation." : t("messages.introGroupCount", { count: selectedGroup?.members.length ?? 0 })}</p>
                  <span><LockKeyhole size={13} /> {t("messages.encrypted")}</span>
                </div>
              )}

              {messages.length >= chatLimit - 5 && messages.length > 0 && (
                <div className="retention-note"><Info size={12} /> {t("messages.retention", { count: chatLimit })}</div>
              )}

              {messages.map((message, index) => {
                const mine = message.senderId === active.id;
                const previous = messages[index - 1];
                const showDate = !previous || new Date(previous.sentAt).toDateString() !== new Date(message.sentAt).toDateString();
                const checked = checkedMessages.includes(message.id);

                if (message.kind === "deletion-log") {
                  return (
                    <div key={message.id}>
                      {showDate && <div className="date-divider"><span>{formatDateDivider(message.sentAt)}</span></div>}
                      <motion.div
                        className={`deletion-log ${checked ? "checked" : ""} ${selectionMode ? "selectable" : ""}`}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        onClick={() => selectionMode && toggleChecked(message.id)}
                      >
                        {selectionMode && <span className="log-check">{checked && <Check size={12} />}</span>}
                        <Ban size={12} />
                        <span>{mine ? "You" : message.senderName} deleted a message</span>
                        <time>{formatTime(message.sentAt)}</time>
                        {!selectionMode && (
                          <button className="log-remove" onClick={(event) => { event.stopPropagation(); deleteSingleMessage(message); }} aria-label={t("messages.removeLog")}><X size={11} /></button>
                        )}
                      </motion.div>
                    </div>
                  );
                }

                const showSender = !!selectedGroup && !mine && (!previous || previous.senderId !== message.senderId || showDate);
                const readByThem = mine && selectedFriend && message.status === "sent" && theirReceipt >= message.sentAt;
                return (
                  <div key={message.id}>
                    {showDate && <div className="date-divider"><span>{formatDateDivider(message.sentAt)}</span></div>}
                    <motion.div
                      className={`message-line ${mine ? "mine" : ""} ${selectionMode ? "selectable" : ""} ${checked ? "checked" : ""}`}
                      initial={{ opacity: 0, y: 7 }}
                      animate={{ opacity: 1, y: 0 }}
                      onClick={() => selectionMode && toggleChecked(message.id)}
                    >
                      {selectionMode && <span className="bubble-check">{checked && <Check size={13} />}</span>}
                      <div
                        className={message.kind === "sticker" ? "message-bubble sticker" : "message-bubble"}
                        onDoubleClick={() => !selectionMode && handleCopy(message.text, t("toast.messageCopied"))}
                        title={selectionMode ? undefined : t("messages.doubleClickCopy")}
                        onContextMenu={(event) => {
                          if (selectionMode) return;
                          event.preventDefault();
                          setMessageActions(message);
                        }}
                        onTouchStart={() => startLongPress(message)}
                        onTouchEnd={endLongPress}
                        onTouchMove={endLongPress}
                        onTouchCancel={endLongPress}
                      >
                        {message.replyTo && (
                          <ReplyQuote
                            parent={messages.find((item) => item.id === message.replyTo)}
                            preview={message.replyPreview}
                          />
                        )}
                        {showSender && <small className="sender-name">{message.senderName}</small>}
                        {message.kind === "text" ? (
                          <MessageText text={message.text} linksEnabled={linksEnabled && !selectionMode} />
                        ) : (
                          <span>{message.text}</span>
                        )}
                        <small className="message-meta">
                          {formatTime(message.sentAt)}
                          {mine && message.status === "queued" && <><span>·</span><WifiOff size={10} /> {t("messages.queued")}</>}
                          {readByThem && <CheckCheck size={11} aria-label={t("messages.read")} />}
                          {!selectionMode && (
                            <button className="copy-msg-btn" onClick={(event) => { event.stopPropagation(); handleCopy(message.text, t("toast.messageCopied")); }} aria-label={t("messages.copy")}><Copy size={10} /></button>
                          )}
                        </small>
                      </div>
                    </motion.div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            <AnimatePresence>
              {!atBottom && (
                <motion.button
                  className="scroll-bottom"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 10 }}
                  onClick={() => { setAtBottom(true); messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }}
                  aria-label={t("messages.jumpLatest")}
                >
                  <ArrowDown size={17} />
                  {(unreadCounts[selectedChatId] ?? 0) > 0 && <span className="scroll-bottom-count">{unreadCounts[selectedChatId]}</span>}
                </motion.button>
              )}
            </AnimatePresence>

            <form className="composer" onSubmit={submitMessage}>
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
                    onClick={() => setReplyDraft(null)}
                    aria-label={t("messages.cancelReply")}
                  >
                    <X size={13} />
                  </button>
                </div>
              )}
              <AnimatePresence>
                {showEmoji && (
                  <EmojiPicker
                    onClose={() => setShowEmoji(false)}
                    onInsert={(emoji) => { updateDraft((messageText + emoji).slice(0, messageLimit)); sendTypingSignal(); }}
                    onSendSticker={(emoji) => sendMessage(emoji, "sticker")}
                  />
                )}
              </AnimatePresence>
              <button type="button" className="icon-button composer-icon" onClick={() => setShowEmoji((open) => !open)} aria-label={t("emoji.open")}><Smile size={21} /></button>
              <div className="composer-field">
                <input
                  ref={composerInputRef}
                  value={messageText}
                  onChange={(event) => { updateDraft(event.target.value.slice(0, messageLimit)); sendTypingSignal(); }}
                  placeholder={composerLocked ? t("messages.composerLocked") : selectedFriend && !peerOnline ? t("messages.composerQueued") : t("messages.composer")}
                  disabled={composerLocked}
                />
                <span className={messageText.length >= messageLimit ? "at-limit" : ""}>{messageText.length}/{messageLimit}</span>
              </div>
              <button className="send-button" disabled={!messageText.trim() || composerLocked} aria-label={t("oc.send")}><Send size={18} /></button>
            </form>
          </>
        )}
      </section>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) handleImportFile(file);
          event.currentTarget.value = "";
        }}
      />

      <AnimatePresence>
        {messageActions && (
          <Modal onClose={() => setMessageActions(null)} className="small-modal" labelledBy="message-actions-title">
            <ModalHeader
              title={t("messages.actionsTitle")}
              subtitle={previewText(messageActions.text, 60)}
              onClose={() => setMessageActions(null)}
            />
            <div className="action-list">
              <button onClick={() => beginReply(messageActions)}>
                <CornerDownRight size={18} />
                <span>
                  <strong>{t("messages.replyAction")}</strong>
                  <small>{t("messages.replyHint")}</small>
                </span>
              </button>
              <button onClick={() => { handleCopy(messageActions.text, t("toast.messageCopied")); setMessageActions(null); }}>
                <Copy size={18} />
                <span>
                  <strong>{t("common.copy")}</strong>
                  <small>{t("messages.copyHint")}</small>
                </span>
              </button>
              {messageActions.senderId === active?.id && messageActions.kind !== "deletion-log" && (
                <button
                  className="danger-text"
                  onClick={() => { deleteSingleMessage(messageActions); setMessageActions(null); }}
                >
                  <Trash2 size={18} />
                  <span>
                    <strong>{t("common.delete")}</strong>
                    <small>{t("messages.deleteForEveryone")}</small>
                  </span>
                </button>
              )}
            </div>
          </Modal>
        )}
        {modal === "add" && <AddFriendDialog onClose={closeAddDialog} inviteCode={inviteCode} inviteStatus={inviteStatus} onGenerate={generateInvite} onJoin={joinInvite} onCopy={handleCopy} />}
        {modal === "account" && <CreateAccountDialog accounts={data.accounts} onClose={() => setModal(null)} onCreate={createAdditionalAccount} />}
        {modal === "edit-profile" && <EditProfileDialog account={active} accounts={data.accounts} onClose={() => setModal(null)} onSave={saveProfile} />}
        {modal === "group" && <GroupDialog active={active} friends={friends} onClose={() => setModal(null)} onCreate={createGroup} />}
        {modal === "settings" && (
          <SettingsDialog
            theme={theme}
            onTheme={setTheme}
            linksEnabled={linksEnabled}
            onLinksEnabled={setLinksEnabled}
            showFriendIcons={showFriendIcons}
            onShowFriendIcons={setShowFriendIcons}
            longMessages={longMessages}
            onLongMessages={setLongMessages}
            storageBytes={storageBytes}
            pendingOutbox={data.outbox.filter((item) => item.ownerId === active.id).length}
            pendingGroupNotices={(data.groupDeletions[active.id] ?? []).length}
            pendingNotices={pendingNotices}
            deliveredNotices={deliveredNotices}
            noticeState={noticeState}
            friendCount={friends.length}
            connectedCount={onlineFriendCount}
            networkState={networkState}
            onNotifyNow={() => { setNotifyTick((n) => n + 1); notify(t("toast.checkingFriends")); }}
            onClose={() => setModal(null)}
            onExport={exportData}
            onImport={() => setModal("import")}
            onTransfer={() => setModal("transfer-send")}
            onEraseDevice={() => setModal("erase-device")}
            onShowTerms={() => setTermsReview(true)}
            locale={locale}
            onLocale={setLocale}
            termsAccepted={termsSatisfied}
            square={squareState}
            onSquareNickname={(nickname) => {
              squareMutate((state) => {
                if (!isValidNickname(nickname)) return;
                const tag = state.handle?.tag ?? String(nextTag(nickname, [])).slice(0, 4);
                state.handle = { nickname, tag };
              });
            }}
          />
        )}
        {modal === "timed-out-deletions" && (
          <TimedOutDeletionsDialog
            timedOutFriends={timedOutRemovalFriends}
            seenAt={lastSeenOf}
            onClose={() => setModal(null)}
            onFinalize={(friend) => {
              finalizeTimedOutRemoval(friend);
              if (timedOutRemovalFriends.length <= 1) setModal(null);
            }}
          />
        )}
        {(modal === "transfer-send" || modal === "transfer-receive") && (
          <TransferDialog
            mode={modal === "transfer-send" ? "send" : "receive"}
            snapshot={transferSnapshot}
            onClose={() => setModal(null)}
            onReceive={applyTransfer}
            onCopy={handleCopy}
            onEraseAfterSend={eraseDevice}
          />
        )}
        {modal === "delete-account" && (
          <Modal onClose={() => setModal(null)} className="small-modal" labelledBy="modal-title">
            <div className="danger-symbol"><Trash2 size={22} /></div>
            <h2 id="modal-title">Delete {active.nickname}?</h2>
            <p className="modal-copy">{t("identity.deleteBody")}</p>
            <div className="modal-actions vertical-mobile"><button className="secondary-button" onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="danger-button" onClick={deleteActiveAccount}>{t("identity.delete")}</button></div>
          </Modal>
        )}
        {modal === "erase-device" && (
          <Modal onClose={() => setModal(null)} className="small-modal" labelledBy="modal-title">
            <div className="danger-symbol"><Eraser size={22} /></div>
            <h2 id="modal-title">{t("delete.eraseTitle")}</h2>
            <p className="modal-copy">{t("delete.eraseBody")}</p>
            <div className="modal-actions vertical-mobile"><button className="secondary-button" onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="danger-button" onClick={eraseDevice}>{t("delete.erase")}</button></div>
          </Modal>
        )}
        {modal === "clear-history" && (
          <Modal onClose={() => setModal(null)} className="small-modal" labelledBy="modal-title">
            <div className="danger-symbol warning-symbol"><Eraser size={22} /></div>
            <h2 id="modal-title">{t("delete.clearTitle")}</h2>
            <p className="modal-copy">{t("delete.clearBody")}</p>
            <div className="modal-actions vertical-mobile"><button className="secondary-button" onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="danger-button" onClick={clearMyHistory}>{t("groups.clearHistory")}</button></div>
          </Modal>
        )}
        {modal === "purge-request" && (
          <Modal onClose={() => setModal(null)} className="small-modal" labelledBy="modal-title">
            <div className="danger-symbol warning-symbol"><AlertTriangle size={22} /></div>
            <h2 id="modal-title">{t("delete.purgeTitle")}</h2>
            <p className="modal-copy">This asks {conversationName} to erase the whole conversation — messages and deletion logs — on both devices at once. It only happens if they agree.</p>
            <div className="modal-actions vertical-mobile"><button className="secondary-button" onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="danger-button" onClick={requestPurge}>{t("delete.purgeSend")}</button></div>
          </Modal>
        )}
        {modal === "friend-actions" && selectedFriend && (
          <Modal onClose={() => setModal(null)} className="medium-modal" labelledBy="modal-title">
            <ModalHeader title={selectedFriend.nickname} subtitle={selectedFriend.bio || t("friends.directConnection")} onClose={() => setModal(null)} />
            <div className="seen-strip">
              <span className={peerOnline ? (peerIsAway ? "dot away" : "dot live") : "dot"} />
              {peerOnline
                ? (peerIsAway ? t("friends.connectedAway") : t("friends.connectedActive"))
                : `Last reached ${formatLastSeen(lastSeenOf(selectedFriend.id, selectedFriend.addedAt))}`}
              {timedOutRemovalFriends.some((item) => item.id === selectedFriend.id) && <em>· {t("friends.timedOutNote")}</em>}
            </div>
            <div className="action-list">
              {selectedFriend.deleteRequest?.direction === "in" && (
                <button onClick={() => { setIncomingDelete({ friendId: selectedFriend.id, requestId: selectedFriend.deleteRequest!.id }); setModal(null); }}><AlertTriangle size={18} /><span><strong>{t("actions.reviewDelete")}</strong><small>{t("actions.reviewDeleteHint")}</small></span></button>
              )}
              <button disabled={!messages.length} onClick={() => { setModal(null); setSelectionMode(true); }}><ListChecks size={18} /><span><strong>{t("groups.selectMessages")}</strong><small>{t("actions.selectMessagesHint")}</small></span></button>
              <button disabled={!messages.length} onClick={() => { exportConversation(); setModal(null); }}><Download size={18} /><span><strong>{t("groups.export")}</strong><small>{t("groups.exportHint")}</small></span></button>
              <button disabled={!messages.length} onClick={() => setModal("clear-history")}><Eraser size={18} /><span><strong>{t("groups.clearHistory")}</strong><small>{t("groups.clearHistoryHint")}</small></span></button>
              <button disabled={!peerOnline} onClick={() => setModal("purge-request")}><Database size={18} /><span><strong>{t("actions.eraseBoth")}</strong><small>{peerOnline ? t("actions.needsAgreement") : t("actions.eraseBothOffline")}</small></span></button>
              <div className="menu-divider" />
              {selectedFriend.relation === "blocked" ? (
                <button onClick={unblockFriend}><Shield size={18} /><span><strong>{t("actions.restore")}</strong><small>{t("actions.restoreHint")}</small></span></button>
              ) : (
                <button onClick={blockFriend}><ShieldOff size={18} /><span><strong>{t("actions.block")}</strong><small>{t("actions.blockHint")}</small></span></button>
              )}
              <button className="danger-text" onClick={requestDeleteFriend} disabled={selectedFriend.relation !== "active" || !!selectedFriend.deleteRequest}><Trash2 size={18} /><span><strong>{selectedFriend.deleteRequest?.direction === "out" ? t("actions.deleteFriendPending") : t("actions.deleteFriend")}</strong><small>{t("messages.requiresBothOnline")}</small></span></button>
              {timedOutRemovalFriends.some((item) => item.id === selectedFriend.id) && (
                <button className="danger-text" onClick={() => { finalizeTimedOutRemoval(selectedFriend); setModal(null); }}><UserX size={18} /><span><strong>{t("actions.finalizeDelete")}</strong><small>{t("actions.finalizeDeleteHint")}</small></span></button>
              )}
            </div>
          </Modal>
        )}
        {modal === "group-info" && selectedGroup && (
          <GroupInfoDialog
            group={selectedGroup}
            active={active}
            friends={friends}
            ephemeralAvatars={ephemeralAvatars}
            showFriendIcons={showFriendIcons}
            hasMessages={messages.length > 0}
            onClose={() => setModal(null)}
            onAdd={addGroupMembers}
            onDelete={() => deleteOrLeaveGroup("delete")}
            onLeave={() => deleteOrLeaveGroup("leave")}
            onClearHistory={() => setModal("clear-history")}
            onSelectMessages={() => { setModal(null); setSelectionMode(true); }}
            onExport={() => { exportConversation(); setModal(null); }}
          />
        )}
        {modal === "import" && (
          <Modal onClose={() => setModal(null)} className="medium-modal" labelledBy="modal-title">
            <ModalHeader title={t("settings.import")} subtitle={t("import.subtitle")} onClose={() => setModal(null)} />
            <div className="import-area">
              <button className="secondary-button wide" onClick={() => fileInputRef.current?.click()}><FileUp size={16} /> {t("import.chooseFile")}</button>
              <p className="small-label centered-label">{t("import.paste")}</p>
              <textarea className="import-textarea" value={importText} onChange={(event) => setImportText(event.target.value)} placeholder='{"version":1,"accounts":[...]}' rows={6} />
              <button className="primary-button wide" disabled={!importText.trim()} onClick={() => applyImport(importText)}>{t("import.fromText")}</button>
            </div>
          </Modal>
        )}
        {ocAvailable && ocLobbyOpen && (
          <OpenChatLobby
            onClose={() => setOcLobbyOpen(false)}
            onCreate={ocCreateRoom}
            onJoin={ocJoinRoom}
            joinedRooms={ocJoinedRooms}
            onOpenRoom={(roomId) => {
              setOcActiveRoomId(roomId);
              setOcLobbyOpen(false);
              setMobileChat(true);
            }}
            busy={ocBusy}
          />
        )}
        {ocAvailable && ocSettingsOpen && ocRoom && (
          <OpenChatSettingsDialog
            room={ocRoom}
            myMember={ocMyMember}
            onClose={() => setOcSettingsOpen(false)}
            onSave={ocUpdateSettings}
            onCopy={handleCopy}
            onLeave={ocLeaveRoom}
            onDelete={ocDeleteRoom}
            onRename={ocRenameSelf}
          />
        )}
        {ocAvailable && ocMembersOpen && ocRoom && (
          <OpenChatMembersDialog
            room={ocRoom}
            myMember={ocMyMember}
            onClose={() => setOcMembersOpen(false)}
            onPromote={ocPromote}
            onDemote={ocDemote}
            onKick={ocKick}
          />
        )}
        {ocAvailable && ocRulesOpen && ocRoom && (
          <OpenChatRulesDialog room={ocRoom} onClose={() => setOcRulesOpen(false)} />
        )}
        {ocAvailable && termsReview && (
          <TermsDialog
            mode={termsNeedsUpdate ? "update" : "onboarding"}
            onAccept={handleAcceptTerms}
            onClose={() => setTermsReview(false)}
          />
        )}
        {modal === "about" && (
          <Modal onClose={() => setModal(null)} className="medium-modal" labelledBy="modal-title">
            <ModalHeader title={t("identity.about")} subtitle={t("about.subtitle")} onClose={() => setModal(null)} />
            <div className="about-list">
              <div><LockKeyhole size={18} /><span><strong>{t("about.noDatabase.title")}</strong><p>{t("about.noDatabase.body")}</p></span></div>
              <div><Radio size={18} /><span><strong>{t("about.relay.title")}</strong><p>{t("about.relay.body")}</p></span></div>
              <div><ImageIcon size={18} /><span><strong>{t("about.avatars.title")}</strong><p>{t("about.avatars.body")}</p></span></div>
              <div><Ban size={18} /><span><strong>{t("about.logs.title")}</strong><p>{t("about.logs.body")}</p></span></div>
              <div><Database size={18} /><span><strong>{t("about.retention.title")}</strong><p>{t("about.retention.line", { direct: DIRECT_LIMIT, perMember: GROUP_PER_MEMBER })}</p></span></div>
              <div><WifiOff size={18} /><span><strong>{t("about.inbox.title")}</strong><p>{t("about.inbox.body")}</p></span></div>
              <div><BellRing size={18} /><span><strong>{t("about.identity.title")}</strong><p>{t("about.identity.body")}</p></span></div>
              <div><Clock size={18} /><span><strong>{t("delete.timedOutTitle")}</strong><p>{t("delete.timedOutSubtitle")}</p></span></div>
              <div><AlertTriangle size={18} /><span><strong>{t("about.availability.title")}</strong><p>{t("about.availability.body")}</p></span></div>
            </div>
            <div className="about-actions">
              <button className="secondary-button" onClick={exportData}><Download size={16} /> {t("settings.export")}</button>
              <button className="secondary-button" onClick={() => setModal("import")}><FileUp size={16} /> {t("settings.import")}</button>
            </div>
          </Modal>
        )}
        {incomingDelete && (
          <Modal onClose={() => setIncomingDelete(null)} className="small-modal" labelledBy="delete-request-title">
            <div className="danger-symbol warning-symbol"><AlertTriangle size={22} /></div>
            <h2 id="delete-request-title">{t("delete.requestTitle")}</h2>
            <p className="modal-copy">{friends.find((friend) => friend.id === incomingDelete.friendId)?.nickname ?? t("friends.friendFallback")} requested mutual deletion. If you agree, both sides must exchange a new connection number to become friends again.</p>
            <div className="modal-actions vertical-mobile"><button className="secondary-button" onClick={() => answerDeleteRequest(false)}>{t("delete.keep")}</button><button className="danger-button" onClick={() => answerDeleteRequest(true)}>{t("delete.agree")}</button></div>
          </Modal>
        )}
        {incomingPurge && (
          <Modal onClose={() => setIncomingPurge(null)} className="small-modal" labelledBy="purge-request-title">
            <div className="danger-symbol warning-symbol"><Database size={22} /></div>
            <h2 id="purge-request-title">{t("delete.purgeTitle")}</h2>
            <p className="modal-copy">{friends.find((friend) => friend.id === incomingPurge.friendId)?.nickname ?? t("friends.friendFallback")} wants to erase every message and deletion log you two exchanged, on both devices. You stay friends.</p>
            <div className="modal-actions vertical-mobile"><button className="secondary-button" onClick={() => answerPurge(false)}>{t("delete.keepHistory")}</button><button className="danger-button" onClick={() => answerPurge(true)}>{t("delete.agreeErase")}</button></div>
          </Modal>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && <motion.div className="toast" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}><CheckCircle2 size={17} />{toast}</motion.div>}
      </AnimatePresence>
    </main>
  );
}

export default App;
