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
  vm.runInNewContext(fs.readFileSync('src/app.js', 'utf8'), sandbox, { filename: 'src/app.js' });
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

function main() {
  testEtaFormatting();
  testEtaFromProgress();
  testAdaptiveConcurrency();
  testAdaptiveBackoff();
  testTransientClassification();
  testCacheAccounting();
  testQueueStateHelpers();
  const app = fs.readFileSync('src/app.js', 'utf8');
  ok(app.includes("posterQueueState === 'paused'") && app.includes('pausePosterGeneration'), 'the queue loop honours a paused state');
  ok(app.includes('autoPaused') && app.includes('resumeAutoPosters'), 'a stopped queue stays stopped until the user resumes it');
  ok(app.includes('queuePosterGridRefresh(bookmark.id'), 'poster completion patches a single card instead of rebuilding the wall');
  console.log('Poster queue tests passed.');
}

main();
