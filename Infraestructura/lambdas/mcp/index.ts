/**
 * Talento Humano (ARKHO) MCP Lambda Handler
 *
 * Exposes the HR knowledge base to remote MCP clients over HTTP (API Gateway),
 * using the MCP Streamable HTTP transport. Reuses the embedder and VectorStore
 * abstraction from @talentohumano/rag-core — deliberately NOT `generate()`: the
 * natural-language synthesis is left to the MCP client's own model (e.g.
 * Claude), not Bedrock, exactly like `POST /query` uses Bedrock/Claude with the
 * ARKHO HR system prompt for the chat web app. This Lambda only ever calls the
 * embedding model.
 *
 * Runs each request through a fresh `Server` + transport pair in stateless
 * mode (no `sessionIdGenerator`): Lambda's request/response model can't hold a
 * live SSE stream across invocations, and the SDK's stateless-mode contract
 * requires a new transport per request anyway (reusing one throws). JSON
 * response mode is used instead of SSE streaming so the whole exchange fits in
 * a single buffered Lambda response.
 *
 * Uses the low-level `Server` API (not `McpServer.registerTool()`): under
 * TypeScript >=5.9 (the version hoisted in this monorepo), `registerTool()`'s
 * generic inference over a zod input shape hits TS2589 ("Type instantiation is
 * excessively deep") — see docs/PROJECT.md. `Server.setRequestHandler` against
 * the SDK's already-compiled `ListToolsRequestSchema`/`CallToolRequestSchema`
 * avoids that recursion, and the tool only has two plain fields, so hand
 * validation replaces zod entirely — no need for that dependency here.
 */
import { Logger } from '@aws-lambda-powertools/logger';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2, Context } from 'aws-lambda';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js';

import { embed, createVectorStore, SearchHit, buildSourceUrl } from '@talentohumano/rag-core';

const logger = new Logger({ serviceName: 'talentohumano-mcp' });

const OPENSEARCH_ENDPOINT = requireEnv('OPENSEARCH_ENDPOINT');
const OPENSEARCH_INDEX = process.env.OPENSEARCH_INDEX ?? 'talentohumano-docs';
const DOWNLOADS_BASE_URL = requireEnv('DOWNLOADS_BASE_URL');
const DEFAULT_TOP_K = 5;
const MAX_TOP_K = 20;
const TOOL_NAME = 'search_hr_knowledge';

// Reused across warm invocations (connection pooling) — unrelated to MCP
// protocol state, which is rebuilt fresh per request (see buildServer below).
const vectorStore = createVectorStore({
  endpoint: OPENSEARCH_ENDPOINT,
  indexName: OPENSEARCH_INDEX,
});

/**
 * Builds a fresh MCP server for a single request. Stateless mode requires a
 * new `Server` + transport pair per invocation (see module docstring).
 */
