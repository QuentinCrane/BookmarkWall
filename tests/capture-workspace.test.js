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

async function testDebuggerSessionLifecycle() {
  const tabs = [];
  let attached = 0;
  let detached = 0;
  const chrome = {
    runtime: {},
    tabs: {
      create({ url }, cb) { const id = 500 + tabs.length; tabs.push(id); setTimeout(() => cb({ id }), 0); },
      remove(id, cb) { setTimeout(() => cb(), 0); }
    },
    debugger: {
      attach(debuggee, version, cb) { attached += 1; setTimeout(() => cb(), 0); },
      detach(debuggee, cb) { detached += 1; setTimeout(() => cb(), 0); },
      sendCommand(debuggee, method, params, cb) { setTimeout(() => cb({}), 0); }
    }
  };
  const app = loadApp(chrome);
  app.settings = { thumbnails: { captureWidth: 1365, captureHeight: 768, captureQuality: 82, captureDelay: 50, captureTimeout: 1000 } };
  const session = await app.openDebuggerSession();
  assert.strictEqual(session.kind, 'debugger', 'a debugger session is tagged for worker reuse');
  assert.strictEqual(tabs.length, 1, 'exactly one tab backs the worker session');
  assert.strictEqual(attached, 1, 'the debugger is attached once when the session opens');
  await app.closeDebuggerSession(session);
  assert.strictEqual(detached, 1, 'the debugger is detached on close');
  assert.strictEqual(tabs.length, 1, 'the backing tab is removed when the session closes');
  assert.strictEqual(app.isFatalDebuggerError(new Error('Target closed')), true, 'a closed target forces a fresh session');
  assert.strictEqual(app.isFatalDebuggerError(new Error('Debugger is not attached')), true, 'a detached debugger forces a fresh session');
  assert.strictEqual(app.isFatalDebuggerError(new Error('Navigation timeout of 30000 ms exceeded')), false, 'navigation timeouts are transient');
  assert.strictEqual(app.isFatalDebuggerError(new Error('net::ERR_CONNECTION_RESET')), false, 'network errors are transient');
  console.log('✓ debugger sessions open once and are tagged for worker reuse');
}

Promise.resolve()
  .then(testConcurrentTabsShareOneGroup)
  .then(testDebuggerWaitStopsWhenTabCloses)
  .then(testDebuggerSessionLifecycle)
  .then(() => console.log('Capture workspace tests passed.'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
