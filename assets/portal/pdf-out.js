// Turns a form plus the answers into the finished PDF.
import * as L from './vendor/pdf-lib.js';

let measurer;
async function helvetica() {
  if (!measurer) { const d = await L.PDFDocument.create(); measurer = await d.embedFont(L.StandardFonts.Helvetica); }
  return measurer;
}
export const ready = helvetica;

let chars;
// Emoji and some foreign letters can't be printed in the PDF's font, so they are taken out as soon as they're typed.
export function printable(text) {
  let out = '';
  chars ??= new Set(measurer.getCharacterSet());
  for (const c of String(text).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').normalize('NFC')) {
    if (c === '\n') { out += c; continue; }
    if (c >= ' ' && chars.has(c.codePointAt(0))) out += c;
  }
  return out;
}

// The same line breaks are used on screen and in the PDF, so what you see is what is saved.
export function wrap(text, size, width) {
  const w = (s) => measurer.widthOfTextAtSize(s, size), lines = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const part of para.split(/(?<= )/)) {
      if (w((line + part).trimEnd()) <= width) { line += part; continue; }
      if (line) lines.push(line.trimEnd());
      line = '';
      for (const c of part) { if (line && w((line + c).trimEnd()) > width) { lines.push(line); line = ''; } line += c; }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}
export const textWidth = (s, size) => measurer.widthOfTextAtSize(s, size);

// The largest size, from the form's own size down to 6, at which an answer fits every box it goes in. 0 if it can't fit.
export function fitSize(text, size, boxes, multi) {
  const fits = (z) => boxes.every(({ w, h }) => (multi ? wrap(text, z, w - 8).length * z * 1.15 <= h - 5 : textWidth(text, z) <= w - 6));
  for (let z = size; z >= Math.min(size, 6); z -= 0.5) if (fits(z)) return z;
  return 0;
}

export async function checkPdf(bytes) {
  const d = await L.PDFDocument.load(bytes, { updateMetadata: false });
  if (!d.getPageCount()) throw new Error('empty');
}

export async function photoToPdf(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, 2200 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  const jpg = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
  const d = await L.PDFDocument.create(), im = await d.embedJpg(await jpg.arrayBuffer());
  const wide = im.width > im.height, W = wide ? 841.89 : 595.28, H = wide ? 595.28 : 841.89;
  const f = Math.min((W - 24) / im.width, (H - 24) / im.height), p = d.addPage([W, H]);
  p.drawImage(im, { x: (W - im.width * f) / 2, y: (H - im.height * f) / 2, width: im.width * f, height: im.height * f });
  return d.save();
}

// Long answers print smaller rather than being cut off at the edge of the box.
function shrink(f, value) {
  const ws = f.acroField.getWidgets(), sizeIn = (d) => +(/([\d.]+)\s+Tf/.exec(d || '')?.[1] || 0);
  const size = sizeIn(ws[0]?.getDefaultAppearance() || f.acroField.getDefaultAppearance());
  if (!value || !size || f.isCombed()) return; // size 0 means the form already fits the text itself
  const fit = fitSize(value, size, ws.map((w) => { const r = w.getRectangle(); return { w: r.width, h: r.height }; }), f.isMultiline());
  if (fit !== size) f.setFontSize(fit || 6);
}

function fill(doc, fields, font) {
  const form = doc.getForm(), missed = [];
  for (const [name, value] of Object.entries(fields)) {
    try {
      const f = form.getField(name);
      if (f instanceof L.PDFTextField) { if (f.isRichFormatted()) f.disableRichFormatting(); f.setText(value || undefined); shrink(f, value); }
      else if (f instanceof L.PDFDropdown || f instanceof L.PDFOptionList) {
        const vals = [].concat(value).filter(Boolean);
        if (!vals.length) f.clear();
        else { const miss = vals.some((v) => !f.getOptions().includes(v)); if (miss && f instanceof L.PDFDropdown) f.enableEditing(); f.select(vals); }
      } else if (f instanceof L.PDFCheckBox || f instanceof L.PDFRadioGroup) {
        // Some forms name the choices 0, 1, 2 and keep the real answers in a separate list, in the same order.
        const off = L.PDFName.of('Off'), names = (f.acroField.getExportValues?.() || []).map((v) => v.decodeText()); let chosen = off;
        for (const [i, w] of f.acroField.getWidgets().entries()) {
          const on = w.getOnValue(), hit = on && value !== 'Off' && (on.decodeText() === value || names[i] === value);
          if (hit) chosen = on;
          w.setAppearanceState(hit ? on : off);
        }
        f.acroField.dict.set(L.PDFName.of('V'), chosen);
        if (value !== 'Off' && chosen === off) missed.push(name);
      }
    } catch (e) { console.error('field', name, e); missed.push(name); }
  }
  try { form.updateFieldAppearances(font); } catch (e) { console.error(e); missed.push('form text'); }
  return { form, missed };
}

// views: pdf.js viewports at scale 1, one per page, used to turn screen positions into PDF positions.
export async function makeFinished(bytes, state, views, hasFields) {
  const doc = await L.PDFDocument.load(bytes), font = await doc.embedFont(L.StandardFonts.Helvetica);
  if (hasFields) {
    const { form, missed } = fill(doc, state.fields, font);
    if (missed.length) throw new Error('Some answers could not be written into this form: ' + missed.join(', '));
    form.flatten({ updateFieldAppearances: false });
  }
  const pages = doc.getPages(), ink = L.rgb(16 / 255, 32 / 255, 74 / 255);
  for (const m of state.marks) {
    const page = pages[m.page], v = views[m.page], to = (x, y) => v.convertToPdfPoint(x, y);
    if (m.type === 'text') {
      wrap(m.text, m.size, m.w).forEach((line, i) => {
        if (!line) return;
        // 1.2 line height; Helvetica's baseline sits 0.93 of the size below the top of the line on screen.
        const [x, y] = to(m.x, m.y + m.size * (i * 1.2 + 0.93));
        page.drawText(line, { x, y, size: m.size, font, color: ink, rotate: L.degrees(v.rotation) });
      });
    } else {
      const k = m.w / m.bw, ops = [L.pushGraphicsState(), L.setStrokingColor(ink), L.setLineWidth(m.lw * k), L.setLineCap(L.LineCapStyle.Round), L.setLineJoin(L.LineJoinStyle.Round)];
      for (const s of m.strokes) {
        for (let i = 0; i < s.length; i += 2) ops.push((i ? L.lineTo : L.moveTo)(...to(m.x + s[i] * k, m.y + s[i + 1] * k)));
        if (s.length === 2) ops.push(L.lineTo(...to(m.x + s[0] * k + 0.01, m.y + s[1] * k)));
      }
      page.pushOperators(...ops, L.stroke(), L.popGraphicsState());
    }
  }
  return doc.save();
}
