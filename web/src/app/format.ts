// Display helpers shared by the components.

const moneyFormats = new Map<string, Intl.NumberFormat>();

export function money(value: number | null | undefined, currency = 'GBP') {
  if (value == null) return '';
  let f = moneyFormats.get(currency);
  if (!f) {
    f = new Intl.NumberFormat('en-GB', { style: 'currency', currency });
    moneyFormats.set(currency, f);
  }
  return f.format(value);
}

/** £1.2K for axis ticks and tiles where space is short */
export function moneyShort(value: number, currency = 'GBP') {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency, notation: 'compact', maximumFractionDigits: value < 1000 ? 0 : 1 }).format(value);
}

export function percent(value: number) {
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${Math.abs(value * 100).toFixed(Math.abs(value) < 0.1 ? 1 : 0)}%`;
}

/** Receipt times are local times without a zone; parse them as local */
export function parseLocal(iso: string) {
  return new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
}

export function day(iso?: string) {
  return iso ? parseLocal(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

export function dayTime(iso?: string) {
  return iso
    ? parseLocal(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';
}

export function monthLabel(key: string, style: 'short' | 'long' = 'short') {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', style === 'short' ? { month: 'short' } : { month: 'long', year: 'numeric' });
}

export const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
