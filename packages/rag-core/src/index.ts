// Deliberately excludes ./parsers — parsePdf pulls in pdf-parse, which has
// module-load side effects that esbuild can't tree-shake. Only the ingest
// Lambda needs parsers; import them from '@talentohumano/rag-core/src/parsers'
// so the query Lambda (and future MCP server) don't inherit that dependency.
export { chunkText, chunkPages, Chunk } from './chunker';
export { embed } from './embedder';
export { buildUserPrompt, generate } from './generator';
export * from './vectorstore';
// buildSourceUrl only — imported directly from ./documents/links (not the
// ./documents barrel) so query/MCP don't inherit DocumentsRepository's DynamoDB
// SDK dependency.
export { buildSourceUrl } from './documents/links';
