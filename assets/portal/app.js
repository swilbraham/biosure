import { putDraft, getDraft, dropDraft, allDrafts, clearDrafts } from './drafts.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, props) => Object.assign(document.createElement(tag), cls && { className: cls }, props);
const show = (id) => { for (const v of ['signin', 'library', 'editor']) $(v).hidden = v !== id; };
const LIMIT = 25 * 1024 * 1024;

class ApiError extends Error { constructor(status, data) { super(data.error || 'Something went wrong. Please try again.'); this.status = status; this.data = data; } }
const OFFLINE = 'No connection. Check your signal and try again.';

async function api(action, { query, body, raw } = {}) {
  let r;
  try {
    r = await fetch('/api/portal?' + new URLSearchParams({ a: action, ...query }), {
      method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch { throw new ApiError(0, { error: OFFLINE }); }
  if (r.ok) return raw ? r : r.json();
  const data = await r.json().catch(() => ({}));
  // Signed out part-way through: sign in again on top of whatever is open, then carry on.
  if (r.status === 401 && action !== 'login' && action !== 'me') { await signInAgain(); return api(action, { query, body, raw }); }
  throw new ApiError(r.status, data);
}

// ---- dialogs
function ask({ title, text = '', fields = [], buttons, run }) {
  const d = $('ask'), box = $('ask-fields'); $('ask-title').textContent = title; $('ask-text').textContent = text; $('ask-error').textContent = '';
  box.replaceChildren(...fields.flatMap((f) => {
    if (f.choices) return f.choices.map(([value, label], i) => { const l = el('label', 'choice'); l.append(el('input', '', { type: 'radio', name: f.name, value, checked: i === 0 }), el('span', '', { textContent: label })); return l; });
    const l = el('label', '', { textContent: f.label }); l.append(el('input', '', { type: 'text', name: f.name, value: f.value || '', placeholder: f.hint || '', maxLength: 140, autocomplete: 'off' }));
    if (f.type) { l.querySelector('input').type = f.type; l.querySelector('input').autocomplete = f.auto; }
    return l;
  }));
  return new Promise((done) => {
    const form = d.querySelector('form'), end = (v) => { form.onsubmit = d.oncancel = null; d.close(); box.replaceChildren(); done(v); };
    const all = buttons.map(([value, label, cls], i) => { const b = el('button', cls || '', { textContent: label, type: i ? 'button' : 'submit' }); if (i) b.onclick = () => end(value); return b; });
    $('ask-buttons').replaceChildren(...all);
    form.onsubmit = async (e) => {
      e.preventDefault(); const values = Object.fromEntries(new FormData(form));
      if (!run) return end({ button: buttons[0][0], ...values });
      all.forEach((b) => { b.disabled = true; }); $('ask-error').textContent = '';
      try { const r = await run(values); end(r ?? true); } catch (err) { $('ask-error').textContent = err.message; all.forEach((b) => { b.disabled = false; }); }
    };
    d.oncancel = (e) => { e.preventDefault(); if (!all[0].disabled && buttons.length > 1) end(null); };
    d.showModal(); const first = box.querySelector('input[type=text]'); if (first) { first.focus(); first.select(); }
  });
}
let again;
function signInAgain() {
  return (again ??= (async () => {
    while ($('ask').open) await new Promise((r) => setTimeout(r, 300)).then(() => { if ($('ask').open && $('ask-buttons').firstChild?.disabled) throw new ApiError(401, { error: 'You’ve been signed out. Close this and sign in again.' }); });
    await ask({ title: 'Please sign in again', text: 'Your work is still here.', fields: [{ name: 'login', label: 'Email', type: 'email', auto: 'username' }, { name: 'password', label: 'Password', type: 'password', auto: 'current-password' }], buttons: [['ok', 'Sign in', 'primary']], run: (v) => api('login', { body: { login: v.login, password: v.password } }) });
  })().finally(() => { again = null; }));
}

// ---- sign in and out
$('reveal').onclick = () => { const p = $('password'), on = p.type === 'password'; p.type = on ? 'text' : 'password'; $('reveal').textContent = on ? 'Hide' : 'Show'; $('reveal').setAttribute('aria-pressed', on); };
$('signin-form').onsubmit = async (e) => {
  e.preventDefault(); const b = e.submitter || $('signin-form').querySelector('[type=submit]'); b.disabled = true; $('signin-error').textContent = '';
  try { await api('login', { body: { login: $('login').value, password: $('password').value } }); $('password').value = ''; await route(); }
  catch (err) { $('signin-error').textContent = err.message; } finally { b.disabled = false; }
};
$('signout').onclick = async () => {
  const unsaved = await allDrafts().catch(() => []);
  if (unsaved.length && !(await ask({ title: 'Some work hasn’t been saved online', text: `${unsaved.map((d) => d.name).join(', ')}: signing out deletes the unsaved changes from this device. To keep them, go back, open the document and tap Save.`, buttons: [['no', 'Go back', 'primary'], ['yes', 'Sign out and lose them', 'danger']] }).then((r) => r === 'yes'))) return;
  try { await api('logout', { body: {} }); } catch (err) { return notice(err.message, true); }
  await clearDrafts().catch(() => {}); location.replace('/portal/');
};

// ---- the list
let items = [];
const when = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function notice(text, bad) { const n = $('list-notice'); n.textContent = text || ''; n.hidden = !text; n.classList.toggle('bad', !!bad); }
const button = (label, cls, fn) => { const b = el('button', cls, { textContent: label }); b.onclick = async () => { b.disabled = true; try { await fn(); } catch (e) { notice(e.message, true); } finally { b.disabled = false; } }; return b; };

async function download(item, finished) {
  const r = await api('file', { query: { id: item.id, ...(finished && { which: 'finished' }) }, raw: true });
  const a = el('a', '', { href: URL.createObjectURL(await r.blob()), download: `${item.name.replace(/[\\/:*?"<>|]/g, '-')}.${finished ? 'pdf' : item.ext}` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const rename = async (i) => { if (await ask({ title: 'Rename', fields: [{ name: 'name', label: 'Name', value: i.name }], buttons: [['ok', 'Save name', 'primary'], [null, 'Cancel']], run: (v) => api('rename', { body: { id: i.id, name: v.name } }) })) await load(); };
const remove = async (i) => {
  const text = i.status === 'blank' ? 'This deletes the blank form for good. Jobs already started from it are kept.' : 'This deletes the document for good. It can’t be undone.';
  if (await ask({ title: `Delete “${i.name}”?`, text, buttons: [['ok', 'Delete', 'primary'], [null, 'Keep it']], run: () => api('remove', { body: { id: i.id } }) })) { await dropDraft(i.id).catch(() => {}); await load(); }
};
async function start(i) {
  const r = await ask({ title: `Fill in “${i.name}”`, text: 'The blank form is kept so you can use it again.', fields: [{ name: 'name', label: 'Name for this job', value: `${i.name} ${new Date().toLocaleDateString('en-GB').replaceAll('/', '-')}` }], buttons: [['ok', 'Start', 'primary'], [null, 'Cancel']], run: (v) => api('start', { body: { id: i.id, name: v.name } }) });
  if (r?.item) location.hash = '#/doc/' + r.item.id;
}
function row(i, drafts) {
  const li = el('li'), t = el('div', 'item-text'), acts = el('div', 'item-actions'), pdf = i.ext === 'pdf';
  const info = i.status === 'blank' ? `${pdf ? 'PDF form' : i.ext.startsWith('x') ? 'Excel file' : 'Word file'}, added ${when(i.created)}` : `${i.form && !i.name.startsWith(i.form) ? i.form + ', ' : ''}${i.status === 'done' ? 'completed' : 'last saved'} ${when(i.updated)}`;
  t.append(el('b', '', { textContent: i.name }), el('span', '', { textContent: info.charAt(0).toUpperCase() + info.slice(1) + (drafts.has(i.id) ? '. Has changes on this device not saved online' : '') }));
  const go = () => { location.hash = '#/doc/' + i.id; };
  if (i.status === 'doing') acts.append(button('Continue', 'primary', go));
  if (i.status === 'blank') acts.append(pdf ? button('Fill in', 'primary', () => start(i)) : button('Download', '', () => download(i)));
  if (i.status === 'done') acts.append(...(pdf ? [button('View', '', go)] : []), button('Download', '', () => download(i, i.hasFinished)));
  acts.append(button('Rename', 'plain', () => rename(i)), button('Delete', 'plain danger', () => remove(i)));
  li.append(t, acts); return li;
}
async function list() {
  const q = $('search').value.trim().toLowerCase(), drafts = new Set((await allDrafts().catch(() => [])).map((d) => d.id));
  const empty = { doing: 'Nothing in progress. Choose a blank form below to start one.', blank: 'No blank forms yet. Upload your first form above.', done: 'Nothing completed yet.' };
  for (const s of ['doing', 'blank', 'done']) {
    const mine = items.filter((i) => i.status === s && (!q || (i.name + ' ' + (i.form || '')).toLowerCase().includes(q))).sort((a, b) => (s === 'blank' ? a.name.localeCompare(b.name) : b.updated - a.updated));
    $(s).replaceChildren(...(mine.length ? mine.map((i) => row(i, drafts)) : [el('li', 'empty', { textContent: q ? 'No matches.' : empty[s] })]));
  }
}
async function load() { items = (await api('list')).items; await list(); }
$('search').oninput = list;

// ---- uploading
async function send(blob, ext) {
  const t = await api('ticket', { body: { ext, size: blob.size } });
  try {
    if (t.mode === 'blob') { const { put } = await import('./vendor/blob.js'); await put(t.path, blob, { access: 'private', token: t.token, contentType: t.type }); }
    else { const r = await fetch(t.url, { method: 'PUT', body: blob }); if (!r.ok) throw new Error(); }
  } catch (e) { console.error(e); throw new Error('The upload didn’t finish. Check your signal and try again.'); }
  return t.path;
}
async function prepare(file) {
  let ext = file.name.split('.').pop().toLowerCase(), blob = file;
  const out = await import('./pdf-out.js');
  if (file.type.startsWith('image/') || /^(jpe?g|png|heic|heif|webp)$/.test(ext)) {
    try { blob = new Blob([await out.photoToPdf(file)], { type: 'application/pdf' }); ext = 'pdf'; } catch { throw new Error(`“${file.name}” is a type of photo this browser can’t open. Save it as a JPG first.`); }
  } else if (!/^(pdf|docx?|xlsx?)$/.test(ext)) throw new Error(`“${file.name}” can’t be uploaded. Use PDF, Word, Excel, JPG or PNG.`);
  if (!blob.size) throw new Error(`“${file.name}” is empty.`);
  if (blob.size > LIMIT) throw new Error(`“${file.name}” is over 25 MB.`);
  if (ext === 'pdf' && blob === file) { try { await out.checkPdf(await file.arrayBuffer()); } catch (e) { console.error(e); throw new Error(`“${file.name}” can’t be opened. It may be damaged or locked with a password.`); } }
  return { blob, ext };
}
$('upload').onclick = () => $('picker').click();
$('picker').onchange = async () => {
  const files = [...$('picker').files]; $('picker').value = ''; notice(); const problems = []; let added = 0;
  for (const f of files) {
    try {
      notice(`Checking “${f.name}”`); const { blob, ext } = await prepare(f); notice();
      const text = ext === 'pdf' ? '' : 'Word and Excel files can be stored and downloaded here, but not filled in on screen. To fill it in here, save it as a PDF first.';
      const r = await ask({ title: 'Upload document', text, fields: [{ name: 'name', label: 'Name', value: f.name.replace(/\.[^.]+$/, '') }, { name: 'status', choices: [['blank', 'Blank form to fill in and reuse'], ['done', 'Already completed, just store it']] }], buttons: [['ok', 'Upload', 'primary'], [null, 'Skip']],
        run: async (v) => { if (!v.name.trim()) throw new Error('Please give it a name.'); return api('add', { body: { path: await send(blob, ext), name: v.name, status: v.status } }); } });
      if (r) added++;
    } catch (e) { problems.push(e.message); }
  }
  await load().catch((e) => problems.push(e.message));
  notice([added && `${added} ${added === 1 ? 'document' : 'documents'} uploaded.`, ...problems].filter(Boolean).join(' '), problems.length);
};

// ---- filling in a document
let doc = null; // { item, editor, rev, edits, saved, busy }
function status(text, bad) { $('save-state').textContent = text; $('save-state').classList.toggle('bad', !!bad); }
let sayTimer; const ui = { tools: $('tools'), undo: $('undo'), markTools: $('mark-tools'), hint: $('hint'), zoomIn: $('zoom-in'), zoomOut: $('zoom-out'), say(t) { status(t, true); clearTimeout(sayTimer); sayTimer = setTimeout(() => doc && progress(), 4000); } };
const dirty = (d) => d.edits !== d.saved;
const progress = () => status(doc.readonly ? 'Completed ' + when(doc.item.updated) : dirty(doc) ? 'Not saved online yet' : 'Saved ' + when(doc.item.updated), !doc.readonly && dirty(doc));

async function openDoc(id) {
  show('editor'); $('pages').replaceChildren(); $('doc-name').textContent = ''; $('editor').classList.add('readonly-view'); $('save').hidden = $('finish').hidden = true; status('Opening');
  let { item, state } = await api('state', { query: { id } });
  if (item.ext !== 'pdf' || item.status === 'blank') { location.replace('#/'); return; }
  const readonly = item.status === 'done', draft = readonly ? null : await getDraft(id).catch(() => null);
  let fromDraft = false;
  if (draft) {
    if (draft.rev === item.rev) fromDraft = true;
    else fromDraft = (await ask({ title: 'Two versions of this document', text: `This device has changes that were never saved online (${when(draft.at)}). Another device saved a different version (${when(item.updated)}). Which one do you want to keep?`, buttons: [['mine', 'Keep this device’s version', 'primary'], ['theirs', 'Keep the saved version']] }))?.button === 'mine';
    if (fromDraft) state = draft.state; else await dropDraft(id);
  }
  const [{ openEditor }, bytes] = await Promise.all([import('./editor.js'), api('file', { query: { id, ...(readonly && item.hasFinished && { which: 'finished' }) }, raw: true }).then((r) => r.arrayBuffer())]);
  if (location.hash !== '#/doc/' + id) return;
  $('doc-name').textContent = item.name; $('editor').classList.toggle('readonly-view', readonly);
  $('save').hidden = $('finish').hidden = false; $('save').textContent = readonly ? 'Download' : 'Save'; $('finish').textContent = readonly ? 'Make changes' : 'Finish'; $('finish').hidden = readonly && !item.hasFinished;
  $('save').className = readonly ? 'primary' : 'on-dark'; $('finish').className = readonly ? 'on-dark' : 'primary';
  const d = doc = { item, readonly, rev: item.rev, edits: fromDraft ? 1 : 0, saved: 0 };
  d.editor = await openEditor({ root: $('pages'), bytes, readonly, state: readonly ? null : state, askSignature, ui, onChange() {
    d.edits++; progress(); clearTimeout(d.t); d.t = setTimeout(() => keep(d), 400); d.auto ??= setTimeout(() => { d.auto = null; if (doc === d) save().catch(() => {}); }, 60000);
  } });
  progress();
}
// A failed local copy must be visible: it is the safety net.
const keep = (d) => putDraft({ id: d.item.id, name: d.item.name, rev: d.rev, state: d.editor.state, at: Date.now() }).catch((e) => { console.error(e); if (doc === d) status('This device can’t keep a backup. Tap Save often', true); });

async function save() {
  const d = doc; if (!d || d.readonly) return true;
  if (d.busy) { await d.busy.catch(() => {}); }
  if (!dirty(d)) return true;
  clearTimeout(d.t); clearTimeout(d.auto); d.auto = null;
  const at = d.edits, state = JSON.parse(JSON.stringify(d.editor.state)); await keep(d); status('Saving');
  d.busy = (async () => {
    for (;;) {
      try {
        const r = await api('save', { body: { id: d.item.id, rev: d.rev, state } });
        d.item = r.item; d.rev = r.item.rev; d.saved = at;
        if (dirty(d)) await keep(d); else await dropDraft(d.item.id).catch(() => {});
        if (doc === d) progress(); return true;
      } catch (e) {
        if (e.status === 409 && e.data.rev !== undefined && !e.data.closed) {
          const pick = (await ask({ title: 'Changed on another device', text: 'This document was also saved somewhere else. Which version do you want to keep?', buttons: [['mine', 'Keep what’s on this screen', 'primary'], ['theirs', 'Load the other version']] }))?.button;
          if (pick === 'mine') { d.rev = e.data.rev; continue; }
          await dropDraft(d.item.id); d.saved = d.edits; leave(); await openDoc(d.item.id); return true;
        }
        if (doc === d) { status(e.status ? e.message : 'No signal. Your work is kept on this device', true); d.auto ??= setTimeout(() => { d.auto = null; if (doc === d) save().catch(() => {}); }, 30000); }
        throw e;
      }
    }
  })();
  try { return await d.busy; } finally { d.busy = null; }
}
function leave() { if (!doc) return; clearTimeout(doc.t); clearTimeout(doc.auto); doc.editor?.close(); doc = null; }

$('save').onclick = async () => {
  if (!doc) return; $('save').disabled = true;
  try { if (doc.readonly) await download(doc.item, doc.item.hasFinished); else { doc.editor.settle(); await save(); } } catch (e) { if (doc?.readonly) status(e.message, true); } finally { $('save').disabled = false; }
};
$('back').onclick = async () => {
  if (doc?.editor && !doc.readonly) { doc.editor.settle(); $('back').disabled = true; try { await save(); } catch { /* kept on this device and shown in the list */ } finally { $('back').disabled = false; } }
  location.hash = '#/';
};
$('finish').onclick = async () => {
  const d = doc; if (!d) return;
  if (d.readonly) {
    if (await ask({ title: 'Make changes?', text: 'This moves the document back to In progress. The finished copy stays until you finish it again.', buttons: [['ok', 'Make changes', 'primary'], [null, 'Cancel']], run: () => api('reopen', { body: { id: d.item.id } }) })) { leave(); await openDoc(d.item.id).catch(failed); }
    return;
  }
  d.editor.settle();
  const done = await ask({ title: 'Finish this document?', text: d.editor.isBlank() ? 'Nothing has been filled in yet.' : 'This makes the finished PDF and moves it to Completed.', buttons: [['ok', 'Finish', 'primary'], [null, 'Keep editing']], run: async () => {
    await saveForFinish(d);
    const pdf = new Blob([await d.editor.finished()], { type: 'application/pdf' });
    if (pdf.size > LIMIT) throw new Error('The finished PDF is over 25 MB, so it can’t be stored.');
    return api('finish', { body: { id: d.item.id, rev: d.rev, path: await send(pdf, 'pdf') } });
  } });
  if (done) { leave(); await openDoc(d.item.id).catch(failed); }
};
// The Finish box is already open, so a clash is reported there instead of opening a second box.
async function saveForFinish(d) {
  if (d.busy) await d.busy.catch(() => {});
  if (!dirty(d)) return;
  const at = d.edits; await keep(d);
  try { const r = await api('save', { body: { id: d.item.id, rev: d.rev, state: d.editor.state } }); d.item = r.item; d.rev = r.item.rev; d.saved = at; await dropDraft(d.item.id).catch(() => {}); progress(); }
  catch (e) { throw e.status === 409 ? new Error('This was changed on another device. Choose Keep editing, then Save, to pick a version.') : e; }
}
addEventListener('online', () => doc && dirty(doc) && save().catch(() => {}));
addEventListener('beforeunload', (e) => { if (doc && !doc.readonly && dirty(doc)) { keep(doc); e.preventDefault(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden && doc && !doc.readonly && dirty(doc)) { keep(doc); save().catch(() => {}); } });

// ---- signature box
async function askSignature() {
  const { shape } = await import('./editor.js'), d = $('pad'), c = $('pad-canvas'), strokes = []; let now = null;
  d.showModal(); const k = Math.min(devicePixelRatio || 1, 3), r = c.getBoundingClientRect(); c.width = r.width * k; c.height = r.height * k;
  const g = c.getContext('2d'); g.scale(k, k); g.lineWidth = 2.6; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#10204A';
  const at = (e) => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  c.onpointerdown = (e) => { if (!e.isPrimary) return; e.preventDefault(); c.setPointerCapture(e.pointerId); now = at(e); strokes.push(now); g.beginPath(); g.moveTo(...now); g.lineTo(now[0] + 0.01, now[1]); g.stroke(); };
  c.onpointermove = (e) => { if (!now || !e.isPrimary) return; for (const ev of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const [x, y] = at(ev), n = now.length; if (Math.hypot(x - now[n - 2], y - now[n - 1]) < 1) continue; g.beginPath(); g.moveTo(now[n - 2], now[n - 1]); g.lineTo(x, y); g.stroke(); now.push(x, y); } };
  c.onpointerup = c.onpointercancel = () => { now = null; };
  return new Promise((done) => {
    const end = (v) => { d.close(); d.oncancel = null; done(v); };
    $('pad-clear').onclick = () => { strokes.length = 0; g.clearRect(0, 0, c.width, c.height); };
    $('pad-cancel').onclick = () => end(null); d.oncancel = (e) => { e.preventDefault(); end(null); };
    $('pad-done').onclick = () => { if (!strokes.length) return; const { bw, bh, lw, strokes: s } = shape(strokes, 2.6); end({ bw, bh, lw, strokes: s }); };
  });
}

// ---- which screen
const failed = (e) => { console.error(e); show('library'); history.replaceState(null, '', '#/'); load().catch(() => {}).then(() => notice(e instanceof ApiError ? e.message : 'That document couldn’t be opened on this device. Nothing has been lost. Try again, or try another browser.', true)); };
async function route() {
  leave(); const id = location.hash.match(/^#\/doc\/([0-9a-f-]{36})$/)?.[1];
  try { await api('me'); } catch (e) { if (e.status === 401) { show('signin'); return; } show('signin'); $('signin-error').textContent = e.message; return; }
  if (id) return openDoc(id).catch(failed);
  show('library'); scrollTo(0, 0); notice(); await load().catch((e) => notice(e.message, true));
}
addEventListener('hashchange', async () => { if (doc && !doc.readonly && dirty(doc)) { const d = doc; d.editor.settle(); await keep(d); save().catch(() => {}); } route(); });
route();
