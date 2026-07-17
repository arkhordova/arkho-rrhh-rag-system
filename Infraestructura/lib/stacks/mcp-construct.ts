import * as cdk from "aws-cdk-lib";
import * as apigatewayv2 from "aws-cdk-lib/aws-apigatewayv2";
import * as apigatewayv2Integrations from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as lambdaNodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as path from "path";
import { Construct } from "constructs";
import {
  createBedrockInvokePolicy,
  bedrockModelArns,
  createAossApiAccessPolicy,
} from "../constructs/bedrock-policy";

export interface McpConstructProps {
  /** The OpenSearch Serverless collection endpoint (https://...). */
  opensearchEndpoint: string;
  /** The ARN of the OpenSearch Serverless collection. */
  collectionArn: string;
  /** OpenSearch index name. Defaults to "talentohumano-docs". */
  indexName?: string;
  /** Bedrock embedding model ID. Must match the one used during ingestion. */
  embeddingModelId?: string;
  /** CORS allowed origins. Defaults to all origins (*). */
  corsAllowedOrigins?: string[];
  /** IAM role to use for the Lambda. Must be in the same stack. */
  lambdaRole: iam.IRole;
  /** AWS region (for constructing Bedrock model ARNs). */
  region: string;
  /** AWS account ID (for constructing Bedrock model ARNs). */
  account: string;
  /** Base URL of the downloads API, used to build clickable source links. */
  downloadsBaseUrl: string;
}

/**
 * McpConstruct provisions the Lambda function and HTTP API Gateway that expose
 * the HR knowledge base to remote MCP clients over the Streamable HTTP
 * transport. It embeds the query and retrieves relevant chunks from
 * OpenSearch — deliberately no LLM/`generate()` wiring: unlike QueryConstruct,
 * this Lambda only ever needs `bedrock:InvokeModel` on the embedding model, so
 * that the MCP client's own model is always the one drafting the final
 * natural-language answer.
 *
 * Resources:
 * - NodejsFunction (bundled with esbuild)
 * - HTTP API Gateway with POST/GET/DELETE /mcp routes (GET/DELETE reach the
 *   Lambda so it can reply with its own protocol-correct 405, since this
 *   stateless deployment supports neither the standalone SSE stream nor
 *   session termination)
 * - CORS configuration
 * - IAM policies attached to the provided lambdaRole
 */
export class McpConstruct extends Construct {
  /** The MCP Lambda function. */
  public readonly lambdaFunction: lambdaNodejs.NodejsFunction;

  /** The HTTP API Gateway URL. */
  public readonly apiUrl: string;

  constructor(scope: Construct, id: string, props: McpConstructProps) {
    super(scope, id);

    const indexName = props.indexName ?? "talentohumano-docs";
    const embeddingModelId =
      props.embeddingModelId ?? "amazon.titan-embed-text-v2:0";
    const corsAllowedOrigins = props.corsAllowedOrigins ?? ["*"];

    // bedrock:InvokeModel on the embedding model only — no LLM model ARNs,
    // no LLM_MODEL_ID env var below. This Lambda never generates text.
    props.lambdaRole.addToPrincipalPolicy(
      createBedrockInvokePolicy(
        bedrockModelArns(embeddingModelId, props.region, props.account),
      ),
    );

    // aoss:APIAccessAll on the collection
    props.lambdaRole.addToPrincipalPolicy(
      createAossApiAccessPolicy(props.collectionArn),
    );

    // The MCP Lambda function
    this.lambdaFunction = new lambdaNodejs.NodejsFunction(
      this,
      "McpFunction",
      {
        functionName: "talentohumano-mcp",
        description:
          "Servidor MCP remoto (Streamable HTTP): expone search_hr_knowledge — embed pregunta → recuperar de OpenSearch, sin generación (Bedrock LLM)",
        runtime: lambda.Runtime.NODEJS_20_X,
        role: props.lambdaRole,
        entry: path.join(__dirname, "../../lambdas/mcp/index.ts"),
        handler: "handler",
        timeout: cdk.Duration.seconds(30),
        memorySize: 512,
        bundling: {
          minify: false,
          sourceMap: true,
          target: "node20",
          externalModules: [],
        },
        environment: {
          POWERTOOLS_SERVICE_NAME: "talentohumano-mcp",
          LOG_LEVEL: "INFO",
          OPENSEARCH_ENDPOINT: props.opensearchEndpoint,
          OPENSEARCH_INDEX: indexName,
          EMBEDDING_MODEL_ID: embeddingModelId,
          DOWNLOADS_BASE_URL: props.downloadsBaseUrl,
          AWS_NODEJS_CONNECTION_REUSE_ENABLED: "1",
        },
      },
    );

    // HTTP API Gateway
    const httpApi = new apigatewayv2.HttpApi(this, "McpApi", {
      apiName: "talentohumano-mcp-api",
      description: "Endpoint MCP (Streamable HTTP) de Talento Humano",
      corsPreflight: {
        allowHeaders: [
          "Content-Type",
          "Accept",
          "Mcp-Session-Id",
          "Mcp-Protocol-Version",
        ],
        allowMethods: [
          apigatewayv2.CorsHttpMethod.POST,
          apigatewayv2.CorsHttpMethod.GET,
          apigatewayv2.CorsHttpMethod.DELETE,
          apigatewayv2.CorsHttpMethod.OPTIONS,
        ],
        allowOrigins: corsAllowedOrigins,
        maxAge: cdk.Duration.hours(1),
      },
    });

    const lambdaIntegration =
      new apigatewayv2Integrations.HttpLambdaIntegration(
        "McpIntegration",
        this.lambdaFunction,
      );

    httpApi.addRoutes({
      path: "/mcp",
      methods: [
        apigatewayv2.HttpMethod.POST,
        apigatewayv2.HttpMethod.GET,
        apigatewayv2.HttpMethod.DELETE,
      ],
      integration: lambdaIntegration,
    });

    this.apiUrl = httpApi.apiEndpoint;
  }
}
