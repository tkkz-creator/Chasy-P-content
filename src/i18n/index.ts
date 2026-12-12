/**
 * Locale registry and text lookup.
 *
 * Every user-facing string lives in a catalogue keyed by a stable id. A
 * catalogue may omit keys: anything missing falls back to English, so a
 * partially translated language never breaks the UI.
 */

export const LOCALES = [
  "en",
  "zh-Hans",
  "zh-Hant",
  "ko",
  "es",
  "fr",
  "de",
  "pt",
  "it",
  "ru",
  "ar",
  "ja",
] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

/** Right-to-left languages need `dir="rtl"` on the document. */
export const RTL_LOCALES: readonly Locale[] = ["ar"];

export type Catalogue = Record<string, string>;

/** Values that can be interpolated into a message: `{name}` placeholders. */
export type Vars = Record<string, string | number>;

export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  "zh-Hans": "简体中文",
  "zh-Hant": "繁體中文",
  ko: "한국어",
  es: "Español",
  fr: "Français",
  de: "Deutsch",
  pt: "Português",
  it: "Italiano",
  ru: "Русский",
  ar: "العربية",
  ja: "日本語",
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/**
 * Picks the best supported locale for a language tag.
 * Falls back through exact match → base language → script variant → English.
 */
export function matchLocale(tag: string | undefined | null): Locale {
  if (!tag) return DEFAULT_LOCALE;
  const normalized = tag.trim();
  if (isLocale(normalized)) return normalized;

  const parts = normalized.toLowerCase().split(/[-_]/);
  const language = parts[0];
  const script = parts.find((part) => part.length === 4);
  const region = parts.find((part) => part.length === 2 && part !== language);

  if (language === "zh") {
    const traditional =
      script === "hant" || region === "tw" || region === "hk" || region === "mo";
    return traditional ? "zh-Hant" : "zh-Hans";
  }
  if (language === "pt") return "pt";
  if (language === "ja") return "ja";
  if (language === "ko") return "ko";
  if (language === "ar") return "ar";
  if (language === "ru") return "ru";
  if (language === "it") return "it";
  if (language === "de") return "de";
  if (language === "fr") return "fr";
  if (language === "es") return "es";
  if (language === "en") return "en";

  const base = LOCALES.find((locale) => locale.toLowerCase() === language);
  return base ?? DEFAULT_LOCALE;
}

/** Best-effort locale from the browser, then English. */
export function detectLocale(): Locale {
  try {
    const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const language of languages) {
      const matched = matchLocale(language);
      if (matched !== DEFAULT_LOCALE) return matched;
    }
    return matchLocale(languages[0]);
  } catch {
    return DEFAULT_LOCALE;
  }
}

export function interpolate(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}

/** Looks a key up in the catalogue, falling back to English, then to the key. */
export function translate(
  locale: Locale,
  catalogues: Partial<Record<Locale, Catalogue>>,
  key: string,
  vars?: Vars
): string {
  const primary = catalogues[locale]?.[key];
  const fallback = catalogues[DEFAULT_LOCALE]?.[key];
  const template = primary ?? fallback ?? key;
  return interpolate(template, vars);
}

/**
 * Reports catalogue keys that are missing for a locale. Used by the test suite
 * to keep translations from drifting behind English.
 */
export function missingKeys(
  catalogues: Partial<Record<Locale, Catalogue>>,
  locale: Locale
): string[] {
  const reference = Object.keys(catalogues[DEFAULT_LOCALE] ?? {});
  const target = catalogues[locale] ?? {};
  return reference.filter((key) => !(key in target));
}

/* ------------------------------------------------------------------------- */
/* Non-component translator                                                   */
/* ------------------------------------------------------------------------- */

/**
 * Locale used by helpers that cannot call hooks (date and size formatters, file
 * validation). `I18nProvider` keeps this in sync with the active locale, and
 * every hook consumer re-renders on change, so these helpers stay current.
 */
let currentLocale: Locale = DEFAULT_LOCALE;

export function setCurrentLocale(locale: Locale) {
  currentLocale = locale;
}

export function getCurrentLocale(): Locale {
  return currentLocale;
}

/** `useT()` equivalent for plain functions outside the React tree. */
export function tGlobal(key: string, vars?: Vars): string {
  return translate(currentLocale, cataloguesRef, key, vars);
}

/**
 * Catalogues are wired here rather than imported to avoid a cycle:
 * `I18nProvider` registers the active catalogue map at module load.
 */
let cataloguesRef: Partial<Record<Locale, Catalogue>> = {};

export function registerCatalogues(next: Partial<Record<Locale, Catalogue>>) {
  cataloguesRef = next;
}
