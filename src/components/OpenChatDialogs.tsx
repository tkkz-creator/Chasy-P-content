import { useEffect, useMemo, useState } from "react";
import { Modal, ModalHeader } from "./Modal";
import {
  AlertTriangle,
  Check,
  Copy,
  Crown,
  DoorOpen,
  Lock,
  Plus,
  Radio,
  RefreshCw,
  Shield,
  ShieldOff,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  MAX_BANNED_WORD_LENGTH,
  MAX_BANNED_WORDS,
  normalizeBannedWords,
} from "../lib/moderation";
import {
  OPEN_CHAT_MAX_ADMINS,
  OPEN_CHAT_MAX_MEMBERS,
  OPEN_CHAT_NAME_MAX,
  OPEN_CHAT_RULES_MAX,
  OPEN_CHAT_TOPIC_MAX,
  adminCount,
  anonymousLabel,
  canPromoteToAdmin,
  isValidRoomCode,
  normalizeRoomCode,
  normalizeRoomName,
  normalizeRoomRules,
  normalizeRoomTopic,
  type OpenChatMember,
  type OpenChatRoom,
} from "../lib/openchat";

type Clipboard = (text: string, label: string) => void;

/* ------------------------------ create / join ----------------------------- */

export function OpenChatLobby({
  onClose,
  onCreate,
  onJoin,
  joinedRooms,
  onOpenRoom,
  busy,
}: {
  onClose: () => void;
  onCreate: (name: string, topic: string, rules: string) => void;
  onJoin: (code: string) => void;
  joinedRooms: OpenChatRoom[];
  onOpenRoom: (roomId: string) => void;
  busy: string;
}) {
  const [mode, setMode] = useState<"create" | "join">("create");
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [rules, setRules] = useState("");
  const [code, setCode] = useState("");

  const canCreate = normalizeRoomName(name).length >= 3;

  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="openchat-lobby-title">
      <ModalHeader
        title="Open Chat"
        subtitle="Anonymous public rooms. You appear only as “User: N”."
        onClose={onClose}
      />

      <div className="segmented-control">
        <button className={mode === "create" ? "active" : ""} onClick={() => setMode("create")}>
          Create a room
        </button>
        <button className={mode === "join" ? "active" : ""} onClick={() => setMode("join")}>
          Join with a code
        </button>
      </div>

      {mode === "create" ? (
        <div className="form-stack">
          <label className="field-label" htmlFor="oc-name">
            Room name
          </label>
          <div className="field-shell">
            <input
              id="oc-name"
              value={name}
              onChange={(event) => setName(event.target.value.slice(0, OPEN_CHAT_NAME_MAX))}
              placeholder="Late night talk"
              autoComplete="off"
            />
            <span>
              {name.length}/{OPEN_CHAT_NAME_MAX}
            </span>
          </div>

          <label className="field-label" htmlFor="oc-topic">
            Topic <em className="optional-tag">optional</em>
          </label>
          <div className="field-shell">
            <input
              id="oc-topic"
              value={topic}
              onChange={(event) => setTopic(event.target.value.slice(0, OPEN_CHAT_TOPIC_MAX))}
              placeholder="What is this room about?"
            />
            <span>
              {topic.length}/{OPEN_CHAT_TOPIC_MAX}
            </span>
          </div>

          <label className="field-label" htmlFor="oc-rules">
            Room rules <em className="optional-tag">shown to everyone who joins</em>
          </label>
          <div className="field-shell textarea-shell">
            <textarea
              id="oc-rules"
              rows={4}
              value={rules}
              onChange={(event) => setRules(event.target.value.slice(0, OPEN_CHAT_RULES_MAX))}
              placeholder="Be kind. No spam. Stay on topic."
            />
            <span>
              {rules.length}/{OPEN_CHAT_RULES_MAX}
            </span>
          </div>

          {busy && <p className="invite-status">{busy}</p>}

          <button
            className="primary-button wide"
            disabled={!canCreate || !!busy}
            onClick={() => onCreate(normalizeRoomName(name), normalizeRoomTopic(topic), normalizeRoomRules(rules))}
          >
            <Sparkles size={15} /> Create room as Owner
          </button>
          <p className="dialog-footnote">
            A room holds up to {OPEN_CHAT_MAX_MEMBERS} members and {OPEN_CHAT_MAX_ADMINS} administrators.
            As Owner you set the rules and banned words, and can appoint moderators.
          </p>
        </div>
      ) : (
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (isValidRoomCode(code)) onJoin(normalizeRoomCode(code));
          }}
        >
          <label className="field-label" htmlFor="oc-code">
            6-character room code
          </label>
          <input
            id="oc-code"
            className="code-input"
            value={code}
            onChange={(event) => setCode(normalizeRoomCode(event.target.value))}
            placeholder="A7K2Q9"
            autoComplete="off"
            autoFocus
          />
          {busy && <p className="invite-status centered">{busy}</p>}
          <button className="primary-button wide" disabled={!isValidRoomCode(code) || !!busy}>
            <Radio size={15} /> Join room
          </button>
          <p className="dialog-footnote">
            Anyone with the code can join. Your nickname, profile, and friends are never shared with
            the room — only your anonymous number.
          </p>
        </form>
      )}

      {joinedRooms.length > 0 && (
        <>
          <p className="small-label section-gap">Rooms you are in</p>
          <div className="action-list compact-actions">
            {joinedRooms.map((room) => (
              <button key={room.id} onClick={() => onOpenRoom(room.id)}>
                <Users size={18} />
                <span>
                  <strong>{room.name}</strong>
                  <small>
                    {room.members.length}/{OPEN_CHAT_MAX_MEMBERS} members · code {room.code}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      <div className="technical-note">
        <Lock size={16} />
        <p>
          Open Chat rooms are public to anyone holding the code. The room Owner relays traffic, so
          they can see that a message was sent even though it is encrypted in transit.
        </p>
      </div>
    </Modal>
  );
}

/* ------------------------------- room settings ---------------------------- */

export function OpenChatSettingsDialog({
  room,
  myMember,
  onClose,
  onSave,
  onCopy,
  onLeave,
  onDelete,
}: {
  room: OpenChatRoom;
  myMember: OpenChatMember | undefined;
  onClose: () => void;
  onSave: (patch: { name?: string; topic?: string; rules?: string; bannedWords?: string[] }) => void;
  onCopy: Clipboard;
  onLeave: () => void;
  onDelete: () => void;
}) {
  const isOwner = myMember?.role === "owner";
  const canModerate = isOwner || myMember?.role === "admin";
  const [name, setName] = useState(room.name);
  const [topic, setTopic] = useState(room.topic);
  const [rules, setRules] = useState(room.rules);
  const [wordDraft, setWordDraft] = useState("");
  const [words, setWords] = useState<string[]>(room.bannedWords);

  useEffect(() => {
    setName(room.name);
    setTopic(room.topic);
    setRules(room.rules);
    setWords(room.bannedWords);
  }, [room.id, room.name, room.topic, room.rules, room.bannedWords]);

  const dirty =
    name !== room.name ||
    topic !== room.topic ||
    rules !== room.rules ||
    words.join("|") !== room.bannedWords.join("|");

  const addWords = () => {
    const additions = wordDraft
      .split(/[,\n]/g)
      .map((word) => word.trim())
      .filter(Boolean);
    if (!additions.length) return;
    setWords(normalizeBannedWords([...words, ...additions]));
    setWordDraft("");
  };

  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="openchat-settings-title">
      <ModalHeader title={`${room.name} · settings`} subtitle={`Code ${room.code}`} onClose={onClose} />

      <div className="oc-code-row">
        <span className="oc-code-badge">{room.code}</span>
        <button className="secondary-button small" onClick={() => onCopy(room.code, "Room code copied")}>
          <Copy size={14} /> Copy code
        </button>
      </div>

      {canModerate ? (
        <>
          <label className="field-label" htmlFor="oc-edit-name">
            Room name
          </label>
          <div className="field-shell">
            <input
              id="oc-edit-name"
              value={name}
              onChange={(event) => setName(event.target.value.slice(0, OPEN_CHAT_NAME_MAX))}
              disabled={!isOwner}
            />
            <span>
              {name.length}/{OPEN_CHAT_NAME_MAX}
            </span>
          </div>

          <label className="field-label" htmlFor="oc-edit-topic">
            Topic
          </label>
          <div className="field-shell">
            <input
              id="oc-edit-topic"
              value={topic}
              onChange={(event) => setTopic(event.target.value.slice(0, OPEN_CHAT_TOPIC_MAX))}
              disabled={!isOwner}
            />
            <span>
              {topic.length}/{OPEN_CHAT_TOPIC_MAX}
            </span>
          </div>

          <label className="field-label" htmlFor="oc-edit-rules">
            Room rules
          </label>
          <div className="field-shell textarea-shell">
            <textarea
              id="oc-edit-rules"
              rows={4}
              value={rules}
              onChange={(event) => setRules(event.target.value.slice(0, OPEN_CHAT_RULES_MAX))}
            />
            <span>
              {rules.length}/{OPEN_CHAT_RULES_MAX}
            </span>
          </div>

          <p className="small-label section-gap">
            Banned words · {words.length}/{MAX_BANNED_WORDS}
          </p>
          <p className="settings-hint">
            When a banned word is sent, only that word becomes <code>*****</code> — the rest of the
            message is shown unchanged.
          </p>
          <div className="oc-word-input">
            <input
              value={wordDraft}
              onChange={(event) => setWordDraft(event.target.value.slice(0, MAX_BANNED_WORD_LENGTH))}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addWords();
                }
              }}
              placeholder="Type a word and press Enter"
              aria-label="Add a banned word"
            />
            <button className="secondary-button small" onClick={addWords} disabled={!wordDraft.trim()}>
              <Plus size={14} /> Add
            </button>
          </div>
          <div className="oc-word-chips">
            {words.length === 0 && <p className="empty-picker">No banned words yet.</p>}
            {words.map((word) => (
              <span key={word} className="oc-word-chip">
                {word}
                <button
                  onClick={() => setWords(words.filter((item) => item !== word))}
                  aria-label={`Remove ${word}`}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>

          <button
            className="primary-button wide"
            disabled={!dirty || !name.trim()}
            onClick={() =>
              onSave({
                name: normalizeRoomName(name),
                topic: normalizeRoomTopic(topic),
                rules: normalizeRoomRules(rules),
                bannedWords: normalizeBannedWords(words),
              })
            }
          >
            <Check size={15} /> Save room settings
          </button>
        </>
      ) : (
        <>
          <p className="small-label">Room rules</p>
          <p className="oc-rules-body">{room.rules || "The Owner has not written any rules yet."}</p>
        </>
      )}

      <div className="action-list compact-actions section-gap">
        <button onClick={onLeave}>
          <DoorOpen size={18} />
          <span>
            <strong>Leave room</strong>
            <small>Your messages stay visible to the room.</small>
          </span>
        </button>
        {isOwner && (
          <button className="danger-text" onClick={onDelete}>
            <Trash2 size={18} />
            <span>
              <strong>Delete room</strong>
              <small>Removes the room for everyone.</small>
            </span>
          </button>
        )}
      </div>
    </Modal>
  );
}

/* -------------------------------- members -------------------------------- */

export function OpenChatMembersDialog({
  room,
  myMember,
  onClose,
  onPromote,
  onDemote,
  onKick,
}: {
  room: OpenChatRoom;
  myMember: OpenChatMember | undefined;
  onClose: () => void;
  onPromote: (memberId: string) => void;
  onDemote: (memberId: string) => void;
  onKick: (memberId: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const isOwner = myMember?.role === "owner";
  const admins = adminCount(room);
  const canPromoteMore = canPromoteToAdmin(room);

  const visible = useMemo(() => {
    const query = filter.trim();
    const sorted = room.members.slice().sort((a, b) => a.userNumber - b.userNumber);
    if (!query) return sorted;
    return sorted.filter((member) => String(member.userNumber).includes(query.replace(/^user:?\s*/i, "")));
  }, [room.members, filter]);

  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="openchat-members-title">
      <ModalHeader
        title="Members"
        subtitle={`${room.members.length}/${OPEN_CHAT_MAX_MEMBERS} members · ${admins}/${OPEN_CHAT_MAX_ADMINS} administrators`}
        onClose={onClose}
      />

      <div className="search-box oc-member-search">
        <Users size={16} />
        <input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Filter by user number"
          aria-label="Filter members by number"
        />
      </div>

      {!isOwner && (
        <p className="settings-hint">
          Only the Owner can appoint or remove administrators. Administrators can set rules, filter
          banned words, and remove members.
        </p>
      )}
      {isOwner && !canPromoteMore && (
        <p className="settings-hint danger-text">
          The administrator limit of {OPEN_CHAT_MAX_ADMINS} has been reached. Demote someone before
          promoting another member.
        </p>
      )}

      <div className="oc-member-list">
        {visible.map((member) => {
          const isMe = member.id === myMember?.id;
          const isRoomOwner = member.role === "owner" || member.id === room.ownerId;
          return (
            <div key={member.id} className="oc-member-row">
              <span className={`oc-number ${member.role}`}>{member.userNumber}</span>
              <span className="oc-member-copy">
                <strong>
                  {anonymousLabel(member.userNumber)}
                  {isMe && <em className="oc-you">you</em>}
                </strong>
                <small>
                  {isRoomOwner ? (
                    <>
                      <Crown size={11} /> Owner
                    </>
                  ) : member.role === "admin" ? (
                    <>
                      <Shield size={11} /> Administrator
                    </>
                  ) : (
                    "Member"
                  )}
                </small>
              </span>
              {isOwner && !isRoomOwner && (
                <span className="oc-member-actions">
                  {member.role === "admin" ? (
                    <button
                      className="icon-button tiny"
                      onClick={() => onDemote(member.id)}
                      title="Remove administrator"
                      aria-label={`Demote ${anonymousLabel(member.userNumber)}`}
                    >
                      <ShieldOff size={14} />
                    </button>
                  ) : (
                    <button
                      className="icon-button tiny"
                      disabled={!canPromoteMore}
                      onClick={() => onPromote(member.id)}
                      title={
                        canPromoteMore
                          ? "Make administrator"
                          : `Administrator limit of ${OPEN_CHAT_MAX_ADMINS} reached`
                      }
                      aria-label={`Promote ${anonymousLabel(member.userNumber)}`}
                    >
                      <Shield size={14} />
                    </button>
                  )}
                  <button
                    className="icon-button tiny danger-icon"
                    onClick={() => onKick(member.id)}
                    title="Remove from room"
                    aria-label={`Remove ${anonymousLabel(member.userNumber)}`}
                  >
                    <X size={14} />
                  </button>
                </span>
              )}
            </div>
          );
        })}
        {visible.length === 0 && <p className="empty-picker">No member with that number.</p>}
      </div>

      <div className="technical-note">
        <AlertTriangle size={16} />
        <p>
          Open Chat is anonymous: you cannot see anyone’s nickname or profile here, and they cannot
          see yours. Numbers are assigned per room and are not tied to your identity.
        </p>
      </div>
    </Modal>
  );
}

/* ---------------------------------- rules --------------------------------- */

export function OpenChatRulesDialog({ room, onClose }: { room: OpenChatRoom; onClose: () => void }) {
  return (
    <Modal onClose={onClose} className="small-modal" labelledBy="openchat-rules-title">
      <ModalHeader title="Room rules" subtitle={room.name} onClose={onClose} />
      <p className="oc-rules-body">{room.rules || "The Owner has not written any rules yet."}</p>
      <button className="secondary-button wide" onClick={onClose}>
        I understand
      </button>
    </Modal>
  );
}

/* ------------------------------ room browser ------------------------------ */

export function OpenChatDiscoverDialog({
  activeRoomIds,
  onClose,
  onNewRoom,
  onRefresh,
}: {
  activeRoomIds: string[];
  onClose: () => void;
  onNewRoom: () => void;
  onRefresh: () => void;
}) {
  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="openchat-discover-title">
      <ModalHeader
        title="Open Chat"
        subtitle="Create a room, or join one with a code."
        onClose={onClose}
      />
      <div className="action-list">
        <button onClick={onNewRoom}>
          <Plus size={18} />
          <span>
            <strong>Create a room</strong>
            <small>You become the Owner and can appoint {OPEN_CHAT_MAX_ADMINS} administrators.</small>
          </span>
        </button>
        <button onClick={onRefresh}>
          <RefreshCw size={18} />
          <span>
            <strong>Reconnect rooms</strong>
            <small>Re-announce yourself to rooms you have joined.</small>
          </span>
        </button>
      </div>
      {activeRoomIds.length === 0 && (
        <p className="empty-picker">You have not joined any Open Chat rooms yet.</p>
      )}
    </Modal>
  );
}

