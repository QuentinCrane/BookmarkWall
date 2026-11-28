const fs = require('fs');
const assert = require('assert');
const vm = require('vm');

function ok(condition, message) {
  assert.ok(condition, message);
  console.log(`✓ ${message}`);
}

function loadApp(extra = {}) {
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
      createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} } })
    },
    window: {},
    screen: { availWidth: 1440, availHeight: 900 },
    BookmarkUtils: require('../src/bookmark-utils.js'),
    ...extra
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(require('./helpers/app-source').appSource(), sandbox, { filename: 'src/app.js' });
  return { app: sandbox.window.App, sandbox };
}

function testEtaFormatting() {
  const { sandbox } = loadApp();
  ok(sandbox.formatEta(45000) === '剩约 45 秒', 'eta under a minute is shown in seconds');
  ok(sandbox.formatEta(125000) === '剩约 2 分 5 秒', 'eta is split into minutes and seconds');
  ok(sandbox.formatEta(3700000) === '剩约 1 小时 1 分', 'long eta switches to hours');
  ok(sandbox.formatEta(0) === '' && sandbox.formatEta(-5) === '', 'finished work has no eta');
}

function testEtaFromProgress() {
  const { app } = loadApp();
  app.posterStats = { done: 0, total: 40 };
  app.posterQueueStartedAt = Date.now() - 10000;
  ok(app.posterEtaText() === '', 'eta stays hidden before the first capture');
  app.posterStats.done = 10;
  const eta = app.posterEtaText();
  ok(/^剩约 /.test(eta), 'eta appears once progress exists');
  app.posterStats.done = 40;
  ok(app.posterEtaText() === '', 'eta disappears when the queue is done');
}

function testAdaptiveConcurrency() {
  const { app, sandbox } = loadApp();
  ok(app.adaptiveConcurrencyLimit(6) === 6, 'concurrency starts at the configured value on a normal machine');
  sandbox.navigator = { deviceMemory: 2 };
  ok(app.adaptiveConcurrencyLimit(6) === 2, 'low-memory machines start with two workers');
  sandbox.navigator = { deviceMemory: 1 };
  ok(app.adaptiveConcurrencyLimit(1) === 1, 'a single worker setting is never raised');
}

function testAdaptiveBackoff() {
  const { app } = loadApp();
  app.posterConcurrencyCap = 4;
  app.posterConcurrencyLimit = 4;
  app.posterConsecutiveFailures = 0;
  app.posterConsecutiveSuccesses = 0;
  app.recordPosterOutcome(false);
  ok(app.posterConcurrencyLimit === 4, 'one failure keeps the pool intact');
  app.recordPosterOutcome(false);
  ok(app.posterConcurrencyLimit === 3, 'two failures in a row shrink the pool');
  app.recordPosterOutcome(false);
  app.recordPosterOutcome(false);
  ok(app.posterConcurrencyLimit === 2, 'repeated failures keep shrinking the pool');
  for (let i = 0; i < 5; i += 1) app.recordPosterOutcome(true);
  ok(app.posterConcurrencyLimit === 3, 'a run of successes grows the pool back');
  for (let i = 0; i < 20; i += 1) app.recordPosterOutcome(true);
  ok(app.posterConcurrencyLimit === 4, 'the pool never grows past the configured cap');
  app.recordPosterOutcome(false);
  app.recordPosterOutcome(false);
  app.posterConcurrencyLimit = 1;
  app.recordPosterOutcome(false);
  app.recordPosterOutcome(false);
  ok(app.posterConcurrencyLimit === 1, 'the pool never drops below one worker');
}

function testTransientClassification() {
  const { sandbox } = loadApp();
  ok(sandbox.isTransientCaptureError(new Error('Navigation timeout of 30000 ms exceeded')), 'navigation timeouts are retried');
  ok(sandbox.isTransientCaptureError(new Error('net::ERR_CONNECTION_RESET')), 'network errors are retried');
  ok(!sandbox.isTransientCaptureError(new Error('截图内容过于空白或呈条状（white=98%）')), 'blank posters are not retried');
  ok(!sandbox.isTransientCaptureError(new Error('当前浏览器不支持 Debugger/CDP 截图')), 'unsupported browsers are not retried');
  ok(sandbox.safeOrigin('https://a.example.com/path?q=1') === 'https://a.example.com', 'origin is used for per-site locking');
  ok(sandbox.safeOrigin('not a url') === 'not a url', 'unparseable urls fall back to their text');
}

function testCacheAccounting() {
  const { app, sandbox } = loadApp();
  const jpeg = 'data:image/jpeg;base64,' + 'A'.repeat(4000);
  const cache = { __schemaVersion: 'test' };
  for (let i = 0; i < 5; i += 1) {
    const record = { bookmarkId: String(i), url: `https://example.com/${i}`, dataUrl: jpeg, generatedAt: 100 - i, source: 'screenshot' };
    cache[String(i)] = record;
    cache[`url:example.com/${i}`] = record;
  }
  const bytes = sandbox.thumbnailRecordBytes(cache['0'], app.thumbnailBytesCache);
  ok(bytes > 4000 && bytes < 4400, 'record size is derived from the payload length');
  ok(sandbox.thumbnailRecordBytes(cache['0'], app.thumbnailBytesCache) === bytes, 'repeated size lookups are cached per record');

  const stats = app.thumbnailCacheStats(cache);
  ok(stats.records === 5 && stats.entries === 10, 'cache stats count records and aliases separately');
  ok(stats.bytes >= bytes * 5, 'cache stats total the record payloads');

  const pruned = app.pruneThumbnailCacheEntries(cache);
  ok(pruned.removed === 0, 'a small cache is kept intact');
  ok(Object.keys(pruned.cache).length === 11, 'prune keeps every alias of a kept record');

  const started = Date.now();
  for (let i = 0; i < 200; i += 1) app.pruneThumbnailCacheEntries(cache);
  const elapsed = Date.now() - started;
  ok(elapsed < 400, `pruning 200 times stays cheap (${elapsed}ms)`);
}

