import { ext } from "./browser";

/**
 * Provider API keys live in `storage.local`, never `storage.sync`, and are read
 * only by the background page and the popup — never by content scripts.
 */
export interface ProviderSecrets {
  googleApiKey: string;
  openaiApiKey: string;
}

const KEY = "providerSecrets";
const DEFAULTS: ProviderSecrets = { googleApiKey: "", openaiApiKey: "" };

export async function loadSecrets(): Promise<ProviderSecrets> {
  await migrateLegacyGoogleKey();
  const stored = await ext().storage.local.get(KEY);
  return parse(stored[KEY]);
}

export async function saveSecrets(patch: Partial<ProviderSecrets>): Promise<ProviderSecrets> {
  const next = { ...(await loadSecrets()), ...patch };
  await ext().storage.local.set({ [KEY]: next });
  return next;
}

function parse(value: unknown): ProviderSecrets {
  const stored = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  return {
    googleApiKey: typeof stored.googleApiKey === "string" ? stored.googleApiKey : DEFAULTS.googleApiKey,
    openaiApiKey: typeof stored.openaiApiKey === "string" ? stored.openaiApiKey : DEFAULTS.openaiApiKey,
  };
}

/** Older builds stored the Google key in sync settings; move it once to local. */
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

  const localStored = await ext().storage.local.get(KEY);
  const current = parse(localStored[KEY]);
  if (!current.googleApiKey) {
    await ext().storage.local.set({ [KEY]: { ...current, googleApiKey: legacy } });
  }
  const { googleApiKey: _removed, ...rest } = record;
  await ext().storage.sync.set({ settings: rest });
}
