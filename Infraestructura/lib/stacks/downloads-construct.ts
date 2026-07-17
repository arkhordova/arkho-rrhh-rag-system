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

export interface DownloadsConstructProps {
  /** The S3 bucket where uploaded PDFs are stored. */
  documentsBucket: s3.IBucket;
  /** The DynamoDB table tracking document metadata (resolves docId -> s3Key). */
  documentsTable: dynamodb.ITable;
  /** CORS allowed origins. Defaults to all origins (*). */
  corsAllowedOrigins?: string[];
  /** IAM role to use for the Lambda. Must be in the same stack. */
  lambdaRole: iam.IRole;
}

/**
 * DownloadsConstruct provisions the public endpoint that turns a document's
 * `docId` into a fresh presigned S3 GET URL and 302-redirects to it, so the
 * chat web app and the MCP server can link to the original PDF behind the
 * private documents bucket.
 *
 * Read-only by design: the Lambda only needs `s3:GetObject` on the bucket and
 * read access to the documents table — no OpenSearch, no writes — so it does
 * not participate in the stack's deterministic-role-ARN pattern.
 *
 * Resources:
 * - NodejsFunction (bundled with esbuild)
 * - HTTP API Gateway with GET /documents/{docId}/download route
 * - IAM policies attached to the provided lambdaRole
 */
export class DownloadsConstruct extends Construct {
  /** The downloads Lambda function. */
  public readonly lambdaFunction: lambdaNodejs.NodejsFunction;

  /** The HTTP API Gateway URL. */
  public readonly apiUrl: string;

  constructor(scope: Construct, id: string, props: DownloadsConstructProps) {
    super(scope, id);

    const corsAllowedOrigins = props.corsAllowedOrigins ?? ['*'];

    // S3: read objects to presign GetObject. DynamoDB: resolve docId -> s3Key.
    props.documentsBucket.grantRead(props.lambdaRole);
    props.documentsTable.grantReadData(props.lambdaRole);

    this.lambdaFunction = new lambdaNodejs.NodejsFunction(this, 'DownloadsFunction', {
      functionName: 'talentohumano-downloads',
      description:
        'Descarga de documentos: resuelve docId -> URL prefirmada de S3 (GetObject) y redirige (302) para abrir el PDF original',
      runtime: lambda.Runtime.NODEJS_20_X,
      role: props.lambdaRole,
      entry: path.join(__dirname, '../../lambdas/downloads/index.ts'),
      handler: 'handler',
      timeout: cdk.Duration.seconds(30),
      memorySize: 256,
      bundling: {
        minify: false,
        sourceMap: true,
        target: 'node20',
        externalModules: [],
      },
      environment: {
        POWERTOOLS_SERVICE_NAME: 'talentohumano-downloads',
        LOG_LEVEL: 'INFO',
        DOCUMENTS_BUCKET_NAME: props.documentsBucket.bucketName,
        DOCUMENTS_TABLE_NAME: props.documentsTable.tableName,
        AWS_NODEJS_CONNECTION_REUSE_ENABLED: '1',
      },
    });

    const httpApi = new apigatewayv2.HttpApi(this, 'DownloadsApi', {
      apiName: 'talentohumano-downloads-api',
      description: 'Endpoint de descarga de documentos originales de Talento Humano',
      corsPreflight: {
        allowHeaders: ['Content-Type', 'Authorization'],
        allowMethods: [apigatewayv2.CorsHttpMethod.GET, apigatewayv2.CorsHttpMethod.OPTIONS],
        allowOrigins: corsAllowedOrigins,
        maxAge: cdk.Duration.hours(1),
      },
    });

    const integration = new apigatewayv2Integrations.HttpLambdaIntegration(
      'DownloadsIntegration',
      this.lambdaFunction
    );

    httpApi.addRoutes({
      path: '/documents/{docId}/download',
      methods: [apigatewayv2.HttpMethod.GET],
      integration,
    });

    this.apiUrl = httpApi.apiEndpoint;
  }
}
