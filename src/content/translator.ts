import { getCached, setCached } from "../lib/cache";
import { translateBatchInBackground } from "../lib/messages";
import type { Settings } from "../lib/settings";
import type { TranslateResult } from "../lib/translate/types";
import { baseTag, languageByScript, needsSource, shouldSkip, targetFor } from "./languages";

/**
 * Turns texts into translations with as few requests as is safe: cached answers first,
 * equal texts once, several texts per request, a few requests at a time.
 *
 * Google translates every text on its own, so each text is cached for any page. A
 * language model reads its whole prompt, so one post can talk it into mistranslating
 * the others in the request. Short posts share requests all the same, because one at a
 * time was too slow; the user accepted that. To keep it from spreading, an answer is
 * cached for a whole post, never for a piece, and one that was given for several posts
 * together is only reused on the same screen.
 */

/** As many as the background runs at once: what it would only queue could not be dropped or overtaken. */
const MAX_OPEN_REQUESTS = 12;
const MAX_OPEN_GOOGLE_REQUESTS = 2;
const RETRY_BASE_MS = 5000;
const RETRY_MAX_MS = 5 * 60_000;
/** The first pause of everything after an overload. */
const PAUSE_BASE_MS = 500;
const MAX_TEXTS = 40;
const MAX_CHARS = 4000;
/** A model writes its answer word by word, so several short requests beat one long one. */
const MODEL_CHARS = 400;
const POSTS_PER_REQUEST = 8;
/** Posts sent together are answered together, so what is on screen goes in smaller requests. */
const VISIBLE_POSTS_PER_REQUEST = 2;

/** A translation, or null when the text should stay as it is. */
export type Output = string | null;

export interface Job {
  texts: readonly string[];
  /** The page's own statement of the language, as X makes it. */
  hint?: string | undefined;
  /** How often this was refused, other than for overload; it is retried in smaller batches. */
  failures: number;
  /** Asked right before sending, so nothing leaves for text that is gone or switched off. */
  isWanted: () => boolean;
  /** What the reader is looking at overtakes what is only nearby. */
  isVisible: () => boolean;
  /** Labels of the site's own controls: they go together. */
  isMenu?: boolean;
  /** `scopeOf` when the text was read, because the reader may move on before the answer comes. */
  scope: string;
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
  open = 0;
  limit = Infinity;
  cuts += 1;
  overloads = 0;
  pausedUntil = 0;
  asked.clear();
  askedPosts.clear();
  dropWaiting();
}

const isModel = (settings: Settings): boolean =>
  settings.preferredProvider === "openai-compatible" || settings.preferredProvider === "codex";

/** Everything answered without a request, or undefined if something has to be asked. */
export function lookUp(job: Job, settings: Settings): Output[] | undefined {
  const outputs = isModel(settings)
    ? split(job.texts, 0).map((texts) => lookUpPart(texts, 0, job, settings))
    : job.texts.map((text) => lookUpText(text, job.hint, settings));
  return outputs.every((output) => output !== undefined) ? (outputs.flat() as Output[]) : undefined;
}

export async function translate(job: Job, settings: Settings): Promise<Output[]> {
  if (!isModel(settings)) return Promise.all(job.texts.map((text) => askText(text, job, settings)));
  const parts = await Promise.all(split(job.texts, 0).map((texts) => askPart(texts, 0, job, settings)));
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
    }, batch);
    wanted.forEach((item, index) => item.resolve(results[index]!));
    for (const item of batch) if (!wanted.includes(item)) item.reject(new Dropped());
  } catch (error) {
    for (const item of batch) item.reject(wanted.includes(item) ? error : new Dropped());
  }
}

// --- Language models: whole posts ---

/** Smaller parts nest inside larger ones, so one that once worked is found again. */
const split = (texts: readonly string[], depth: number): string[][] =>
  chunk(texts, textsAfter(depth), String, MODEL_CHARS >> (2 * depth));

