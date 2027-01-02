// Works out the money boxes on BioSure's own quote and job forms, by the names of the boxes.
// A box it can't work out is left for typing by hand.
const ZERO = /^(free|included|inc|nil|none|no charge|n\/?a|-)$/i;
// Returns pence, null for an empty box, or NaN for something that isn't an amount.
export function pence(text) {
  const t = String(text ?? '').replace(/[£,\s]/g, '');
  if (!t) return null;
  if (ZERO.test(String(text).trim())) return 0;
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? times(Number(t), 100) : NaN;
}
const times = (a, b) => { const n = Number((a * b).toFixed(6)); return Math.sign(n) * Math.round(Math.abs(n)) || 0; };
export const money = (p) => (p < 0 ? '-' : '') + (Math.abs(p) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const BASE = 'Total before VAT (£)', RATE = 'VAT rate', VAT = 'VAT, if charged (£)', TOTAL = 'Total to pay (£)';
const AGREED = 'Price agreed', FINAL = 'Final price (£)', PAID = 'Already paid (£)', LEFT = 'Left to pay (£)';
const SINGLE = new Set([BASE, RATE, VAT, TOTAL, AGREED, FINAL, PAID, LEFT]);
export const isMoney = (name) => SINGLE.has(name) || /^(Price line|Extra|Change) \d+, (quantity|unit price|amount|price|wanted)/.test(name);

// get(name): the answer now, or undefined if the form has no such box.
// out: box name -> text to show, or null where it can't be worked out. problem: a box whose words stop the sum.
export function workOut(get) {
  const out = new Map(); let problem = null;
  const bad = (name) => { problem ??= name; return NaN; };
  const read = (name) => { const v = out.has(name) ? out.get(name) : get(name), p = pence(v); return Number.isNaN(p) ? bad(name) : p; };
  const put = (name, p) => { if (get(name) !== undefined) out.set(name, p === null || Number.isNaN(p) ? null : money(p)); };
  const add = (names) => { const ps = names.map(read).filter((p) => p !== null); return ps.length ? ps.reduce((a, b) => a + b, 0) : null; };
  const rows = (make) => { const r = []; for (let i = 1; get(make(i)) !== undefined; i++) r.push(i); return r; };

  if (get(BASE) !== undefined) {
    const lines = rows((i) => `Price line ${i}, amount (£)`);
    const amounts = lines.map((i) => {
      const unit = pence(get(`Price line ${i}, unit price (£)`)), q = String(get(`Price line ${i}, quantity`) ?? '').trim(), n = q === '' ? 1 : /^(\d+\.?\d*|\.\d+)$/.test(q.replace(/,/g, '')) ? Number(q.replace(/,/g, '')) : NaN;
      const name = `Price line ${i}, amount (£)`; out.set(name, unit === null || Number.isNaN(unit) || Number.isNaN(n) ? null : money(times(unit, n)));
      return name;
    });
    const extras = rows((i) => `Extra ${i}, price (£)`).filter((i) => get(`Extra ${i}, wanted?`) === 'Yes').map((i) => `Extra ${i}, price (£)`);
    // Amounts typed by hand still count: read them from the form where the line itself can't be worked out.
    const value = (name) => { const p = pence(out.get(name) ?? get(name)); return Number.isNaN(p) ? bad(name) : p; };
    const ps = [...amounts, ...extras].map(value).filter((p) => p !== null);
    put(BASE, ps.length ? ps.reduce((a, b) => a + b, 0) : null);
    const base = value(BASE), rate = get(RATE);
    put(VAT, base === null ? null : rate === 'No VAT' ? 0 : /^\d+%$/.test(rate || '') ? times(base, parseInt(rate, 10) / 100) : null);
    const vat = value(VAT); put(TOTAL, base === null ? null : base + (vat ?? 0));
  }
  if (get(FINAL) !== undefined) {
    const agreed = read(AGREED), changes = add(rows((i) => `Change ${i}, price change (£)`).map((i) => `Change ${i}, price change (£)`));
    put(FINAL, agreed === null ? null : agreed + (changes ?? 0));
    const final = pence(out.get(FINAL) ?? get(FINAL)), paid = read(PAID); put(LEFT, final === null ? null : final - (paid ?? 0));
  }
  return { out, problem };
}
