import { NOT_TEXT } from "../safety";
import type { Region } from "../screens";
import type { PlatformAdapter, Target, TargetKind } from "./types";

/** One kind of text on a site. */
export interface SiteRule {
  kind: TargetKind;
  selector: string;
  /** The match is a whole article of free-form markup: takes each paragraph in it instead. */
  paragraphs?: boolean;
  /** Private messages, on a page that is not about the user itself. */
  region?: Region;
  /** Short enough that a single word counts, as in a menu. */
  label?: boolean;
}

/** A site described by data: where it lives, which elements hold prose, how to show it. */
export interface SiteSpec {
  id: PlatformAdapter["id"];
  /** Exact hostnames; a leading dot also matches every subdomain. */
  hosts: readonly string[];
  /** Hosts of the same service that differ in a number, which no list can name. */
  numberedHosts?: RegExp;
  rules: readonly SiteRule[];
  /** The pages the rules are for, on host and path, if not all of them. */
  rulesOn?: RegExp;
  /** Site chrome inside or around a target that must stay as it is. */
  ignore?: string;
  /** Encloses one author's text when it spans several targets, such as an article. */
  post?: string;
  /** Elements whose open shadow roots hold content, outermost first. */
  shadowHosts?: string;
  display?: PlatformAdapter["display"];
  readEditable?: boolean;
  isChat?: boolean;
  isMail?: boolean;
  privateSidebar?: boolean;
  /** Lists of people, conversations or files, whose rows look like buttons, and documents themselves. */
  privateLists?: string;
  /** The same, only on pages whose host and path match. */
  privateListsOn?: readonly (readonly [pages: RegExp, lists: string])[];
  /** The site's own one-word paths. Any other one is somebody's page. */
  sections?: readonly string[];
  /** Hosts of the same service for logging in and the account. In the manifest under the same site. */
  accountHosts?: readonly string[];
  accountPages?: RegExp;
  accountTitles?: RegExp;
  accountBoxes?: string;
  watchesValues?: boolean;
  isProfileLink?: PlatformAdapter["isProfileLink"];
  verbatim?: PlatformAdapter["verbatim"];
  quoteControls?: string;
  exemption?: PlatformAdapter["exemption"];
  guardPause?: PlatformAdapter["guardPause"];
}

export function defineSite(spec: SiteSpec): PlatformAdapter {
  return {
    id: spec.id,
    ...(spec.display ? { display: spec.display } : {}),
    ...(spec.isChat ? { isChat: true } : {}),
    ...(spec.isMail ? { isMail: true } : {}),
    ...(spec.readEditable ? { isDocument: true } : {}),
    ...(spec.privateSidebar ? { privateSidebar: true } : {}),
    ...(spec.isProfileLink ? { isProfileLink: spec.isProfileLink } : {}),
    ...(spec.verbatim ? { verbatim: spec.verbatim } : {}),
    ...(spec.accountPages ? { accountPages: spec.accountPages } : {}),
    ...(spec.accountTitles ? { accountTitles: spec.accountTitles } : {}),
    ...(spec.accountBoxes ? { accountBoxes: spec.accountBoxes } : {}),
    ...(spec.watchesValues ? { watchesValues: true } : {}),
    ...(spec.exemption ? { exemption: spec.exemption } : {}),
    ...(spec.guardPause ? { guardPause: spec.guardPause } : {}),
    ...(spec.quoteControls ? { quoteControls: spec.quoteControls } : {}),
    isPrivate: (el) => {
      const { hostname, pathname } = new URL(location.href);
      const lists = [spec.privateLists, ...(spec.privateListsOn ?? []).map(([pages, on]) => (pages.test(hostname + pathname) ? on : undefined))];
      return lists.some((list) => list && el.closest(list)) || (spec.readEditable === true && isDocumentName(el));
    },
    ...(spec.sections ? { isProfileLink: (_link, path) => isHandle(path, spec.sections!), hasProfileAt: (path: string) => isHandle(path, spec.sections!) } : {}),

    matches: ({ hostname }) =>
      [...spec.hosts, ...(spec.accountHosts ?? [])].some((host) => (host.startsWith(".") ? hostname.endsWith(host) : hostname === host)) ||
      spec.numberedHosts?.test(hostname) === true,

    observeRoot: () => document.body,

    innerRoots: () => innerRoots(document, spec.shadowHosts),

    findTargets(root) {
      const targets: Target[] = [];
      const { hostname, pathname } = new URL(location.href);
      if (spec.rulesOn && !spec.rulesOn.test(hostname + pathname)) return targets;
      const scopes: ParentNode[] = [root, ...innerRoots(document, spec.shadowHosts)];
      for (const { kind, selector, paragraphs, region, label } of spec.rules) {
        for (const scope of scopes) {
          const matches = [...scope.querySelectorAll<HTMLElement>(selector)];
          const bodies = paragraphs ? matches.flatMap(paragraphsIn) : matches;
          // Loose text around the paragraphs of a letter does not take the whole letter along.
          const inside = paragraphs && spec.isMail ? partsOf(bodies) : undefined;
          for (const el of bodies) {
            const without = inside?.get(el);
            if (spec.ignore && el.closest(spec.ignore)) continue;
            const post = spec.post ? el.closest<HTMLElement>(spec.post) : null;
            targets.push({
              kind,
              container: el,
              body: el,
              // No button inside these pages: the layer's own switches the whole page.
              toggleable: false,
              ...(region ? { region } : {}),
              ...(label ? { label } : {}),
              ...(without ? { without } : {}),
              ...(spec.ignore ? { ignore: spec.ignore } : {}),
              ...(spec.readEditable ? { readEditable: true } : {}),
              ...(post ? { post } : {}),
            });
          }
        }
      }
      return targets;
    },
  };
}

