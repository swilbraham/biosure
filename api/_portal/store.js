// Private file storage (Vercel Blob, private access). Nothing here has a public link:
// every read goes through /api/portal, which checks the sign-in first.
import { get, put, del, head, BlobNotFoundError, BlobPreconditionFailedError } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';

export class Conflict extends Error {}

const blobStore = {
  async read(path) {
    const r = await get(path, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return null;
    // Files over about 1 KB come back compressed with a "weak" tag (W/"..."), which ifMatch never accepts.
    return { stream: r.stream, etag: r.blob.etag.replace(/^W\//, ''), size: r.blob.size, type: r.blob.contentType };
  },
  async write(path, body, { type, ifMatch } = {}) {
    try {
      await put(path, body, {
        access: 'private', contentType: type, addRandomSuffix: false, cacheControlMaxAge: 60,
        ...(ifMatch ? { allowOverwrite: true, ifMatch } : { allowOverwrite: false }),
      });
    } catch (e) {
      if (e instanceof BlobPreconditionFailedError || /already exists/i.test(e.message)) throw new Conflict();
      throw e;
    }
  },
  async size(path) {
    try { return (await head(path)).size; } catch (e) { if (e instanceof BlobNotFoundError) return null; throw e; }
  },
  async remove(paths) { if (paths.length) await del(paths); },
  // Lets the signed-in browser send one named file straight to storage, for 10 minutes.
  async ticket(path, type, maxBytes) {
    const token = await generateClientTokenFromReadWriteToken({
      pathname: path, allowedContentTypes: [type], maximumSizeInBytes: maxBytes,
      addRandomSuffix: false, allowOverwrite: false, validUntil: Date.now() + 10 * 60 * 1000,
    });
    return { mode: 'blob', path, type, token };
  },
};

// tools/portal/dev-server.mjs swaps in a folder on this computer for local testing.
export const store = globalThis.__BIOSURE_DEV_STORE__ ?? blobStore;

const INDEX = 'index.json';

export async function readIndex() {
  const r = await store.read(INDEX);
  if (!r) return { data: { v: 1, items: [] }, etag: null };
  return { data: JSON.parse(await new Response(r.stream).text()), etag: r.etag };
}

// Applies one change to the list. If another device changed it first, reads again and retries.
export async function changeIndex(fn) {
  for (let i = 0; i < 8; i++) {
    const { data, etag } = await readIndex();
    const result = await fn(data);
    try {
      await store.write(INDEX, JSON.stringify(data), { type: 'application/json', ifMatch: etag });
      return result;
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      await new Promise((r) => setTimeout(r, 80 * (i + 1) + Math.random() * 120));
    }
  }
  throw new Conflict();
}
