import { Component, DestroyRef, ElementRef, computed, inject, input, signal } from '@angular/core';
import { moneyShort } from '../format';

export interface Column {
  key: string;
  label: string;
  value: number;
  /** Tooltip heading */
  title: string;
  detail?: string;
}

const H = 200;
const PAD = { top: 12, right: 4, bottom: 24, left: 44 };

/** One series of columns, e.g. spending per month. Hover or focus a column for its value. */
@Component({
  selector: 'app-column-chart',
  template: `
    <div class="wrap">
      <svg [attr.width]="width()" [attr.height]="H" role="img" [attr.aria-label]="ariaLabel()">
        @for (t of ticks(); track t.value) {
          <line class="grid" [attr.x1]="PAD.left" [attr.x2]="width() - PAD.right" [attr.y1]="t.y" [attr.y2]="t.y" />
          <text class="tick" [attr.x]="PAD.left - 8" [attr.y]="t.y" dy="0.32em" text-anchor="end">{{ t.label }}</text>
        }
        <line class="axis" [attr.x1]="PAD.left" [attr.x2]="width() - PAD.right" [attr.y1]="baseline()" [attr.y2]="baseline()" />
        @for (b of bars(); track b.key; let i = $index) {
          <g class="col" [class.on]="hover() === i" tabindex="0" (mouseenter)="hover.set(i)" (mouseleave)="hover.set(null)"
             (focus)="hover.set(i)" (blur)="hover.set(null)" [attr.aria-label]="b.title + ': ' + b.valueLabel">
            <rect class="hit" [attr.x]="b.slotX" [attr.y]="PAD.top" [attr.width]="b.slotW" [attr.height]="baseline() - PAD.top" />
            @if (b.h > 0) { <path class="bar" [attr.d]="b.path" /> }
            <text class="tick" [attr.x]="b.cx" [attr.y]="H - 6" text-anchor="middle">{{ b.label }}</text>
          </g>
        }
      </svg>
      @if (hover() !== null) {
        @let b = bars()[hover()!];
        <div class="tip" [style.left.px]="b.cx" [style.top.px]="b.y">
          <div class="tip-title">{{ b.title }}</div>
          <div class="tip-value">{{ b.valueLabel }}</div>
          @if (b.detail) { <div class="tip-detail">{{ b.detail }}</div> }
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .wrap { position: relative; }
    svg { display: block; overflow: visible; }
    .grid { stroke: var(--grid); stroke-width: 1; }
    .axis { stroke: var(--axis); stroke-width: 1; }
    .tick { fill: var(--text-2); font-size: 11px; font-variant-numeric: tabular-nums; }
    .hit { fill: transparent; }
    .bar { fill: var(--series); transition: opacity 0.15s; }
    .col { outline: none; cursor: default; }
    svg:has(.col.on) .col:not(.on) .bar { opacity: 0.45; }
    .tip {
      position: absolute; transform: translate(-50%, calc(-100% - 8px)); pointer-events: none;
      background: var(--text); color: var(--bg); border-radius: 8px; padding: 6px 10px; white-space: nowrap; z-index: 2;
      font-size: 0.8rem;
    }
    .tip-title { opacity: 0.75; }
    .tip-value { font-weight: 650; font-size: 0.95rem; }
    .tip-detail { opacity: 0.75; }
  `,
})
export class ColumnChart {
  readonly data = input.required<Column[]>();
  readonly format = input<(v: number) => string>((v) => moneyShort(v));
  readonly valueFormat = input<(v: number) => string>((v) => String(v));
  readonly ariaLabel = input('Column chart');

  protected readonly H = H;
  protected readonly PAD = PAD;
  protected readonly width = signal(600);
  protected readonly hover = signal<number | null>(null);

  constructor() {
    const el = inject(ElementRef).nativeElement as HTMLElement;
    const observer = new ResizeObserver(([e]) => this.width.set(Math.max(200, Math.floor(e.contentRect.width))));
    observer.observe(el);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }

  private readonly max = computed(() => niceMax(Math.max(0, ...this.data().map((d) => d.value))));
  protected readonly baseline = computed(() => H - PAD.bottom);

  private y(v: number) {
    return this.baseline() - (v / this.max()) * (this.baseline() - PAD.top);
  }

  protected readonly ticks = computed(() => {
    const max = this.max();
    return [0, max / 2, max].map((value) => ({ value, y: this.y(value), label: this.format()(value) }));
  });

  protected readonly bars = computed(() => {
    const data = this.data();
    const plotW = this.width() - PAD.left - PAD.right;
    const slotW = plotW / Math.max(1, data.length);
    const barW = Math.min(24, slotW * 0.6);
    return data.map((d, i) => {
      const cx = PAD.left + slotW * (i + 0.5);
      const y = this.y(Math.max(0, d.value));
      const h = this.baseline() - y;
      const r = Math.min(4, h, barW / 2);
      const x0 = cx - barW / 2;
      const x1 = cx + barW / 2;
      const base = this.baseline();
      // Rounded data end, square at the baseline
      const path = `M${x0},${base}V${y + r}Q${x0},${y} ${x0 + r},${y}H${x1 - r}Q${x1},${y} ${x1},${y + r}V${base}Z`;
      return { ...d, cx, y, h, path, slotX: PAD.left + slotW * i, slotW, valueLabel: this.valueFormat()(d.value) };
    });
  });
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (v <= m * exp) return m * exp;
  return 10 * exp;
}
