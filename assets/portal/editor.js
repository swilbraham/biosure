// The on-screen form: shows each page with its answers on top.
// Positions are in PDF points from the top left of the page as displayed.
import * as pdfjs from './vendor/pdf.min.js';
import { ready, printable, wrap, textWidth, fitSize, makeFinished } from './pdf-out.js';
import { isMoney, workOut } from './sums.js';

const V = new URL('./vendor/', import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = V + 'pdf.worker.min.js';
const el = (tag, cls, props) => Object.assign(document.createElement(tag), cls && { className: cls }, props);
const TICK = { bw: 16, bh: 14, lw: 2.2, strokes: [[1, 8, 5.5, 12.5, 15, 1.5]] };
const CROSS = { bw: 13, bh: 13, lw: 2.2, strokes: [[1, 1, 12, 12], [12, 1, 1, 12]] };
const HINTS = { text: 'Tap where you want to type', tick: 'Tap where the tick goes', cross: 'Tap where the cross goes', date: 'Tap where today’s date goes', draw: 'Draw on the page. Choose Select to scroll again', place: 'Tap where the signature goes' };
const clone = (x) => JSON.parse(JSON.stringify(x));

export async function openEditor({ root, bytes, state, readonly, onChange, askSignature, ui }) {
  await ready();
  const task = pdfjs.getDocument({ data: bytes.slice(0), standardFontDataUrl: V + 'fonts/', wasmUrl: V + 'wasm/', isEvalSupported: false });
  const pdf = await task.promise;
  let S = state ? clone(state) : { v: 1, fields: {}, marks: [] };
  let tool = 'move', chosen = null, editing = null, signature = null, scale = 1, hasFields = false, closed = false;
  const past = [], pages = [], inputs = new Map();
  const off = new AbortController(), on = (t, e, f, o) => t.addEventListener(e, f, { signal: off.signal, ...o });

  const changed = () => onChange(S);
  const remember = () => { past.push(JSON.stringify(S)); if (past.length > 60) past.shift(); ui.undo.disabled = false; };

  // ---- boxes that are worked out from others (see sums.js)
  const answer = (name) => { const f = inputs.get(name); return f && [].concat(S.fields[name] ?? f.first ?? '').join('\n'); };
  const sums = new Set(); let stuck = null;
  const lock = (name, yes) => { sums[yes ? 'add' : 'delete'](name); for (const o of inputs.get(name).all) { o.n.readOnly = yes; o.n.classList.toggle('sum', yes); } };
  // On opening and after Undo: nothing is changed, only boxes that already hold the worked-out figure are locked.
  function lockSums() { for (const [name, v] of workOut(answer).out) lock(name, v !== null && v === answer(name)); }
  function doSums() {
    // A figure that can no longer be worked out is cleared first, so it is never counted as if typed by hand.
    for (let i = 0; i < 4; i++) {
      const r = workOut(answer); let again = false; stuck = r.problem;
      for (const [name, v] of r.out) {
        if (v === null && !sums.has(name)) continue;
        if ((v ?? '') !== answer(name)) { S.fields[name] = v ?? ''; for (const o of inputs.get(name).all) o.show(S.fields[name]); again = true; }
        lock(name, v !== null);
      }
      if (!again) break;
    }
  }

  // ---- pages
  root.replaceChildren(); root.classList.toggle('readonly', !!readonly);
  for (let i = 0; i < pdf.numPages; i++) {
    const page = await pdf.getPage(i + 1), view = page.getViewport({ scale: 1 });
    const box = el('div', 'page'), fields = el('div', 'layer fields'), layer = el('div', 'layer marks');
    box.style.setProperty('--w', view.width); box.style.setProperty('--h', view.height);
    box.setAttribute('aria-label', `Page ${i + 1} of ${pdf.numPages}`);
    layer.append(...[]); box.append(layer); layer.append(fields);
    root.append(box);
    const P = { i, page, view, box, layer, fields, canvas: null, job: null, drawn: 0, near: false };
    pages.push(P);
    if (!readonly) { await addFields(P); wire(P); }
  }
  lockSums();
  const fit = () => (root.clientWidth - 2 * parseFloat(getComputedStyle(root).paddingLeft)) / Math.max(...pages.map((p) => p.view.width));
  const setScale = (s) => {
    const mid = (scrollY + innerHeight / 2) / Math.max(1, document.documentElement.scrollHeight);
    scale = Math.min(4, Math.max(0.4, s)); root.style.setProperty('--s', scale);
    scrollTo(scrollX, mid * document.documentElement.scrollHeight - innerHeight / 2);
    clearTimeout(setScale.t); setScale.t = setTimeout(() => pages.forEach(draw), 200);
  };
  let fitted = true;
  setScale(Math.min(1.6, fit())); scrollTo(0, 0);
  on(window, 'resize', () => { if (fitted) setScale(Math.min(1.6, fit())); });
  ui.zoomIn.onclick = () => { fitted = false; setScale(scale * 1.25); };
  ui.zoomOut.onclick = () => { fitted = false; setScale(scale / 1.25); };

  async function draw(P) {
    if (closed) return;
    if (!P.near) { P.job?.cancel(); P.canvas?.remove(); if (P.canvas) P.canvas.width = 0; P.canvas = null; P.drawn = 0; return; }
    const r = Math.min(scale * Math.min(devicePixelRatio || 1, 2.5), Math.sqrt(12e6 / (P.view.width * P.view.height)));
    if (P.drawn === r) return;
    P.job?.cancel(); P.drawn = r;
    const vp = P.page.getViewport({ scale: r }), c = el('canvas', '', { width: Math.round(vp.width), height: Math.round(vp.height) });
    const job = P.job = P.page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp, annotationMode: readonly ? pdfjs.AnnotationMode.ENABLE : pdfjs.AnnotationMode.ENABLE_FORMS });
    try { await job.promise; P.canvas?.remove(); P.canvas = c; P.box.prepend(c); }
    catch (e) { if (P.drawn === r) P.drawn = 0; if (e.name !== 'RenderingCancelledException') console.error(e); }
  }
  const seen = new IntersectionObserver((es) => es.forEach((e) => { const P = pages.find((p) => p.box === e.target); P.near = e.isIntersecting; draw(P); }), { rootMargin: '900px 400px' });
  pages.forEach((P) => seen.observe(P.box));

  // ---- the form's own boxes
  async function addFields(P) {
    for (const a of await P.page.getAnnotations({ intent: 'display' })) {
      if (a.subtype !== 'Widget' || a.hidden || a.pushButton || a.fieldType === 'Sig' || !a.fieldName) continue;
      hasFields = true;
      const [x1, y1] = P.view.convertToViewportPoint(a.rect[0], a.rect[1]), [x2, y2] = P.view.convertToViewportPoint(a.rect[2], a.rect[3]), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
      const first = a.fieldValue; let n, read, show;
      if (a.checkBox || a.radioButton) {
        const mine = a.checkBox ? a.exportValue : a.buttonValue;
        n = el('input', 'field', { type: a.checkBox ? 'checkbox' : 'radio' });
        if (a.radioButton) { n.name = 'f:' + a.fieldName; }
        read = () => (n.checked ? mine : 'Off'); show = (v) => { n.checked = v === mine; };
      } else if (a.fieldType === 'Ch') {
        n = el('select', 'field', { multiple: !!a.multiSelect });
        n.append(el('option', '', { value: '', textContent: '' }), ...(a.options || []).map((o) => el('option', '', { value: o.displayValue, textContent: o.displayValue })));
        read = () => (a.multiSelect ? [...n.selectedOptions].map((o) => o.value).filter(Boolean) : n.value);
        show = (v) => { const vs = [].concat(v ?? []); for (const o of n.options) o.selected = vs.includes(o.value) || (a.options || []).some((p) => p.displayValue === o.value && vs.includes(p.exportValue)); };
      } else {
        n = el(a.multiLine ? 'textarea' : 'input', 'field');
        if (!a.multiLine) n.type = 'text';
        if (a.maxLen) n.maxLength = a.maxLen;
        n.autocomplete = 'off';
        read = () => n.value; show = (v) => { n.value = [].concat(v ?? '').join('\n'); };
      }
      n.setAttribute('aria-label', a.alternativeText || a.fieldName);
      if (a.readOnly) n.disabled = true;
      const fs = a.defaultAppearanceData?.fontSize || (a.multiLine ? 11 : Math.min(12, h * 0.68));
      for (const [k, v] of Object.entries({ x: Math.min(x1, x2), y: Math.min(y1, y2), fw: w, fh: h, fs })) n.style.setProperty('--' + k, v);
      if (!inputs.has(a.fieldName)) inputs.set(a.fieldName, { first, all: [], boxes: [] });
      const group = inputs.get(a.fieldName), typed = a.fieldType === 'Tx', size = typed && !a.comb && a.defaultAppearanceData?.fontSize;
      group.all.push({ n, show }); group.boxes.push({ w: a.rect[2] - a.rect[0], h: a.rect[3] - a.rect[1] });
      // Long answers shrink to fit, as they will in the finished PDF.
      const fit = () => (size ? fitSize(n.value, size, group.boxes, a.multiLine) : fs);
      if (size) { const put = show; show = (v) => { put(v); n.style.setProperty('--fs', fit() || 6); }; group.all.at(-1).show = show; }
      const before = S.fields[a.fieldName] ?? first; for (const o of group.all) o.show(before);
      let typing = false;
      on(n, 'focus', () => { typing = false; choose(null); if (sums.has(a.fieldName)) ui.say('This is added up for you. Change the prices to change it'); });
      if (isMoney(a.fieldName)) on(n, 'change', () => { if (stuck) ui.say(`The total can’t be added up because “${answer(stuck)}” isn’t a number`); });
      on(n, 'input', () => {
        if (!typing) { remember(); typing = true; }
        if (n.type !== 'checkbox' && n.type !== 'radio' && a.fieldType !== 'Ch') { const ok = printable(n.value); if (ok !== n.value) { n.value = ok; ui.say('That character can’t be printed in the form, so it was left out'); } }
        const was = [].concat(S.fields[a.fieldName] ?? first ?? '').join('\n');
        if (size && !fit() && n.value.length > was.length) { show(was); ui.say('This box is full. Put the rest in a notes box, or add it with the Text tool'); return; }
        S.fields[a.fieldName] = read();
        if (size) n.style.setProperty('--fs', fit() || 6);
        for (const o of inputs.get(a.fieldName).all) if (o.n !== n) o.show(S.fields[a.fieldName]);
        if (isMoney(a.fieldName)) doSums();
        if (n.type === 'checkbox' || n.type === 'radio') typing = false;
        changed();
      });
      P.fields.append(n);
    }
  }

  // ---- marks: typed text, ticks, signatures, drawing
  const heightOf = (m) => (m.type === 'text' ? Math.max(1, wrap(m.text, m.size, m.w).length) * m.size * 1.2 : m.w * m.bh / m.bw);
  function paint(m, n) {
    const h = heightOf(m);
    for (const [k, v] of Object.entries({ x: m.x, y: m.y, mw: m.w, mh: h, fs: m.size || 0 })) n.style.setProperty('--' + k, v);
    n.classList.toggle('on', chosen === m.id && !editing);
    if (m.type === 'text') n.firstChild.textContent = wrap(m.text, m.size, m.w).join('\n');
  }
  function build(m) {
    const n = el('div', 'mark ' + (m.type === 'text' ? 'text' : 'ink')); n.dataset.id = m.id;
    if (m.type === 'text') n.append(el('span'));
    else {
      const ns = 'http://www.w3.org/2000/svg', g = document.createElementNS(ns, 'svg');
      g.setAttribute('viewBox', `0 0 ${m.bw} ${m.bh}`);
      for (const s of m.strokes) { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', path(s)); p.setAttribute('stroke-width', m.lw); g.append(p); }
      n.append(g);
    }
    n.append(el('div', 'grip')); paint(m, n); return n;
  }
  const path = (s) => { let d = `M${s[0]} ${s[1]}`; for (let i = 2; i < s.length; i += 2) d += `L${s[i]} ${s[i + 1]}`; return s.length === 2 ? d + 'h.01' : d; };
  const node = (id) => root.querySelector(`.mark[data-id="${id}"]`), mark = (id) => S.marks.find((m) => m.id === id);
  const repaint = (id) => { const m = mark(id), n = node(id); if (m && n) paint(m, n); };
  function showAll() { root.querySelectorAll('.mark').forEach((n) => n.remove()); for (const m of S.marks) pages[m.page]?.layer.append(build(m)); }
  function choose(id) {
    const old = chosen; chosen = id; if (old) repaint(old); if (id) repaint(id);
    ui.markTools.hidden = !id || !!editing; ui.hint.hidden = !ui.hint.textContent || !ui.markTools.hidden;
    if (id) ui.markTools.querySelector('[data-do=edit]').hidden = mark(id).type !== 'text';
  }
  function add(P, m) {
    remember(); m = { id: crypto.randomUUID(), page: P.i, ...m };
    m.x = Math.max(0, Math.min(m.x, P.view.width - Math.min(m.w, P.view.width)));
    m.y = Math.max(0, Math.min(m.y, P.view.height - 4));
    S.marks.push(m); P.layer.append(build(m)); changed(); return m;
  }
  const inked = (shape, w, x, y, P) => add(P, { type: 'ink', ...clone(shape), x: x - w / 2, y: y - w * shape.bh / shape.bw / 2, w });

  function edit(id, fresh) {
    stopEdit(); const m = mark(id), n = node(id); if (!m || !n) return;
    if (!fresh) remember();
    const t = el('textarea', '', { value: m.text, autocomplete: 'off' }); t.setAttribute('aria-label', 'Text');
    // While typing, the box reaches the page edge; afterwards it shrinks to fit, unless its width was set by hand.
    if (m.auto) m.w = Math.max(60, pages[m.page].view.width - m.x - 18);
    editing = { id, t }; choose(id); paint(m, n);
    n.firstChild.style.visibility = 'hidden'; n.append(t);
    t.addEventListener('input', () => {
      const ok = printable(t.value); if (ok !== t.value) { t.value = ok; ui.say('That character can’t be printed in the form, so it was left out'); }
      m.text = t.value; paint(m, n); changed();
    });
    t.addEventListener('blur', () => { if (editing?.t === t) stopEdit(); });
    t.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); stopEdit(); } });
    t.focus(); t.setSelectionRange(t.value.length, t.value.length);
  }
  function stopEdit() {
    if (!editing) return; const { id, t } = editing; editing = null; const m = mark(id); t.remove();
    if (!m) return;
    if (!m.text.trim()) { S.marks = S.marks.filter((x) => x !== m); node(id)?.remove(); if (chosen === id) choose(null); changed(); return; }
    if (m.auto) m.w = Math.max(...wrap(m.text, m.size, m.w).map((l) => textWidth(l, m.size))) + 2;
    node(id).firstChild.style.visibility = ''; choose(tool === 'move' ? id : null); repaint(id);
  }

  // ---- touch, pen and mouse
  function wire(P) {
    const at = (e) => { const r = P.layer.getBoundingClientRect(); return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale]; };
    let wasEditing = false;
    on(P.layer, 'pointerdown', (e) => {
      wasEditing = !!editing;
      if (e.button || !e.isPrimary || e.target.closest('textarea,.field')) return;
      if (tool === 'draw') return pen(P, e, at);
      const n = e.target.closest('.mark');
      if (tool === 'move' && n) return drag(P, e, n, at);
    });
    on(P.layer, 'click', (e) => {
      if (e.target.closest('textarea,.field')) return;
      const [x, y] = at(e), n = e.target.closest('.mark');
      if (tool === 'move') { if (!n) choose(null); return; }
      if (tool === 'text') {
        if (n) return edit(n.dataset.id);
        // The first tap after typing only closes the keyboard.
        if (wasEditing) return;
        const size = 11, m = add(P, { type: 'text', text: '', size, auto: true, x, y: y - size * 0.7, w: Math.max(60, P.view.width - x - 18) });
        return edit(m.id, true);
      }
      if (tool === 'tick') inked(TICK, 14, x, y, P);
      if (tool === 'cross') inked(CROSS, 12, x, y, P);
      if (tool === 'date') { const text = new Date().toLocaleDateString('en-GB'), size = 11, w = textWidth(text, size) + 2; add(P, { type: 'text', text, size, x: x - w / 2, y: y - size * 0.6, w }); setTool('move'); }
      if (tool === 'place' && signature) { const m = inked(signature, Math.min(150, P.view.width * 0.4), x, y, P); signature = null; setTool('move'); choose(m.id); }
    });
  }
  function drag(P, e, n, at) {
    e.preventDefault(); const id = n.dataset.id, m = mark(id), grip = !!e.target.closest('.grip'), [sx, sy] = at(e), was = { ...m }, already = chosen === id;
    let moved = false; n.setPointerCapture(e.pointerId); choose(id);
    const move = (ev) => {
      const [x, y] = at(ev), dx = x - sx, dy = y - sy;
      if (!moved) { if (Math.hypot(dx, dy) * scale < 5) return; moved = true; remember(); }
      if (grip) m.auto = false;
      if (grip) m.w = Math.max(m.type === 'text' ? m.size * 2 : 5, Math.min(P.view.width - m.x, was.w + dx));
      else { m.x = Math.max(0, Math.min(P.view.width - Math.min(m.w, P.view.width), was.x + dx)); m.y = Math.max(0, Math.min(P.view.height - 6, was.y + dy)); }
      paint(m, n);
    };
    const end = (ev) => {
      n.removeEventListener('pointermove', move); n.removeEventListener('pointerup', end); n.removeEventListener('pointercancel', end);
      if (moved) changed(); else if (already && !grip && m.type === 'text' && ev.type === 'pointerup') edit(id);
    };
    n.addEventListener('pointermove', move); n.addEventListener('pointerup', end); n.addEventListener('pointercancel', end);
  }
  function pen(P, e, at) {
    e.preventDefault(); const pts = [...at(e)], ns = 'http://www.w3.org/2000/svg', g = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path'), lw = 1.6;
    g.setAttribute('viewBox', `0 0 ${P.view.width} ${P.view.height}`); g.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;fill:none;stroke:#10204A;stroke-linecap:round;stroke-linejoin:round;pointer-events:none';
    p.setAttribute('stroke-width', lw); g.append(p); P.layer.append(g); P.layer.setPointerCapture(e.pointerId);
    const show = () => p.setAttribute('d', path(pts)); show();
    const move = (ev) => { if (ev.pointerId !== e.pointerId) return; for (const c of ev.getCoalescedEvents?.().length ? ev.getCoalescedEvents() : [ev]) { const [x, y] = at(c), n = pts.length; if (Math.hypot(x - pts[n - 2], y - pts[n - 1]) > 0.5) pts.push(x, y); } show(); };
    const end = (ev) => { if (ev.pointerId !== e.pointerId) return; P.layer.removeEventListener('pointermove', move); P.layer.removeEventListener('pointerup', end); P.layer.removeEventListener('pointercancel', end); g.remove(); const s = shape([pts], lw); add(P, { type: 'ink', ...s, x: s.x, y: s.y, w: s.bw }); };
    P.layer.addEventListener('pointermove', move); P.layer.addEventListener('pointerup', end); P.layer.addEventListener('pointercancel', end);
  }

  // ---- tools
  function setTool(t) {
    stopEdit(); tool = t; if (t !== 'move') choose(null);
    root.className = root.className.replace(/\btool-\w+/g, '').trim() + ' tool-' + t;
    for (const b of ui.tools.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', b.dataset.tool === (t === 'place' ? 'sign' : t));
    ui.hint.textContent = HINTS[t] || ''; ui.hint.hidden = !HINTS[t];
  }
  ui.tools.onclick = async (e) => {
    const t = e.target.closest('[data-tool]')?.dataset.tool; if (!t) return;
    if (t !== 'sign') return setTool(t);
    setTool('move'); const s = await askSignature(); if (s && !closed) { signature = s; setTool('place'); }
  };
  ui.markTools.onclick = (e) => {
    const d = e.target.closest('[data-do]')?.dataset.do, m = mark(chosen); if (!d || !m) return;
    if (d === 'edit') return edit(m.id);
    remember();
    if (d === 'delete') { S.marks = S.marks.filter((x) => x !== m); node(m.id)?.remove(); choose(null); }
    else {
      const k = d === 'bigger' ? 1.15 : 1 / 1.15;
      if (m.type === 'text') { const one = wrap(m.text, m.size, m.w).length, s = Math.min(60, Math.max(5, m.size * k)); m.size = s; if (one === 1) m.w = textWidth(m.text, s) + 2; else m.w = Math.min(pages[m.page].view.width - m.x, m.w * s / (s / k)); }
      else m.w = Math.min(600, Math.max(5, m.w * k));
      repaint(m.id);
    }
    changed();
  };
  ui.undo.disabled = true;
  ui.undo.onclick = () => {
    stopEdit(); choose(null); const was = past.pop(); ui.undo.disabled = !past.length; if (!was) return;
    S = JSON.parse(was); for (const [name, f] of inputs) for (const o of f.all) o.show(S.fields[name] ?? f.first); lockSums();
    showAll(); changed();
  };
  on(document, 'keydown', (e) => {
    if (e.target.closest?.('input,textarea,select,dialog')) return;
    if (chosen && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); ui.markTools.querySelector('[data-do=delete]').click(); }
    if (e.key === 'Escape') choose(null);
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); ui.undo.click(); }
  });
  showAll(); if (!readonly) setTool(hasFields ? 'move' : 'text');
  else { ui.hint.hidden = ui.markTools.hidden = true; }

  return {
    get state() { return S; },
    settle: stopEdit,
    isBlank: () => !S.marks.length && !Object.keys(S.fields).length,
    finished: () => makeFinished(bytes, S, pages.map((p) => p.view), hasFields),
    close() { stopEdit(); closed = true; off.abort(); seen.disconnect(); clearTimeout(setScale.t); pages.forEach((p) => p.job?.cancel()); root.replaceChildren(); root.className = 'pages'; ui.markTools.hidden = ui.hint.hidden = true; task.destroy(); },
  };
}

// Trims strokes to their own box so they can be placed and resized.
export function shape(strokes, lw) {
  const xs = strokes.flatMap((s) => s.filter((_, i) => i % 2 === 0)), ys = strokes.flatMap((s) => s.filter((_, i) => i % 2));
  const x = Math.min(...xs) - lw, y = Math.min(...ys) - lw, r = (n) => Math.round(n * 100) / 100;
  return { x, y, bw: r(Math.max(...xs) - x + lw), bh: r(Math.max(...ys) - y + lw), lw, strokes: strokes.map((s) => s.map((n, i) => r(n - (i % 2 ? y : x)))) };
}
