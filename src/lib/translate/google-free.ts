import { fetchWithTimeout, isTimeoutError, TRANSLATION_TIMEOUT_MS } from "./http";
import {
  TranslationError,
  type TranslateResult,
} from "./types";

/**
 * Google Translate's public web endpoint.
 *
 * Verified working 2026-09 — note the
 * older `translate_a/single?client=gtx` endpoint now 302s to `google.com/sorry`
 * and is NOT usable.
 *
 * Request/response shape (verified via curl):
 *   POST https://translate-pa.googleapis.com/v1/translateHtml
 *   X-Goog-API-Key: <public te_lib key>
 *   Content-Type: application/json+protobuf
 *   body: [[["Wie geht es dir?", "Hello there friend"], "auto", "ko"], "te_lib"]
 *   -> [["어떻게 지내세요?", "안녕하세요 친구"], ["de", "en"]]
 *
 * It handles batching and source detection in one call and accepts "auto".
 *
 * Caveats: undocumented, unversioned, IP rate-limited, and may break without
 * notice. It must be called from the background page, which has the host
 * permission, rather than a content script.
 */

const ENDPOINT = "https://translate-pa.googleapis.com/v1/translateHtml";
/** Public key embedded in Google's own `te_lib` loader — not a user secret. */
const PUBLIC_KEY = "AIzaSyATBXajvzQLTDHEQbcpq0Ihe0vWDHmO520";
/** Endpoint rejects very long inputs; keep well under the observed limit. */
const MAX_CHARS_PER_ITEM = 4500;

type TranslateHtmlResponse = [translations: string[], detectedLanguages?: string[]];

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

/**
 * The endpoint is `translateHtml`, so it returns HTML-escaped text: a quoted
 * Japanese post came back as `&quot;壇蜜事件&quot;`. Verified live 2026-09.
 * The bubble sets `textContent`, so entities would otherwise be shown literally.
 */
function decodeEntities(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|nbsp|#39);/g, (match) => ENTITIES[match] ?? match);
}

function isTranslateHtmlResponse(value: unknown): value is TranslateHtmlResponse {
  return (
    Array.isArray(value) &&
    Array.isArray(value[0]) &&
    value[0].every((item): item is string => typeof item === "string")
  );
}

interface TextPieces {
  pieces: string[];
  separators: string[];
}

/**
 * Splits a long text into pieces the endpoint accepts, keeping the original
 * whitespace between pieces so reassembly loses nothing. Pieces without a nearby
 * whitespace boundary are cut at the limit (never inside a surrogate pair).
 */
function splitLongText(text: string): TextPieces {
  if (text.length <= MAX_CHARS_PER_ITEM) return { pieces: [text], separators: [] };
  const pieces: string[] = [];
  const separators: string[] = [];
  let rest = text;
  while (rest.length > MAX_CHARS_PER_ITEM) {
    const window = rest.slice(0, MAX_CHARS_PER_ITEM);
    const boundary = Math.max(window.lastIndexOf("\n"), window.lastIndexOf(" "));
    let cut: number;
    let separator = "";
    if (boundary > 0) {
      cut = boundary;
      separator = rest[cut] ?? "";
    } else {
      cut = MAX_CHARS_PER_ITEM;
      const code = rest.charCodeAt(cut - 1);
      if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
    }
    pieces.push(rest.slice(0, cut));
    separators.push(separator);
    rest = rest.slice(cut + (separator ? 1 : 0));
  }
  pieces.push(rest);
  return { pieces, separators };
}

/** Translates a batch in one request. Returns results index-aligned with `texts`. */
export async function translateBatch(
  texts: readonly string[],
  targetLanguage: string,
  sourceLanguage = "auto",
  timeoutMs = TRANSLATION_TIMEOUT_MS,
): Promise<TranslateResult[]> {
  if (texts.length === 0) return [];

  const splits = texts.map(splitLongText);
  const chunks: { textIndex: number; pieceIndex: number; text: string }[] = [];
  splits.forEach((split, textIndex) => {
    split.pieces.forEach((text, pieceIndex) => {
      chunks.push({ textIndex, pieceIndex, text });
    });
  });
  const payload = chunks.map((chunk) => chunk.text);

  let response: Response;
  try {
    response = await fetchWithTimeout(
      ENDPOINT,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json+protobuf",
          "X-Goog-API-Key": PUBLIC_KEY,
        },
        body: JSON.stringify([[payload, sourceLanguage, targetLanguage], "te_lib"]),
      },
      timeoutMs,
    );
  } catch (error) {
    throw new TranslationError(
      isTimeoutError(error) ? "request timed out" : "network request failed",
      "google-free",
      "network",
      { cause: error },
    );
  }

  if (!response.ok) {
    // 3xx-to-/sorry and 429 both land here: the endpoint is rate limiting us.
    throw new TranslationError(
      `endpoint returned HTTP ${String(response.status)}`,
      "google-free",
      "network",
    );
  }

  const body: unknown = await response.json();
  if (!isTranslateHtmlResponse(body)) {
    throw new TranslationError("unexpected response shape", "google-free", "unknown");
  }

  const [translations, detected = []] = body;
  if (translations.length !== payload.length) {
    throw new TranslationError("unexpected response shape", "google-free", "unknown");
  }

  const translatedPieces: string[][] = splits.map((split) => split.pieces.map(() => ""));
  const detectedLanguages: (string | undefined)[] = texts.map(() => undefined);
  chunks.forEach((chunk, index) => {
    const translated = decodeEntities(translations[index] ?? "");
    if (chunk.text.trim() !== "" && translated.trim() === "") {
      throw new TranslationError("endpoint returned an empty translation", "google-free", "unknown");
    }
    translatedPieces[chunk.textIndex]![chunk.pieceIndex] = translated;
    if (detectedLanguages[chunk.textIndex] === undefined) {
      const language = detected[index];
      if (typeof language === "string" && language.length > 0) {
        detectedLanguages[chunk.textIndex] = language;
      }
    }
  });

  return texts.map((_original, index) => {
    const split = splits[index]!;
    const pieces = translatedPieces[index]!;
    let translated = "";
    for (let pieceIndex = 0; pieceIndex < pieces.length; pieceIndex += 1) {
      translated += pieces[pieceIndex] ?? "";
      if (pieceIndex < split.separators.length) translated += split.separators[pieceIndex] ?? "";
    }
    return {
      translated,
      sourceLanguage: detectedLanguages[index] ?? sourceLanguage,
      provider: "google-free" as const,
    };
  });
}
