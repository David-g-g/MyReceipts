import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PERIODS, type Period, byCategory, byStore, inRange, monthlyTotals, periodRange, sumTotals, topProducts } from '../analytics';
import { ColumnChart, type Column } from '../charts/column-chart';
import { DataService } from '../data.service';
import { day, monthLabel, money, percent } from '../format';
import { Icon } from '../icon';

const PERIOD_KEY = 'receipts.period';

@Component({
  selector: 'app-overview',
  imports: [RouterLink, ColumnChart, Icon],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Spending</h1>
        <div class="segmented" role="group" aria-label="Period">
          @for (p of PERIODS; track p.id) {
            <button [class.on]="period() === p.id" (click)="setPeriod(p.id)">{{ p.label }}</button>
          }
        </div>
      </div>

      @if (data.loaded() && !data.counted().length) {
        <div class="card empty">
          <app-icon name="receipt" [size]="36" />
          <p>No receipts yet. Add a photo of one and it shows up here.</p>
          <a class="btn primary" routerLink="/add"><app-icon name="plus" [size]="18" /> Add receipts</a>
        </div>
      } @else {
        <section class="tiles">
          <div class="card tile hero">
            <div class="label">Spent {{ periodLabel() }}</div>
            <div class="value">{{ money(spent()) }}</div>
            @if (delta(); as d) {
              <div class="delta">
                <span class="change" [class.up]="d.change > 0" [class.down]="d.change < 0">{{ d.change > 0 ? '▲' : '▼' }} {{ percent(d.change) }}</span>
                <span class="muted small">vs the {{ d.label }} before</span>
              </div>
            }
          </div>
          <div class="card tile">
            <div class="label">Shopping trips</div>
            <div class="value">{{ inPeriod().length }}</div>
          </div>
          <div class="card tile">
            <div class="label">Average trip</div>
            <div class="value">{{ inPeriod().length ? money(spent() / inPeriod().length) : '–' }}</div>
          </div>
          <div class="card tile">
            <div class="label">Items bought</div>
            <div class="value">{{ items() }}</div>
          </div>
        </section>

        <section class="card">
          <h2>Each month</h2>
          <app-column-chart [data]="months()" [valueFormat]="money" ariaLabel="Spending in each of the last 12 months" />
        </section>

        <div class="two">
          <section class="card">
            <h2>By category</h2>
            @for (c of categories(); track c.category) {
              <div class="hbar">
                <div class="hbar-head"><span>{{ c.category }}</span><span class="num">{{ money(c.total) }}</span></div>
                <div class="track"><div class="fill" [style.width.%]="(c.total / categoryMax()) * 100"></div></div>
              </div>
            } @empty { <p class="muted">Nothing in this period.</p> }
          </section>

          <section class="card">
            <h2>By shop</h2>
            @for (s of stores(); track s.store) {
              <div class="hbar">
                <div class="hbar-head"><span>{{ s.store }} <span class="muted small">· {{ s.trips }} {{ s.trips === 1 ? 'trip' : 'trips' }}</span></span><span class="num">{{ money(s.total) }}</span></div>
                <div class="track"><div class="fill" [style.width.%]="(s.total / storeMax()) * 100"></div></div>
              </div>
            } @empty { <p class="muted">Nothing in this period.</p> }
          </section>
        </div>

        <div class="two">
          <section class="card">
            <h2>Where the money went</h2>
            @for (t of top(); track t.product.id) {
              <a class="list-row" [routerLink]="['/prices', t.product.id]">
                <div class="grow">
                  <div class="ellipsis">{{ t.product.name }}</div>
                  <div class="muted small">{{ t.count }} bought</div>
                </div>
                <span class="num">{{ money(t.total) }}</span>
              </a>
            } @empty { <p class="muted">Nothing in this period.</p> }
          </section>

          <section class="card">
            <div class="section-head">
              <h2>Price changes</h2>
              <a class="small link" routerLink="/prices">All prices</a>
            </div>
            @for (c of changes(); track c.product.id + c.store) {
              <a class="list-row" [routerLink]="['/prices', c.product.id]">
                <div class="grow">
                  <div class="ellipsis">{{ c.product.name }}</div>
                  <div class="muted small">{{ c.store }} · {{ day(c.date) }}</div>
                </div>
                <div class="right">
                  <div class="num">{{ money(c.from) }} → {{ money(c.to) }}</div>
                  <div class="change" [class.up]="c.change > 0" [class.down]="c.change < 0">{{ c.change > 0 ? '▲' : '▼' }} {{ percent(c.change) }}</div>
                </div>
              </a>
            } @empty { <p class="muted">A change shows here once you have bought the same thing twice at different prices.</p> }
          </section>
        </div>
      }
    </div>
  `,
  styles: `
    .tiles { display: grid; grid-template-columns: 1.4fr 1fr 1fr 1fr; gap: 12px; margin-bottom: 12px; }
    .tile { display: grid; align-content: start; gap: 4px; }
    .label { color: var(--text-2); font-size: 0.85rem; }
    .value { font-size: 1.5rem; font-weight: 650; letter-spacing: -0.01em; }
    .hero .value { font-size: 2.6rem; line-height: 1.1; }
    .delta { display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; }
    section.card { margin-bottom: 12px; }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .two section.card { margin-bottom: 12px; }
    .hbar { margin-bottom: 12px; }
    .hbar-head { display: flex; justify-content: space-between; gap: 8px; font-size: 0.92rem; margin-bottom: 4px; }
    .track { height: 8px; border-radius: 4px; background: var(--surface-2); overflow: hidden; }
    .fill { height: 100%; border-radius: 4px; background: var(--series); min-width: 4px; }
    .section-head { display: flex; justify-content: space-between; align-items: baseline; }
    .link { color: var(--accent); font-weight: 550; }
    .empty { display: grid; justify-items: center; gap: 8px; color: var(--text-2); }
    @media (max-width: 899px) {
      .tiles { grid-template-columns: 1fr 1fr; }
      .hero { grid-column: 1 / -1; }
      .two { grid-template-columns: 1fr; gap: 0; }
    }
  `,
})
export class Overview {
  readonly data = inject(DataService);
  protected readonly PERIODS = PERIODS;
  protected readonly money = (v: number) => money(v);
  protected readonly percent = percent;
  protected readonly day = day;

  readonly period = signal<Period>((localStorage.getItem(PERIOD_KEY) as Period) || 'month');

  setPeriod(p: Period) {
    this.period.set(p);
    localStorage.setItem(PERIOD_KEY, p);
  }

  private readonly range = computed(() => periodRange(this.period()));
  readonly inPeriod = computed(() => {
    const { from, to } = this.range();
    return this.data.counted().filter((r) => inRange(r, from, to));
  });
  readonly spent = computed(() => sumTotals(this.inPeriod()));
  readonly items = computed(() =>
    this.inPeriod().reduce((n, r) => n + r.lines.filter((l) => l.kind === 'item').reduce((s, l) => s + (l.weightKg ? 1 : l.quantity), 0), 0),
  );

  readonly periodLabel = computed(() => ({ month: 'this month', '3m': 'in 3 months', '12m': 'in 12 months', all: 'in all' })[this.period()]);

  readonly delta = computed(() => {
    const { from, prevFrom } = this.range();
    if (!from || !prevFrom) return null;
    const before = sumTotals(this.data.counted().filter((r) => inRange(r, prevFrom, from)));
    if (!before) return null;
    const label = { month: 'month', '3m': '3 months', '12m': '12 months', all: '' }[this.period()];
    return { change: (this.spent() - before) / before, label };
  });

  readonly months = computed<Column[]>(() =>
    monthlyTotals(this.data.counted()).map((m) => ({
      key: m.key,
      label: monthLabel(m.key),
      value: Math.round(m.total * 100) / 100,
      title: monthLabel(m.key, 'long'),
      detail: `${m.trips} ${m.trips === 1 ? 'trip' : 'trips'}`,
    })),
  );

  readonly categories = computed(() => byCategory(this.inPeriod(), this.data.productById()).filter((c) => c.total > 0));
  readonly categoryMax = computed(() => Math.max(1, ...this.categories().map((c) => c.total)));
  readonly stores = computed(() => byStore(this.inPeriod()));
  readonly storeMax = computed(() => Math.max(1, ...this.stores().map((s) => s.total)));
  readonly top = computed(() => topProducts(this.inPeriod(), this.data.productById(), 8));
  readonly changes = computed(() => this.data.changes().slice(0, 8));
}
