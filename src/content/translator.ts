import { getCached, setCached } from "../lib/cache";
import { translateBatchInBackground } from "../lib/messages";
import type { Settings } from "../lib/settings";
import type { TranslateResult } from "../lib/translate/types";
import { baseTag, languageByScript, needsSource, shouldSkip, targetFor } from "./languages";

/**
 * Turns texts into translations with as few requests as is safe: cached answers first,
 * equal texts once, several texts per request, a few requests at a time.
 *
 * Google translates every text on its own, so posts share requests and each text is
 * cached for any page. A language model reads its whole prompt, so one post could talk
 * it into mistranslating the next: a request then holds a single post, and the answer
 * is cached for exactly that post.
 */

const MAX_OPEN_REQUESTS = 4;
const MAX_TEXTS = 40;
const MAX_CHARS = 4000;

/** A translation, or null when the text should stay as it is. */
export type Output = string | null;

export interface Job {
  texts: readonly string[];
  /** The page's own statement of the language, as X makes it. */
  hint?: string | undefined;
  /** How often this has failed; a failing batch is retried in smaller ones. */
  failures: number;
  /** Asked right before sending, so nothing leaves for text that is gone or switched off. */
  isWanted: () => boolean;
}

/** The job was dropped before anything was sent; not a failure of the engine. */
export class Dropped extends Error {}

/** Detected languages. Google's only: a model's word about a text is not reused elsewhere. */
const sources = new Map<string, string>();
const MAX_SOURCES = 5000;

/** Answers that arrive for an earlier generation are shown to nobody and cached nowhere. */
let generation = 0;

/** Drops everything waiting, and disowns what is already on its way. */
export function forgetRequests(): void {
  generation += 1;
  asked.clear();
  askedPosts.clear();
  dropWaiting();
}

const isModel = (settings: Settings): boolean =>
  settings.preferredProvider === "openai-compatible" || settings.preferredProvider === "codex";

/** Everything answered without a request, or undefined if something has to be asked. */
export function lookUp(job: Job, settings: Settings): Output[] | undefined {
  const outputs = isModel(settings)
    ? chunk(job.texts).map((texts) => lookUpPart(texts, 0, job, settings))
    : job.texts.map((text) => lookUpText(text, job.hint, settings));
  return outputs.every((output) => output !== undefined) ? (outputs.flat() as Output[]) : undefined;
}

export async function translate(job: Job, settings: Settings): Promise<Output[]> {
  if (!isModel(settings)) return Promise.all(job.texts.map((text) => askText(text, job, settings)));
  const parts = await Promise.all(chunk(job.texts).map((texts) => askPart(texts, 0, job, settings)));
  return parts.flat();
}

/** Texts per request after so many failures: 40, 10, 2, 1. */
const textsAfter = (failures: number): number => Math.max(1, MAX_TEXTS >> (2 * failures));
const SMALLEST_AFTER = 3;

// --- Google: one text at a time, whichever post it is in ---

function lookUpText(text: string, hint: string | undefined, settings: Settings): Output | undefined {
  const source = hint ?? sources.get(text) ?? languageByScript(text);
  if (source && shouldSkip(source, settings)) return null;
  if (!source && needsSource(settings)) return undefined;
  const target = source ? targetFor(source, settings) : settings.targetLanguage;
  const cached = getCached(text, target, settings.preferredProvider);
  // Cached as itself: known to be in the target language already.
  return cached === text ? null : cached;
}

async function askText(text: string, job: Job, settings: Settings): Promise<Output> {
  const known = lookUpText(text, job.hint, settings);
  if (known !== undefined) return known;
  const source = job.hint ?? sources.get(text);
  const target = source ? targetFor(source, settings) : settings.targetLanguage;
  const now = generation;
  const result = await ask({ text, target, source, job, settings });
  if (now !== generation) throw new Dropped();
  if (!isKnown(result.sourceLanguage)) return keep(text, target, result, settings);

  if (sources.size >= MAX_SOURCES) sources.clear();
  sources.set(text, result.sourceLanguage);
  if (shouldSkip(result.sourceLanguage, settings)) {
    if (baseTag(result.sourceLanguage) === baseTag(target)) setCached(text, target, result.provider, text);
    return null;
  }
  // Only now is it known that this language has a target of its own.
  if (targetFor(result.sourceLanguage, settings) !== target) return askText(text, job, settings);
  return keep(text, target, result, settings);
}

function keep(text: string, target: string, result: TranslateResult, settings: Settings): Output {
  if (shouldSkip(result.sourceLanguage, settings) || result.translated.trim() === "") return null;
  setCached(text, target, result.provider, result.translated);
  return result.translated;
}

const isKnown = (language: string): boolean => !["und", "auto", ""].includes(baseTag(language));

interface Question {
  text: string;
  target: string;
  source: string | undefined;
  job: Job;
  settings: Settings;
}

