const fs = require('fs');
const assert = require('assert');
const html = fs.readFileSync('index.html', 'utf8');
const app = require('./helpers/app-source').appSource();
function ok(condition, message) { assert.ok(condition, message); console.log(`✓ ${message}`); }

ok(html.includes('v' + require('../manifest.json').version), 'the current extension version is visible');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
ok(new Set(ids).size === ids.length, 'all static DOM IDs are unique');
ok((html.match(/role="search"/g) || []).length === 1, 'the homepage exposes one search field');
ok(!ids.includes('sideSearchInput') && !ids.includes('scopeAll'), 'duplicate search and scope controls are removed');
const nav = html.slice(html.indexOf('<aside class="settings-nav"'), html.indexOf('<section class="settings-content"'));
ok((nav.match(/data-tab=/g) || []).length === 4 && nav.includes('data-tab="ai"'), 'settings navigation includes display, posters, AI and data');
ok(nav.includes('appearance') && nav.includes('thumbnail') && nav.includes('data'), 'the three settings destinations remain available');
const sidebar = html.slice(html.indexOf('<aside class="sidebar"'), html.indexOf('<main'));
ok(!sidebar.includes('data-view="duplicates"') && !sidebar.includes('data-view="ai-pending"'), 'cleanup and AI no longer occupy permanent sidebar entries');
ok(html.includes('id="organizeMenu"') && html.includes('id="displayMenu"'), 'occasional controls are grouped in native menus');
ok(!html.includes('aiStatusPill'), 'disabled AI does not expose a permanent status pill');
ok(html.includes('data-panel="ai"') && html.includes('data-open-settings="ai"'), 'AI configuration is reachable from its feature entry');
ok(!html.includes('onboardingConcurrent') && html.includes('onboardingAutoPosterConsent'), 'onboarding asks for consent without advanced screenshot controls');
ok(html.includes('max="8"') && app.includes('MAX_SCREENSHOT_CONCURRENCY = 8'), 'advanced concurrency is bounded to eight workers');
for (const id of ['onboardingExportHtml', 'exportBookmarksHtmlBtn', 'exportBookmarksJsonBtn', 'openBookmarkManagerBtn',
  'requireBackupBeforeOrganize', 'thumbnailCacheSummary', 'pruneThumbnailCacheBtn', 'includeApiKeyInSettingsExport',
  'captureTimeout', 'captureAfterLoad', 'captureDelay',
  'saveAndRunAiBtn', 'applyThreshold', 'sendMeta', 'sendBody', 'allowCreateFolder', 'allowRename',
  'posterTask', 'posterPauseBtn', 'posterStopBtn', 'searchClearBtn', 'undoLastBtn']) {
  ok(ids.includes(id), `${id} remains reachable`);
}
ok(!/\son(?:click|error|load)=/.test(html + app), 'extension CSP is respected without inline event handlers');
ok(html.includes('aria-modal="true"') && html.includes('aria-live="polite"'), 'dialogs and task status expose accessibility semantics');
ok(app.includes('trapModalFocus') && app.includes('restoreModalFocus'), 'modal focus handling survives the interface reduction');
ok(app.includes('ensureSafetyBackupBeforeOrganize') && app.includes('loadPersistedUndoStack'), 'backup and persisted undo safeguards remain wired');
ok(app.includes('settingsForExport') && app.includes('validateAiBaseUrl'), 'secret-redacted export and HTTPS endpoint validation remain wired');
const core = fs.readFileSync('src/app.js', 'utf8');
ok(!core.includes('function posterizeScreenshot') && !core.includes('async classifyBatch'), 'capture and AI execution are outside the initial app script');
ok(core.includes("posters: './features/posters.js?v=lean-1'") && core.includes("ai: './features/ai.js?v=lean-1'"), 'feature modules are loaded from local files on demand');
ok(!html.includes('src/features/'), 'optional execution modules are not eagerly included in HTML');
ok(fs.readFileSync('src/styles.css', 'utf8').length < 30000, 'the stylesheet no longer carries stacked historical redesigns');
console.log('UI configuration tests passed.');
