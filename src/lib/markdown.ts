/**
 * Renders an author's `description` from their info.yaml, which the spec defines as
 * Markdown (info.yaml v1 §2.2). Hand-written descriptions here stay plain text
 * (Prose.astro); only text that came from an author's file goes through this.
 *
 * It is someone else's text on our page, so:
 * - raw HTML is escaped, never passed through (`html: false`);
 * - links keep markdown-it's own URL check, which drops `javascript:`, `vbscript:`,
 *   `file:` and most `data:` URLs, and get `rel="nofollow ugc noopener"`;
 * - images become links to the image, so a description can't embed unchecked media;
 * - headings move down two levels, under the page's own "Description" h2.
 *
 * Hard-wrapped lines inside a paragraph are soft breaks in Markdown, so they join up.
 */
import MarkdownIt from 'markdown-it';

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
const REL = 'nofollow ugc noopener';

// An image becomes a link to it, labelled with its alt text.
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const src = String(token.attrGet('src') ?? '');
  const label = self.renderInlineAsText(token.children ?? [], options, env) || src;
  return `<a href="${md.utils.escapeHtml(src)}" rel="${REL}">${md.utils.escapeHtml(label)}</a>`;
};

md.core.ruler.push('demote_headings', (state) => {
  for (const token of state.tokens) {
    if (token.type === 'heading_open' || token.type === 'heading_close') {
      token.tag = `h${Math.min(6, Number(token.tag.slice(1)) + 2)}`;
    }
  }
});

md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  tokens[idx].attrSet('rel', REL);
  return self.renderToken(tokens, idx, options);
};

export function renderAuthorMarkdown(text: string): string {
  return md.render(text);
}
