// Reads receipt photos on this machine with the same prompt the app uses, and prints what it
// read and whether it adds up - for trying prompt changes without deploying.
//   npm run extract -- ~/Downloads/receipt1.jpg ~/Downloads/receipt2.jpg
// Needs ANTHROPIC_API_KEY in the environment. JPEG, PNG, WebP or PDF: convert a HEIC first with
//   sips -s format jpeg -Z 2400 in.HEIC --out out.jpg
import { readFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { checkReceipt, extractReceipt } from '../lambda/shared/extract';

async function main() {
  const files = process.argv.slice(2);
  if (!files.length) throw new Error('Give one or more image paths');
  const client = new Anthropic();
  for (const file of files) {
    const lower = file.toLowerCase();
    const mediaType = lower.endsWith('.pdf') ? 'application/pdf' : lower.endsWith('.png') ? 'image/png' : file.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg';
    const started = Date.now();
    const x = await extractReceipt(client, { data: readFileSync(file).toString('base64'), mediaType }, []);
    console.log(`\n=== ${file} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    console.log(`${x.store} ${x.branch ?? ''}${x.via ? ` via ${x.via}` : ''} | ${x.purchasedAt} | total ${x.total} | ${x.itemCount ?? '?'} items | txn ${x.transactionId}`);
    for (const l of x.lines) {
      console.log(`  ${l.kind.padEnd(8)} ${l.text.padEnd(28)} ${String(l.quantity).padStart(3)} ${l.amount.toFixed(2).padStart(7)}  -> ${l.productName ?? ''} [${l.category ?? ''}${l.size ? `, ${l.size}` : ''}]`);
    }
    const issues = checkReceipt(x);
    console.log(issues.length ? `  ISSUES: ${issues.join(' ')}` : '  Adds up.');
    if (x.notes) console.log(`  Notes: ${x.notes}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
