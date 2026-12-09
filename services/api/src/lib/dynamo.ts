import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
  QueryCommand,
  type GetCommandInput,
  type PutCommandInput,
  type UpdateCommandInput,
  type QueryCommandInput,
} from "@aws-sdk/lib-dynamodb";

const client = new DynamoDBClient({});
export const doc = DynamoDBDocumentClient.from(client);

export const TABLE_NAME = process.env.TABLE_NAME ?? "FlashPay";

export function getItem(key: GetCommandInput["Key"]) {
  return doc.send(new GetCommand({ TableName: TABLE_NAME, Key: key }));
}

export function putItem(params: Omit<PutCommandInput, "TableName">) {
  return doc.send(new PutCommand({ TableName: TABLE_NAME, ...params }));
}

export function updateItem(params: Omit<UpdateCommandInput, "TableName">) {
  return doc.send(new UpdateCommand({ TableName: TABLE_NAME, ...params }));
}

export function queryItems(params: Omit<QueryCommandInput, "TableName">) {
  return doc.send(new QueryCommand({ TableName: TABLE_NAME, ...params }));
}

/** Error lanzado por el SDK cuando una escritura condicional (ConditionExpression) falla. */
export function isConditionalCheckFailed(err: unknown): boolean {
  return err instanceof Error && err.name === "ConditionalCheckFailedException";
}