function lookUpPart(texts: readonly string[], depth: number, job: Job, settings: Settings): Output[] | undefined {
  const whole = lookUpPost(texts, job, settings);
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

function lookUpPost(texts: readonly string[], { hint, scope }: Job, settings: Settings): Output[] | undefined {
  const guesses = texts.map((text) => hint ?? languageByScript(text));
  if (guesses.every((guess) => guess && shouldSkip(guess, settings))) return texts.map(() => null);
  const target = hint ? targetFor(hint, settings) : settings.targetLanguage;
  const results = readPost(texts, target, scope, settings);
  if (!results) return undefined;
  const second = overridden(results, target, settings).map(({ own, indexes }) => ({
    indexes,
    answers: readPost(indexes.map((index) => texts[index]!), own, scope, settings),
  }));
  if (second.some(({ answers }) => !answers)) return undefined;
  return toOutputs(results, second, settings);
}

async function askPost(texts: readonly string[], job: Job, settings: Settings): Promise<Output[]> {
  const known = lookUpPost(texts, job, settings);
  if (known) return known;
  const target = job.hint ? targetFor(job.hint, settings) : settings.targetLanguage;
  const results = readPost(texts, target, job.scope, settings) ?? (await askModel(texts, target, job.hint, job, settings));
  // Only now is it known which texts are in a language with a target of its own.
  const second = await Promise.all(
    overridden(results, target, settings).map(async ({ own, source, indexes }) => {
      const part = indexes.map((index) => texts[index]!);
      return { indexes, answers: readPost(part, own, job.scope, settings) ?? (await askModel(part, own, source, job, settings)) };
    }),
  );
  return toOutputs(results, second, settings);
}

function toOutputs(
  results: readonly StoredResult[],
  second: readonly { indexes: readonly number[]; answers: readonly StoredResult[] | undefined }[],
  settings: Settings,
): Output[] {
  const outputs = results.map(({ t, s }): Output => (shouldSkip(s, settings) || t.trim() === "" ? null : t));
  for (const { indexes, answers } of second) {
    indexes.forEach((index, position) => (outputs[index] = answers?.[position]?.t ?? null));
  }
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

interface Post {
  texts: readonly string[];
  target: string;
  source: string | undefined;
  scope: string;
  settings: Settings;
  jobs: Job[];
  resolve: (results: StoredResult[]) => void;
  reject: (error: unknown) => void;
}

/** Posts already asked for, so an equal one waits for the same answer. */
const askedPosts = new Map<string, { post: Post; answer: Promise<StoredResult[]> }>();
const collectingPosts: Post[] = [];

function askModel(
  texts: readonly string[],
  target: string,
  source: string | undefined,
  job: Job,
  settings: Settings,
): Promise<StoredResult[]> {
  const key = [target, source ?? "", job.scope, postKey(texts)].join("\u0000");
  const same = askedPosts.get(key);
  if (same) {
    same.post.jobs.push(job);
    return same.answer;
  }
  let post!: Post;
  const answer = new Promise<StoredResult[]>((resolve, reject) => {
    post = { texts, target, source, scope: job.scope, settings, jobs: [job], resolve, reject };
  });
  askedPosts.set(key, { post, answer });
  const forget = (): void => {
    if (askedPosts.get(key)?.post === post) askedPosts.delete(key);
  };
  answer.then(forget, forget);
  // Everything asked for in this turn of the event loop is packed together.
  if (collectingPosts.push(post) === 1) queueMicrotask(sendCollectedPosts);
  return answer;
}

function sendCollectedPosts(): void {
  const collected = collectingPosts.splice(0);
  const menus = collected.filter(({ jobs }) => jobs.every(({ isMenu }) => isMenu));
  const posts = collected.filter((post) => !menus.includes(post));
  const seen = new Set(posts.filter(({ jobs }) => jobs.some((job) => job.isVisible())));
  const near = posts.filter((post) => !seen.has(post));
  // More of them together when there are too many to send all at once.
  const together = Math.min(POSTS_PER_REQUEST, Math.max(VISIBLE_POSTS_PER_REQUEST, Math.ceil(seen.size / Math.min(limit, MAX_OPEN_REQUESTS))));
  for (const [part, most] of [[[...seen], together], [menus, MAX_TEXTS], [near, POSTS_PER_REQUEST]] as const) {
    const groups = new Map<string, Post[]>();
    for (const post of part) {
      const key = [post.target, post.source ?? "", post.jobs[0]!.failures].join("\u0000");
      const group = groups.get(key);
      if (group) group.push(post);
      else groups.set(key, [post]);
    }
    for (const group of groups.values()) for (const batch of pack(group, most)) void sendPosts(batch);
  }
}

/** Puts short posts together, fewer of them after each failure, and leaves long ones alone. */
function pack(posts: readonly Post[], most: number): Post[][] {
  const { failures } = posts[0]!.jobs[0]!;
  const length = ({ texts }: Post): number => texts.join("").length;
  const batches: Post[][] = [];
  let shared: Post[] | undefined;
  for (const post of posts) {
    const together = [...(shared ?? []), post];
    const fits =
      together.length <= most >> failures &&
      together.flatMap(({ texts }) => texts).length <= textsAfter(failures) &&
      together.reduce((sum, each) => sum + length(each), 0) <= MODEL_CHARS;
    // Alone, so the short ones do not wait for it.
    if (length(post) > MODEL_CHARS) batches.push([post]);
    else if (shared && fits) shared.push(post);
    else batches.push((shared = [post]));
  }
  return batches;
}

/** Sends one request and settles its posts, except when the answer was unusable. */
async function attempt(posts: readonly Post[]): Promise<BadAnswer | undefined> {
  const { target, source, settings } = posts[0]!;
  const now = generation;
  let wanted: Post[] = [];
  try {
    const answers = await inTurn(() => {
      wanted = posts.filter(({ jobs }) => jobs.some((job) => job.isWanted()));
      return wanted.length > 0 && (() => request(wanted.flatMap(({ texts }) => texts), target, source, settings));
    }, posts);
    if (now !== generation) throw new Dropped();
    let from = 0;
    for (const { texts, scope, resolve } of wanted) {
      const results = answers.slice(from, (from += texts.length)).map(({ translated, sourceLanguage }, index) => ({
        t: translated,
        s: isKnown(sourceLanguage) ? sourceLanguage : (languageByScript(texts[index]!) ?? sourceLanguage),
      }));
      const key = wanted.length === 1 ? postKey(texts) : scope + postKey(texts);
      setCached(key, target, settings.preferredProvider, JSON.stringify(results));
      resolve(results);
    }
    for (const post of posts) if (!wanted.includes(post)) post.reject(new Dropped());
  } catch (error) {
    for (const post of posts) if (!wanted.includes(post)) post.reject(new Dropped());
    if (now === generation && isBadAnswer(error)) return { posts: wanted, error };
    for (const post of wanted) post.reject(error);
  }
  return undefined;
}

/**
 * One post can make the answer for all unusable. Halving finds it without holding up the
 * rest. If neither half gets a usable answer, the texts are not the problem: they wait and
 * are retried in smaller requests, instead of being asked for piece by piece now.
 */
async function sendPosts(posts: readonly Post[]): Promise<void> {
  const bad = await attempt(posts);
  if (bad) await halve(bad);
}

async function halve({ posts, error }: BadAnswer): Promise<void> {
  const middle = posts.length >> 1;
  const halves: (BadAnswer | undefined)[] =
    middle > 0 ? await Promise.all([attempt(posts.slice(0, middle)), attempt(posts.slice(middle))]) : [];
  const bad = halves.filter((half) => half !== undefined);
  if (bad.length === 1) return halve(bad[0]!);
  for (const post of middle > 0 ? bad.flatMap((half) => half.posts) : posts) post.reject(error);
}

interface BadAnswer {
  posts: readonly Post[];
  error: unknown;
}

/** The model answered, but not with one translation per text; asking for less can help. */
const isBadAnswer = (error: unknown): boolean =>
  /model response|response shape|response was incomplete|mismatched batch|empty translation|returned no text/.test(
    String(error),
  );

/** The engine could not take the request, whatever was in it; asking for less at a time can help. */
export const isOverload = (error: unknown): boolean =>
  /HTTP (429|50[234]|529)|rate.?limit|overload|too.?many.?requests|network request failed|timed out/i.test(String(error));

interface StoredResult {
  t: string;
  s: string;
}

/** A text is one line, so line breaks keep two posts from sharing a key. */
const postKey = (texts: readonly string[]): string => `\u0001${texts.join("\n")}`;

/** Parameters that say where the reader came from, not what is on the screen. An unknown one counts as a screen. */
const TRACKING = /^(?:utm_|spm|from$|fr$|ref|src$|source$|share|xsec_|vd_source$|wid$|scene$|cmnhd_|timestamp$|_)/i;

/** Where an answer given for several texts at once may be used again: on its screen, or for labels on the whole site. */
export function scopeOf(isMenu: boolean): string {
  const { origin, pathname, hash, searchParams } = new URL(location.href);
  if (isMenu) return `\u0003${origin}`;
  const query = [...searchParams].filter(([name]) => !TRACKING.test(name)).map((pair) => pair.join("="));
  return `\u0002${origin}${pathname}${query.length > 0 ? `?${query.sort().join("&")}` : ""}${hash}`;
}

function readPost(texts: readonly string[], target: string, scope: string, settings: Settings): StoredResult[] | undefined {
  const cached =
    getCached(postKey(texts), target, settings.preferredProvider) ??
    getCached(scope + postKey(texts), target, settings.preferredProvider);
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
  const cutsBefore = cuts;
  const results = await translateBatchInBackground({
    texts: [...texts],
    targetLanguage: target,
    preferredProvider: settings.preferredProvider,
    ...(source ? { sourceLanguage: source } : {}),
  }).catch((error: unknown) => {
    // Those sent together fail together, which is one sign of overload and not several.
    if (cutsBefore === cuts && isOverload(error)) {
      limit = Math.max(1, Math.min(limit, mostOpen(settings)) >> 1);
      cuts += 1;
      overloads += 1;
      pausedUntil = Date.now() + Math.min(PAUSE_BASE_MS * 2 ** (overloads - 1), RETRY_MAX_MS);
    }
    throw error;
  });
  lastAnswerAt = Date.now();
  if (cutsBefore === cuts) {
    // One more per round of answers. One per answer would double each round, straight back into the overload.
    limit = Math.min(limit + 1 / limit, mostOpen(settings));
    overloads = 0;
  }
  if (results.length !== texts.length) throw new Error("mismatched batch");
  return results;
}

let open = 0;
/** How many may be open now, if fewer than the engine's most: halved on overload, then slowly raised. */
let limit = Infinity;
let cuts = 0;
/** Overloads since the last answer. Nothing is sent for a while after each, or all that waits would be refused in turn. */
let overloads = 0;
let pausedUntil = 0;
let resumeTimer: ReturnType<typeof setTimeout> | undefined;

const mostOpen = (settings: Settings): number => (isModel(settings) ? MAX_OPEN_REQUESTS : MAX_OPEN_GOOGLE_REQUESTS);

/** How long to wait after so many failures. */
export const retryDelay = (failures: number): number => Math.min(RETRY_BASE_MS * 2 ** (failures - 1), RETRY_MAX_MS);

/** Ends the pause after an overload, because the user asks for a translation now. */
export function resume(): void {
  pausedUntil = 0;
  startNext();
}

/** Tells that an engine which was too busy is back. */
export let lastAnswerAt = 0;
const waiting: { start: () => void; drop: () => void; isVisible: () => boolean; most: number }[] = [];

/** Drops what has not been sent yet. */
export function dropWaiting(): void {
  for (const { drop } of waiting.splice(0)) drop();
}

/** Waits for a free slot, then runs what `prepare` hands over, or drops it if it declines. */
function inTurn<T>(
  prepare: () => false | (() => Promise<T>),
  content: readonly { jobs: readonly Job[]; settings: Settings }[],
): Promise<T> {
  return new Promise((resolve, reject) => {
    const drop = (): void => reject(new Dropped());
    const start = (): void => {
      const run = prepare();
      if (!run) return drop();
      const now = generation;
      open += 1;
      run()
        .then(resolve, reject)
        .finally(() => {
          // An earlier generation's are no longer counted.
          if (now !== generation) return;
          open -= 1;
          startNext();
        });
    };
    const isVisible = (): boolean => content.some(({ jobs }) => jobs.some((job) => job.isVisible()));
    waiting.push({ start, drop, isVisible, most: mostOpen(content[0]!.settings) });
    startNext();
  });
}

function startNext(): void {
  const pause = pausedUntil - Date.now();
  if (pause > 0 && waiting.length > 0) {
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(startNext, pause);
    return;
  }
  while (waiting.length > 0 && open < Math.floor(Math.min(limit, waiting[0]!.most))) {
    const visible = waiting.length > 1 ? waiting.findIndex(({ isVisible }) => isVisible()) : 0;
    waiting.splice(Math.max(visible, 0), 1)[0]!.start();
  }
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
