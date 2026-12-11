import { useState } from "react";
import { AnimatePresence, Modal, ModalHeader } from "./Modal";
import { Check, ScrollText, ShieldOff } from "lucide-react";
import { TERMS_VERSION } from "../lib/terms";

export type TermsDialogMode = "onboarding" | "review" | "update";

/**
 * Blocks entry until the user accepts the Terms of Service.
 *
 * - `onboarding`: first run, no way to dismiss (must accept or leave).
 * - `update`: the Terms changed since the stored acceptance.
 * - `review`: read-only re-open from Settings (accept button hidden).
 */
export function TermsDialog({
  mode,
  onAccept,
  onClose,
  onDecline,
}: {
  mode: TermsDialogMode;
  onAccept: () => void;
  onClose?: () => void;
  onDecline?: () => void;
}) {
  const [checked, setChecked] = useState(false);
  const blocking = mode !== "review";
  const close = onClose ?? (() => undefined);

  return (
    <AnimatePresence>
      <Modal onClose={blocking ? () => undefined : close} className="terms-modal" labelledBy="terms-title">
        <ModalHeader
          title="Terms of Service"
          subtitle={`Version ${TERMS_VERSION} · please read before you continue.`}
          onClose={blocking ? () => undefined : close}
        />

        <div className="terms-scroll">
          <div className="terms-intro">
            <ScrollText size={16} />
            <p>
              Chasy P is a local-first, peer-to-peer chat. There is no application database and no
              server that stores your messages. These Terms explain what that means for you.
            </p>
          </div>

          <h3>1. What Chasy P is</h3>
          <p>
            Chasy P connects browsers directly using WebRTC. A public PeerJS signalling service is
            used only to introduce peers to each other; message content, profiles, and files are
            never uploaded to it.
          </p>

          <h3>2. Who may use it</h3>
          <p>
            You must be at least 13 years old, or older where your country sets a higher minimum age
            for digital consent. If you are below that age, you may not use Chasy P.
          </p>

          <h3>3. Your responsibilities</h3>
          <ul>
            <li>You are responsible for everything you send and for the devices you send it from.</li>
            <li>Do not use Chasy P to harass, threaten, defame, or share illegal content.</li>
            <li>Do not impersonate others, or use it to distribute malware or spam.</li>
            <li>
              In Open Chat rooms you must follow the rules the room owner sets, including any banned
              words. Breaking them may get you removed from the room.
            </li>
          </ul>

          <h3>4. Open Chat is public</h3>
          <p>
            Open Chat rooms are reachable by anyone who has the room code. They are anonymous by
            design: you appear as “User: N”, and other participants cannot see your nickname or
            profile. Do not share personal information in Open Chat. Anything you say there may be
            copied by anyone present, and Chasy P cannot delete it once it has left your device.
          </p>

          <h3>5. Privacy and data retention</h3>
          <p>
            Your identities, friends, groups, and recent messages are stored in your browser only.
            Direct chats keep the newest 100 entries and groups keep members × 50; entries older than
            30 days are removed automatically. Clearing your browser storage, or using “Erase this
            device”, deletes everything on this device and cannot be undone.
          </p>

          <h3>6. No warranty and no availability guarantee</h3>
          <p>
            Chasy P is provided “as is”, without warranty of any kind. The service, and the public
            signalling service it depends on, may change, be interrupted, or be discontinued at any
            time without notice. The developer cannot monitor conversations and accepts no liability
            for content exchanged between users.
          </p>

          <h3>7. Content moderation</h3>
          <p>
            Because there is no central server, there is no central moderator. Room owners and the
            administrators they appoint can set rules, filter banned words, and remove participants
            from their own rooms. The developer does not review, endorse, or police user content.
          </p>

          <h3>8. Changes to these Terms</h3>
          <p>
            If these Terms change materially, the version number above increases and you will be
            asked to accept the new Terms before continuing to use Chasy P.
          </p>

          <h3>9. Contact</h3>
          <p>
            Chasy P is an open-source project. For questions or reports, use the issue tracker in the
            project repository.
          </p>

          {blocking && (
            <label className="terms-consent">
              <span className={checked ? "terms-check checked" : "terms-check"}>
                {checked && <Check size={14} />}
              </span>
              <input
                type="checkbox"
                checked={checked}
                onChange={(event) => setChecked(event.target.checked)}
              />
              <span>
                I have read and agree to these Terms of Service, and I confirm I am at least 13 years
                old.
              </span>
            </label>
          )}
        </div>

        <div className="terms-actions">
          {mode === "review" ? (
            <button className="secondary-button wide" onClick={close}>
              Close
            </button>
          ) : (
            <>
              {/* Declining only dismisses the dialog in review mode; otherwise the
                  app stays locked behind this gate. */}
              {(onDecline ?? onClose) && (
                <button className="secondary-button" onClick={onDecline ?? onClose}>
                  <ShieldOff size={15} /> Decline
                </button>
              )}
              <button className="primary-button" disabled={!checked} onClick={onAccept}>
                <Check size={15} /> Accept and continue
              </button>
            </>
          )}
        </div>
      </Modal>
    </AnimatePresence>
  );
}
