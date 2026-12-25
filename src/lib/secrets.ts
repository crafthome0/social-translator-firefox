import { ext } from "./browser";
import { originOf } from "./translate/endpoint";
import { vaultGet, vaultSet } from "./vault";

/**
 * Provider API keys live in the IndexedDB secret vault (vault.ts), never
 * `storage.sync` or `storage.local`, so content scripts cannot read them.
 * The OpenAI-compatible key is bound to the origin it was entered for; the
 * background sends it only while the configured base URL has that origin.
 */
export interface ProviderSecrets {
  googleApiKey: string;
  openaiApiKey: string;
  /** `URL.origin` of the base URL the OpenAI-compatible key was entered for. */
  openaiApiKeyOrigin: string;
}

const KEY = "providerSecrets";
const DEFAULTS: ProviderSecrets = { googleApiKey: "", openaiApiKey: "", openaiApiKeyOrigin: "" };

export async function loadSecrets(): Promise<ProviderSecrets> {
  await migrateLegacyGoogleKey();
  return parse(await vaultGet(KEY));
}

/** The OpenAI-compatible key, only when the base URL still has the origin it was saved for. */
export function openAiKeyForBaseUrl(secrets: ProviderSecrets, baseUrl: string): string {
  const origin = originOf(baseUrl);
  return origin !== null && origin === secrets.openaiApiKeyOrigin ? secrets.openaiApiKey : "";
}

let saveQueue: Promise<unknown> = Promise.resolve();

export function saveSecrets(patch: Partial<ProviderSecrets>): Promise<ProviderSecrets> {
  const run = saveQueue.then(async () => {
    const next = { ...(await loadSecrets()), ...patch };
    await vaultSet(KEY, next);
    return next;
  });
  saveQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function parse(value: unknown): ProviderSecrets {
  const stored = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  return {
    googleApiKey: typeof stored.googleApiKey === "string" ? stored.googleApiKey : DEFAULTS.googleApiKey,
    openaiApiKey: typeof stored.openaiApiKey === "string" ? stored.openaiApiKey : DEFAULTS.openaiApiKey,
    openaiApiKeyOrigin:
      typeof stored.openaiApiKeyOrigin === "string"
        ? stored.openaiApiKeyOrigin
        : DEFAULTS.openaiApiKeyOrigin,
  };
}

/** Older builds stored the Google key in sync settings; move it once to the vault. */
async function migrateLegacyGoogleKey(): Promise<void> {
  let syncStored: Record<string, unknown>;
  try {
    syncStored = await ext().storage.sync.get("settings");
  } catch {
    return;
  }
  const settings = syncStored.settings;
  if (typeof settings !== "object" || settings === null) return;
  const record = settings as Record<string, unknown>;
  const legacy = record.googleApiKey;
  if (typeof legacy !== "string" || legacy.length === 0) return;

  const current = parse(await vaultGet(KEY));
  if (!current.googleApiKey) {
    await vaultSet(KEY, { ...current, googleApiKey: legacy });
  }
  const { googleApiKey: _removed, ...rest } = record;
  await ext().storage.sync.set({ settings: rest });
}
