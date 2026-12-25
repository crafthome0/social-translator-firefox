import type { Settings } from "../lib/settings";

/** The language this source should be rendered in, honouring per-source overrides. */
export function targetFor(sourceLanguage: string, settings: Settings): string {
  return settings.targetOverrides[baseTag(sourceLanguage)] ?? settings.targetLanguage;
}

export function shouldSkip(sourceLanguage: string, settings: Settings): boolean {
  const base = baseTag(sourceLanguage);
  if (settings.skipLanguages.some((skip) => baseTag(skip) === base)) return true;
  // A non-empty allowlist means only those languages are translated.
  const allowed = settings.sourceLanguages;
  if (allowed.length > 0 && !allowed.some((lang) => baseTag(lang) === base)) return true;
  // Translating into the language it is already in is a no-op.
  return base === baseTag(targetFor(sourceLanguage, settings));
}

/** `zh-Hant`, `ZH_Hans` and `zh` are the same language for skip purposes. */
export function baseTag(tag: string): string {
  return tag.toLowerCase().split(/[-_]/)[0] ?? tag;
}

/** Whether the outcome for a text depends on knowing which language it is in. */
export function needsSource(settings: Settings): boolean {
  return (
    Object.keys(settings.targetOverrides).length > 0 ||
    settings.sourceLanguages.length > 0 ||
    settings.skipLanguages.some((skip) => baseTag(skip) !== baseTag(settings.targetLanguage))
  );
}

/** Scripts that only one language uses, so no engine has to be asked. */
const SCRIPTS: readonly [language: string, letters: RegExp][] = [
  ["ko", /\p{Script=Hangul}/gu],
  ["th", /\p{Script=Thai}/gu],
  ["he", /\p{Script=Hebrew}/gu],
  ["el", /\p{Script=Greek}/gu],
];

export function languageByScript(text: string): string | undefined {
  // Product names in Latin letters do not make a sentence foreign; other scripts do.
  const others = text.match(/[^\P{L}\p{Script=Latin}]/gu)?.length ?? 0;
  const all = text.match(/\p{L}/gu)?.length ?? 0;
  if (others === 0 || others * 2 < all) return undefined;
  return SCRIPTS.find(([, letters]) => text.match(letters)?.length === others)?.[0];
}
