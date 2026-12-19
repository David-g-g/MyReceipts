import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { PricePoint } from '../analytics';
import { PriceChart } from '../charts/price-chart';
import { DataService } from '../data.service';
import { day, money, percent } from '../format';
import { Icon } from '../icon';
import { CATEGORIES, type Category } from '../models';

@Component({
  selector: 'app-product-detail',
  imports: [RouterLink, FormsModule, PriceChart, Icon],
  template: `
    <div class="page">
      <div class="page-head">
        <a class="btn ghost back" routerLink="/prices"><app-icon name="back" [size]="18" /> Prices</a>
        @if (product() && !editing()) {
          <button class="btn" (click)="startEdit()"><app-icon name="edit" [size]="16" /> Rename</button>
        }
      </div>

      @if (product(); as p) {
        <div class="card head">
          @if (editing()) {
            <div class="edit">
              <label>Name <input class="input" [ngModel]="name()" (ngModelChange)="name.set($event)" list="all-products" /></label>
              <datalist id="all-products">
                @for (o of data.products(); track o.id) { @if (o.id !== p.id) { <option [value]="o.name"></option> } }
              </datalist>
              <label>Category
                <select class="input" [ngModel]="cat()" (ngModelChange)="cat.set($event)">
                  @for (c of CATEGORIES; track c) { <option [value]="c">{{ c }}</option> }
                </select>
              </label>
              @if (mergeTarget(); as m) {
                <p class="note">{{ m.name }} already exists. Saving merges this product into it, with every purchase.</p>
              }
              @if (error()) { <p class="note bad">{{ error() }}</p> }
              <div class="actions">
                <button class="btn" (click)="editing.set(false)">Cancel</button>
                <button class="btn primary" (click)="save()" [disabled]="busy() || !name().trim()">{{ mergeTarget() ? 'Merge' : 'Save' }}</button>
              </div>
            </div>
          } @else {
            <h1>{{ p.name }}</h1>
            <div class="muted">{{ p.category }}@if (p.size) { · {{ p.size }} }</div>
          }

          @if (stats(); as s) {
            <div class="stats">
              <div><div class="label">Last paid</div><div class="value">{{ money(s.last) }}{{ s.perKg ? '/kg' : '' }}</div></div>
              <div><div class="label">Lowest</div><div class="value">{{ money(s.low) }}</div></div>
              <div><div class="label">Highest</div><div class="value">{{ money(s.high) }}</div></div>
              <div><div class="label">Bought</div><div class="value">{{ s.count }}×</div></div>
              <div><div class="label">Spent</div><div class="value">{{ money(s.spent) }}</div></div>
            </div>
          }
        </div>

        @for (s of byStore(); track s.store) {
          <section class="card">
            <div class="section-head">
              <h2>{{ s.store }}</h2>
              @if (s.change; as c) {
                <span class="change" [class.up]="c > 0" [class.down]="c < 0">{{ c > 0 ? '▲' : '▼' }} {{ percent(c) }} since first bought</span>
              }
            </div>
            <app-price-chart [points]="s.points" />
          </section>
        }

        <section class="card">
          <h2>Every purchase</h2>
          @for (pt of points().slice().reverse(); track $index) {
            <a class="list-row" [routerLink]="['/receipts', pt.receiptId]">
              <div class="grow">{{ day(pt.date) }} <span class="muted small">· {{ pt.store }}</span></div>
              @if (pt.quantity !== 1 && !pt.perKg) { <span class="muted small">{{ pt.quantity }} ×</span> }
              <span class="num">{{ money(pt.price) }}{{ pt.perKg ? '/kg' : '' }}</span>
            </a>
          }
        </section>
      } @else if (data.loaded()) {
        <div class="card empty">This product no longer exists. It may have been merged into another.</div>
      }
    </div>
  `,
  styles: `
    .back { padding-left: 6px; }
    section.card, .head { margin-bottom: 12px; }
    .stats { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; margin-top: 16px; }
    .label { color: var(--text-2); font-size: 0.82rem; }
    .value { font-size: 1.2rem; font-weight: 650; }
    .section-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; }
    .edit { display: grid; gap: 10px; max-width: 480px; }
    .edit label { display: grid; gap: 4px; font-size: 0.82rem; color: var(--text-2); }
    .actions { display: flex; gap: 8px; }
    .note { margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--warn-soft); color: var(--warn); }
    .note.bad { background: var(--up-soft); color: var(--up); }
    @media (max-width: 719px) { .stats { grid-template-columns: repeat(3, 1fr); } }
  `,
})
export class ProductDetail {
  readonly data = inject(DataService);
  private router = inject(Router);
  readonly id = input.required<string>();

  protected readonly CATEGORIES = CATEGORIES;
  protected readonly money = money;
  protected readonly day = day;
  protected readonly percent = percent;

  readonly editing = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly name = signal('');
  readonly cat = signal<Category>('Other');

  readonly product = computed(() => this.data.productById().get(this.id()));
  readonly points = computed(() => this.data.history().get(this.id()) ?? []);

  readonly stats = computed(() => {
    const pts = this.points();
    if (!pts.length) return null;
    const prices = pts.map((p) => p.price);
    return {
      last: pts[pts.length - 1].price,
      perKg: pts[pts.length - 1].perKg,
      low: Math.min(...prices),
      high: Math.max(...prices),
      count: pts.reduce((n, p) => n + (p.perKg ? 1 : p.quantity), 0),
      spent: pts.reduce((s, p) => s + p.amount, 0),
    };
  });

  /** One chart per shop: shops price differently, and one line across them would zigzag */
  readonly byStore = computed(() => {
    const stores = new Map<string, PricePoint[]>();
    for (const p of this.points()) stores.set(p.store, [...(stores.get(p.store) ?? []), p]);
    return [...stores].map(([store, points]) => ({
      store,
      points,
      change: points.length > 1 && points[0].price ? (points[points.length - 1].price - points[0].price) / points[0].price : null,
    }));
  });

  /** Saving under another product's name merges the two */
  readonly mergeTarget = computed(() => {
    const n = this.name().trim().toLowerCase();
    return this.data.products().find((o) => o.id !== this.id() && o.name.toLowerCase() === n) ?? null;
  });

  startEdit() {
    const p = this.product()!;
    this.name.set(p.name);
    this.cat.set(p.category);
    this.editing.set(true);
    this.error.set(null);
  }

  async save() {
    this.busy.set(true);
    this.error.set(null);
    try {
      const saved = await this.data.saveProduct(this.id(), this.name(), this.cat());
      this.editing.set(false);
      if (saved.id !== this.id()) this.router.navigate(['/prices', saved.id]);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.busy.set(false);
    }
  }
}
