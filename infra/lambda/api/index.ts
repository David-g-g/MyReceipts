// API, behind CloudFront at /api/*. Only the one Cognito user exists, so a valid token is the
// whole of authorisation.
//   POST   /api/uploads                  { sha256 } -> { id, uploadUrl }, or 409 { duplicateOf } for a photo already read
//   GET    /api/receipts                 every receipt with its lines (the app does its sums in the browser)
//   GET    /api/receipts/{id}            one receipt, with a short-lived link to its photo
//   PUT    /api/receipts/{id}            your corrections; marks it ready
//   POST   /api/receipts/{id}/reprocess  reads the photo again
//   DELETE /api/receipts/{id}
//   GET    /api/products
//   PUT    /api/products/{id}            { name, category } renames; a name another product has merges the two
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import {
  deleteHash,
  deleteProduct,
  deleteReceipt,
  getHash,
  getReceipt,
  listAliases,
  listProducts,
  listReceipts,
  putMany,
  putProduct,
  putReceipt,
} from '../shared/db';
import { checkReceipt } from '../shared/extract';
import { CATEGORIES, type Category, type LineKind, type Receipt } from '../shared/model';
import { linkProducts, type LineToLink } from '../shared/products';

const BUCKET = process.env.IMAGES_BUCKET!;
const s3 = new S3Client({});
const lambda = new LambdaClient({});
const verifier = CognitoJwtVerifier.create({
  userPoolId: process.env.USER_POOL_ID!,
  // The pool's only client is the web app; naming it here would make a CloudFormation cycle
  clientId: null,
  tokenUse: 'access',
});

const ID = '([A-Za-z0-9_-]{1,100})';

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  try {
    const token = (event.headers.authorization ?? '').replace(/^Bearer /i, '');
    await verifier.verify(token);
  } catch {
    return json(401, { error: 'unauthorized' });
  }

  const method = event.requestContext.http.method;
  const path = event.rawPath.replace(/\/+$/, '');
  let m: RegExpMatchArray | null;

  try {
    if (method === 'POST' && path === '/api/uploads') return await createUpload(body(event));
    if (method === 'GET' && path === '/api/receipts') return json(200, await listReceipts());
    if (method === 'GET' && path === '/api/products') return json(200, await listProducts());

    if ((m = path.match(new RegExp(`^/api/receipts/${ID}/reprocess$`))) && method === 'POST') return await reprocess(m[1]);
    if ((m = path.match(new RegExp(`^/api/receipts/${ID}$`)))) {
      if (method === 'GET') return await showReceipt(m[1]);
      if (method === 'PUT') return await saveReceipt(m[1], body(event));
      if (method === 'DELETE') return await removeReceipt(m[1]);
    }
    if ((m = path.match(new RegExp(`^/api/products/${ID}$`))) && method === 'PUT') return await saveProduct(m[1], body(event));
  } catch (e) {
    if (e instanceof BadRequest) return json(400, { error: e.message });
    throw e;
  }
  return json(404, { error: 'not found' });
}

async function createUpload(b: any) {
  const sha256 = String(b.sha256 ?? '');
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new BadRequest('sha256 required');
  const existing = await getHash(sha256);
  if (existing && (await getReceipt(existing))) return json(409, { duplicateOf: existing });

  // A photo arrives as the JPEG the browser made of it; a PDF as it is
  const pdf = b.type === 'pdf';
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const receipt: Receipt = {
    id,
    status: 'uploading',
    createdAt: new Date().toISOString(),
    imageKey: `images/${id}.${pdf ? 'pdf' : 'jpg'}`,
    sha256,
    lines: [],
    issues: [],
  };
  await putReceipt(receipt);
  const uploadUrl = await getSignedUrl(s3, new PutObjectCommand({ Bucket: BUCKET, Key: receipt.imageKey, ContentType: pdf ? 'application/pdf' : 'image/jpeg' }), { expiresIn: 900 });
  return json(201, { id, uploadUrl });
}

async function showReceipt(id: string) {
  const receipt = await getReceipt(id);
  if (!receipt) return json(404, { error: 'not found' });
  const imageUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: receipt.imageKey }), { expiresIn: 3600 });
  return json(200, { ...receipt, imageUrl });
}

