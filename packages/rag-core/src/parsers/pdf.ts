/**
 * PDF parser for the RAG ingestion pipeline.
 *
 * Uses pdf-parse to extract text from PDF buffers, capturing each page's
 * text separately so downstream chunking can attach real page numbers to
 * citations (chunkPages in ../chunker.ts).
 */
import pdfParse from 'pdf-parse';

export interface PdfParseResult {
  /** Cleaned text of each page, in document order (index 0 = page 1). */
  pages: string[];
}

/**
 * Parses a PDF buffer and extracts plain text per page.
 *
 * @param buffer - The raw PDF file buffer read from S3.
 * @returns Object containing the per-page extracted text.
 */
export async function parsePdf(buffer: Buffer): Promise<PdfParseResult> {
  const pages: string[] = [];

  // pdf-parse invokes pagerender once per page, sequentially, before
  // resolving — collecting into `pages` here captures each page's text
  // as a side effect. The concatenated return value that pdf-parse builds
  // from these results (data.text) is not used.
  await pdfParse(buffer, {
    pagerender: (pageData: PdfPageProxy) =>
      renderPage(pageData).then((rawText) => {
        pages.push(cleanPdfText(rawText));
        return rawText;
      }),
  });

  return { pages };
}

interface PdfPageProxy {
  getTextContent: (options: { normalizeWhitespace: boolean }) => Promise<{
    items: Array<{ str: string; hasEOL?: boolean }>;
  }>;
}

/** Renders a single PDF page's text content to a plain string. */
function renderPage(pageData: PdfPageProxy): Promise<string> {
  return pageData.getTextContent({ normalizeWhitespace: true }).then((textContent) => {
    const textItems: string[] = [];
    for (const item of textContent.items) {
      textItems.push(item.str);
      if (item.hasEOL) {
        textItems.push('\n');
      }
    }
    return textItems.join('');
  });
}

/**
 * Cleans up text extracted from a single PDF page:
 * - Normalizes line endings
 * - Removes non-printable characters
 * - Collapses excessive whitespace
 */
function cleanPdfText(text: string): string {
  let cleaned = text;

  // Normalize Windows line endings
  cleaned = cleaned.replace(/\r\n/g, '\n');
  cleaned = cleaned.replace(/\r/g, '\n');

  // Remove null characters and other non-printable characters (except newlines/tabs)
  cleaned = cleaned.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');

  // Collapse runs of spaces/tabs (but not newlines) into a single space
  cleaned = cleaned.replace(/[ \t]+/g, ' ');

  // Collapse more than 2 consecutive newlines into 2
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n');

  // Trim leading/trailing whitespace
  cleaned = cleaned.trim();

  return cleaned;
}
