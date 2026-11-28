const fs = require('fs');
const assert = require('assert');
const vm = require('vm');

function loadApp(tabs = {}, windows = {}, scripting) {
  const sandbox = {
    chrome: { runtime: {}, tabs, windows, scripting },
    console,
    URL,
    Blob,
    atob,
    btoa,
    structuredClone,
    AbortController,
    Image: class {
      set src(_value) { this.onerror(); }
    },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: clearTimeout,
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

async function testRepairUsesFreshTabAfterPoorCapture() {
  const app = loadApp();
  const calls = [];
  let currentTemp = null;
  let nextWindowId = 1;

  app.settings = { thumbnails: { captureDelay: 3200, captureTimeout: 30000 } };
  app.captureBookmarkInWindow = async (windowId, tabId, url, overrides) => {
    assert.strictEqual(overrides, undefined, 'both window attempts use the saved capture timing');
    calls.push(`window:${windowId}`);
    return windowId === 1 ? 'invalid-first-window' : 'valid-fresh-window';
  };
  app.validateCapturedPosterResult = async (result) => {
    if (result.dataUrl.startsWith('invalid')) throw new Error('blank screenshot');
    return result;
  };

  const createTemp = async () => {
    currentTemp = { windowId: nextWindowId, tabId: nextWindowId + 100 };
    nextWindowId += 1;
    return currentTemp;
  };
  const discardTemp = async () => {
    calls.push(`discard:${currentTemp.windowId}`);
    currentTemp = null;
  };

  const result = await app.captureBookmarkWithRepairLadder(
    { url: 'https://example.com' },
    () => currentTemp,
    createTemp,
    discardTemp
  );

  assert.strictEqual(result.dataUrl, 'valid-fresh-window');
  assert.strictEqual(result.source, 'screenshot');
  assert.deepStrictEqual(calls, ['window:1', 'discard:1', 'window:2']);
  console.log('✓ failed screenshot quality checks retry with a fresh capture tab and the saved timing');
}

async function testOptionalPermissionsOnlyPromptFromUserAction() {
  const calls = [];
  const sandbox = {
    chrome: {
      runtime: {},
      permissions: {
        contains(query, callback) { calls.push({ method: 'contains', query }); callback(false); },
        request(query, callback) { calls.push({ method: 'request', query }); callback(true); }
      }
    },
    console, URL, Blob, structuredClone,
    setTimeout, clearTimeout, requestAnimationFrame: (fn) => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout,
    document: { querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {}, createElement: () => ({}) },
    window: {}, screen: { availWidth: 1440, availHeight: 900 }, BookmarkUtils: {}
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(require('./helpers/app-source').appSource(), sandbox, { filename: 'src/app.js' });
  const permissionApp = sandbox.window.App;
  permissionApp.settings = { thumbnails: { askPermission: true, screenshotStrategy: 'quiet-window' } };

  assert.strictEqual(await permissionApp.ensureScreenshotPermissions({ userInitiated: false, strategy: 'quiet-window' }), false);
  assert.deepStrictEqual(calls.map((call) => call.method), ['contains']);
  assert.strictEqual(await permissionApp.ensureScreenshotPermissions({ userInitiated: true, strategy: 'quiet-window' }), true);
  assert.deepStrictEqual(calls.map((call) => call.method), ['contains', 'request']);
  assert.strictEqual(JSON.stringify(calls[1].query), JSON.stringify({ origins: ['<all_urls>'] }),
    'captureVisibleTab only works with <all_urls>; scheme wildcards are not enough');
  console.log('✓ automatic screenshot work checks permissions, while user clicks request them directly');
}

async function testFrameIdentityAndLoadTimeout() {
  const target = { id: 12, windowId: 2, url: 'https://site.example/', status: 'complete' };
  let front = target;
  let switchDuringCapture = false;
  let captures = 0;
  const captureTimes = [];
  const listeners = new Set();
  const event = { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) };
  const app = loadApp({
    query: (_query, cb) => cb([front]),
    captureVisibleTab: (_window, _options, cb) => {
      captures += 1;
      captureTimes.push(Date.now());
      if (switchDuringCapture) front = { ...target, id: 24 };
      cb('frame');
    },
    onUpdated: event,
    onRemoved: event,
    get: (_id, cb) => cb({ ...target, url: 'https://previous.example/' })
  });
  const capture = () => app.captureWindowVisibleTab(2, 12, target.url);
  assert.strictEqual(await capture(), 'frame');
  front = { ...target, id: 24 };
  await assert.rejects(capture, (error) => error.captureInterrupted);
  assert.strictEqual(captures, 1, 'different active tab never reaches the browser capture API');
  front = target;
  switchDuringCapture = true;
  await assert.rejects(capture, (error) => error.captureInterrupted);
  assert(captureTimes[1] - captureTimes[0] >= 500, 'the rate limit is applied to actual capture calls');
  assert.strictEqual(await app.waitForTabComplete(12, 10, target.url), false);
  assert.strictEqual(listeners.size, 0, 'timeouts release update and removal listeners');
  console.log('✓ capture verifies frame ownership at both ends and rejects stale navigation on timeout');
}

async function testCaptureActivatesBeforePageFinishesLoading() {
  const app = loadApp();
  app.settings.thumbnails.captureDelay = 8000;
  const loads = new Map();
  const events = [];
  const pageUrl = (id) => `https://site.example/${id}`;
  app.waitForTabComplete = (id, timeout, _url, { signal }) => {
    assert.strictEqual(timeout, 0, 'the deadline starts when the tab receives its capture turn');
    return new Promise((resolve) => {
      loads.set(id, resolve);
      signal.addEventListener('abort', () => resolve(false), { once: true });
    });
  };
  app.navigateCaptureTab = async (id) => { events.push(`navigate:${id}`); };
  app.activateTab = async (id) => {
    events.push(`activate:${id}`);
    if (id === 2) loads.get(id)(true);
  };
  app.getTabByIdSafe = async (id) => ({ url: pageUrl(id) });
  app.prepareTabForScreenshot = async (id, options) => {
    assert.strictEqual(options.resourceBudget, 8000);
    events.push(`ready:${id}`);
    return { painted: true };
  };
  app.captureWindowVisibleTab = async (_window, id) => {
    events.push(`capture:${id}`);
    return `frame:${id}`;
  };

  const jobs = [1, 2].map((id) => app.captureBookmarkInWindow(10, id, pageUrl(id)));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(events, ['navigate:1', 'navigate:2', 'activate:1']);
  loads.get(1)(true);
  assert.deepStrictEqual(await Promise.all(jobs), ['frame:1', 'frame:2']);
  assert.deepStrictEqual(events.slice(3), ['ready:1', 'capture:1', 'activate:2', 'ready:2', 'capture:2']);
  console.log('✓ parallel navigation activates each tab before waiting, then keeps it active through the frame');
}

async function testCaptureDelayStartsAfterLoadAndVisibility() {
  const app = loadApp();
  app.settings.thumbnails.captureAfterLoad = 80;
  app.settings.thumbnails.captureDelay = 12000;
  const events = [];
  const url = 'https://site.example/late-content';
  let loadedAt;
  let revealedAt;
  let finishLoad;
  app.waitForTabComplete = () => new Promise((resolve) => { finishLoad = resolve; });
  app.navigateCaptureTab = async () => { events.push('navigate'); };
  app.activateTab = async () => { events.push('activate'); };
  app.getTabByIdSafe = async () => ({ url });
  app.revealCaptureWindow = async () => {
    revealedAt = Date.now();
    events.push('reveal');
    return async () => { events.push('restore'); };
  };
  app.prepareTabForScreenshot = async (_id, options) => {
    if (options.visibilityOnly) return { visibility: 'hidden' };
    assert.strictEqual(options.resourceBudget, 12000);
    assert(Date.now() - Math.max(loadedAt, revealedAt) >= 70, 'delay starts after load and reveal');
    events.push('resources');
    return { painted: true };
  };
  app.captureWindowVisibleTab = async () => { events.push('frame'); return 'test frame'; };

  const capture = app.captureBookmarkInWindow(1, 2, url);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(events, ['navigate', 'activate']);
  loadedAt = Date.now();
  finishLoad(true);
  assert.strictEqual(await capture, 'test frame');
  assert.deepStrictEqual(events, ['navigate', 'activate', 'reveal', 'resources', 'frame', 'restore']);
  console.log('✓ the configured post-load delay precedes visible resource checks and frame capture');
}

async function testStopCancelsPostLoadDelay() {
  const listeners = new Set();
  const app = loadApp({ onRemoved: {
    addListener: (listener) => listeners.add(listener), removeListener: (listener) => listeners.delete(listener)
  } });
  app.settings.thumbnails.captureAfterLoad = 30000;
  const url = 'https://site.example/stop-delay';
  app.waitForTabComplete = async () => true;
  app.navigateCaptureTab = async () => {};
  app.getTabByIdSafe = async () => ({ url });
  app.prepareTabForScreenshot = () => { throw new Error('resource checks must be cancelled'); };

  const aborted = assert.rejects(app.captureBookmarkInWindow(1, 2, url, { foreground: true }), /截图队列已停止/);
  await new Promise((resolve) => setImmediate(resolve));
  await app.cleanupActiveCaptureSurfaces();
  await aborted;
  assert.strictEqual(listeners.size, 0);
  console.log('✓ stopping capture aborts its configured wait and releases the tab listener');
}

async function testStopCancelsResourceWait() {
  const app = loadApp({}, {}, { executeScript() {} });
  const controller = new AbortController();
  const pending = app.prepareTabForScreenshot(2, { resourceBudget: 20000, signal: controller.signal });
  controller.abort(new Error('test capture stopped'));
  await assert.rejects(pending, /test capture stopped/);
  console.log('✓ a screenshot can be stopped during a pending image and font wait');
}

async function testSingleRecaptureUsesScreenshotWithOgPreference() {
  const app = loadApp();
  app.settings.onboarding.posterConsentGranted = true;
  app.settings.thumbnails.generationMode = 'og-first';
  app.canUseScreenshotApi = () => true;
  const attempts = [];
  app.generateMetaPosters = async () => { attempts.push('cover'); };
  app.generateScreenshotPosters = async () => { attempts.push('screenshot'); };
  const bookmarks = [{ id: '1', url: 'https://site.example/' }];
  await app.generatePosters(bookmarks);
  await app.generatePosters(bookmarks, { forceScreenshot: true });
  assert.deepStrictEqual(attempts, ['cover', 'screenshot']);
  console.log('✓ the card camera uses the screenshot pipeline when covers are preferred');
}

async function testCaptureHonorsNavigationTimeout() {
  const app = loadApp();
  app.settings.thumbnails.captureTimeout = 1000;
  const url = 'https://site.example/slow-document';
  app.waitForTabComplete = (_tabId, _timeout, _url, { signal }) => new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve(false), { once: true });
  });
  app.navigateCaptureTab = async () => {};
  app.captureWindowVisibleTab = () => { throw new Error('frame must not be taken after navigation times out'); };
  let watchdog;
  try {
    const capture = app.captureBookmarkInWindow(1, 2, url, { foreground: true });
    await assert.rejects(Promise.race([capture, new Promise((_, reject) => {
      watchdog = setTimeout(() => reject(new Error('configured timeout did not fire')), 3000);
    })]), /Navigation timeout/);
  } finally {
    clearTimeout(watchdog);
  }
  console.log('✓ navigation uses the configured timeout before the screenshot phase');
}

