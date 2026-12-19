import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PriceChange } from '../analytics';
import { DataService } from '../data.service';
import { day, money, percent } from '../format';
import { Icon } from '../icon';
import { CATEGORIES, type Category } from '../models';

type Sort = 'recent' | 'rises' | 'bought' | 'name';

@Component({
  selector: 'app-price-list',
  imports: [RouterLink, Icon],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Prices</h1>
        <div class="filters">
          <label class="search">
            <app-icon name="search" [size]="18" />
            <input class="input" type="search" placeholder="Product" [value]="query()" (input)="query.set($any($event.target).value)" />
          </label>
          <select class="input" [value]="category()" (change)="category.set($any($event.target).value)" aria-label="Category">
            <option value="">All categories</option>
            @for (c of CATEGORIES; track c) { <option [value]="c">{{ c }}</option> }
          </select>
          <select class="input" [value]="sort()" (change)="sort.set($any($event.target).value)" aria-label="Sort">
            <option value="recent">Last bought</option>
            <option value="rises">Biggest rises</option>
            <option value="bought">Most bought</option>
            <option value="name">Name</option>
          </select>
        </div>
      </div>

      <div class="card list">
        @for (row of rows(); track row.id) {
          <a class="list-row" [routerLink]="['/prices', row.id]">
            <div class="grow">
              <div class="ellipsis name">{{ row.name }}</div>
              <div class="muted small ellipsis">{{ row.category }} · {{ row.count }}× · last {{ day(row.lastDate) }} at {{ row.lastStore }}</div>
            </div>
            <div class="right">
              <div class="num price">{{ money(row.price) }}{{ row.perKg ? '/kg' : '' }}</div>
              @if (row.change; as c) {
                <div class="change" [class.up]="c.change > 0" [class.down]="c.change < 0" [title]="'Was ' + money(c.from) + ' until ' + day(c.previousDate)">
                  {{ c.change > 0 ? '▲' : '▼' }} {{ percent(c.change) }}
                </div>
              }
            </div>
          </a>
        } @empty {
          <div class="empty">{{ data.loaded() ? 'No products match.' : 'Loading…' }}</div>
        }
      </div>
    </div>
  `,
  styles: `
    .filters { display: flex; gap: 8px; flex-wrap: wrap; }
    .filters select { width: auto; }
    .search { position: relative; display: flex; align-items: center; width: 240px; }
    .search app-icon { position: absolute; left: 10px; color: var(--text-3); }
    .search .input { padding-left: 36px; }
    .list { padding: 4px 14px; }
    .name { font-weight: 550; }
    .price { font-weight: 600; }
    @media (max-width: 719px) {
      .filters { width: 100%; }
      .search { width: 100%; }
      .filters select { flex: 1; }
    }
  `,
})
export class PriceList {
  readonly data = inject(DataService);
  protected readonly CATEGORIES = CATEGORIES;
  protected readonly money = money;
  protected readonly percent = percent;
  protected readonly day = day;

  readonly query = signal('');
  readonly category = signal<Category | ''>('');
  readonly sort = signal<Sort>('recent');

  readonly rows = computed(() => {
    const history = this.data.history();
    // Latest change per product, whichever shop it was at
    const changes = new Map<string, PriceChange>();
    for (const c of this.data.changes()) if (!changes.has(c.product.id)) changes.set(c.product.id, c);

    const q = this.query().trim().toLowerCase();
    const rows = this.data
      .products()
      .filter((p) => history.has(p.id))
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .filter((p) => !this.category() || p.category === this.category())
      .map((p) => {
        const points = history.get(p.id)!;
        const last = points[points.length - 1];
        return {
          ...p,
          price: last.price,
          perKg: last.perKg,
          lastDate: last.date,
          lastStore: last.store,
          count: points.reduce((n, x) => n + (x.perKg ? 1 : x.quantity), 0),
          change: changes.get(p.id) ?? null,
        };
      });

    switch (this.sort()) {
      case 'recent': return rows.sort((a, b) => b.lastDate.localeCompare(a.lastDate));
      case 'rises': return rows.sort((a, b) => (b.change?.change ?? -Infinity) - (a.change?.change ?? -Infinity));
      case 'bought': return rows.sort((a, b) => b.count - a.count);
      case 'name': return rows.sort((a, b) => a.name.localeCompare(b.name));
    }
  });
}
