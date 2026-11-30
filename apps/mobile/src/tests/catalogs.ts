import { readFileSync } from "node:fs";

const load = (language: string): Record<string, string> =>
  JSON.parse(readFileSync(new URL(`../i18n/${language}.json`, import.meta.url), "utf8")) as Record<string, string>;

export const catalogs = { en: load("en"), ru: load("ru"), kk: load("kk") };