async function saveReceipt(id: string, b: any) {
  const receipt = await getReceipt(id);
  if (!receipt) return json(404, { error: 'not found' });

  const store = str(b.store, 'store');
  const purchasedAt = str(b.purchasedAt, 'purchasedAt');
  if (Number.isNaN(Date.parse(purchasedAt))) throw new BadRequest('purchasedAt is not a date');
  const total = num(b.total, 'total');
  if (!Array.isArray(b.lines)) throw new BadRequest('lines required');
  const lines: LineToLink[] = b.lines.map((l: any): LineToLink => {
    const kind: LineKind = ['item', 'discount', 'other'].includes(l.kind) ? l.kind : 'item';
    return {
      text: str(l.text, 'line text'),
      kind,
      quantity: num(l.quantity, 'quantity'),
      amount: num(l.amount, 'amount'),
      unitPrice: l.unitPrice == null || l.unitPrice === '' ? null : num(l.unitPrice, 'unitPrice'),
      weightKg: l.weightKg == null || l.weightKg === '' ? null : num(l.weightKg, 'weightKg'),
      vatRate: l.vatRate == null || l.vatRate === '' ? null : num(l.vatRate, 'vatRate'),
      productName: kind === 'item' && typeof l.productName === 'string' && l.productName.trim() ? l.productName : null,
      category: CATEGORIES.includes(l.category) ? (l.category as Category) : null,
    };
  });

  const linked = await linkProducts(store, lines, false);
  const saved: Receipt = {
    ...receipt,
    store: store.trim(),
    branch: typeof b.branch === 'string' && b.branch.trim() ? b.branch.trim() : null,
    via: typeof b.via === 'string' && b.via.trim() ? b.via.trim() : null,
    purchasedAt,
    total,
    itemCount: b.itemCount == null || b.itemCount === '' ? null : num(b.itemCount, 'itemCount'),
    lines: linked,
    // Kept so the receipt still says what doesn't add up, but your saving it is the confirmation
    issues: checkReceipt({ store, purchasedAt, total, itemCount: b.itemCount, lines: linked }),
    status: 'ready',
    duplicateOf: undefined,
    error: undefined,
  };
  await putReceipt(saved);
  return json(200, saved);
}

async function reprocess(id: string) {
  const receipt = await getReceipt(id);
  if (!receipt) return json(404, { error: 'not found' });
  if (receipt.status === 'uploading') throw new BadRequest('the photo has not arrived');
  await putReceipt({ ...receipt, status: 'processing' });
  await lambda.send(new InvokeCommand({
    FunctionName: process.env.PROCESS_FUNCTION!,
    InvocationType: 'Event',
    Payload: JSON.stringify({ receiptId: id }),
  }));
  return json(202, { ...receipt, status: 'processing' });
}

async function removeReceipt(id: string) {
  const receipt = await getReceipt(id);
  if (!receipt) return json(204);
  await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: receipt.imageKey }));
  // Only if the hash still points here: a duplicate photo's hash belongs to the receipt it duplicates
  if ((await getHash(receipt.sha256)) === id) await deleteHash(receipt.sha256);
  await deleteReceipt(id);
  return json(204);
}

async function saveProduct(id: string, b: any) {
  const products = await listProducts();
  const product = products.find((p) => p.id === id);
  if (!product) return json(404, { error: 'not found' });
  const name = str(b.name, 'name').trim().replace(/\s+/g, ' ');
  const category: Category = CATEGORIES.includes(b.category) ? b.category : product.category;

  const other = products.find((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase());
  if (!other) {
    const saved = { ...product, name, category };
    await putProduct(saved);
    return json(200, saved);
  }

  // Merge into the product that already has the name: every line and alias moves over
  const receipts = (await listReceipts()).filter((r) => r.lines.some((l) => l.productId === id));
  await putMany(receipts.map((r) => ({
    pk: 'RECEIPT',
    sk: r.id,
    ...r,
    lines: r.lines.map((l) => (l.productId === id ? { ...l, productId: other.id } : l)),
  })));
  const aliases = [...(await listAliases())].filter(([, pid]) => pid === id);
  await putMany(aliases.map(([sk]) => ({ pk: 'ALIAS', sk, productId: other.id })));
  await putProduct({ ...other, category });
  await deleteProduct(id);
  return json(200, { ...other, category, mergedFrom: id });
}

class BadRequest extends Error {}

function body(event: APIGatewayProxyEventV2): any {
  if (!event.body) return {};
  try {
    return JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body);
  } catch {
    throw new BadRequest('invalid JSON');
  }
}

function str(v: unknown, field: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new BadRequest(`${field} required`);
  return v;
}

function num(v: unknown, field: string): number {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new BadRequest(`${field} must be a number`);
  return n;
}

function json(statusCode: number, body?: unknown): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: body === undefined ? '' : JSON.stringify(body),
  };
}
