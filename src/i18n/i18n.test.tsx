import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_LABELS,
  RTL_LOCALES,
  interpolate,
  isLocale,
  matchLocale,
  missingKeys,
  translate,
} from ".";
import { catalogues } from "./locales";

describe("locale registry", () => {
  it("ships the twelve requested languages", () => {
    expect(LOCALES).toEqual([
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
    ]);
    for (const locale of LOCALES) {
      expect(LOCALE_LABELS[locale]).toBeTruthy();
      expect(catalogues[locale]).toBeTruthy();
    }
  });

  it("marks Arabic as the only RTL language", () => {
    expect(RTL_LOCALES).toEqual(["ar"]);
  });

  it("has a complete catalogue for every language", () => {
    for (const locale of LOCALES) {
      expect(missingKeys(catalogues, locale)).toEqual([]);
    }
  });

  it("never leaves English keys behind in a translated catalogue", () => {
    const reference = Object.keys(catalogues.en);
    for (const locale of LOCALES) {
      if (locale === "en") continue;
      expect(Object.keys(catalogues[locale]).sort()).toEqual([...reference].sort());
    }
  });

  it("keeps interpolation placeholders intact per key", () => {
    const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const locale of LOCALES) {
      if (locale === "en") continue;
      for (const key of Object.keys(catalogues.en)) {
        expect({ locale, key, vars: placeholders(catalogues[locale][key]) }).toEqual({
          locale,
          key,
          vars: placeholders(catalogues.en[key]),
        });
      }
    }
  });

  it("has no empty translations", () => {
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(catalogues[locale])) {
        expect({ locale, key, empty: value.trim().length === 0 }).toEqual({
          locale,
          key,
          empty: false,
        });
      }
    }
  });
});

describe("matchLocale", () => {
  it("matches exact tags", () => {
    expect(matchLocale("ja")).toBe("ja");
    expect(matchLocale("zh-Hant")).toBe("zh-Hant");
  });

  it("detects Chinese script from the region", () => {
    expect(matchLocale("zh-CN")).toBe("zh-Hans");
    expect(matchLocale("zh-SG")).toBe("zh-Hans");
    expect(matchLocale("zh-TW")).toBe("zh-Hant");
    expect(matchLocale("zh-HK")).toBe("zh-Hant");
    expect(matchLocale("zh-Hant-TW")).toBe("zh-Hant");
  });

  it("ignores region and case for the other languages", () => {
    expect(matchLocale("pt-BR")).toBe("pt");
    expect(matchLocale("en-GB")).toBe("en");
    expect(matchLocale("es-419")).toBe("es");
    expect(matchLocale("AR")).toBe("ar");
  });

  it("falls back to English for unknown languages", () => {
    expect(matchLocale("sv-SE")).toBe("en");
    expect(matchLocale(undefined)).toBe("en");
    expect(matchLocale("")).toBe("en");
  });

  it("validates locale codes", () => {
    expect(isLocale("de")).toBe(true);
    expect(isLocale("de-DE")).toBe(false);
    expect(isLocale(null)).toBe(false);
  });
});

describe("translate", () => {
  it("looks up the active locale", () => {
    expect(translate("ja", catalogues, "common.cancel")).toBe("キャンセル");
  });

  it("interpolates variables", () => {
    expect(
      translate("en", catalogues, "messages.retention", { count: 5000 })
    ).toContain("5000");
  });

  it("leaves unknown placeholders untouched", () => {
    expect(interpolate("{a} and {b}", { a: "one" })).toBe("one and {b}");
    expect(interpolate("no vars")).toBe("no vars");
  });

  it("falls back to English, then to the key", () => {
    expect(translate("ja", { en: { "x.y": "Hello" } }, "x.y")).toBe("Hello");
    expect(translate("ja", { en: {} }, "missing.key")).toBe("missing.key");
    expect(DEFAULT_LOCALE).toBe("en");
  });
});

describe("catalogue quality", () => {
  it("keeps English strings unchanged for the default locale", () => {
    // The app's English UI is the reference; regressions here would silently
    // change wording that the smoke tests assert on.
    expect(translate("en", catalogues, "identity.addFriend")).toBe("Add a friend");
    expect(translate("en", catalogues, "add.title")).toBe("Add a friend");
    expect(translate("en", catalogues, "onboarding.agree")).toBe("Agree and enter");
  });

  it("translates the core navigation for every language", () => {
    const keys = ["friends.tab", "groups.tab", "oc.tab", "square.tab", "common.settings"];
    for (const locale of LOCALES) {
      for (const key of keys) {
        const value = catalogues[locale][key];
        expect({ locale, key, empty: !value }).toEqual({ locale, key, empty: false });
      }
    }
  });

  it("uses non-Latin scripts where expected", () => {
    expect(catalogues.ja["common.cancel"]).toMatch(/[\u3040-\u30ff]/);
    expect(catalogues.ko["common.cancel"]).toMatch(/[\uac00-\ud7af]/);
    expect(catalogues.ar["common.cancel"]).toMatch(/[\u0600-\u06ff]/);
    expect(catalogues.ru["common.cancel"]).toMatch(/[\u0400-\u04ff]/);
    expect(catalogues["zh-Hans"]["common.cancel"]).toMatch(/[\u4e00-\u9fff]/);
  });
});
