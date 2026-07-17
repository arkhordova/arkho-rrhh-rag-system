/**
 * Builds the user-facing link to a chunk's original source, shared by the
 * query Lambda (chat) and the MCP Lambda so both surfaces resolve sources the
 * same way.
 *
 * A chunk's `source` is either an S3 key under the presigned-upload convention
 * ("uploads/{docId}/{filename}", for PDFs) or the original http(s) URL (for
 * documents ingested from a URL). Because the documents bucket is private, a
 * PDF can only be reached through the download endpoint, which mints a fresh
 * presigned GET URL on each click — so we return that stable endpoint URL, not
 * a presigned URL that would expire. URL-type sources already are the original
 * file, so they're returned as-is.
 *
 * Deliberately self-contained (no AWS SDK / lambda imports) so it can be
 * exported from the top-level rag-core entry point without pulling extra
 * dependencies into the query/MCP bundles.
 */

/** Matches the presigned-upload S3 key convention "uploads/{docId}/{...}". */
const UPLOADS_KEY_RE = /^uploads\/([^/]+)\//;

/**
 * Resolves a chunk `source` to a clickable link, or `undefined` when there is
 * no reachable original (e.g. a file uploaded manually to the bucket root,
 * outside the tracked "uploads/{docId}/" convention).
 *
 * @param source           - The chunk's `source` (S3 key or URL).
 * @param downloadsBaseUrl - Base URL of the downloads API (no trailing slash required).
 * @param page             - 1-based page number, appended as `#page=N` for PDFs.
 */
export function buildSourceUrl(
  source: string,
  downloadsBaseUrl: string,
  page?: number
): string | undefined {
  const docId = source.match(UPLOADS_KEY_RE)?.[1];
  if (docId) {
    const base = `${downloadsBaseUrl.replace(/\/$/, '')}/documents/${encodeURIComponent(docId)}/download`;
    return page !== undefined ? `${base}#page=${page}` : base;
  }

  if (/^https?:\/\//i.test(source)) {
    return source;
  }

  return undefined;
}
