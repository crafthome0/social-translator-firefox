import type { SiteSpec } from "./site";

/**
 * What is particular to GitHub: most of what it shows is code or the name of something in
 * it, and those have to stay as they are.
 */

/** Code, diffs, and names of files, branches, commits, topics, languages, places, people and repositories. */
const VERBATIM_ELEMENTS = [
  "pre, code, tt, kbd, samp, .highlight, .text-mono:not(:has(> div))",
  ".blob-code, .blob-num, .blob-wrapper, [class*='react-code'], .react-file-line, [class*='diff-text'], [class*='diff-line'], [data-line-number]",
  ".react-directory-truncate, .file-info, .js-file-filter-form, [class*='fileName' i], [class*='TreeView'], [data-testid^='breadcrumbs'], [class*='contextCrumb']",
  ".commit-ref, .branch-name, .commit-link, .commit-tease-sha, [class*='BranchName'], [class*='RefSelector']",
  ".topic-tag, [class*='TopicTag'], [class*='topicLabel'], [class*='languageLink'], [itemprop='programmingLanguage'], [aria-label$=' language'], [href*='language%3A' i], [href*='language:' i], [href*='?l='], [href*='&l=']",
  ".issue-link, .user-mention, .team-mention, [data-hovercard-type='user'], [data-hovercard-type='organization']",
  // Who reacted, and where somebody is.
  "[class*='ReactionPopover'], tool-tip, [itemprop='location'], [itemprop='homeLocation']",
].join(", ");

/** The same inside a sentence, told by its shape. A bare `word/word` is only a path when it stands alone. */
const VERBATIM_TEXT = new RegExp(
  [
    String.raw`^\s*(?:\.\w+|[\w-]+:[\w.-]+|[\w.@-]+(?:\s*\/\s*[\w.@-]+)+|[\w.@-]+\s*\/)\s*$`,
    // A file, with or without its folders.
    String.raw`(?<![\w/.@-])(?:[\w.@-]+\/)*[\w.@-]*\w\.[a-z][a-z\d]{0,5}(?![\w/-])`,
    String.raw`(?<![\w/.@-])(?:[\w.@-]+\/){2,}[\w.@-]*\w`,
    String.raw`(?<![\w/.@-])(?=[\w.@/-]*[-_.\d@]\w)[\w.@-]+\/[\w.@-]*\w`,
    // A commit.
    String.raw`\b(?=[a-f]*\d)(?=\d*[a-f])[\da-f]{7,40}\b`,
  ].join("|"),
  "g",
);

const SECTIONS = new Set(
  ("about account apps blog collections contact copilot customer-stories dashboard discussions enterprise events explore features issues join login logout " +
    "marketplace mcp mobile new notifications orgs partners password_reset premium-support pricing pulls readme resources search security settings signup site " +
    "solutions sponsors stars team topics trending why-github").split(" "),
);

/** Links to a person, a repository, or a file, branch or commit in one are named after it. */
function isNameLink(link: HTMLElement, path: string): boolean {
  // Another site, or another part of the same page.
  if (/^https?:\/\/(?!github\.com\/)|^#|[?&]tab=/i.test(link.getAttribute("href") ?? "")) return false;
  // Tabs lead to a repository or a person too, but say what they show.
  if (link.closest('[class*="UnderlineItem"], [class*="UnderlineNav"], [class*="TabNav"], .tabnav-tab')) return false;
  const [owner, , kind, name] = path.split("/").filter(Boolean);
  if (!owner || SECTIONS.has(owner.toLowerCase())) return false;
  return !kind || (!!name && /^(?:blob|tree|raw|blame|edit|commit|compare|releases)$/.test(kind));
}

export const GITHUB = {
  rules: [
    // Seen: titles of issues, pull requests and discussions, on their own pages and in lists.
    { kind: "post", selector: ".markdown-title, .js-issue-title, [class*='markdownTitle__'], [data-testid$='listitem-title-link']" },
    // Seen: descriptions, comments, release notes and read-me files.
    { kind: "post", selector: ".markdown-body", paragraphs: true },
    // Seen: what a repository says about itself, on its page, in lists and in search results.
    { kind: "post", selector: "p[class*='description__'], article.Box-row > p, .pinned-item-desc, [itemprop='description'], [class*='Result__'] [class*='Content__'] .search-match" },
    // Seen: messages of commits.
    { kind: "post", selector: "a.color-fg-default[href*='/commit/'], .react-directory-commit-message > a, [data-testid='latest-commit-html'] > a, [class*='commitMessageContainer'] span > div" },
    { kind: "bio", selector: ".user-profile-bio" },
    { kind: "name", selector: ".vcard-fullname" },
    { kind: "hashtag", selector: ".IssueLabel, [class*='prc-Token-Token']" },
  ],
  ignore: VERBATIM_ELEMENTS,
  privateLists: VERBATIM_ELEMENTS,
  post: ".markdown-body",
  verbatim: () => VERBATIM_TEXT,
  isProfileLink: isNameLink,
  // "Quote reply" takes the words of the comment on screen.
  quoteControls: '.js-comment-quote-reply, [role="menuitem"]',
  accountPages: /^[^/]+\/(?:login|logout|sessions?|join|signup|password_reset|settings|account|organizations|codespaces)(?:\/|$)|\/settings(?:\/|$)/,
} satisfies Partial<SiteSpec>;
