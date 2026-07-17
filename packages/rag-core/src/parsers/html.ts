/**
 * HTML parser for URL ingestion.
 *
 * Extracts readable plain text from a fetched HTML page, dropping
 * non-content elements (scripts, styles, nav/footer chrome).
 */
import { parse } from 'node-html-parser';

const NON_CONTENT_SELECTOR = 'script, style, noscript, nav, footer, header, svg, iframe';

/**
 * Extracts plain text from an HTML document.
 *
 * @param html - Raw HTML string (e.g. from `fetch(url)`).
 * @returns Cleaned plain text suitable for chunking.
 */
export function extractHtmlText(html: string): string {
  const root = parse(html);
  root.querySelectorAll(NON_CONTENT_SELECTOR).forEach((el) => el.remove());

  const text = root.textContent ?? '';
  return normalizeWhitespace(text);
}

/**
 * Extracts the `<title>` of an HTML document, if present.
 *
 * @param html - Raw HTML string.
 * @returns The trimmed title text, or undefined if absent/empty.
 */
export function extractHtmlTitle(html: string): string | undefined {
  const root = parse(html);
  const title = root.querySelector('title')?.text.trim();
  return title && title.length > 0 ? title : undefined;
}

function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
