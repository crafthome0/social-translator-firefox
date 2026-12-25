import { ext } from "../lib/browser";
import type { Reply } from "../lib/messages";
import { loadSecrets } from "../lib/secrets";
import { resumePendingLogin } from "../lib/translate/codex-auth";
import { handleMessage, type Sender } from "./handler";

/**
 * Background entry for both browsers. The listener uses the callback +
 * `return true` form so it works in Firefox's background page and in Chrome's
 * MV3 service worker; the bundle is a classic script (IIFE) in both builds.
 */
type Listener = (
  raw: unknown,
  sender: Sender,
  sendResponse: (reply: Reply<unknown>) => void,
) => boolean;

const runtime = ext().runtime;
(runtime.onMessage as unknown as { addListener(listener: Listener): void }).addListener(handleMessage);

// A service worker can be restarted mid-login; pick up any stored pending login.
void resumePendingLogin().catch(() => {});
// Migrates legacy storage.local keys into the extension vault on startup.
void loadSecrets().catch(() => {});
