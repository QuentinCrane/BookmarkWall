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
  vm.runInNewContext(require('./helpers/app-source').appSource(), sandbox, { filename: 'src/app.js' });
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

function testSettingsExportRedactsApiKeyByDefault() {
  const app = loadApp();
  app.settings = { ai: { apiKey: 'sk-secret', provider: 'openai' } };
  const redacted = app.settingsForExport();
  assert.strictEqual(redacted.ai.apiKey, '[redacted-local-only]');
  assert.strictEqual(redacted.ai.apiKeyRedacted, true);
  assert.strictEqual(app.settings.ai.apiKey, 'sk-secret');
  const included = app.settingsForExport({ includeApiKey: true });
  assert.strictEqual(included.ai.apiKey, 'sk-secret');
  console.log('✓ settings export redacts API keys unless explicitly included');
}

function testAiBaseUrlRequiresHttpsExceptLocalhost() {
  const app = loadApp();
  assert.throws(() => app.validateAiBaseUrl('http://api.example.com/v1'), /HTTPS/);
  assert.throws(() => app.validateAiBaseUrl('ftp://localhost/v1'), /HTTPS/);
  assert.doesNotThrow(() => app.validateAiBaseUrl('https://api.example.com/v1'));
  assert.doesNotThrow(() => app.validateAiBaseUrl('http://localhost:11434/v1'));
  console.log('✓ AI Base URL validation only allows HTTPS or local HTTP');
}

async function testApplySkipsNoOpRecommendation() {
  const app = loadApp();
  app.settings = { ai: { allowCreateFolder: false, allowRename: true }, safety: { requireBackupBeforeOrganize: false } };
  app.folders = [{ id: '1', parentId: '0', title: '书签栏', path: '书签栏' }];
  app.folderMap = new Map([['1', app.folders[0]]]);
  app.bookmarkById = new Map([['b1', { id: 'b1', parentId: '1', index: 0, title: 'Same title', url: 'https://example.com' }]]);
  const rec = { bookmarkId: 'b1', suggestedFolderId: '1', suggestedFolder: '书签栏', suggestedTitle: 'Same title', confidence: 95, status: 'pending' };
  app.aiRecommendations = { b1: rec };
  app.adapter = {
    move: async () => { throw new Error('no-op recommendation must not move'); },
    update: async () => { throw new Error('no-op recommendation must not rename'); }
  };
  app.ensureSafetyBackupBeforeOrganize = async () => true;
  app.loadBookmarks = async () => {};
  app.closeModal = () => {};
  app.render = () => {};
  app.showUndo = () => {};
  app.showToast = () => {};

  await app.applyAiRecommendations([rec], { confirm: false });

  assert.strictEqual(rec.status, 'unchanged');
  assert.strictEqual(app.undoStack.length, 0);
  console.log('✓ AI apply skips recommendations that would make no change');
}

function testUndoHelperPersistsRecentActions() {
  const app = loadApp();
  let persisted = null;
  app.undoStack = [];
  app.persistUndoStack = async () => { persisted = [...app.undoStack]; };
  app.pushUndoAction({ type: 'move', items: [{ id: 'b1', parentId: '1', index: 0 }] });
  assert.strictEqual(app.undoStack.length, 1);
  assert.strictEqual(app.undoStack[0].type, 'move');
  assert.ok(app.undoStack[0].createdAt);
  assert.strictEqual(persisted[0].type, 'move');
  console.log('✓ undo helper records recent actions for short-lived recovery');
}

Promise.resolve()
  .then(testOptionalPageContextIsIncludedOnlyWhenEnabled)
  .then(testBatchSizeDoesNotLimitTheTotalSelection)
  .then(testApplyCreatesFolderMovesAndRenamesWithUndoRecord)
  .then(testSettingsExportRedactsApiKeyByDefault)
  .then(testAiBaseUrlRequiresHttpsExceptLocalhost)
  .then(testApplySkipsNoOpRecommendation)
  .then(testUndoHelperPersistsRecentActions)
  .then(() => console.log('AI workflow tests passed.'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
