import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.setOptions({ gfm: true, breaks: true });

// DOMPurify needs a real DOM `window` to operate — it self-initializes from
// the browser global, but Astro also imports this module at build time to
// prerender the page (no window there), so guard it or the build crashes.
const purifier = typeof window !== 'undefined' ? DOMPurify : null;

purifier?.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

/**
 * Renders the assistant's markdown answer to sanitized HTML, safe to pass to
 * dangerouslySetInnerHTML. User/error messages are shown as plain text and
 * never go through this — only trusted, LLM-generated content is parsed here.
 */
export function renderMarkdown(text: string): string {
  const html = marked.parse(text, { async: false }) as string;
  return purifier ? purifier.sanitize(html) : html;
}
