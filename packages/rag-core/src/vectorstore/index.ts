import { OpenSearchVectorStore, OpenSearchVectorStoreOptions } from './opensearch';
import type { VectorStore } from './types';

export * from './types';
export { OpenSearchVectorStore } from './opensearch';

export interface CreateVectorStoreOptions {
  endpoint: string;
  indexName: string;
}

/**
 * Creates the configured VectorStore implementation.
 *
 * Backend is selected via the VECTOR_STORE env var (defaults to "opensearch").
 * Add a case here (e.g. "pgvector") when a new backend is implemented —
 * ingest/query/MCP code depends only on the VectorStore interface, so no
 * other code needs to change.
 */
export function createVectorStore(options: CreateVectorStoreOptions): VectorStore {
  const backend = process.env.VECTOR_STORE ?? 'opensearch';

  switch (backend) {
    case 'opensearch':
      return new OpenSearchVectorStore(options as OpenSearchVectorStoreOptions);
    default:
      throw new Error(`Unknown VECTOR_STORE backend: "${backend}"`);
  }
}
