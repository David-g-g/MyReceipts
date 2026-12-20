import { Injectable, inject, signal } from '@angular/core';
import { DataService } from './data.service';
import type { Receipt, ReceiptStatus } from './models';

export type UploadStep = 'preparing' | 'uploading' | 'reading' | 'done' | 'error';

export interface Upload {
  key: number;
  name: string;
  step: UploadStep;
  thumb?: string;
  receiptId?: string;
  pdf?: boolean;
  /** Once read */
  status?: ReceiptStatus;
  receipt?: Receipt;
  /** The photo was uploaded before; this is the receipt it became */
  alreadyHave?: boolean;
  error?: string;
}

/** Longest side of the photo sent. Enough for small thermal print; Claude scales down anything larger */
const MAX_SIDE = 2400;
const POLL_MS = 3000;
/** Claude takes requests up to 32 MB, and base64 makes a file a third bigger */
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const CONCURRENT = 2;

/**
 * The upload queue. It lives in a service so uploads carry on while you look at other pages.
 */
@Injectable({ providedIn: 'root' })
export class UploadService {
  private data = inject(DataService);
  private next = 0;
  private waiting: { upload: Upload; file: File }[] = [];
  private running = 0;

  readonly uploads = signal<Upload[]>([]);

  add(files: File[]) {
    for (const file of files) {
      const upload: Upload = { key: this.next++, name: file.name, step: 'preparing', pdf: isPdf(file) };
      this.uploads.update((list) => [upload, ...list]);
      this.waiting.push({ upload, file });
    }
    this.pump();
  }

  clearFinished() {
    this.uploads.update((list) => list.filter((u) => u.step !== 'done' && u.step !== 'error'));
  }

  private pump() {
    while (this.running < CONCURRENT && this.waiting.length) {
      const { upload, file } = this.waiting.shift()!;
      this.running++;
      this.run(upload, file)
        .catch((e) => this.set(upload, { step: 'error', error: e instanceof Error ? e.message : String(e) }))
        .finally(() => {
          this.running--;
          this.pump();
        });
    }
  }

  private async run(upload: Upload, file: File) {
    const pdf = !!upload.pdf;
    if (pdf && file.size > MAX_PDF_BYTES) throw new Error('This PDF is over 20 MB, too big to read');
    const sha256 = await hash(file);
    // A PDF is sent as it is: its text is what makes it easy to read
    const body = pdf ? file : await toJpeg(file);
    this.set(upload, pdf ? { step: 'uploading' } : { thumb: URL.createObjectURL(body), step: 'uploading' });

    const created = await this.data.createUpload(sha256, pdf ? 'pdf' : 'jpeg');
    if ('duplicateOf' in created) {
      const id = created.duplicateOf;
      this.set(upload, { step: 'done', alreadyHave: true, receiptId: id, receipt: this.data.receipts().find((r) => r.id === id) });
      return;
    }
    const { id, uploadUrl } = created;
    this.set(upload, { receiptId: id });

    const put = await fetch(uploadUrl, { method: 'PUT', body, headers: { 'Content-Type': pdf ? 'application/pdf' : 'image/jpeg' } });
    if (!put.ok) throw new Error(`Upload failed (${put.status})`);
    this.set(upload, { step: 'reading' });

    // Reading takes 10-40 seconds; the Lambda gives up at 3 minutes
    for (const started = Date.now(); Date.now() - started < 4 * 60_000; ) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      const receipt = await this.data.receipt(id);
      if (!receipt) continue;
      if (receipt.status !== 'uploading' && receipt.status !== 'processing') {
        this.data.upsert(receipt);
        await this.data.reloadProducts();
        this.set(upload, { step: 'done', status: receipt.status, receipt, error: receipt.error });
        return;
      }
    }
    throw new Error('Still being read. It will appear under Receipts when it is done.');
  }

  private set(upload: Upload, change: Partial<Upload>) {
    Object.assign(upload, change);
    this.uploads.update((list) => list.map((u) => (u.key === upload.key ? { ...upload } : u)));
  }
}

async function hash(file: File) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
const isHeic = (file: File) => /image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);

/**
 * Every photo becomes a JPEG of at most MAX_SIDE pixels: smaller to upload, and the API does
 * not accept HEIC, which is what iPhones take. Safari decodes HEIC itself; elsewhere a WebAssembly
 * decoder is loaded, only when one is needed.
 */
async function toJpeg(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    if (!isHeic(file)) throw new Error('This file is not an image this browser can open');
    const { heicTo } = await import('heic-to');
    bitmap = await heicTo({ blob: file, type: 'bitmap' });
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not convert the photo'))), 'image/jpeg', 0.85),
  );
}