function buildServer(): Server {
  const server = new Server(
    { name: 'talentohumano-hr', version: '1.0.0' },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: TOOL_NAME,
        description:
          'Busca fragmentos relevantes en la base de conocimiento de Talento Humano de ARKHO ' +
          '(onboarding, capacitaciones, beneficios) para una consulta dada. Devuelve los ' +
          'fragmentos crudos con su fuente, página y un campo "url" para abrir el documento ' +
          'original (el PDF en la página citada, o el enlace de la fuente), de modo que el ' +
          'cliente MCP sintetice la respuesta final y pueda citar el enlace.',
        inputSchema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Consulta en lenguaje natural sobre temas de RRHH de ARKHO',
            },
            topK: {
              type: 'integer',
              minimum: 1,
              maximum: MAX_TOP_K,
              description: `Número máximo de fragmentos a devolver (por defecto ${DEFAULT_TOP_K})`,
            },
          },
          required: ['query'],
        },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    if (request.params.name !== TOOL_NAME) {
      throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${request.params.name}`);
    }

    const args = (request.params.arguments ?? {}) as Record<string, unknown>;

    const query = args.query;
    if (typeof query !== 'string' || query.trim().length === 0) {
      throw new McpError(ErrorCode.InvalidParams, '"query" must be a non-empty string');
    }

    let topK = DEFAULT_TOP_K;
    if (args.topK !== undefined) {
      const rawTopK = args.topK;
      if (typeof rawTopK !== 'number' || !Number.isInteger(rawTopK) || rawTopK < 1 || rawTopK > MAX_TOP_K) {
        throw new McpError(ErrorCode.InvalidParams, `"topK" must be an integer between 1 and ${MAX_TOP_K}`);
      }
      topK = rawTopK;
    }

    logger.info('search_hr_knowledge invoked', { query: query.slice(0, 100), topK });

    const vector = await embed(query);
    const hits: SearchHit[] = await vectorStore.search(vector, topK);

    // Enrich each hit with a clickable link to its original source: the
    // downloads endpoint (with #page=N) for stored PDFs, or the URL itself for
    // URL-type documents. Absent when the source has no reachable original.
    const enriched = hits.map((hit) => {
      const url = buildSourceUrl(hit.source, DOWNLOADS_BASE_URL, hit.page);
      return url ? { ...hit, url } : hit;
    });

    return {
      content: [{ type: 'text' as const, text: JSON.stringify(enriched, null, 2) }],
    };
  });

  return server;
}

/**
 * Main Lambda handler — adapts API Gateway HTTP API v2 events to the MCP
 * Streamable HTTP transport, which speaks Web Standard Request/Response.
 *
 * @param event   - HTTP API Gateway v2 proxy event.
 * @param context - Lambda execution context.
 * @returns HTTP response carrying the JSON-RPC result (or error).
 */
export async function handler(
  event: APIGatewayProxyEventV2,
  context: Context
): Promise<APIGatewayProxyStructuredResultV2> {
  logger.addContext(context);
  const method = event.requestContext.http.method;
  logger.info('MCP handler invoked', { method, path: event.rawPath });

  if (method === 'OPTIONS') {
    return corsResponse(200, '');
  }

  if (method !== 'POST') {
    // GET (standalone SSE stream) and DELETE (session close) don't apply to
    // this stateless, tool-only server — and a GET here would make the
    // transport return a Response wrapping a ReadableStream that nothing
    // ever writes to or closes, hanging the Lambda invocation until timeout.
    // Reject before ever touching the transport.
    return jsonRpcErrorResponse(405, -32000, 'Method not allowed. This MCP server only supports POST (stateless mode).');
  }

  const server = buildServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(toFetchRequest(event));
    return await toApiGatewayResult(response);
  } catch (error) {
    logger.error('Failed to handle MCP request', { error });
    return jsonRpcErrorResponse(500, -32603, 'Internal server error');
  } finally {
    await transport.close();
    await server.close();
  }
}

/**
 * Converts an API Gateway HTTP API v2 proxy event into a Web Standard
 * `Request`, as expected by `WebStandardStreamableHTTPServerTransport`.
 */
function toFetchRequest(event: APIGatewayProxyEventV2): Request {
  const headers = new Headers();
  for (const [key, value] of Object.entries(event.headers ?? {})) {
    if (value !== undefined) headers.set(key, value);
  }

  const body = event.body
    ? event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf-8')
      : event.body
    : undefined;

  const query = event.rawQueryString ? `?${event.rawQueryString}` : '';
  const url = `https://mcp.local${event.rawPath}${query}`;

  return new Request(url, {
    method: event.requestContext.http.method,
    headers,
    body,
  });
}

/**
 * Converts the transport's Web Standard `Response` into an API Gateway HTTP
 * API v2 result.
 */
async function toApiGatewayResult(response: Response): Promise<APIGatewayProxyStructuredResultV2> {
  const headers: Record<string, string> = { ...CORS_HEADERS };
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });

  const body = await response.text();

  return {
    statusCode: response.status,
    headers,
    body,
  };
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type,Accept,Mcp-Session-Id,Mcp-Protocol-Version',
  'Access-Control-Allow-Methods': 'POST,GET,DELETE,OPTIONS',
};

function corsResponse(statusCode: number, body: string): APIGatewayProxyStructuredResultV2 {
  return { statusCode, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS }, body };
}

function jsonRpcErrorResponse(statusCode: number, code: number, message: string): APIGatewayProxyStructuredResultV2 {
  return corsResponse(
    statusCode,
    JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null })
  );
}

/**
 * Returns the value of a required environment variable.
 *
 * @param name - Environment variable name.
 * @returns The variable's value.
 * @throws Error at module load time if the variable is missing.
 */
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Required environment variable "${name}" is not set`);
  }
  return value;
}
