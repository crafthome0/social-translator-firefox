import type { PlatformAdapter, Target, TargetKind } from "./types";

/** One kind of text on a site. */
export interface SiteRule {
  kind: TargetKind;
  selector: string;
  /** Gives the text an original/translation button. Main post bodies only. */
  toggle?: boolean;
}

/** A site described by data: where it lives, which elements hold prose, how to show it. */
export interface SiteSpec {
  id: PlatformAdapter["id"];
  /** Exact hostnames; a leading dot also matches every subdomain. */
  hosts: readonly string[];
  rules: readonly SiteRule[];
  /** Site chrome inside or around a target that must stay as it is. */
  ignore?: string;
  /** Elements whose open shadow roots hold content, outermost first. */
  shadowHosts?: string;
  display?: PlatformAdapter["display"];
  readEditable?: boolean;
}

export function defineSite(spec: SiteSpec): PlatformAdapter {
  return {
    id: spec.id,
    ...(spec.display ? { display: spec.display } : {}),

    matches: ({ hostname }) =>
      spec.hosts.some((host) => (host.startsWith(".") ? hostname.endsWith(host) : hostname === host)),

    observeRoot: () => document.body,

    findTargets(root) {
      const targets: Target[] = [];
      const claimed = new Set<Node>();
      const scopes = [root, ...(spec.shadowHosts ? shadowRoots(root, spec.shadowHosts) : [])];
      for (const { kind, selector, toggle } of spec.rules) {
        for (const scope of scopes) {
          for (const el of scope.querySelectorAll<HTMLElement>(selector)) {
            if (spec.ignore && el.closest(spec.ignore)) continue;
            // Desktop pages ship hidden mobile copies; translating those is wasted requests.
            if (!el.checkVisibility() || overlaps(el, claimed)) continue;
            claimed.add(el);
            targets.push({
              kind,
              container: el,
              body: el,
              toggleable: toggle === true,
              ...(spec.ignore ? { ignore: spec.ignore } : {}),
              ...(spec.readEditable ? { readEditable: true } : {}),
            });
          }
        }
      }
      return targets;
    },
  };
}

/** Two targets sharing a text node would translate each other's output. */
function overlaps(el: HTMLElement, claimed: ReadonlySet<Node>): boolean {
  for (let node: Node | null = el; node; node = node.parentNode) if (claimed.has(node)) return true;
  return [...el.querySelectorAll("*")].some((child) => claimed.has(child));
}

function shadowRoots(root: ParentNode, hosts: string): ShadowRoot[] {
  return [...root.querySelectorAll(hosts)].flatMap(({ shadowRoot }) =>
    shadowRoot ? [shadowRoot, ...shadowRoots(shadowRoot, hosts)] : [],
  );
}
