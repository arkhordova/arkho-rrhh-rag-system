import * as cdk from 'aws-cdk-lib';
import * as apigatewayv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as apigatewayv2Integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as path from 'path';
import { Construct } from 'constructs';
import { createAossApiAccessPolicy } from '../constructs/bedrock-policy';

export interface AdminConstructProps {
  /** The S3 bucket where uploaded PDFs are stored. */
  documentsBucket: s3.IBucket;
  /** The DynamoDB table tracking document ingestion status. */
  documentsTable: dynamodb.ITable;
  /** The ingest Lambda, invoked asynchronously for URL ingestion jobs. */
  ingestFunction: lambda.IFunction;
  /** The OpenSearch Serverless collection endpoint (https://...), for deleteBySource. */
  opensearchEndpoint: string;
  /** The ARN of the OpenSearch Serverless collection. */
  collectionArn: string;
  /** OpenSearch index name. Defaults to "talentohumano-docs". */
  indexName?: string;
  /** CORS allowed origins. Defaults to all origins (*). */
  corsAllowedOrigins?: string[];
  /** IAM role to use for the Lambda. Must be in the same stack. */
  lambdaRole: iam.IRole;
}

/**
 * AdminConstruct provisions the Lambda function and HTTP API that back the
 * Consola de Administración: presigned PDF uploads, URL submission, listing,
 * and deletion of documents.
 *
 * Resources:
 * - NodejsFunction (bundled with esbuild)
 * - HTTP API Gateway with /admin/* routes
 * - IAM policies attached to the provided lambdaRole
 */
export class AdminConstruct extends Construct {
  /** The admin Lambda function. */
  public readonly lambdaFunction: lambdaNodejs.NodejsFunction;

  /** The HTTP API Gateway URL. */
  public readonly apiUrl: string;

  constructor(scope: Construct, id: string, props: AdminConstructProps) {
    super(scope, id);

    const indexName = props.indexName ?? 'talentohumano-docs';
    const corsAllowedOrigins = props.corsAllowedOrigins ?? ['*'];

    // S3: presign uploads (PutObject) + delete on document removal
    props.lambdaRole.addToPrincipalPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ['s3:PutObject', 's3:DeleteObject'],
        resources: [`${props.documentsBucket.bucketArn}/*`],
      })
    );

    // DynamoDB: full CRUD on the documents table
    props.documentsTable.grantReadWriteData(props.lambdaRole);

    // Invoke the ingest Lambda asynchronously for URL ingestion jobs
    props.ingestFunction.grantInvoke(props.lambdaRole);

    // aoss:APIAccessAll on the collection (needed for deleteBySource)
    props.lambdaRole.addToPrincipalPolicy(
      createAossApiAccessPolicy(props.collectionArn)
    );

    this.lambdaFunction = new lambdaNodejs.NodejsFunction(this, 'AdminFunction', {
      functionName: 'talentohumano-admin',
      description:
        'Consola de administración: presign de subida de PDFs, envío de URLs, listado y borrado de documentos',
      runtime: lambda.Runtime.NODEJS_20_X,
      role: props.lambdaRole,
      entry: path.join(__dirname, '../../lambdas/admin/index.ts'),
      handler: 'handler',
      timeout: cdk.Duration.seconds(30),
      memorySize: 512,
      bundling: {
        minify: false,
        sourceMap: true,
        target: 'node20',
        externalModules: [],
      },
      environment: {
        POWERTOOLS_SERVICE_NAME: 'talentohumano-admin',
        LOG_LEVEL: 'INFO',
        DOCUMENTS_BUCKET_NAME: props.documentsBucket.bucketName,
        DOCUMENTS_TABLE_NAME: props.documentsTable.tableName,
        INGEST_FUNCTION_NAME: props.ingestFunction.functionName,
        OPENSEARCH_ENDPOINT: props.opensearchEndpoint,
        OPENSEARCH_INDEX: indexName,
        AWS_NODEJS_CONNECTION_REUSE_ENABLED: '1',
      },
    });

    const httpApi = new apigatewayv2.HttpApi(this, 'AdminApi', {
      apiName: 'talentohumano-admin-api',
      description: 'API de la consola de administración de Talento Humano',
      corsPreflight: {
        allowHeaders: ['Content-Type', 'Authorization'],
        allowMethods: [
          apigatewayv2.CorsHttpMethod.GET,
          apigatewayv2.CorsHttpMethod.POST,
          apigatewayv2.CorsHttpMethod.DELETE,
          apigatewayv2.CorsHttpMethod.OPTIONS,
        ],
        allowOrigins: corsAllowedOrigins,
        maxAge: cdk.Duration.hours(1),
      },
    });

    const integration = new apigatewayv2Integrations.HttpLambdaIntegration(
      'AdminIntegration',
      this.lambdaFunction
    );

    httpApi.addRoutes({
      path: '/admin/documents/presign',
      methods: [apigatewayv2.HttpMethod.POST],
      integration,
    });
    httpApi.addRoutes({
      path: '/admin/urls',
      methods: [apigatewayv2.HttpMethod.POST],
      integration,
    });
    httpApi.addRoutes({
      path: '/admin/documents',
      methods: [apigatewayv2.HttpMethod.GET],
      integration,
    });
    httpApi.addRoutes({
      path: '/admin/documents/{docId}',
      methods: [apigatewayv2.HttpMethod.GET, apigatewayv2.HttpMethod.DELETE],
      integration,
    });

    this.apiUrl = httpApi.apiEndpoint;
  }
}
