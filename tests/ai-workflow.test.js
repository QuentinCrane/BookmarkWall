const fs = require('fs');
const assert = require('assert');
const vm = require('vm');

function loadApp() {
  const sandbox = {
    chrome: { runtime: {}, storage: { local: { set: async () => {} } } },
    console,
    URL,
    Blob,
    AbortController,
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
  return sandbox.window.App;
}

async function testOptionalPageContextIsIncludedOnlyWhenEnabled() {
  const app = loadApp();
  app.settings = { ai: { sendMeta: true, sendBody: true } };
  app.fetchAiPageContext = async () => ({ description: 'meta text', bodySummary: 'body text' });
  const payload = await app.prepareAiBookmarkPayload([{ id: 'b1', title: 'Example', url: 'https://example.com/docs', domain: 'example.com', folderPath: 'Docs' }]);
  assert.strictEqual(payload[0].metaDescription, 'meta text');
  assert.strictEqual(payload[0].bodySummary, 'body text');

  app.settings.ai.sendMeta = false;
  app.settings.ai.sendBody = false;
  const privatePayload = await app.prepareAiBookmarkPayload([{ id: 'b1', title: 'Example', url: 'https://example.com/docs', domain: 'example.com', folderPath: 'Docs' }]);
  assert(!('metaDescription' in privatePayload[0]));
  assert(!('bodySummary' in privatePayload[0]));
  console.log('✓ optional AI page context follows the privacy switches');
}

async function testBatchSizeDoesNotLimitTheTotalSelection() {
  const app = loadApp();
  app.settings = { ai: { enabled: true, batchSize: 30 } };
  app.getVisibleBookmarks = () => Array.from({ length: 65 }, (_, index) => ({ id: String(index + 1), url: `https://example.com/${index + 1}` }));
  app.openModal = () => {};
  app.renderAiConfirm = () => {};
  app.showToast = () => {};
  app.openAiConfirm('visible');
  assert.strictEqual(app.aiTargets.length, 65);
  console.log('✓ AI batch size chunks the full selection instead of truncating it');
}

async function testApplyCreatesFolderMovesAndRenamesWithUndoRecord() {
  const app = loadApp();
  const operations = [];
  app.settings = { ai: { allowCreateFolder: true, allowRename: true }, safety: { requireBackupBeforeOrganize: false } };
  app.folders = [{ id: '1', parentId: '0', title: '书签栏', path: '书签栏' }];
  app.folderMap = new Map(app.folders.map((folder) => [folder.id, folder]));
  app.bookmarkById = new Map([['b1', { id: 'b1', parentId: '1', index: 0, title: 'Old title', url: 'https://example.com' }]]);
  app.aiRecommendations = {
    b1: {
      bookmarkId: 'b1',
      suggestedFolder: '书签栏 / Research',
      suggestedTitle: 'Example Research',
      confidence: 94,
      createFolder: true,
      newFolderTitle: 'Research',
      newFolderParentPath: '书签栏',
      status: 'pending'
    }
  };
  app.undoStack = [];
  app.adapter = {
    create: async (data) => { operations.push(['create', data]); return { id: 'new-folder' }; },
    move: async (id, data) => { operations.push(['move', id, data]); },
    update: async (id, data) => { operations.push(['update', id, data]); }
  };
  app.ensureSafetyBackupBeforeOrganize = async () => true;
  app.loadBookmarks = async () => {};
  app.closeModal = () => {};
  app.render = () => {};
  app.showUndo = () => {};
  app.showToast = () => {};

  await app.applyAiRecommendations([app.aiRecommendations.b1], { confirm: false });

  assert.strictEqual(operations[0][0], 'create');
  assert.strictEqual(operations[1][0], 'move');
  assert.strictEqual(operations[2][0], 'update');
  assert.strictEqual(app.aiRecommendations.b1.status, 'accepted');
  assert.strictEqual(app.undoStack[0].type, 'ai-apply');
  assert.strictEqual(app.undoStack[0].createdFolders[0].id, 'new-folder');
  console.log('✓ AI apply can create a folder, move, rename, and record one undo action');
}

Promise.resolve()
  .then(testOptionalPageContextIsIncludedOnlyWhenEnabled)
  .then(testBatchSizeDoesNotLimitTheTotalSelection)
  .then(testApplyCreatesFolderMovesAndRenamesWithUndoRecord)
  .then(() => console.log('AI workflow tests passed.'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
