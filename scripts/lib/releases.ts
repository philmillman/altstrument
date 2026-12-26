/**
 * How a firmware entry's versions[] relate to its GitHub repo's releases and tags.
 * Shared by the /discover release sweep (.claude/skills/discover/candidates.ts),
 * which reports newer releases, and scripts/releases/sync.ts, which adds them to
 * the entries a pull request changes.
 */

export interface VersionRow {
  version: string;
  date?: string;
  url?: string;
}

/** `main @ 1a2b3c4` style versions, which track the latest commit of a branch. */
export const COMMIT_VERSION = /^(\S+) @ ([0-9a-f]{7,40})$/i;

/** owner, repo, and for `/tree/<branch>/<path>` sources the branch and path. */
export const GITHUB_SOURCE = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^/\s]+)(?:\/(\S+?))?)?\/?$/;

/** Repos whose releases cover many unrelated entries (PortMaster-New ships every port at once). */
export const SWEEP_SKIP_REPOS = new Set(['portsmaster/portmaster-new']);

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const isoDay = (d: Date | string) => (typeof d === 'string' ? d : d.toISOString()).slice(0, 10);

/** `smk-pad-lights-953` → "smk", `kit v0.5.0` → "kit"; plain versions such as `v1.2` have none. */
export function versionPrefix(v: string): string | undefined {
  if (/^v?\d/i.test(v)) return undefined;
  return /^([a-z][a-z0-9]*)[-_ ]/i.exec(v)?.[1].toLowerCase();
}

/** True when the tag, with or without its leading v, already appears in the file as a whole version. */
export function mentions(text: string, tag: string): boolean {
  const forms = new Set([tag.toLowerCase(), tag.toLowerCase().replace(/^v(?=\d)/, '')]);
  return [...forms].some((f) => new RegExp(`(?<![\\w.-])${escapeRe(f)}(?![\\w-]|\\.\\d)`).test(text));
}

/** True when a row of versions[] is this tag: by its version string, or by a URL that ends in the tag. */
export function listed(versions: VersionRow[], tag: string): boolean {
  const bare = (v: string) => v.toLowerCase().replace(/^v(?=\d)/, '');
  const inUrl = (url: string) => {
    let path = url;
    try {
      path = decodeURIComponent(url);
    } catch {
      // Keep the raw URL.
    }
    return path.endsWith(`/tag/${tag}`) || path.endsWith(`/tree/${tag}`);
  };
  return versions.some((v) => bare(v.version) === bare(tag) || (v.url !== undefined && inUrl(v.url)));
}

/**
 * True when the entry's `skip_releases` names this tag, with or without its leading v:
 * a release left out on purpose, so neither the sweep nor the sync offers it again.
 */
export function skippedOnPurpose(skip: string[], tag: string): boolean {
  const bare = (v: string) => v.toLowerCase().replace(/^v(?=\d)/, '');
  return skip.some((s) => bare(s) === bare(tag));
}

