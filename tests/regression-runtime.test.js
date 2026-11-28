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
  vm.runInNewContext(require('./helpers/app-source').appSource(), sandbox, { filename: 'src/app.js' });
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

async function testSaveEditRejectsUnsafeUrl() {
  const { app, sandbox } = loadApp();
  const elements = {
    '#editTitle': { value: 'New title' },
    '#editUrl': { value: 'javascript:alert(1)' }
  };
  sandbox.document.querySelector = (selector) => elements[selector] || null;
  app.settings = { safety: { requireBackupBeforeOrganize: false } };
  app.editingId = 'b1';
  app.bookmarkById = new Map([['b1', { id: 'b1', title: 'Old title', url: 'https://example.com' }]]);
  let updates = 0;
  app.adapter = { update: async () => { updates += 1; } };
  app.showToast = (message) => { app.lastToast = message; };

  await app.saveEdit();

  assert.strictEqual(updates, 0, 'an unsafe bookmark URL is never written back');
  assert.match(app.lastToast, /http/, 'the user is told only http(s) links are allowed');
  console.log('✓ unsafe bookmark URLs are rejected before saving');
}

function testEditConfidenceIsNumericOnly() {
  const { app, sandbox } = loadApp();
  const boxes = {
    '#editTitle': { value: '' },
    '#editUrl': { value: 'https://example.com' },
    '#editFolderPath': { textContent: '' },
    '#editOpenBtn': { href: '' },
    '#editAiBox': { innerHTML: '' }
  };
  sandbox.document.querySelector = (selector) => boxes[selector] || null;
  app.settings.ai.enabled = true;
  app.editingId = 'b1';
  app.bookmarkById = new Map([['b1', { id: 'b1', title: 'Title', url: 'https://example.com', folderPath: 'Folder' }]]);
  app.aiRecommendations = { b1: { confidence: '<img src=x onerror=alert(1)>', suggestedFolder: 'X', reason: 'ok' } };
  app.renderEditPreview = () => {};
  app.openModal = () => {};

  app.openEdit('b1');

  assert.ok(!/<img|onerror=|<script/i.test(boxes['#editAiBox'].innerHTML), 'AI confidence cannot inject markup into the edit dialog');
  assert.match(boxes['#editAiBox'].innerHTML, /置信度：0%/, 'a non-numeric confidence falls back to 0');
  const row = app.renderAiResultRow({ ...app.aiRecommendations.b1, bookmarkId: 'b1' });
  assert.ok(!row.includes('onerror='), 'the result list also treats confidence as numeric data');
  assert.ok(row.includes('class="confidence">0%</div>'), 'invalid result confidence displays zero');
  console.log('✓ AI confidence is rendered as a number only');
}

function testModalBackdropClosesOnce() {
  const { app, sandbox } = loadApp();
  const handlers = {};
  const modal = {
    dataset: {},
    addEventListener: (type, fn) => { handlers[type] = fn; }
  };
  sandbox.document.querySelector = (selector) =>
    ['#settingsModal', '#moveModal', '#editModal', '#aiModal'].includes(selector) ? modal : null;
  let closes = 0;
  app.closeSettings = () => { closes += 1; };
  app.closeModal = () => { closes += 1; };

  app.bindModalBackdropClose();
  if (handlers.pointerdown) handlers.pointerdown({ target: modal });
  if (handlers.pointerup) handlers.pointerup({ target: modal });
  if (handlers.click) handlers.click({ target: modal });

  assert.strictEqual(closes, 1, 'a backdrop click closes the dialog exactly once');
  console.log('✓ backdrop clicks close a dialog exactly once');
}

function testSafeLinkHelpersAreWired() {
  const app = require('./helpers/app-source').appSource();
  assert(app.includes('isSafeBookmarkUrl') && app.includes('safeOpenUrl'),
    'bookmark links use a shared protocol allowlist');
  assert(!app.includes("addEventListener('pointerup'"), 'backdrop close is bound to a single event type');
  console.log('✓ safe link helpers are wired and backdrop handlers are deduplicated');
}

function testShiftSelectionUsesVisibleRange() {
  const { app } = loadApp();
  app.renderedBookmarkIds = ['b1', 'b2', 'b3', 'b4', 'b5'];
  app.cardElementById = new Map(['b1', 'b2', 'b3', 'b4', 'b5'].map((id) => [id, {}]));
  app.selectedIds = new Set();
  app.syncCardSelection = () => {};
  app.renderBulkBar = () => {};

  app.toggleSelect('b2');
  app.toggleSelect('b5', true);

  assert.deepStrictEqual([...app.selectedIds], ['b2', 'b3', 'b4', 'b5']);
  console.log('✓ shift selection includes the full visible bookmark range');
}

