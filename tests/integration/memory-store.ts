import { type FileStore, streamOf } from "#/server/files";

/** In-memory file store for tests. */
export function memoryStore(): FileStore {
  const store = new Map<string, Uint8Array>();
  return {
    async put(key, bytes) {
      // like Vercel Blob: overwriting is an error
      if (store.has(key)) throw new Error(`File already exists: ${key}`);
      store.set(key, bytes.slice());
    },
    async get(key) {
      const bytes = store.get(key);
      return bytes ? { body: streamOf(bytes), size: bytes.byteLength } : null;
    },
    async delete(key) {
      store.delete(key);
    },
    async list(prefix) {
      return [...store]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, bytes]) => ({ key, size: bytes.byteLength }));
    },
  };
}
