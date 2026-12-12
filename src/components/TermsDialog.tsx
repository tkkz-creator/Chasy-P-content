import { useState } from "react";
import { AnimatePresence, Modal, ModalHeader } from "./Modal";
import { Check, ScrollText, ShieldOff } from "lucide-react";
import { TERMS_VERSION } from "../lib/terms";
import { useT } from "../i18n/I18nProvider";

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
  const t = useT();
  const [checked, setChecked] = useState(false);
  const blocking = mode !== "review";
  const close = onClose ?? (() => undefined);

  return (
    <AnimatePresence>
      <Modal onClose={blocking ? () => undefined : close} className="terms-modal" labelledBy="terms-title">
        <ModalHeader
          title={t("terms.title")}
          subtitle={t("terms.versionSubtitle", { version: TERMS_VERSION })}
          onClose={blocking ? () => undefined : close}
        />

        <div className="terms-scroll">
          <div className="terms-intro">
            <ScrollText size={16} />
            <p>{t("terms.intro")}</p>
          </div>

          <h3>{t("terms.s1.title")}</h3>
          <p>{t("terms.s1.body")}</p>

          <h3>{t("terms.s2.title")}</h3>
          <p>{t("terms.s2.body")}</p>

          <h3>{t("terms.s3.title")}</h3>
          <ul>
            <li>{t("terms.s3.item1")}</li>
            <li>{t("terms.s3.item2")}</li>
            <li>{t("terms.s3.item3")}</li>
            <li>{t("terms.s3.item4")}</li>
          </ul>

          <h3>{t("terms.s4.title")}</h3>
          <p>{t("terms.s4.body")}</p>

          <h3>{t("terms.s5.title")}</h3>
          <p>{t("terms.s5.body")}</p>

          <h3>{t("terms.s6.title")}</h3>
          <p>{t("terms.s6.body")}</p>

          <h3>{t("terms.s7.title")}</h3>
          <p>{t("terms.s7.body")}</p>

          <h3>{t("terms.s8.title")}</h3>
          <p>{t("terms.s8.body")}</p>

          <h3>{t("terms.s9.title")}</h3>
          <p>{t("terms.s9.body")}</p>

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
              <span>{t("terms.consent")}</span>
            </label>
          )}
        </div>

        <div className="terms-actions">
          {mode === "review" ? (
            <button className="secondary-button wide" onClick={close}>
              {t("common.close")}
            </button>
          ) : (
            <>
              {/* Declining only dismisses the dialog in review mode; otherwise the
                  app stays locked behind this gate. */}
              {(onDecline ?? onClose) && (
                <button className="secondary-button" onClick={onDecline ?? onClose}>
                  <ShieldOff size={15} /> {t("terms.decline")}
                </button>
              )}
              <button className="primary-button" disabled={!checked} onClick={onAccept}>
                <Check size={15} /> {t("terms.accept")}
              </button>
            </>
          )}
        </div>
      </Modal>
    </AnimatePresence>
  );
}
