import type { Catalogue, Locale } from "..";
import { en } from "./en";
import { zhHans } from "./zhHans";
import { zhHant } from "./zhHant";
import { ko } from "./ko";
import { es } from "./es";
import { fr } from "./fr";
import { de } from "./de";
import { pt } from "./pt";
import { it } from "./it";
import { ru } from "./ru";
import { ar } from "./ar";
import { ja } from "./ja";

/** All shipped catalogues, keyed by locale. English is the reference. */
export const catalogues: Record<Locale, Catalogue> = {
  en,
  "zh-Hans": zhHans,
  "zh-Hant": zhHant,
  ko,
  es,
  fr,
  de,
  pt,
  it,
  ru,
  ar,
  ja,
};

export { en, zhHans, zhHant, ko, es, fr, de, pt, it, ru, ar, ja };
