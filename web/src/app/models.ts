// Copy of infra/lambda/shared/model.ts, the shapes the API returns: change both.

export const CATEGORIES = [
  'Fruit & veg',
  'Meat & fish',
  'Dairy & eggs',
  'Bakery',
  'Pantry',
  'Frozen',
  'Ready meals',
  'Snacks & sweets',
  'Drinks',
  'Alcohol',
  'Household',
  'Health & beauty',
  'Baby & pet',
  'Other',
] as const;
export type Category = (typeof CATEGORIES)[number];

/**
 * uploading: the API handed out an upload URL, the photo has not arrived yet
 * processing: the photo arrived and Claude is reading it
 * ready: read and every check passed, or you confirmed it
 * review: read, but a check failed (lines don't add up to the total, item count differs)
 * duplicate: the same receipt is already stored, from another photo
 * failed: could not be read at all
 */
export type ReceiptStatus = 'uploading' | 'processing' | 'ready' | 'review' | 'duplicate' | 'failed';

export type LineKind = 'item' | 'discount' | 'other';

export interface ReceiptLine {
  /** As printed, e.g. "WR ESS SPAGHETTI" */
  text: string;
  kind: LineKind;
  quantity: number;
  /** What the line cost in total, after any multiplication; negative for a discount */
  amount: number;
  /** Price of one, when printed (2 @ £1.50) or derivable */
  unitPrice: number | null;
  /** For goods sold by weight */
  weightKg: number | null;
  vatRate: number | null;
  /** Item lines only */
  productId: string | null;
}

export interface Receipt {
  id: string;
  status: ReceiptStatus;
  createdAt: string;
  imageKey: string;
  /** Of the uploaded photo, so the same file is never read twice */
  sha256: string;
  store?: string;
  branch?: string | null;
  /** The app an order went through when it is not the shop's own (Uber Eats): its prices are not the shelf's */
  via?: string | null;
  /** Local time as printed, ISO without zone: 2026-12-08T14:28:12 */
  purchasedAt?: string;
  currency?: string;
  total?: number;
  /** The "5 items" line, when printed */
  itemCount?: number | null;
  /** The till's own transaction reference, used to spot the same receipt photographed twice */
  transactionId?: string | null;
  lines: ReceiptLine[];
  /** Why it needs review, in words */
  issues: string[];
  duplicateOf?: string;
  error?: string;
}

export interface Product {
  id: string;
  name: string;
  category: Category;
  size?: string | null;
}

export interface ReceiptWithImage extends Receipt {
  imageUrl: string;
}
