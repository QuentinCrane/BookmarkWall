const assert = require('assert');
const vm = require('vm');
const { appSource } = require('./helpers/app-source');
const { PosterStore, MemoryBackend } = require('../src/poster-store');

function loadApp({ features = false } = {}) {
  const storage = {};
  const elements = {};
  const timers = new Map();
  let nextTimer = 0;
  const sandbox = {
    chrome: { runtime: {}, storage: { local: {
      get: async (key) => ({ [key]: storage[key] }),
      set: async (values) => Object.assign(storage, values),
      remove: async (key) => { delete storage[key]; }
    } } },
    console: { log() {}, warn() {}, error() {} },
    URL, Blob, structuredClone, atob, btoa,
    setTimeout: (run) => { timers.set(++nextTimer, run); return nextTimer; },
    clearTimeout: (id) => timers.delete(id),
    document: { hidden: false, querySelector: (selector) => elements[selector] || null,
      querySelectorAll: () => [], addEventListener() {} },
    window: {}, BookmarkUtils: require('../src/bookmark-utils')
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(appSource({ features }), sandbox);
  const app = sandbox.window.App;
  app.showToast = () => {};
  return { app, sandbox, storage, elements, timers };
}

async function main() {
  const { app, sandbox, elements, timers } = loadApp();
  assert.strictEqual(app.loadedFeatures.size, 0);
  const positions = [[60,160], [360,460], [650,750], [-60,40]];
  const grid = { scrollTop: 120, getBoundingClientRect: () => ({ top: 50, bottom: 350, height: 300 }) };
  elements['#grid'] = grid;
  const bookmarks = positions.map((_, i) => ({ id: String(i), url: `https://example.com/${i}` }));
  app.bookmarkById = new Map(bookmarks.map((item) => [item.id, item]));
  app.cardElementById = new Map(bookmarks.map((item, i) => [item.id, {
    isConnected: true, dataset: { id: item.id }, matches: () => true,
    offsetTop: positions[i][0] - 50 + grid.scrollTop,
    getBoundingClientRect: () => ({ top: positions[i][0], bottom: positions[i][1] })
  }]));
  grid.children = ['3', '0', '1', '2'].map((id) => app.cardElementById.get(id));
  assert.deepStrictEqual(Array.from(app.getViewportBookmarks(), (item) => item.id), ['0', '1']);
  app.getVisibleBookmarks = () => Array.from({ length: 1000 }, (_, i) => ({ id: `offscreen-${i}`, url: 'https://elsewhere.test/' }));
  app.posterMigrationRunning = false;
  app.settings.onboarding.posterConsentGranted = true;
  app.needsPosterGeneration = () => true;
  let captured = [];
  app.generatePosters = async (targets, options) => { captured = targets; assert(options.automatic); };
  app.scheduleVisiblePosterGeneration();
  await [...timers.values()][0]();
  assert.deepStrictEqual(Array.from(captured, (item) => item.id), ['0', '1']);
  console.log('✓ automatic work uses the viewport and next screen, not the 1000-item filtered list');

  const ids = (targets) => Array.from(targets, (item) => item.id);
  const unsupported = { id: 'internal', url: 'chrome://bookmarks/' };
  app.bookmarkById.set(unsupported.id, unsupported);
  app.bookmarks = [bookmarks[0], bookmarks[1], bookmarks[2], unsupported, bookmarks[3]];
  app.folderMap.set('folder', { bookmarkStart: 1, bookmarkCount: 3 });
  app.selectedIds = new Set(['3', 'removed', unsupported.id]);
  app.getVisibleBookmarks = () => [bookmarks[0], bookmarks[2], unsupported];
  assert.deepStrictEqual(ids(app.getCaptureScopeTargets('screen')), ['0']);
  assert.deepStrictEqual(Array.from(app.viewportPosterIds), ['0', '1']);
  assert.deepStrictEqual(ids(app.getCaptureScopeTargets('folder', 'folder')), ['1', '2']);
  assert.deepStrictEqual(ids(app.getCaptureScopeTargets('folder', '')), []);
  assert.deepStrictEqual(ids(app.getCaptureScopeTargets('selected')), ['3']);
  assert.deepStrictEqual(ids(app.getCaptureScopeTargets('list')), ['0', '2']);
  console.log('✓ manual capture scopes limit the batch to the chosen screen, folder, selection, or filtered list');

  timers.clear();
  app.captureScopeTargets = [bookmarks[0]];
  app.scheduleVisiblePosterGeneration();
  assert.strictEqual(timers.size, 0);
  app.captureScopeTargets = null;
  console.log('✓ automatic generation waits while the manual scope chooser is open');

  for (const state of ['paused', 'stopped']) {
    timers.clear(); app.posterQueueState = state; app.scheduleVisiblePosterGeneration();
    assert.strictEqual(timers.size, 0);
  }
  app.posterQueueState = 'idle'; sandbox.document.hidden = true;
  app.scheduleVisiblePosterGeneration();
  assert.strictEqual(timers.size, 0);
  assert.strictEqual(app.getViewportBookmarks().length, 0);
  console.log('✓ hidden pages and explicit pause/stop never schedule automatic work');

  sandbox.document.hidden = false;
  const backend = new MemoryBackend();
  const store = new PosterStore({ backend });
  const first = { ...bookmarks[0], bookmarkId: '0', dataUrl: 'data:image/png;base64,AQID', source: 'screenshot', generatedAt: 1 };
  const offscreen = { ...bookmarks[2], bookmarkId: '2', dataUrl: 'data:image/png;base64,BAUG', source: 'screenshot', generatedAt: 1 };
  const key = sandbox.BookmarkUtils.normalizeUrl(first.url);
  await store.put(first, key, { hydrate: false });
  await store.put(offscreen, sandbox.BookmarkUtils.normalizeUrl(offscreen.url), { hydrate: false });
  app.posterStore = store; app.thumbnailCache = await store.index();
  let reads = 0;
  const image = backend.image.bind(backend);
  backend.image = async (key) => { reads += 1; return image(key); };
  app.patchCard = () => true;
  await app.hydrateViewportPosters();
  assert.strictEqual(reads, 1);
  assert(app.thumbnailCache['0'].imageUrl.startsWith('blob:'));
  assert(!app.thumbnailCache['2'].imageUrl);
  console.log('✓ only nearby cached image bytes are loaded into memory');
  const offscreenWrite = await app.savePosterRecord(bookmarks[2], { dataUrl: 'data:image/png;base64,BwgJ', source: 'screenshot' });
  assert(offscreenWrite.imageKey && !offscreenWrite.imageUrl);
  assert.strictEqual(store.images.size, 1);
  console.log('✓ manual whole-folder captures persist offscreen images without hydrating them');

  const og = loadApp().app;
  og.settings.thumbnails.generationMode = 'og-first';
  assert.strictEqual(og.needsPosterGeneration(bookmarks[2], offscreenWrite), false);
  console.log('✓ cached webpage covers do not need to be fetched again when offscreen');

  const rapid = loadApp().app;
  rapid.posterStore = new PosterStore({ backend });
  rapid.thumbnailCache = await rapid.posterStore.index();
  rapid.bookmarkById = new Map(bookmarks.map((item) => [item.id, item]));
  let revealOldImage;
  const slowRead = new Promise((resolve) => { revealOldImage = resolve; });
  backend.image = (imageKey) => imageKey === key ? slowRead : image(imageKey);
  const patched = [];
  rapid.patchCard = (id) => patched.push(id);
  rapid.getViewportBookmarks = () => [bookmarks[0]];
  const pending = rapid.hydrateViewportPosters();
  rapid.getViewportBookmarks = () => [bookmarks[2]];
  await rapid.hydrateViewportPosters();
  revealOldImage(await image(key));
  await pending;
  assert.deepStrictEqual(patched, ['2']);
  console.log('✓ rapid scroll only applies the latest viewport after a delayed image read');

  const migration = loadApp();
  const legacyKey = 'bookmarkPosterWall.thumbnailCache.v1';
  migration.storage[legacyKey] = { zero: first, two: offscreen };
  const broken = new MemoryBackend();
  const write = broken.put.bind(broken);
  let fail = true;
  broken.put = async (metadata, blob) => {
    if (metadata.bookmarkId === '2' && fail) throw new Error('disk full');
    return write(metadata, blob);
  };
  migration.app.posterStore = new PosterStore({ backend: broken });
  migration.app.scheduleViewportWork = () => {};
  await migration.app.migrateThumbnailCache();
  assert(migration.storage[legacyKey]);
  fail = false;
  await migration.app.migrateThumbnailCache();
  assert(!migration.storage[legacyKey]);
  assert.strictEqual(broken.images.size, 2);
  console.log('✓ the app deletes legacy storage only after successful migration');

  const lazy = loadApp();
  const order = [];
  lazy.app.requestScreenshotPermissionsFromUser = () => { order.push('permission'); return Promise.resolve(true); };
  lazy.app.loadFeature = async () => {
    order.push('import');
    lazy.app.generatePosters = async (_, options) => { assert(options.permissionsReady); order.push('capture'); };
  };
  await lazy.app.generatePosters([bookmarks[0]], { userInitiated: true });
  assert.deepStrictEqual(order, ['permission', 'import', 'capture']);
  console.log('✓ lazy capture requests permission directly before importing its module');

  const connection = loadApp();
  const connectionOrder = [];
  connection.elements['#providerSelect'] = { value: 'custom' };
  connection.elements['#baseUrl'] = { value: 'https://api.example.test/v1' };
  connection.elements['#testResult'] = {};
  connection.app.requestAiPermissionsFromUser = () => { connectionOrder.push('permission'); return Promise.resolve(true); };
  connection.app.loadFeature = async () => {
    connectionOrder.push('import');
    connection.app.testAiConnection = async (options) => { assert(options.permissionsReady); connectionOrder.push('connect'); };
  };
  await connection.app.startAiConnectionTest();
  assert.deepStrictEqual(connectionOrder, ['permission', 'import', 'connect']);
  console.log('✓ AI connection testing also requests permission before lazy import');

  const denied = loadApp({ features: true });
  denied.app.ensureScreenshotPermissions = async () => false;
  denied.app.flushThumbnailCacheSave = async () => {};
  denied.app.scheduleViewportWork = () => {};
  denied.app.render = () => { throw new Error('background completion must not rebuild the wall'); };
  denied.app.loadBookmarks = async () => { throw new Error('poster completion must not reload the bookmark tree'); };
  await denied.app.generateScreenshotPosters([bookmarks[0]], { silent: true, automatic: true });
  assert.strictEqual(denied.app.posterQueueState, 'stopped');
  assert.strictEqual(denied.app.settings.thumbnails.autoPaused, true);
  assert.strictEqual(denied.app.settings.thumbnails.autoPauseReason, 'permission');
  assert.strictEqual(denied.app.posterStats.done, 0);
  console.log('✓ revoked screenshot access stops automatic retries without rebuilding the wall');

  const resume = loadApp();
  resume.app.settings.onboarding.posterConsentGranted = true;
  resume.app.settings.thumbnails.autoPaused = true;
  resume.app.settings.thumbnails.autoPauseReason = 'permission';
  resume.app.posterQueueState = 'stopped';
  const resumeOrder = [];
  resume.app.requestScreenshotPermissionsFromUser = () => { resumeOrder.push('permission'); return Promise.resolve(true); };
  resume.app.saveSettings = async () => { resumeOrder.push('save'); };
  resume.app.kickoffAutoPosters = async () => { resumeOrder.push('queue'); };
  const resumed = resume.app.resumeAutoPosters();
  assert.deepStrictEqual(resumeOrder, ['permission']);
  assert.strictEqual(await resumed, true);
  assert.deepStrictEqual(resumeOrder, ['permission', 'save', 'queue']);
  assert.strictEqual(resume.app.posterQueueState, 'idle');
  assert.strictEqual(resume.app.settings.thumbnails.autoPaused, false);
  assert.strictEqual(resume.app.settings.thumbnails.autoPauseReason, '');
  console.log('✓ Continue reauthorizes from the click before saving or starting work');

  resumeOrder.length = 0;
  resume.app.requestScreenshotPermissionsFromUser = () => { resumeOrder.push('denied'); return Promise.resolve(false); };
  for (const selector of ['#posterTask', '#posterTaskTitle', '#posterTaskDetail', '#posterTaskProgress', '#posterPauseBtn', '#posterStopBtn']) resume.elements[selector] = {};
  assert.strictEqual(await resume.app.resumeAutoPosters(), false);
  assert.deepStrictEqual(resumeOrder, ['denied', 'save']);
  assert.strictEqual(resume.app.posterQueueState, 'stopped');
  assert.strictEqual(resume.elements['#posterTaskTitle'].textContent, '截图等待授权');
  assert.strictEqual(resume.elements['#posterPauseBtn'].textContent, '授权并继续');
  console.log('✓ denied access stays stopped and displays an actionable permission reason');

  const consent = loadApp();
  consent.app.posterQueueState = 'stopped';
  consent.app.settings.thumbnails.autoPaused = true;
  consent.app.settings.thumbnails.autoPauseReason = 'permission';
  let onboardingShown = 0;
  consent.app.maybeShowOnboarding = async () => { onboardingShown += 1; };
  consent.app.requestScreenshotPermissionsFromUser = () => { throw new Error('must wait for screenshot consent'); };
  assert.strictEqual(await consent.app.resumeAutoPosters(), false);
  assert.strictEqual(onboardingShown, 1);
  await consent.app.grantPosterGenerationConsent();
  assert.strictEqual(consent.app.posterQueueState, 'idle');
  assert.strictEqual(consent.app.settings.thumbnails.autoPaused, false);
  console.log('✓ screenshot consent remains required and granting it clears a stale stopped state');
  console.log('Viewport work tests passed.');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