async function testCaptureWindowFocusRestoration() {
  let focused = 1;
  let minimized = true;
  const changes = [];
  const app = loadApp({}, {
    getLastFocused: async () => ({ id: focused, focused: true }),
    update: async (id, options) => {
      changes.push([id, { ...options }]);
      if (options.state === 'normal') minimized = false;
      focused = id;
    }
  });
  app.getWindowByIdSafe = async (id) => ({ focused: focused === id, state: minimized ? 'minimized' : 'normal' });

  const restore = await app.revealCaptureWindow(2);
  await restore();
  assert.deepStrictEqual(changes, [[2, { focused: true, state: 'normal' }], [1, { focused: true }]]);
  const restoreAfterUserSwitch = await app.revealCaptureWindow(2);
  focused = 3;
  await restoreAfterUserSwitch();
  assert.strictEqual(focused, 3);
  assert.strictEqual(changes.length, 3);
  console.log('✓ a revealed capture window restores Chrome focus and respects a later user switch');
}

function testFallbackCountsAsSuccess() {
  const app = require('./helpers/app-source').appSource();
  assert(app.includes('recordPosterOutcome(succeeded)') && app.includes('succeeded = true'),
    'fallback posters no longer shrink the concurrency pool');
  console.log('✓ fallback posters no longer shrink the concurrency pool');
}