function testShiftRangeSkipsNotYetRenderedCards() {
  const { app } = loadApp();
  app.renderedBookmarkIds = ['b1', 'b2', 'b3', 'b4', 'b5'];
  // Progressive rendering has only inserted the first three cards so far.
  app.cardElementById = new Map(['b1', 'b2', 'b3'].map((id) => [id, {}]));
  app.selectedIds = new Set();
  app.syncCardSelection = () => {};
  app.renderBulkBar = () => {};

  app.toggleSelect('b2');
  app.toggleSelect('b5', true);

  assert.deepStrictEqual([...app.selectedIds], ['b2', 'b5']);
  assert.ok(!app.selectedIds.has('b4'), 'a card that is not rendered yet is never selected by a shift range');
  console.log('✓ shift ranges never select cards that are not on the wall yet');
}

function testSelectionIsPrunedToVisibleBookmarks() {
  const { app } = loadApp();
  app.selectedIds = new Set(['b1', 'b2', 'b3']);
  app.selectionAnchorId = 'b3';

  const removed = app.pruneSelectionToVisible([{ id: 'b1' }, { id: 'b4' }]);

  assert.strictEqual(removed, 2, 'two invisible selections are dropped');
  assert.deepStrictEqual([...app.selectedIds], ['b1']);
  assert.strictEqual(app.selectionAnchorId, '', 'an invisible range anchor is reset');
  console.log('✓ search and filter changes prune invisible selections');
}

function testSearchInputsAreNormalized() {
  const { app, sandbox } = loadApp();
  const inputs = {
    '#searchInput': { value: '  hello  ' },
    '#searchClearBtn': { toggleAttribute() {} }
  };
  sandbox.document.querySelector = (selector) => inputs[selector] || null;
  app.queueMainRender = () => {};

  app.updateSearchQuery(inputs['#searchInput'].value);
  assert.strictEqual(app.query, 'hello');
  assert.strictEqual(inputs['#searchInput'].value, '  hello  ', 'typing preserves spacing in the active input');

  inputs['#searchInput'].value = '   ';
  app.updateSearchQuery(inputs['#searchInput'].value);
  assert.strictEqual(app.query, '');
  assert.strictEqual(inputs['#searchInput'].value, '', 'whitespace-only input is cleared');
  console.log('✓ search uses a trimmed query and clears whitespace-only input');
}

function testUnsafeEditLinkIsDisabled() {
  const { app, sandbox } = loadApp();
  const openBtn = {
    href: 'https://previous.example',
    attrs: {},
    setAttribute(key, value) { this.attrs[key] = value; },
    removeAttribute(key) { delete this.attrs[key]; if (key === 'href') this.href = ''; }
  };
  const boxes = {
    '#editTitle': { value: '' },
    '#editUrl': { value: '' },
    '#editFolderPath': { textContent: '' },
    '#editOpenBtn': openBtn,
    '#editAiBox': { innerHTML: '' }
  };
  sandbox.document.querySelector = (selector) => boxes[selector] || null;
  app.editingId = 'b1';
  app.bookmarkById = new Map([['b1', { id: 'b1', title: 'Title', url: 'javascript:alert(1)', folderPath: 'Folder' }]]);
  app.renderEditPreview = () => {};
  app.openModal = () => {};

  app.openEdit('b1');

  assert.strictEqual(openBtn.href, '', 'an unsafe bookmark does not leave a clickable # link');
  assert.strictEqual(openBtn.attrs['aria-disabled'], 'true', 'the open action is marked unavailable');
  console.log('✓ unsafe bookmarks cannot open a second extension tab');
}

function testHistoryClosesUnmanagedModals() {
  const { app } = loadApp();
  const closed = [];
  const opened = [];
  app.closeModal = (selector) => closed.push(selector);
  app.openModal = (selector) => opened.push(selector);
  app.render = () => {};
  app.renderLockedState = () => {};

  app.applyAppHistoryState({ view: 'all', modal: null, settingsTab: 'basic' });

  ['#moveModal', '#editModal', '#aiModal'].forEach((selector) => {
    assert.ok(closed.includes(selector), `${selector} is closed on browser back/forward`);
  });
  console.log('✓ back/forward closes dialogs that are not part of history');

  closed.length = 0;
  app.applyAppHistoryState({ view: 'all', modal: 'help', settingsTab: 'thumbnail' });
  assert.deepStrictEqual(opened, ['#helpModal']);
  assert.ok(closed.includes('#onboardingModal') && closed.includes('#settingsModal'));
  assert.ok(!closed.includes('#helpModal'));
  console.log('✓ browser history restores the help dialog and closes other dialogs');
}

