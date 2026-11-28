const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

function loadApp(storage = {}) {
  const elements = {};
  const sandbox = {
    chrome: {
      runtime: {},
      storage: { local: {
        get: async (key) => ({ [key]: storage[key] }),
        set: async (values) => Object.assign(storage, structuredClone(values))
      } }
    },
    console: { log() {}, warn() {}, error() {} },
    URL, Blob, AbortController, structuredClone, setTimeout, clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: clearTimeout,
    confirm: () => true,
    document: {
      querySelector: (selector) => elements[selector] || null,
      querySelectorAll: () => [],
      addEventListener() {},
      createElement: () => ({})
    },
    window: {},
    screen: { availWidth: 1440, availHeight: 900 },
    BookmarkUtils: require('../src/bookmark-utils.js')
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(require('./helpers/app-source').appSource(), sandbox, { filename: 'src/app.js' });
  const app = sandbox.window.App;
  app.render = () => {};
  app.renderMain = () => {};
  app.showToast = (message) => { app.lastToast = message; };
  app.showUndo = (message) => { app.lastUndo = message; };
  app.closeModal = () => {};
  app.ensureSafetyBackupBeforeOrganize = async () => true;
  return { app, sandbox, elements, storage };
}

async function testFolderCreationAndReloadUndo() {
  const storage = {};
  const { app, elements } = loadApp(storage);
  elements['#newFolderName'] = { value: '新资料' };
  await app.loadBookmarks();
  app.newFolderParentId = '211';
  app.moveTargetIds = [];
  await app.createFolderAndMove();
  const created = app.folders.find((folder) => folder.title === '新资料');
  assert(created && created.parentId === '211');
  await app.persistUndoStack();

  const reloaded = loadApp(storage);
  reloaded.app.adapter = app.adapter;
  await reloaded.app.loadBookmarks();
  reloaded.app.undoStack = await reloaded.app.loadPersistedUndoStack();
  reloaded.elements['#undoLastBtn'] = { hidden: true, disabled: false };
  reloaded.app.updateUndoControl();
  assert.strictEqual(reloaded.elements['#undoLastBtn'].hidden, false);
  await reloaded.app.undo();
  assert(!reloaded.app.folders.some((folder) => folder.title === '新资料'));
  assert.strictEqual(reloaded.elements['#undoLastBtn'].hidden, true);
  console.log('✓ standalone folder creation updates the tree and can be undone after reload');
}

async function testFolderWithMovedBookmarksUndoesAsOneAction() {
  const { app, elements } = loadApp();
  elements['#newFolderName'] = { value: '整理目标' };
  await app.loadBookmarks();
  app.newFolderParentId = '2';
  app.moveTargetIds = ['11', '12'];
  await app.createFolderAndMove();
  const folder = app.folders.find((item) => item.title === '整理目标');
  assert(folder);
  assert.strictEqual(app.bookmarkById.get('11').parentId, folder.id);
  assert.strictEqual(app.bookmarkById.get('12').parentId, folder.id);
  assert.strictEqual(app.undoStack.length, 1);
  await app.undo();
  assert.strictEqual(app.bookmarkById.get('11').parentId, '1');
  assert.strictEqual(app.bookmarkById.get('12').parentId, '1');
  assert(!app.folders.some((item) => item.title === '整理目标'));
  console.log('✓ creating a folder and moving bookmarks is one reversible operation');
}

async function testDemoRestoresOrderAndRejectsInvalidDestination() {
  const { app } = loadApp();
  await app.loadBookmarks();
  await assert.rejects(app.adapter.move('11', { parentId: 'missing' }));
  await app.loadBookmarks();
  assert(app.bookmarkById.has('11'));
  app.selectedIds = new Set(['11', '13']);
  await app.deleteSelected();
  await app.undo();
  const tree = await app.adapter.getTree();
  assert.deepStrictEqual(Array.from(tree[0].children[0].children, (item) => item.title), [
    'GitHub', 'MDN Web Docs', 'Vite 官方文档', 'Vue.js 官方文档', 'React 官方文档'
  ]);
  console.log('✓ demo-mode moves preserve data and delete undo restores the original order');
}

async function testUndoWritesAreSerialized() {
  const { app, sandbox } = loadApp();
  let active = 0;
  let maxActive = 0;
  const writes = [];
  sandbox.chrome.storage.local.set = async (value) => {
    active++;
    maxActive = Math.max(maxActive, active);
    const snapshot = Object.values(value)[0];
    await new Promise((resolve) => setTimeout(resolve, snapshot.length === 1 ? 25 : 1));
    writes.push(snapshot.length);
    active--;
  };
  app.pushUndoAction({ type: 'move', items: [{ id: '1' }] });
  app.pushUndoAction({ type: 'move', items: [{ id: '2' }] });
  await app.persistUndoStack();
  assert.strictEqual(maxActive, 1);
  assert.deepStrictEqual(writes, [1, 2, 2]);
  console.log('✓ undo checkpoints cannot overwrite newer actions out of order');
}

async function testAiPermissionsAreRequestedBeforeAsyncWork() {
  const { app, sandbox } = loadApp();
  const calls = [];
  let respond;
  sandbox.chrome.permissions = { request: (query, callback) => { calls.push(query); respond = callback; } };
  app.settings.ai = { provider: 'custom', baseUrl: 'https://api.example.com/v1', sendMeta: true, sendBody: false };
  app.aiTargets = [{ id: '1' }];
  app.classifyBatch = async () => { throw new Error('must not run after denial'); };
  const pending = app.runAiPreprocess();
  assert.strictEqual(calls.length, 1, 'request must occur synchronously in the initiating click');
  assert.deepStrictEqual(Array.from(calls[0].origins), ['http://*/*', 'https://*/*']);
  respond(false);
  await pending;
  assert.match(app.lastToast, /未授予/);
  assert.strictEqual(app.aiRunning, false);
  assert.doesNotThrow(() => app.validateAiBaseUrl('http://[::1]:11434/v1'));
  console.log('✓ AI requests host and optional page access from the initiating click');
}

async function testAiBatchFailureRetainsCompletedResults() {
  const { app, elements, storage } = loadApp();
  elements['#aiModalBody'] = { innerHTML: '' };
  app.settings.ai = { provider: 'local', batchSize: 1, minConfidence: 70 };
  app.aiTargets = [{ id: '1' }, { id: '2' }];
  app.classifyBatch = async (batch) => {
    if (batch[0].id === '2') throw new Error('network interrupted');
    return [{ bookmarkId: '1', confidence: 90, reason: 'test' }];
  };
  app.renderAiResults = (results, summary) => { app.resultSummary = { results, summary }; };
  await app.runAiPreprocess();
  assert.strictEqual(storage['bookmarkPosterWall.aiRecommendations.v1']['1'].status, 'pending');
  assert.strictEqual(app.resultSummary.summary.processed, 1);
  assert.match(app.resultSummary.summary.error, /network interrupted/);
  assert.strictEqual(app.aiRunning, false);
  console.log('✓ AI batches save completed recommendations before a later batch fails');
}

async function testFailedAiRollbackRemainsUndoable() {
  const { app } = loadApp();
  app.settings.ai = { allowCreateFolder: true, allowRename: true };
  const parent = { id: '1', parentId: '0', title: '书签栏', path: '书签栏' };
  app.folders = [parent];
  app.folderMap = new Map([['1', parent]]);
  app.bookmarkById = new Map([['b1', { id: 'b1', parentId: '1', index: 0, title: 'Old', url: 'https://example.com' }]]);
  const rec = { bookmarkId: 'b1', createFolder: true, newFolderTitle: 'Research', newFolderParentPath: '书签栏', suggestedTitle: 'New', status: 'pending' };
  app.aiRecommendations = { b1: rec };
  let failRollback = true;
  let removals = 0;
  app.adapter = {
    create: async () => ({ id: 'new-folder' }),
    move: async (_id, destination) => { if (destination.parentId === '1' && failRollback) throw new Error('rollback failed'); },
    update: async () => { throw new Error('rename failed'); },
    remove: async () => { removals++; }
  };
  app.loadBookmarks = async () => {};
  await app.applyAiRecommendations([rec], { confirm: false });
  assert.strictEqual(rec.status, 'pending');
  assert.strictEqual(app.undoStack[0].items[0].moved, true);
  assert.strictEqual(app.undoStack[0].createdFolders[0].id, 'new-folder');
  assert.strictEqual(removals, 0);
  failRollback = false;
  await app.undo();
  assert.strictEqual(removals, 1);
  assert.strictEqual(app.undoStack.length, 0);
  console.log('✓ failed AI rollback retains the move and created folder for retryable undo');
}

function testUnfiledWorksWithDifferentBrowserRootIds() {
  const { app } = loadApp();
  app.tree = [{ id: '0', children: [{ id: 'root-a', children: [{ id: 'b1', url: 'https://a.test' }] }, { id: 'root-b', children: [{ id: 'b2', url: 'https://b.test' }] }] }];
  app.bookmarks = [{ id: 'b1', parentId: 'root-a', url: 'https://a.test' }, { id: 'b2', parentId: 'root-b', url: 'https://b.test' }];
  app.rebuildBookmarkIndexes();
  assert.deepStrictEqual(Array.from(app.unfiledBookmarkIds), ['b1', 'b2']);
  console.log('✓ unfiled bookmarks use browser root folders instead of fixed folder IDs');
}

Promise.resolve()
  .then(testFolderCreationAndReloadUndo)
  .then(testFolderWithMovedBookmarksUndoesAsOneAction)
  .then(testDemoRestoresOrderAndRejectsInvalidDestination)
  .then(testUndoWritesAreSerialized)
  .then(testAiPermissionsAreRequestedBeforeAsyncWork)
  .then(testAiBatchFailureRetainsCompletedResults)
  .then(testFailedAiRollbackRemainsUndoable)
  .then(testUnfiledWorksWithDifferentBrowserRootIds)
  .then(() => console.log('Feature workflow tests passed.'))
  .catch((error) => { console.error(error); process.exitCode = 1; });