async function testDistinctPagesKeepTheirOwnPosters() {
  const app = loadApp();
  const { PosterStore, MemoryBackend } = require('../src/poster-store');
  app.posterStore = new PosterStore({ backend: new MemoryBackend() });
  const first = { id: '1', url: 'http://localhost:8001/#/alpha' };
  const second = { id: '2', url: 'http://localhost:8002/#/beta' };
  const otherRoute = { id: '3', url: 'http://localhost:8001/#/beta' };
  const old = { bookmarkId: '1', url: first.url, source: 'screenshot', imageKey: 'localhost/' };
  app.thumbnailCache = { '1': old, 'url:localhost/': old };
  assert.strictEqual(app.getThumbnailForBookmark(first), old);
  assert.strictEqual(app.getThumbnailForBookmark(second), null);
  assert.strictEqual(app.getThumbnailForBookmark(otherRoute), null);
  for (const item of [first, second, otherRoute]) {
    await app.savePosterRecord(item, { dataUrl: 'data:image/png;base64,AQID', source: 'screenshot' });
  }
  app.thumbnailCache = await app.posterStore.index();
  const keys = [first, second, otherRoute].map((item) => app.getThumbnailForBookmark(item).imageKey);
  assert.strictEqual(new Set(keys).size, 3);
  console.log('✓ poster identity survives reload and distinguishes ports and fragment routes');
}

