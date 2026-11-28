/* Image payloads live separately from the small bookmark-to-poster index. */
(function (root) {
  class IndexedDBBackend {
    constructor(name = 'bookmarkwall-posters') { this.name = name; this.pending = null; }
    async open() {
      if (!this.pending) {
        this.pending = new Promise((resolve, reject) => {
          if (!root.indexedDB) { reject(new Error('IndexedDB is unavailable')); return; }
          const request = root.indexedDB.open(this.name, 1);
          request.onupgradeneeded = () => {
            const db = request.result;
            db.createObjectStore('metadata', { keyPath: 'key' });
            db.createObjectStore('images');
            db.createObjectStore('state');
          };
          request.onerror = () => reject(request.error);
          request.onblocked = () => reject(new Error('请关闭其他书签墙页面后重试缓存升级'));
          request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => { db.close(); this.pending = null; };
            resolve(db);
          };
        }).catch((error) => { this.pending = null; throw error; });
      }
      return this.pending;
    }
    async transaction(stores, mode, run) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(stores, mode);
        let result;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error || new Error('缓存事务已中止'));
        tx.onerror = () => {}; // onabort reports the transaction failure once.
        try {
          const request = run(tx);
          if (request) request.onsuccess = () => { result = request.result; };
        } catch (error) { tx.abort(); reject(error); }
      });
    }
    all() { return this.transaction(['metadata'], 'readonly', (tx) => tx.objectStore('metadata').getAll()); }
    image(key) { return this.transaction(['images'], 'readonly', (tx) => tx.objectStore('images').get(key)); }
    state(key) { return this.transaction(['state'], 'readonly', (tx) => tx.objectStore('state').get(key)); }
    setState(key, value) { return this.transaction(['state'], 'readwrite', (tx) => tx.objectStore('state').put(value, key)); }
    put(metadata, blob) {
      return this.transaction(['metadata', 'images'], 'readwrite', (tx) => {
        tx.objectStore('metadata').put(metadata);
        if (blob) tx.objectStore('images').put(blob, metadata.key);
        else tx.objectStore('images').delete(metadata.key);
      });
    }
    remove(keys) {
      return this.transaction(['metadata', 'images'], 'readwrite', (tx) => {
        for (const key of keys) { tx.objectStore('metadata').delete(key); tx.objectStore('images').delete(key); }
      });
    }
    clear() {
      return this.transaction(['metadata', 'images'], 'readwrite', (tx) => {
        tx.objectStore('metadata').clear(); tx.objectStore('images').clear();
      });
    }
  }

  // Injectable backend for deterministic storage/migration tests and offline tools.
  class MemoryBackend {
    constructor() { this.metadata = new Map(); this.images = new Map(); this.states = new Map(); }
    async all() { return [...this.metadata.values()].map((record) => ({ ...record })); }
    async image(key) { return this.images.get(key); }
    async state(key) { return this.states.get(key); }
    async setState(key, value) { this.states.set(key, value); }
    async put(metadata, blob) {
      this.metadata.set(metadata.key, { ...metadata });
      if (blob) this.images.set(metadata.key, blob); else this.images.delete(metadata.key);
    }
    async remove(keys) { for (const key of keys) { this.metadata.delete(key); this.images.delete(key); } }
    async clear() { this.metadata.clear(); this.images.clear(); }
  }

  function dataUrlBlob(dataUrl) {
    const match = /^data:([^,]*),([\s\S]*)$/.exec(dataUrl);
    if (!match) throw new Error('无效的海报图片');
    const fields = match[1].split(';');
    let bytes;
    if (fields.includes('base64')) {
      const binary = root.atob(match[2]);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(match[2]));
    }
    return new Blob([bytes], { type: fields[0] || 'image/jpeg' });
  }

  class PosterStore {
    constructor({ backend = new IndexedDBBackend(), urls = URL } = {}) {
      this.backend = backend;
      this.urls = urls;
      this.images = new Map();
      this.imageReads = new Map();
    }
    async index() {
      const records = await this.backend.all();
      const index = {};
      for (const record of records) {
        if (record.bookmarkId) index[String(record.bookmarkId)] = record;
        index[`url:${record.key}`] = record;
      }
      return index;
    }
    async put(record, key, { hydrate = true } = {}) {
      const { dataUrl, imageUrl, ...metadata } = record;
      const blob = dataUrl ? dataUrlBlob(dataUrl) : null;
      metadata.key = key;
      metadata.imageKey = blob ? key : null;
      metadata.bytes = blob ? blob.size : (imageUrl?.length || 0);
      if (imageUrl && !imageUrl.startsWith('blob:')) metadata.imageUrl = imageUrl;
      // Metadata and bytes commit together. A failed write cannot replace a good poster.
      await this.backend.put(metadata, blob);
      this.release(key);
      if (blob && hydrate) {
        const url = this.urls.createObjectURL(blob);
        this.images.set(key, url);
        return { ...metadata, imageUrl: url };
      }
      return metadata;
    }
    async image(key) {
      if (this.images.has(key)) {
        const url = this.images.get(key);
        this.images.delete(key); this.images.set(key, url);
        return url;
      }
      const pending = this.imageReads.get(key);
      if (pending) return pending;
      const read = this.backend.image(key).then((blob) => {
        // A replacement or deletion may have committed during this read.
        if (this.imageReads.get(key) !== read) return this.images.get(key) || '';
        if (!blob) return '';
        const url = this.urls.createObjectURL(blob);
        this.images.set(key, url);
        return url;
      }).finally(() => {
        if (this.imageReads.get(key) === read) this.imageReads.delete(key);
      });
      this.imageReads.set(key, read);
      return read;
    }
    release(key) {
      this.imageReads.delete(key);
      const url = this.images.get(key);
      if (url) this.urls.revokeObjectURL(url);
      this.images.delete(key);
    }
    releaseExcept(keep, limit = 96) {
      const removed = [];
      for (const key of this.images.keys()) {
        if (this.images.size <= limit) break;
        if (!keep.has(key)) { this.release(key); removed.push(key); }
      }
      return removed;
    }
    async remove(keys) { await this.backend.remove(keys); keys.forEach((key) => this.release(key)); }
    async clear() {
      await this.backend.clear();
      this.imageReads.clear();
      for (const key of this.images.keys()) this.release(key);
    }
    migrated() { return this.backend.state('legacy-storage-v1'); }
    async migrate(cache, keyForRecord) {
      const existing = new Map((await this.backend.all()).map((record) => [record.key, record]));
      const records = new Map();
      for (const record of Object.values(cache || {})) {
        if (!record?.url || (!record.dataUrl && !record.imageUrl && record.status !== 'failed')) continue;
        const key = keyForRecord(record);
        if (!records.has(key) || (record.generatedAt || 0) > (records.get(key).generatedAt || 0)) records.set(key, record);
      }
      for (const [key, record] of records) {
        const saved = existing.get(key);
        if (!saved || Number(saved.generatedAt || 0) < Number(record.generatedAt || 0)) {
          await this.put(record, key, { hydrate: false });
        }
      }
      // Written last. A partial/failed migration is safely retried next time.
      await this.backend.setState('legacy-storage-v1', true);
      return this.index();
    }
  }

  const api = { IndexedDBBackend, MemoryBackend, PosterStore, dataUrlBlob };
  root.BookmarkWallPosters = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
