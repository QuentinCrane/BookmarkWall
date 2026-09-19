const fs = require('fs');
const assert = require('assert');
const vm = require('vm');

function loadApp() {
  const sandbox = {
    chrome: { runtime: {}, storage: { local: { set: async () => {} } } },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    URL,
    Blob,
    structuredClone,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: clearTimeout,
    confirm: () => true,
    document: {
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      createElement: () => ({})
    },
    window: {},
    screen: { availWidth: 1440, availHeight: 900 },
    BookmarkUtils: require('../src/bookmark-utils.js')
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync('src/app.js', 'utf8'), sandbox, { filename: 'src/app.js' });
  return { app: sandbox.window.App, sandbox };
}

function testCachePruningKeepsIdAndUrlAliasesTogether() {
  const { app } = loadApp();
  const cache = { __schemaVersion: 'test' };
  const records = [];
  for (let index = 0; index < 801; index += 1) {
    const record = { bookmarkId: String(index), url: `https://example.com/${index}`, generatedAt: 1, dataUrl: 'data:image/jpeg;base64,x' };
    records.push(record);
    cache[String(index)] = record;
  }
  records.forEach((record, index) => { cache[`url:example.com/${index}`] = record; });

  const pruned = app.pruneThumbnailCacheEntries(cache).cache;
  for (const record of records) {
    const keys = [String(record.bookmarkId), `url:example.com/${record.bookmarkId}`];
    assert.strictEqual(keys.filter((key) => key in pruned).length % 2, 0, 'cache aliases must be retained or removed as one record');
  }
  console.log('✓ cache pruning keeps bookmark-id and URL aliases together');
}

async function testPartialMoveRemainsUndoable() {
  const { app } = loadApp();
  app.settings = { safety: { requireBackupBeforeOrganize: false } };
  app.bookmarkById = new Map([
    ['b1', { id: 'b1', parentId: '1', index: 0 }],
    ['b2', { id: 'b2', parentId: '1', index: 1 }]
  ]);
  app.undoStack = [];
  app.adapter = {
    move: async (id) => { if (id === 'b2') throw new Error('simulated failure'); }
  };
  app.loadBookmarks = async () => {};
  app.render = () => {};
  app.showUndo = (message) => { app.lastUndoMessage = message; };
  app.showToast = () => {};

  await app.moveBookmarks(['b1', 'b2'], '2');

  assert.deepStrictEqual(Array.from(app.undoStack[0].items, (item) => item.id), ['b1']);
  assert.match(app.lastUndoMessage, /1 个失败/);
  console.log('✓ partially successful bookmark moves retain an accurate undo record');
}

async function testFailedEditDoesNotCreateUndoEntry() {
  const { app, sandbox } = loadApp();
  const elements = {
    '#editTitle': { value: 'New title' },
    '#editUrl': { value: 'https://example.com/new' }
  };
  sandbox.document.querySelector = (selector) => elements[selector] || null;
  app.settings = { safety: { requireBackupBeforeOrganize: false } };
  app.editingId = 'b1';
  app.bookmarkById = new Map([['b1', { id: 'b1', title: 'Old title', url: 'https://example.com' }]]);
  app.undoStack = [];
  app.adapter = { update: async () => { throw new Error('simulated failure'); } };
  app.showToast = (message) => { app.lastToast = message; };

  await app.saveEdit();

  assert.strictEqual(app.undoStack.length, 0);
  assert.match(app.lastToast, /保存失败/);
  console.log('✓ failed bookmark edits do not create invalid undo entries');
}

function testShiftSelectionUsesVisibleRange() {
  const { app } = loadApp();
  app.renderedBookmarkIds = ['b1', 'b2', 'b3', 'b4', 'b5'];
  app.selectedIds = new Set();
  app.syncCardSelection = () => {};
  app.renderBulkBar = () => {};

  app.toggleSelect('b2');
  app.toggleSelect('b5', true);

  assert.deepStrictEqual([...app.selectedIds], ['b2', 'b3', 'b4', 'b5']);
  console.log('✓ shift selection includes the full visible bookmark range');
}

function testStaleSelectionIsPrunedAfterReload() {
  const { app } = loadApp();
  app.selectedIds = new Set(['kept', 'removed']);
  app.selectionAnchorId = 'removed';
  app.bookmarkById = new Map([['kept', { id: 'kept' }]]);

  app.pruneSelectionState();

  assert.deepStrictEqual([...app.selectedIds], ['kept']);
  assert.strictEqual(app.selectionAnchorId, '');
  console.log('✓ stale bookmark selections are pruned after synchronization');
}

