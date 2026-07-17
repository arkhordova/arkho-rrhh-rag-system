/**
 * Talento Humano Ingest Lambda Handler
 *
 * Dual-mode handler:
 * - S3 ObjectCreated events for .md and .pdf files uploaded (directly, or via
 *   the admin console's presigned PUT under "uploads/{docId}/{filename}").
 * - Async-invoked URL ingestion jobs from the admin Lambda: {kind:'url', docId, url}.
 *
 * For each document:
 *   1. Downloads/fetches the content.
 *   2. Parses it (markdown, PDF, or HTML).
 *   3. Splits into overlapping text chunks (per-page for PDFs).
 *   4. Generates a vector embedding for each chunk via Amazon Bedrock.
 *   5. Indexes the chunk + embedding into the configured vector store.
 * Document status (INDEXING/INDEXED/FAILED) is tracked in DynamoDB when a
 * docId is known (admin-submitted PDFs and all URL jobs).
 */
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { Logger } from '@aws-lambda-powertools/logger';
import type { S3Event, S3EventRecord, Context } from 'aws-lambda';
import { Readable } from 'stream';

import { chunkText, chunkPages, Chunk, embed, createVectorStore } from '@talentohumano/rag-core';
import { parseMarkdown, parsePdf, extractHtmlText } from '@talentohumano/rag-core/src/parsers';
import { DocumentsRepository, DocumentStatus } from '@talentohumano/rag-core/src/documents';
import { parseDocIdFromKey } from './keys';

const logger = new Logger({ serviceName: 'talentohumano-ingest' });
const s3Client = new S3Client({ region: process.env.AWS_REGION ?? 'us-east-1' });

// Environment variables (validated at startup)
const OPENSEARCH_ENDPOINT = requireEnv('OPENSEARCH_ENDPOINT');
const OPENSEARCH_INDEX = process.env.OPENSEARCH_INDEX ?? 'talentohumano-docs';
const CHUNK_SIZE = parseInt(process.env.CHUNK_SIZE ?? '800', 10);
const CHUNK_OVERLAP = parseInt(process.env.CHUNK_OVERLAP ?? '100', 10);
const DOCUMENTS_TABLE_NAME = requireEnv('DOCUMENTS_TABLE_NAME');

// Clients reused across warm invocations
const vectorStore = createVectorStore({
  endpoint: OPENSEARCH_ENDPOINT,
  indexName: OPENSEARCH_INDEX,
});
const documentsRepo = new DocumentsRepository(DOCUMENTS_TABLE_NAME);

// Track whether the index has been created this execution context
let indexEnsured = false;

/** Async job sent by the admin Lambda to ingest a submitted URL. */
export interface UrlIngestJob {
  kind: 'url';
  docId: string;
  url: string;
  title?: string;
}

type IngestEvent = S3Event | UrlIngestJob;

function isUrlIngestJob(event: IngestEvent): event is UrlIngestJob {
  return (event as Partial<UrlIngestJob>).kind === 'url';
}

/**
 * Main Lambda handler. Dispatches to the S3-triggered flow or the
 * async-invoked URL ingestion flow.
 *
 * @param event   - S3 trigger event, or a URL ingestion job.
 * @param context - Lambda execution context.
 */
export async function handler(event: IngestEvent, context: Context): Promise<void> {
  logger.addContext(context);

  // Ensure the vector store index exists (idempotent)
  if (!indexEnsured) {
    try {
      await vectorStore.ensureIndex();
      logger.info('Vector store index ready', { index: OPENSEARCH_INDEX });
      indexEnsured = true;
    } catch (error) {
      logger.error('Failed to create/verify the vector store index', { error });
      throw error;
    }
  }

  if (isUrlIngestJob(event)) {
    await processUrlJob(event);
    return;
  }

  logger.info('Ingest handler invoked', {
    recordCount: event.Records.length,
    chunkSize: CHUNK_SIZE,
    chunkOverlap: CHUNK_OVERLAP,
    index: OPENSEARCH_INDEX,
  });

  // Process each S3 record sequentially to avoid throttling Bedrock
  for (const record of event.Records) {
    await processRecord(record);
  }
}

/**
 * Processes a single S3 event record: download, parse, chunk, and index.
 *
 * @param record - A single S3 event record.
 */
async function processRecord(record: S3EventRecord): Promise<void> {
  const bucket = record.s3.bucket.name;
  // S3 keys in events are URL-encoded
  const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));
  const ext = key.toLowerCase().split('.').pop() ?? '';
  const docId = parseDocIdFromKey(key);

  logger.info('Processing S3 object', { bucket, key, extension: ext, docId });

  if (docId) {
    await safeUpdateStatus(docId, 'INDEXING');
  }

  let buffer: Buffer;
  try {
    buffer = await downloadS3Object(bucket, key);
    logger.info('Downloaded S3 object', { bucket, key, sizeBytes: buffer.length });
  } catch (error) {
    logger.error('Failed to download S3 object', { bucket, key, error });
    if (docId) await safeUpdateStatus(docId, 'FAILED', String(error));
    throw error;
  }

  let chunks: Chunk[];
  try {
    if (ext === 'md') {
      const text = parseMarkdown(buffer);
      chunks = chunkText(text, CHUNK_SIZE, CHUNK_OVERLAP);
      logger.info('Parsed markdown document', { key, charCount: text.length });
    } else if (ext === 'pdf') {
      const { pages } = await parsePdf(buffer);
      chunks = chunkPages(pages, CHUNK_SIZE, CHUNK_OVERLAP);
      logger.info('Parsed PDF document', { key, pageCount: pages.length });
    } else {
      logger.warn('Unsupported file extension, skipping', { key, ext });
      return;
    }
  } catch (error) {
    logger.error('Failed to parse document', { key, error });
    if (docId) await safeUpdateStatus(docId, 'FAILED', String(error));
    throw error;
  }

  logger.info('Chunked document', { key, chunkCount: chunks.length });
  await ingestChunks(chunks, key, docId);
}

