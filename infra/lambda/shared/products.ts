// Links printed lines to products. The same product prints differently at different shops,
// and occasionally differently at the same one, so the link is remembered per shop and line text
// (an alias), and a correction made once applies to every later receipt.
import { aliasKey, createProduct, listAliases, listProducts, putAlias } from './db';
import { CATEGORIES, type Category, type LineKind, type Product, type ReceiptLine } from './model';

export interface LineToLink {
  text: string;
  kind: LineKind;
  quantity: number;
  amount: number;
  unitPrice: number | null;
  weightKg: number | null;
  vatRate: number | null;
  productName: string | null;
  category: Category | null;
  size?: string | null;
}

const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Ids come from the name, so two receipts processed at once that both meet a new product
 * create one product, not two.
 */
const productId = (name: string) =>
  nameKey(name).normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'product';

/**
 * preferAlias: when reading a new receipt, an existing alias beats Claude's suggestion, since
 * the alias is either an earlier suggestion or your correction. When you edit a receipt, the
 * name you typed wins and becomes the alias.
 */
export async function linkProducts(store: string, lines: LineToLink[], preferAlias: boolean): Promise<ReceiptLine[]> {
  const [products, aliases] = await Promise.all([listProducts(), listAliases()]);
  const byId = new Map(products.map((p) => [p.id, p]));
  const byName = new Map(products.map((p) => [nameKey(p.name), p]));

  const result: ReceiptLine[] = [];
  for (const l of lines) {
    let id: string | null = null;
    if (l.kind === 'item') {
      const key = aliasKey(store, l.text);
      const aliased = aliases.get(key);
      if (preferAlias && aliased && byId.has(aliased)) {
        id = aliased;
      } else if (l.productName?.trim()) {
        const product = await findOrCreate(l.productName, l.category, l.size ?? null, byName, byId);
        id = product.id;
        if (aliased !== id) {
          await putAlias(key, id);
          aliases.set(key, id);
        }
      } else if (aliased && byId.has(aliased)) {
        id = aliased;
      }
    }
    result.push({
      text: l.text.trim(),
      kind: l.kind,
      quantity: l.quantity,
      amount: l.amount,
      unitPrice: l.unitPrice,
      weightKg: l.weightKg,
      vatRate: l.vatRate,
      productId: id,
    });
  }
  return result;
}

async function findOrCreate(
  name: string,
  category: Category | null,
  size: string | null,
  byName: Map<string, Product>,
  byId: Map<string, Product>,
): Promise<Product> {
  const existing = byName.get(nameKey(name));
  if (existing) return existing;

  let id = productId(name);
  // A renamed product keeps its old id, so the id can be taken by a product of another name
  for (let n = 2; byId.has(id) && nameKey(byId.get(id)!.name) !== nameKey(name); n++) id = `${productId(name)}-${n}`;

  const product: Product = {
    id,
    name: name.trim().replace(/\s+/g, ' '),
    category: category && CATEGORIES.includes(category) ? category : 'Other',
    size,
  };
  // Lost a race with another receipt creating the same product: theirs is equivalent
  await createProduct(product);
  byName.set(nameKey(product.name), product);
  byId.set(product.id, product);
  return product;
}