function testAutomaticPosterBatchesStayBounded() {
  const { app } = loadApp();
  assert.strictEqual(app.automaticPosterLimit(25, 300, 1000), 25);
  assert.strictEqual(app.automaticPosterLimit(undefined, 300, 40), 40);
  assert.strictEqual(app.automaticPosterLimit(25, 300, 0), 0);
  console.log('✓ automatic poster work respects configured batch limits');
}

async function testBookmarkChangeRefreshesAreDebounced() {
  const { app } = loadApp();
  app.bookmarksLoaded = true;
  let loads = 0;
  let renders = 0;
  app.loadBookmarks = async () => { loads += 1; };
  app.render = () => { renders += 1; };

  app.queueBookmarkRefresh(20);
  app.queueBookmarkRefresh(20);
  app.queueBookmarkRefresh(20);
  await new Promise((resolve) => setTimeout(resolve, 70));

  assert.strictEqual(loads, 1);
  assert.strictEqual(renders, 1);
  console.log('✓ repeated bookmark change events collapse into one refresh');
}

async function testUndoRetriesOnlyFailedItems() {
  const { app, sandbox } = loadApp();
  const calls = [];
  let fail = true;
  app.undoStack = [{ type: 'delete', items: [
    { id: 'a', parentId: '1', index: 0, title: 'A' },
    { id: 'b', parentId: '1', index: 1, title: 'B' },
    { id: 'c', parentId: '1', index: 2, title: 'C' }
  ] }];
  app.adapter = { create: async (item) => {
    calls.push(item.title);
    if (item.title === 'B' && fail) throw new Error('parent unavailable');
    return { id: `restored-${item.title}` };
  } };
  let saved;
  sandbox.chrome.storage.local.set = async (value) => { saved = structuredClone(Object.values(value)[0]); };
  app.loadBookmarks = async () => {};
  app.render = () => {};
  app.showUndo = () => {};
  app.showToast = () => {};
  await app.undo();
  assert.deepStrictEqual(Array.from(saved[0].items, (item) => item.id), ['b']);
  app.undoStack = saved; // Simulate a reload between retries.
  fail = false;
  await Promise.all([app.undo(), app.undo()]);
  assert.deepStrictEqual(calls, ['A', 'B', 'C', 'B']);
  assert.strictEqual(app.undoStack.length, 0);
  console.log('✓ undo persists failed items, continues the batch, and prevents duplicate retries');
}

async function testAiUndoCheckpointsAndRemappedIds() {
  const { app } = loadApp();
  let moves = 0;
  let fail = true;
  app.undoStack = [{ type: 'ai-apply', items: [{ id: 'a', parentId: '1', index: 0, moved: true, renamed: true }] }];
  app.adapter = {
    move: async () => { moves++; },
    update: async () => { if (fail) throw new Error('update failed'); },
    create: async () => ({ id: 'new-id' })
  };
  app.loadBookmarks = async () => {};
  app.render = () => {};
  app.showUndo = () => {};
  app.showToast = () => {};
  await app.undo();
  assert.strictEqual(app.undoStack[0].items[0].moved, false);
  fail = false;
  await app.undo();
  assert.strictEqual(moves, 1);
  app.undoStack = [
    { type: 'update', items: [{ id: 'old-id' }] },
    { type: 'delete', items: [{ id: 'old-id', parentId: '1' }] }
  ];
  await app.undo();
  assert.strictEqual(app.undoStack[0].items[0].id, 'new-id');
  console.log('✓ AI undo checkpoints individual steps and deleted bookmark IDs are remapped');
}

async function testCacheEncodingAndWriteRecovery() {
  const { app, sandbox } = loadApp();
  const dataUrl = 'data:image/jpeg;base64,' + 'x'.repeat(10000);
  const record = { bookmarkId: 'a', url: 'https://example.com', generatedAt: 1, dataUrl };
  const legacy = { __schemaVersion: 4, a: record, 'url:example.com': { ...record } };
  sandbox.legacy = legacy;
  const compact = vm.runInNewContext('encodeThumbnailCache(legacy)', sandbox);
  assert.strictEqual(compact.images.length, 1);
  assert.ok(JSON.stringify(compact).length < JSON.stringify(legacy).length * 0.6);
  sandbox.compact = compact;
  assert.strictEqual(JSON.stringify(vm.runInNewContext('decodeThumbnailCache(compact)', sandbox)), JSON.stringify(legacy));
  sandbox.chrome.storage.local.get = async () => ({ 'bookmarkPosterWall.thumbnailCache.v1': legacy });
  assert.strictEqual(await vm.runInNewContext('StorageAdapter.get(THUMBNAIL_KEY, {})', sandbox), legacy);
  app.thumbnailCache = legacy;
  app.thumbnailCacheDirty = true;
  sandbox.chrome.storage.local.set = async () => { throw new Error('disk unavailable'); };
  await assert.rejects(app.flushThumbnailCacheSave(), /disk unavailable/);
  assert.strictEqual(app.thumbnailCacheDirty, true);
  let persisted;
  sandbox.chrome.storage.local.set = async (value) => { persisted = Object.values(value)[0]; };
  await app.flushThumbnailCacheSave();
  assert.strictEqual(app.thumbnailCacheDirty, false);
  assert.strictEqual(persisted.images.length, 1);
  sandbox.chrome.storage.local.get = async () => ({ 'bookmarkPosterWall.thumbnailCache.v1': persisted });
  const restored = await vm.runInNewContext('StorageAdapter.get(THUMBNAIL_KEY, {})', sandbox);
  assert.strictEqual(restored.a.dataUrl, dataUrl);
  assert.strictEqual(restored['url:example.com'].dataUrl, dataUrl);
  console.log('✓ cache deduplicates images, reads legacy data, and retries failed writes');
}

