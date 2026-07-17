/**
 * Parses the docId out of a presigned-upload S3 key ("uploads/{docId}/{filename}").
 * Returns undefined for keys outside that convention (e.g. a manual upload to
 * the bucket root) — those documents are indexed without a tracked status row.
 *
 * @param key - The S3 object key.
 */
export function parseDocIdFromKey(key: string): string | undefined {
  const match = key.match(/^uploads\/([^/]+)\//);
  return match?.[1];
}
