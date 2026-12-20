// Reads a receipt photo with Claude and checks the result against itself.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { CATEGORIES, type Product } from './model';

export const MODEL = 'claude-opus-5-5';

const LineSchema = z.object({
  text: z.string().describe('The line exactly as printed, without the price or any VAT marker'),
  kind: z.enum(['item', 'discount', 'other']),
  quantity: z.number().describe('1 unless the receipt shows a multiple; for goods sold by weight, 1'),
  unitPrice: z.number().nullable().describe('Price of one, when printed (2 @ 1.50) or the per-kg price for weighed goods'),
  weightKg: z.number().nullable(),
  amount: z.number().describe('What the line added to the bill; negative for discounts'),
  vatRate: z.number().nullable().describe('VAT rate in percent when the receipt says which rate applies'),
  productName: z.string().nullable().describe('Item lines only: the product a shopper would recognise'),
  category: z.enum(CATEGORIES).nullable(),
  size: z.string().nullable().describe('Pack size when printed or obvious, e.g. "4 pack", "620ml"'),
});

const ExtractionSchema = z.object({
  isReceipt: z.boolean(),
  store: z.string().nullable().describe('The chain, in its usual spelling: Waitrose, Tesco, Sainsbury\'s, Lidl, M&S'),
  branch: z.string().nullable(),
  via: z.string().nullable().describe('The delivery app the order went through when it is not the shop itself (Uber Eats, Deliveroo, Just Eat); null for a till receipt or the shop\'s own online order'),
  purchasedAt: z.string().nullable().describe('Local date and time printed on the receipt, ISO 8601 without zone'),
  currency: z.string().nullable().describe('ISO 4217 code'),
  transactionId: z.string().nullable().describe('The till transaction reference that identifies this sale, when printed'),
  itemCount: z.number().nullable().describe('The printed item count ("5 items"), if any'),
  total: z.number().nullable().describe('The amount due for the goods (balance due / total), before payment and change'),
  lines: z.array(LineSchema),
  notes: z.string().nullable().describe('Anything you could not read with confidence'),
});

export type Extraction = z.infer<typeof ExtractionSchema>;
export type ExtractedLine = z.infer<typeof LineSchema>;

const SYSTEM = `You read grocery receipts, as photos or as PDFs (e-receipts, online order confirmations), and transcribe them into structured data for a personal spending tracker.

Transcribe every purchased line, in printed order, including discounts, multi-buy savings and bag charges. Leave out payment, card, change, VAT summary and loyalty-points lines: they are not purchases.

How receipts are usually printed:
- A letter or symbol before or after a line (V, A, *) is a VAT code. In the UK, Waitrose prints V for 20% VAT; most food is 0%. Use the receipt's own VAT summary to work out which code means which rate.
- "2 @ 1.50" or "2 x 1.50" on its own line belongs to the line next to it: one line, quantity 2, unitPrice 1.50, amount 3.00.
- Weighed goods ("0.452 kg @ £2.50/kg") are one line: weightKg 0.452, unitPrice 2.50, amount as printed.
- A saving, offer or voucher printed under an item is its own line with kind "discount" and a negative amount.
- Dates are day first in the UK: 08/12/2026 is 8 December 2026.
- An online order is a receipt too. Transcribe what was charged: a substitute at the price charged for it, with only its own name as the text, nothing for an item that was unavailable, and delivery, service or bag charges as kind "other". Its date is the delivery date if there is one, otherwise the order date. Its total is the amount charged. When a delivery app sold it, the shop is the one it came from ("Waitrose", branch "Winchmore Hill") and the app goes in via; the app's fees are kind "other" and an order-wide promotion is a discount.

Check your reading before answering: the line amounts must add up to the total, and item quantities to the printed item count. If they do not, look again at the digits that are hard to read (0, 6, 8 and 9 are easy to confuse on thermal paper). If they still do not add up, give your best reading and say in notes what you could not resolve. Never invent a line to make the sums agree.

Product names: expand the till abbreviations into the name a shopper would recognise, keeping the brand and the range. WR is Waitrose, WR ESS is Essential Waitrose, OEP is Old El Paso, TIC is The Ice Co. "WR PLADY APPLES 4S" is "Waitrose Pink Lady Apples". When a known product below is the same product, use its name exactly as written, so prices can be compared over time. Do not put the pack size in the name; put it in size.

If the file is not a receipt, set isReceipt to false and leave the rest empty.`;

export async function extractReceipt(
  client: Anthropic,
  file: { data: string; mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf' },
  knownProducts: Pick<Product, 'name' | 'category'>[],
): Promise<Extraction> {
  const known = knownProducts.length
    ? `Known products:\n${knownProducts.map((p) => `- ${p.name} (${p.category})`).join('\n')}`
    : 'There are no known products yet.';

  // Claude reads a PDF's text and sees each page, so an e-receipt is read as reliably as a
  // clear photo, and a scanned PDF as well as the photo inside it
  const { data, mediaType } = file;
  const source =
    mediaType === 'application/pdf'
      ? { type: 'document' as const, source: { type: 'base64' as const, media_type: mediaType, data } }
      : { type: 'image' as const, source: { type: 'base64' as const, media_type: mediaType, data } };

  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    // A receipt is short, but the sums and the hard-to-read digits deserve some thought
    output_config: { effort: 'medium', format: betaZodOutputFormat(ExtractionSchema) },
    // Rerun on another model if a safety classifier ever declines a photo
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [
      {
        role: 'user',
        content: [
          source,
          { type: 'text', text: `${known}\n\nTranscribe this receipt.` },
        ],
      },
    ],
  });

  if (response.stop_reason === 'refusal') throw new Error('Claude declined to read this photo');
  if (response.stop_reason === 'max_tokens') throw new Error('The reading was cut off');
  if (!response.parsed_output) throw new Error('Claude did not return a receipt');
  return response.parsed_output;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** What doesn't add up, in words. Empty when the receipt agrees with itself. */
export function checkReceipt(r: {
  total?: number | null;
  itemCount?: number | null;
  purchasedAt?: string | null;
  store?: string | null;
  lines: { kind: string; quantity: number; amount: number }[];
}): string[] {
  const issues: string[] = [];
  if (!r.store) issues.push('The shop could not be read.');
  if (!r.purchasedAt || Number.isNaN(Date.parse(r.purchasedAt))) issues.push('The date could not be read.');
  if (r.total == null) {
    issues.push('The total could not be read.');
  } else {
    const sum = round2(r.lines.reduce((s, l) => s + l.amount, 0));
    if (Math.abs(sum - r.total) > 0.005) {
      issues.push(`The lines add up to ${sum.toFixed(2)} but the receipt says ${r.total.toFixed(2)}.`);
    }
  }
  if (r.itemCount != null) {
    const count = r.lines.filter((l) => l.kind === 'item').reduce((s, l) => s + l.quantity, 0);
    if (Math.abs(count - r.itemCount) > 0.001) {
      issues.push(`${count} items were read but the receipt says ${r.itemCount}.`);
    }
  }
  return issues;
}
