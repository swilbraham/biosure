// Sign-in for the private documents area. No passwords live in this repository:
// the scrypt hash and session secret are Vercel environment variables
// (set them with tools/portal/set-password.mjs).
import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
const COOKIE = '__Host-biosure_docs';
const IDLE_MS = 12 * 60 * 60 * 1000;
const MAX_MS = 24 * 60 * 60 * 1000;
const RENEW_MS = 15 * 60 * 1000;

const sha = (s) => createHash('sha256').update(s).digest();
const same = (a, b) => timingSafeEqual(sha(a), sha(b));

export function config() {
  const login = process.env.PORTAL_LOGIN?.trim().toLowerCase();
  const hash = process.env.PORTAL_PASSWORD_HASH?.trim();
  const secret = process.env.PORTAL_SESSION_SECRET?.trim();
  return login && hash && secret && secret.length >= 32 ? { login, hash, secret } : null;
}

export async function hashPassword(password) {
  const N = 2 ** 15, r = 8, p = 1, salt = randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 128 * 1024 * 1024 });
  return ['scrypt', N, r, p, salt.toString('base64url'), key.toString('base64url')].join(':');
}

async function verify(password, stored) {
  const [kind, N, r, p, salt, key] = stored.split(':');
  if (kind !== 'scrypt' || !key) return false;
  const want = Buffer.from(key, 'base64url');
  const got = await scrypt(password.normalize('NFKC'), Buffer.from(salt, 'base64url'), want.length,
    { N: +N, r: +r, p: +p, maxmem: 128 * 1024 * 1024 });
  return timingSafeEqual(want, got);
}

// Slows guessing per address. It is per server instance, so the long password
// enforced by set-password.mjs is what really protects the account.
const WINDOW = 15 * 60 * 1000, LIMIT = 8;
const tries = new Map();
let hashing = 0;

export async function checkLogin(cfg, login, password, ip) {
  const now = Date.now();
  if (tries.size > 5000) for (const [k, v] of tries) if (now - v.since > WINDOW) tries.delete(k);
  let t = tries.get(ip);
  if (!t || now - t.since > WINDOW) tries.set(ip, (t = { since: now, n: 0 }));
  if (t.n >= LIMIT || hashing >= 4) return 'slow';
  t.n++;
  hashing++;
  try {
    const passOk = await verify(password, cfg.hash);
    const userOk = same(login.trim().toLowerCase(), cfg.login);
    if (!(passOk && userOk)) return 'no';
    tries.delete(ip);
    return 'ok';
  } finally { hashing--; }
}

// The password hash is part of the key, so changing the password signs every device out.
const sign = (cfg, body) => createHmac('sha256', cfg.secret + '|' + cfg.hash).update(body).digest('base64url');

function cookie(value, seconds) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}`;
}

export function newSession(cfg, start = Date.now()) {
  const exp = Math.min(Date.now() + IDLE_MS, start + MAX_MS);
  const body = Buffer.from(JSON.stringify({ start, iat: Date.now(), exp })).toString('base64url');
  return cookie(`${body}.${sign(cfg, body)}`, Math.max(0, Math.floor((exp - Date.now()) / 1000)));
}

export const endSession = () => cookie('', 0);

// Returns null, or { renew } where renew is a fresh cookie when one is due.
export function readSession(cfg, request) {
  const raw = (request.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='));
  if (!raw) return null;
  const [body, mac] = raw.slice(COOKIE.length + 1).split('.');
  if (!body || !mac || !same(mac, sign(cfg, body))) return null;
  let s;
  try { s = JSON.parse(Buffer.from(body, 'base64url')); } catch { return null; }
  if (!(s.exp > Date.now())) return null;
  return { renew: Date.now() - s.iat > RENEW_MS ? newSession(cfg, s.start) : null };
}
