const assert = require('assert');
const { PosterStore, MemoryBackend } = require('../src/poster-store');
const utils = require('../src/bookmark-utils');
const keyFor = (record) => utils.normalizeUrl(record.url);
const image = 'data:image/png;base64,AQIDBA==';
const urls = () => {
  let count = 0;
  const revoked = [];
  return { revoked, createObjectURL: () => `blob:test-${++count}`, revokeObjectURL: (url) => revoked.push(url) };
};
const record = (id, time = 1) => ({ bookmarkId: id, url: `https://example.com/${id}`, dataUrl: image, source: 'screenshot', generatedAt: time, status: 'ready' });

async function main() {
  const backend = new MemoryBackend();
  const objectURLs = urls();
  const store = new PosterStore({ backend, urls: objectURLs });
  const first = record('one');
  const saved = await store.put(first, keyFor(first));
  assert(saved.imageUrl.startsWith('blob:'));
  assert.strictEqual(backend.images.get(keyFor(first)).size, 4);
  assert(!('dataUrl' in backend.metadata.get(keyFor(first))));
  assert(!('imageUrl' in backend.metadata.get(keyFor(first))));
  assert.strictEqual(backend.metadata.get(keyFor(first)).bytes, 4);
  console.log('✓ each image is a Blob, separate from its durable metadata');

  let imageReads = 0;
  const originalImage = backend.image.bind(backend);
  backend.image = async (key) => { imageReads += 1; return originalImage(key); };
  const reopened = new PosterStore({ backend, urls: urls() });
  const index = await reopened.index();
  assert.strictEqual(imageReads, 0);
  assert.strictEqual(index.one, index[`url:${keyFor(first)}`]);
  const [a, b] = await Promise.all([reopened.image(keyFor(first)), reopened.image(keyFor(first))]);
  assert.strictEqual(a, b);
  assert.strictEqual(await reopened.image(keyFor(first)), a);
  assert.strictEqual(imageReads, 1);
  console.log('✓ startup reads only metadata and duplicate bookmarks share one image read');

  const delayedBackend = new MemoryBackend();
  const delayed = new PosterStore({ backend: delayedBackend, urls: urls() });
  const firstKey = keyFor(first);
  await delayed.put(first, firstKey, { hydrate: false });
  const staleBlob = delayedBackend.images.get(firstKey);
  let resolveImage;
  delayedBackend.image = () => new Promise((resolve) => { resolveImage = resolve; });
  const pendingImage = delayed.image(firstKey);
  await delayed.remove([firstKey]);
  resolveImage(staleBlob);
  assert.strictEqual(await pendingImage, '');
  assert.strictEqual(delayed.images.size, 0);
  console.log('✓ a delayed read does not restore an image after deletion');

  const legacy = { one: first, [`url:${keyFor(first)}`]: { ...first } };
  const migrationBackend = new MemoryBackend();
  const migrated = new PosterStore({ backend: migrationBackend, urls: urls() });
  await migrated.migrate(legacy, keyFor);
  assert.strictEqual(migrationBackend.images.size, 1);
  assert.strictEqual(migrated.images.size, 0);
  assert.strictEqual(await migrated.migrated(), true);
  console.log('✓ migration deduplicates legacy aliases without hydrating images');

  const newer = record('one', 50);
  await migrated.put(newer, keyFor(newer), { hydrate: false });
  await migrated.migrate(legacy, keyFor);
  assert.strictEqual(migrationBackend.metadata.get(keyFor(first)).generatedAt, 50);
  console.log('✓ retrying migration never replaces a newer poster');

  const failingBackend = new MemoryBackend();
  const put = failingBackend.put.bind(failingBackend);
  let fail = true;
  failingBackend.put = async (metadata, blob) => {
    if (metadata.bookmarkId === 'two' && fail) throw new Error('disk full');
    return put(metadata, blob);
  };
  const retrying = new PosterStore({ backend: failingBackend, urls: urls() });
  const two = record('two');
  await assert.rejects(retrying.migrate({ one: first, two }, keyFor), /disk full/);
  assert.strictEqual(await retrying.migrated(), undefined);
  assert.strictEqual(failingBackend.images.size, 1);
  fail = false;
  await retrying.migrate({ one: first, two }, keyFor);
  assert.strictEqual(failingBackend.images.size, 2);
  assert.strictEqual(await retrying.migrated(), true);
  console.log('✓ partial migration remains retryable until every image is durable');

  const before = backend.metadata.get(keyFor(first));
  backend.put = async () => { throw new Error('transaction aborted'); };
  await assert.rejects(store.put(record('one', 80), keyFor(first)), /transaction aborted/);
  assert.strictEqual(backend.metadata.get(keyFor(first)), before);
  assert.strictEqual(objectURLs.revoked.length, 0);
  console.log('✓ a failed replacement retains the previous image and metadata');

  for (let i = 0; i < 5; i += 1) {
    const item = record(String(i));
    await retrying.put(item, keyFor(item));
  }
  const keep = new Set([keyFor(record('4'))]);
  const removed = retrying.releaseExcept(keep, 2);
  assert.strictEqual(retrying.images.size, 2);
  assert(!removed.includes(keyFor(record('4'))));
  assert.strictEqual(failingBackend.images.size, 7);
  await retrying.remove([keyFor(record('4'))]);
  assert(!failingBackend.images.has(keyFor(record('4'))));
  await retrying.clear();
  assert.strictEqual(failingBackend.images.size, 0);
  assert.strictEqual(retrying.images.size, 0);
  console.log('✓ memory eviction keeps nearby images and pruning removes durable payloads');
  console.log('Poster storage tests passed.');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
