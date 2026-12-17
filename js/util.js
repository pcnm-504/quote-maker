export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function inr(n) {
  const v = round2(n);
  return '₹' + v.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(v) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function totals(items, discount = 0, taxPercent = 0) {
  const subtotal = round2(items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.unitPrice) || 0), 0));
  const disc = round2(Math.min(Number(discount) || 0, subtotal));
  const taxable = round2(subtotal - disc);
  const tax = round2(taxable * (Number(taxPercent) || 0) / 100);
  return { subtotal, discount: disc, taxable, taxPercent: Number(taxPercent) || 0, tax, total: round2(taxable + tax) };
}

export const digits = (s) => String(s || '').replace(/\D/g, '');
// Last 10 digits, so +91 98250... and 98250... match.
export const phoneKey = (s) => digits(s).slice(-10);

export function fmtDate(ts) {
  return new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export const quoteLabel = (q) => `${q.quoteNo}${q.version > 1 ? ' v' + q.version : ''}`;

export const norm = (s) => String(s || '').toLowerCase().trim().replace(/\s+/g, ' ');
