import * as cdk from 'aws-cdk-lib';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

export interface StorageConstructProps {
  /** Optional prefix for the bucket name. Defaults to "talentohumano-docs". */
  bucketNamePrefix?: string;
  /** AWS account ID (used to build the bucket name). */
  account: string;
  /** AWS region (used to build the bucket name). */
  region: string;
  /** Removal policy for the bucket. Defaults to DESTROY (dev-friendly). Use RETAIN in prod. */
  removalPolicy?: cdk.RemovalPolicy;
  /** Whether to auto-delete objects on stack deletion. Defaults to true. Set false in prod. */
  autoDeleteObjects?: boolean;
  /** CORS origins allowed to PUT via the admin console's presigned upload URL. Defaults to ["*"]. */
  corsAllowedOrigins?: string[];
}

/**
 * StorageConstruct provisions the S3 bucket used to store source documents
 * (markdown and PDF files) for the RAG pipeline.
 *
 * Resources:
 * - S3 bucket: versioned, SSE-S3 encrypted, all public access blocked.
 * - Lifecycle rule: transition objects to Infrequent Access after 90 days.
 */
export class StorageConstruct extends Construct {
  /** The S3 bucket where documents are stored. */
  public readonly bucket: s3.Bucket;

  constructor(scope: Construct, id: string, props: StorageConstructProps) {
    super(scope, id);

    const prefix = props.bucketNamePrefix ?? 'talentohumano-docs';
    const removalPolicy = props.removalPolicy ?? cdk.RemovalPolicy.DESTROY;
    const corsAllowedOrigins = props.corsAllowedOrigins ?? ['*'];

    this.bucket = new s3.Bucket(this, 'DocumentsBucket', {
      bucketName: `${prefix}-${props.account}-${props.region}`,
      versioned: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy,
      autoDeleteObjects: props.autoDeleteObjects ?? true,
      lifecycleRules: [
        {
          id: 'transition-to-ia',
          enabled: true,
          transitions: [
            {
              storageClass: s3.StorageClass.INFREQUENT_ACCESS,
              transitionAfter: cdk.Duration.days(90),
            },
          ],
        },
      ],
      // Allows the admin console to upload PDFs directly via a presigned PUT
      // URL. Origins are permissive for now (no login yet); pass
      // corsAllowedOrigins once the admin app's Amplify domain is known.
      cors: [
        {
          allowedMethods: [s3.HttpMethods.PUT],
          allowedOrigins: corsAllowedOrigins,
          allowedHeaders: ['*'],
          maxAge: 3600,
        },
      ],
    });
  }
}
