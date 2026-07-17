/**
 * CDK assertion tests for TalentoHumanoCoreStack.
 *
 * Verifies the infrastructure-as-code contract: security baseline (bucket
 * encryption/lockdown, AOSS collection type), resource wiring (S3
 * notifications, API routes, DynamoDB table), and the configurable
 * hardening knobs added in this phase (env-gated removal policies, CORS).
 * Also guards the circular-dependency workaround: the AOSS data-access
 * policy's Principal list must keep matching the four precomputed role ARNs.
 */
import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { TalentoHumanoCoreStack } from '../lib/talentohumano-core-stack';

const ACCOUNT = '123456789012';
const REGION = 'us-east-1';

function synthStack(props?: ConstructorParameters<typeof TalentoHumanoCoreStack>[2]) {
  const app = new cdk.App();
  const stack = new TalentoHumanoCoreStack(app, 'TestStack', {
    env: { account: ACCOUNT, region: REGION },
    ...props,
  });
  return Template.fromStack(stack);
}

describe('TalentoHumanoCoreStack (defaults / dev)', () => {
  const template = synthStack();

  it('creates an encrypted, fully public-access-blocked S3 bucket', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      BucketEncryption: {
        ServerSideEncryptionConfiguration: Match.arrayWith([
          Match.objectLike({
            ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' },
          }),
        ]),
      },
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
  });

  it('creates a VECTORSEARCH OpenSearch Serverless collection', () => {
    template.hasResourceProperties('AWS::OpenSearchServerless::Collection', {
      Type: 'VECTORSEARCH',
    });
  });

  it('creates the ingest, query, admin, and mcp Lambda roles with deterministic names', () => {
    for (const roleName of [
      `talentohumano-ingest-role-${REGION}`,
      `talentohumano-query-role-${REGION}`,
      `talentohumano-admin-role-${REGION}`,
      `talentohumano-mcp-role-${REGION}`,
    ]) {
      template.hasResourceProperties('AWS::IAM::Role', { RoleName: roleName });
    }
  });

  it('guards the circular-dependency workaround: AOSS data-access Principal matches the four role ARNs', () => {
    const policies = template.findResources('AWS::OpenSearchServerless::AccessPolicy', {
      Properties: { Type: 'data' },
    });
    const [policy] = Object.values(policies);
    const rules = JSON.parse(policy.Properties.Policy as string);

    expect(rules[0].Principal.sort()).toEqual(
      [
        `arn:aws:iam::${ACCOUNT}:role/talentohumano-ingest-role-${REGION}`,
        `arn:aws:iam::${ACCOUNT}:role/talentohumano-query-role-${REGION}`,
        `arn:aws:iam::${ACCOUNT}:role/talentohumano-admin-role-${REGION}`,
        `arn:aws:iam::${ACCOUNT}:role/talentohumano-mcp-role-${REGION}`,
      ].sort()
    );
  });

  it('wires S3 .md and .pdf uploads to the ingest Lambda', () => {
    template.hasResourceProperties('Custom::S3BucketNotifications', {
      NotificationConfiguration: {
        LambdaFunctionConfigurations: Match.arrayWith([
          Match.objectLike({
            Events: ['s3:ObjectCreated:*'],
            Filter: { Key: { FilterRules: [{ Name: 'suffix', Value: '.md' }] } },
          }),
          Match.objectLike({
            Events: ['s3:ObjectCreated:*'],
            Filter: { Key: { FilterRules: [{ Name: 'suffix', Value: '.pdf' }] } },
          }),
        ]),
      },
    });
  });

  it('exposes the chat POST /query route', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: 'POST /query' });
  });

  it('exposes all five admin routes', () => {
    for (const routeKey of [
      'POST /admin/documents/presign',
      'POST /admin/urls',
      'GET /admin/documents',
      'GET /admin/documents/{docId}',
      'DELETE /admin/documents/{docId}',
    ]) {
      template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: routeKey });
    }
  });

  it('exposes the MCP POST/GET/DELETE /mcp routes', () => {
    for (const routeKey of ['POST /mcp', 'GET /mcp', 'DELETE /mcp']) {
      template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: routeKey });
    }
  });

  it('exposes the downloads GET /documents/{docId}/download route', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'GET /documents/{docId}/download',
    });
  });

  it('passes the downloads API URL to the chat and MCP Lambdas as DOWNLOADS_BASE_URL', () => {
    for (const functionName of ['talentohumano-chat', 'talentohumano-mcp']) {
      template.hasResourceProperties('AWS::Lambda::Function', {
        FunctionName: functionName,
        Environment: {
          Variables: Match.objectLike({ DOWNLOADS_BASE_URL: Match.anyValue() }),
        },
      });
    }
  });

  it('the MCP Lambda has no LLM_MODEL_ID env var — it never generates text, only retrieves', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'talentohumano-mcp',
      Environment: {
        Variables: Match.not(Match.objectLike({ LLM_MODEL_ID: Match.anyValue() })),
      },
    });
  });

  it('creates the documents status table on demand billing', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'talentohumano-documents',
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: [{ AttributeName: 'docId', KeyType: 'HASH' }],
    });
  });

  it('defaults CORS to ["*"] on all four APIs', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Api', {
      CorsConfiguration: Match.objectLike({ AllowOrigins: ['*'] }),
    });
    const apis = template.findResources('AWS::ApiGatewayV2::Api');
    expect(Object.keys(apis)).toHaveLength(4);
  });

  it('defaults removal policies to DESTROY (dev-friendly)', () => {
    template.hasResource('AWS::S3::Bucket', { DeletionPolicy: 'Delete' });
    template.hasResource('AWS::DynamoDB::Table', { DeletionPolicy: 'Delete' });
    template.hasResource('AWS::OpenSearchServerless::Collection', { DeletionPolicy: 'Delete' });
  });
});

describe('TalentoHumanoCoreStack (environment: prod)', () => {
  const template = synthStack({ environment: 'prod' });

  it('retains the S3 bucket, DynamoDB table, and OpenSearch collection', () => {
    template.hasResource('AWS::S3::Bucket', { DeletionPolicy: 'Retain' });
    template.hasResource('AWS::DynamoDB::Table', { DeletionPolicy: 'Retain' });
    template.hasResource('AWS::OpenSearchServerless::Collection', { DeletionPolicy: 'Retain' });
  });

  it('disables autoDeleteObjects on the bucket (no delete-on-destroy custom resource)', () => {
    const cleanupResources = template.findResources('Custom::S3AutoDeleteObjects');
    expect(Object.keys(cleanupResources)).toHaveLength(0);
  });
});

describe('TalentoHumanoCoreStack (custom CORS)', () => {
  const corsOrigins = ['https://chat.example.com', 'https://admin.example.com'];
  const template = synthStack({ corsAllowedOrigins: corsOrigins });

  it('applies the custom CORS origins to all four APIs', () => {
    const apis = Object.values(template.findResources('AWS::ApiGatewayV2::Api'));
    expect(apis).toHaveLength(4);
    for (const api of apis) {
      expect(api.Properties.CorsConfiguration.AllowOrigins).toEqual(corsOrigins);
    }
  });
});
