// Reads a receipt once it lands in S3 (images/<id>.jpg, or .pdf), or again when the API asks
// ({ receiptId }). Claude transcribes it; the receipt is then checked against itself and against
// the receipts already stored, and its lines are linked to products.
import Anthropic from '@anthropic-ai/sdk';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import type { S3Event } from 'aws-lambda';
import { getReceipt, listProducts, listReceipts, putHash, putReceipt } from '../shared/db';
import { checkReceipt, extractReceipt } from '../shared/extract';
import type { Receipt } from '../shared/model';
import { linkProducts } from '../shared/products';

const BUCKET = process.env.IMAGES_BUCKET!;
const s3 = new S3Client({});
let client: Anthropic | undefined;

async function anthropic() {
  if (!client) {
    const res = await new SSMClient({}).send(new GetParameterCommand({ Name: process.env.ANTHROPIC_KEY_PARAM!, WithDecryption: true }));
    client = new Anthropic({ apiKey: res.Parameter!.Value!, maxRetries: 3 });
  }
  return client;
}

export async function handler(event: S3Event | { receiptId: string }) {
  const ids = 'receiptId' in event
    ? [event.receiptId]
    : event.Records.map((r) => decodeURIComponent(r.s3.object.key.replace(/\+/g, ' ')).match(/^images\/([^/]+)\.(?:jpg|pdf)$/)?.[1]).filter((id): id is string => !!id);
  for (const id of ids) await processReceipt(id);
}

async function processReceipt(id: string) {
  const receipt = await getReceipt(id);
  if (!receipt) return;
  await putReceipt({ ...receipt, status: 'processing', error: undefined });

  try {
    const object = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: receipt.imageKey }));
    const data = Buffer.from(await object.Body!.transformToByteArray()).toString('base64');
    const products = await listProducts();
    const x = await extractReceipt(await anthropic(), { data, mediaType: receipt.imageKey.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg' }, products);

    if (!x.isReceipt) {
      await putReceipt({ ...receipt, status: 'failed', error: 'This photo does not look like a receipt.', lines: [], issues: [] });
      return;
    }

    const store = x.store ?? 'Unknown shop';
    const lines = await linkProducts(store, x.lines, true);
    // A receipt without a readable date is dated when it was uploaded, not when it is read, so
    // reading it again later does not move it
    const dated = !!x.purchasedAt && !Number.isNaN(Date.parse(x.purchasedAt));
    const purchasedAt = dated ? x.purchasedAt! : londonTime(receipt.createdAt);
    const problems = checkReceipt({ ...x, purchasedAt, lines });
    // Claude's notes are shown but never decide the status: it notes something on most
    // receipts (where it found the transaction id, a faint digit it confirmed), and a receipt
    // that adds up should not wait for a look because of that
    const issues = [
      ...problems,
      ...(dated ? [] : ['No date could be read, so it is dated when it was uploaded.']),
      ...(x.notes ? [`Claude noted: ${x.notes}`] : []),
    ];

    const read: Receipt = {
      ...receipt,
      store,
      branch: x.branch,
      via: x.via,
      purchasedAt,
      currency: x.currency ?? 'GBP',
      total: x.total ?? undefined,
      itemCount: x.itemCount,
      transactionId: x.transactionId,
      lines,
      issues,
      duplicateOf: undefined,
      error: undefined,
    };
    const duplicate = findDuplicate(read, await listReceipts());
    read.status = duplicate ? 'duplicate' : problems.length ? 'review' : 'ready';
    read.duplicateOf = duplicate?.id;

    await putReceipt(read);
    await putHash(receipt.sha256, receipt.id);
  } catch (e) {
    console.error('Reading receipt failed', id, e);
    await putReceipt({ ...receipt, status: 'failed', error: e instanceof Error ? e.message : String(e) });
    // Rethrown so the failure alarm counts it
    throw e;
  }
}

/** The same sale photographed again: same till reference, or same shop, minute and total. */
function findDuplicate(r: Receipt, all: Receipt[]): Receipt | undefined {
  const minute = (s?: string) => s?.slice(0, 16);
  return all.find((o) =>
    o.id !== r.id &&
    (o.status === 'ready' || o.status === 'review') &&
    o.store === r.store &&
    ((!!r.transactionId && o.transactionId === r.transactionId) ||
      (!!r.purchasedAt && minute(o.purchasedAt) === minute(r.purchasedAt) && o.total === r.total)),
  );
}

// Receipt times are the shop's local time with no zone, so the fallback has to be too
function londonTime(iso: string) {
  return new Date(iso).toLocaleString('sv-SE', { timeZone: 'Europe/London' }).replace(' ', 'T');
}
