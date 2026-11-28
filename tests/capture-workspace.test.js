const assert = require('assert');
const vm = require('vm');

function loadApp(chrome) {
  const sandbox = {
    chrome,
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
  vm.runInNewContext(require('./helpers/app-source').appSource(), sandbox, { filename: 'src/app.js' });
  return sandbox.window.App;
}

async function testConcurrentTabsShareOneGroup() {
  const tabs = new Map([1, 2, 3, 4].map((id) => [id, { id, windowId: 10, groupId: -1 }]));
  const groups = new Map();
  const groupCalls = [];
  let nextGroupId = 100;
  const chrome = {
    runtime: {},
    tabs: {
      get(id, callback) { setTimeout(() => callback(tabs.get(id)), 0); },
      group(options, callback) {
        groupCalls.push({ ...options, tabIds: [...options.tabIds] });
        setTimeout(() => {
          const groupId = options.groupId ?? nextGroupId++;
          groups.set(groupId, { id: groupId, windowId: 10 });
          options.tabIds.forEach((id) => { tabs.get(id).groupId = groupId; });
          callback(groupId);
        }, 2);
      }
    },
    windows: {
      get(id, callback) { setTimeout(() => callback({ id, type: 'normal' }), 0); }
    },
    tabGroups: {
      TAB_GROUP_ID_NONE: -1,
      get(id, callback) { setTimeout(() => callback(groups.get(id)), 0); },
      update(id, options, callback) {
        groups.set(id, { ...(groups.get(id) || { id, windowId: 10 }), ...options });
        setTimeout(() => callback(groups.get(id)), 0);
      }
    }
  };

  const app = loadApp(chrome);
  app.captureTabGroupsByWindow = new Map();
  app.captureTabGroupTasksByWindow = new Map();
  app.activeCaptureTabGroups = new Set();

  const ids = await Promise.all([1, 2, 3, 4].map((tabId) => app.ensureCaptureTabWorkspace(tabId)));

  assert.deepStrictEqual([...new Set(ids)], [100], 'all concurrent capture tabs use the same group');
  assert.strictEqual(groupCalls.filter((call) => call.groupId == null).length, 1, 'only one group is created');
  assert.strictEqual(groupCalls.find((call) => call.groupId == null).createProperties.windowId, 10, 'new tab group stays in the capture window instead of moving to the current window');
  assert.strictEqual(groupCalls.filter((call) => call.groupId === 100).length, 3, 'remaining tabs join the existing group');
  console.log('✓ concurrent screenshot tabs share one tab group');
}

function testCaptureWindowBoundsClampToSmallScreen() {
  const chrome = { runtime: {} };
  const app = loadApp(chrome);
  app.settings = { thumbnails: { captureWidth: 1920, captureHeight: 1080, posterAspect: 'landscape' } };
  // Default sandbox screen is 1440x900, smaller than 1920x1080.
  const bounds = app.captureWindowBounds();
  assert(bounds.width <= 1440 && bounds.height <= 900, 'capture window is clamped inside available screen space');
  assert(bounds.left >= 0 && bounds.top >= 0, 'capture window placement stays on-screen');
  assert(bounds.left + bounds.width <= 1440 && bounds.top + bounds.height <= 900, 'capture window never exceeds screen bounds');
  console.log('✓ capture window bounds clamp inside small or scaled displays');
}

function testCropPreservesPageHeader() {
  const chrome = { runtime: {} };
  const app = loadApp(chrome);
  const { fitAspectInside } = app.posterHelpers;
  const crop = fitAspectInside({ x: 0, y: 0, w: 1440, h: 900 }, 1440, 900, 16 / 9);
  assert.strictEqual(crop.y, 0, '16:9 crop anchors to the top edge so website headers are never sliced off');
  assert.strictEqual(crop.w, 1440);
  assert.strictEqual(crop.h, 810);
  console.log('✓ poster crop preserves top website headers');
}

async function testWorkerTabReleaseKeepsCaptureWindow() {
  const removed = [];
  const app = loadApp({
    runtime: {},
    tabs: { remove(id, callback) { removed.push(`tab:${id}`); callback(); } },
    windows: { remove(id, callback) { removed.push(`window:${id}`); callback(); } }
  });
  app.trackCaptureWindow(10);
  app.trackCaptureTab(1);
  app.trackCaptureTab(2);
  await app.releaseCaptureTemp({ windowId: 10, tabId: 1 });
  assert.deepStrictEqual(removed, ['tab:1']);
  assert(app.activeCaptureWindows.has(10) && app.activeCaptureTabs.has(2));
  await app.cleanupActiveCaptureSurfaces();
  assert.deepStrictEqual(removed, ['tab:1', 'window:10', 'tab:2']);
  assert.strictEqual(app.activeCaptureWindows.size + app.activeCaptureTabs.size, 0);
  console.log('✓ releasing one worker keeps the shared window and remaining tabs available');
}

Promise.resolve()
  .then(testConcurrentTabsShareOneGroup)
  .then(testCaptureWindowBoundsClampToSmallScreen)
  .then(testCropPreservesPageHeader)
  .then(testWorkerTabReleaseKeepsCaptureWindow)
  .then(() => console.log('Capture workspace tests passed.'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
