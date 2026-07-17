/**
 * Talento Humano Admin Lambda Handler
 *
 * Backs the Consola de Administración: presigned PDF uploads, URL
 * submission, listing, and deletion of documents.
 *
 * Routes (HTTP API v2):
 *   POST   /admin/documents/presign   { filename, contentType? } -> { docId, url }
 *   POST   /admin/urls                { url, title? }            -> { docId }
 *   GET    /admin/documents                                       -> DocumentRecord[]
 *   GET    /admin/documents/{docId}                                -> DocumentRecord
 *   DELETE /admin/documents/{docId}                                -> { docId, chunksDeleted }
 */
import { randomUUID } from 'crypto';
import { Logger } from '@aws-lambda-powertools/logger';
import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2, Context } from 'aws-lambda';

import { createVectorStore } from '@talentohumano/rag-core';
import { DocumentsRepository } from '@talentohumano/rag-core/src/documents';
import type { UrlIngestJob } from '../ingest/index';

const logger = new Logger({ serviceName: 'talentohumano-admin' });

const DOCUMENTS_BUCKET_NAME = requireEnv('DOCUMENTS_BUCKET_NAME');
const DOCUMENTS_TABLE_NAME = requireEnv('DOCUMENTS_TABLE_NAME');
const INGEST_FUNCTION_NAME = requireEnv('INGEST_FUNCTION_NAME');
const OPENSEARCH_ENDPOINT = requireEnv('OPENSEARCH_ENDPOINT');
const OPENSEARCH_INDEX = process.env.OPENSEARCH_INDEX ?? 'talentohumano-docs';

const s3Client = new S3Client({ region: process.env.AWS_REGION ?? 'us-east-1' });
const lambdaClient = new LambdaClient({ region: process.env.AWS_REGION ?? 'us-east-1' });
const documentsRepo = new DocumentsRepository(DOCUMENTS_TABLE_NAME);
const vectorStore = createVectorStore({
  endpoint: OPENSEARCH_ENDPOINT,
  indexName: OPENSEARCH_INDEX,
});

const PRESIGNED_URL_TTL_SECONDS = 900;

/**
 * Main Lambda handler. Dispatches on `event.routeKey`, which HTTP API v2
 * sets to exactly the "METHOD /path" pattern registered via addRoutes.
 */
export async function handler(
  event: APIGatewayProxyEventV2,
  context: Context
): Promise<APIGatewayProxyResultV2> {
  logger.addContext(context);

  if (event.requestContext.http.method === 'OPTIONS') {
    return corsResponse(200, '');
  }

  logger.info('Admin request', { routeKey: event.routeKey });

  try {
    switch (event.routeKey) {
      case 'POST /admin/documents/presign':
        return await handlePresign(event);
      case 'POST /admin/urls':
        return await handleSubmitUrl(event);
      case 'GET /admin/documents':
        return await handleList();
      case 'GET /admin/documents/{docId}':
        return await handleGet(event);
      case 'DELETE /admin/documents/{docId}':
        return await handleDelete(event);
      default:
        return errorResponse(404, `Ruta no encontrada: ${event.routeKey}`);
    }
  } catch (error) {
    logger.error('Unhandled error processing admin request', { routeKey: event.routeKey, error });
    return errorResponse(500, 'Internal server error. Please check CloudWatch logs for details.');
  }
}

/** POST /admin/documents/presign — mints a presigned S3 PUT URL for a PDF upload. */
async function handlePresign(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const body = parseJsonBody<{ filename?: string; contentType?: string }>(event);
  if (!body) return errorResponse(400, 'El cuerpo debe ser JSON válido.');

  const { filename, contentType } = body;
  if (!filename || typeof filename !== 'string' || !filename.toLowerCase().endsWith('.pdf')) {
    return errorResponse(400, 'El campo "filename" es requerido y debe terminar en .pdf');
  }

  const docId = randomUUID();
  const key = `uploads/${docId}/${filename}`;

  const url = await getSignedUrl(
    s3Client,
    new PutObjectCommand({
      Bucket: DOCUMENTS_BUCKET_NAME,
      Key: key,
      ContentType: contentType ?? 'application/pdf',
    }),
    { expiresIn: PRESIGNED_URL_TTL_SECONDS }
  );

  await documentsRepo.create({ docId, source: key, type: 'pdf', title: filename, s3Key: key });

  return corsResponse(200, JSON.stringify({ docId, url }));
}

/** POST /admin/urls — registers a URL and enqueues its ingestion. */
async function handleSubmitUrl(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const body = parseJsonBody<{ url?: string; title?: string }>(event);
  if (!body?.url || typeof body.url !== 'string') {
    return errorResponse(400, 'El campo "url" es requerido.');
  }

  let parsed: URL;
  try {
    parsed = new URL(body.url);
  } catch {
    return errorResponse(400, '"url" no es una URL válida.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return errorResponse(400, 'Solo se admiten URLs http/https.');
  }

  const docId = randomUUID();
  const title = body.title?.trim() || body.url;

  await documentsRepo.create({ docId, source: body.url, type: 'url', title });

  const job: UrlIngestJob = { kind: 'url', docId, url: body.url, title };
  await lambdaClient.send(
    new InvokeCommand({
      FunctionName: INGEST_FUNCTION_NAME,
      InvocationType: 'Event',
      Payload: Buffer.from(JSON.stringify(job)),
    })
  );

  return corsResponse(202, JSON.stringify({ docId }));
}

/** GET /admin/documents — lists every tracked document. */
async function handleList(): Promise<APIGatewayProxyResultV2> {
  const documents = await documentsRepo.list();
  documents.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return corsResponse(200, JSON.stringify(documents));
}

/** GET /admin/documents/{docId} — retrieves a single document. */
async function handleGet(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const docId = event.pathParameters?.docId;
  if (!docId) return errorResponse(400, 'docId es requerido.');

  const document = await documentsRepo.get(docId);
  if (!document) return errorResponse(404, 'Documento no encontrado.');

  return corsResponse(200, JSON.stringify(document));
}

/** DELETE /admin/documents/{docId} — removes a document's chunks, file, and metadata row. */
async function handleDelete(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const docId = event.pathParameters?.docId;
  if (!docId) return errorResponse(400, 'docId es requerido.');

  const document = await documentsRepo.get(docId);
  if (!document) return errorResponse(404, 'Documento no encontrado.');

  const chunksDeleted = await vectorStore.deleteBySource(document.source);

  if (document.type === 'pdf' && document.s3Key) {
    await s3Client.send(
      new DeleteObjectCommand({ Bucket: DOCUMENTS_BUCKET_NAME, Key: document.s3Key })
    );
  }

  await documentsRepo.delete(docId);

  logger.info('Deleted document', { docId, source: document.source, chunksDeleted });

  return corsResponse(200, JSON.stringify({ docId, chunksDeleted }));
}

/**
 * Parses the JSON request body, returning undefined if missing or invalid.
 */
function parseJsonBody<T>(event: APIGatewayProxyEventV2): T | undefined {
  if (!event.body) return undefined;
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf-8') : event.body;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

function corsResponse(statusCode: number, body: string): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
      'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    },
    body,
  };
}

function errorResponse(statusCode: number, message: string): APIGatewayProxyResultV2 {
  return corsResponse(statusCode, JSON.stringify({ error: message }));
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Required environment variable "${name}" is not set`);
  }
  return value;
}
