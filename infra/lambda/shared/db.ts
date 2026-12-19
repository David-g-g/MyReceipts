// One DynamoDB table, keyed pk + sk. Only one person uses the app, so there is no user in the key.
//   RECEIPT / <id>                 a receipt with its lines (a few KB; well under the 400 KB item limit)
//   PRODUCT / <id>                 a product, which many printed lines can point at
//   ALIAS   / <store>|<line text>  which product a printed line is, so a correction is remembered
//   HASH    / <sha256>             the receipt a photo became, so the same file is not read twice
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import type { Product, Receipt } from './model';

const TABLE = process.env.TABLE_NAME!;
export const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });

async function queryAll<T>(pk: string): Promise<(T & { sk: string })[]> {
  const items: (T & { sk: string })[] = [];
  let start: Record<string, any> | undefined;
  do {
    const res = await db.send(new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': pk },
      ExclusiveStartKey: start,
    }));
    items.push(...((res.Items ?? []) as (T & { sk: string })[]));
    start = res.LastEvaluatedKey;
  } while (start);
  return items;
}

const strip = <T>({ pk: _p, sk: _s, ...rest }: any): T => rest as T;

export async function getReceipt(id: string) {
  const res = await db.send(new GetCommand({ TableName: TABLE, Key: { pk: 'RECEIPT', sk: id } }));
  return res.Item ? strip<Receipt>(res.Item) : undefined;
}
export const putReceipt = (r: Receipt) => db.send(new PutCommand({ TableName: TABLE, Item: { pk: 'RECEIPT', sk: r.id, ...r } }));
export const deleteReceipt = (id: string) => db.send(new DeleteCommand({ TableName: TABLE, Key: { pk: 'RECEIPT', sk: id } }));
export const listReceipts = async () => (await queryAll<Receipt>('RECEIPT')).map((i) => strip<Receipt>(i));

export const listProducts = async () => (await queryAll<Product>('PRODUCT')).map((i) => strip<Product>(i));
export const putProduct = (p: Product) => db.send(new PutCommand({ TableName: TABLE, Item: { pk: 'PRODUCT', sk: p.id, ...p } }));
export const deleteProduct = (id: string) => db.send(new DeleteCommand({ TableName: TABLE, Key: { pk: 'PRODUCT', sk: id } }));

/** Creates the product unless one with this id already exists; false if it did. */
export async function createProduct(p: Product): Promise<boolean> {
  try {
    await db.send(new PutCommand({
      TableName: TABLE,
      Item: { pk: 'PRODUCT', sk: p.id, ...p },
      ConditionExpression: 'attribute_not_exists(pk)',
    }));
    return true;
  } catch (e: any) {
    if (e?.name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

export const aliasKey = (store: string, text: string) =>
  `${store.trim().toLowerCase()}|${text.trim().replace(/\s+/g, ' ').toUpperCase()}`;

export async function listAliases(): Promise<Map<string, string>> {
  const items = await queryAll<{ productId: string }>('ALIAS');
  return new Map(items.map((i) => [i.sk, i.productId]));
}
export const putAlias = (key: string, productId: string) =>
  db.send(new PutCommand({ TableName: TABLE, Item: { pk: 'ALIAS', sk: key, productId } }));

export async function getHash(sha256: string) {
  const res = await db.send(new GetCommand({ TableName: TABLE, Key: { pk: 'HASH', sk: sha256 } }));
  return res.Item?.['receiptId'] as string | undefined;
}
export const putHash = (sha256: string, receiptId: string) =>
  db.send(new PutCommand({ TableName: TABLE, Item: { pk: 'HASH', sk: sha256, receiptId } }));
export const deleteHash = (sha256: string) => db.send(new DeleteCommand({ TableName: TABLE, Key: { pk: 'HASH', sk: sha256 } }));

export async function putMany(items: Record<string, any>[]) {
  for (let i = 0; i < items.length; i += 25) {
    let pending: any[] = items.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } }));
    while (pending.length) {
      const res = await db.send(new BatchWriteCommand({ RequestItems: { [TABLE]: pending } }));
      pending = res.UnprocessedItems?.[TABLE] ?? [];
    }
  }
}
export const tableName = TABLE;
