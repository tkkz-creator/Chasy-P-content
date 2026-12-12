/**
 * Terms of Service acceptance state.
 *
 * The accepted version is stored locally so that materially changing the Terms
 * re-prompts everyone. Bump `TERMS_VERSION` whenever the text changes in a way
 * that users must re-acknowledge.
 */

export const TERMS_VERSION = 2;

const TERMS_KEY = "chsyp-terms-v1";

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage might be disabled; acceptance then simply does not persist */
  }
}

export type TermsRecord = {
  /** Layout version of the acceptance payload. */
  version: 1;
  records: { accountId: string; termsVersion: number; acceptedAt: number }[];
};

const emptyTerms = (): TermsRecord => ({ version: 1, records: [] });

export function loadTerms(): TermsRecord {
  try {
    const parsed = JSON.parse(safeGet(TERMS_KEY) || "null") as Partial<TermsRecord> | null;
    if (!parsed || !Array.isArray(parsed.records)) return emptyTerms();
    return {
      version: 1,
      records: parsed.records
        .filter((record) => !!record && typeof record.accountId === "string")
        .map((record) => ({
          accountId: record.accountId,
          termsVersion: typeof record.termsVersion === "number" ? record.termsVersion : 0,
          acceptedAt: typeof record.acceptedAt === "number" ? record.acceptedAt : 0,
        })),
    };
  } catch {
    return emptyTerms();
  }
}

export function saveTerms(record: TermsRecord): void {
  safeSet(TERMS_KEY, JSON.stringify(record));
}

export function removeTerms(): void {
  try {
    localStorage.removeItem(TERMS_KEY);
  } catch {
    /* ignore */
  }
}

/** True when this identity has accepted the current Terms version. */
export function hasAcceptedCurrentTerms(
  records: { accountId: string; termsVersion: number }[],
  accountId: string
): boolean {
  if (!accountId) return false;
  const record = records.find((item) => item.accountId === accountId);
  return !!record && record.termsVersion >= TERMS_VERSION;
}

export function acceptTerms(records: { accountId: string; termsVersion: number; acceptedAt: number }[], accountId: string): TermsRecord {
  const without = records.filter((record) => record.accountId !== accountId);
  return {
    version: 1,
    records: [...without, { accountId, termsVersion: TERMS_VERSION, acceptedAt: Date.now() }],
  };
}
