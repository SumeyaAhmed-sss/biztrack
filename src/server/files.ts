/**
 * Private file storage for receipts and backups.
 *   Vercel  → a private Vercel Blob store (files are only served through our
 *             own auth-checked routes)
 *   locally → ./storage/files, unless Blob credentials are set
 *   tests   → an in-memory store, through setFileStore()
 */
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

export type StoredFile = { body: ReadableStream<Uint8Array>; size: number };

export type FileStore = {
  put(key: string, bytes: Uint8Array<ArrayBuffer>, contentType: string): Promise<void>;
  /** null when the file doesn't exist */
  get(key: string): Promise<StoredFile | null>;
  /** Deleting a missing file is not an error. */
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<{ key: string; size: number }[]>;
};

const blobStore: FileStore = {
  async put(key, bytes, contentType) {
    const { put } = await import("@vercel/blob");
    // keys are unique, so an existing file is never overwritten
    await put(key, new Blob([bytes], { type: contentType }), { access: "private", contentType });
  },
  async get(key) {
    const { get } = await import("@vercel/blob");
    const r = await get(key, { access: "private" });
    if (r?.statusCode !== 200 || !r.stream) return null;
    return { body: r.stream, size: r.blob.size };
  },
  async delete(key) {
    const { del } = await import("@vercel/blob");
    await del(key);
  },
  async list(prefix) {
    const { list } = await import("@vercel/blob");
    const files: { key: string; size: number }[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor });
      for (const b of page.blobs) files.push({ key: b.pathname, size: b.size });
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return files;
  },
};

const isMissing = (err: unknown) => (err as NodeJS.ErrnoException).code === "ENOENT";

/** Files in a local folder. Callers validate keys, so a key can't leave the folder. */
export function diskStore(root: string): FileStore {
  const load = async () => ({
    fs: await import("node:fs/promises"),
    path: await import("node:path"),
  });
  return {
    async put(key, bytes) {
      const { fs, path } = await load();
      const file = path.join(root, key);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, bytes, { flag: "wx" });
    },
    async get(key) {
      const { fs, path } = await load();
      try {
        const bytes = new Uint8Array(await fs.readFile(path.join(root, key)));
        return { body: streamOf(bytes), size: bytes.byteLength };
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },
    async delete(key) {
      const { fs, path } = await load();
      await fs.rm(path.join(root, key), { force: true });
    },
    async list(prefix) {
      const { fs, path } = await load();
      try {
        const entries = await fs.readdir(path.join(root, prefix), {
          recursive: true,
          withFileTypes: true,
        });
        return await Promise.all(
          entries
            .filter((e) => e.isFile())
            .map(async (e) => {
              const file = path.join(e.parentPath, e.name);
              return {
                key: path.relative(root, file).split(path.sep).join("/"),
                size: (await fs.stat(file)).size,
              };
            }),
        );
      } catch (err) {
        if (isMissing(err)) return [];
        throw err;
      }
    },
  };
}

let injected: FileStore | null = null;

/** Tests use their own store, whatever credentials are in the environment. */
export function setFileStore(store: FileStore) {
  injected = store;
}

export function files(): FileStore {
  if (injected) return injected;
  if (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) return blobStore;
  // A Vercel function's disk is temporary: files saved there would be lost.
  if (process.env.VERCEL)
    throw new Error("No file storage: connect a private Vercel Blob store to this project.");
  return diskStore("storage/files");
}

/**
 * Bytes as a stream. Vercel limits a normal response body to 4.5 MB but not a
 * streamed one, so downloads are always streamed.
 */
export function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  const CHUNK = 256 * 1024;
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.byteLength) return controller.close();
      controller.enqueue(bytes.subarray(at, at + CHUNK));
      at += CHUNK;
    },
  });
}

export async function readAll(body: ReadableStream<Uint8Array> | NodeReadableStream) {
  return new Uint8Array(await new Response(body as ReadableStream<Uint8Array>).arrayBuffer());
}
