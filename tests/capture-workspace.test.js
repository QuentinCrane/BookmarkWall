const fs = require('fs');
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
  vm.runInNewContext(fs.readFileSync('src/app.js', 'utf8'), sandbox, { filename: 'src/app.js' });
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
  assert.strictEqual(groupCalls.filter((call) => call.groupId === 100).length, 3, 'remaining tabs join the existing group');
  console.log('✓ concurrent screenshot tabs share one tab group');
}

function chromeEvent() {
  const listeners = new Set();
  return {
    listeners,
    addListener(listener) { listeners.add(listener); },
    removeListener(listener) { listeners.delete(listener); },
    emit(...args) { [...listeners].forEach((listener) => listener(...args)); }
  };
}

async function testDebuggerWaitStopsWhenTabCloses() {
  const onEvent = chromeEvent();
  const onDetach = chromeEvent();
  const onRemoved = chromeEvent();
  const chrome = { runtime: {}, debugger: { onEvent, onDetach }, tabs: { onRemoved } };
  const app = loadApp(chrome);
  const started = Date.now();
  const waiting = app.waitForDebuggerPageReady(7, 1000);
  onRemoved.emit(7);
  await waiting;
  assert(Date.now() - started < 200, 'closed capture tabs should end the wait immediately');
  assert.strictEqual(onEvent.listeners.size, 0);
  assert.strictEqual(onDetach.listeners.size, 0);
  assert.strictEqual(onRemoved.listeners.size, 0);
  console.log('✓ debugger page wait exits when the capture tab closes');
}

Promise.resolve()
  .then(testConcurrentTabsShareOneGroup)
  .then(testDebuggerWaitStopsWhenTabCloses)
  .then(() => console.log('Capture workspace tests passed.'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
