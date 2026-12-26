/**
 * Build orchestrator for Firefox and Chrome MV3 builds.
 *
 * Outputs:
 *   dist/firefox/  background page (background.scripts) + gecko settings
 *   dist/chrome/   MV3 service worker (background.service_worker)
 *
 * Bun.build is used per-entry rather than in one pass because the extension
 * surfaces have incompatible output requirements:
 *
 *   - content and background scripts: classic scripts, bundled as IIFEs.
 *     The same IIFE background works in Firefox's background page and in
 *     Chrome's classic (non-module) service worker.
 *   - popup: a normal document loading a `<script type="module">`.
 *
 * Static assets (popup HTML, manifest base) are copied from public/; the
 * manifest is then specialized per target.
 */
import { rm, mkdir, cp, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DIST = join(ROOT, "dist");
const PUBLIC = join(ROOT, "public");

const watch = process.argv.includes("--watch");
const isProd = process.argv.includes("--prod");

type Target = "firefox" | "chrome";
const TARGETS: Target[] = ["firefox", "chrome"];

type Entry = {
  name: string;
  entrypoint: string;
  format: "esm" | "iife";
};

const ENTRIES: Entry[] = [
  { name: "content", entrypoint: "src/content/index.ts", format: "iife" },
  { name: "background", entrypoint: "src/background/index.ts", format: "iife" },
  { name: "popup", entrypoint: "src/popup/index.ts", format: "esm" },
];

async function buildEntry(target: Target, entry: Entry): Promise<void> {
  const result = await Bun.build({
    entrypoints: [join(ROOT, entry.entrypoint)],
    outdir: join(DIST, target),
    naming: `${entry.name}.js`,
    target: "browser",
    format: entry.format,
    // Code splitting would emit shared chunks that a classic content script
    // cannot import, so every entry stays self-contained.
    splitting: false,
    minify: isProd,
    sourcemap: isProd ? "none" : "linked",
    define: { "process.env.NODE_ENV": JSON.stringify(isProd ? "production" : "development") },
  });

  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw new Error(`build failed: ${target}/${entry.name}`);
  }
}

async function copyPublic(target: Target): Promise<string[]> {
  const out = join(DIST, target);
  await cp(PUBLIC, out, { recursive: true });
  const copied: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, item.name);
      if (item.isDirectory()) await walk(full);
      else copied.push(relative(PUBLIC, full));
    }
  };
  await walk(PUBLIC);
  return copied;
}

async function writeManifest(target: Target): Promise<void> {
  const base = JSON.parse(await readFile(join(PUBLIC, "manifest.json"), "utf8")) as Record<string, unknown>;
  const manifest: Record<string, unknown> = { ...base };
  if (target === "firefox") {
    manifest.background = { scripts: ["background.js"] };
    // Firefox's default MV3 CSP adds upgrade-insecure-requests, which blocks
    // plain-http OpenAI-compatible servers (e.g. localhost on another machine).
    manifest.content_security_policy = {
      extension_pages: "script-src 'self'; object-src 'self';",
    };
    manifest.browser_specific_settings = {
      gecko: {
        id: "social-translator@crafthome0.github.io",
        strict_min_version: "140.0",
        data_collection_permissions: {
          required: [
            "personalCommunications",
            "websiteContent",
            "authenticationInfo",
            "financialAndPaymentInfo",
          ],
        },
      },
    };
  } else {
    manifest.background = { service_worker: "background.js" };
    manifest.minimum_chrome_version = "138";
  }
  await writeFile(join(DIST, target, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

async function buildTarget(target: Target): Promise<void> {
  const out = join(DIST, target);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await Promise.all(ENTRIES.map((entry) => buildEntry(target, entry)));
  await copyPublic(target);
  await writeManifest(target);
}

async function build(): Promise<void> {
  const started = performance.now();
  await rm(DIST, { recursive: true, force: true });
  await mkdir(DIST, { recursive: true });
  for (const target of TARGETS) await buildTarget(target);

  const elapsed = Math.round(performance.now() - started);
  console.log(
    `built ${ENTRIES.map((e) => `${e.name}.js`).join(", ")} -> dist/{${TARGETS.join(",")}} in ${elapsed}ms`,
  );
}

await build();

if (watch) {
  const { watch: fsWatch } = await import("node:fs");
  let queued: ReturnType<typeof setTimeout> | undefined;
  for (const dir of ["src", "public"]) {
    fsWatch(join(ROOT, dir), { recursive: true }, () => {
      // Editors emit bursts of events per save; collapse them into one rebuild.
      clearTimeout(queued);
      queued = setTimeout(() => {
        build().catch((error: unknown) => console.error(error));
      }, 60);
    });
  }
  console.log(
    "watching src/ and public/ — reload dist/firefox in about:debugging or dist/chrome in chrome://extensions",
  );
}
