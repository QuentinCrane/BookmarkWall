const fs = require('fs');
const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const background = fs.readFileSync('background.js', 'utf8');
const appSource = fs.readFileSync('src/app.js', 'utf8');
const packageScript = fs.readFileSync('scripts/package-extension.ps1', 'utf8');
const privacy = fs.readFileSync('docs/PRIVACY.md', 'utf8');
const listing = fs.readFileSync('docs/STORE_LISTING.md', 'utf8');
function assert(condition, message) { if (!condition) { console.error(`✗ ${message}`); process.exit(1); } console.log(`✓ ${message}`); }

assert(manifest.manifest_version === 3, 'uses Manifest V3');
assert(manifest.version === pkg.version, 'manifest version matches package.json');
assert(manifest.minimum_chrome_version === '120', 'declares a compatible minimum Chrome version');
assert(!('offline_enabled' in manifest), 'does not ship the MV2-only offline_enabled key');

// Metadata localisation.
assert(manifest.default_locale === 'zh_CN' && manifest.name.startsWith('__MSG_') && manifest.description.startsWith('__MSG_'),
  'manifest metadata uses Chrome i18n message placeholders');
assert(fs.existsSync('_locales/zh_CN/messages.json') && fs.existsSync('_locales/en/messages.json'),
  'ships both default and English locale files');

// Minimal, justified permissions.
assert(manifest.permissions.includes('bookmarks'), 'declares bookmarks permission');
assert(manifest.permissions.includes('tabs') && manifest.permissions.includes('tabGroups') && manifest.permissions.includes('scripting'),
  'declares the permissions still used by capture and tab grouping');
assert(!manifest.permissions.includes('debugger') && !(manifest.optional_permissions || []).includes('debugger'),
  'never declares debugger (Chrome forbids it as an optional permission)');
assert(!manifest.permissions.includes('activeTab') && !manifest.permissions.includes('unlimitedStorage'),
  'unused activeTab and unlimitedStorage permissions are removed');
assert(!(manifest.host_permissions || []).some((p) => ['https://*/*', 'http://*/*', '<all_urls>'].includes(p)), 'does not request broad host access at install time');
assert(JSON.stringify(manifest.optional_host_permissions) === JSON.stringify(['<all_urls>']),
  'declares <all_urls> as optional: tabs.captureVisibleTab() rejects scheme wildcards such as https://*/*');

// Content security policy: only local code, no plain-HTTP data sources.
const csp = manifest.content_security_policy.extension_pages;
const directives = Object.fromEntries(csp.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
  const split = part.indexOf(' ');
  return [part.slice(0, split), part.slice(split + 1).trim().split(/\s+/)];
}));
assert(directives['script-src'].includes("'self'") && directives['object-src'].includes("'none'"),
  'CSP allows only packaged scripts and disables plugins');
assert(!directives['img-src'].includes('http:') && !directives['connect-src'].includes('http:'),
  'CSP never allows arbitrary plaintext HTTP sources');
assert(directives['connect-src'].some((token) => token.startsWith('http://localhost:')),
  'CSP still allows local HTTP debugging endpoints');

// Icons and packaged resources.
assert(fs.existsSync('assets/icon-source.png') && !packageScript.includes('"assets/icon-source.png"'),
  'keeps the current high-resolution icon source in the repository');
for (const size of ['16', '32', '128']) assert(fs.existsSync(manifest.icons[size]), `ships ${size}px extension icon`);
assert(packageScript.includes('"assets/icon128.png"') && appSource.includes('src="assets/icon128.png"') && packageScript.includes('"_locales"'),
  'package includes the first-run icon and both locale directories');
for (const preview of ['github', 'mdn']) {
  const path = `assets/onboarding/${preview}.webp`;
  assert(fs.existsSync(path) && packageScript.includes(`"${path}"`), `packages the ${preview} WebP preview`);
}
assert(fs.existsSync('docs/privacy.html'), 'ships a hostable privacy policy page');

// Service worker and runtime behaviour.
assert(background.includes('chrome.runtime.getContexts') && background.includes('chrome.tabs.query'),
  'action finds its own page via getContexts, with a tabs.query fallback');
assert(background.includes('chrome.tabs.update') && background.includes('resolveChromeResult') && background.includes('createAppTab'),
  'background action reuses an existing tab and handles callback errors');
assert(background.includes('.catch('), 'extension action has a top-level rejection guard');
assert(appSource.includes("this.settings.thumbnails.screenshotStrategy = 'quiet-window'") && appSource.includes("autoPauseReason === 'permission'"),
  'legacy debugger-cdp settings and stale permission stops are migrated on startup');
assert(!fs.readFileSync('src/features/posters.js', 'utf8').includes('chrome.debugger'),
  'the screenshot feature uses the window and tab capture APIs');
assert(!appSource.includes("query.permissions = ['debugger']"),
  'screenshot permission requests never include the non-optional debugger permission');
assert(!appSource.includes("const contains = await this.chromePermissionCall('contains', query);\n    if (contains) return true;"),
  'permission requests are not preceded by an await (user gesture preserved)');

// Store listing / privacy disclosures.
assert(privacy.includes('Limited Use requirements') && privacy.includes('www.google.com/s2/favicons') && privacy.includes('正文摘要'),
  'privacy policy discloses Limited Use, the favicon third party and optional page content');
assert(listing.includes('Remote code') && listing.includes('No, I am not using remote code') && listing.includes('Single purpose'),
  'store materials cover single purpose and the remote-code declaration');
assert(listing.includes('Permission justifications') && listing.includes('Privacy policy URL'),
  'store materials include per-permission reasons and a privacy policy URL field');

// Store image dimensions (PNG IHDR: width/height at bytes 16/20).
function pngSize(path) { const b = fs.readFileSync(path); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; }
for (const name of ['onboarding', 'dashboard', 'settings', 'ai', 'mobile']) {
  assert(pngSize(`docs/store/screenshot-${name}.png`) === '1280x800', `store screenshot ${name} is 1280x800`);
}
assert(pngSize('docs/store/promo-small.png') === '440x280', 'small promo tile is 440x280');
