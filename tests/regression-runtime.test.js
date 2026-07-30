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

Promise.resolve()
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
