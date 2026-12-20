import { Injectable, computed, inject, signal } from '@angular/core';
import { counted, priceChanges, priceHistory } from './analytics';
import { AuthService } from './auth.service';
import type { Category, Product, Receipt, ReceiptWithImage } from './models';

export interface LineEdit {
  text: string;
  kind: 'item' | 'discount' | 'other';
  quantity: number;
  amount: number;
  unitPrice: number | null;
  weightKg: number | null;
  vatRate: number | null;
  productName: string;
  category: Category | '';
}

export interface ReceiptEdit {
  store: string;
  branch: string;
  via: string;
  purchasedAt: string;
  total: number;
  itemCount: number | null;
  lines: LineEdit[];
}

/** Every receipt and product, loaded once and kept current as you change them. */
@Injectable({ providedIn: 'root' })
export class DataService {
  private auth = inject(AuthService);

  readonly receipts = signal<Receipt[]>([]);
  readonly products = signal<Product[]>([]);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);

  readonly productById = computed(() => new Map(this.products().map((p) => [p.id, p])));
  readonly counted = computed(() => counted(this.receipts()));
  readonly history = computed(() => priceHistory(this.counted()));
  readonly changes = computed(() => priceChanges(this.history(), this.productById()));
  readonly stores = computed(() => [...new Set(this.counted().map((r) => r.store!))].sort());

  private loading?: Promise<void>;

  load(force = false) {
    if (!this.loading || force) {
      this.loading = (async () => {
        try {
          const [receipts, products] = await Promise.all([this.get<Receipt[]>('/api/receipts'), this.get<Product[]>('/api/products')]);
          if (receipts) this.receipts.set(receipts);
          if (products) this.products.set(products);
          this.loaded.set(true);
          this.error.set(null);
        } catch (e) {
          this.error.set('Could not load your receipts. Check your connection and try again.');
          this.loading = undefined;
        }
      })();
    }
    return this.loading;
  }

  /** Where to upload a photo, or the receipt it already became */
  async createUpload(sha256: string, type: 'jpeg' | 'pdf'): Promise<{ id: string; uploadUrl: string } | { duplicateOf: string }> {
    const res = await this.auth.api('POST', '/api/uploads', { sha256, type });
    if (!res) throw new Error('Signed out');
    if (res.status === 409) return res.json();
    if (!res.ok) throw new Error(`Upload refused (${res.status})`);
    return res.json();
  }

  async receipt(id: string) {
    return this.get<ReceiptWithImage>(`/api/receipts/${id}`);
  }

  /** Replaces one receipt in the list with a fresher copy */
  upsert(r: Receipt) {
    const { imageUrl: _, ...receipt } = r as ReceiptWithImage;
    this.receipts.update((list) => {
      const i = list.findIndex((x) => x.id === receipt.id);
      return i < 0 ? [receipt, ...list] : list.map((x, j) => (j === i ? receipt : x));
    });
  }

  async save(id: string, edit: ReceiptEdit) {
    const saved = await this.send<Receipt>('PUT', `/api/receipts/${id}`, edit);
    // Saving can create products
    await this.reloadProducts();
    this.upsert(saved);
    return saved;
  }

  async reprocess(id: string) {
    const r = await this.send<Receipt>('POST', `/api/receipts/${id}/reprocess`);
    this.upsert(r);
    return r;
  }

  async remove(id: string) {
    await this.send('DELETE', `/api/receipts/${id}`);
    this.receipts.update((list) => list.filter((r) => r.id !== id));
  }

  /** Renames a product; a name another product already has merges the two. Returns the product that remains. */
  async saveProduct(id: string, name: string, category: Category) {
    const saved = await this.send<Product & { mergedFrom?: string }>('PUT', `/api/products/${id}`, { name, category });
    if (saved.mergedFrom) await this.load(true);
    else this.products.update((list) => list.map((p) => (p.id === id ? saved : p)));
    return saved;
  }

  async reloadProducts() {
    const products = await this.get<Product[]>('/api/products');
    if (products) this.products.set(products);
  }

  async get<T>(url: string): Promise<T | null> {
    const res = await this.auth.api('GET', url);
    if (!res) return null;
    if (!res.ok) throw new Error(`${res.status}`);
    return res.json();
  }

  async send<T>(method: string, url: string, body?: unknown): Promise<T> {
    const res = await this.auth.api(method, url, body);
    if (!res) throw new Error('Signed out');
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      throw new Error(detail?.error ?? `Request failed (${res.status})`);
    }
    return res.status === 204 ? (undefined as T) : res.json();
  }
}
