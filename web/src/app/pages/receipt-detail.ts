import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { DataService, type LineEdit, type ReceiptEdit } from '../data.service';
import { day, dayTime, money } from '../format';
import { Icon } from '../icon';
import { CATEGORIES, type ReceiptWithImage } from '../models';
import { StatusChip } from '../status-chip';

@Component({
  selector: 'app-receipt-detail',
  imports: [RouterLink, FormsModule, Icon, StatusChip],
  template: `
    <div class="page">
      <div class="page-head">
        <a class="btn ghost back" routerLink="/receipts"><app-icon name="back" [size]="18" /> Receipts</a>
        @if (receipt(); as r) {
          <div class="actions">
            @if (!editing() && r.status !== 'uploading' && r.status !== 'processing') {
              <button class="btn" (click)="startEdit()"><app-icon name="edit" [size]="16" /> Edit</button>
              <button class="btn" (click)="reprocess()" [disabled]="busy()"><app-icon name="refresh" [size]="16" /> Read again</button>
            }
            <button class="btn danger" (click)="remove()" [disabled]="busy()">
              <app-icon name="trash" [size]="16" /> {{ confirmDelete() ? 'Really delete?' : 'Delete' }}
            </button>
          </div>
        }
      </div>

      @if (notFound()) {
        <div class="card empty">This receipt no longer exists.</div>
      } @else if (receipt(); as r) {
        <div class="layout">
          <div class="photo card">
            @if (pdfUrl(); as url) {
              <iframe [src]="url" title="The receipt PDF"></iframe>
              <a class="btn ghost open" [href]="r.imageUrl" target="_blank" rel="noopener">Open the PDF</a>
            } @else {
              <a [href]="r.imageUrl" target="_blank" rel="noopener" title="Open full size">
                <img [src]="r.imageUrl" alt="Photo of the receipt" />
              </a>
            }
          </div>

          <div class="body">
            <div class="card head">
              <div class="title-row">
                <div>
                  <h1>{{ r.store || 'Receipt' }}</h1>
                  <div class="muted">{{ r.branch }}@if (r.via) { via {{ r.via }} }@if ((r.branch || r.via) && r.purchasedAt) { · }{{ dayTime(r.purchasedAt) }}</div>
                </div>
                <app-status-chip [status]="r.status" />
              </div>
              @if (r.total != null) { <div class="total">{{ money(r.total, r.currency) }}</div> }

              @switch (r.status) {
                @case ('processing') { <p class="note info"><app-icon name="spinner" [size]="16" /> Reading the receipt. This takes up to a minute.</p> }
                @case ('uploading') { <p class="note warn">The photo never finished uploading. Delete this and add it again.</p> }
                @case ('failed') { <p class="note bad">{{ r.error || 'The receipt could not be read.' }}</p> }
                @case ('duplicate') {
                  <div class="note">
                    This looks like a receipt you already have.
                    <a class="link" [routerLink]="['/receipts', r.duplicateOf]">See the other one</a>.
                    <div class="note-actions">
                      <button class="btn danger" (click)="remove(true)">Delete this copy</button>
                      <button class="btn" (click)="keep()">It's a different receipt</button>
                    </div>
                  </div>
                }
              }
              @if (r.issues.length && (r.status === 'review' || r.status === 'ready')) {
                <div class="note" [class.warn]="r.status === 'review'">
                  @for (i of r.issues; track i) { <div>{{ i }}</div> }
                  @if (r.status === 'review') {
                    <div class="note-actions">
                      <button class="btn" (click)="startEdit()"><app-icon name="edit" [size]="16" /> Fix it</button>
                      <button class="btn" (click)="keep()">It's right</button>
                    </div>
                  }
                </div>
              }
              @if (error()) { <p class="note bad">{{ error() }}</p> }
            </div>

            @if (editing() && form) {
              <div class="card edit">
                <div class="fields">
                  <label>Shop <input class="input" [(ngModel)]="form.store" /></label>
                  <label>Branch <input class="input" [(ngModel)]="form.branch" /></label>
                  <label>Bought through <input class="input" placeholder="In the shop" [(ngModel)]="form.via" /></label>
                  <label>Date and time <input class="input" type="datetime-local" step="1" [(ngModel)]="form.purchasedAt" /></label>
                  <label>Total <input class="input num" type="number" step="0.01" [(ngModel)]="form.total" /></label>
                  <label>Printed item count <input class="input num" type="number" [(ngModel)]="form.itemCount" /></label>
                </div>

                <datalist id="product-names">
                  @for (p of data.products(); track p.id) { <option [value]="p.name"></option> }
                </datalist>

                @for (l of form.lines; track $index; let i = $index) {
                  <div class="edit-line">
                    <div class="edit-line-top">
                      <input class="input printed" [(ngModel)]="l.text" placeholder="As printed" aria-label="As printed" />
                      <select class="input kind" [(ngModel)]="l.kind" aria-label="Kind">
                        <option value="item">Item</option>
                        <option value="discount">Discount</option>
                        <option value="other">Other</option>
                      </select>
                      <input class="input qty num" type="number" step="any" [(ngModel)]="l.quantity" aria-label="Quantity" title="Quantity" />
                      <input class="input amount num" type="number" step="0.01" [(ngModel)]="l.amount" aria-label="Amount" title="Amount" />
                      <button class="btn ghost icon-btn" (click)="removeLine(i)" title="Remove line"><app-icon name="x" [size]="16" /></button>
                    </div>
                    @if (l.kind === 'item') {
                      <div class="edit-line-bottom">
                        <input class="input" [(ngModel)]="l.productName" list="product-names" placeholder="Product" aria-label="Product" (change)="fillCategory(l)" />
                        <select class="input" [(ngModel)]="l.category" aria-label="Category">
                          <option value="">Category…</option>
                          @for (c of CATEGORIES; track c) { <option [value]="c">{{ c }}</option> }
                        </select>
                      </div>
                    }
                  </div>
                }
                <button class="btn ghost" (click)="addLine()"><app-icon name="plus" [size]="16" /> Add line</button>

                <div class="edit-foot">
                  <div [class.mismatch]="mismatch()">Lines add up to <strong class="num">{{ money(lineSum()) }}</strong>
                    @if (mismatch()) { , not {{ money(form.total) }} }</div>
                  <div class="actions">
                    <button class="btn" (click)="editing.set(false)">Cancel</button>
                    <button class="btn primary" (click)="save()" [disabled]="busy()">Save</button>
                  </div>
                </div>
              </div>
            } @else if (r.lines.length) {
              <div class="card lines">
                @for (l of r.lines; track $index) {
                  <div class="line" [class.discount]="l.kind === 'discount'">
                    <div class="grow">
                      @if (l.productId && products().get(l.productId); as p) {
                        <a class="product" [routerLink]="['/prices', p.id]">{{ p.name }}</a>
                        <div class="printed muted small">{{ l.text }} · {{ p.category }}</div>
                      } @else {
                        <div>{{ l.text }}</div>
                      }
                    </div>
                    <div class="right">
                      <div class="num">{{ money(l.amount, r.currency) }}</div>
                      @if (l.weightKg) {
                        <div class="muted small num">{{ l.weightKg }} kg @ {{ money(l.unitPrice) }}/kg</div>
                      } @else if (l.quantity !== 1) {
                        <div class="muted small num">{{ l.quantity }} × {{ money(l.unitPrice ?? l.amount / l.quantity) }}</div>
                      }
                    </div>
                  </div>
                }
                <div class="line sum">
                  <div class="grow">Total</div>
                  <div class="num">{{ money(r.total, r.currency) }}</div>
                </div>
              </div>
            }
            <p class="muted small added">Added {{ day(r.createdAt.slice(0, 10)) }}</p>
          </div>
        </div>
      }
    </div>
  `,
  styles: `
    .back { padding-left: 6px; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .layout { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 16px; align-items: start; }
    .photo { padding: 8px; position: sticky; top: 76px; }
    .photo img { display: block; width: 100%; max-height: calc(100dvh - 120px); object-fit: contain; border-radius: 8px; background: var(--surface-2); }
    .photo iframe { display: block; width: 100%; height: calc(100dvh - 170px); border: 0; border-radius: 8px; background: var(--surface-2); }
    .photo .open { width: 100%; margin-top: 8px; justify-content: center; }
    .body { display: grid; gap: 12px; }
    .title-row { display: flex; justify-content: space-between; gap: 12px; align-items: start; }
    .total { font-size: 2rem; font-weight: 650; margin-top: 8px; }
    .note { margin: 12px 0 0; padding: 10px 12px; border-radius: 10px; background: var(--surface-2); display: grid; gap: 4px; }
    .note.info { background: var(--accent-soft); color: var(--accent); display: flex; align-items: center; gap: 8px; }
    .note.warn { background: var(--warn-soft); color: var(--warn); }
    .note.bad { background: var(--up-soft); color: var(--up); }
    .note-actions { display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
    .link { color: var(--accent); font-weight: 550; }
    .lines { padding: 6px 18px; }
    .line { display: flex; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--border); }
    .line .right { text-align: right; }
    .line.discount { color: var(--down); }
    .line.sum { border-bottom: 0; font-weight: 650; }
    .product { font-weight: 550; }
    .product:hover { color: var(--accent); }
    .added { margin: 0; }
    .edit { display: grid; gap: 12px; }
    .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .fields label { display: grid; gap: 4px; font-size: 0.82rem; color: var(--text-2); }
    .edit-line { display: grid; gap: 6px; padding: 10px 0; border-top: 1px solid var(--border); }
    .edit-line-top { display: grid; grid-template-columns: 1fr 104px 64px 84px 34px; gap: 6px; }
    .edit-line-bottom { display: grid; grid-template-columns: 1fr 160px; gap: 6px; }
    .icon-btn { width: 34px; padding: 0; color: var(--text-3); }
    .edit-foot { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; border-top: 1px solid var(--border); padding-top: 12px; }
    .mismatch { color: var(--warn); }
    @media (max-width: 899px) {
      .layout { grid-template-columns: 1fr; }
      .photo { position: static; }
      .photo img { max-height: 60dvh; }
      .photo iframe { height: 60dvh; }
    }
    @media (max-width: 559px) {
      .fields { grid-template-columns: 1fr; }
      .edit-line-top { grid-template-columns: 1fr 64px 80px 34px; }
      .edit-line-top .kind { grid-column: 1 / -1; grid-row: 2; }
      .edit-line-bottom { grid-template-columns: 1fr; }
    }
  `,
})
export class ReceiptDetail {
  readonly data = inject(DataService);
  private router = inject(Router);
  readonly id = input.required<string>();

