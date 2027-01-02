// Private documents area: /api/portal?a=<action>
import { randomUUID } from 'node:crypto';
import { config, checkLogin, newSession, endSession, readSession } from './_portal/auth.js';
import { store, readIndex, changeIndex, Conflict } from './_portal/store.js';

const MAX_FILE = 25 * 1024 * 1024;
const MAX_STATE = 4 * 1024 * 1024;
const TYPES = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const FILE_PATH = new RegExp(`^files/${UUID}\\.(pdf|docx?|xlsx?)$`);

class Fail extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', ...headers },
});

const cleanName = (s) => {
  const n = String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
  if (!n) throw new Fail(400, 'Please give it a name.');
  return n;
};
const find = (data, id) => {
  const item = data.items.find((i) => i.id === id);
  if (!item) throw new Fail(404, 'That document no longer exists.');
  return item;
};
// What the browser needs to know; storage paths stay on the server.
const show = ({ file, state, finished, ...rest }) => ({ ...rest, hasFinished: !!finished });
const uses = (data, path) => data.items.some((i) => i.file === path || i.state === path || i.finished === path);

async function tidy(paths) {
  // Leftover files are harmless and private, so a failed clean-up must not fail the request.
  try { await store.remove(paths.filter(Boolean)); } catch (e) { console.error('portal clean-up failed', e.message); }
}