interface Item extends Question {
  jobs: Job[];
  resolve: (result: TranslateResult) => void;
  reject: (error: unknown) => void;
}

/** Texts already asked for, so an equal one waits for the same answer. */
const asked = new Map<string, { item: Item; answer: Promise<TranslateResult> }>();
const collecting: Item[] = [];

function ask(question: Question): Promise<TranslateResult> {
  const key = [question.target, question.source ?? "", question.text].join("\u0000");
  const same = asked.get(key);
  if (same) {
    same.item.jobs.push(question.job);
    return same.answer;
  }
  let item!: Item;
  const answer = new Promise<TranslateResult>((resolve, reject) => {
    item = { ...question, jobs: [question.job], resolve, reject };
  });
  asked.set(key, { item, answer });
  const forget = (): void => {
    if (asked.get(key)?.item === item) asked.delete(key);
  };
  answer.then(forget, forget);
  // Everything asked for in this turn of the event loop goes out together.
  if (collecting.push(item) === 1) queueMicrotask(sendCollected);
  return answer;
}

function sendCollected(): void {
  const groups = new Map<string, Item[]>();
  for (const item of collecting.splice(0)) {
    const key = [item.target, item.source ?? "", item.job.failures].join("\u0000");
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  for (const items of groups.values()) {
    for (const batch of chunk(items, textsAfter(items[0]!.job.failures), ({ text }) => text)) void sendBatch(batch);
  }
}

async function sendBatch(batch: readonly Item[]): Promise<void> {
  const { target, source, settings } = batch[0]!;
  let wanted: Item[] = [];
  try {
    const results = await inTurn(() => {
      wanted = batch.filter(({ jobs }) => jobs.some((job) => job.isWanted()));
      return wanted.length > 0 && (() => request(wanted.map(({ text }) => text), target, source, settings));
    });
    wanted.forEach((item, index) => item.resolve(results[index]!));
    for (const item of batch) if (!wanted.includes(item)) item.reject(new Dropped());
  } catch (error) {
    for (const item of batch) item.reject(wanted.includes(item) ? error : new Dropped());
  }
}

// --- Language models: one post at a time ---

/** Smaller parts nest inside larger ones, so one that once worked is found again. */
const split = (texts: readonly string[], depth: number): string[][] =>
  chunk(texts, textsAfter(depth), String, MAX_CHARS >> (2 * depth));

function lookUpPart(texts: readonly string[], depth: number, job: Job, settings: Settings): Output[] | undefined {
  const whole = lookUpPost(texts, job.hint, settings);
  if (whole || texts.length === 1 || depth === SMALLEST_AFTER) return whole;
  const parts = split(texts, depth + 1).map((part) => lookUpPart(part, depth + 1, job, settings));
  return parts.every((part) => part !== undefined) ? parts.flat() : undefined;
}

async function askPart(texts: readonly string[], depth: number, job: Job, settings: Settings): Promise<Output[]> {
  const known = lookUpPart(texts, depth, job, settings);
  if (known) return known;
  if (depth >= Math.min(job.failures, SMALLEST_AFTER) || texts.length === 1) return askPost(texts, job, settings);
  const parts = await Promise.all(split(texts, depth + 1).map((part) => askPart(part, depth + 1, job, settings)));
  return parts.flat();
}

function lookUpPost(texts: readonly string[], hint: string | undefined, settings: Settings): Output[] | undefined {
  const guesses = texts.map((text) => hint ?? languageByScript(text));
  if (guesses.every((guess) => guess && shouldSkip(guess, settings))) return texts.map(() => null);
  const target = hint ? targetFor(hint, settings) : settings.targetLanguage;
  const results = readPost(texts, target, settings);
  if (!results) return undefined;
  const outputs: (Output | undefined)[] = results.map(({ t, s }) =>
    shouldSkip(s, settings) || t.trim() === "" ? null : t,
  );
  for (const { own, indexes } of overridden(results, target, settings)) {
    const answers = readPost(indexes.map((index) => texts[index]!), own, settings);
    indexes.forEach((index, position) => (outputs[index] = answers?.[position]?.t));
  }
  return outputs.every((output) => output !== undefined) ? outputs : undefined;
}

async function askPost(texts: readonly string[], job: Job, settings: Settings): Promise<Output[]> {
  const known = lookUpPost(texts, job.hint, settings);
  if (known) return known;
  const target = job.hint ? targetFor(job.hint, settings) : settings.targetLanguage;
  const results = readPost(texts, target, settings) ?? (await askModel(texts, target, job.hint, job, settings));
  // Only now is it known which texts are in a language with a target of its own.
  await Promise.all(
    overridden(results, target, settings).map(({ own, source, indexes }) =>
      askModel(indexes.map((index) => texts[index]!), own, source, job, settings),
    ),
  );
  const outputs = lookUpPost(texts, job.hint, settings);
  if (!outputs) throw new Error("answer was evicted from the cache");
  return outputs;
}

function overridden(
  results: readonly StoredResult[],
  target: string,
  settings: Settings,
): { own: string; source: string; indexes: number[] }[] {
  const languages = new Set(results.map(({ s }) => s));
  return [...languages]
    .filter((source) => !shouldSkip(source, settings) && targetFor(source, settings) !== target)
    .map((source) => ({
      own: targetFor(source, settings),
      source,
      indexes: results.flatMap(({ s }, index) => (s === source ? [index] : [])),
    }));
}

/** Posts already asked for, so an equal one waits for the same answer. */
const askedPosts = new Map<string, { jobs: Job[]; answer: Promise<StoredResult[]> }>();

function askModel(
  texts: readonly string[],
  target: string,
  source: string | undefined,
  job: Job,
  settings: Settings,
): Promise<StoredResult[]> {
  const key = [target, source ?? "", postKey(texts)].join("\u0000");
  const same = askedPosts.get(key);
  if (same) {
    same.jobs.push(job);
    return same.answer;
  }
  const jobs = [job];
  const answer = sendPost(texts, target, source, jobs, settings);
  askedPosts.set(key, { jobs, answer });
  const forget = (): void => {
    if (askedPosts.get(key)?.jobs === jobs) askedPosts.delete(key);
  };
  answer.then(forget, forget);
  return answer;
}

async function sendPost(
  texts: readonly string[],
  target: string,
  source: string | undefined,
  jobs: readonly Job[],
  settings: Settings,
): Promise<StoredResult[]> {
  const now = generation;
  const answers = await inTurn(
    () => jobs.some((job) => job.isWanted()) && (() => request(texts, target, source, settings)),
  );
  if (now !== generation) throw new Dropped();
  const results = answers.map(({ translated, sourceLanguage }, index): StoredResult => ({
    t: translated,
    s: isKnown(sourceLanguage) ? sourceLanguage : (languageByScript(texts[index]!) ?? sourceLanguage),
  }));
  setCached(postKey(texts), target, settings.preferredProvider, JSON.stringify(results));
  return results;
}

interface StoredResult {
  t: string;
  s: string;
}

/** A text is one line, so line breaks keep two posts from sharing a key. */
const postKey = (texts: readonly string[]): string => `\u0001${texts.join("\n")}`;

function readPost(texts: readonly string[], target: string, settings: Settings): StoredResult[] | undefined {
  const cached = getCached(postKey(texts), target, settings.preferredProvider);
  if (cached === undefined) return undefined;
  try {
    const stored: unknown = JSON.parse(cached);
    const valid =
      Array.isArray(stored) &&
      stored.length === texts.length &&
      stored.every((item) => typeof item?.t === "string" && typeof item?.s === "string");
    return valid ? (stored as StoredResult[]) : undefined;
  } catch {
    return undefined;
  }
}

// --- Sending ---

async function request(
  texts: readonly string[],
  target: string,
  source: string | undefined,
  settings: Settings,
): Promise<TranslateResult[]> {
  const results = await translateBatchInBackground({
    texts: [...texts],
    targetLanguage: target,
    preferredProvider: settings.preferredProvider,
    ...(source ? { sourceLanguage: source } : {}),
  });
  if (results.length !== texts.length) throw new Error("mismatched batch");
  return results;
}

let open = 0;
const waiting: { start: () => void; drop: () => void }[] = [];

/** Drops what has not been sent yet. */
export function dropWaiting(): void {
  for (const { drop } of waiting.splice(0)) drop();
}

/** Waits for a free slot, then runs what `prepare` hands over, or drops it if it declines. */
function inTurn<T>(prepare: () => false | (() => Promise<T>)): Promise<T> {
  return new Promise((resolve, reject) => {
    const drop = (): void => reject(new Dropped());
    const start = (): void => {
      const run = prepare();
      if (!run) return drop();
      open += 1;
      run()
        .then(resolve, reject)
        .finally(() => {
          open -= 1;
          startNext();
        });
    };
    waiting.push({ start, drop });
    startNext();
  });
}

function startNext(): void {
  while (open < MAX_OPEN_REQUESTS && waiting.length > 0) waiting.shift()!.start();
}

/** Splits into runs that fit one request. */
function chunk<T = string>(
  items: readonly T[],
  most = MAX_TEXTS,
  textOf: (item: T) => string = String,
  mostChars = MAX_CHARS,
): T[][] {
  const chunks: T[][] = [];
  let chars = 0;
  for (const item of items) {
    const last = chunks.at(-1);
    chars += textOf(item).length;
    if (last && last.length < most && chars <= mostChars) last.push(item);
    else {
      chunks.push([item]);
      chars = textOf(item).length;
    }
  }
  return chunks;
}
