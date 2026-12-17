// Builds the quote PDF on the device. Each A4 page is drawn on a canvas (so ₹ and
// Gujarati text render with the phone's own fonts) and wrapped in a small PDF.
import { inr, fmtDate, quoteLabel } from './util.js';

const W = 1240, H = 1754; // A4 at 150 dpi
const M = 80;             // margin
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Gujarati", "Shruti", sans-serif';
const INK = '#1a1a1a', MUTED = '#666', LINE = '#d0d0d0', ACCENT = '#0f5c4d';

const COLS = [
  { key: 'n', label: '#', x: M, w: 50, align: 'left' },
  { key: 'name', label: 'Item', x: M + 50, w: 560, align: 'left' },
  { key: 'qty', label: 'Qty', x: M + 610, w: 130, align: 'right' },
  { key: 'rate', label: 'Rate', x: M + 740, w: 180, align: 'right' },
  { key: 'amt', label: 'Amount', x: M + 920, w: W - 2 * M - 920, align: 'right' },
];

function font(ctx, size, weight = 400) { ctx.font = `${weight} ${size}px ${FONT}`; }

function wrap(ctx, text, maxW) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (ctx.measureText(t).width <= maxW || !cur) cur = t;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

function text(ctx, s, x, y, align = 'left', color = INK) {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(s, x, y);
}

function newPage() {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';
  return { c, ctx };
}

function drawHeader(ctx, q, s, first) {
  let y = M + 40;
  font(ctx, first ? 44 : 32, 700);
  text(ctx, s.businessName || 'Quotation', M, y, 'left', ACCENT);
  font(ctx, first ? 40 : 30, 700);
  text(ctx, 'QUOTATION', W - M, y, 'right');
  y += 14;
  if (first) {
    font(ctx, 22);
    const info = [s.businessAddress, [s.businessPhone, s.businessEmail].filter(Boolean).join('  ·  '), s.gstin ? 'GSTIN: ' + s.gstin : '']
      .filter(Boolean);
    let yy = y + 26;
    for (const l of info) for (const w of wrap(ctx, l, 640)) { text(ctx, w, M, yy, 'left', MUTED); yy += 30; }
    font(ctx, 22);
    let yr = y + 26;
    for (const [k, v] of [['Quote no.', quoteLabel(q)], ['Date', fmtDate(q.createdAt)],
      ['Valid till', fmtDate(q.createdAt + (Number(s.validityDays) || 15) * 86400000)]]) {
      text(ctx, k, W - M - 260, yr, 'left', MUTED);
      text(ctx, v, W - M, yr, 'right');
      yr += 30;
    }
    y = Math.max(yy, yr) + 10;
    ctx.fillStyle = ACCENT; ctx.fillRect(M, y, W - 2 * M, 4);
    y += 50;
    font(ctx, 20, 600); text(ctx, 'QUOTE FOR', M, y, 'left', MUTED);
    y += 36;
    font(ctx, 30, 700); text(ctx, q.customer.name, M, y);
    font(ctx, 22);
    for (const l of [q.customer.phone, q.customer.email, q.customer.address].filter(Boolean)) {
      for (const w of wrap(ctx, l, W - 2 * M)) { y += 32; text(ctx, w, M, y, 'left', MUTED); }
    }
    y += 40;
  } else {
    font(ctx, 22);
    text(ctx, `${quoteLabel(q)} · ${q.customer.name} (continued)`, M, y + 30, 'left', MUTED);
    y += 70;
  }
  return y;
}

function drawTableHead(ctx, y) {
  ctx.fillStyle = '#eef5f3';
  ctx.fillRect(M, y, W - 2 * M, 52);
  font(ctx, 22, 700);
  for (const col of COLS) {
    const x = col.align === 'right' ? col.x + col.w - 12 : col.x + 12;
    text(ctx, col.label, x, y + 34, col.align);
  }
  return y + 52;
}

function rowLayout(ctx, it, i) {
  font(ctx, 24);
  const nameLines = wrap(ctx, it.name, COLS[1].w - 24);
  return {
    cells: { n: String(i + 1), qty: String(it.qty), rate: inr(it.unitPrice), amt: inr(it.qty * it.unitPrice) },
    nameLines,
    h: 22 + nameLines.length * 32 + 6,
  };
}

function drawRow(ctx, y, r) {
  font(ctx, 24);
  const base = y + 40;
  r.nameLines.forEach((l, k) => text(ctx, l, COLS[1].x + 12, base + k * 32));
  for (const col of COLS) {
    if (col.key === 'name') continue;
    const x = col.align === 'right' ? col.x + col.w - 12 : col.x + 12;
    text(ctx, r.cells[col.key], x, base, col.align);
  }
  ctx.fillStyle = LINE; ctx.fillRect(M, y + r.h, W - 2 * M, 1);
  return y + r.h;
}

