/**
 * Data access for the talentohumano-documents DynamoDB table.
 *
 * Shared by the Ingest Lambda (writes ingestion status) and the Admin
 * Lambda (creates/lists/deletes document metadata for the admin console),
 * so both stay in sync on the same schema.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
  UpdateCommand,
  DeleteCommand,
  ScanCommand,
} from '@aws-sdk/lib-dynamodb';
import type { DocumentRecord, DocumentStatus, DocumentType } from './types';

export class DocumentsRepository {
  private readonly client: DynamoDBDocumentClient;
  private readonly tableName: string;

  constructor(tableName: string, region?: string) {
    this.tableName = tableName;
    this.client = DynamoDBDocumentClient.from(
      new DynamoDBClient({ region: region ?? process.env.AWS_REGION ?? 'us-east-1' })
    );
  }

  /** Creates a new document row with status PENDING. */
  async create(input: {
    docId: string;
    source: string;
    type: DocumentType;
    title?: string;
    s3Key?: string;
  }): Promise<DocumentRecord> {
    const now = new Date().toISOString();
    const record: DocumentRecord = {
      docId: input.docId,
      source: input.source,
      type: input.type,
      title: input.title,
      status: 'PENDING',
      s3Key: input.s3Key,
      createdAt: now,
      updatedAt: now,
    };

    await this.client.send(
      new PutCommand({
        TableName: this.tableName,
        Item: record,
      })
    );

    return record;
  }

  /** Updates a document's ingestion status, optionally recording chunk count or an error. */
  async updateStatus(
    docId: string,
    status: DocumentStatus,
    extra: { chunkCount?: number; error?: string } = {}
  ): Promise<void> {
    const setClauses = ['#status = :status', '#updatedAt = :updatedAt'];
    const names: Record<string, string> = { '#status': 'status', '#updatedAt': 'updatedAt' };
    const values: Record<string, unknown> = {
      ':status': status,
      ':updatedAt': new Date().toISOString(),
    };

    if (extra.chunkCount !== undefined) {
      setClauses.push('#chunkCount = :chunkCount');
      names['#chunkCount'] = 'chunkCount';
      values[':chunkCount'] = extra.chunkCount;
    }
    if (extra.error !== undefined) {
      setClauses.push('#error = :error');
      names['#error'] = 'error';
      values[':error'] = extra.error;
    }

    await this.client.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: { docId },
        UpdateExpression: `SET ${setClauses.join(', ')}`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
      })
    );
  }

  async get(docId: string): Promise<DocumentRecord | undefined> {
    const response = await this.client.send(
      new GetCommand({ TableName: this.tableName, Key: { docId } })
    );
    return response.Item as DocumentRecord | undefined;
  }

  /** Lists every document row. Acceptable as a Scan at the corpus size this table holds. */
  async list(): Promise<DocumentRecord[]> {
    const response = await this.client.send(new ScanCommand({ TableName: this.tableName }));
    return (response.Items ?? []) as DocumentRecord[];
  }

  async delete(docId: string): Promise<void> {
    await this.client.send(new DeleteCommand({ TableName: this.tableName, Key: { docId } }));
  }
}
