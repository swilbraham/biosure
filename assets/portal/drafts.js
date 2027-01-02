// Unsaved work is kept on this device until it reaches the server, so a lost
// signal or a flat battery on site does not lose answers.
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('biosure-documents', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('drafts', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
let db;
async function run(mode, fn) {
  db ??= await open();
  return new Promise((ok, no) => {
    const t = db.transaction('drafts', mode), q = fn(t.objectStore('drafts'));
    t.oncomplete = () => ok(q.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}
export const putDraft = (d) => run('readwrite', (s) => s.put(d));
export const getDraft = (id) => run('readonly', (s) => s.get(id));
export const dropDraft = (id) => run('readwrite', (s) => s.delete(id));
export const allDrafts = () => run('readonly', (s) => s.getAll());
export const clearDrafts = () => run('readwrite', (s) => s.clear());