/** `/somebody`, unless it is one of the site's own sections. */
export function isHandle(path: string, sections: readonly string[]): boolean {
  const word = /^\/([\w.]+)\/?$/.exec(path)?.[1];
  if (word === undefined || word.endsWith(".php")) return false;
  // `/wall1` is a section too, of the person with that number.
  return !sections.includes(word.toLowerCase()) && !sections.includes(word.toLowerCase().replace(/\d+$/, ""));
}

/** The window is titled after the open document, whose name is also on a button. */
function isDocumentName(el: HTMLElement): boolean {
  const label = (el.textContent ?? "").trim();
  return label !== "" && document.title.startsWith(label) && /^(?:$|[\s\-–—|])/.test(document.title.slice(label.length));
}

const INLINE = "a, abbr, b, bdi, bdo, code, em, font, i, label, mark, s, small, span, strong, sub, sup, u";

/** The nearest block around each run of text, whichever elements an author's editor used for it. */
function paragraphsIn(article: HTMLElement): HTMLElement[] {
  const found = new Set<HTMLElement>();
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue?.trim() || node.parentElement?.closest(NOT_TEXT)) continue;
    const block = node.parentElement?.closest<HTMLElement>(`:not(${INLINE})`);
    if (block && article.contains(block)) found.add(block);
  }
  return [...found];
}

/** For each of these blocks, the others that are in it. */
function partsOf(blocks: readonly HTMLElement[]): Map<Node, Set<Node>> {
  const parts = new Map<Node, Set<Node>>(blocks.map((block) => [block, new Set()]));
  for (const block of blocks) for (let at = block.parentNode; at; at = at.parentNode) parts.get(at)?.add(block);
  return parts;
}

/** Open shadow roots of the named hosts, and documents of same-origin frames, at any depth. */
function innerRoots(root: ParentNode, shadowHosts: string | undefined): (ShadowRoot | Document)[] {
  const roots = [
    ...(shadowHosts ? [...root.querySelectorAll(shadowHosts)].map(({ shadowRoot }) => shadowRoot) : []),
    // Null for a frame from another origin, which the page itself could not read either.
    ...[...root.querySelectorAll("iframe")].map(({ contentDocument }) => contentDocument),
  ].filter((inner) => inner !== null);
  return roots.flatMap((inner) => [inner, ...innerRoots(inner, shadowHosts)]);
}
