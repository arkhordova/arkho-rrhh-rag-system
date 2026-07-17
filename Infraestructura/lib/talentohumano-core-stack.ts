import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import { StorageConstruct } from './stacks/storage-construct';
import { VectorStoreConstruct } from './stacks/vector-store-construct';
import { IngestConstruct } from './stacks/ingest-construct';
import { QueryConstruct } from './stacks/query-construct';
import { DocumentsTableConstruct } from './stacks/documents-table-construct';
import { AdminConstruct } from './stacks/admin-construct';
import { McpConstruct } from './stacks/mcp-construct';
import { DownloadsConstruct } from './stacks/downloads-construct';

export interface TalentoHumanoCoreStackProps extends cdk.StackProps {
  /**
   * Deployment environment. "dev" (default) uses destructive removal
   * policies so `cdk destroy`/replacements clean up freely. "prod" retains
   * the S3 bucket, the OpenSearch collection, and the DynamoDB table on
   * stack deletion, since they hold real HR documents.
   */
  environment?: string;
  /**
   * CORS origins allowed on the chat API, admin API, and the documents
   * bucket's presigned-upload endpoint. Defaults to ["*"] — tighten to the
   * Amplify domain(s) once the web apps are deployed.
   */
  corsAllowedOrigins?: string[];
}

/**
 * TalentoHumanoCoreStack is the single deployable CloudFormation stack for the
 * ARKHO Talento Humano RAG assistant (asistente de RRHH).
 *
 * The code is organized into logical construct groups:
 * - StorageConstruct:      S3 bucket for source documents (PDF / markdown)
 * - VectorStoreConstruct:  OpenSearch Serverless collection (behind an abstraction
 *                          so it can later be swapped for Postgres + pgvector)
 * - DocumentsTableConstruct: DynamoDB table tracking document ingestion status
 * - IngestConstruct:       Lambda for parsing, chunking, embedding, and indexing
 * - QueryConstruct:        Lambda + API Gateway for answering user questions (chat)
 * - AdminConstruct:        Lambda + API Gateway for the admin console (upload/URL/list/delete)
 * - McpConstruct:          Lambda + API Gateway exposing the remote MCP server (retrieval only,
 *                          no LLM generation — no auth yet, see docs/PROJECT.md)
 *
 * All resources live in a single CloudFormation stack to avoid CDK cross-stack
 * circular dependency issues that arise when:
 * - VectorStoreConstruct needs Lambda IAM role ARNs (for the AOSS data access policy)
 * - Lambda constructs need the collection endpoint (env var)
 * - S3 event notifications need the Lambda ARN (from within the S3 bucket's stack)
 *
 * Cross-stack dependency resolution:
 * We use a deterministic role name pattern to compute the IAM role ARN as a
 * plain string BEFORE creating either VectorStoreConstruct or the IAM roles.
 * This lets us pass the ARN to VectorStoreConstruct without a CDK token
 * dependency, breaking the potential cycle. The admin role follows this same
 * pattern.
 */
export class TalentoHumanoCoreStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: TalentoHumanoCoreStackProps) {
    super(scope, id, props);

    const environment = props?.environment ?? 'dev';
    const isProd = environment === 'prod';
    const removalPolicy = isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY;
    const corsAllowedOrigins = props?.corsAllowedOrigins ?? ['*'];
    const project = 'talentohumano';

    // Apply tags to all resources created under this scope
    cdk.Tags.of(this).add('Project', project);
    cdk.Tags.of(this).add('Environment', environment);

    // ── Deterministic role names ─────────────────────────────────────────────────
    // Using a fixed, predictable naming scheme lets us compute the IAM role ARN
    // as a plain string (not a CDK token). This allows VectorStoreConstruct to
    // use these ARNs in the AOSS data access policy before the actual IAM Role
    // resources are created, breaking the dependency cycle.
    const ingestRoleName = `talentohumano-ingest-role-${this.region}`;
    const queryRoleName = `talentohumano-query-role-${this.region}`;
    const adminRoleName = `talentohumano-admin-role-${this.region}`;
    const mcpRoleName = `talentohumano-mcp-role-${this.region}`;

