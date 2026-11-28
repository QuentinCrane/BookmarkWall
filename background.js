const APP_PAGE = 'index.html';

function runtimePageUrl() {
  return chrome.runtime.getURL(APP_PAGE);
}

function resolveChromeResult(resolve, value, fallback = null) {
  const err = chrome.runtime?.lastError;
  if (err) console.warn(err.message);
  resolve(err ? fallback : value);
}

function queryTabs(queryInfo) {
  return new Promise((resolve) => {
    chrome.tabs.query(queryInfo, (tabs) => resolveChromeResult(resolve, tabs || [], []));
  });
}

function updateTab(tabId, updateProperties) {
  return new Promise((resolve) => {
    if (tabId == null) { resolve(null); return; }
    chrome.tabs.update(tabId, updateProperties, (tab) => resolveChromeResult(resolve, tab || null));
  });
}

function focusWindow(windowId) {
  return new Promise((resolve) => {
    if (windowId == null || !chrome.windows?.update) { resolve(null); return; }
    chrome.windows.update(windowId, { focused: true }, (win) => resolveChromeResult(resolve, win || null));
  });
}

function createAppTab(url) {
  return new Promise((resolve) => {
    chrome.tabs.create({ url }, (tab) => resolveChromeResult(resolve, tab || null));
  });
}

// Look up our own extension page instead of querying every tab's URL.
// getContexts() only describes this extension's contexts and needs no access
// to unrelated browsing data. The tabs.query() path is a compatibility fallback.
async function findAppTab(url) {
  if (chrome.runtime.getContexts) {
    try {
      const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
      const found = contexts.find((context) => context.documentUrl?.startsWith(url));
      if (found?.tabId != null) return { id: found.tabId, windowId: found.windowId };
      return null;
    } catch (error) {
      console.warn('getContexts unavailable, falling back to tabs.query', error);
    }
  }
  const tabs = await queryTabs({});
  const existing = tabs.find((tab) => tab?.url?.startsWith(url));
  return existing ? { id: existing.id, windowId: existing.windowId } : null;
}

chrome.action.onClicked.addListener(() => {
  (async () => {
    const url = runtimePageUrl();
    const existing = await findAppTab(url);
    if (existing?.id != null) {
      await focusWindow(existing.windowId);
      await updateTab(existing.id, { active: true });
      return;
    }
    await createAppTab(url);
  })().catch((error) => console.warn('failed to open BookmarkWall', error));
});
