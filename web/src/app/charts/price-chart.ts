import { Component, DestroyRef, ElementRef, computed, inject, input, signal } from '@angular/core';
import type { PricePoint } from '../analytics';
import { day, money, parseLocal } from '../format';

const H = 220;
const PAD = { top: 16, right: 16, bottom: 26, left: 52 };

/**
 * A product's shelf price over time, as a step line: a price holds until the next purchase
 * shows a different one. Hover anywhere for the nearest purchase.
 */
@Component({
  selector: 'app-price-chart',
  template: `
    <div class="wrap" (pointermove)="move($event)" (pointerdown)="move($event)" (mouseleave)="hover.set(null)">
      <svg [attr.width]="width()" [attr.height]="H" role="img" aria-label="Price over time">
        @for (t of yTicks(); track t.value) {
          <line class="grid" [attr.x1]="PAD.left" [attr.x2]="width() - PAD.right" [attr.y1]="t.y" [attr.y2]="t.y" />
          <text class="tick" [attr.x]="PAD.left - 8" [attr.y]="t.y" dy="0.32em" text-anchor="end">{{ t.label }}</text>
        }
        @for (t of xTicks(); track t.x) {
          <text class="tick" [attr.x]="t.x" [attr.y]="H - 6" text-anchor="middle">{{ t.label }}</text>
        }
        <path class="area" [attr.d]="area()" />
        <path class="line" [attr.d]="line()" />
        @if (hover() !== null) {
          <line class="cross" [attr.x1]="pts()[hover()!].x" [attr.x2]="pts()[hover()!].x" [attr.y1]="PAD.top" [attr.y2]="H - PAD.bottom" />
        }
        @for (p of pts(); track $index; let i = $index) {
          <circle class="dot" [class.on]="hover() === i" [attr.cx]="p.x" [attr.cy]="p.y" [attr.r]="hover() === i ? 6 : 4" />
        }
      </svg>
      @if (hover() !== null) {
        @let p = pts()[hover()!];
        <div class="tip" [style.left.px]="p.x" [style.top.px]="p.y">
          <div class="tip-title">{{ day(p.point.date) }} · {{ p.point.store }}</div>
          <div class="tip-value">{{ money(p.point.price) }}{{ p.point.perKg ? ' / kg' : '' }}</div>
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .wrap { position: relative; }
    svg { display: block; overflow: visible; }
    .grid { stroke: var(--grid); stroke-width: 1; }
    .tick { fill: var(--text-2); font-size: 11px; font-variant-numeric: tabular-nums; }
    .line { fill: none; stroke: var(--series); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
    .area { fill: var(--series); opacity: 0.1; }
    .cross { stroke: var(--axis); stroke-width: 1; }
    .dot { fill: var(--series); stroke: var(--surface); stroke-width: 2; }
    .tip {
      position: absolute; transform: translate(-50%, calc(-100% - 12px)); pointer-events: none;
      background: var(--text); color: var(--bg); border-radius: 8px; padding: 6px 10px; white-space: nowrap; z-index: 2;
      font-size: 0.8rem;
    }
    .tip-title { opacity: 0.75; }
    .tip-value { font-weight: 650; font-size: 0.95rem; }
  `,
})
export class PriceChart {
  readonly points = input.required<PricePoint[]>();

  protected readonly H = H;
  protected readonly PAD = PAD;
  protected readonly day = day;
  protected readonly money = money;
  protected readonly width = signal(600);
  protected readonly hover = signal<number | null>(null);

  constructor() {
    const el = inject(ElementRef).nativeElement as HTMLElement;
    const observer = new ResizeObserver(([e]) => this.width.set(Math.max(240, Math.floor(e.contentRect.width))));
    observer.observe(el);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }

  private readonly domain = computed(() => {
    const pts = this.points();
    const times = pts.map((p) => parseLocal(p.date).getTime());
    let t0 = Math.min(...times);
    let t1 = Math.max(...times);
    // One purchase, or several on one day: give the line some width
    if (t1 - t0 < 86_400_000 * 7) {
      t0 -= 86_400_000 * 7;
      t1 += 86_400_000 * 7;
    }
    const prices = pts.map((p) => p.price);
    const lo = Math.min(...prices);
    const hi = Math.max(...prices);
    const span = Math.max(hi - lo, hi * 0.2, 0.1);
    const step = niceStep(span / 3);
    return { t0, t1, p0: Math.max(0, Math.floor((lo - span * 0.25) / step) * step), p1: Math.ceil((hi + span * 0.25) / step) * step, step };
  });

  protected readonly pts = computed(() => {
    const { t0, t1, p0, p1 } = this.domain();
    const w = this.width() - PAD.left - PAD.right;
    const h = H - PAD.top - PAD.bottom;
    return this.points().map((point) => ({
      point,
      x: PAD.left + ((parseLocal(point.date).getTime() - t0) / (t1 - t0)) * w,
      y: PAD.top + (1 - (point.price - p0) / (p1 - p0)) * h,
    }));
  });

  protected readonly line = computed(() => {
    const pts = this.pts();
    if (!pts.length) return '';
    let d = `M${pts[0].x},${pts[0].y}`;
    for (let i = 1; i < pts.length; i++) d += `H${pts[i].x}V${pts[i].y}`;
    return d;
  });

  protected readonly area = computed(() => {
    const pts = this.pts();
    if (pts.length < 2) return '';
    const base = H - PAD.bottom;
    return `${this.line()}V${base}H${pts[0].x}Z`;
  });

  protected readonly yTicks = computed(() => {
    const { p0, p1, step } = this.domain();
    const h = H - PAD.top - PAD.bottom;
    const ticks = [];
    for (let v = p0; v <= p1 + 1e-9; v += step) ticks.push({ value: v, y: PAD.top + (1 - (v - p0) / (p1 - p0)) * h, label: money(v) });
    return ticks;
  });

  protected readonly xTicks = computed(() => {
    const { t0, t1 } = this.domain();
    const w = this.width() - PAD.left - PAD.right;
    const count = Math.max(2, Math.min(6, Math.floor(w / 90)));
    const sameYear = new Date(t0).getFullYear() === new Date(t1).getFullYear();
    return Array.from({ length: count }, (_, i) => {
      const t = t0 + ((t1 - t0) * i) / (count - 1);
      return {
        x: PAD.left + (w * i) / (count - 1),
        label: new Date(t).toLocaleDateString('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { month: 'short', year: '2-digit' }),
      };
    });
  });

  move(e: PointerEvent) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - rect.left;
    let best: number | null = null;
    let bestD = Infinity;
    this.pts().forEach((p, i) => {
      const d = Math.abs(p.x - x);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    this.hover.set(best);
  }
}

function niceStep(v: number) {
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (v <= m * exp) return m * exp;
  return 10 * exp;
}
