/**
 * Unit tests for buildSourceUrl.
 *
 * Verifies the source→link resolution shared by the query and MCP Lambdas:
 * - PDF upload keys map to the download endpoint (with an optional #page).
 * - http(s) sources are returned unchanged (they are the original file).
 * - Anything else (manual uploads outside "uploads/{docId}/") yields undefined.
 */
import { buildSourceUrl } from '../src/documents/links';

const BASE = 'https://api.example.com';

describe('buildSourceUrl', () => {
  it('maps an uploads/{docId}/ PDF key to the download endpoint', () => {
    const url = buildSourceUrl('uploads/abc-123/reglamento.pdf', BASE);
    expect(url).toBe('https://api.example.com/documents/abc-123/download');
  });

  it('appends #page=N when a page is provided', () => {
    const url = buildSourceUrl('uploads/abc-123/reglamento.pdf', BASE, 3);
    expect(url).toBe('https://api.example.com/documents/abc-123/download#page=3');
  });

  it('trims a trailing slash from the base URL', () => {
    const url = buildSourceUrl('uploads/abc-123/reglamento.pdf', `${BASE}/`);
    expect(url).toBe('https://api.example.com/documents/abc-123/download');
  });

  it('returns an http(s) source unchanged', () => {
    const source = 'https://intranet.arkho.io/politicas';
    expect(buildSourceUrl(source, BASE)).toBe(source);
    expect(buildSourceUrl(source, BASE, 2)).toBe(source);
  });

  it('returns undefined for keys outside the uploads convention', () => {
    expect(buildSourceUrl('manual-upload.pdf', BASE)).toBeUndefined();
    expect(buildSourceUrl('folder/file.md', BASE)).toBeUndefined();
  });
});
