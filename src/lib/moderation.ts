/**
 * Banned-word filtering for Open Chat rooms.
 *
 * Requirement: when a banned word is used, *only that word* is replaced with
 * `*****`; the surrounding message is preserved verbatim.
 *
 * Design notes
 * - Matching is case-insensitive and literal (no regex is built from user
 *   input, so a room owner cannot inject a pathological pattern).
 * - Longer configured terms are matched first so "bad word" wins over "bad".
 * - Whole-word boundaries are preferred, but a term embedded inside a longer
 *   run of letters still matches (e.g. "verybadwordhere") so users cannot
 *   trivially dodge a filter by concatenating words. To keep that safe we only
 *   apply the inner match when it is at least 3 characters long.
 * - The replacement is exactly 5 asterisks regardless of the banned word
 *   length, which avoids leaking the word length.
 */

export const BANNED_WORD_PLACEHOLDER = "*****";
export const MAX_BANNED_WORDS = 100;
export const MAX_BANNED_WORD_LENGTH = 40;

/** Normalises an owner-supplied list: trimmed, lowercased, de-duped, bounded. */
export function normalizeBannedWords(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input) {
    if (typeof raw !== "string") continue;
    const word = raw.trim().toLowerCase().slice(0, MAX_BANNED_WORD_LENGTH);
    if (!word || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= MAX_BANNED_WORDS) break;
  }
  return out;
}

/** True when `text` contains at least one banned word. */
export function containsBannedWord(text: string, bannedWords: string[]): boolean {
  if (!text || !bannedWords.length) return false;
  const haystack = text.toLowerCase();
  return bannedWords.some((word) => word.length > 0 && haystack.includes(word.toLowerCase()));
}

const isWordChar = (char: string | undefined): boolean =>
  char !== undefined && /[\p{L}\p{N}_]/u.test(char);

/**
 * Replaces every banned word in `text` with `*****`, leaving everything else
 * (including punctuation and spacing) untouched.
 */
export function maskBannedWords(text: string, bannedWords: string[]): string {
  if (!text || !bannedWords.length) return text;

  // Longest first so overlapping terms resolve to the most specific one.
  const terms = [...bannedWords]
    .map((word) => word.trim().toLowerCase())
    .filter((word) => word.length > 0)
    .sort((a, b) => b.length - a.length);

  if (!terms.length) return text;

  const lower = text.toLowerCase();
  const masked = new Array<boolean>(text.length).fill(false);
  let changed = false;

  for (const term of terms) {
    let from = 0;
    for (;;) {
      const index = lower.indexOf(term, from);
      if (index === -1) break;

      const before = text[index - 1];
      const after = text[index + term.length];
      const startsAtBoundary = !isWordChar(before);
      const endsAtBoundary = !isWordChar(after);
      const wholeWord = startsAtBoundary && endsAtBoundary;
      const longEnoughInnerMatch = term.length >= 3;

      if (wholeWord || longEnoughInnerMatch) {
        for (let i = index; i < index + term.length; i += 1) masked[i] = true;
        changed = true;
      }
      // Advance past this occurrence so overlapping scans terminate.
      from = index + term.length;
    }
  }

  if (!changed) return text;

  let out = "";
  let runOpen = false;
  for (let i = 0; i < text.length; i += 1) {
    if (masked[i]) {
      if (!runOpen) {
        out += BANNED_WORD_PLACEHOLDER;
        runOpen = true;
      }
    } else {
      runOpen = false;
      out += text[i];
    }
  }
  return out;
}
