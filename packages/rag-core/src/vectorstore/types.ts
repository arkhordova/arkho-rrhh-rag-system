/**
 * Backend-agnostic vector store abstraction for the RAG pipeline.
 *
 * OpenSearch Serverless is the implementation used today (see opensearch.ts).
 * The interface is deliberately narrow so a future Postgres + pgvector
 * implementation can drop in behind it without touching ingest/query/MCP code:
 * connection lifecycle, query DSL/SQL, and error taxonomy stay inside each
 * implementation and never leak through this surface.
 */

/** A chunk with its embedding, ready to be written to the vector store. */
export interface VectorRecord {
  /** Dense vector embedding for similarity search. */
  vector: number[];
  /** Raw text of the chunk. */
  text: string;
  /** Identifier of the source document (S3 key or URL). */
  source: string;
  /** Zero-based index of this chunk within the document. */
  chunkIndex: number;
  /** Optional page number (1-based), for paginated sources like PDFs. */
  page?: number;
}

/** A chunk returned by a similarity search. */
export interface SearchHit {
  /** Raw text of the chunk. */
  text: string;
  /** Identifier of the source document (S3 key or URL). */
  source: string;
  /** Zero-based index of this chunk within the document. */
  chunkIndex: number;
  /** Optional page number (1-based), for paginated sources like PDFs. */
  page?: number;
  /** Relevance score assigned by the store. */
  score?: number;
}

export interface VectorStore {
  /** Creates the underlying index/schema if it does not already exist. Idempotent. */
  ensureIndex(): Promise<void>;
  /** Indexes a single chunk. */
  index(record: VectorRecord): Promise<void>;
  /** Indexes multiple chunks. */
  indexBatch(records: VectorRecord[]): Promise<void>;
  /** Returns the topK most similar chunks to the given query vector. */
  search(queryVector: number[], topK: number): Promise<SearchHit[]>;
  /** Deletes every chunk belonging to `source`. Returns the number of chunks deleted. */
  deleteBySource(source: string): Promise<number>;
}
