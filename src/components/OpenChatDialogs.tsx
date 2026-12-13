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
  OPEN_CHAT_CODE_LENGTH,
  OPEN_CHAT_MAX_ADMINS,
  OPEN_CHAT_MAX_MEMBERS,
  OPEN_CHAT_NAME_MAX,
  OPEN_CHAT_RULES_MAX,
  OPEN_CHAT_TOPIC_MAX,
  adminCount,
  seatLabel,
  canPromoteToAdmin,
  isValidRoomCode,
  normalizeRoomCode,
  normalizeRoomName,
  normalizeRoomRules,
  normalizeRoomTopic,
  type OpenChatMember,
  type OpenChatRoom,
} from "../lib/openchat";
import {
  NICKNAME_MAX,
  isValidNickname,
  openChatLabel,
  sanitizeNickname,
} from "../lib/nickname";
import { useT } from "../i18n/I18nProvider";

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
  const t = useT();

  const canCreate = normalizeRoomName(name).length >= 3;

  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="openchat-lobby-title">
      <ModalHeader
        title={t("oc.title")}
        subtitle={t("oc.lobbySubtitle")}
        onClose={onClose}
      />

      <div className="segmented-control">
        <button className={mode === "create" ? "active" : ""} onClick={() => setMode("create")}>
          {t("oc.createTab")}
        </button>
        <button className={mode === "join" ? "active" : ""} onClick={() => setMode("join")}>
          {t("oc.joinTab")}
        </button>
      </div>

      {mode === "create" ? (
        <div className="form-stack">
          <label className="field-label" htmlFor="oc-name">
            {t("oc.roomName")}
          </label>
          <div className="field-shell">
            <input
              id="oc-name"
              value={name}
              onChange={(event) => setName(event.target.value.slice(0, OPEN_CHAT_NAME_MAX))}
              placeholder={t("oc.roomNamePlaceholder")}
              autoComplete="off"
            />
            <span>
              {name.length}/{OPEN_CHAT_NAME_MAX}
            </span>
          </div>

          <label className="field-label" htmlFor="oc-topic">
            {t("oc.topic")} <em className="optional-tag">{t("oc.optionalTag")}</em>
          </label>
          <div className="field-shell">
            <input
              id="oc-topic"
              value={topic}
              onChange={(event) => setTopic(event.target.value.slice(0, OPEN_CHAT_TOPIC_MAX))}
              placeholder={t("oc.topicPlaceholder")}
            />
            <span>
              {topic.length}/{OPEN_CHAT_TOPIC_MAX}
            </span>
          </div>

          <label className="field-label" htmlFor="oc-rules">
            {t("oc.rules")} <em className="optional-tag">{t("oc.rulesHint")}</em>
          </label>
          <div className="field-shell textarea-shell">
            <textarea
              id="oc-rules"
              rows={4}
              value={rules}
              onChange={(event) => setRules(event.target.value.slice(0, OPEN_CHAT_RULES_MAX))}
              placeholder={t("oc.rulesPlaceholder")}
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
            <Sparkles size={15} /> {t("oc.create")}
          </button>
          <p className="dialog-footnote">
            {t("oc.createFootnote", {
              members: OPEN_CHAT_MAX_MEMBERS,
              admins: OPEN_CHAT_MAX_ADMINS,
            })}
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
            {t("oc.joinCodeLabel")}
          </label>
          <input
            id="oc-code"
            className="code-input"
            value={code}
            onChange={(event) => setCode(normalizeRoomCode(event.target.value))}
            placeholder={"A7K2Q9X".slice(0, OPEN_CHAT_CODE_LENGTH)}
            autoComplete="off"
            autoFocus
          />
          {busy && <p className="invite-status centered">{busy}</p>}
          <button className="primary-button wide" disabled={!isValidRoomCode(code) || !!busy}>
            <Radio size={15} /> {t("oc.join")}
          </button>
          <p className="dialog-footnote">{t("oc.joinFootnote")}</p>
        </form>
      )}

      {joinedRooms.length > 0 && (
        <>
          <p className="small-label section-gap">{t("oc.yourRooms")}</p>
          <div className="action-list compact-actions">
            {joinedRooms.map((room) => (
              <button key={room.id} onClick={() => onOpenRoom(room.id)}>
                <Users size={18} />
                <span>
                  <strong>{room.name}</strong>
                  <small>
                    {t("oc.roomMeta", {
                      count: room.members.length,
                      max: OPEN_CHAT_MAX_MEMBERS,
                      code: room.code,
                    })}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      <div className="technical-note">
        <Lock size={16} />
        <p>{t("oc.technical")}</p>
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
  onRename,
}: {
  room: OpenChatRoom;
  myMember: OpenChatMember | undefined;
  onClose: () => void;
  onSave: (patch: { name?: string; topic?: string; rules?: string; bannedWords?: string[] }) => void;
  onCopy: Clipboard;
  onLeave: () => void;
  onDelete: () => void;
  /** Renames this seat: a short nickname plus a stable four-digit tag. */
  onRename: (nickname: string) => void;
}) {
  const t = useT();
  const isOwner = myMember?.role === "owner";
  const canModerate = isOwner || myMember?.role === "admin";
  const [name, setName] = useState(room.name);
  const [topic, setTopic] = useState(room.topic);
  const [rules, setRules] = useState(room.rules);
  const [wordDraft, setWordDraft] = useState("");
  const [words, setWords] = useState<string[]>(room.bannedWords);
  const [nicknameDraft, setNicknameDraft] = useState(myMember?.nickname ?? "");
  const [nicknameError, setNicknameError] = useState("");
  const previewNickname = sanitizeNickname(nicknameDraft) || "user1";
  const previewHandle = openChatLabel(
    { nickname: isValidNickname(previewNickname) ? previewNickname : "user1", tag: myMember?.tag ?? 0 },
    myMember?.userNumber ?? 1
  );

  useEffect(() => {
    setNicknameDraft(myMember?.nickname ?? "");
  }, [myMember?.nickname, room.id]);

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
      <ModalHeader
        title={t("oc.roomSettingsTitle", { name: room.name })}
        subtitle={t("oc.codeSubtitle", { code: room.code })}
        onClose={onClose}
      />

      <div className="oc-code-row">
        <span className="oc-code-badge">{room.code}</span>
        <button className="secondary-button small" onClick={() => onCopy(room.code, t("toast.codeCopied"))}>
          <Copy size={14} /> {t("common.copyCode")}
        </button>
      </div>

      <div className="oc-nickname-card">
        <label className="field">
          <span>{t("oc.nickname")}</span>
          <input
            className="text-input"
            value={nicknameDraft}
            maxLength={NICKNAME_MAX}
            placeholder={t("oc.nickname")}
            onChange={(event) => {
              setNicknameDraft(event.target.value);
              setNicknameError("");
            }}
            aria-invalid={!!nicknameError}
          />
        </label>
        <div className="oc-nickname-row">
          <span className="oc-handle-preview">{previewHandle}</span>
          <button
            className="secondary-button small"
            onClick={() => {
              const cleaned = sanitizeNickname(nicknameDraft);
              if (!isValidNickname(cleaned)) {
                setNicknameError(t("oc.nicknameInvalid"));
                return;
              }
              onRename(cleaned);
            }}
          >
            {t("common.save")}
          </button>
        </div>
        <small className={nicknameError ? "field-hint danger-text" : "field-hint"}>
          {nicknameError || t("oc.nicknameHint", { example: openChatLabel({ nickname: "user1", tag: 4821 }, 1) })}
        </small>
        <small className="field-hint">{t("oc.nicknameTag")}</small>
      </div>

      {canModerate ? (
        <>
          <label className="field-label" htmlFor="oc-edit-name">
            {t("oc.roomName")}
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
            {t("oc.topic")}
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
            {t("oc.rules")}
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
            {t("oc.bannedWords")} · {words.length}/{MAX_BANNED_WORDS}
          </p>
          <p className="settings-hint">{t("oc.bannedWordsHint")}</p>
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
              placeholder={t("oc.addWordPlaceholder")}
              aria-label={t("oc.addWord")}
            />
            <button className="secondary-button small" onClick={addWords} disabled={!wordDraft.trim()}>
              <Plus size={14} /> {t("oc.addWord")}
            </button>
          </div>
          <div className="oc-word-chips">
            {words.length === 0 && <p className="empty-picker">{t("oc.bannedWordsEmpty")}</p>}
            {words.map((word) => (
              <span key={word} className="oc-word-chip">
                {word}
                <button
                  onClick={() => setWords(words.filter((item) => item !== word))}
                  aria-label={t("oc.removeWord", { word })}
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
            <Check size={15} /> {t("oc.saveSettings")}
          </button>
        </>
      ) : (
        <>
          <p className="small-label">{t("oc.rules")}</p>
          <p className="oc-rules-body">{room.rules || t("oc.noRules")}</p>
        </>
      )}

      <div className="action-list compact-actions section-gap">
        <button onClick={onLeave}>
          <DoorOpen size={18} />
          <span>
            <strong>{t("oc.leaveRoom")}</strong>
            <small>{t("oc.leaveHint")}</small>
          </span>
        </button>
        {isOwner && (
          <button className="danger-text" onClick={onDelete}>
            <Trash2 size={18} />
            <span>
              <strong>{t("oc.deleteRoom")}</strong>
              <small>{t("oc.deleteRoomHint")}</small>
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
  const t = useT();
  const [filter, setFilter] = useState("");
  const isOwner = myMember?.role === "owner";
  const admins = adminCount(room);
  const canPromoteMore = canPromoteToAdmin(room);

  const visible = useMemo(() => {
    const query = filter.trim();
    const sorted = room.members.slice().sort((a, b) => a.userNumber - b.userNumber);
    if (!query) return sorted;
    const needle = query.replace(/^user:?\s*/i, "");
    return sorted.filter(
      (member) =>
        String(member.userNumber).includes(needle) ||
        seatLabel(member).toLowerCase().includes(query.toLowerCase())
    );
  }, [room.members, filter]);

  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="openchat-members-title">
      <ModalHeader
        title={t("oc.membersTitle")}
        subtitle={t("oc.membersMeta", {
          count: room.members.length,
          max: OPEN_CHAT_MAX_MEMBERS,
          admins,
          adminMax: OPEN_CHAT_MAX_ADMINS,
        })}
        onClose={onClose}
      />

      <div className="search-box oc-member-search">
        <Users size={16} />
        <input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={t("oc.memberFilterPlaceholder")}
          aria-label={t("oc.memberFilterAria")}
        />
      </div>

      {!isOwner && (
        <p className="settings-hint">{t("oc.onlyOwnerPromote")}</p>
      )}
      {isOwner && !canPromoteMore && (
        <p className="settings-hint danger-text">
          {t("oc.adminLimitReached", { count: OPEN_CHAT_MAX_ADMINS })}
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
                  {seatLabel(member)}
                  {isMe && <em className="oc-you">{t("common.you")}</em>}
                </strong>
                <small>
                  {isRoomOwner ? (
                    <>
                      <Crown size={11} /> {t("common.owner")}
                    </>
                  ) : member.role === "admin" ? (
                    <>
                      <Shield size={11} /> {t("common.administrator")}
                    </>
                  ) : (
                    t("common.member")
                  )}
                </small>
              </span>
              {isOwner && !isRoomOwner && (
                <span className="oc-member-actions">
                  {member.role === "admin" ? (
                    <button
                      className="icon-button tiny"
                      data-action="demote"
                      onClick={() => onDemote(member.id)}
                      title={t("oc.demote")}
                      aria-label={t("oc.demoteAria", { name: seatLabel(member) })}
                    >
                      <ShieldOff size={14} />
                    </button>
                  ) : (
                    <button
                      className="icon-button tiny"
                      data-action="promote"
                      disabled={!canPromoteMore}
                      onClick={() => onPromote(member.id)}
                      title={
                        canPromoteMore
                          ? t("oc.promote")
                          : t("oc.promoteLimitTitle", { count: OPEN_CHAT_MAX_ADMINS })
                      }
                      aria-label={t("oc.promoteAria", { name: seatLabel(member) })}
                    >
                      <Shield size={14} />
                    </button>
                  )}
                  <button
                    className="icon-button tiny danger-icon"
                    data-action="kick"
                    onClick={() => onKick(member.id)}
                    title={t("oc.kick")}
                    aria-label={t("oc.kickAria", { name: seatLabel(member) })}
                  >
                    <X size={14} />
                  </button>
                </span>
              )}
            </div>
          );
        })}
        {visible.length === 0 && <p className="empty-picker">{t("oc.memberSearchEmpty")}</p>}
      </div>

      <div className="technical-note">
        <AlertTriangle size={16} />
        <p>{t("oc.anonymityNoteFull")}</p>
      </div>
    </Modal>
  );
}

/* ---------------------------------- rules --------------------------------- */

export function OpenChatRulesDialog({ room, onClose }: { room: OpenChatRoom; onClose: () => void }) {
  const t = useT();
  return (
    <Modal onClose={onClose} className="small-modal" labelledBy="openchat-rules-title">
      <ModalHeader title={t("oc.rulesTitle")} subtitle={room.name} onClose={onClose} />
      <p className="oc-rules-body">{room.rules || t("oc.noRules")}</p>
      <button className="secondary-button wide" onClick={onClose}>
        {t("oc.understood")}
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
  const t = useT();
  return (
    <Modal onClose={onClose} className="medium-modal" labelledBy="openchat-discover-title">
      <ModalHeader
        title={t("oc.title")}
        subtitle={t("oc.discoverSubtitle")}
        onClose={onClose}
      />
      <div className="action-list">
        <button onClick={onNewRoom}>
          <Plus size={18} />
          <span>
            <strong>{t("oc.createTab")}</strong>
            <small>{t("oc.newRoomHint", { count: OPEN_CHAT_MAX_ADMINS })}</small>
          </span>
        </button>
        <button onClick={onRefresh}>
          <RefreshCw size={18} />
          <span>
            <strong>{t("oc.reconnect")}</strong>
            <small>{t("oc.reconnectHint")}</small>
          </span>
        </button>
      </div>
      {activeRoomIds.length === 0 && (
        <p className="empty-picker">{t("oc.noRoomsJoined")}</p>
      )}
    </Modal>
  );
}