/** The tag a row's release or tree URL points at, decoded; undefined for other URLs. Release tags may hold a slash (`kit/v1.2`). */
export function tagInUrl(url?: string): string | undefined {
  const raw = (/\/releases\/tag\/([^?#]+?)\/?$/.exec(url ?? '') ?? /\/(?:tag|tree)\/([^/?#]+)\/?$/.exec(url ?? ''))?.[1];
  if (raw === undefined) return undefined;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Tag words that describe a build, not a component. */
const BUILD_WORDS = new Set(['vst', 'release', 'alpha', 'beta', 'rc']);

/**
 * The part of a tag that names a component, digits included: "king-ex65" for `king-ex65-v1.0.0`,
 * "kit" for `kit/v1.2`, "" for `v1.2` and `v0.46-smk37`. The version starts at the first part with a
 * v or a dot (`v1`, `1.2`, `r0.1`), or else at the first number (`rainbow-16`, `builds-20261218-76`).
 * Words for the build or its stage name no component: `kit-vst-v1.2` and `kit-beta-2` are both "kit".
 * Undefined when the tag has no version part.
 */
export function componentPrefix(tag: string): string | undefined {
  const parts = tag.toLowerCase().split(/[-_/ ]+/);
  let at = parts.findIndex((p) => /^(?:v\d|[a-z]{0,2}\d+\.\d)/.test(p));
  if (at < 0) at = parts.findIndex((p) => /^\d+$/.test(p));
  return at < 0 ? undefined : parts.slice(0, at).filter((p) => !BUILD_WORDS.has(p)).join('-');
}

/**
 * Tells an entry's own tags from those of other components in the same repo. Once the entry's
 * rows link tags with a component prefix, only tags with one of its prefixes count. The words
 * of the tag (letters other than a lone v) must also match a listed tag's, or all appear in the
 * repo's and the entry's name.
 */
export function ownTags(versions: VersionRow[], repoName: string, entryName: string): (tag: string) => boolean {
  const words = (tag: string) => [...new Set(tag.toLowerCase().match(/[a-z]+/g) ?? [])].filter((w) => w !== 'v').sort();
  const tags = versions.map((v) => tagInUrl(v.url) ?? v.version);
  const known = new Set(tags.map((t) => words(t).join(' ')));
  const prefixes = new Set(tags.map(componentPrefix).filter((p): p is string => p !== undefined));
  const prefixed = [...prefixes].some((p) => p !== '');
  const names = `${repoName} ${entryName}`.toLowerCase().replace(/[^a-z0-9]/g, '');
  return (tag) => {
    const prefix = componentPrefix(tag);
    if (prefixed && prefix !== undefined && !prefixes.has(prefix)) return false;
    const w = words(tag);
    return known.has(w.join(' ')) || (w.length > 0 && w.every((x) => names.includes(x)));
  };
}

/**
 * How one row writes its tag as a version, or undefined when the two don't relate simply:
 *   - a prefix left off: `0.9.77` for tag `loaf-v0.9.77`, `1.1.1` for `v1.1.1`;
 *   - other separators: `build 851` for tag `build-851`.
 */
function spellingRule(tag: string, version: string): ((tag: string) => string) | undefined {
  if (tag.length > version.length && tag.toLowerCase().endsWith(version.toLowerCase())) {
    const prefix = tag.slice(0, tag.length - version.length);
    // The prefix must end where the version really starts: not inside a number (`v0.` + `1`) or a word.
    const insideNumber = /[\d.]$/.test(prefix);
    const insideWord = /[a-z]$/i.test(prefix) && /^[a-z]/i.test(version);
    if (insideNumber || insideWord) return undefined;
    const numeric = /^\d/.test(version);
    return (t) => {
      if (!t.toLowerCase().startsWith(prefix.toLowerCase())) return t;
      const rest = t.slice(prefix.length);
      return rest && (!numeric || /^\d/.test(rest)) ? rest : t;
    };
  }
  if (tag.length === version.length) {
    const swaps = new Map<string, string>();
    for (let i = 0; i < tag.length; i++) {
      const [a, b] = [tag[i], version[i]];
      if (a === b) continue;
      if (!/[-_ ]/.test(a) || !/[-_ ]/.test(b) || (swaps.has(a) && swaps.get(a) !== b)) return undefined;
      swaps.set(a, b);
    }
    if (swaps.size) return (t) => t.replace(/[-_ ]/g, (c) => swaps.get(c) ?? c);
  }
  return undefined;
}

/**
 * Spells a new tag the way the entry's rows spell theirs. The newest row whose URL names
 * its tag decides: written as tagged, it keeps tags as they are; otherwise its rule (see
 * spellingRule) applies to every new tag it fits. Rows that show no simple rule, such as a
 * hand-picked `1.9` for tag `V1.90.0`, are passed over for the next one down.
 */
export function versionSpelling(versions: VersionRow[]): (tag: string) => string {
  for (const v of versions) {
    const tag = tagInUrl(v.url);
    if (tag === undefined) continue;
    if (tag === v.version) break;
    const rule = spellingRule(tag, v.version);
    if (rule) return rule;
  }
  return (tag) => tag;
}
