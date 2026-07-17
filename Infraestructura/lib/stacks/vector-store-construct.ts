import * as cdk from 'aws-cdk-lib';
import * as opensearchserverless from 'aws-cdk-lib/aws-opensearchserverless';
import { Construct } from 'constructs';

export interface VectorStoreConstructProps {
  /** IAM role ARN for the ingest Lambda - gets data access permissions. */
  ingestRoleArn: string;
  /** IAM role ARN for the query Lambda - gets data access permissions. */
  queryRoleArn: string;
  /** IAM role ARN for the admin Lambda - needed for deleteBySource (delete-by-query). */
  adminRoleArn: string;
  /** IAM role ARN for the MCP Lambda - gets data access permissions (search only). */
  mcpRoleArn: string;
  /** Name of the collection. Defaults to "talentohumano-vs". */
  collectionName?: string;
  /** Removal policy for the collection. Defaults to DESTROY (dev-friendly). Use RETAIN in prod. */
  removalPolicy?: cdk.RemovalPolicy;
}

/**
 * VectorStoreConstruct provisions an Amazon OpenSearch Serverless collection
 * of type VECTORSEARCH, along with the required security and access policies.
 *
 * Resources:
 * - Encryption policy (AWS owned key)
 * - Network policy (public access)
 * - Data access policy (ingest + query roles)
 * - OpenSearch Serverless collection
 */
export class VectorStoreConstruct extends Construct {
  /** The endpoint URL of the OpenSearch Serverless collection (https://...). */
  public readonly collectionEndpoint: string;

  /** The ARN of the collection. */
  public readonly collectionArn: string;

  /** The name of the collection. */
  public readonly collectionName: string;

  constructor(scope: Construct, id: string, props: VectorStoreConstructProps) {
    super(scope, id);

    const collectionName = props.collectionName ?? 'talentohumano-vs';
    this.collectionName = collectionName;

    // Encryption policy: use AWS owned key (simplest, no cost overhead)
    const encryptionPolicy = new opensearchserverless.CfnSecurityPolicy(
      this,
      'EncryptionPolicy',
      {
        name: `${collectionName}-enc`,
        type: 'encryption',
        policy: JSON.stringify({
          Rules: [
            {
              ResourceType: 'collection',
              Resource: [`collection/${collectionName}`],
            },
          ],
          AWSOwnedKey: true,
        }),
      }
    );

    // Network policy: public access (simplest for dev; switch to VPC for prod)
    const networkPolicy = new opensearchserverless.CfnSecurityPolicy(
      this,
      'NetworkPolicy',
      {
        name: `${collectionName}-net`,
        type: 'network',
        policy: JSON.stringify([
          {
            Rules: [
              {
                ResourceType: 'collection',
                Resource: [`collection/${collectionName}`],
              },
              {
                ResourceType: 'dashboard',
                Resource: [`collection/${collectionName}`],
              },
            ],
            AllowFromPublic: true,
          },
        ]),
      }
    );

    // Data access policy: grant ingest, query, admin, and MCP Lambda roles full CRUD access
    const dataAccessPolicy = new opensearchserverless.CfnAccessPolicy(
      this,
      'DataAccessPolicy',
      {
        name: `${collectionName}-access`,
        type: 'data',
        policy: JSON.stringify([
          {
            Rules: [
              {
                ResourceType: 'collection',
                Resource: [`collection/${collectionName}`],
                Permission: [
                  'aoss:CreateCollectionItems',
                  'aoss:DeleteCollectionItems',
                  'aoss:UpdateCollectionItems',
                  'aoss:DescribeCollectionItems',
                ],
              },
              {
                ResourceType: 'index',
                Resource: [`index/${collectionName}/*`],
                Permission: [
                  'aoss:CreateIndex',
                  'aoss:DeleteIndex',
                  'aoss:UpdateIndex',
                  'aoss:DescribeIndex',
                  'aoss:ReadDocument',
                  'aoss:WriteDocument',
                ],
              },
            ],
            Principal: [
              props.ingestRoleArn,
              props.queryRoleArn,
              props.adminRoleArn,
              props.mcpRoleArn,
            ],
          },
        ]),
      }
    );

    // The collection itself
    const collection = new opensearchserverless.CfnCollection(this, 'Collection', {
      name: collectionName,
      type: 'VECTORSEARCH',
      description:
        'Talento Humano vector store - almacena embeddings de documentos para búsqueda semántica',
    });

    // Policies must exist before the collection can be created
    collection.addDependency(encryptionPolicy);
    collection.addDependency(networkPolicy);
    collection.addDependency(dataAccessPolicy);

    collection.applyRemovalPolicy(props.removalPolicy ?? cdk.RemovalPolicy.DESTROY);

    this.collectionEndpoint = collection.attrCollectionEndpoint;
    this.collectionArn = collection.attrArn;
  }
}
