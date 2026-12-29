import type { SiteId } from "../../lib/sites";
import type { Region } from "../screens";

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
  /** A label or short text that is read and marked like a menu's, whatever its kind. */
  readonly label?: boolean;
  /** Parts of `body` that are left to targets of their own. */
  readonly without?: ReadonlySet<Node>;
  /** Where personal values may stand in it, see `screens.ts`. */
  readonly region?: Region;
  /** The body is part of a document that may be editable. Only the overlay reads it while it is. */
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
  /** Letters are private: only what is on screen is sent, and a frame is taken to hold one. */
  readonly isMail?: boolean;
  /** It shows documents that may be private or turn into an editor: only what is on screen is sent. */
  readonly isDocument?: boolean;
  matches(url: URL): boolean;
  /**
   * The element to observe for new content. Narrower than document.body when
   * possible, but must tolerate the SPA replacing it — callers re-resolve it.
   */
  observeRoot(): HTMLElement | null;
  findTargets(root: ParentNode): Target[];
  /** Its sidebar lists conversations or documents, so only real controls there are labels. */
  readonly privateSidebar?: boolean;
  /** Names of people and conversations, and documents themselves, where not even labels are read. */
  isPrivate?(el: HTMLElement): boolean;
  /** Words with this shape stay as they are, and are not sent. Global. */
  verbatim?(): RegExp;
  /** Pages about the user, on host and path, where the general rule does not fit. */
  readonly accountPages?: RegExp;
  readonly accountTitles?: RegExp;
  /** Boxes about the user inside other pages. */
  readonly accountBoxes?: string;
  /** Personal values are looked for on every page, not only on those about the user. */
  readonly watchesValues?: boolean;
  /** The rules for posts do not fit the pages about the user, so everything there is read anew. */
  readonly rulesEndAtAccount?: boolean;
  /** Whether a path is somebody's page, where the general rule does not tell. */
  hasProfileAt?(path: string): boolean;
  /** Controls that make the page read its own texts, for a quote or an order. `*` counts sending a form as well. */
  readonly quoteControls?: string;
  /** Whether a link leads to a person, where the site's addresses do not say so by themselves. */
  isProfileLink?(link: HTMLElement, path: string): boolean;
  /**
   * For a page that undoes changes to its text: the attribute that exempts an element from that,
   * or `false` while a change would be taken for the user's own.
   */
  exemption?(body: HTMLElement): string | false | undefined;
  /** What such a page has on its root while it undoes nothing, which is how an exemption is taken off again. */
  readonly guardPause?: { readonly root: string; readonly attribute: string };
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