function testLegacyUiStaysRemoved() {
  const app = require('./helpers/app-source').appSource();
  const motion = fs.readFileSync('src/motion.js', 'utf8');
  const dead = ['generateThumbnails', 'ensureBatchPermissions', 'ensureUrlPermission',
    'hasRequiredHostAccess', 'originPattern', 'collectBookmarkIdsInFolder',
    'estimateCacheEntryBytes', 'createMotionCoordinator', 'posterAfterConsent',
    'guideStopPosters', 'bindCardEvents', '--depth', 'sideSearchInput',
    'openThumbnailConfirm', 'renderThumbnailGuide', 'ensureDebuggerPermission', 'captureBookmarkByDebugger', 'TOOLBAR_SELECT_IDS'];
  dead.forEach((name) => {
    assert.ok(!app.includes(name) && !motion.includes(name), `${name} should stay removed`);
  });
  ['siteFaviconUrl', 'indexRenderedCards', 'scheduleProgressiveCardRender'].forEach((name) => {
    assert.ok(app.includes(name), `${name} must remain`);
  });
  assert(!app.includes("$('#shotWorkers')"), 'writes to non-existent legacy progress DOM are gone');
  assert(app.includes('screenshotFailedAt: Date.now()'), 'meta poster failures now record a retry timestamp');
  console.log('✓ retired UI and capture entry points stay removed');
}

function testProgressiveRenderWithoutGridIsSafe() {
  const { app, sandbox } = loadApp();
  sandbox.document.querySelector = () => null;
  sandbox.requestIdleCallback = (run) => { run(); return 1; };
  assert.doesNotThrow(() => app.scheduleProgressiveCardRender([{ id: 'x' }], 0, app.mainRenderToken));
  console.log('✓ progressive render exits cleanly when the grid is missing');
}

function testCanvasTextTruncationMarksEllipsis() {
  const { sandbox } = loadApp();
  const drawn = [];
  const ctx = {
    measureText: (text) => ({ width: text.length * 10 }),
    fillText: (text) => drawn.push(text)
  };
  sandbox.wrapCanvasTextCentered(ctx, 'alpha beta gamma delta epsilon zeta', 0, 0, 60, 10, 2);
  assert.strictEqual(drawn.length, 2, 'the fallback title still draws exactly two lines');
  assert.ok(drawn[1].endsWith('…'), 'a truncated fallback title ends with an ellipsis');
  console.log('✓ truncated fallback titles show an ellipsis');
}

function testClampConcurrencyMatchesClampNumber() {
  const { sandbox } = loadApp();
  ['4', '0', '999', 'abc', '2.6', ''].forEach((value) => {
    assert.strictEqual(sandbox.clampConcurrency(value), sandbox.clampNumber(value, 1, 8, 2),
      `clampConcurrency(${value}) matches the shared numeric helper`);
  });
  console.log('✓ concurrency clamping reuses the shared numeric helper');
}

function testHomeInteractionGuardsAreWired() {
  const app = require('./helpers/app-source').appSource();
  assert(app.includes('this.pruneSelectionToVisible(list)'), 'the wall prunes invisible selections on every rebuild');
  assert(!app.includes('const targets = ids.length ? ids : [...this.selectedIds];'),
    'an external drop no longer falls back to the current selection');
  assert(app.includes("types.includes('application/json')"), 'folder rows only accept bookmark drags');
  assert(app.includes('event.detail > 1') && app.includes('clearTimeout(this.cardClickTimer)'),
    'single and double clicks are separated');
  assert(app.includes("!editing && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k'"),
    'Ctrl+K does not steal focus from inputs');
  assert(!app.includes("isSafeBookmarkUrl(b.url) ? b.url : '#'"), 'unsafe edit links are not left as a # anchor');
  console.log('✓ homepage interaction guards are wired');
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
  assert.strictEqual(app.automaticPosterLimit(25, 300, 1000), 24);
  assert.strictEqual(app.automaticPosterLimit(undefined, 300, 40), 24);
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
  .then(testSaveEditRejectsUnsafeUrl)
  .then(testEditConfidenceIsNumericOnly)
  .then(testModalBackdropClosesOnce)
  .then(testSafeLinkHelpersAreWired)
  .then(testShiftSelectionUsesVisibleRange)
  .then(testShiftRangeSkipsNotYetRenderedCards)
  .then(testSelectionIsPrunedToVisibleBookmarks)
  .then(testSearchInputsAreNormalized)
  .then(testUnsafeEditLinkIsDisabled)
  .then(testHistoryClosesUnmanagedModals)
  .then(testHomeInteractionGuardsAreWired)
  .then(testLegacyUiStaysRemoved)
  .then(testProgressiveRenderWithoutGridIsSafe)
  .then(testCanvasTextTruncationMarksEllipsis)
  .then(testClampConcurrencyMatchesClampNumber)
  .then(testStaleSelectionIsPrunedAfterReload)
  .then(testAutomaticPosterBatchesStayBounded)
  .then(testBookmarkChangeRefreshesAreDebounced)
  .then(() => console.log('Runtime regression tests passed.'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