async function testParkedWorkersExitWhenQueueDrains() {
  const app = loadApp();
  app.settings = {
    onboarding: { posterConsentGranted: true },
    thumbnails: { concurrent: 2, screenshotStrategy: 'quiet-window', fallbackToOg: false, askPermission: false }
  };
  app.ensureScreenshotPermissions = async () => true;
  app.flushThumbnailCacheSave = async () => {};
  app.scheduleViewportWork = () => {};
  app.renderSettingsSummaries = () => {};
  app.renderPosterTask = () => {};
  app.showToast = () => {};
  app.savePosterRecord = async () => ({ status: 'failed' });
  app.capturePosterWithRetry = async () => { throw new Error('simulated site failure'); };

  const bookmarks = [
    { id: '1', title: 'A', url: 'https://a.example' },
    { id: '2', title: 'B', url: 'https://b.example' },
    { id: '3', title: 'C', url: 'https://c.example' }
  ];
  await Promise.race([
    app.generateScreenshotPosters(bookmarks, { silent: true }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('parked worker hung the queue')), 2000))
  ]);
  assert.strictEqual(app.posterQueueRunning, false, 'queue settles even after adaptive backoff parks a worker');
  assert.strictEqual(app.posterStats.done, 3, 'all bookmarks are processed');
  console.log('✓ parked workers exit cleanly after adaptive backoff shrinks the pool');
}

