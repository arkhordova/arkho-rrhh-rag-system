/**
 * OpenSearch Serverless implementation of the VectorStore abstraction.
 *
 * Uses AWS SigV4 signing via @opensearch-project/opensearch and
 * @aws-sdk/credential-provider-node for authentication with AOSS.
 */
import { Client } from '@opensearch-project/opensearch';
import { AwsSigv4Signer } from '@opensearch-project/opensearch/aws';
import { defaultProvider } from '@aws-sdk/credential-provider-node';
import type { VectorStore, VectorRecord, SearchHit } from './types';

/** knn_vector dimensionality for amazon.titan-embed-text-v2:0. */
const VECTOR_DIMENSIONS = 1024;

export interface OpenSearchVectorStoreOptions {
  /** The AOSS collection endpoint (https://...). */
  endpoint: string;
  /** Name of the index to read/write. */
  indexName: string;
  /** AWS region for SigV4 signing. Defaults to $AWS_REGION or us-east-1. */
  region?: string;
}

/**
 * VectorStore backed by an Amazon OpenSearch Serverless (AOSS) collection.
 *
 * Index mapping:
 * - vector:      knn_vector, 1024 dimensions, faiss HNSW, cosine similarity
 * - text:        full-text searchable
 * - source:      keyword (exact match for filtering/deletion)
 * - chunk_index: integer
 * - page:        integer
 */
export class OpenSearchVectorStore implements VectorStore {
  private readonly client: Client;
  private readonly indexName: string;

  constructor(options: OpenSearchVectorStoreOptions) {
    this.indexName = options.indexName;
    this.client = new Client({
      ...AwsSigv4Signer({
        region: options.region ?? process.env.AWS_REGION ?? 'us-east-1',
        service: 'aoss',
        getCredentials: () => {
          const credentialsProvider = defaultProvider();
          return credentialsProvider();
        },
      }),
      node: options.endpoint,
      ssl: {
        rejectUnauthorized: true,
      },
    });
  }

  async ensureIndex(): Promise<void> {
    try {
      await this.client.indices.create({
        index: this.indexName,
        body: {
          settings: {
            'index.knn': true,
          },
          mappings: {
            properties: {
              vector: {
                type: 'knn_vector',
                dimension: VECTOR_DIMENSIONS,
                method: {
                  name: 'hnsw',
                  engine: 'faiss',
                  space_type: 'cosinesimil',
                  parameters: {
                    m: 16,
                    ef_construction: 512,
                  },
                },
              },
              text: {
                type: 'text',
                analyzer: 'standard',
              },
              source: {
                type: 'keyword',
              },
              chunk_index: {
                type: 'integer',
              },
              page: {
                type: 'integer',
              },
            },
          },
        },
      });
    } catch (error: unknown) {
      // 400 means the index already exists — expected on warm starts
      const err = error as { statusCode?: number; body?: { error?: { type?: string } } };
      if (
        err?.statusCode === 400 &&
        err?.body?.error?.type === 'resource_already_exists_exception'
      ) {
        return;
      }
      throw error;
    }
  }

  async index(record: VectorRecord): Promise<void> {
    await this.client.index({
      index: this.indexName,
      body: {
        vector: record.vector,
        text: record.text,
        source: record.source,
        chunk_index: record.chunkIndex,
        ...(record.page !== undefined ? { page: record.page } : {}),
      },
      refresh: false, // Async refresh for throughput; AOSS handles this
    });
  }

  async indexBatch(records: VectorRecord[]): Promise<void> {
    for (const record of records) {
      await this.index(record);
    }
  }

  async search(queryVector: number[], topK: number): Promise<SearchHit[]> {
    let response;
    try {
      response = await this.client.search({
        index: this.indexName,
        body: {
          size: topK,
          query: {
            knn: {
              vector: {
                vector: queryVector,
                k: topK,
              },
            },
          },
          // Only return the fields we need (exclude the large vector field)
          _source: {
            excludes: ['vector'],
          },
        },
      });
    } catch (error: unknown) {
      // The index doesn't exist until the ingest Lambda's ensureIndex() runs
      // on the first successful ingestion. Querying before any document has
      // been indexed must behave like "no results", not a 500 — the chat/MCP
      // handlers already treat an empty hit list as "no tengo información".
      const err = error as { statusCode?: number; body?: { error?: { type?: string } } };
      if (err?.statusCode === 404 && err?.body?.error?.type === 'index_not_found_exception') {
        return [];
      }
      throw error;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const hits = (response.body as any).hits?.hits ?? [];

    return hits.map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (hit: any): SearchHit => ({
        text: hit._source?.text ?? '',
        source: hit._source?.source ?? '',
        chunkIndex: hit._source?.chunk_index ?? 0,
        page: hit._source?.page,
        score: hit._score,
      })
    );
  }

  async deleteBySource(source: string): Promise<number> {
    // OpenSearch Serverless does not support `_delete_by_query` (the request
    // fails with a bare 404 and no body, unlike a real OpenSearch cluster's
    // structured error) — find the matching chunk ids via `_search` and
    // remove them with a `_bulk` delete instead, both of which AOSS supports.
    // A single page comfortably covers any one document's chunk count at
    // this project's scale (ingest already caps out around the ingest
    // Lambda's 5-minute timeout for very large documents).
    const MAX_CHUNKS_PER_SOURCE = 10_000;

    let response;
    try {
      response = await this.client.search({
        index: this.indexName,
        body: {
          size: MAX_CHUNKS_PER_SOURCE,
          query: { term: { source } },
          _source: false,
        },
      });
    } catch (error: unknown) {
      // Nothing to delete if the index doesn't exist yet.
      const err = error as { statusCode?: number; body?: { error?: { type?: string } } };
      if (err?.statusCode === 404 && err?.body?.error?.type === 'index_not_found_exception') {
        return 0;
      }
      throw error;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const hits = (response.body as any).hits?.hits ?? [];
    if (hits.length === 0) return 0;

    await this.client.bulk({
      body: hits.flatMap(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (hit: any) => [{ delete: { _index: this.indexName, _id: hit._id } }]
      ),
      refresh: false,
    });

    return hits.length;
  }
}
