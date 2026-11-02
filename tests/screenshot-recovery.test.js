const fs = require('fs');
const assert = require('assert');
const vm = require('vm');

function loadApp() {
  const sandbox = {
    chrome: { runtime: {} },
    console,
    URL,
    Blob,
    structuredClone,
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
    BookmarkUtils: {}
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync('src/app.js', 'utf8'), sandbox, { filename: 'src/app.js' });
  return sandbox.window.App;
}

async function testRepairUsesFreshWindowAfterTransientFailures() {
  const app = loadApp();
  const calls = [];
  let currentTemp = null;
  let nextWindowId = 1;

  app.settings = { thumbnails: { captureDelay: 3200, captureTimeout: 30000 } };
  app.canUseDebuggerScreenshot = () => true;
  let sessionCount = 0;
  app.openDebuggerSession = async () => {
    calls.push('openSession');
    sessionCount += 1;
    return { kind: 'debugger', tabId: 900 + sessionCount, debuggee: { tabId: 900 + sessionCount }, attached: true };
  };
  app.closeDebuggerSession = async () => {
    calls.push('closeSession');
  };
  app.captureBookmarkByDebugger = async () => {
    calls.push('cdp');
    throw new Error('debugger busy');
  };
  app.captureBookmarkInWindow = async (windowId, tabId, url, overrides) => {
    calls.push(`window:${windowId}:${overrides.captureDelay || 3200}`);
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
  assert.strictEqual(result.engine, 'window');
  assert.deepStrictEqual(calls, ['openSession', 'cdp', 'closeSession', 'window:1:3200', 'discard:1', 'window:2:4800']);
  console.log('✓ failed screenshots retry CDP, then a compatibility window, then a fresh window');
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
  vm.runInNewContext(fs.readFileSync('src/app.js', 'utf8'), sandbox, { filename: 'src/app.js' });
  const permissionApp = sandbox.window.App;
  permissionApp.settings = { thumbnails: { askPermission: true, screenshotStrategy: 'debugger-cdp' } };

  assert.strictEqual(await permissionApp.ensureScreenshotPermissions({ userInitiated: false, strategy: 'debugger-cdp' }), false);
  assert.deepStrictEqual(calls.map((call) => call.method), ['contains']);
  assert.strictEqual(await permissionApp.ensureScreenshotPermissions({ userInitiated: true, strategy: 'debugger-cdp' }), true);
  assert.deepStrictEqual(calls.map((call) => call.method), ['contains', 'request']);
  assert.strictEqual(JSON.stringify(calls[1].query), JSON.stringify({ origins: ['http://*/*', 'https://*/*'], permissions: ['debugger'] }));
  console.log('✓ automatic screenshot work checks permissions, while user clicks request them directly');
}

testRepairUsesFreshWindowAfterTransientFailures()
  .then(testOptionalPermissionsOnlyPromptFromUserAction)
  .then(() => console.log('Screenshot recovery tests passed.'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