async function testBusyOriginLeavesSlotsForOtherSites() {
  const app = loadApp();
  app.settings.onboarding.posterConsentGranted = true;
  app.settings.thumbnails.concurrent = 2;
  app.ensureScreenshotPermissions = async () => true;
  app.flushThumbnailCacheSave = async () => {};
  app.scheduleViewportWork = () => {};
  app.savePosterRecord = async () => {};

  const targets = [
    { id: '1', url: 'https://first.test/slow' },
    { id: '2', url: 'https://first.test/next' },
    { id: '3', url: 'https://second.test/' }
  ];
  let releaseFirst;
  let startOtherSite;
  const firstCapture = new Promise((resolve) => { releaseFirst = resolve; });
  const otherSite = new Promise((resolve) => { startOtherSite = resolve; });
  const started = [];
  app.capturePosterWithRetry = async (bookmark) => {
    started.push(bookmark.id);
    if (bookmark.id === '1') await firstCapture;
    if (bookmark.id === '3') startOtherSite();
    return { engine: 'window', dataUrl: 'data:image/png;base64,AQID' };
  };

  let timeout;
  const run = app.generateScreenshotPosters(targets, { silent: true });
  try {
    await Promise.race([otherSite, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('another origin could not use the free worker')), 1000);
    })]);
    assert.deepStrictEqual(started, ['1', '3']);
  } finally {
    clearTimeout(timeout);
    releaseFirst();
    await run;
  }
  assert.deepStrictEqual(started, ['1', '3', '2']);
  assert.strictEqual(app.posterStats.success, targets.length);
  console.log('✓ an occupied origin leaves free workers available to other sites');
}

async function testFallbackWritesPosterOnceWithImageBytes() {
  const { PosterStore, MemoryBackend } = require('../src/poster-store');
  const app = loadApp();
  const backend = new MemoryBackend();
  const store = new PosterStore({ backend });
  app.posterStore = store;
  app.viewportPosterIds = new Set(['1']);
  app.buildMetaPoster = async () => ({
    source: 'fallback-card',
    dataUrl: 'data:image/png;base64,AQIDBA=='
  });
  let puts = 0;
  const origPut = store.put.bind(store);
  store.put = async (...args) => { puts += 1; return origPut(...args); };

  const saved = await app.tryFallbackPoster({ id: '1', title: 'Site', url: 'https://site.example' }, new Error('capture failed'));
  assert.strictEqual(puts, 1, 'fallback writes to PosterStore exactly once');
  assert(saved.imageKey && saved.bytes > 0, 'fallback persists non-empty image bytes');
  assert(saved.screenshotFailedAt > 0, 'fallback preserves failure metadata for later repair');
  console.log('✓ fallback poster writes once and keeps image bytes intact');
}

testRepairUsesFreshTabAfterPoorCapture()
  .then(testOptionalPermissionsOnlyPromptFromUserAction)
  .then(testParkedWorkersExitWhenQueueDrains)
  .then(testBusyOriginLeavesSlotsForOtherSites)
  .then(testFallbackWritesPosterOnceWithImageBytes)
  .then(testFrameIdentityAndLoadTimeout)
  .then(testCaptureActivatesBeforePageFinishesLoading)
  .then(testCaptureDelayStartsAfterLoadAndVisibility)
  .then(testStopCancelsPostLoadDelay)
  .then(testStopCancelsResourceWait)
  .then(testCaptureHonorsNavigationTimeout)
  .then(testSingleRecaptureUsesScreenshotWithOgPreference)
  .then(testCaptureWindowFocusRestoration)
  .then(testDistinctPagesKeepTheirOwnPosters)
  .then(testFallbackCountsAsSuccess)
  .then(() => console.log('Screenshot recovery tests passed.'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
