import { vaultDelete } from "../src/lib/vault";

export interface MockStorage {
  data: Record<string, unknown>;
  get(keys: string | string[] | null): Promise<Record<string, unknown>>;
  set(values: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export function makeStorage(): MockStorage {
  const data: Record<string, unknown> = {};
  return {
    data,
    async get(keys) {
      if (keys === null) return structuredClone(data);
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const key of list) if (key in data) out[key] = structuredClone(data[key]);
      return out;
    },
    async set(values) {
      for (const [key, value] of Object.entries(values)) data[key] = structuredClone(value);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key];
    },
  };
}

export interface BrowserEnv {
  local: MockStorage;
  sync: MockStorage;
  permissionsCalls: string[][];
  emitStorageChange(
    changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
    area: "local" | "sync",
  ): void;
}

/** Clears the IndexedDB-backed secret vault (in-memory under Bun). */
export async function clearVault(): Promise<void> {
  await Promise.all([
    vaultDelete("providerSecrets"),
    vaultDelete("codexAuth"),
    vaultDelete("codexLoginPending"),
  ]);
}

export function installBrowser(
  options: { allowedOrigins?: (origins: string[]) => boolean; id?: string } = {},
): BrowserEnv {
  const local = makeStorage();
  const sync = makeStorage();
  const id = options.id ?? "ext-id";
  const permissionsCalls: string[][] = [];
  const changeListeners: ((changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void)[] = [];
  (globalThis as unknown as { browser: unknown }).browser = {
    storage: {
      local,
      sync,
      onChanged: {
        addListener(listener: (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void) {
          changeListeners.push(listener);
        },
      },
    },
    runtime: { id, getURL: (path: string) => `chrome-extension://${id}/${path}` },
    permissions: {
      async contains({ origins = [] }: { origins?: string[] }) {
        permissionsCalls.push(origins);
        return options.allowedOrigins ? options.allowedOrigins(origins) : true;
      },
    },
    tabs: {},
  };
  return {
    local,
    sync,
    permissionsCalls,
    emitStorageChange(changes, area) {
      for (const listener of changeListeners) listener(changes, area);
    },
  };
}

export interface FetchCall {
  url: string;
  init: RequestInit;
}

export function installFetch(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
): FetchCall[] {
  const calls: FetchCall[] = [];
  (globalThis as unknown as { fetch: unknown }).fetch = async (
    input: string | URL | Request,
    init: RequestInit = {},
  ): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return handler(url, init);
  };
  return calls;
}

export function jwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(payload)}.sig`;
}

export function sseResponse(events: unknown[]): Response {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

export function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function authPayload(options: {
  accountId?: string;
  email?: string;
  plan?: string;
  expSeconds?: number;
} = {}): Record<string, unknown> {
  return {
    email: options.email ?? "user@example.com",
    exp: options.expSeconds ?? Math.floor(Date.now() / 1000) + 3600,
    "https://api.openai.com/auth": {
      chatgpt_account_id: options.accountId ?? "acct-1",
      chatgpt_plan_type: options.plan ?? "plus",
    },
  };
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 1000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await sleep(10);
  }
  throw new Error("waitFor timed out");
}
