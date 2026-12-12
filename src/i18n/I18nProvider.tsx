import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_LOCALE,
  RTL_LOCALES,
  detectLocale,
  isLocale,
  translate,
  type Locale,
  type Vars,
} from ".";
import { catalogues } from "./locales";
import { registerCatalogues, setCurrentLocale } from ".";

export const LOCALE_STORAGE_KEY = "chasyp.locale.v1";

type I18nValue = {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: string, vars?: Vars) => string;
  dir: "ltr" | "rtl";
};

function readStoredLocale(): Locale {
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch {
    /* storage can be blocked; fall through to detection */
  }
  return detectLocale();
}

/**
 * Default value keeps `useT()` usable outside a provider (tests, storybook):
 * English text, exactly like the pre-i18n app.
 */
const fallbackValue: I18nValue = {
  locale: DEFAULT_LOCALE,
  setLocale: () => {},
  t: (key, vars) => translate(DEFAULT_LOCALE, catalogues, key, vars),
  dir: "ltr",
};

const I18nContext = createContext<I18nValue>(fallbackValue);

function applyDocumentLocale(locale: Locale) {
  if (typeof document === "undefined") return;
  const dir = RTL_LOCALES.includes(locale) ? "rtl" : "ltr";
  document.documentElement.lang = locale;
  document.documentElement.dir = dir;
}

registerCatalogues(catalogues);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readStoredLocale);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      /* ignore quota / privacy-mode errors */
    }
  }, []);

  useEffect(() => {
    applyDocumentLocale(locale);
    setCurrentLocale(locale);
  }, [locale]);

  const value = useMemo<I18nValue>(() => {
    const dir = RTL_LOCALES.includes(locale) ? "rtl" : "ltr";
    return {
      locale,
      setLocale,
      dir,
      t: (key, vars) => translate(locale, catalogues, key, vars),
    };
  }, [locale, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Translator for the active locale. Falls back to English for missing keys. */
export function useT() {
  return useContext(I18nContext).t;
}

/** Locale plus a setter, for the language picker. */
export function useLocale() {
  const { locale, setLocale, dir } = useContext(I18nContext);
  return { locale, setLocale, dir };
}

export { I18nContext };
