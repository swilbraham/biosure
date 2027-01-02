// Sets or changes the sign-in for www.biosure.uk/portal/.
// Run: node ~/Websites/biosure/tools/portal/set-password.mjs
// The password is typed here, scrambled on this computer, and only the scrambled
// version is sent to Vercel. It is never saved to a file or shown on screen.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { hashPassword } from '../../api/_portal/auth.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
if (!process.stdin.isTTY) { console.error('Please run this in a terminal window.'); process.exit(1); }

const ask = (q, hidden) => new Promise((done) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) { let first = true; rl._writeToOutput = (s) => { if (first) { process.stdout.write(s); first = false; } }; }
  rl.on('SIGINT', () => process.exit(1));
  rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); done(a); });
});
const vercel = (args, input) => spawnSync('vercel', args, { cwd: root, input, encoding: 'utf8' });

console.log('\nBioSure documents: set your sign-in\n');
let login = '';
while (!/^\S+@\S+\.\S+$/.test(login)) login = (await ask('Email address to sign in with: ')).trim().toLowerCase();
console.log('\nPassword: at least 14 characters. Four random words works well.');
console.log('Nothing appears as you type. That is normal.\n');
let password;
for (;;) {
  password = await ask('New password: ', true);
  if (password.length < 14) { console.log('Too short. It needs at least 14 characters.\n'); continue; }
  if (new Set(password).size < 6) { console.log('Too simple. Please use a wider mix.\n'); continue; }
  if (password === await ask('Type it again: ', true)) break;
  console.log('Those did not match. Try again.\n');
}
console.log('\nSaving to Vercel...');
const values = { PORTAL_LOGIN: login, PORTAL_PASSWORD_HASH: await hashPassword(password), PORTAL_SESSION_SECRET: randomBytes(48).toString('base64url') };
for (const [name, value] of Object.entries(values)) {
  const r = vercel(['env', 'add', name, 'production', '--sensitive', '--force'], value);
  if (r.status !== 0) { console.error(`\nCould not save ${name}:\n${r.stderr}`); process.exit(1); }
}
console.log('Saved. Restarting the website so it takes effect (about a minute)...');
const r = vercel(['redeploy', 'https://www.biosure.uk', '--target', 'production']);
if (r.status !== 0) { console.error('\nSaved, but the restart failed. Tell Claude this message:\n' + r.stderr); process.exit(1); }
console.log('\nDone. Sign in at https://www.biosure.uk/portal/\n');
