// The sums behind every page. All of it runs in the browser over the full list of receipts:
// years of grocery shopping is a few thousand lines, which is nothing to add up.
import { monthKey, parseLocal } from './format';
import type { Category, Product, Receipt } from './models';

/** Receipts that count towards spending: read (or confirmed), and not a copy of another */
export const counted = (receipts: Receipt[]) =>
  receipts.filter((r) => (r.status === 'ready' || r.status === 'review') && r.purchasedAt && r.total != null);

export type Period = 'month' | '3m' | '12m' | 'all';
export const PERIODS: { id: Period; label: string }[] = [
  { id: 'month', label: 'This month' },
  { id: '3m', label: '3 months' },
  { id: '12m', label: '12 months' },
  { id: 'all', label: 'All time' },
];

/** [from, to) for the period, and for the same length of time just before it */
export function periodRange(period: Period, now = new Date()): { from: Date | null; to: Date; prevFrom: Date | null } {
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const months = period === 'month' ? 1 : period === '3m' ? 3 : period === '12m' ? 12 : null;
  if (!months) return { from: null, to, prevFrom: null };
  const from = new Date(now.getFullYear(), now.getMonth() + 1 - months, 1);
  const prevFrom = new Date(now.getFullYear(), now.getMonth() + 1 - 2 * months, 1);
  return { from, to, prevFrom };
}

export const inRange = (r: Receipt, from: Date | null, to: Date) => {
  const d = parseLocal(r.purchasedAt!);
  return (!from || d >= from) && d < to;
};

export const sumTotals = (receipts: Receipt[]) => receipts.reduce((s, r) => s + (r.total ?? 0), 0);

export function monthlyTotals(receipts: Receipt[], months = 12, now = new Date()) {
  const keys: string[] = [];
  for (let i = months - 1; i >= 0; i--) keys.push(monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  const totals = new Map(keys.map((k) => [k, { total: 0, trips: 0 }]));
  for (const r of receipts) {
    const t = totals.get(r.purchasedAt!.slice(0, 7));
    if (t) {
      t.total += r.total ?? 0;
      t.trips++;
    }
  }
  return keys.map((key) => ({ key, ...totals.get(key)! }));
}

/**
 * Spending split by category. A discount counts against the item printed above it, and other
 * lines (bags, deposits, fees) go to Other, as does a discount after them: that is an order-wide
 * promotion, not a saving on the last item. So the categories add up to what was paid.
 */
export function byCategory(receipts: Receipt[], products: Map<string, Product>) {
  const totals = new Map<Category, number>();
  for (const r of receipts) {
    let last: Category = 'Other';
    for (const l of r.lines) {
      let c: Category = 'Other';
      if (l.kind === 'item') c = last = (l.productId && products.get(l.productId)?.category) || 'Other';
      else if (l.kind === 'discount') c = last;
      else last = 'Other';
      totals.set(c, (totals.get(c) ?? 0) + l.amount);
    }
  }
  return [...totals].map(([category, total]) => ({ category, total })).filter((c) => Math.abs(c.total) >= 0.005).sort((a, b) => b.total - a.total);
}

export function byStore(receipts: Receipt[]) {
  const totals = new Map<string, { total: number; trips: number }>();
  for (const r of receipts) {
    const t = totals.get(r.store!) ?? { total: 0, trips: 0 };
    t.total += r.total ?? 0;
    t.trips++;
    totals.set(r.store!, t);
  }
  return [...totals].map(([store, t]) => ({ store, ...t })).sort((a, b) => b.total - a.total);
}

export function topProducts(receipts: Receipt[], products: Map<string, Product>, limit = 10) {
  const totals = new Map<string, { total: number; count: number }>();
  for (const r of receipts) {
    for (const l of r.lines) {
      if (l.kind !== 'item' || !l.productId) continue;
      const t = totals.get(l.productId) ?? { total: 0, count: 0 };
      t.total += l.amount;
      t.count += l.weightKg ? 1 : l.quantity;
      totals.set(l.productId, t);
    }
  }
  return [...totals]
    .filter(([id]) => products.has(id))
    .map(([id, t]) => ({ product: products.get(id)!, ...t }))
    .sort((a, b) => b.total - a.total)
    .slice(0, limit);
}

export interface PricePoint {
  date: string;
  store: string;
  receiptId: string;
  /** Shelf price of one, or per kg for weighed goods; discounts printed below are not taken off */
  price: number;
  perKg: boolean;
  quantity: number;
  amount: number;
}

/**
 * Every purchase of every product, oldest first, keyed by product id. An order through a delivery
 * app counts as a shop of its own, so its markup never reads as the shop raising a price.
 */
export function priceHistory(receipts: Receipt[]): Map<string, PricePoint[]> {
  const history = new Map<string, PricePoint[]>();
  for (const r of receipts) {
    for (const l of r.lines) {
      if (l.kind !== 'item' || !l.productId || l.amount <= 0) continue;
      const perKg = !!l.weightKg;
      const price = perKg ? (l.unitPrice ?? l.amount / l.weightKg!) : (l.unitPrice ?? l.amount / (l.quantity || 1));
      const points = history.get(l.productId) ?? [];
      points.push({ date: r.purchasedAt!, store: r.via ? `${r.store} via ${r.via}` : r.store!, receiptId: r.id, price: Math.round(price * 100) / 100, perKg, quantity: l.quantity, amount: l.amount });
      history.set(l.productId, points);
    }
  }
  for (const points of history.values()) points.sort((a, b) => a.date.localeCompare(b.date));
  return history;
}

export interface PriceChange {
  product: Product;
  store: string;
  from: number;
  to: number;
  change: number;
  /** When the new price was first paid */
  date: string;
  previousDate: string;
  perKg: boolean;
}

/**
 * The latest change in each product's price at each shop: the last purchase compared with the
 * one before it there. Comparing across shops would call a cheaper shop a price drop.
 */
export function priceChanges(history: Map<string, PricePoint[]>, products: Map<string, Product>): PriceChange[] {
  const changes: PriceChange[] = [];
  for (const [id, points] of history) {
    const product = products.get(id);
    if (!product) continue;
    const stores = new Set(points.map((p) => p.store));
    for (const store of stores) {
      const here = points.filter((p) => p.store === store);
      // Walking back from the latest, the first difference found is the latest change, and
      // here[i] the first purchase at the current price
      for (let i = here.length - 1; i > 0; i--) {
        if (here[i].price !== here[i - 1].price) {
          changes.push({
            product,
            store,
            from: here[i - 1].price,
            to: here[i].price,
            change: (here[i].price - here[i - 1].price) / here[i - 1].price,
            date: here[i].date,
            previousDate: here[i - 1].date,
            perKg: here[i].perKg,
          });
          break;
        }
      }
    }
  }
  return changes.sort((a, b) => b.date.localeCompare(a.date));
}