    // Plain string ARN (not a CDK Fn::GetAtt token) — safe to use before role creation
    const ingestRoleArn = `arn:aws:iam::${this.account}:role/${ingestRoleName}`;
    const queryRoleArn = `arn:aws:iam::${this.account}:role/${queryRoleName}`;
    const adminRoleArn = `arn:aws:iam::${this.account}:role/${adminRoleName}`;
    const mcpRoleArn = `arn:aws:iam::${this.account}:role/${mcpRoleName}`;

    // ── Storage ──────────────────────────────────────────────────────────────────
    const storage = new StorageConstruct(this, 'Storage', {
      account: this.account,
      region: this.region,
      removalPolicy,
      autoDeleteObjects: !isProd,
      corsAllowedOrigins,
    });

    // ── Documents metadata table ─────────────────────────────────────────────────
    const documentsTable = new DocumentsTableConstruct(this, 'DocumentsTable', { removalPolicy });

    // ── Vector Store ─────────────────────────────────────────────────────────────
    // Receives plain-string role ARNs to avoid token-based circular dependencies.
    const vectorStore = new VectorStoreConstruct(this, 'VectorStore', {
      ingestRoleArn,
      queryRoleArn,
      adminRoleArn,
      mcpRoleArn,
      removalPolicy,
    });

    // ── IAM Roles ────────────────────────────────────────────────────────────────
    // Created after VectorStoreConstruct (which uses their ARNs as plain strings).
    // Placed here so they live in the same stack as IngestConstruct, QueryConstruct,
    // and AdminConstruct, making all role + Lambda + S3 notification resources
    // colocated in this single stack.

