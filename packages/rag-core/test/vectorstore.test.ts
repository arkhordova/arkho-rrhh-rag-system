/**
 * Contract tests for OpenSearchVectorStore.
 *
 * Mocks the underlying @opensearch-project/opensearch client so these run
 * without a real AOSS collection, while verifying the VectorStore contract:
 * idempotent ensureIndex, field mapping on index/search, and deleteBySource.
 */
const mockIndicesCreate = jest.fn();
const mockIndex = jest.fn();
const mockSearch = jest.fn();
const mockBulk = jest.fn();

jest.mock('@opensearch-project/opensearch', () => ({
  Client: jest.fn().mockImplementation(() => ({
    indices: { create: mockIndicesCreate },
    index: mockIndex,
    search: mockSearch,
    bulk: mockBulk,
  })),
}));

jest.mock('@opensearch-project/opensearch/aws', () => ({
  AwsSigv4Signer: jest.fn(() => ({})),
}));

jest.mock('@aws-sdk/credential-provider-node', () => ({
  defaultProvider: jest.fn(() => async () => ({})),
}));

import { OpenSearchVectorStore } from '../src/vectorstore/opensearch';

function makeStore(): OpenSearchVectorStore {
  return new OpenSearchVectorStore({
    endpoint: 'https://example.aoss.amazonaws.com',
    indexName: 'talentohumano-docs',
  });
}

describe('OpenSearchVectorStore', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('ensureIndex swallows resource_already_exists_exception', async () => {
    mockIndicesCreate.mockRejectedValueOnce({
      statusCode: 400,
      body: { error: { type: 'resource_already_exists_exception' } },
    });

    await expect(makeStore().ensureIndex()).resolves.toBeUndefined();
  });

  it('ensureIndex rethrows unexpected errors', async () => {
    mockIndicesCreate.mockRejectedValueOnce(new Error('network error'));

    await expect(makeStore().ensureIndex()).rejects.toThrow('network error');
  });

  it('index maps chunkIndex to chunk_index in the document body', async () => {
    mockIndex.mockResolvedValueOnce({});

    await makeStore().index({
      vector: [0.1, 0.2],
      text: 'hola',
      source: 'manual.pdf',
      chunkIndex: 3,
      page: 2,
    });

    expect(mockIndex).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'talentohumano-docs',
        body: expect.objectContaining({ chunk_index: 3, page: 2, source: 'manual.pdf' }),
      })
    );
  });

  it('search maps chunk_index back to chunkIndex on each hit', async () => {
    mockSearch.mockResolvedValueOnce({
      body: {
        hits: {
          hits: [
            { _source: { text: 'a', source: 's1', chunk_index: 1 }, _score: 0.9 },
          ],
        },
      },
    });

    const hits = await makeStore().search([0.1, 0.2], 5);

    expect(hits).toEqual([{ text: 'a', source: 's1', chunkIndex: 1, page: undefined, score: 0.9 }]);
  });

  it('deleteBySource searches by source term, bulk-deletes the matching ids, and returns the count', async () => {
    mockSearch.mockResolvedValueOnce({
      body: { hits: { hits: [{ _id: 'a1' }, { _id: 'a2' }] } },
    });
    mockBulk.mockResolvedValueOnce({ body: { errors: false, items: [] } });

    const deleted = await makeStore().deleteBySource('manual.pdf');

    expect(deleted).toBe(2);
    expect(mockSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'talentohumano-docs',
        body: expect.objectContaining({ query: { term: { source: 'manual.pdf' } } }),
      })
    );
    expect(mockBulk).toHaveBeenCalledWith(
      expect.objectContaining({
        body: [
          { delete: { _index: 'talentohumano-docs', _id: 'a1' } },
          { delete: { _index: 'talentohumano-docs', _id: 'a2' } },
        ],
      })
    );
  });

  it('deleteBySource returns 0 without calling bulk when there are no matches', async () => {
    mockSearch.mockResolvedValueOnce({ body: { hits: { hits: [] } } });

    const deleted = await makeStore().deleteBySource('manual.pdf');

    expect(deleted).toBe(0);
    expect(mockBulk).not.toHaveBeenCalled();
  });

  it('deleteBySource returns 0 when the index does not exist yet', async () => {
    mockSearch.mockRejectedValueOnce({
      statusCode: 404,
      body: { error: { type: 'index_not_found_exception' } },
    });

    const deleted = await makeStore().deleteBySource('manual.pdf');

    expect(deleted).toBe(0);
    expect(mockBulk).not.toHaveBeenCalled();
  });
});