  protected readonly CATEGORIES = CATEGORIES;
  protected readonly money = money;
  protected readonly day = day;
  protected readonly dayTime = dayTime;

  readonly receipt = signal<ReceiptWithImage | null>(null);
  private sanitizer = inject(DomSanitizer);
  /** A PDF is shown in the browser's own viewer; the link is for phones, which show only its first page */
  readonly pdfUrl = computed(() => {
    const r = this.receipt();
    return r?.imageKey.endsWith('.pdf') ? this.sanitizer.bypassSecurityTrustResourceUrl(r.imageUrl) : null;
  });
  readonly notFound = signal(false);
  readonly editing = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly confirmDelete = signal(false);
  readonly products = this.data.productById;
  /** Re-evaluated on every change detection pass the form causes */
  form: ReceiptEdit | null = null;
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => this.fetch(id));
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  private async fetch(id: string) {
    clearTimeout(this.timer);
    try {
      const r = await this.data.receipt(id);
      if (!r) return;
      this.receipt.set(r);
      this.notFound.set(false);
      if (r.status === 'processing') this.timer = setTimeout(() => this.fetch(id), 3000);
      else this.data.upsert(r);
    } catch (e) {
      if (e instanceof Error && e.message === '404') this.notFound.set(true);
      else this.error.set('Could not load this receipt.');
    }
  }

  startEdit() {
    const r = this.receipt()!;
    const products = this.products();
    this.form = {
      store: r.store ?? '',
      branch: r.branch ?? '',
      via: r.via ?? '',
      purchasedAt: (r.purchasedAt ?? new Date().toLocaleString('sv-SE').replace(' ', 'T')).slice(0, 19),
      total: r.total ?? 0,
      itemCount: r.itemCount ?? null,
      lines: r.lines.map((l) => {
        const p = l.productId ? products.get(l.productId) : undefined;
        return { ...l, productName: p?.name ?? '', category: p?.category ?? '' };
      }),
    };
    this.editing.set(true);
  }

  addLine() {
    this.form!.lines.push({ text: '', kind: 'item', quantity: 1, amount: 0, unitPrice: null, weightKg: null, vatRate: null, productName: '', category: '' });
  }

  removeLine(i: number) {
    this.form!.lines.splice(i, 1);
  }

  /** Picking an existing product brings its category along */
  fillCategory(l: LineEdit) {
    const p = this.data.products().find((p) => p.name.toLowerCase() === l.productName.trim().toLowerCase());
    if (p) l.category = p.category;
  }

  lineSum() {
    return Math.round((this.form?.lines.reduce((s, l) => s + Number(l.amount || 0), 0) ?? 0) * 100) / 100;
  }

  mismatch() {
    return !!this.form && Math.abs(this.lineSum() - Number(this.form.total)) > 0.005;
  }

  async save() {
    if (!this.form) return;
    await this.run(async () => {
      const saved = await this.data.save(this.id(), this.form!);
      this.receipt.update((r) => ({ ...r!, ...saved }));
      this.editing.set(false);
    });
  }

  /** Accept the receipt as it is */
  async keep() {
    this.startEdit();
    this.editing.set(false);
    await this.save();
  }

  async reprocess() {
    await this.run(async () => {
      const r = await this.data.reprocess(this.id());
      this.receipt.update((x) => ({ ...x!, ...r }));
      this.timer = setTimeout(() => this.fetch(this.id()), 3000);
    });
  }

  async remove(now = false) {
    if (!now && !this.confirmDelete()) {
      this.confirmDelete.set(true);
      setTimeout(() => this.confirmDelete.set(false), 4000);
      return;
    }
    await this.run(async () => {
      await this.data.remove(this.id());
      this.router.navigate(['/receipts']);
    });
  }

  private async run(action: () => Promise<void>) {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.busy.set(false);
    }
  }
}
