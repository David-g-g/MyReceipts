import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataService } from '../data.service';
import { dayTime, monthLabel, money } from '../format';
import { Icon } from '../icon';
import type { Receipt } from '../models';
import { StatusChip } from '../status-chip';

@Component({
  selector: 'app-receipt-list',
  imports: [RouterLink, Icon, StatusChip],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Receipts</h1>
        <label class="search">
          <app-icon name="search" [size]="18" />
          <input class="input" type="search" placeholder="Shop or item" [value]="query()" (input)="query.set($any($event.target).value)" />
        </label>
      </div>

      @if (attention().length) {
        <section class="card attention">
          <h2>Need a look</h2>
          @for (r of attention(); track r.id) {
            <a class="list-row" [routerLink]="['/receipts', r.id]">
              <div class="grow">
                <div class="ellipsis">{{ r.store || 'Receipt' }} <span class="muted small">{{ dayTime(r.purchasedAt) || 'added ' + dayTime(r.createdAt.slice(0, 19)) }}</span></div>
                <div class="muted small ellipsis">{{ r.error || r.issues[0] || '' }}</div>
              </div>
              <app-status-chip [status]="r.status" />
              <app-icon name="chevron" [size]="18" class="muted" />
            </a>
          }
        </section>
      }

      @for (g of groups(); track g.key) {
        <section class="card month">
          <div class="month-head">
            <h2>{{ monthLabel(g.key, 'long') }}</h2>
            <span class="num muted">{{ money(g.total) }}</span>
          </div>
          @for (r of g.receipts; track r.id) {
            <a class="list-row" [routerLink]="['/receipts', r.id]">
              <div class="grow">
                <div class="ellipsis"><strong>{{ r.store }}</strong> @if (r.branch) { <span class="muted">{{ r.branch }}</span> }</div>
                <div class="muted small">{{ dayTime(r.purchasedAt) }} · {{ itemCount(r) }} items</div>
              </div>
              @if (r.status === 'review') { <app-status-chip [status]="r.status" /> }
              <span class="num amount">{{ money(r.total, r.currency) }}</span>
            </a>
          }
        </section>
      } @empty {
        @if (data.loaded() && !attention().length) {
          <div class="card empty">
            @if (query()) { No receipt has “{{ query() }}”. } @else { No receipts yet. <a routerLink="/add" class="link">Add one</a>. }
          </div>
        }
      }
    </div>
  `,
  styles: `
    .search { position: relative; display: flex; align-items: center; width: min(320px, 100%); }
    .search app-icon { position: absolute; left: 10px; color: var(--text-3); }
    .search .input { padding-left: 36px; }
    section.card { margin-bottom: 12px; padding-top: 14px; padding-bottom: 6px; }
    .attention { border-color: var(--warn-soft); }
    .month-head { display: flex; justify-content: space-between; align-items: baseline; }
    .amount { font-weight: 600; min-width: 72px; text-align: right; }
    .link { color: var(--accent); }
    @media (max-width: 719px) { .search { width: 100%; } }
  `,
})
export class ReceiptList {
  readonly data = inject(DataService);
  protected readonly dayTime = dayTime;
  protected readonly monthLabel = monthLabel;
  protected readonly money = money;
  readonly query = signal('');

  private matches(r: Receipt) {
    const q = this.query().trim().toLowerCase();
    if (!q) return true;
    const products = this.data.productById();
    return (
      (r.store ?? '').toLowerCase().includes(q) ||
      r.lines.some((l) => l.text.toLowerCase().includes(q) || (l.productId && products.get(l.productId)?.name.toLowerCase().includes(q)))
    );
  }

  /** Still being read, failed, copies and ones that don't add up, newest first */
  readonly attention = computed(() =>
    this.data
      .receipts()
      .filter((r) => r.status !== 'ready' && r.status !== 'review')
      .concat(this.data.receipts().filter((r) => r.status === 'review'))
      .filter((r) => this.matches(r))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );

  readonly groups = computed(() => {
    const receipts = this.data.counted().filter((r) => r.status === 'ready' && this.matches(r));
    receipts.sort((a, b) => b.purchasedAt!.localeCompare(a.purchasedAt!));
    const groups: { key: string; total: number; receipts: Receipt[] }[] = [];
    for (const r of receipts) {
      const key = r.purchasedAt!.slice(0, 7);
      let g = groups[groups.length - 1];
      if (!g || g.key !== key) groups.push((g = { key, total: 0, receipts: [] }));
      g.total += r.total ?? 0;
      g.receipts.push(r);
    }
    return groups;
  });

  itemCount(r: Receipt) {
    return r.lines.filter((l) => l.kind === 'item').reduce((s, l) => s + (l.weightKg ? 1 : l.quantity), 0);
  }
}
