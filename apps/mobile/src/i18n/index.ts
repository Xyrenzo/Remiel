import en from "./en.json" with { type: "json" };
import kk from "./kk.json" with { type: "json" };
import ru from "./ru.json" with { type: "json" };

export const catalogs = { en, kk, ru };
export type Language = keyof typeof catalogs;
export type TextKey = Exclude<keyof typeof en, "_status">;
export type Values = Record<string, string | number>;
export type Translate = (key: TextKey, values?: Values) => string;
export const languages: Record<Language, string> = { kk: "Қазақша", ru: "Русский", en: "English" };

export function isLanguage(value: unknown): value is Language {
  return value === "kk" || value === "ru" || value === "en";
}

export function translate(language: Language): Translate {
  return (key, values = {}) => catalogs[language][key].replace(/\{(\w+)\}/g, (match, name: string) => {
    return String(values[name] ?? match);
  });
}
