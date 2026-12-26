import type { SiteId } from "../../lib/sites";

/** Marker attribute set on every element this extension has processed. */
export const PROCESSED_ATTR = "data-social-translator";

/** A single control. One holding much text is a card that can be pressed, not a label. */
export const CONTROL = 'button, [role="button"], [role="tab"], [role^="menuitem"], summary';

/** What kind of content a target holds, for skip rules and log output. */
export type TargetKind = "post" | "bio" | "name" | "channel" | "hashtag" | "menu";

export interface Target {
  readonly kind: TargetKind;
  /** Dedupe identity — stable across a translation, unlike `body`. */
  readonly container: HTMLElement;
  /** Subtree whose text nodes get replaced in place. */
  readonly body: HTMLElement;
  /**
   * Whether this target may carry the original/translation toggle.
   *
   * Only the main body of a post qualifies. Profile fields, display names, and
   * article-card titles are inline runs, so a button next to them lands mid-
   * sentence — visible in testing as an icon stuck after "…때문입니다."
   */
  readonly toggleable?: boolean;
  /**
   * Element that scopes the toggle. Every target sharing one gets a SINGLE button
   * that flips all of them together.
   *
   * A Discord bot message is not one target but dozens — an embed title, each
   * field, each component button, all separate leaves — so a per-target button
   * would stack 19 of them on one message, and a button owning only its own leaf
   * would leave the rest of the embed translated. Defaults to the post itself.
   */
  readonly toggleGroup?: HTMLElement;
  /** Element the toggle mounts above. Defaults to `body`. */
  readonly toggleAnchor?: HTMLElement;
  /** Selector for site chrome inside `body` that is not prose. */
  readonly ignore?: string;
  /** The body is an editable document. Honoured by the overlay only. */
  readonly readEditable?: boolean;
  /**
   * The post or document this belongs to. Its texts share an author, so they may share
   * one request to a language model. Defaults to `toggleGroup`, then to the body alone.
   */
  readonly post?: HTMLElement;
}

export interface PlatformAdapter {
  readonly id: SiteId;
  /** `overlay` shows translations in a panel and leaves the page's DOM alone. */
  readonly display?: "overlay";
  /** The newest text is at the bottom, and has to stay in sight when text above it grows. */
  readonly isChat?: boolean;
  matches(url: URL): boolean;
  /**
   * The element to observe for new content. Narrower than document.body when
   * possible, but must tolerate the SPA replacing it — callers re-resolve it.
   */
  observeRoot(): HTMLElement | null;
  findTargets(root: ParentNode): Target[];
  /** Its sidebar lists conversations or documents, so only real controls there are labels. */
  readonly privateSidebar?: boolean;
  /** Parts of the site that describe the user or hold a document, where not even labels are read. */
  isPrivate?(el: HTMLElement): boolean;
  /** Words with this shape stay as they are, and are not sent. Global. */
  readonly verbatim?: RegExp;
  /** Whether a text is about a person, on a site whose screens about the user are translated. Replaces the general rules for those. */
  isPersonal?(node: Text): boolean;
  /** Controls that make the page read its own texts, for a quote or an order. `*` counts sending a form as well. */
  readonly quoteControls?: string;
  /** Whether a link leads to a person, where the site's addresses do not say so by themselves. */
  isProfileLink?(link: HTMLElement, path: string): boolean;
  /** Shadow roots and frames holding content, which the page's own observers do not cover. */
  innerRoots?(): (ShadowRoot | Document)[];
}

/** Returns the first selector that matches anything, for resilient targeting. */
export function queryFirstMatching(root: ParentNode, selectors: readonly string[]): HTMLElement[] {
  for (const selector of selectors) {
    const found = root.querySelectorAll<HTMLElement>(selector);
    if (found.length > 0) return [...found];
  }
  return [];
}