    const ingestRole = new iam.Role(this, 'IngestLambdaRole', {
      roleName: ingestRoleName,
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AWSLambdaBasicExecutionRole'
        ),
      ],
      description: 'Execution role for the Talento Humano ingest Lambda',
    });

    const queryRole = new iam.Role(this, 'QueryLambdaRole', {
      roleName: queryRoleName,
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AWSLambdaBasicExecutionRole'
        ),
      ],
      description: 'Execution role for the Talento Humano chat/query Lambda',
    });

    const adminRole = new iam.Role(this, 'AdminLambdaRole', {
      roleName: adminRoleName,
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AWSLambdaBasicExecutionRole'
        ),
      ],
      description: 'Execution role for the Talento Humano admin console Lambda',
    });

    const mcpRole = new iam.Role(this, 'McpLambdaRole', {
      roleName: mcpRoleName,
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AWSLambdaBasicExecutionRole'
        ),
      ],
      description: 'Execution role for the Talento Humano MCP Lambda',
    });

    // The downloads role is a plain CDK-managed role: unlike the others it
    // never touches OpenSearch, so it doesn't need a deterministic name to be
    // referenced by the AOSS data access policy before creation.
    const downloadsRole = new iam.Role(this, 'DownloadsLambdaRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AWSLambdaBasicExecutionRole'
        ),
      ],
      description: 'Execution role for the Talento Humano downloads Lambda',
    });

    // ── Ingest Lambda ────────────────────────────────────────────────────────────
    const ingest = new IngestConstruct(this, 'Ingest', {
      documentsBucket: storage.bucket,
      documentsTable: documentsTable.table,
      opensearchEndpoint: vectorStore.collectionEndpoint,
      collectionArn: vectorStore.collectionArn,
      lambdaRole: ingestRole,
      region: this.region,
      account: this.account,
    });

    // ── Downloads Lambda + API Gateway ───────────────────────────────────────────
    // Created before Query/Mcp: both embed its API URL in their source links.
    const downloads = new DownloadsConstruct(this, 'Downloads', {
      documentsBucket: storage.bucket,
      documentsTable: documentsTable.table,
      lambdaRole: downloadsRole,
      corsAllowedOrigins,
    });

    // ── Query/Chat Lambda + API Gateway ──────────────────────────────────────────
    const query = new QueryConstruct(this, 'Query', {
      opensearchEndpoint: vectorStore.collectionEndpoint,
      collectionArn: vectorStore.collectionArn,
      lambdaRole: queryRole,
      region: this.region,
      account: this.account,
      corsAllowedOrigins,
      downloadsBaseUrl: downloads.apiUrl,
    });

    // ── Admin console Lambda + API Gateway ───────────────────────────────────────
    const admin = new AdminConstruct(this, 'Admin', {
      documentsBucket: storage.bucket,
      documentsTable: documentsTable.table,
      ingestFunction: ingest.lambdaFunction,
      opensearchEndpoint: vectorStore.collectionEndpoint,
      collectionArn: vectorStore.collectionArn,
      lambdaRole: adminRole,
      corsAllowedOrigins,
    });

    // ── MCP Lambda + API Gateway (remote MCP server, no auth yet) ────────────────
    const mcp = new McpConstruct(this, 'Mcp', {
      opensearchEndpoint: vectorStore.collectionEndpoint,
      collectionArn: vectorStore.collectionArn,
      lambdaRole: mcpRole,
      region: this.region,
      account: this.account,
      corsAllowedOrigins,
      downloadsBaseUrl: downloads.apiUrl,
    });

    // ── CloudFormation outputs ───────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'DocumentsBucketName', {
      value: storage.bucket.bucketName,
      description: 'Sube archivos .md y .pdf aquí para disparar la ingesta',
    });

    new cdk.CfnOutput(this, 'DocumentsBucketArn', {
      value: storage.bucket.bucketArn,
      description: 'ARN del bucket S3 de documentos de Talento Humano',
    });

    new cdk.CfnOutput(this, 'DocumentsTableName', {
      value: documentsTable.table.tableName,
      description: 'Tabla DynamoDB con el estado de ingesta de los documentos',
    });

    new cdk.CfnOutput(this, 'OpenSearchEndpoint', {
      value: vectorStore.collectionEndpoint,
      description: 'Endpoint de la colección OpenSearch Serverless',
    });

    new cdk.CfnOutput(this, 'OpenSearchCollectionArn', {
      value: vectorStore.collectionArn,
      description: 'ARN de la colección OpenSearch Serverless',
    });

    new cdk.CfnOutput(this, 'IngestFunctionArn', {
      value: ingest.lambdaFunction.functionArn,
      description: 'ARN de la Lambda de ingesta',
    });

    new cdk.CfnOutput(this, 'ChatApiUrl', {
      value: query.apiUrl,
      description: 'URL base de la API del chat de Talento Humano',
    });

    new cdk.CfnOutput(this, 'ChatQueryEndpoint', {
      value: `${query.apiUrl}/query`,
      description: 'URL completa para peticiones POST /query',
    });

    new cdk.CfnOutput(this, 'AdminApiUrl', {
      value: admin.apiUrl,
      description: 'URL base de la API de la consola de administración',
    });

    new cdk.CfnOutput(this, 'DownloadsApiUrl', {
      value: downloads.apiUrl,
      description:
        'URL base de la API de descarga de documentos (GET /documents/{docId}/download → redirige al PDF original)',
    });

    new cdk.CfnOutput(this, 'McpApiUrl', {
      value: mcp.apiUrl,
      description: 'URL base de la API del servidor MCP remoto de Talento Humano',
    });

    new cdk.CfnOutput(this, 'McpEndpoint', {
      value: `${mcp.apiUrl}/mcp`,
      description:
        'URL completa del transporte MCP Streamable HTTP (POST/GET/DELETE) — sin autenticación todavía',
    });
  }
}
