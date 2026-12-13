# Chasy P

A lightweight, secure, and privacy-focused web chat system built with WebRTC technology, enabling direct peer-to-peer (P2P) communication without intermediate servers.

Live Demo: https://chasyp.pages.dev

## ✨ Features

* **P2P Architecture:** Uses WebRTC for direct browser-to-browser communication.
* **Privacy First:** Messages are exchanged directly between peers, ensuring high security and privacy.
* **Real-time Chat:** Instant and seamless message delivery.
* **Open Chat:** Anonymous public rooms — anyone with a 7-character code can join, and everyone appears under a self-chosen handle such as `user1#4821`.
* **Public Square:** One shared room, relayed browser to browser and held in memory only. No account, no server, no storage.
* **12 languages:** English, Simplified and Traditional Chinese, Japanese, Korean, Arabic (RTL), Spanish, French, German, Portuguese, Italian and Russian.
* **Terms of Service:** Every identity must accept the Terms before it can send anything. The full text is readable from the consent step during first-run setup, and re-readable from Settings at any time.

## 🏛 Public Square

The square is a single shared room with **no server and no storage**. It is a
bucket relay: your post is handed to every friend you are connected to, they pass
it on in turn, and each device keeps what it has seen.

| Rule | Value |
| --- | --- |
| Where posts live | **memory only**, for the instance that has the square open |
| When they disappear | as soon as the last tab with the square open closes |
| Feed order | oldest at the top, new posts appended at the bottom |
| Relay hops | **2** (friends of friends) |
| Hand-offs per post | **4** |
| Relay runs | only while the square is on screen, in one tab |

Because the square exists only in memory, it moves only while people have Chasy P
open. **Relay pauses** the moment you open a friend chat, a group or an Open Chat
room, and only one tab ever owns the relay: the others stay passive. The lease is
released when that tab closes or after six seconds of silence.

Posts are attributed only to the handle you pick in *Settings → Square nickname*
(`user1#4821`); your account nickname, bio and friend list are never attached.

## 🔓 Open Chat

Open Chat rooms are public to anyone holding the room code and are **fully anonymous**:
no nickname, profile, bio, or friend list is ever shared with the room.

| Rule | Value |
| --- | --- |
| Maximum members per room | **500** |
| Maximum administrators per room (set by the Owner) | **30** |
| Rooms joined per identity | 5 |
| History kept per room | 300 messages |
| Slow mode | 5 seconds between messages per seat |

* **Handles:** every participant is assigned a seat number and gets a default handle
  (`user1`), and can rename themselves in Room settings. The display name is the
  nickname plus four digits, e.g. `user1#4821`, so two people who pick the same
  nickname stay distinguishable. The tag is generated once per seat and kept while
  you stay in the room. Your account nickname, profile and friends are never shared.
  The Owner is shown as `Owner`, administrators as `Admin`.
* **Room rules:** the Owner (or an administrator) writes rules that every joiner sees in the
  room and can re-open at any time.
* **Banned words:** owners and administrators maintain a word list. When a banned word is
  sent, **only that word** is replaced with `*****` — the rest of the message is shown
  unchanged. Matching is case-insensitive, and a term inside a longer word is caught when it
  is at least 3 characters long.
* **Moderation:** Owners appoint up to 30 administrators; administrators can edit rules,
  maintain the banned-word list, and remove members. Removal also bans that device from
  rejoining the room.
* **Ownership transfer:** if the Owner leaves, ownership passes to the longest-standing
  administrator, or else to the longest-standing member.

### How the transport works

Rooms use a **star topology**. The Owner hosts a PeerJS peer id derived from the room code
(`chsyp-oc-<code>`); every member connects to that one host. This keeps a 500-member room
from needing a full mesh: the host re-broadcasts member messages to the other members, and
members address cross-member packets to the host for forwarding.

Rooms live only while participants have Chasy P open — there is no server-side inbox.

## 📜 Terms of Service

Chasy P requires acceptance of its Terms before use:

* **First run:** the safety step includes a Terms checkbox that must be ticked to enter, and
  a "Read the full Terms of Service" link sits directly under it, translating with the rest of
  the app. The full text opens in a dialog without leaving setup.
* **Each identity:** acceptance is recorded per identity (`chsyp-terms-v1` in local storage).
* **Restored backups:** an identity that has no record for the current Terms version opens
  read-only behind a banner until it accepts.
* **Re-acceptance:** bumping `TERMS_VERSION` in `src/lib/terms.ts` prompts everyone again.
* **Review:** Settings → Legal → Terms of Service re-opens the current text.

### Hand-out codes

Every hand-out code is random `[A-Z0-9]`, is not case sensitive, and is longer
the more sensitive the payload is:

| Purpose | Length | Source |
| --- | --- | --- |
| Add a friend | 6 | `makeCode("friend")` |
| Join an Open Chat room | 7 | `makeCode("openchat")` |
| Send your data to another device | 8 | `makeCode("transfer")` |

The lengths live in one place, `src/lib/codes.ts`; `normalizeCode`,
`isValidCode` and `coerceAnyCode` enforce them for input, deep links and
imported backups, so a pasted code is checked against the right kind.

## 🛠️ Development

```bash
npm install
npm run dev        # Vite dev server (see the note below)
npm run typecheck  # tsc --noEmit
npm test           # Vitest unit + i18n + smoke + protocol tests
npm run build      # typecheck, then a single-file production build
```

### Architecture notes

* `src/App.tsx` holds the application: identities, friends, groups, the PeerJS transport, and
  the Open Chat engine.
* `src/lib/` contains the testable core: moderation, Open Chat rules/state/protocol,
  nicknames/handles, the Public Square bucket relay, wire-payload sanitizers, and
  Terms acceptance.
* `src/i18n/` holds the locale registry, the provider (`useT`/`useLocale`, persisted
  per device, sets `<html lang/dir>`), and one catalogue per language. Tests assert
  key parity, placeholder parity and that no value was left in English.
* `src/components/` holds the dialogs (`Modal` provides the focus trap and unique title ids).
* The build is deliberately a **single self-contained HTML file** (`vite-plugin-singlefile`),
  which is booted inside a sandboxed `iframe` (`src/main.tsx`).
* Everything received from a peer is untrusted: `normalizeData`, `src/lib/sanitize.ts`, and
  `sanitizeRemoteRoom` coerce payloads before they reach React state.

### Testing peer-to-peer features

`src/App.openchat.p2p.test.tsx` swaps PeerJS for an in-memory broker that mirrors the real
API, then drives the real UI. When adding protocol features, prefer this over manual
two-browser testing — it runs in CI.

### Note on `npm run dev`

The app frame loader copies the page's module script into the iframe. Production inlines a
single module; the dev server injects several, so the full app is best verified with
`npm run build && npm run preview`. The test suite covers the same paths without a browser.

## 🙏 Credits

This project is a collaborative creation generated and refined through AI technologies:
the initial codebase was generated by ChatGPT and iteratively extended with
**muse-spark**, **Gemini**, and **Claude**.

## 📜 License

This project is licensed under the [MIT License](LICENSE).
