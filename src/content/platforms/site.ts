import type { PlatformAdapter, Target, TargetKind } from "./types";

/** One kind of text on a site. */
export interface SiteRule {
  kind: TargetKind;
  selector: string;
}

/** A site described by data: where it lives, which elements hold prose, how to show it. */
export interface SiteSpec {
  id: PlatformAdapter["id"];
  /** Exact hostnames; a leading dot also matches every subdomain. */
  hosts: readonly string[];
  rules: readonly SiteRule[];
  /** Site chrome inside or around a target that must stay as it is. */
  ignore?: string;
  /** Encloses one author's text when it spans several targets, such as an article. */
  post?: string;
  /** Elements whose open shadow roots hold content, outermost first. */
  shadowHosts?: string;
  display?: PlatformAdapter["display"];
  readEditable?: boolean;
  isChat?: boolean;
}

export function defineSite(spec: SiteSpec): PlatformAdapter {
  return {
    id: spec.id,
    ...(spec.display ? { display: spec.display } : {}),
    ...(spec.isChat ? { isChat: true } : {}),

    matches: ({ hostname }) =>
      spec.hosts.some((host) => (host.startsWith(".") ? hostname.endsWith(host) : hostname === host)),

    observeRoot: () => document.body,

    innerRoots: () => innerRoots(document, spec.shadowHosts),

    findTargets(root) {
      const targets: Target[] = [];
      const scopes: ParentNode[] = [root, ...innerRoots(document, spec.shadowHosts)];
      for (const { kind, selector } of spec.rules) {
        for (const scope of scopes) {
          for (const el of scope.querySelectorAll<HTMLElement>(selector)) {
            if (spec.ignore && el.closest(spec.ignore)) continue;
            const post = spec.post ? el.closest<HTMLElement>(spec.post) : null;
            targets.push({
              kind,
              container: el,
              body: el,
              // No button inside these pages: the layer's own switches the whole page.
              toggleable: false,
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

/** Open shadow roots of the named hosts, and documents of same-origin frames, at any depth. */
function innerRoots(root: ParentNode, shadowHosts: string | undefined): (ShadowRoot | Document)[] {
  const roots = [
    ...(shadowHosts ? [...root.querySelectorAll(shadowHosts)].map(({ shadowRoot }) => shadowRoot) : []),
    // Null for a frame from another origin, which the page itself could not read either.
    ...[...root.querySelectorAll("iframe")].map(({ contentDocument }) => contentDocument),
  ].filter((inner) => inner !== null);
  return roots.flatMap((inner) => [inner, ...innerRoots(inner, shadowHosts)]);
}
