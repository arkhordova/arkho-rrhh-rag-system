import * as cdk from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import { Construct } from 'constructs';

export interface DocumentsTableConstructProps {
  /** Removal policy for the table. Defaults to DESTROY (dev-friendly). Use RETAIN in prod. */
  removalPolicy?: cdk.RemovalPolicy;
}

/**
 * DocumentsTableConstruct provisions the DynamoDB table that tracks the
 * ingestion status of documents (PDFs and URLs) submitted via the admin
 * console: source, type, status, chunk count, and any error.
 */
export class DocumentsTableConstruct extends Construct {
  public readonly table: dynamodb.Table;

  constructor(scope: Construct, id: string, props: DocumentsTableConstructProps = {}) {
    super(scope, id);

    this.table = new dynamodb.Table(this, 'DocumentsTable', {
      tableName: 'talentohumano-documents',
      partitionKey: { name: 'docId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: props.removalPolicy ?? cdk.RemovalPolicy.DESTROY,
    });
  }
}
