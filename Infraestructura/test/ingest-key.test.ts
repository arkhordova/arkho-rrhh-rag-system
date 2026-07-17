import { parseDocIdFromKey } from '../lambdas/ingest/keys';

describe('parseDocIdFromKey', () => {
  it('extracts the docId from a presigned-upload key', () => {
    const key = 'uploads/8f14e45f-ceea-467e-9b41-1234567890ab/manual.pdf';
    expect(parseDocIdFromKey(key)).toBe('8f14e45f-ceea-467e-9b41-1234567890ab');
  });

  it('returns undefined for a manual root upload without a docId prefix', () => {
    expect(parseDocIdFromKey('manual.pdf')).toBeUndefined();
    expect(parseDocIdFromKey('docs/manual.pdf')).toBeUndefined();
  });

  it('returns undefined for a malformed uploads/ key with no filename segment', () => {
    expect(parseDocIdFromKey('uploads/only-docid')).toBeUndefined();
  });
});
