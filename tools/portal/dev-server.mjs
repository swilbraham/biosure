// Local test copy of the site with the documents area working.
// Files go in tools/portal/.dev/ on this computer, never to the live store.
// Run: node tools/portal/dev-server.mjs   then open http://localhost:8323/portal/
// The test sign-in is written to tools/portal/.dev/login.json.
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../..');
const dev = path.join(here, '.dev'), data = path.join(dev, 'store'), port = 8323;
await fs.mkdir(data, { recursive: true });

const at = (p) => { const f = path.join(data, p); if (!f.startsWith(data + path.sep)) throw new Error('bad path'); return f; };
const tag = (b) => `"${createHash('md5').update(b).digest('hex')}"`;
let queue = Promise.resolve();
const { Conflict } = await (async () => {
  // REAL_STORE=1 (with --env-file=.env.local) uses the live private store: delete anything you add.
  if (!process.env.REAL_STORE) globalThis.__BIOSURE_DEV_STORE__ = {
    async read(p) { try { const b = await fs.readFile(at(p)); return { stream: new Blob([b]).stream(), etag: tag(b), size: b.length }; } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    // One write at a time, as the real store's ifMatch check is atomic.
    write(...a) { const r = queue.then(() => this.writeNow(...a)); queue = r.catch(() => {}); return r; },
    async writeNow(p, body, { ifMatch } = {}) {
      const f = at(p); await fs.mkdir(path.dirname(f), { recursive: true });
      const now = await fs.readFile(f).catch(() => null);
      if (ifMatch ? !now || tag(now) !== ifMatch : now) throw new Conflict();
      await fs.writeFile(f, body);
    },
    async size(p) { return (await fs.stat(at(p)).catch(() => null))?.size ?? null; },
    async remove(ps) { for (const p of ps) await fs.rm(at(p), { force: true }); },
    async ticket(p, type) { return { mode: 'local', path: p, type, url: '/__upload?p=' + encodeURIComponent(p) }; },
  };
  return import('../../api/_portal/store.js');
})();

const auth = await import('../../api/_portal/auth.js');
const file = path.join(dev, 'login.json');
let login = JSON.parse(await fs.readFile(file, 'utf8').catch(() => 'null'));
if (!login) await fs.writeFile(file, JSON.stringify(login = { login: 'test@example.com', password: randomBytes(12).toString('base64url') }, null, 2), { mode: 0o600 });
process.env.PORTAL_LOGIN = login.login;
process.env.PORTAL_PASSWORD_HASH = await auth.hashPassword(login.password);
process.env.PORTAL_SESSION_SECRET = randomBytes(48).toString('base64url');
const api = await import('../../api/portal.js');

const rules = JSON.parse(await fs.readFile(path.join(root, 'vercel.json'), 'utf8')).headers;
const MIME = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', jpg: 'image/jpeg', png: 'image/png', wasm: 'application/wasm', svg: 'image/svg+xml', ttf: 'font/ttf', xml: 'text/xml', txt: 'text/plain' };

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    for (const r of rules) if (new RegExp('^' + r.source.replace('/:path*', '(/.*)?') + '$').test(url.pathname)) for (const h of r.headers) res.setHeader(h.key, h.value);
    const chunks = []; for await (const c of req) chunks.push(c);
    const sent = Buffer.concat(chunks);
    if (url.pathname === '/api/portal' || url.pathname === '/__upload') {
      const request = new Request(url, { method: req.method, headers: req.headers, body: sent.length ? sent : undefined });
      if (url.pathname === '/__upload') {
        if (!auth.readSession(auth.config(), request)) { res.statusCode = 401; return res.end(); }
        await globalThis.__BIOSURE_DEV_STORE__.write(url.searchParams.get('p'), sent);
        return res.end('ok');
      }
      const r = await api[req.method]?.(request);
      if (!r) { res.statusCode = 405; return res.end(); }
      res.statusCode = r.status; r.headers.forEach((v, k) => res.setHeader(k, v));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    let f = path.join(root, decodeURIComponent(url.pathname));
    if (!f.startsWith(root) || /\/(tools|node_modules|\.[^/]+|api)(\/|$)/.test(url.pathname)) throw Object.assign(new Error(), { code: 'ENOENT' });
    if ((await fs.stat(f)).isDirectory()) f = path.join(f, 'index.html');
    const b = await fs.readFile(f);
    res.setHeader('Content-Type', MIME[f.split('.').pop()] || 'application/octet-stream');
    res.end(b);
  } catch (e) { res.statusCode = e.code === 'ENOENT' ? 404 : 500; if (res.statusCode === 500) console.error(e); res.end(String(res.statusCode)); }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/portal/`));
