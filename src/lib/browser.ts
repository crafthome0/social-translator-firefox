type WebExt = typeof browser;

/**
 * Firefox exposes `browser` (promise-based); Chrome exposes `chrome` (promise-based
 * for the MV3 APIs used here). Resolved on each call so tests can install a mock.
 */
export function ext(): WebExt {
  const scope = globalThis as unknown as { browser?: WebExt; chrome?: WebExt };
  const found = scope.browser ?? scope.chrome;
  if (!found) throw new Error("WebExtension API unavailable");
  return found;
}