function testQueueStateHelpers() {
  const { app } = loadApp();
  ok(app.posterQueueState === 'idle', 'the queue starts idle');
  app.posterQueueState = 'paused';
  ok(app.posterEtaText() === '' || /剩约/.test(app.posterEtaText()), 'eta is safe to read while paused');
}

function testSettingsSummariesOnlyReadVisiblePanel() {
  const { app, sandbox } = loadApp();
  const modalClasses = new Set();
  const elements = {
    '#settingsModal': { classList: { contains: (name) => modalClasses.has(name) } },
    '#captureLastResult': {},
    '#generateVisiblePostersBtn': {},
    '#failedPosterCount': {},
    '#repairFailedPostersBtn': {},
    '#thumbnailCacheSummary': {},
    '#pruneThumbnailCacheBtn': {}
  };
  sandbox.document.querySelector = (selector) => elements[selector] ?? null;
  const reads = [];
  app.getFailedPosterBookmarks = () => { reads.push('failed'); return [{}]; };
  app.thumbnailCacheStats = () => { reads.push('cache'); return { entries: 4, records: 2, bytes: 2048 }; };

  app.activeSettingsTab = 'thumbnail';
  app.renderSettingsSummaries();
  modalClasses.add('show');
  app.activeSettingsTab = 'appearance';
  app.renderSettingsSummaries();
  app.activeSettingsTab = 'ai';
  app.renderSettingsSummaries();
  assert.deepStrictEqual(reads, []);

  app.activeSettingsTab = 'thumbnail';
  app.renderSettingsSummaries();
  assert.strictEqual(elements['#failedPosterCount'].textContent, '1 个失败');
  app.activeSettingsTab = 'data';
  app.renderSettingsSummaries();
  assert.match(elements['#thumbnailCacheSummary'].textContent, /^2 项/);
  modalClasses.add('closing');
  app.renderSettingsSummaries();
  assert.deepStrictEqual(reads, ['failed', 'cache']);
  console.log('✓ settings read failed posters and cache totals only in their visible panels');
}

async function testStopSurvivesSettingsSave() {
  const { app, sandbox } = loadApp();
  sandbox.document.querySelector = () => ({
    checked: true,
    value: '4',
    style: {},
    textContent: '',
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {},
    addEventListener() {}
  });
  app.settings.thumbnails.autoGenerate = true;
  app.settings.thumbnails.autoPaused = true;
  app.posterQueueState = 'stopped';
  let wallRenders = 0;
  app.saveSettings = async () => {};
  app.render = () => { wallRenders += 1; };
  app.renderSettingsSummaries = () => {};
  app.syncToolbarSelects = () => {};
  app.showToast = () => {};

  await app.collectAndSaveSettings({ silent: true });
  ok(app.settings.thumbnails.autoPaused === true, 'saving unrelated settings keeps a stopped queue stopped');
  ok(app.posterQueueState === 'stopped', 'saving settings does not reset the stopped state');

  // Switching the auto-generate toggle OFF -> ON is still an explicit resume.
  app.settings.thumbnails.autoGenerate = false;
  const previousWallRenders = wallRenders;
  await app.collectAndSaveSettings({ silent: true });
  ok(app.settings.thumbnails.autoPaused === false && app.posterQueueState === 'idle',
    'turning auto generate back on explicitly resumes the queue');
  ok(wallRenders === previousWallRenders, 'saving queue-only settings preserves the existing bookmark wall');
}

async function main() {
  testEtaFormatting();
  testEtaFromProgress();
  testAdaptiveConcurrency();
  testAdaptiveBackoff();
  testTransientClassification();
  testCacheAccounting();
  testQueueStateHelpers();
  testSettingsSummariesOnlyReadVisiblePanel();
  const app = require('./helpers/app-source').appSource();
  ok(app.includes("posterQueueState === 'paused'") && app.includes('pausePosterGeneration'), 'the queue loop honours a paused state');
  ok(app.includes('autoPaused') && app.includes('resumeAutoPosters'), 'a stopped queue stays stopped until the user resumes it');
  ok(app.includes('queuePosterGridRefresh(bookmark.id'), 'poster completion patches a single card instead of rebuilding the wall');
  ok(!app.includes('if (this.settings.thumbnails.autoGenerate) this.settings.thumbnails.autoPaused = false;'),
    'settings save no longer unconditionally clears a stop');
  ok(/scheduleVisiblePosterGeneration\(\)[\s\S]{0,300}stopped/.test(app), 'automatic generation honours the stopped state');
  ok(app.includes('recordPosterOutcome(succeeded)') && app.includes('succeeded = true'),
    'OG fallback success counts as a successful outcome');
  ok(app.includes('isSafeBookmarkUrl') && app.includes('safeOpenUrl'), 'bookmark links only open http(s) URLs');
  await testStopSurvivesSettingsSave();
  console.log('Poster queue tests passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
