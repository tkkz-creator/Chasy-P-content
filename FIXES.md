# Fix log

Buyer-visible defects that were reported and fixed, newest first. Each entry
names the cause, so a regression can be traced back to what actually broke.

## Batch: codes, Open Chat conversation, Plaza layout, Terms, design

### 1. Open Chat conversations never reached the other guests (fixed)

Reported as "the conversation feature in Open Chat is not working". Joining a
room worked, but two guests could not see each other's messages. Three separate
defects had to line up:

1. **The relay envelope was written under one key and read under another.**
   A member handed a cross-member packet to the host with
   `{ packet, relayTo: targetPeerId }`, while the host looked for
   `envelope.target`. The relay branch was never entered, so the packet was
   dropped on the floor.
2. **The host seat stored the wrong peer id.** A new room wrote
   `peerId: "chsyp-oc-" + code` (upper case) while the real PeerJS id is the
   lower-cased rendezvous id. The host could not reach itself, and every member
   failed the roster's "the author seat must match the sending peer" check for
   packets the host re-broadcast on somebody else's behalf.
3. **A member's post only ever went to the host.** `ocBroadcast` sends to every
   member the sender can reach directly, but a member's outbound packet was
   posted with that call, so nothing was ever addressed for forwarding.

Fixed by: a single `ocDeliver` fan-out (direct where possible, addressed relay
otherwise), a matching `target` key on the envelope, the real peer id on the
host seat, and accepting a packet forwarded by the host *only* when it arrives
from the host peer id. A spoofed seat is still dropped.

Covered by `src/App.openchat.p2p.test.tsx` → "guest A's message in guest B's
room", which mounts three real app instances (a separate device store each, one
shared fake signalling network) and asserts on what guest B renders.

### 2. The Plaza was unreachable in portrait (fixed)

Below 760px the sidebar and the chat pane swap using `mobile-visible`, and the
Plaza tab only set the section — it never opened the pane, so the Plaza stayed
behind `display: none`. The section tabs now go through `goToSection`, which
opens the pane; the Plaza (which has no conversation rows to tap) opens straight
into it and carries a back button in its header. The reply indent was also
narrowed and the composer pinned so it stays reachable.

Covered by `src/App.smoke.test.tsx` → "Portrait screens".

### 3. Nickname and language controls rendered as raw browser widgets (fixed)

`.text-input` and `.field` had no rules at all, so the Square nickname field and
the language `<select>` fell back to a native input/select — different height,
font, border and focus ring from every other field. Both classes now share the
look of `.field-shell`, including the select chevron, dark-mode colours and a
visible focus state.

### 4. Terms of Service were hard to reach on first use (fixed)

The only trigger was a hard-coded English button above the safety-step heading,
away from the checkbox it belongs to. It now sits directly under the consent
row, uses the existing translated `terms.readFull` key (already present in all
twelve locales), and opens the full text in a dialog.

### 5. Code lengths split by purpose (fixed)

Add-friend codes are 6 characters, Open Chat room codes 7, and data-migration
codes 8. The lengths live in `src/lib/codes.ts` and are enforced on input, deep
links and imported backups.

### 6. Design consistency sweep

- Added `--panel-soft` (used in five places, never defined) for both themes, and
  removed the dead `var(--muted, #6b7280)` style fallbacks that pinned
  light-mode grey over the dark theme.
- Wired the last hard-coded English strings (typing indicator, "Mark all as
  read", room member/admin line, rules strip, blocked-by-you, last-seen, the
  retention note) to existing i18n keys.
- Removed the unused `settings.cloudNotice` key, which still carried the retired
  Supabase-era wording in eleven locales.
- Added SVG illustrations (`src/components/Illustrations.tsx`) to the empty
  friend list, empty conversation, Open Chat and Plaza states; they draw in
  `currentColor` and theme variables, so there is no light/dark asset pair.
- The Plaza composer now auto-grows like the friend and Open Chat composers
  (`src/lib/useAutoGrow.ts`).

### Verification

`npx tsc --noEmit` clean, `npx vitest run` 164 passing, `npx vite build` clean.