function totalsBlock(ctx, q, s) {
  const t = q.totals;
  const rows = [['Subtotal', inr(t.subtotal)]];
  if (t.discount) rows.push(['Discount', '− ' + inr(t.discount)]);
  if (t.taxPercent) rows.push([`Tax (${t.taxPercent}%)`, inr(t.tax)]);
  const notes = [];
  font(ctx, 22);
  if (q.notes) notes.push(...wrap(ctx, 'Notes: ' + q.notes, W - 2 * M));
  if (s.terms) notes.push(...wrap(ctx, 'Terms: ' + s.terms, W - 2 * M));
  const h = 30 + rows.length * 40 + 70 + (notes.length ? 30 + notes.length * 32 : 0);
  return { rows, notes, h };
}

function drawTotals(ctx, y, q, b) {
  y += 30;
  font(ctx, 24);
  for (const [k, v] of b.rows) {
    y += 40;
    text(ctx, k, W - M - 380, y, 'left', MUTED);
    text(ctx, v, W - M - 12, y, 'right');
  }
  y += 22;
  ctx.fillStyle = ACCENT; ctx.fillRect(W - M - 400, y, 400, 56);
  font(ctx, 28, 700);
  text(ctx, 'Total', W - M - 380, y + 38, 'left', '#fff');
  text(ctx, inr(q.totals.total), W - M - 12, y + 38, 'right', '#fff');
  y += 56;
  if (b.notes.length) {
    y += 30;
    font(ctx, 22);
    for (const l of b.notes) { y += 32; text(ctx, l, M, y, 'left', MUTED); }
  }
  return y;
}

function drawFooter(ctx, page, pages) {
  font(ctx, 18);
  text(ctx, `Page ${page} of ${pages}`, W - M, H - 40, 'right', MUTED);
}

export async function renderQuotePages(q, s) {
  const pages = [];
  let { c, ctx } = newPage();
  pages.push(c);
  let y = drawHeader(ctx, q, s, true);
  y = drawTableHead(ctx, y);
  const bottom = H - M - 30;
  q.items.forEach((it, i) => {
    const r = rowLayout(ctx, it, i);
    if (y + r.h > bottom) {
      ({ c, ctx } = newPage());
      pages.push(c);
      y = drawTableHead(ctx, drawHeader(ctx, q, s, false));
    }
    y = drawRow(ctx, y, r);
  });
  const b = totalsBlock(ctx, q, s);
  if (y + b.h > bottom) {
    ({ c, ctx } = newPage());
    pages.push(c);
    y = drawHeader(ctx, q, s, false);
  }
  drawTotals(ctx, y, q, b);
  pages.forEach((p, i) => drawFooter(p.getContext('2d'), i + 1, pages.length));
  return pages;
}

const enc = new TextEncoder();

// Minimal PDF writer: one full-page JPEG per page.
function assemblePdf(jpegs) {
  const PW = 595.28, PH = 841.89;
  const chunks = [];
  const offsets = [];
  let len = 0;
  const push = (data) => {
    const b = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(b); len += b.length;
  };
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = jpegs.length;
  const pageIds = jpegs.map((_, i) => 3 + i * 3);
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${n} >>`));
  jpegs.forEach((j, i) => {
    const pid = 3 + i * 3, cid = pid + 1, iid = pid + 2;
    obj(pid, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] ` +
      `/Resources << /XObject << /Im0 ${iid} 0 R >> >> /Contents ${cid} 0 R >>`));
    const content = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    obj(cid, () => { push(`<< /Length ${content.length} >>\nstream\n`); push(content); push('\nendstream'); });
    obj(iid, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${j.w} /Height ${j.h} /ColorSpace /DeviceRGB ` +
        `/BitsPerComponent 8 /Filter /DCTDecode /Length ${j.bytes.length} >>\nstream\n`);
      push(j.bytes);
      push('\nendstream');
    });
  });
  const total = 3 + n * 3;
  const xref = len;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  push(x);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}

const toJpeg = (canvas) => new Promise((resolve, reject) =>
  canvas.toBlob(async (b) => {
    if (!b) return reject(new Error('Could not draw the PDF page.'));
    resolve({ bytes: new Uint8Array(await b.arrayBuffer()), w: canvas.width, h: canvas.height });
  }, 'image/jpeg', 0.9));

export async function buildQuotePdf(q, s) {
  const pages = await renderQuotePages(q, s);
  const jpegs = [];
  for (const p of pages) jpegs.push(await toJpeg(p));
  return assemblePdf(jpegs);
}

export const pdfFileName = (q) =>
  `${quoteLabel(q).replace(/\s+/g, '-')}-${q.customer.name.replace(/[^\p{L}\p{N}]+/gu, '-')}.pdf`.replace(/-+/g, '-');
