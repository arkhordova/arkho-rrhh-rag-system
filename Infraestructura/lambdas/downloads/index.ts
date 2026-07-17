/**
 * Talento Humano Downloads Lambda Handler
 *
 * Backs the "open the original source" links shown by the chat web app and
 * returned by the MCP server. The documents bucket is private, so a stored PDF
 * can only be reached through a presigned S3 GET URL. Rather than embedding a
 * short-lived presigned URL in every chat/MCP response (which would expire and
 * is unwieldy for an LLM to reproduce), those surfaces link to this stable
 * endpoint, which mints a *fresh* presigned URL on each click and 302-redirects
 * to it.
 *
 * Route (HTTP API v2):
 *   GET /documents/{docId}/download   -> 302 redirect to a presigned S3 GET URL
 *
 * The presigned URL is configured to open the PDF inline in the browser's
 * viewer (Content-Disposition: inline); the caller appends `#page=N` to jump to
 * the cited page — that fragment never reaches this Lambda (fragments aren't
 * sent to servers) and the browser re-applies it to the redirect target.
 */
import { Logger } from '@aws-lambda-powertools/logger';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2, Context } from 'aws-lambda';

import { DocumentsRepository } from '@talentohumano/rag-core/src/documents';

const logger = new Logger({ serviceName: 'talentohumano-downloads' });

const DOCUMENTS_BUCKET_NAME = requireEnv('DOCUMENTS_BUCKET_NAME');
const DOCUMENTS_TABLE_NAME = requireEnv('DOCUMENTS_TABLE_NAME');

const s3Client = new S3Client({ region: process.env.AWS_REGION ?? 'us-east-1' });
const documentsRepo = new DocumentsRepository(DOCUMENTS_TABLE_NAME);

/** How long a minted presigned GET URL stays valid. Short: it's redeemed immediately on click. */
const PRESIGNED_URL_TTL_SECONDS = 900;

/**
 * Main Lambda handler. Resolves the docId to its stored PDF, mints a presigned
 * GET URL, and redirects to it.
 */
export async function handler(
  event: APIGatewayProxyEventV2,
  context: Context
): Promise<APIGatewayProxyResultV2> {
  logger.addContext(context);

  if (event.requestContext.http.method === 'OPTIONS') {
    return corsResponse(200, '');
  }

  const docId = event.pathParameters?.docId;
  if (!docId) return errorResponse(400, 'docId es requerido.');

  try {
    const document = await documentsRepo.get(docId);
    if (!document) return errorResponse(404, 'Documento no encontrado.');

    // Only PDFs stored in S3 are served here. URL-type documents are linked to
    // directly by the chat/MCP surfaces, never through this endpoint.
    if (document.type !== 'pdf' || !document.s3Key) {
      return errorResponse(404, 'El documento no tiene un archivo descargable.');
    }

    const filename = document.title ?? 'documento.pdf';
    const url = await getSignedUrl(
      s3Client,
      new GetObjectCommand({
        Bucket: DOCUMENTS_BUCKET_NAME,
        Key: document.s3Key,
        ResponseContentType: 'application/pdf',
        ResponseContentDisposition: `inline; filename="${sanitizeFilename(filename)}"`,
      }),
      { expiresIn: PRESIGNED_URL_TTL_SECONDS }
    );

    logger.info('Redirecting to presigned document URL', { docId, s3Key: document.s3Key });

    return {
      statusCode: 302,
      headers: {
        Location: url,
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      },
      body: '',
    };
  } catch (error) {
    logger.error('Failed to build download redirect', { docId, error });
    return errorResponse(500, 'Internal server error. Please check CloudWatch logs for details.');
  }
}

/**
 * Strips characters that would break the Content-Disposition header (quotes,
 * control chars, path separators), keeping a readable filename.
 */
function sanitizeFilename(name: string): string {
  return name.replace(/[\r\n"\\/]/g, '_');
}

function corsResponse(statusCode: number, body: string): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
      'Access-Control-Allow-Methods': 'GET,OPTIONS',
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