const get = {
  async me() { return json({ ok: true }); },
  async list() { return json({ items: (await readIndex()).data.items.map(show) }); },
  async state(q) {
    const item = find((await readIndex()).data, q.get('id'));
    if (!item.state) return json({ item: show(item), state: null });
    const r = await store.read(item.state);
    if (!r) throw new Fail(500, 'The saved answers could not be read. Please try again.');
    return json({ item: show(item), state: JSON.parse(await new Response(r.stream).text()) });
  },
  async file(q) {
    const item = find((await readIndex()).data, q.get('id'));
    const finished = q.get('which') === 'finished';
    const r = (finished ? item.finished : item.file) && await store.read(finished ? item.finished : item.file);
    if (!r) throw new Fail(404, 'That file could not be found.');
    const ext = finished ? 'pdf' : item.ext;
    const name = `${item.name}.${ext}`.replace(/[\\/:*?"<>|]/g, '-');
    return new Response(r.stream, { headers: {
      'Content-Type': TYPES[ext], 'Cache-Control': 'private, no-store',
      'Content-Disposition': `${q.get('download') || ext !== 'pdf' ? 'attachment' : 'inline'}; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/'/g, '%27')}`,
    } });
  },
};

const post = {
  async ticket(q, b) {
    if (!Object.hasOwn(TYPES, b.ext)) throw new Fail(400, 'That type of file can’t be uploaded.');
    if (!(b.size > 0 && b.size <= MAX_FILE)) throw new Fail(400, 'Files can be up to 25 MB.');
    return json(await store.ticket(`files/${randomUUID()}.${b.ext}`, TYPES[b.ext], MAX_FILE));
  },
  // Files an uploaded document as a blank form or as an already completed one.
  async add(q, b) {
    const size = await uploaded(b.path);
    const now = Date.now();
    const item = {
      id: randomUUID(), status: b.status === 'done' ? 'done' : 'blank', name: cleanName(b.name),
      ext: b.path.split('.').pop(), size, file: b.path, created: now, updated: now, rev: 0,
    };
    await changeIndex((d) => {
      if (uses(d, b.path)) throw new Fail(409, 'That file has already been added.');
      d.items.push(item);
    });
    return json({ item: show(item) });
  },
  async start(q, b) {
    const name = cleanName(b.name), id = randomUUID(), now = Date.now();
    const item = await changeIndex((d) => {
      const form = find(d, b.id);
      if (form.ext !== 'pdf') throw new Fail(400, 'Only PDF forms can be filled in on screen.');
      const job = { id, status: 'doing', name, form: form.form || form.name, ext: 'pdf', size: form.size, file: form.file, created: now, updated: now, rev: 0 };
      d.items.push(job);
      return job;
    });
    return json({ item: show(item) });
  },
  async rename(q, b) {
    const name = cleanName(b.name);
    return json({ item: show(await changeIndex((d) => Object.assign(find(d, b.id), { name }))) });
  },
  async finish(q, b) {
    await uploaded(b.path);
    let old;
    const item = await changeIndex((d) => {
      const it = find(d, b.id);
      if (it.status === 'blank') throw new Fail(400, 'Start a copy of this form first.');
      if (uses(d, b.path)) throw new Fail(409, 'That file has already been added.');
      if (it.rev !== b.rev) throw new Fail(409, 'This document was changed on another device.', { rev: it.rev });
      old = it.finished;
      return Object.assign(it, { finished: b.path, status: 'done', updated: Date.now() });
    });
    await tidy([old]);
    return json({ item: show(item) });
  },
  async reopen(q, b) {
    return json({ item: show(await changeIndex((d) => {
      const it = find(d, b.id);
      if (it.status !== 'done' || it.ext !== 'pdf') throw new Fail(400, 'This document can’t be changed on screen.');
      return Object.assign(it, { status: 'doing', updated: Date.now() });
    })) });
  },
  async remove(q, b) {
    const gone = await changeIndex((d) => {
      const it = find(d, b.id);
      d.items.splice(d.items.indexOf(it), 1);
      // A blank form's file stays while any job made from it still needs it.
      return [it.file, it.state, it.finished].filter((p) => p && !uses(d, p));
    });
    await tidy(gone);
    return json({ ok: true });
  },
  // Saves the answers. Refuses if another device saved since this one last read them.
  async save(q, b) {
    if (!b.state || typeof b.state !== 'object') throw new Fail(400, 'Nothing to save.');
    const path = `states/${randomUUID()}.json`;
    let old;
    await store.write(path, JSON.stringify(b.state), { type: 'application/json' });
    try {
      const item = await changeIndex((d) => {
        const it = find(d, b.id);
        if (it.status !== 'doing') throw new Fail(409, 'This document has been marked as completed.', { rev: it.rev, closed: true });
        if (it.rev !== b.rev) throw new Fail(409, 'This document was changed on another device.', { rev: it.rev });
        old = it.state;
        return Object.assign(it, { state: path, rev: it.rev + 1, updated: Date.now() });
      });
      await tidy([old]);
      return json({ item: show(item) });
    } catch (e) { await tidy([path]); throw e; }
  },
};

async function uploaded(path) {
  if (typeof path !== 'string' || !FILE_PATH.test(path)) throw new Fail(400, 'The upload did not finish. Please try again.');
  const size = await store.size(path);
  if (!size) throw new Fail(400, 'The upload did not finish. Please try again.');
  return size;
}

async function body(request) {
  if (!(request.headers.get('content-type') || '').startsWith('application/json')) throw new Fail(415, 'Unexpected request.');
  const text = await request.text();
  if (text.length > MAX_STATE) throw new Fail(413, 'This document has too much drawing on it to save.');
  try { const b = JSON.parse(text); if (b && typeof b === 'object') return b; } catch { /* falls through */ }
  throw new Fail(400, 'Unexpected request.');
}

async function handle(request, actions) {
  try {
    const url = new URL(request.url), a = url.searchParams.get('a') || '';
    const cfg = config();
    if (!cfg) throw new Fail(503, 'The documents area has not been set up yet.');
    if (request.method === 'POST') {
      // Only our own pages may send changes.
      const origin = request.headers.get('origin');
      if (!origin || new URL(origin).host !== request.headers.get('host')) throw new Fail(403, 'Unexpected request.');
      if (a === 'login') {
        const b = await body(request);
        const ip = (request.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
        const r = await checkLogin(cfg, String(b.login ?? '').slice(0, 200), String(b.password ?? '').slice(0, 200), ip);
        if (r === 'slow') throw new Fail(429, 'Too many attempts. Please wait 15 minutes and try again.');
        if (r !== 'ok') throw new Fail(401, 'That email and password don’t match.');
        return json({ ok: true }, 200, { 'Set-Cookie': newSession(cfg) });
      }
      if (a === 'logout') return json({ ok: true }, 200, { 'Set-Cookie': endSession() });
    }
    const session = readSession(cfg, request);
    if (!session) throw new Fail(401, 'Please sign in.');
    if (!Object.hasOwn(actions, a)) throw new Fail(404, 'Unexpected request.');
    const res = await actions[a](url.searchParams, request.method === 'POST' ? await body(request) : null);
    if (session.renew) res.headers.set('Set-Cookie', session.renew);
    return res;
  } catch (e) {
    if (e instanceof Fail) return json({ error: e.message, ...e.extra }, e.status);
    if (e instanceof Conflict) return json({ error: 'The list is busy. Please try again.' }, 503);
    console.error('portal error', e);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}

export const GET = (request) => handle(request, get);
export const POST = (request) => handle(request, post);