/**
 * Processes an async-invoked URL ingestion job: fetch, extract, chunk, and index.
 *
 * @param job - The URL ingestion job payload.
 */
async function processUrlJob(job: UrlIngestJob): Promise<void> {
  logger.info('Processing URL ingestion job', { docId: job.docId, url: job.url });

  await safeUpdateStatus(job.docId, 'INDEXING');

  let html: string;
  try {
    const response = await fetch(job.url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} al descargar ${job.url}`);
    }
    html = await response.text();
  } catch (error) {
    logger.error('Failed to fetch URL', { url: job.url, error });
    await safeUpdateStatus(job.docId, 'FAILED', String(error));
    throw error;
  }

  const text = extractHtmlText(html);
  const chunks = chunkText(text, CHUNK_SIZE, CHUNK_OVERLAP);
  logger.info('Parsed URL document', {
    url: job.url,
    charCount: text.length,
    chunkCount: chunks.length,
  });

  await ingestChunks(chunks, job.url, job.docId);
}

/**
 * Shared tail of the ingestion pipeline: clears any previously indexed
 * chunks for this source (idempotent re-ingestion), embeds and indexes the
 * new chunks, and records the final status when a docId is known.
 *
 * @param chunks - Chunks to embed and index.
 * @param source - Identifier stored on each chunk (S3 key or URL).
 * @param docId  - Optional tracked document id (see parseDocIdFromKey).
 */
async function ingestChunks(chunks: Chunk[], source: string, docId?: string): Promise<void> {
  if (chunks.length === 0) {
    logger.warn('Document produced zero chunks, skipping indexing', { source });
    if (docId) await safeUpdateStatus(docId, 'FAILED', 'El documento no produjo contenido para indexar');
    return;
  }

  // Re-ingesting a document (e.g. a re-uploaded PDF, or a URL submitted
  // again) must not duplicate chunks — clear any previous ones first.
  await vectorStore.deleteBySource(source);

  let indexed = 0;
  let failed = 0;

  for (const chunk of chunks) {
    try {
      await embedAndIndex(chunk, source);
      indexed++;
    } catch (error) {
      logger.error('Failed to embed/index chunk', { source, chunkIndex: chunk.chunkIndex, error });
      failed++;
      // Continue processing remaining chunks instead of aborting entirely
    }
  }

  logger.info('Finished indexing document', { source, totalChunks: chunks.length, indexed, failed });

  if (failed > 0) {
    const message = `Indexing completed with ${failed} failed chunk(s) out of ${chunks.length} for source: ${source}`;
    if (docId) await safeUpdateStatus(docId, 'FAILED', message);
    throw new Error(message);
  }

  if (docId) await safeUpdateStatus(docId, 'INDEXED', undefined, indexed);
}

/**
 * Embeds a single chunk and writes it to the vector store.
 *
 * @param chunk  - The text chunk with metadata.
 * @param source - The S3 key or URL of the source document.
 */
async function embedAndIndex(chunk: Chunk, source: string): Promise<void> {
  const vector = await embed(chunk.text);

  await vectorStore.index({
    vector,
    text: chunk.text,
    source,
    chunkIndex: chunk.chunkIndex,
    page: chunk.page,
  });
}

/**
 * Updates a document's status, logging (but not throwing on) failures —
 * a DynamoDB write failure must not abort ingestion that otherwise succeeded.
 */
async function safeUpdateStatus(
  docId: string,
  status: DocumentStatus,
  error?: string,
  chunkCount?: number
): Promise<void> {
  try {
    await documentsRepo.updateStatus(docId, status, { error, chunkCount });
  } catch (updateError) {
    logger.warn('Failed to update document status', { docId, status, updateError });
  }
}

/**
 * Downloads an S3 object and returns its content as a Buffer.
 *
 * @param bucket - The S3 bucket name.
 * @param key    - The S3 object key.
 * @returns The object content as a Buffer.
 */
async function downloadS3Object(bucket: string, key: string): Promise<Buffer> {
  const response = await s3Client.send(
    new GetObjectCommand({ Bucket: bucket, Key: key })
  );

  if (!response.Body) {
    throw new Error(`Empty body for s3://${bucket}/${key}`);
  }

  // response.Body is a Readable stream in Node.js Lambda
  return streamToBuffer(response.Body as Readable);
}

/**
 * Converts a Readable stream to a Buffer.
 *
 * @param stream - The readable stream to consume.
 * @returns The full stream content as a Buffer.
 */
function streamToBuffer(stream: Readable): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

/**
 * Returns the value of a required environment variable.
 * Throws at module load time if the variable is missing.
 *
 * @param name - Environment variable name.
 * @returns The variable's value.
 */
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Required environment variable "${name}" is not set`);
  }
  return value;
}