function testFaviconConsent() {
  const { app } = loadApp();
  app.settings = { ai: { enabled: false }, thumbnails: {} };
  app.getThumbnailForBookmark = () => null;
  app.renderLocalCover = () => '';
  const bookmark = { id: 'a', title: 'Example', url: 'https://example.com', domain: 'example.com' };
  assert.ok(!app.renderCard(bookmark).includes('https://www.google.com/s2/favicons'));
  app.settings.remoteFavicons = true;
  assert.ok(app.renderCard(bookmark).includes('https://www.google.com/s2/favicons'));
  console.log('✓ card favicons contact Google only after explicit opt-in');
}

async function testUndoStopsWhenCheckpointCannotBeSaved() {
  const { app, sandbox } = loadApp();
  let creates = 0;
  let writes = 0;
  app.undoStack = [{ type: 'delete', items: [{ id: 'a' }, { id: 'b' }] }];
  app.adapter = { create: async () => ({ id: `new-${++creates}` }) };
  app.loadBookmarks = async () => {};
  app.render = () => {};
  app.showUndo = () => {};
  app.showToast = () => {};
  sandbox.chrome.storage.local.set = async () => { if (++writes === 2) throw new Error('disk full'); };
  await app.undo();
  assert.strictEqual(creates, 1);
  assert.strictEqual(app.undoStack[0].items.length, 1);
  await app.undo();
  assert.strictEqual(creates, 2);
  assert.strictEqual(app.undoStack.length, 0);
  console.log('✓ undo stops on checkpoint failure and resumes without recreating successful items');
}

function testProgressiveRenderingIndexesOnlyNewCards() {
  const { app, sandbox } = loadApp();
  const previous = { dataset: { id: 'existing' } };
  const added = { dataset: { id: 'new' }, matches: () => true };
  let removed = false;
  const progress = {
    querySelector: () => ({ textContent: '' }),
    previousElementSibling: previous,
    insertAdjacentHTML: () => { previous.nextElementSibling = added; added.nextElementSibling = progress; },
    remove: () => { removed = true; }
  };
  const grid = { querySelector: () => progress };
  sandbox.document.querySelector = () => grid;
  app.indexRenderedCards = () => { throw new Error('must not rescan the full grid'); };
  app.renderCard = () => '<article></article>';
  sandbox.requestIdleCallback = (run) => { run(); return 1; };
  app.scheduleProgressiveCardRender([{ id: 'new' }], 0, app.mainRenderToken);
  assert.strictEqual(app.cardElementById.get('new'), added);
  assert.strictEqual(removed, true);
  console.log('✓ progressive rendering indexes the added batch without rescanning existing cards');
}

Promise.resolve()
  .then(testUndoStopsWhenCheckpointCannotBeSaved)
  .then(testProgressiveRenderingIndexesOnlyNewCards)
  .then(testUndoRetriesOnlyFailedItems)
  .then(testAiUndoCheckpointsAndRemappedIds)
  .then(testCacheEncodingAndWriteRecovery)
  .then(testFaviconConsent)
  .then(testCachePruningKeepsIdAndUrlAliasesTogether)
  .then(testPartialMoveRemainsUndoable)
  .then(testFailedEditDoesNotCreateUndoEntry)
  .then(testShiftSelectionUsesVisibleRange)
  .then(testStaleSelectionIsPrunedAfterReload)
  .then(testAutomaticPosterBatchesStayBounded)
  .then(testBookmarkChangeRefreshesAreDebounced)
  .then(() => console.log('Runtime regression tests passed.'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
