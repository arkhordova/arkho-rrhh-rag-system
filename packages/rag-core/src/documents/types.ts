/** Kind of source a document was ingested from. */
export type DocumentType = 'pdf' | 'url';

/** Lifecycle status of a document's ingestion. */
export type DocumentStatus = 'PENDING' | 'INDEXING' | 'INDEXED' | 'FAILED';

/** Metadata row tracked in the talentohumano-documents table. */
export interface DocumentRecord {
  /** Unique identifier assigned when the document is submitted. */
  docId: string;
  /** Identifier used as `source` in the vector store (S3 key or URL). */
  source: string;
  type: DocumentType;
  title?: string;
  status: DocumentStatus;
  /** Number of chunks indexed, once INDEXED. */
  chunkCount?: number;
  /** S3 key of the uploaded file, for type "pdf". */
  s3Key?: string;
  /** Error message, if status is FAILED. */
  error?: string;
  createdAt: string;
  updatedAt: string;
}
