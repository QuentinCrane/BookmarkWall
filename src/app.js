/* global BookmarkUtils, BookmarkWallBookmarks, BookmarkWallSettings, BookmarkWallPosters */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const APP_VERSION = '0.8.0';
// The first-run consent flow is compatible with the 0.7.10 release.
const INTRO_VERSION = '0.7.10';
const MAX_SCREENSHOT_CONCURRENCY = 8;
const STORAGE_KEY = 'bookmarkPosterWall.settings.v1';
const AI_KEY = 'bookmarkPosterWall.aiRecommendations.v1';
const THUMBNAIL_KEY = 'bookmarkPosterWall.thumbnailCache.v1';
const UNDO_KEY = 'bookmarkPosterWall.undoStack.v1';
const THUMBNAIL_SCHEMA_VERSION = 'poster-local-design-v7';
const APP_HISTORY_MARKER = 'bookmark-wall-nav-v1';
const SETTINGS_TABS = ['appearance', 'thumbnail', 'data', 'ai'];
const MANAGED_MODALS = { settings: '#settingsModal', onboarding: '#onboardingModal', help: '#helpModal' };
// Automatic jobs are limited to the viewport and one screen ahead.
const POSTER_SESSION_LIMIT = 24;
const POSTER_VISIBLE_LIMIT = 24;
const POSTER_RESIDENT_LIMIT = 48;
const INITIAL_CARD_RENDER_LIMIT = 72;
const CARD_RENDER_BATCH_SIZE = 60;
const SCREENSHOT_RETRY_WINDOW = 1000 * 60 * 60 * 24 * 2;
const UNDO_TTL_MS = 1000 * 60 * 60 * 24;
const UNDO_STACK_LIMIT = 3;
const THUMBNAIL_CACHE_ENTRY_LIMIT = 1600;
const THUMBNAIL_CACHE_BYTES_LIMIT = 24 * 1024 * 1024;
const CAPTURE_TAB_GROUP_TITLE = 'BookmarkWall 截图工作区';
const CAPTURE_TAB_GROUP_COLOR = 'cyan';
// Bumped when the capture pipeline changes. Failures recorded by an older
// pipeline are retried once instead of waiting out SCREENSHOT_RETRY_WINDOW.
const CAPTURE_ENGINE_VERSION = 'window-pool-v2';
const CAPTURE_SETUP_BACKOFF_MS = 60 * 1000;
const SCREENSHOT_HOST_PERMISSION = '<all_urls>';

const ProviderTemplates = {
  local: { name: '本地模拟', baseUrl: '', model: 'local-demo', type: 'local' },
  deepseek: { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', type: 'openai-compatible' },
  openai: { name: 'OpenAI 兼容', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', type: 'openai-compatible' },
  qwen: { name: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', type: 'openai-compatible' },
  openrouter: { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini', type: 'openai-compatible' },
  custom: { name: '自定义 API', baseUrl: '', model: '', type: 'openai-compatible' }
};

const I18N = {
  'zh-CN': {
    appName: '书签海报墙', search: '搜索书签、域名或文件夹', display: '显示', organize: '整理',
    allBookmarks: '全部书签', unfiled: '未分类书签', recent: '最近添加', duplicates: '重复书签', aiPending: 'AI 待确认',
    folders: '文件夹', settings: '设置', help: '帮助', sync: '同步书签',
    sortRecent: '最近添加', sortTitle: '标题', sortDomain: '域名', sortFolder: '文件夹', sortAi: 'AI 置信度',
    filter: '筛选', withAi: '有 AI 建议', noAi: '无 AI 建议', githubDomain: 'GitHub 域名',
    cardLarge: '卡片大小：大', cardMedium: '卡片大小：中', cardSmall: '卡片大小：小',
    landscape: '横向海报', portrait: '竖向海报', aiRun: 'AI 预整理', aiSetup: '开启 AI', aiDisabled: '未启用',
    aiReady: '{model} 已启用', bookmarkCount: '{count} 个书签', selectedCount: '已选择 {count} 项',
    realShot: '真实截图', realSample: '真实示例', ogCover: '网页封面', posterCover: '海报封面', siteIcon: '站点图标',
    screenshotFailed: '截图失败', posterFailed: '生成失败',
    unnamedBookmark: '未命名书签', uncategorized: '未分类', localPreview: '本地预览',
    aiSettingsToast: '启用并配置 AI 后，从整理菜单开始预整理', empty: '当前没有可处理的书签',
    captureScopeTitle: '选择截图范围', captureScopeLabel: '书签范围', captureScopeScreen: '当前屏幕',
    captureScopeFolder: '指定文件夹（含子文件夹）', captureScopeSelected: '已选书签', captureScopeList: '当前列表的全部结果',
    captureScopeChooseFolder: '请选择文件夹', captureScopeCount: '将为 {count} 个书签生成海报',
    captureScopeStart: '开始生成', captureScopeCancel: '取消', captureScopeChanged: '书签范围已更新，请确认后再开始',
    captureTimingTitle: '截图时机', captureLoadTimeout: '网页加载超时（秒）', captureAfterLoad: '加载后延时（秒）',
    captureResourceTimeout: '图片与字体等待上限（秒）',
    captureTimingHint: '网页加载完成后，先等设定的延时，再检查屏幕内的图片和字体。动态内容截得太早时，可以把加载后延时调到 2–3 秒再重拍。',
    helpTitle: '使用帮助', helpClose: '关闭帮助', helpPosters: '网页海报', helpBookmarks: '整理书签', helpBackups: '备份恢复',
    helpCaptureHeading: '选定本次截图范围',
    helpCaptureText: '点击「生成海报」，可选当前屏幕、指定文件夹、已选书签或当前列表。选文件夹会包含子文件夹，确认书签数量后再开始。',
    helpCaptureTimingHeading: '等网页内容加载后截图',
    helpCaptureTimingText: '在「网页海报」的「截图时机」里，可以分别调整网页加载超时、加载后延时，以及图片与字体等待上限。保存后，点击卡片上的相机按钮重拍。',
    helpAutoHeading: '控制自动生成',
    helpAutoText: '自动生成只处理当前屏幕和下一屏的缺失海报。想按自己的节奏截图，可在「网页海报」设置里关闭「按需自动生成」并保存。',
    helpRetryHeading: '截图停住或失败',
    helpRetryText: '进度条显示「授权并继续」时，点击并按浏览器提示重新授权。单张失败可点卡片上的相机按钮重拍，也可以在设置里补拍失败项。',
    helpPosterSettings: '打开网页海报设置',
    helpSearchHeading: '找到书签',
    helpSearchText: '搜索可匹配书签标题、域名和文件夹。按 / 聚焦搜索框，或先在侧栏选择一个文件夹来缩小范围。',
    helpOrganizeHeading: '批量移动、删除和撤销',
    helpOrganizeText: '在「整理」菜单选择「选择书签」，点选卡片后用底部操作栏移动或删除。可以点击工具栏的撤销按钮，或按 Ctrl / ⌘ + Z。',
    helpAiHeading: '使用 AI 整理建议',
    helpAiText: '在 AI 设置里启用并配置服务，然后从「整理」菜单打开「AI 预整理」。确认建议后才会修改浏览器书签。',
    helpAiSettings: '打开 AI 设置',
    helpExportHeading: '导出和恢复书签',
    helpExportText: '在「数据与备份」导出 HTML 或 JSON。恢复书签时，在浏览器书签管理器中选择「导入书签」，再选择导出的 HTML 文件。',
    helpCacheHeading: '管理海报缓存',
    helpCacheText: '截图保存在本机。「数据与备份」显示缓存大小，可保留最近缓存或清除海报。',
    helpExportSettingsHeading: '导出扩展设置',
    helpExportSettingsText: '可以另存显示偏好和 AI 配置。导出的设置默认移除 API Key。',
    helpBackupSettings: '打开数据与备份'
  },
  en: {
    appName: 'BookmarkWall', search: 'Search bookmarks, domains or folders', display: 'Display', organize: 'Organize',
    allBookmarks: 'All Bookmarks', unfiled: 'Unfiled', recent: 'Recently Added', duplicates: 'Duplicates', aiPending: 'AI Pending',
    folders: 'Folders', settings: 'Settings', help: 'Help', sync: 'Sync bookmarks',
    sortRecent: 'Recent', sortTitle: 'Title', sortDomain: 'Domain', sortFolder: 'Folder', sortAi: 'AI confidence',
    filter: 'Filter', withAi: 'With AI', noAi: 'No AI', githubDomain: 'GitHub domain',
    cardLarge: 'Card size: Large', cardMedium: 'Card size: Medium', cardSmall: 'Card size: Small',
    landscape: 'Landscape poster', portrait: 'Portrait poster', aiRun: 'AI Organize', aiSetup: 'Set up AI', aiDisabled: 'Off',
    aiReady: '{model} ready', bookmarkCount: '{count} bookmarks', selectedCount: '{count} selected',
    realShot: 'Screenshot', realSample: 'Real preview', ogCover: 'Page cover', posterCover: 'Poster cover', siteIcon: 'Site icon',
    screenshotFailed: 'Shot failed', posterFailed: 'Failed',
    unnamedBookmark: 'Untitled bookmark', uncategorized: 'Uncategorized', localPreview: 'Local preview',
    aiSettingsToast: 'Configure AI, then start from the Organize menu', empty: 'No bookmarks to process',
    captureScopeTitle: 'Choose capture scope', captureScopeLabel: 'Bookmarks to capture', captureScopeScreen: 'On screen',
    captureScopeFolder: 'Choose a folder (including subfolders)', captureScopeSelected: 'Selected bookmarks', captureScopeList: 'All results in the current list',
    captureScopeChooseFolder: 'Choose a folder', captureScopeCount: 'Generate posters for {count} bookmarks',
    captureScopeStart: 'Generate posters', captureScopeCancel: 'Cancel', captureScopeChanged: 'The bookmark scope changed. Review it before starting.',
    captureTimingTitle: 'Capture timing', captureLoadTimeout: 'Page load timeout (s)', captureAfterLoad: 'Delay after loading (s)',
    captureResourceTimeout: 'Image and font wait limit (s)',
    captureTimingHint: 'After the page finishes loading, the delay runs before visible images and fonts are checked. If dynamic content is missing, try a delay of 2–3 seconds and recapture.',
    helpTitle: 'Help', helpClose: 'Close help', helpPosters: 'Posters', helpBookmarks: 'Bookmarks', helpBackups: 'Backups',
    helpCaptureHeading: 'Choose what to capture',
    helpCaptureText: 'Choose Generate Posters, then select the current screen, a folder, selected bookmarks, or the full current list. Folders include their subfolders. Review the bookmark count before starting.',
    helpCaptureTimingHeading: 'Give page content more time to load',
    helpCaptureTimingText: 'Use Capture timing in Web Poster Settings to adjust the page load timeout, the delay after loading, and the wait for images and fonts. Save, then use the camera button on the card to recapture.',
    helpAutoHeading: 'Control automatic capture',
    helpAutoText: 'Automatic capture fills in missing posters on the current and next screen. For manual capture, turn off automatic generation in Web Poster Settings and save.',
    helpRetryHeading: 'Resume capture or retry a poster',
    helpRetryText: 'If the progress bar asks for permission to continue, follow the browser prompt. Use the camera button on a card to recapture it, or retry failed posters from settings.',
    helpPosterSettings: 'Open Web Poster Settings',
    helpSearchHeading: 'Find a bookmark',
    helpSearchText: 'Search by title, domain, or folder. Press / to focus search, or choose a folder in the sidebar to narrow the results.',
    helpOrganizeHeading: 'Move, delete, and undo',
    helpOrganizeText: 'Choose Select Bookmarks in the Organize menu, then select cards and use the bottom toolbar to move or delete them. To undo, use the toolbar button or press Ctrl / ⌘ + Z.',
    helpAiHeading: 'Review AI suggestions',
    helpAiText: 'Enable and configure the service in AI Settings, then choose AI Organize from the Organize menu. Confirm suggestions to apply them to your browser bookmarks.',
    helpAiSettings: 'Open AI Settings',
    helpExportHeading: 'Export and restore bookmarks',
    helpExportText: 'Export HTML or JSON from Data & Backups. To restore your bookmarks, open your browser bookmark manager, choose Import Bookmarks, and select the exported HTML file.',
    helpCacheHeading: 'Manage your poster cache',
    helpCacheText: 'Screenshots are stored on this device. Data & Backups shows the cache size and lets you keep recent posters or clear the cache.',
    helpExportSettingsHeading: 'Export extension settings',
    helpExportSettingsText: 'Save a separate copy of your display preferences and AI configuration. Settings exports omit the API key by default.',
    helpBackupSettings: 'Open Data & Backups'
  }
};

const DefaultSettings = {
  theme: 'light',
  language: 'zh-CN',
  cardSize: 'large',
  showFolderTag: true,
  showDate: false,
  remoteFavicons: false,
  sortBy: 'recent',
  thumbnails: {
    useReal: true,
    askPermission: true,
    autoGenerate: true,
    generationMode: 'screenshot-first',
    screenshotStrategy: 'quiet-window',
    backgroundLimit: 24,
    visibleLimit: 24,
    concurrent: 2,
    captureDelay: 1800,
    captureTimeout: 18000,
    captureAfterLoad: 0,
    captureWidth: 1440,
    captureHeight: 900,
    captureQuality: 82,
    posterAspect: 'landscape',
    cropMode: 'smart',
    whitePageEnhance: true,
    fallbackToOg: true
  },
  onboarding: { thumbnailIntroDone: false, introVersion: '', lastShownAt: 0, bookmarkBackupDone: false, posterConsentGranted: false },
  safety: { requireBackupBeforeOrganize: true, lastBookmarkExportAt: 0, lastBookmarkExportFormat: '' },
  ai: {
    enabled: false,
    provider: 'local',
    providerName: '本地模拟',
    baseUrl: '',
    apiKey: '',
    model: 'local-demo',
    batchSize: 30,
    minConfidence: 70,
    applyThreshold: 85,
    sendTitle: true,
    sendDomain: true,
    sendPath: true,
    sendFolder: true,
    sendFolderList: true,
    sendMeta: false,
    sendBody: false,
    allowCreateFolder: false,
    allowRename: false,
    allowDelete: false
  }
};

class StorageAdapter {
  static async get(key, fallback) {
    if (globalThis.chrome?.storage?.local) {
      const result = await chrome.storage.local.get(key);
      const value = result[key] ?? fallback;
      return key === THUMBNAIL_KEY ? decodeThumbnailCache(value) : value;
    }
    const raw = localStorage.getItem(key);
    const value = raw ? JSON.parse(raw) : fallback;
    return key === THUMBNAIL_KEY ? decodeThumbnailCache(value) : value;
  }
  static async set(key, value) {
    if (key === THUMBNAIL_KEY) value = encodeThumbnailCache(value);
    if (globalThis.chrome?.storage?.local) return chrome.storage.local.set({ [key]: value });
    localStorage.setItem(key, JSON.stringify(value));
  }
}

const App = {
  adapter: new BookmarkWallBookmarks.BookmarkAdapter(),
  tree: [],
  bookmarks: [],
  folders: [],
  folderMap: new Map(),
  settings: structuredClone(DefaultSettings),
  aiRecommendations: {},
  aiCurrentResultIds: new Set(),
  thumbnailCache: {},
  posterStore: null,
  posterMigrationRunning: true,
  viewportHydrationRunning: false,
  viewportHydrationQueued: false,
  viewportPosterIds: new Set(),
  captureScopeTargets: null,
  organizing: false,
  selectedIds: new Set(),
  collapsedFolderIds: new Set(),
  currentFolderId: 'all',
  query: '',
  sortBy: 'recent',
  filter: 'all',
  activeSettingsTab: 'appearance',
  historyReady: false,
  historySyncMuted: false,
  pendingViewTransition: false,
  undoStack: [],
  posterQueueRunning: false,
  posterAbort: false,
  posterQueueState: 'idle',
  posterQueueStartedAt: 0,
  posterConcurrencyCap: 2,
  posterConcurrencyLimit: 2,
  posterConsecutiveFailures: 0,
  posterConsecutiveSuccesses: 0,
  posterStats: { done: 0, total: 0, success: 0, failed: 0 },
  activeCaptureWindows: new Set(),
  activeCaptureTabs: new Set(),
  activeCaptureTabGroups: new Set(),
  captureTabGroupsByWindow: new Map(),
  captureTabGroupTasksByWindow: new Map(),
  captureHost: null,
  captureHostPromise: null,
  captureSlotChain: null,
  lastVisibleCaptureAt: 0,
  captureSetupFailedAt: 0,
  capturingBookmarkIds: new Set(),
  autoPosterStarted: false,
  bookmarksLoaded: false,
  firstRunLocked: false,
  modalCloseTimers: {},
  posterHudHideTimer: 0,
  posterRenderTimer: 0,
  pendingPosterCards: new Set(),
  thumbnailCacheDirty: false,
  thumbnailCacheSaveTimer: 0,
  thumbnailCacheSavePromise: null,
  // Record payload sizes are stable per object, and records are replaced (not
  // mutated) when a poster changes, so a WeakMap keeps accounting O(1).
  thumbnailBytesCache: new WeakMap(),
  bookmarkById: new Map(),
  duplicateBookmarkIds: new Set(),
  duplicateGroupCount: 0,
  unfiledBookmarkIds: new Set(),
  mainRenderTimer: 0,
  mainRenderFrame: 0,
  mainRenderToken: 0,
  mainRenderIdleHandle: 0,
  deferredProgressiveRender: null,
  viewTransitionTimer: 0,
  bookmarkRefreshTimer: 0,
  bookmarkRefreshRunning: false,
  bookmarkRefreshPending: false,
  cardElementById: new Map(),
  renderedBookmarkIds: [],
  selectionAnchorId: '',
  modalReturnFocus: new Map(),
  cardMotionTimers: new Map(),
  _motionCoordinator: null,

  // Created on first use so the file also loads in test harnesses without a DOM.
  get motion() {
    if (!this._motionCoordinator && typeof window !== 'undefined' && window?.BookmarkWallMotion?.MotionCoordinator) {
      this._motionCoordinator = new window.BookmarkWallMotion.MotionCoordinator(document, {
        viewportCards: (grid) => this.getViewportCards(grid)
      });
    }
    return this._motionCoordinator || null;
  },

  async init() {
    this.settings = deepMerge(structuredClone(DefaultSettings), await StorageAdapter.get(STORAGE_KEY, {}));
    // v0.7.10 saved "debugger-cdp" as the default. Chrome forbids "debugger"
    // as an optional permission, so migrate those saved settings to the
    // window-based capture strategy instead of leaving screenshots broken.
    if (this.settings.thumbnails?.screenshotStrategy === 'debugger-cdp') {
      this.settings.thumbnails.screenshotStrategy = 'quiet-window';
      // That build also parked the queue with a bogus "permission" error.
      // Clear it so automatic capture can resume once host access is granted.
      if (this.settings.thumbnails.autoPauseReason === 'permission') {
        this.settings.thumbnails.autoPaused = false;
        this.settings.thumbnails.autoPauseReason = '';
      }
      await this.saveSettings();
    }
    installStaticIcons();
    this.applyTheme();
    this.previewAutoDisabled = new URLSearchParams(location.search).has('noauto');
    this.settings.thumbnails.concurrent = clampConcurrency(this.settings.thumbnails.concurrent);
    if (this.settings.thumbnails.autoPaused === true) this.posterQueueState = 'stopped';
    this.sortBy = this.settings.sortBy || 'recent';
    // Demo bookmarks are recreated on reload, so their old undo entries are invalid.
    const [recommendations, undoStack] = await Promise.all([
      StorageAdapter.get(AI_KEY, {}),
      this.adapter.isChrome ? this.loadPersistedUndoStack() : [],
      this.initializePosterStore()
    ]);
    this.aiRecommendations = recommendations;
    this.undoStack = undoStack;
    this.bindEvents();
    this.posterMigrationPromise = this.migrateThumbnailCache();
    this.initAppHistory();
    this.adapter.onChanged(() => this.queueBookmarkRefresh());
    if (this.shouldGateInitialBookmarkRead()) {
      this.firstRunLocked = true;
      this.renderLockedState();
      setTimeout(() => this.maybeShowOnboarding(true), 180);
      return;
    }
    await this.ensureBookmarksLoaded();
    this.render();
    this.showToast(this.adapter.isChrome ? '已连接浏览器原生书签' : '当前为演示数据模式：加载为扩展后会读取真实书签');
    setTimeout(() => this.maybeShowOnboarding(), 450);
    if (this.hasPosterGenerationConsent()) {
      setTimeout(() => this.kickoffAutoPosters('initial'), 900);
    }
  },

  async loadBookmarks() {
    clearTimeout(this.bookmarkRefreshTimer);
    this.bookmarkRefreshTimer = 0;
    this.tree = await this.adapter.getTree();
    const flat = BookmarkUtils.flattenTree(this.tree);
    this.bookmarks = flat.bookmarks.map((bookmark) => ({
      ...bookmark,
      normalizedUrl: BookmarkUtils.normalizeUrl(bookmark.url),
      searchText: `${bookmark.title || ''} ${bookmark.url || ''} ${bookmark.domain || ''} ${bookmark.folderPath || ''}`.toLowerCase()
    }));
    this.recentBookmarkSource = null;
    this.recentBookmarks = [];
    this.folders = flat.folders.filter((f) => f.id !== '0');
    this.folderMap = new Map(this.folders.map((f) => [String(f.id), f]));
    this.rebuildBookmarkIndexes();
    this.pruneSelectionState();
    this.bookmarksLoaded = true;
    return this.tree;
  },

  queueBookmarkRefresh(delayMs = 180) {
    if (!this.bookmarksLoaded) return;
    clearTimeout(this.bookmarkRefreshTimer);
    this.bookmarkRefreshTimer = setTimeout(() => this.flushBookmarkRefresh(), Math.max(20, delayMs));
  },

  async flushBookmarkRefresh() {
    this.bookmarkRefreshTimer = 0;
    if (this.bookmarkRefreshRunning) {
      this.bookmarkRefreshPending = true;
      return;
    }
    this.bookmarkRefreshRunning = true;
    try {
      await this.loadBookmarks();
      this.render();
    } catch (error) {
      console.warn('unable to refresh changed bookmarks', error);
    } finally {
      this.bookmarkRefreshRunning = false;
      if (this.bookmarkRefreshPending) {
        this.bookmarkRefreshPending = false;
        this.queueBookmarkRefresh(40);
      }
    }
  },

  rebuildBookmarkIndexes() {
    this.bookmarkById = new Map(this.bookmarks.map((b) => [String(b.id), b]));
    const duplicateGroups = BookmarkUtils.detectDuplicates(this.bookmarks, (bookmark) => bookmark.normalizedUrl ?? BookmarkUtils.normalizeUrl(bookmark.url));
    this.duplicateBookmarkIds = new Set(duplicateGroups.flat().map((b) => String(b.id)));
    this.duplicateGroupCount = duplicateGroups.length;
    const rootFolderIds = new Set((this.tree[0]?.children || []).filter((node) => !node.url).map((node) => String(node.id)));
    this.unfiledBookmarkIds = new Set(this.bookmarks.filter((b) => rootFolderIds.has(String(b.parentId))).map((b) => String(b.id)));
  },

  pruneSelectionState() {
    this.selectedIds = new Set([...this.selectedIds].filter((id) => this.bookmarkById.has(String(id))));
    if (this.selectionAnchorId && !this.bookmarkById.has(String(this.selectionAnchorId))) this.selectionAnchorId = '';
  },

  shouldGateInitialBookmarkRead() {
    return !(this.settings.onboarding?.thumbnailIntroDone && this.settings.onboarding?.introVersion === INTRO_VERSION);
  },

  async ensureBookmarksLoaded() {
    if (this.bookmarksLoaded) return;
    await this.loadBookmarks();
  },

  renderLockedState() {
    installStaticIcons();
    this.applyLanguage();
    $('#sidebarTotal').textContent = '0';
    $('#duplicateCount').textContent = '0';
    $('#unfiledCount').textContent = '0';
    $('#recentCount').textContent = '0';
    $('#aiPendingCount').textContent = '0';
    $('#folderTree').innerHTML = '<div class="folder-locked">确认引导后读取浏览器书签</div>';
    $('#currentTitle').textContent = '欢迎使用书签海报墙';
    $('#currentSub').textContent = '阅读说明后再读取书签';
    $('#grid').className = `poster-grid ${this.settings.cardSize || 'large'} first-run-grid`;
    $('#grid').innerHTML = `<div class="first-run-state">
      <img class="first-run-icon app-icon" src="assets/icon128.png" alt="" decoding="async" />
      <h3>先确认，再读取书签</h3>
      <p>首次打开时插件不会扫描书签、生成截图或执行整理。请先阅读引导，了解会读取哪些信息、为什么需要截图，以及如何先导出完整备份。</p>
      <div class="first-run-actions">
        <button id="firstRunOpenGuide" class="primary">${iconSvg('info')} 查看新手引导</button>
        <button id="firstRunExportHtml" class="ghost">${iconSvg('download')} 先导出 HTML 备份</button>
      </div>
    </div>`;
    $('#firstRunOpenGuide')?.addEventListener('click', () => this.maybeShowOnboarding(true));
    $('#firstRunExportHtml')?.addEventListener('click', () => this.exportAllBookmarks('html', { source: 'first-run-locked' }));
    this.renderBulkBar();
    this.renderAiVisibility();
    installStaticIcons();
  },

  async initializePosterStore() {
    try {
      this.posterStore = new BookmarkWallPosters.PosterStore();
      this.thumbnailCache = await this.posterStore.index();
    } catch (error) {
      console.warn('poster database unavailable; keeping legacy storage', error);
      this.posterStore = null;
      this.thumbnailCache = await StorageAdapter.get(THUMBNAIL_KEY, {});
    }
  },

  async migrateThumbnailCache() {
    try {
      if (!this.posterStore || await this.posterStore.migrated()) return;
      const legacy = await StorageAdapter.get(THUMBNAIL_KEY, {});
      this.thumbnailCache = await this.posterStore.migrate(legacy, (record) => record.url);
      // Only remove the legacy copy after every image and the migration marker commit.
      if (globalThis.chrome?.storage?.local?.remove) await chrome.storage.local.remove(THUMBNAIL_KEY);
      else if (!globalThis.chrome?.storage?.local) localStorage.removeItem(THUMBNAIL_KEY);
      if (this.bookmarksLoaded) this.renderMain();
    } catch (error) {
      console.warn('legacy poster migration will retry on the next launch', error);
      // A partial migration retains its original source and remains readable.
      const legacy = await StorageAdapter.get(THUMBNAIL_KEY, {}).catch(() => ({}));
      this.thumbnailCache = { ...legacy, ...this.thumbnailCache };
      if (this.bookmarksLoaded) this.renderMain();
    } finally {
      this.posterMigrationRunning = false;
      this.scheduleViewportWork();
    }
  },


  bindEvents() {
    const toggleSidebar = (open) => {
      $('.app-shell').classList.toggle('sidebar-open', open);
      $('#sidebarToggle').setAttribute('aria-expanded', String(open));
    };
    $('#sidebarToggle').addEventListener('click', () => toggleSidebar($('#sidebarToggle').getAttribute('aria-expanded') !== 'true'));
    $('#sidebarScrim').addEventListener('click', () => toggleSidebar(false));
    $('#searchInput').addEventListener('input', (event) => this.updateSearchQuery(event.target.value));
    $('#searchClearBtn').addEventListener('click', () => this.clearSearch());
    $$('.smart-item').forEach((button) => button.addEventListener('click', () => {
      this.closeToolbarMenus(); toggleSidebar(false); this.switchView(button.dataset.view);
    }));
    $$('[data-open-settings]').forEach((button) => button.addEventListener('click', () => {
      this.closeToolbarMenus();
      if (button.closest('#helpModal')) this.closeModal('#helpModal', { immediate: true });
      this.openSettings({ tab: button.dataset.openSettings });
    }));
    $('#newFolderBtn').addEventListener('click', () => {
      if (!this.bookmarksLoaded && this.shouldGateInitialBookmarkRead()) { this.maybeShowOnboarding(true); return; }
      this.openMoveModal([]);
    });
    $('#sortSelect').addEventListener('change', (event) => this.runLayoutMotion('sort', () => {
      this.sortBy = event.target.value; this.settings.sortBy = event.target.value; this.saveSettings();
    }));
    $('#filterSelect').addEventListener('change', (event) => {
      this.closeToolbarMenus(); this.runLayoutMotion('filter', () => { this.filter = event.target.value; });
    });
    $('#sizeSelect').addEventListener('change', (event) => this.runLayoutMotion('size', () => {
      this.settings.cardSize = event.target.value; this.saveSettings(); this.syncToolbarSelects();
    }));
    $('#posterAspectSelect').addEventListener('change', (event) => this.runLayoutMotion('aspect', () => {
      this.settings.thumbnails.posterAspect = event.target.value; this.saveSettings(); this.syncToolbarSelects();
    }));
    $('#themeSelect')?.addEventListener('change', (event) => {
      this.settings.theme = event.target.value; this.applyTheme(); this.saveSettings(); this.syncToolbarSelects();
    });
    $('#quickCaptureBtn')?.addEventListener('click', () => this.handleQuickCaptureAction());
    $('#captureScopeSelect').addEventListener('change', () => this.renderCaptureScope());
    $('#captureScopeFolder').addEventListener('change', () => this.renderCaptureScope());
    $('#confirmCaptureScope').addEventListener('click', () => this.confirmCaptureScope());
    $('#cancelCaptureScope').addEventListener('click', () => this.closeModal('#captureScopeModal'));
    $('#settingsBtn').addEventListener('click', () => this.openSettings({ tab: 'appearance' }));
    $('#helpBtn').addEventListener('click', () => {
      if ($('#sidebarToggle').getAttribute('aria-expanded') === 'true') {
        toggleSidebar(false);
        $('#sidebarToggle').focus();
      }
      this.openHelp();
    });
    this.bindHelpEvents();
    $('#closeSettings').addEventListener('click', () => this.closeSettings());
    for (const [button, modal] of [['closeMoveModal', 'moveModal'], ['closeEditModal', 'editModal'], ['closeAiModal', 'aiModal'], ['closeCaptureScope', 'captureScopeModal']]) {
      document.getElementById(button).addEventListener('click', () => this.closeModal('#' + modal));
    }
    $('#closeOnboardingX').addEventListener('click', () => this.closeOnboarding(false));
    $('#onboardingLater').addEventListener('click', () => this.finishOnboardingFlow());
    $('#onboardingExportHtml').addEventListener('click', () => this.exportAllBookmarks('html', { source: 'onboarding' }));
    $('#onboardingGenerate').addEventListener('click', async () => {
      if (!$('#onboardingAutoPosterConsent').checked) { this.showToast('请先勾选允许生成网页海报'); return; }
      const granted = await this.requestScreenshotPermissionsFromUser();
      if (!granted) { this.showToast('尚未获得截图权限，可以先浏览书签'); return; }
      await this.grantPosterGenerationConsent();
      await this.finishOnboardingFlow({ generate: true, permissionsReady: true });
    });
    $('#aiBtn').addEventListener('click', () => { this.closeToolbarMenus(); this.openAiConfirm('visible'); });
    $('#bulkAiBtn').addEventListener('click', () => this.openAiConfirm('selected'));
    $('#manageSelectionBtn').addEventListener('click', () => {
      this.closeToolbarMenus(); this.organizing = !this.organizing;
      if (!this.organizing) this.clearSelection();
      this.renderBulkBar();
    });
    $('#bulkMoveBtn').addEventListener('click', () => this.openMoveModal([...this.selectedIds]));
    $('#bulkDeleteBtn').addEventListener('click', () => this.deleteSelected());
    $('#bulkRefreshBtn').addEventListener('click', () => {
      const targets = [...this.selectedIds].map((id) => this.bookmarkById.get(String(id))).filter(Boolean);
      this.generatePosters(targets, { silent: false, userInitiated: true });
    });
    $('#generateFolderPostersBtn').addEventListener('click', () => {
      this.closeToolbarMenus();
      $('#organizeMenu > summary')?.focus();
      this.openCaptureScope();
    });
    $('#cancelSelectionBtn').addEventListener('click', () => { this.organizing = false; this.clearSelection(); });
    $('#undoBtn').addEventListener('click', () => this.undo());
    $('#undoLastBtn').addEventListener('click', () => this.undo());
    $('#editSaveBtn').addEventListener('click', () => this.saveEdit());
    $('#editDeleteBtn').addEventListener('click', () => this.deleteFromEdit());
    $('#folderSearch').addEventListener('input', () => this.renderMoveList());
    $('#moveCreateBtn').addEventListener('click', () => this.createFolderAndMove());
    $('#refreshBtn').addEventListener('click', async () => {
      this.closeToolbarMenus();
      if (!this.bookmarksLoaded && this.shouldGateInitialBookmarkRead()) { await this.maybeShowOnboarding(true); return; }
      await this.loadBookmarks(); this.render(); this.showToast('已同步最新书签');
    });
    $('#posterPauseBtn').addEventListener('click', () => {
      if (this.posterQueueState === 'stopped') this.resumeAutoPosters();
      else if (this.posterQueueState === 'paused') this.resumePosterGeneration();
      else this.pausePosterGeneration();
      this.renderPosterTask();
    });
    $('#posterStopBtn').addEventListener('click', () => this.stopPosterGeneration());
    $$('.toolbar-menu').forEach((menu) => menu.addEventListener('toggle', () => {
      if (menu.open) this.closeToolbarMenus(menu);
    }));
    document.addEventListener('click', (event) => {
      if (!event.target.closest('.toolbar-menu')) this.closeToolbarMenus();
    });
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') { this.closeToolbarMenus(); toggleSidebar(false); } });
    $('#grid').addEventListener('scroll', () => this.scheduleViewportWork(), { passive: true });
    window.addEventListener('resize', () => this.scheduleViewportWork(), { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      const deferred = this.deferredProgressiveRender;
      if (deferred) {
        this.deferredProgressiveRender = null;
        this.scheduleProgressiveCardRender(deferred.list, deferred.startIndex, deferred.token);
      }
      this.scheduleViewportWork();
    });
    this.bindModalBackdropClose(); this.bindGridEvents();
    this.bindGlobalKeyboardShortcuts(); this.bindCaptureSurfaceCleanupEvents();
  },

  closeToolbarMenus(except = null) {
    $$('.toolbar-menu[open]').forEach((menu) => { if (menu !== except) menu.open = false; });
  },

  bindHelpEvents() {
    const topicList = $('#helpTopics');
    const tabs = $$('[role="tab"]', topicList);
    const actions = $$('[data-help-panel]', $('#helpModal'));
    const select = (tab) => {
      if (tab.getAttribute('aria-selected') === 'true') return;
      for (const topic of tabs) {
        const active = topic === tab;
        topic.setAttribute('aria-selected', String(active));
        topic.tabIndex = active ? 0 : -1;
        topic.toggleAttribute('data-initial-focus', active);
        document.getElementById(topic.getAttribute('aria-controls')).hidden = !active;
      }
      for (const action of actions) action.hidden = action.dataset.helpPanel !== tab.getAttribute('aria-controls');
      $('#helpContent').scrollTop = 0;
    };
    tabs.forEach((tab) => tab.addEventListener('click', () => select(tab)));
    topicList.addEventListener('keydown', (event) => {
      const current = tabs.indexOf(event.target);
      if (current < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
      let next;
      switch (event.key) {
        case 'ArrowRight': next = (current + 1) % tabs.length; break;
        case 'ArrowLeft': next = (current - 1 + tabs.length) % tabs.length; break;
        case 'Home': next = 0; break;
        case 'End': next = tabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      select(tabs[next]);
      tabs[next].focus();
    });
    $('#closeHelp').addEventListener('click', () => this.closeHelp());
  },

  openHelp() {
    this.closeToolbarMenus();
    const alreadyOpen = this.currentManagedModal() === 'help';
    this.openModal('#helpModal');
    this.syncAppHistory({ modal: 'help' }, { replace: alreadyOpen });
  },

  closeHelp() {
    this.closeModal('#helpModal');
    this.syncAppHistory({ modal: null }, { replace: true });
  },

  scheduleViewportWork() {
    clearTimeout(this.viewportWorkTimer);
    this.viewportWorkTimer = setTimeout(() => {
      this.hydrateViewportPosters().catch((error) => console.warn('poster read failed', error));
      this.scheduleVisiblePosterGeneration();
    }, 100);
  },

  getViewportCards(grid, includeNextScreen = false) {
    if (!grid?.children?.length || document.hidden) return [];
    const bounds = grid.getBoundingClientRect();
    if (!bounds.height) return [];
    const bottom = bounds.bottom + (includeNextScreen ? bounds.height : 0);
    const cards = grid.children;
    // Row offsets are ordered even when a card moves slightly on hover.
    const padding = 8;
    const visibleTop = grid.scrollTop - padding;
    const visibleBottom = grid.scrollTop + bottom - bounds.top + padding;
    let first = 0;
    let end = cards.length;
    while (first < end) {
      const middle = (first + end) >>> 1;
      if (cards[middle].offsetTop < visibleTop) first = middle + 1;
      else end = middle;
    }
    // The row starting just above the viewport may still be partially visible.
    if (first > 0) {
      const rowTop = cards[first - 1].offsetTop;
      while (first > 0 && cards[first - 1].offsetTop === rowTop) first -= 1;
    }
    const visible = [];
    for (let i = first; i < cards.length; i += 1) {
      const card = cards[i];
      if (card.offsetTop >= visibleBottom) break;
      if (!card.matches('.poster-card')) continue;
      const rect = card.getBoundingClientRect();
      if (rect.bottom > bounds.top && rect.top < bottom) visible.push(card);
    }
    return visible;
  },

  getViewportBookmarks({ includeNextScreen = true } = {}) {
    if (document.hidden) return [];
    const candidates = this.getViewportCards($('#grid'), includeNextScreen)
      .map((card) => this.bookmarkById.get(card.dataset.id)).filter(Boolean);
    if (includeNextScreen) this.viewportPosterIds = new Set(candidates.map((bookmark) => String(bookmark.id)));
    return candidates;
  },

  async hydrateViewportPosters() {
    const store = this.posterStore;
    if (!store || document.hidden || this.settings.thumbnails?.useReal === false) return;
    if (this.viewportHydrationRunning) {
      this.viewportHydrationQueued = true;
      return;
    }
    this.viewportHydrationRunning = true;
    try {
      do {
        this.viewportHydrationQueued = false;
        const keep = new Set();
        const missing = new Map();
        for (const bookmark of this.getViewportBookmarks()) {
          const record = this.getThumbnailForBookmark(bookmark);
          if (!record?.imageKey) continue;
          keep.add(record.imageKey);
          if (record.imageUrl) continue;
          if (!missing.has(record.imageKey)) missing.set(record.imageKey, []);
          missing.get(record.imageKey).push({ id: String(bookmark.id), record });
        }
        const reads = await Promise.allSettled(Array.from(missing, async ([key, cards]) => ({ cards, url: await store.image(key) })));
        if (this.posterStore !== store) return;
        const showImages = !document.hidden && this.settings.thumbnails?.useReal !== false;
        // Scrolling during a disk read supersedes the old viewport's updates.
        if (this.viewportHydrationQueued && showImages) {
          this.releaseOffscreenPosterImages(store, keep);
          continue;
        }
        for (const read of reads) {
          if (read.status === 'rejected') { console.warn('poster read failed', read.reason); continue; }
          if (!showImages || !read.value.url) continue;
          for (const { id, record } of read.value.cards) {
            if (this.getThumbnailForBookmark(this.bookmarkById.get(id)) !== record) continue;
            record.imageUrl = read.value.url;
            this.patchCard(id);
          }
        }
        this.releaseOffscreenPosterImages(store, showImages ? keep : new Set());
        return;
      } while (this.viewportHydrationQueued);
    } finally {
      this.viewportHydrationRunning = false;
      this.viewportHydrationQueued = false;
    }
  },

  releaseOffscreenPosterImages(store, keep) {
    const released = new Set(store.releaseExcept(keep, POSTER_RESIDENT_LIMIT));
    if (!released.size) return;
    for (const key of released) {
      const record = this.thumbnailCache[`url:${key}`];
      if (record?.imageKey === key && record.imageUrl?.startsWith('blob:')) delete record.imageUrl;
    }
    this.patchCardsForPosterKeys(released);
  },

  patchCardsForPosterKeys(keys) {
    if (!keys.size) return;
    // An img can keep decoded bytes even after its URL is revoked.
    for (const card of $$('#grid [data-poster-key]')) {
      if (keys.has(card.dataset.posterKey)) this.patchCard(card.dataset.id);
    }
  },

  bindCaptureSurfaceCleanupEvents() {
    if (this.captureSurfaceCleanupBound) return;
    this.captureSurfaceCleanupBound = true;
    const cleanup = () => {
      if (!this.activeCaptureTabs.size && !this.activeCaptureWindows.size && !this.posterQueueRunning) return;
      this.posterAbort = true;
      this.cleanupActiveCaptureSurfaces({ fireAndForget: true });
    };
    window.addEventListener('pagehide', cleanup);
    window.addEventListener('beforeunload', cleanup);
  },

  queueMainRender(delayMs = 0) {
    clearTimeout(this.mainRenderTimer);
    if (this.mainRenderFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.mainRenderFrame);
    this.mainRenderTimer = 0;
    this.mainRenderFrame = 0;
    const run = () => {
      this.mainRenderTimer = 0;
      this.mainRenderFrame = 0;
      this.renderMain();
    };
    if (delayMs > 0) {
      this.mainRenderTimer = setTimeout(run, delayMs);
      return;
    }
    if (typeof requestAnimationFrame === 'function') this.mainRenderFrame = requestAnimationFrame(run);
    else this.mainRenderTimer = setTimeout(run, 0);
  },

  // Runs a state change plus its grid re-render inside one view transition.
  // Falls back to a plain synchronous update when the browser cannot animate.
  visibleBookmarkIdSet() {
    return new Set(this.getVisibleBookmarks().map((bookmark) => String(bookmark.id)));
  },

  runLayoutMotion(cause, mutate) {
    // State first: the motion layer needs to know which cards will survive the
    // rebuild before it takes the old snapshot. Nothing paints until renderMain.
    mutate();
    const motion = this.motion;
    const grid = $('#grid');
    if (!motion || !grid || !motion.canAnimate()) {
      this.renderMain();
      return null;
    }
    return motion.run({
      grid,
      cause,
      survivingIds: this.visibleBookmarkIdSet(),
      update: () => this.renderMain()
    });
  },

  updateSearchQuery(value) {
    const normalized = String(value ?? '').trim();
    const changed = this.query !== normalized;
    this.query = normalized;
    const input = $('#searchInput');
    if (input && (!normalized || input.value.trim() !== normalized)) input.value = normalized;
    this.syncSearchControls();
    if (changed) this.queueMainRender(80);
  },

  syncSearchControls() {
    $('#searchClearBtn')?.toggleAttribute('hidden', !this.query);
  },

  clearSearch() {
    this.query = '';
    const input = $('#searchInput');
    if (input) input.value = '';
    this.syncSearchControls();
    this.queueMainRender();
    input?.focus?.();
  },

  bindGridEvents() {
    const grid = $('#grid');
    if (!grid || grid.dataset.gridEventsBound === '1') return;
    grid.dataset.gridEventsBound = '1';
    grid.addEventListener('error', (event) => {
      const img = event.target?.closest?.('img[data-remote-favicon]');
      if (!img || !grid.contains(img)) return;
      const bookmark = this.bookmarkById.get(img.closest('.poster-card')?.dataset.id);
      img.removeAttribute('data-remote-favicon');
      if (bookmark) img.src = localBookmarkIconDataUri(bookmark.domain || BookmarkUtils.getDomain(bookmark.url) || bookmark.title);
    }, true);
    grid.addEventListener('click', (event) => {
      const card = event.target.closest('.poster-card');
      if (!card || !grid.contains(card)) return;
      const id = String(card.dataset.id);
      const recapture = event.target.closest('.card-recapture');
      if (recapture) {
        event.stopPropagation();
        this.pressElement?.(recapture);
        this.captureSingleBookmark(id);
        return;
      }
      const menu = event.target.closest('.card-menu');
      if (menu) {
        clearTimeout(this.cardClickTimer);
        this.pressElement(menu);
        this.openEdit(id, { fromCard: card });
        return;
      }
      if (this.organizing || this.selectedIds.size || event.target.closest('.select-dot') || event.metaKey || event.ctrlKey || event.shiftKey) {
        clearTimeout(this.cardClickTimer);
        this.toggleSelect(id, event.shiftKey);
        return;
      }
      // Browsing opens immediately; editing is available from the card menu.
      if (event.detail > 1) return;
      const bookmark = this.bookmarkById.get(id);
      if (bookmark?.url) safeOpenUrl(bookmark.url);
    });
    grid.addEventListener('keydown', (event) => {
      const card = event.target.closest('.poster-card');
      if (!card || !grid.contains(card) || event.target.closest('button, a, input, select, textarea')) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        if (this.organizing || this.selectedIds.size) this.toggleSelect(card.dataset.id, event.shiftKey);
        else {
          const bookmark = this.bookmarkById.get(String(card.dataset.id));
          if (bookmark?.url) safeOpenUrl(bookmark.url);
        }
      } else if (event.key === ' ') {
        event.preventDefault();
        this.toggleSelect(card.dataset.id, event.shiftKey);
      }
    });
    grid.addEventListener('dragstart', (event) => {
      const card = event.target.closest('.poster-card');
      if (!card || !grid.contains(card)) return;
      const id = String(card.dataset.id);
      const ids = this.selectedIds.has(id) ? [...this.selectedIds] : [id];
      event.dataTransfer.setData('application/json', JSON.stringify(ids));
      event.dataTransfer.effectAllowed = 'move';
    });
  },

  bindModalBackdropClose() {
    ['#settingsModal', '#helpModal', '#moveModal', '#editModal', '#aiModal', '#captureScopeModal'].forEach((selector) => {
      const modal = $(selector);
      if (!modal || modal.dataset.backdropCloseBound === '1') return;
      modal.dataset.backdropCloseBound = '1';
      const close = () => {
        if (selector === '#settingsModal') this.closeSettings();
        else if (selector === '#helpModal') this.closeHelp();
        else this.closeModal(selector);
      };
      modal.addEventListener('pointerdown', (event) => {
        if (event.target === modal) modal.dataset.backdropDown = '1';
        else delete modal.dataset.backdropDown;
      });
      modal.addEventListener('click', (event) => {
        const startedOnBackdrop = modal.dataset.backdropDown === '1';
        delete modal.dataset.backdropDown;
        if (startedOnBackdrop && event.target === modal) close();
      });
    });
  },




  bindGlobalKeyboardShortcuts() {
    if (this.globalKeyboardBound) return;
    this.globalKeyboardBound = true;
    document.addEventListener('keydown', (event) => {
      const activeModal = this.getTopModal();
      if (activeModal) {
        if (event.key === 'Escape') {
          event.preventDefault();
          this.closeTopModal(activeModal);
          return;
        }
        if (event.key === 'Tab') this.trapModalFocus(event, activeModal);
        return;
      }
      const target = event.target;
      const editing = target?.matches?.('input, textarea, select, [contenteditable="true"]');
      if (!editing && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z' && this.undoStack.length) {
        event.preventDefault();
        this.undo();
        return;
      }
      const searchShortcut = (event.key === '/' && !editing && !event.ctrlKey && !event.metaKey && !event.altKey)
        || ((event.ctrlKey || event.metaKey) && !editing && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k');
      if (searchShortcut) {
        event.preventDefault();
        $('#searchInput')?.focus();
        return;
      }
      if (event.key === 'Escape' && editing && target === $('#searchInput')) {
        event.preventDefault();
        if (this.query) this.clearSearch();
        else target.blur?.();
      }
    });
  },

  syncToolbarSelects() {
    const values = { sortSelect: this.sortBy, sizeSelect: this.settings.cardSize,
      themeSelect: this.settings.theme || 'light', posterAspectSelect: this.settings.thumbnails?.posterAspect };
    for (const [id, value] of Object.entries(values)) {
      const input = document.getElementById(id); if (input && value) input.value = value;
    }
  },

  applyTheme() {
    const mode = this.settings.theme || 'light';
    let resolved = mode;
    if (mode === 'system') {
      const mql = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : null;
      resolved = mql?.matches ? 'dark' : 'light';
      if (mql && !this.themeMediaBound) {
        this.themeMediaBound = true;
        mql.addEventListener?.('change', () => {
          if (this.settings.theme === 'system') this.applyTheme();
        });
      }
    }
    if (document?.documentElement?.dataset) {
      document.documentElement.dataset.theme = resolved === 'dark' ? 'dark' : 'light';
    }
  },

  async handleQuickCaptureAction() {
    if (this.posterQueueRunning) {
      if (this.posterQueueState === 'paused') this.resumePosterGeneration();
      else this.pausePosterGeneration();
      this.renderPosterTask();
      return;
    }
    if (this.posterQueueState === 'stopped') {
      await this.resumeAutoPosters();
      return;
    }
    this.openCaptureScope();
  },

  openCaptureScope({ fromSettings = false } = {}) {
    if (this.posterQueueRunning) { this.showToast('已有海报任务正在进行'); return; }
    if (!this.hasPosterGenerationConsent()) {
      if (fromSettings) {
        this.showToast('请先允许生成网页海报');
        $('#requestScreenshotPermissionBtn').focus();
      } else {
        this.maybeShowOnboarding(true);
      }
      return;
    }

    const modal = $('#captureScopeModal');
    const scope = $('#captureScopeSelect');
    const folder = $('#captureScopeFolder');
    const placeholder = new Option(this.t('captureScopeChooseFolder'), '');
    placeholder.disabled = true;
    folder.replaceChildren(placeholder, ...this.folders.map((item) => new Option(item.path, String(item.id))));
    folder.value = this.folderMap.has(String(this.currentFolderId)) ? String(this.currentFolderId) : '';
    folder.disabled = false;
    scope.querySelector('[value="folder"]').disabled = !this.folders.length;
    scope.querySelector('[value="selected"]').disabled = !this.selectedIds.size;
    scope.value = 'screen';
    scope.disabled = false;

    clearTimeout(this.posterScheduleTimer);
    this.renderCaptureScope();
    modal.dataset.fromSettings = String(fromSettings);
    this.openModal('#captureScopeModal');
    if (fromSettings) $('#settingsModal').inert = true;
  },

  getCaptureScopeTargets(scope, folderId) {
    let bookmarks;
    switch (scope) {
      case 'screen':
        bookmarks = this.getViewportBookmarks({ includeNextScreen: false });
        break;
      case 'folder':
        bookmarks = this.sortBookmarks(this.bookmarksInFolder(folderId));
        break;
      case 'selected':
        bookmarks = Array.from(this.selectedIds, (id) => this.bookmarkById.get(String(id)));
        break;
      case 'list':
        bookmarks = this.getVisibleBookmarks();
        break;
      default:
        return [];
    }
    const targets = bookmarks.filter((bookmark) => /^https?:/i.test(bookmark?.url || ''));
    if (scope !== 'screen') return targets;
    const missing = targets.filter((bookmark) => this.needsPosterGeneration(bookmark));
    return missing.length ? missing : targets;
  },

  renderCaptureScope() {
    const scope = $('#captureScopeSelect').value;
    const folderId = $('#captureScopeFolder').value;
    const targets = this.getCaptureScopeTargets(scope, folderId);
    this.captureScopeTargets = targets;
    $('#captureScopeFolderRow').hidden = scope !== 'folder';
    $('#confirmCaptureScope').disabled = !targets.length;
    const summary = $('#captureScopeSummary');
    if (scope === 'folder' && !folderId) summary.textContent = this.t('captureScopeChooseFolder');
    else summary.textContent = targets.length ? this.t('captureScopeCount', { count: targets.length }) : this.t('empty');
  },

  async confirmCaptureScope() {
    const shownTargets = this.captureScopeTargets;
    const confirmButton = $('#confirmCaptureScope');
    if (!shownTargets?.length || confirmButton.disabled) return;
    if (this.posterQueueRunning) { this.showToast('已有海报任务正在进行'); return; }
    const scope = $('#captureScopeSelect');
    const folder = $('#captureScopeFolder');
    const targets = this.getCaptureScopeTargets(scope.value, folder.value);
    if (targets.length !== shownTargets.length || targets.some((item, i) => item.id !== shownTargets[i].id || item.url !== shownTargets[i].url)) {
      this.renderCaptureScope();
      this.showToast(this.t('captureScopeChanged'));
      return;
    }

    const fromSettings = $('#captureScopeModal').dataset.fromSettings === 'true';
    scope.disabled = folder.disabled = confirmButton.disabled = true;
    try {
      const granted = await this.requestScreenshotPermissionsFromUser();
      if (this.captureScopeTargets !== shownTargets) return;
      if (!granted) {
        if (fromSettings) this.updateScreenshotPermissionUi(false);
        this.showToast('未获得网页截图权限，请允许后重试');
        return;
      }
      if (fromSettings && !(await this.savePendingCaptureSettings())) return;
      if (this.captureScopeTargets !== shownTargets) return;

      this.closeModal('#captureScopeModal', { startingCapture: true });
      if (fromSettings) this.closeSettings();
      await this.generatePostersForVisible(true, { bookmarks: targets, permissionsReady: true });
    } finally {
      if (this.captureScopeTargets === shownTargets) {
        scope.disabled = folder.disabled = false;
        this.renderCaptureScope();
      }
    }
  },

  syncQuickCaptureButton() {
    const btn = $('#quickCaptureBtn');
    const label = $('#quickCaptureLabel');
    if (!btn || !label) return;
    const running = this.posterQueueRunning;
    const paused = this.posterQueueState === 'paused';
    const stopped = this.posterQueueState === 'stopped';
    const permissionRequired = stopped && this.settings.thumbnails?.autoPauseReason === 'permission';
    const consented = this.hasPosterGenerationConsent();
    const done = this.posterStats?.done || 0;
    const total = this.posterStats?.total || 0;
    btn.classList.toggle('is-running', running && !paused);
    btn.classList.toggle('is-attention', permissionRequired);
    if (running && !paused) label.textContent = total ? `截图中 ${done}/${total}` : '截图中…';
    else if (running && paused) label.textContent = `已暂停 ${done}/${total}`;
    else if (permissionRequired) label.textContent = '授权截图';
    else if (stopped) label.textContent = '继续截图';
    else if (!consented) label.textContent = '开启海报';
    else label.textContent = '生成海报';
    btn.setAttribute('aria-haspopup', running || stopped ? 'false' : 'dialog');
    btn.title = consented && !running && !stopped ? this.t('captureScopeTitle') : label.textContent;
  },


  initAppHistory() {
    if (this.historyReady || typeof history === 'undefined') return;
    this.historyReady = true;
    const initialState = this.normalizeAppHistoryState(history.state);
    history.replaceState(initialState, '');
    window.addEventListener('popstate', (event) => {
      this.applyAppHistoryState(event.state);
    });
  },

  isKnownSettingsTab(tab) {
    return SETTINGS_TABS.includes(String(tab || ''));
  },

  currentManagedModal() {
    for (const [name, selector] of Object.entries(MANAGED_MODALS)) {
      if ($(selector)?.classList.contains('show')) return name;
    }
    return null;
  },

  normalizeAppHistoryState(state) {
    const view = String(state?.view || this.currentFolderId || 'all');
    const modal = Object.hasOwn(MANAGED_MODALS, state?.modal) ? state.modal : null;
    const aliases = { basic: 'appearance', privacy: 'data', about: 'data' };
    const tab = aliases[state?.settingsTab] || state?.settingsTab;
    const settingsTab = this.isKnownSettingsTab(tab) ? tab : (this.activeSettingsTab || 'appearance');
    return {
      __bookmarkWall: APP_HISTORY_MARKER,
      view,
      modal,
      settingsTab
    };
  },

  syncAppHistory(overrides = {}, options = {}) {
    if (!this.historyReady || this.historySyncMuted || typeof history === 'undefined') return;
    const current = this.normalizeAppHistoryState(history.state);
    const next = this.normalizeAppHistoryState({
      ...current,
      view: this.currentFolderId || 'all',
      modal: this.currentManagedModal(),
      settingsTab: this.activeSettingsTab || 'appearance',
      ...overrides
    });
    history[options.replace ? 'replaceState' : 'pushState'](next, '');
  },

  applyAppHistoryState(state) {
    const next = this.normalizeAppHistoryState(state);
    this.historySyncMuted = true;
    try {
      const nextView = String(next.view || 'all');
      if (nextView !== String(this.currentFolderId)) {
        this.expandAncestorsOfFolder(nextView);
        this.currentFolderId = nextView;
        this.selectedIds.clear();
        this.selectionAnchorId = '';
        this.pendingViewTransition = true;
      }

      if (this.isKnownSettingsTab(next.settingsTab)) this.activeSettingsTab = next.settingsTab;

      // Settings, help and onboarding are represented in history. Any other open
      // dialog belongs to the state we are leaving, so close it on back/forward.
      const keepModal = MANAGED_MODALS[next.modal];
      ['#captureScopeModal', ...Object.values(MANAGED_MODALS), '#moveModal', '#editModal', '#aiModal'].forEach((selector) => {
        if (selector !== keepModal) this.closeModal(selector, { immediate: true });
      });

      if (keepModal) this.openModal(keepModal, { immediate: true });
      if (next.modal === 'settings') {
        this.fillSettingsForm();
        this.renderSettingsTabs({ syncHistory: false });
      } else if (next.modal === 'onboarding') {
        this.renderOnboardingBackupStatus();
      }

      if (this.firstRunLocked && !this.bookmarksLoaded) this.renderLockedState();
      else this.render();
    } finally {
      this.historySyncMuted = false;
    }
  },

  /**
   * 在设置面板中绑定截图引擎、裁剪方式卡片组以及胶囊开关的交互逻辑。
   * 用户点击卡片时会更新隐藏的 select 值并设置高亮样式；
   * 胶囊开关点击会切换复选框的选中状态。
   */
  locale() {
    return this.settings.language === 'en' ? 'en' : 'zh-CN';
  },

  t(key, vars = {}) {
    const dict = I18N[this.locale()] || I18N['zh-CN'];
    let value = dict[key] || I18N['zh-CN'][key] || key;
    for (const [name, replacement] of Object.entries(vars)) value = value.replace(`{${name}}`, String(replacement));
    return value;
  },

  posterAspectClass() {
    return this.settings.thumbnails?.posterAspect === 'portrait' ? 'poster-portrait' : 'poster-landscape';
  },

  translateSmartTitle(title) {
    const map = {
      '全部书签': this.t('allBookmarks'),
      '重复书签': this.t('duplicates'),
      '最近添加': this.t('recent'),
      '未分类书签': this.t('unfiled'),
      'AI 建议待确认': this.t('aiPending'),
      '书签海报墙': this.t('appName')
    };
    return map[title] || title;
  },

  applyLanguage() {
    const lang = this.locale();
    document.documentElement.lang = lang;
    document.title = this.t('appName');
    $$('[data-i18n]').forEach((element) => { element.textContent = this.t(element.dataset.i18n); });
    const setText = (selector, value) => { const el = $(selector); if (el) el.textContent = value; };
    const setPlaceholder = (selector, value) => { const el = $(selector); if (el) el.placeholder = value; };
    setText('.brand strong', this.t('appName'));
    const settingsNav = $('.settings-nav');
    if (settingsNav) settingsNav.dataset.brand = this.t('appName');
    setPlaceholder('#searchInput', this.t('search'));
    setText('[data-view="all"] b', this.t('allBookmarks'));
    setText('[data-view="unfiled"] b', this.t('unfiled'));
    setText('[data-view="recent"] b', this.t('recent'));
    setText('[data-view="duplicates"] b', this.t('duplicates'));
    setText('[data-view="ai-pending"] b', this.t('aiPending'));
    setText('.side-section-title span', this.t('folders'));
    const settingsBtn = $('#settingsBtn');
    if (settingsBtn) settingsBtn.innerHTML = `${iconSvg('gear')} ${this.t('settings')}`;
    const helpBtn = $('#helpBtn');
    if (helpBtn) helpBtn.innerHTML = `${iconSvg('help')} ${this.t('help')}`;
    $('#closeHelp')?.setAttribute('aria-label', this.t('helpClose'));
    if ($('#sortSelect')) {
      const labels = ['sortRecent', 'sortTitle', 'sortDomain', 'sortFolder', 'sortAi'];
      [...$('#sortSelect').options].forEach((option, i) => { option.textContent = this.t(labels[i]); });
    }
    if ($('#filterSelect')) {
      const labels = ['filter', 'withAi', 'noAi', 'duplicates', 'githubDomain'];
      [...$('#filterSelect').options].forEach((option, i) => { option.textContent = this.t(labels[i]); });
    }
    if ($('#sizeSelect')) {
      const labels = ['cardLarge', 'cardMedium', 'cardSmall'];
      [...$('#sizeSelect').options].forEach((option, i) => { option.textContent = this.t(labels[i]); });
    }
    if ($('#posterAspectSelect')) {
      $('#posterAspectSelect').value = this.settings.thumbnails?.posterAspect || 'landscape';
      $('#posterAspectSelect').options[0].textContent = this.t('landscape');
      $('#posterAspectSelect').options[1].textContent = this.t('portrait');
    }
    const refresh = $('#refreshBtn');
    if (refresh) refresh.title = this.t('sync');
    this.syncToolbarSelects?.();
  },

  render() {
    installStaticIcons();
    this.applyLanguage();
    this.renderSidebar();
    this.renderMain();
    this.renderAiVisibility();
    this.updateUndoControl();
    installStaticIcons();
  },

  renderSidebar() {
    $('#sidebarTotal').textContent = this.bookmarks.length.toLocaleString();
    $('#duplicateCount').textContent = this.duplicateBookmarkIds.size;
    $('#unfiledCount').textContent = this.unfiledBookmarkIds.size;
    $('#recentCount').textContent = Math.min(80, this.bookmarks.length);
    $('#aiPendingCount').textContent = this.bookmarks.filter((b) => this.aiRecommendations[b.id]?.status === 'pending').length;
    $('#folderTree').innerHTML = this.renderTreeHtml(this.tree[0]?.children || []);
    $$('#folderTree .folder-toggle').forEach((btn) => {
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        this.toggleFolderCollapse(btn.dataset.id);
      });
    });
    $$('#folderTree .folder-select').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('.app-shell')?.classList.remove('sidebar-open');
        $('#sidebarToggle')?.setAttribute('aria-expanded', 'false');
        this.switchView(btn.dataset.id);
      });
    });
    $$('#folderTree .folder-row').forEach((row) => {
      row.addEventListener('dragover', (e) => {
        const types = [...(e.dataTransfer?.types || [])];
        if (!types.includes('application/json')) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        row.classList.add('drop-target');
      });
      row.addEventListener('dragleave', (e) => {
        if (e.relatedTarget && row.contains(e.relatedTarget)) return;
        row.classList.remove('drop-target');
      });
      row.addEventListener('drop', async (e) => {
        e.preventDefault();
        row.classList.remove('drop-target');
        let ids = [];
        try {
          const parsed = JSON.parse(e.dataTransfer?.getData('application/json') || '[]');
          if (Array.isArray(parsed)) ids = parsed.map(String).filter((id) => this.bookmarkById.has(id));
        } catch (error) {
          console.warn('unable to parse dragged bookmark ids', error);
        }
        // Never fall back to the current selection: dropping text or a file from
        // outside must not move bookmarks the user did not actually drag.
        if (!ids.length) {
          this.showToast('未识别到可移动的书签');
          return;
        }
        await this.moveBookmarks(ids, row.dataset.id);
      });
    });
    if (!this.folderDragEndBound) {
      this.folderDragEndBound = true;
      document.addEventListener('dragend', () => {
        $$('#folderTree .drop-target').forEach((row) => row.classList.remove('drop-target'));
      });
    }
    $$('.smart-item').forEach((item) => item.classList.toggle('active', item.dataset.view === this.currentFolderId));
  },

  renderTreeHtml(nodes) {
    return nodes.filter((n) => !n.url).map((node) => {
      const active = String(this.currentFolderId) === String(node.id) ? 'active' : '';
      const count = this.folderMap.get(String(node.id))?.bookmarkCount ?? 0;
      const hasChildFolders = (node.children || []).some((child) => !child.url);
      const collapsed = this.collapsedFolderIds.has(String(node.id));
      const children = hasChildFolders && !collapsed
        ? `<div class="folder-children">${this.renderTreeHtml(node.children)}</div>` : '';
      const title = node.title || '未命名文件夹';
      return `<div class="folder-block">
        <div class="folder-row ${active} ${hasChildFolders ? 'has-children' : 'is-leaf'} ${collapsed ? 'collapsed' : 'expanded'}" data-id="${escapeHtml(node.id)}" title="${escapeHtml(title)}">
          <button type="button" class="folder-toggle" data-id="${escapeHtml(node.id)}" aria-label="${collapsed ? '展开' : '收纳'} ${escapeAttr(title)}" aria-expanded="${collapsed ? 'false' : 'true'}" ${hasChildFolders ? '' : 'disabled tabindex="-1"'}>${hasChildFolders ? iconSvg('chevron') : ''}</button>
          <button type="button" class="folder-select" data-id="${escapeHtml(node.id)}">
            <span class="folder-icon">${iconSvg('folder')}</span><span class="folder-title">${escapeHtml(title)}</span><span class="count">${count}</span>
          </button>
        </div>${children}</div>`;
    }).join('');
  },

  switchView(folderId, options = {}) {
    const nextId = folderId || 'all';
    if (String(this.currentFolderId) === String(nextId) && !options.force) return;
    this.expandAncestorsOfFolder(nextId);
    this.currentFolderId = nextId;
    this.selectedIds.clear();
    this.selectionAnchorId = '';
    this.pendingViewTransition = true;
    if (options.syncHistory !== false) this.syncAppHistory({ view: nextId, modal: this.currentManagedModal() }, { replace: Boolean(options.replaceHistory) });
    const motion = this.motion;
    const grid = $('#grid');
    if (motion && grid && motion.canAnimate()) {
      // Shared posters move to their new place; everything else is swapped in
      // the same frame instead of rebuilding the wall twice.
      motion.run({
        grid,
        cause: 'folder',
        survivingIds: this.visibleBookmarkIdSet(),
        update: () => this.render()
      });
      return;
    }
    this.render();
  },

  toggleFolderCollapse(folderId) {
    const id = String(folderId || '');
    if (!id) return;
    if (this.collapsedFolderIds.has(id)) this.collapsedFolderIds.delete(id);
    else this.collapsedFolderIds.add(id);
    this.renderSidebar();
  },

  expandAncestorsOfFolder(folderId) {
    const targetId = String(folderId || '');
    if (!targetId || ['all', 'duplicates', 'recent', 'unfiled', 'ai-pending'].includes(targetId)) return;
    const walk = (nodes, ancestors = []) => {
      for (const node of nodes || []) {
        if (String(node.id) === targetId) return ancestors;
        const found = node.children ? walk(node.children.filter((child) => !child.url), [...ancestors, String(node.id)]) : null;
        if (found) return found;
      }
      return null;
    };
    (walk(this.tree[0]?.children || []) || []).forEach((id) => this.collapsedFolderIds.delete(id));
  },

  pruneSelectionToVisible(list) {
    if (!this.selectedIds.size && !this.selectionAnchorId) return 0;
    const visibleIds = new Set((list || []).map((bookmark) => String(bookmark.id)));
    let removed = 0;
    [...this.selectedIds].forEach((id) => {
      if (!visibleIds.has(String(id))) {
        this.selectedIds.delete(id);
        removed += 1;
      }
    });
    if (this.selectionAnchorId && !visibleIds.has(String(this.selectionAnchorId))) this.selectionAnchorId = '';
    return removed;
  },

  renderMain() {
    const motion = this.motion;
    // Poster jobs and background refreshes must not tear a snapshot apart:
    // rebuild once the running transition has settled instead.
    if (motion && motion.isRunning() && !motion.isUpdating()) {
      motion.afterSettled(() => this.renderMain());
      return;
    }
    clearTimeout(this.mainRenderTimer);
    if (this.mainRenderFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.mainRenderFrame);
    this.mainRenderTimer = 0;
    this.mainRenderFrame = 0;
    this.cancelProgressiveCardRender();
    if (this.firstRunLocked && !this.bookmarksLoaded) {
      this.renderLockedState();
      return;
    }
    const list = this.getVisibleBookmarks();
    // Search / filter / sort changes can push selected cards out of the wall.
    this.pruneSelectionToVisible(list);
    const current = this.getCurrentTitle();
    $('#currentTitle').textContent = this.translateSmartTitle(current.title);
    this.updateWallSubtitle(list);
    const grid = $('#grid');
    // The old stagger entrance would fight the view transition for the same
    // transform, so it only runs when no snapshot is being taken.
    const animateViewChange = this.pendingViewTransition && !(motion && motion.isRunning());
    grid.className = `poster-grid ${this.settings.cardSize} ${this.posterAspectClass()}${animateViewChange ? ' view-switching' : ''}`;
    this.renderedBookmarkIds = list.map((bookmark) => String(bookmark.id));
    this.cardElementById.clear();
    const initialCount = Math.min(list.length, INITIAL_CARD_RENDER_LIMIT);
    const initialCards = list.slice(0, initialCount).map((bookmark, index) => this.renderCard(bookmark, index)).join('');
    const progress = initialCount < list.length
      ? `<div class="grid-render-progress" role="status" aria-live="polite"><span>正在加载更多书签</span><small>${initialCount} / ${list.length}</small></div>`
      : '';
    grid.innerHTML = (initialCards || this.renderEmptyState()) + progress;
    this.indexRenderedCards(grid);
    // The wall was just rebuilt from the cache, so queued single-card patches
    // are already reflected.
    this.pendingPosterCards.clear();
    if (initialCount < list.length) {
      const token = this.mainRenderToken;
      const startProgressive = () => this.scheduleProgressiveCardRender(list, initialCount, token);
      // Appending the next batch mid-flight would move cards that are already
      // being animated, so the remaining cards wait for the snapshot to settle.
      if (motion && motion.isRunning()) motion.afterSettled(startProgressive);
      else startProgressive();
    }
    this.bindEmptyStateEvents();
    this.bindGridEvents();
    this.renderBulkBar();
    this.renderAiVisibility();
    this.scheduleViewportWork();
    this.renderPosterTask();
    clearTimeout(this.viewTransitionTimer);
    if (animateViewChange) {
      const renderToken = this.mainRenderToken;
      this.viewTransitionTimer = setTimeout(() => {
        if (renderToken === this.mainRenderToken) grid.classList.remove('view-switching');
      }, 520);
    }
    this.pendingViewTransition = false;
  },

  cancelProgressiveCardRender() {
    this.mainRenderToken += 1;
    this.deferredProgressiveRender = null;
    if (this.mainRenderIdleHandle) {
      if (typeof cancelIdleCallback === 'function') cancelIdleCallback(this.mainRenderIdleHandle);
      else clearTimeout(this.mainRenderIdleHandle);
    }
    this.mainRenderIdleHandle = 0;
  },

  scheduleProgressiveCardRender(list, startIndex, token) {
    if (token !== this.mainRenderToken) return;
    const run = (deadline) => {
      this.mainRenderIdleHandle = 0;
      if (token !== this.mainRenderToken) return;
      if (document.hidden) {
        this.deferredProgressiveRender = { list, startIndex, token };
        return;
      }
      const grid = $('#grid');
      if (!grid) return;
      const progress = $('.grid-render-progress', grid);
      if (!progress) return;
      const limit = Math.min(list.length, startIndex + CARD_RENDER_BATCH_SIZE);
      const html = [];
      let end = startIndex;
      while (end < limit) {
        html.push(this.renderCard(list[end], end));
        end += 1;
        if (deadline && html.length >= 24 && deadline.timeRemaining() < 3) break;
      }
      const previousCard = progress.previousElementSibling;
      progress.insertAdjacentHTML('beforebegin', html.join(''));
      let card = previousCard ? previousCard.nextElementSibling : grid.firstElementChild;
      while (card && card !== progress) {
        if (card.matches('.poster-card')) this.cardElementById.set(String(card.dataset.id), card);
        card = card.nextElementSibling;
      }
      const count = $('small', progress);
      if (count) count.textContent = `${end} / ${list.length}`;
      if (end >= list.length) {
        progress.remove();
        return;
      }
      this.scheduleProgressiveCardRender(list, end, token);
    };
    if (typeof requestIdleCallback === 'function') {
      this.mainRenderIdleHandle = requestIdleCallback(run, { timeout: 120 });
    } else {
      this.mainRenderIdleHandle = setTimeout(run, 16);
    }
  },

  indexRenderedCards(grid = $('#grid')) {
    if (!grid) return;
    $$('.poster-card', grid).forEach((card) => this.cardElementById.set(String(card.dataset.id), card));
  },

  scheduleVisiblePosterGeneration() {
    clearTimeout(this.posterScheduleTimer);
    if (this.captureScopeTargets !== null) return;
    if (this.previewAutoDisabled || this.posterMigrationRunning || this.posterQueueRunning || ['paused', 'stopped'].includes(this.posterQueueState)) return;
    if (document.hidden || this.settings.thumbnails?.useReal === false || this.settings.thumbnails?.autoGenerate === false || this.settings.thumbnails?.autoPaused === true) return;
    if (!this.hasPosterGenerationConsent()) return;
    // A capture window that could not be created is retried after a pause,
    // not on every scroll tick.
    const retryAfter = this.captureSetupFailedAt + CAPTURE_SETUP_BACKOFF_MS - Date.now();
    if (retryAfter > 0) {
      this.posterScheduleTimer = setTimeout(() => this.scheduleVisiblePosterGeneration(), retryAfter);
      return;
    }
    this.posterScheduleTimer = setTimeout(() => {
      if (document.hidden || this.posterQueueRunning || ['paused', 'stopped'].includes(this.posterQueueState)) return;
      const candidates = this.getViewportBookmarks().filter((bookmark) => this.needsPosterGeneration(bookmark));
      const limit = this.automaticPosterLimit(this.settings.thumbnails?.visibleLimit, POSTER_VISIBLE_LIMIT, candidates.length);
      if (limit) this.generatePosters(candidates.slice(0, limit), { silent: true, automatic: true, reason: 'viewport-auto', userInitiated: false });
    }, 700);
  },







  hasPosterGenerationConsent() {
    return this.settings.onboarding?.posterConsentGranted === true;
  },

  async grantPosterGenerationConsent({ autoGenerate = true } = {}) {
    this.settings.onboarding = this.settings.onboarding || {};
    this.settings.onboarding.posterConsentGranted = true;
    this.settings.onboarding.thumbnailIntroDone = true;
    this.settings.onboarding.introVersion = INTRO_VERSION;
    this.settings.onboarding.lastShownAt = Date.now();
    this.settings.thumbnails = this.settings.thumbnails || {};
    this.settings.thumbnails.autoGenerate = autoGenerate;
    this.settings.thumbnails.autoPaused = false;
    this.settings.thumbnails.autoPauseReason = '';
    if (this.posterQueueState === 'stopped') this.posterQueueState = 'idle';
    await this.saveSettings();
  },

  async maybeShowOnboarding(force = false) {
    if (!force && this.settings.onboarding?.thumbnailIntroDone && this.settings.onboarding?.introVersion === INTRO_VERSION) return;
    const alreadyOpen = this.currentManagedModal() === 'onboarding';
    this.renderOnboardingBackupStatus();
    this.openModal('#onboardingModal');
    this.syncAppHistory({ modal: 'onboarding' }, { replace: alreadyOpen });
  },

  async closeOnboarding(markDone = false, options = {}) {
    if (markDone) {
      this.settings.onboarding = this.settings.onboarding || {};
      this.settings.onboarding.thumbnailIntroDone = true;
      this.settings.onboarding.introVersion = INTRO_VERSION;
      this.settings.onboarding.lastShownAt = Date.now();
      await this.saveSettings();
    }
    this.closeModal('#onboardingModal');
    this.syncAppHistory({ modal: null }, { replace: true });
    if (!options.skipRender) {
      if (this.bookmarksLoaded) this.renderMain();
      else this.renderLockedState();
    }
  },

  async finishOnboardingFlow(options = {}) {
    await this.closeOnboarding(true, { skipRender: true });
    await this.ensureBookmarksLoaded();
    this.firstRunLocked = false;
    this.render();
    this.showToast(this.adapter.isChrome
      ? (options.generate ? '已开启按需海报，正在为当前屏幕生成网页截图' : '已读取浏览器书签，截图仍需单独确认')
      : '已进入演示数据模式');
    if (options.openSettings) {
      this.openSettings({ tab: 'thumbnail' });
    }
    if (options.generate) this.scheduleViewportWork();
  },


  thumbnailImageSrc(thumb) {
    if (this.settings.thumbnails?.useReal === false) return '';
    return thumb?.dataUrl || thumb?.imageUrl || '';
  },

  thumbnailSourceLabel(thumb) {
    switch (thumb?.source) {
      case 'screenshot': return this.t('realShot');
      case 'bundled-real-preview': return this.t('realSample');
      case 'og-image': return this.t('ogCover');
      case 'fallback-card': return this.t('posterCover');
      case 'favicon': return this.t('siteIcon');
      default: return '';
    }
  },

  thumbnailFailureState(thumb) {
    const failed = this.isFailedPosterThumb(thumb);
    const hardFailed = thumb?.status === 'failed';
    const label = hardFailed ? this.t('posterFailed') : this.t('screenshotFailed');
    const text = thumb?.failedReason || thumb?.screenshotError || (hardFailed ? '海报生成失败' : '真实截图失败，已使用降级封面');
    return {
      failed,
      label,
      text,
      badge: failed ? `<span class="shot-failure-badge" title="${escapeAttr(text)}">${escapeHtml(label)}</span>` : ''
    };
  },

  isFailedPosterThumb(thumb) {
    return Boolean(thumb?.status === 'failed' || thumb?.screenshotFailedAt);
  },

  getFailedPosterBookmarks(scope = 'all') {
    const source = scope === 'visible' ? this.getVisibleBookmarks() : this.bookmarks;
    return (source || []).filter((bookmark) => (
      bookmark?.url &&
      /^https?:/i.test(bookmark.url) &&
      this.isFailedPosterThumb(this.getThumbnailForBookmark(bookmark))
    ));
  },

  renderCard(bookmark, index = 0) {
    const id = String(bookmark.id);
    const selected = this.selectedIds.has(id);
    const capturing = this.capturingBookmarkIds?.has(id);
    const rec = this.aiRecommendations[bookmark.id];
    const folder = bookmark.folderPath || this.t('uncategorized');
    const domain = bookmark.domain || BookmarkUtils.getDomain(bookmark.url);
    const date = this.settings.showDate && bookmark.dateAdded ? new Date(bookmark.dateAdded).toISOString().slice(0, 10) : '';
    const thumb = this.getThumbnailForBookmark(bookmark);
    const imageSrc = this.thumbnailImageSrc(thumb);
    const hasPosterImage = Boolean(imageSrc && thumb?.status !== 'failed');
    const failure = this.thumbnailFailureState(thumb);
    const thumbLabel = this.thumbnailSourceLabel(thumb);
    const recaptureTitle = hasPosterImage ? '重新截取网页海报' : '为此书签生成网页截图';
    const overlayHtml = `${bookmark?.url && /^https?:/i.test(bookmark.url) ? `<button type="button" class="card-recapture" data-action="recapture" title="${escapeAttr(recaptureTitle)}" aria-label="${escapeAttr(recaptureTitle)}">${iconSvg('camera', 'recapture-icon')}</button>` : ''}${hasPosterImage && thumbLabel ? `<span class="poster-source-pill">${escapeHtml(thumbLabel)}</span>` : ''}<div class="capturing-overlay" aria-hidden="true"><span>截图中…</span></div>`;
    const poster = hasPosterImage
      ? `<div class="poster-shot has-real source-${escapeHtml(thumb.source || 'poster')}" title="${escapeAttr(thumbLabel || domain)}">${failure.badge}<img class="poster-img" src="${escapeHtml(imageSrc)}" alt="${escapeHtml(bookmark.title || '')}" loading="lazy" decoding="async">${overlayHtml}</div>`
      : this.renderLocalCover(bookmark, domain, failure.badge, overlayHtml);
    const remoteIcon = this.settings.remoteFavicons === true ? siteFaviconUrl(bookmark.url) : '';
    const favicon = remoteIcon || localBookmarkIconDataUri(domain || bookmark.title);
    const showFolder = this.settings.showFolderTag && (!this.folderMap.has(String(this.currentFolderId)) || String(bookmark.parentId) !== String(this.currentFolderId));
    const posterKey = hasPosterImage && thumb.imageKey && imageSrc.startsWith('blob:') ? ` data-poster-key="${escapeAttr(thumb.imageKey)}"` : '';
    return `<article class="poster-card ${selected ? 'selected' : ''} ${failure.failed ? 'shot-failed' : ''} ${capturing ? 'is-capturing' : ''}" draggable="true" tabindex="0" aria-label="${escapeAttr(bookmark.title || this.t('unnamedBookmark'))}" data-id="${escapeHtml(bookmark.id)}"${posterKey} style="--stagger:${Math.min(index, 18)}">
      ${poster}
      <div class="card-body">
        <div class="card-head">
          <button class="select-dot ${selected ? 'on' : ''}" aria-pressed="${selected}" aria-label="${selected ? '取消选择书签' : '选择书签'}">${selected ? '✓' : ''}</button>
          <div class="title-line"><img class="favicon" src="${escapeAttr(favicon)}" alt="" loading="lazy" decoding="async"${remoteIcon ? ' data-remote-favicon referrerpolicy="no-referrer"' : ''}><strong>${escapeHtml(shorten(bookmark.title || this.t('unnamedBookmark'), 44))}</strong></div>
          <button class="card-menu" aria-label="更多操作">•••</button>
        </div>
        <div class="domain-line">${escapeHtml(domain)}</div>
        <div class="tag-row">
          ${failure.failed ? `<span class="failure-tag" title="${escapeAttr(failure.text)}">${iconSvg('warning', 'tag-icon')} ${escapeHtml(failure.label)}</span>` : ''}
          ${rec && this.settings.ai.enabled ? `<span class="ai-tag" title="${escapeHtml(rec.reason || '')}">✦ ${escapeHtml(shorten(rec.suggestedFolder || 'AI 建议', 20))}</span>` : ''}
          ${showFolder ? `<span class="folder-tag" title="${escapeAttr(folder)}">${iconSvg('folder', 'tag-icon')} ${escapeHtml(folder)}</span>` : ''}
          ${date ? `<span class="date-tag">${date}</span>` : ''}
        </div>
      </div>
    </article>`;
  },

  setCardCapturing(bookmarkId, active) {
    const id = String(bookmarkId);
    if (active) this.capturingBookmarkIds.add(id);
    else this.capturingBookmarkIds.delete(id);
    const card = this.cardElementById.get(id);
    if (card?.isConnected) card.classList.toggle('is-capturing', Boolean(active));
  },

  clearCapturingCards() {
    for (const id of [...this.capturingBookmarkIds]) {
      const card = this.cardElementById.get(id);
      if (card?.isConnected) card.classList.remove('is-capturing');
    }
    this.capturingBookmarkIds.clear();
  },

  async captureSingleBookmark(bookmarkId) {
    const bookmark = this.bookmarkById.get(String(bookmarkId));
    if (!bookmark?.url || !/^https?:/i.test(bookmark.url)) {
      this.showToast('该书签链接暂不支持网页截图');
      return;
    }
    if (this.posterQueueRunning) {
      this.showToast('海报队列正在运行，请等待当前批次完成');
      return;
    }
    const granted = await this.requestScreenshotPermissionsFromUser();
    if (!granted) {
      this.showToast('未获得网页截图权限，请允许后重试');
      return;
    }
    if (!this.hasPosterGenerationConsent()) await this.grantPosterGenerationConsent();
    await this.generatePosters([bookmark], {
      silent: false,
      reason: 'single-card',
      forceScreenshot: true,
      userInitiated: false,
      permissionsReady: true
    });
  },

  // Single-card refresh for the poster queue. Rebuilding the whole wall after
  // every captured screenshot was the main source of jank during a batch.
  patchCard(bookmarkId) {
    const id = String(bookmarkId);
    const card = this.cardElementById.get(id);
    const bookmark = this.bookmarkById.get(id);
    if (!card || !bookmark || !card.isConnected) return false;
    const index = Number(card.style.getPropertyValue('--stagger')) || 0;
    const holder = document.createElement('div');
    holder.innerHTML = this.renderCard(bookmark, index);
    const next = holder.firstElementChild;
    if (!next) return false;
    const hadFocus = document.activeElement === card;
    card.replaceWith(next);
    this.cardElementById.set(id, next);
    if (hadFocus && next.isConnected) next.focus({ preventScroll: true });
    return true;
  },

  renderLocalCover(bookmark, domain, statusBadge = '', overlayHtml = '') {
    const normalizedDomain = normalizeDisplayDomain(domain || BookmarkUtils.getDomain(bookmark.url) || 'website');
    const title = normalizePosterTitle(bookmark.title || normalizedDomain, normalizedDomain);
    const theme = localCoverTheme(normalizedDomain, title);
    const initials = domainInitials(normalizedDomain || title);
    const rawPath = pathFromUrl(bookmark.url).replace(/\/+$/, '');
    const urlPreview = rawPath && rawPath !== '/' ? `${normalizedDomain}${rawPath}` : normalizedDomain;
    const safeTitle = escapeHtml(shorten(title, 38));
    const subLabel = rawPath && rawPath !== '/' ? shorten(rawPath, 26) : (bookmark.folderPath ? bookmark.folderPath.split('/').pop().trim() : normalizedDomain);
    return `<div class="poster-shot local-cover" style="--cover-bg-a:${theme.bg0};--cover-bg-b:${theme.bg1};--cover-accent:${theme.accent};--cover-text:${theme.text};--cover-muted:${theme.muted};">
      <div class="cover-chrome"><span class="cover-dots" aria-hidden="true"></span><span class="cover-url">${escapeHtml(shorten(urlPreview, 32))}</span></div>
      <div class="mock-content" data-watermark="${escapeAttr(initials)}">
        <span class="mock-site-mark">${escapeHtml(initials)}</span>
        <div class="cover-copy">
          <strong class="shot-title">${safeTitle}</strong>
          <span class="cover-sub">${escapeHtml(subLabel)}</span>
        </div>
      </div>
      ${statusBadge}${overlayHtml}
    </div>`;
  },

  getThumbnailForBookmark(bookmark) {
    if (!bookmark?.url) return null;
    const byUrl = this.thumbnailCache?.[`url:${bookmark.url}`];
    if (byUrl) return byUrl;
    // Earlier versions keyed images by the duplicate-detection URL, which omits
    // ports, schemes and fragments. Reuse old bytes only for their recorded URL.
    const byId = this.thumbnailCache?.[String(bookmark.id)];
    if (byId?.url === bookmark.url) return byId;
    const legacyKey = bookmark.normalizedUrl || BookmarkUtils.normalizeUrl(bookmark.url);
    const legacy = this.thumbnailCache?.[`url:${legacyKey}`];
    if (legacy?.url === bookmark.url) return legacy;
    return null;
  },

  async saveThumbnailForBookmark(bookmark, dataUrl, source = 'screenshot') {
    if (!bookmark?.url || !dataUrl) return;
    return this.savePosterRecord(bookmark, { dataUrl, source });
  },

  async savePosterRecord(bookmark, partial = {}) {
    if (!bookmark?.url) return;
    const record = {
      bookmarkId: String(bookmark.id),
      url: bookmark.url,
      domain: bookmark.domain || BookmarkUtils.getDomain(bookmark.url),
      source: partial.source || 'auto-poster',
      generatedAt: Date.now(),
      status: partial.status || 'ready',
      ...partial
    };
    if (this.posterStore) {
      const saved = await this.posterStore.put(record, bookmark.url, { hydrate: this.viewportPosterIds.has(String(bookmark.id)) });
      this.thumbnailCache[String(bookmark.id)] = saved;
      this.thumbnailCache[`url:${bookmark.url}`] = saved;
      return saved;
    }
    this.thumbnailCache[String(bookmark.id)] = record;
    this.thumbnailCache[`url:${bookmark.url}`] = record;
    this.scheduleThumbnailCacheSave(this.posterQueueState === 'running' ? 8000 : 900);
    return record;
  },

  scheduleThumbnailCacheSave(delayMs = 900) {
    this.thumbnailCacheDirty = true;
    // A running queue produces a poster every few hundred ms; each save
    // re-serialises the whole cache, so keep the first tick and let it coalesce
    // instead of resetting the timer forever or writing on every capture.
    if (this.thumbnailCacheSaveTimer) return;
    this.thumbnailCacheSaveTimer = setTimeout(() => {
      this.thumbnailCacheSaveTimer = 0;
      this.flushThumbnailCacheSave().catch((err) => console.warn('thumbnail cache save failed', err));
    }, Math.max(120, delayMs));
  },

  async flushThumbnailCacheSave() {
    if (this.posterStore) { await this.pruneThumbnailCache({ silent: true, onlyIfOverLimit: true }); return; }
    clearTimeout(this.thumbnailCacheSaveTimer);
    this.thumbnailCacheSaveTimer = 0;
    if (this.thumbnailCacheSavePromise) await this.thumbnailCacheSavePromise;
    if (!this.thumbnailCacheDirty) return;
    this.thumbnailCacheDirty = false;
    const pruned = this.pruneThumbnailCacheEntries(this.thumbnailCache);
    if (pruned.removed) this.thumbnailCache = pruned.cache;
    this.thumbnailCacheSavePromise = StorageAdapter.set(THUMBNAIL_KEY, this.thumbnailCache)
      .catch((error) => {
        this.thumbnailCacheDirty = true;
        throw error;
      })
      .finally(() => { this.thumbnailCacheSavePromise = null; });
    await this.thumbnailCacheSavePromise;
    if (this.thumbnailCacheDirty) await this.flushThumbnailCacheSave();
  },

  needsPosterGeneration(bookmark, knownThumb) {
    if (!bookmark?.url || !/^https?:/i.test(bookmark.url)) return false;
    const thumb = knownThumb === undefined ? this.getThumbnailForBookmark(bookmark) : knownThumb;
    const mode = this.settings.thumbnails?.generationMode || 'screenshot-first';
    if (mode === 'off') return false;
    if (mode === 'og-first') return !(thumb?.dataUrl || thumb?.imageUrl || thumb?.imageKey);
    if (thumb?.source === 'screenshot' && (thumb.dataUrl || thumb.imageUrl || thumb.imageKey)) return false;
    if (thumb?.screenshotFailedAt && thumb.captureEngine === CAPTURE_ENGINE_VERSION && Date.now() - thumb.screenshotFailedAt < SCREENSHOT_RETRY_WINDOW) return false;
    return true;
  },

  posterLimitForBatch(configured, fallback, count) {
    const requested = Number(configured || fallback);
    return Math.max(Number.isFinite(requested) ? requested : fallback, count || 0);
  },

  automaticPosterLimit(configured, fallback, count) {
    const requested = Number(configured || fallback);
    return Math.min(POSTER_VISIBLE_LIMIT, Math.max(1, Number.isFinite(requested) ? requested : fallback), Math.max(0, Number(count || 0)));
  },


  async kickoffAutoPosters() {
    this.scheduleViewportWork();
  },


  async generatePostersForVisible(force = false, options = {}) {
    if (!this.hasPosterGenerationConsent()) {
      await this.maybeShowOnboarding(true);
      this.showToast('请先阅读引导并点击“开始生成真实海报”，确认后才会并发截图');
      return;
    }
    if (this.posterQueueRunning) { this.showToast('已有海报任务正在进行'); return; }
    this.settings.thumbnails = this.settings.thumbnails || {};
    this.settings.thumbnails.autoPaused = false;
    this.settings.thumbnails.autoPauseReason = '';
    this.posterQueueState = 'idle';
    this.saveSettings();
    const list = (options.bookmarks || this.getVisibleBookmarks()).filter((b) => /^https?:/i.test(b.url) && (force || this.needsPosterGeneration(b)));
    if (!list.length) { this.showToast('当前海报墙已经有真实截图或无需重新生成'); return; }
    const limit = this.posterLimitForBatch(this.settings.thumbnails?.visibleLimit, POSTER_VISIBLE_LIMIT, list.length);
    await this.generatePosters(list.slice(0, limit), {
      silent: false,
      reason: 'manual-visible',
      forceScreenshot: true,
      userInitiated: options.permissionsReady !== true
    });
  },

  queuePosterGridRefresh(bookmarkId, delayMs = 240) {
    if (bookmarkId == null) return;
    this.pendingPosterCards.add(String(bookmarkId));
    if (this.posterRenderTimer) return;
    this.posterRenderTimer = setTimeout(() => {
      this.posterRenderTimer = 0;
      this.flushPosterGridRefresh();
    }, Math.max(120, delayMs));
  },

  flushPosterGridRefresh() {
    clearTimeout(this.posterRenderTimer);
    this.posterRenderTimer = 0;
    const ids = [...this.pendingPosterCards];
    this.pendingPosterCards.clear();
    if (!this.bookmarksLoaded || !ids.length) return;
    const run = () => ids.forEach((id) => this.patchCard(id));
    const motion = this.motion;
    if (motion && motion.isRunning() && !motion.isUpdating()) motion.afterSettled(run);
    else run();
  },

  updateWallSubtitle(list = this.getVisibleBookmarks()) {
    const el = $('#currentSub');
    if (!el) return;
    const shotCount = (list || []).reduce((sum, bookmark) => {
      const thumb = this.getThumbnailForBookmark(bookmark);
      return sum + (thumb && thumb.status !== 'failed' && thumb.source === 'screenshot' ? 1 : 0);
    }, 0);
    const baseSub = this.t('bookmarkCount', { count: (list || []).length });
    el.textContent = shotCount > 0 ? `${baseSub} · ${shotCount} 张实景海报` : baseSub;
  },

  posterBatchFinished() {
    // Poster updates already patched their individual cards. Preserve the wall,
    // scroll position and current selection when a background batch completes.
    this.updateWallSubtitle();
    this.renderSettingsSummaries();
    this.renderPosterTask();
    this.scheduleViewportWork();
  },

  async stopPosterGeneration(message = '正在停止截图队列，并关闭临时截图窗口') {
    const wasRunning = this.posterQueueRunning;
    this.posterAbort = true;
    this.posterQueueState = 'stopped';
    // Sticky for the session: without this, the next grid render would schedule
    // another automatic batch a second later and the stop button would look broken.
    this.settings.thumbnails = this.settings.thumbnails || {};
    this.settings.thumbnails.autoPaused = true;
    this.settings.thumbnails.autoPauseReason = 'user';
    this.saveSettings();
    this.showToast(message);
    if (this.loadedFeatures.has('posters')) await this.cleanupActiveCaptureSurfaces();
    if (!wasRunning) this.posterAbort = false;
    this.renderPosterTask();
  },

  pausePosterGeneration() {
    if (!this.posterQueueRunning || this.posterQueueState !== 'running') return;
    this.posterQueueState = 'paused';
    this.showToast('已暂停自动截图，可随时继续');
    this.updateScreenshotProgress(this.posterStats.done, this.posterStats.total, null, '已暂停，等待继续');
  },

  resumePosterGeneration() {
    if (this.posterQueueState !== 'paused') return;
    this.posterQueueState = 'running';
    this.showToast('继续生成海报');
    this.updateScreenshotProgress(this.posterStats.done, this.posterStats.total, null, '继续生成');
  },

  // "停止" keeps the auto queue off until the user asks for it again here.
  async resumeAutoPosters() {
    if (!this.hasPosterGenerationConsent()) {
      await this.maybeShowOnboarding(true);
      return false;
    }
    const strategy = this.settings.thumbnails?.generationMode === 'og-first'
      ? 'og-first' : this.settings.thumbnails?.screenshotStrategy;
    // Request directly from the Continue click, before saving or scheduling.
    const granted = await this.requestScreenshotPermissionsFromUser(strategy);
    if (!granted) {
      this.settings.thumbnails.autoPaused = true;
      this.settings.thumbnails.autoPauseReason = 'permission';
      this.posterQueueState = 'stopped';
      await this.saveSettings();
      this.renderPosterTask();
      this.showToast('尚未获得截图权限，点击“授权并继续”后允许网页访问和截图');
      return false;
    }
    this.settings.thumbnails = this.settings.thumbnails || {};
    this.settings.thumbnails.autoPaused = false;
    this.settings.thumbnails.autoPauseReason = '';
    this.settings.thumbnails.autoGenerate = true;
    this.posterQueueState = 'idle';
    await this.saveSettings();
    this.renderPosterTask();
    await this.kickoffAutoPosters('resume');
    return true;
  },

  posterEtaText() {
    const done = this.posterStats?.done || 0;
    const total = this.posterStats?.total || 0;
    if (!done || !total || done >= total || !this.posterQueueStartedAt) return '';
    const elapsed = Date.now() - this.posterQueueStartedAt;
    if (elapsed < 2000) return '';
    return formatEta((elapsed / done) * (total - done));
  },

  screenshotPermissionQuery() {
    return { origins: [SCREENSHOT_HOST_PERMISSION] };
  },

  async requestScreenshotPermissionsFromUser() {
    const query = this.screenshotPermissionQuery();
    if (!Object.keys(query).length || !globalThis.chrome?.permissions?.request) return true;
    // Do not await contains() here. Chrome needs request() to remain directly
    // associated with the initiating button click.
    return this.chromePermissionCall('request', query);
  },

  async ensureScreenshotPermissions({ userInitiated = false } = {}) {
    const query = this.screenshotPermissionQuery();
    if (!Object.keys(query).length || !globalThis.chrome?.permissions?.contains) return true;
    if (userInitiated) return this.requestScreenshotPermissionsFromUser();
    return this.chromePermissionCall('contains', query);
  },

  chromePermissionCall(method, query) {
    return new Promise((resolve) => {
      try {
        const maybe = chrome.permissions[method](query, (result) => resolve(Boolean(result)));
        if (maybe?.then) maybe.then((result) => resolve(Boolean(result))).catch(() => resolve(false));
      } catch (_) { resolve(false); }
    });
  },

  async clearThumbnailCache() {
    if (this.posterQueueRunning) { this.showToast('请先停止海报任务，再清除缓存'); return; }
    if (!confirm('确认清除本机海报缓存？书签会保留。')) return;
    if (this.posterMigrationPromise) await this.posterMigrationPromise;
    clearTimeout(this.thumbnailCacheSaveTimer);
    if (this.thumbnailCacheSavePromise) await this.thumbnailCacheSavePromise.catch(() => {});
    this.thumbnailCacheDirty = false;
    if (this.posterStore) await this.posterStore.clear();
    this.thumbnailCache = {};
    await StorageAdapter.set(THUMBNAIL_KEY, {});
    // Clearing the cache does not automatically start hundreds of new screenshots.
    this.settings.thumbnails.autoPaused = true;
    this.settings.thumbnails.autoPauseReason = 'cache-cleared';
    this.posterQueueState = 'stopped';
    await this.saveSettings();
    this.renderMain(); this.renderSettingsSummaries();
    this.renderPosterTask(); this.showToast('已清除海报缓存，可按需重新生成');
  },


  thumbnailCacheStats(cache = this.thumbnailCache) {
    let entries = 0;
    let bytes = 0;
    const records = new Map();
    for (const [key, value] of Object.entries(cache || {})) {
      if (key === '__schemaVersion' || !value || typeof value !== 'object') continue;
      entries += 1;
      const recordKey = String(value.key || value.bookmarkId || value.url || key);
      const previous = records.get(recordKey) || 0;
      const size = thumbnailRecordBytes(value, this.thumbnailBytesCache);
      if (size > previous) {
        bytes += size - previous;
        records.set(recordKey, size);
      }
    }
    return { entries, records: records.size, bytes };
  },


  pruneThumbnailCacheEntries(cache = this.thumbnailCache) {
    const source = cache || {};
    const next = {};
    if (source.__schemaVersion) next.__schemaVersion = source.__schemaVersion;
    const entries = Object.entries(source)
      .filter(([key, value]) => key !== '__schemaVersion' && value && typeof value === 'object')
      .sort((a, b) => Number(b[1].generatedAt || b[1].screenshotFailedAt || 0) - Number(a[1].generatedAt || a[1].screenshotFailedAt || 0));
    const groups = new Map();
    for (const entry of entries) {
      const [key, value] = entry;
      const recordKey = String(value.key || value.bookmarkId || value.url || key);
      if (!groups.has(recordKey)) groups.set(recordKey, []);
      groups.get(recordKey).push(entry);
    }
    // Sizes come from the payload strings directly. Serialising every group just
    // to measure it used to cost ~0.5s per save on a 1000-bookmark cache, and a
    // save happens after every captured poster.
    let bytes = next.__schemaVersion ? String(next.__schemaVersion).length : 0;
    let kept = 0;
    let removed = 0;
    for (const group of groups.values()) {
      let groupBytes = 0;
      for (const [, value] of group) groupBytes = Math.max(groupBytes, thumbnailRecordBytes(value, this.thumbnailBytesCache));
      if (kept + group.length > THUMBNAIL_CACHE_ENTRY_LIMIT || bytes + groupBytes > THUMBNAIL_CACHE_BYTES_LIMIT) {
        removed += group.length;
        continue;
      }
      for (const [key, value] of group) next[key] = value;
      kept += group.length;
      bytes += groupBytes;
    }
    return { cache: next, removed, bytes };
  },

  async pruneThumbnailCache(options = {}) {
    const before = this.thumbnailCacheStats();
    const schemaBytes = this.thumbnailCache.__schemaVersion ? String(this.thumbnailCache.__schemaVersion).length : 0;
    if (options.onlyIfOverLimit && before.entries <= THUMBNAIL_CACHE_ENTRY_LIMIT && before.bytes + schemaBytes <= THUMBNAIL_CACHE_BYTES_LIMIT) return;
    const pruned = this.pruneThumbnailCacheEntries();
    let removedKeys;
    if (this.posterStore) {
      const kept = new Set(Object.values(pruned.cache).map((record) => record?.key).filter(Boolean));
      removedKeys = new Set(Object.values(this.thumbnailCache).map((record) => record?.key).filter((key) => key && !kept.has(key)));
      if (removedKeys.size) await this.posterStore.remove([...removedKeys]);
    } else await StorageAdapter.set(THUMBNAIL_KEY, pruned.cache);
    this.thumbnailCache = pruned.cache;
    if (removedKeys?.size) this.patchCardsForPosterKeys(removedKeys);
    clearTimeout(this.thumbnailCacheSaveTimer); this.thumbnailCacheDirty = false;
    this.renderSettingsSummaries();
    if (!options.silent) this.showToast(pruned.removed ? `已清理 ${pruned.removed} 条旧缓存` : `缓存无需清理，当前约 ${formatBytes(before.bytes)}`);
  },


  renderPosterTask(payload = {}) {
    const task = $('#posterTask');
    if (!task) return;
    const running = this.posterQueueRunning;
    const stopped = this.posterQueueState === 'stopped';
    const paused = this.posterQueueState === 'paused';
    const permissionRequired = stopped && this.settings.thumbnails?.autoPauseReason === 'permission';
    const cacheCleared = stopped && this.settings.thumbnails?.autoPauseReason === 'cache-cleared';
    task.hidden = payload.show === false || !(running || stopped || payload.show);
    task.classList?.toggle('is-running', running && !paused);
    task.classList?.toggle('is-stopped', stopped);
    const done = payload.done ?? this.posterStats.done;
    const total = payload.total ?? this.posterStats.total;
    const eta = running && !paused ? this.posterEtaText() : '';
    const detailParts = [];
    if (payload.text && !paused) detailParts.push(payload.text);
    if (total) detailParts.push(`${done} / ${total}`);
    if (eta) detailParts.push(eta);
    $('#posterTaskTitle').textContent = permissionRequired ? '截图等待授权' : cacheCleared ? '海报缓存已清空' : stopped ? '自动海报已停止' : paused ? '海报任务已暂停' : (payload.title || '按需生成海报');
    $('#posterTaskDetail').textContent = permissionRequired
      ? '需要允许网页访问和截图，授权后继续'
      : stopped
        ? ({ interrupted: '截图页面发生切换，点击继续可重新生成', storage: '缓存保存失败，检查本机存储空间后再继续' }[this.settings.thumbnails?.autoPauseReason] || '继续后只处理屏幕附近的卡片')
        : (detailParts.join(' · ') || `${done} / ${total}`);
    $('#posterTaskProgress').value = payload.pct ?? (total ? done / total * 100 : 0);
    $('#posterPauseBtn').textContent = permissionRequired ? '授权并继续' : paused || stopped ? '继续' : '暂停';
    $('#posterPauseBtn').hidden = !running && !stopped;
    $('#posterStopBtn').hidden = !running || stopped;
    this.syncQuickCaptureButton?.();
  },

  renderEmptyState() {
    const constrained = Boolean(this.query || this.filter !== 'all' || this.currentFolderId !== 'all');
    const action = constrained
      ? '<button type="button" class="primary" id="emptyResetBtn">清除搜索和筛选</button>'
      : '<button type="button" class="ghost" id="emptyRefreshBtn">重新同步书签</button>';
    return `<div class="empty-state"><div class="empty-icon">□</div><h3>没有找到书签</h3><p>${constrained ? '当前条件下没有结果，可以一键回到全部书签。' : '浏览器里暂时没有可展示的书签。'}</p>${action}</div>`;
  },

  bindEmptyStateEvents() {
    $('#emptyResetBtn')?.addEventListener('click', () => {
      this.clearSelection();
      this.query = '';
      this.filter = 'all';
      this.currentFolderId = 'all';
      const search = $('#searchInput');
      if (search) search.value = '';
      const filter = $('#filterSelect');
      if (filter) filter.value = 'all';
      this.syncSearchControls();
      this.syncToolbarSelects();
      this.pendingViewTransition = true;
      this.render();
      this.syncAppHistory({ view: 'all', modal: this.currentManagedModal() }, { replace: true });
    });
    $('#emptyRefreshBtn')?.addEventListener('click', () => $('#refreshBtn')?.click());
  },

  getVisibleBookmarks() {
    const alreadySorted = this.currentFolderId === 'all' && this.sortBy === 'recent';
    let list = alreadySorted ? this.bookmarksInRecentOrder() : this.bookmarks;
    if (this.currentFolderId === 'duplicates') {
      list = list.filter((b) => this.duplicateBookmarkIds.has(String(b.id)));
    } else if (this.currentFolderId === 'recent') {
      list = this.bookmarksInRecentOrder().slice(0, 80);
    } else if (this.currentFolderId === 'unfiled') {
      list = list.filter((b) => this.unfiledBookmarkIds.has(String(b.id)));
    } else if (this.currentFolderId === 'ai-pending') {
      list = list.filter((b) => this.aiRecommendations[b.id]?.status === 'pending');
    } else if (this.currentFolderId !== 'all') {
      list = this.bookmarksInFolder(this.currentFolderId);
    }
    const q = this.query.toLowerCase();
    if (q) list = list.filter((b) => (b.searchText || `${b.title} ${b.url} ${b.domain} ${b.folderPath}`.toLowerCase()).includes(q));
    if (this.filter === 'with-ai') list = list.filter((b) => this.aiRecommendations[b.id]);
    if (this.filter === 'no-ai') list = list.filter((b) => !this.aiRecommendations[b.id]);
    if (this.filter === 'duplicates') {
      list = list.filter((b) => this.duplicateBookmarkIds.has(String(b.id)));
    }
    if (this.filter === 'domain-github') list = list.filter((b) => /github\.com$/.test(b.domain));
    if (!alreadySorted) return this.sortBookmarks(list);
    return list === this.recentBookmarks ? list.slice() : list;
  },

  bookmarksInFolder(folderId) {
    const folder = this.folderMap.get(String(folderId));
    if (!folder?.bookmarkCount) return [];
    return this.bookmarks.slice(folder.bookmarkStart, folder.bookmarkStart + folder.bookmarkCount);
  },

  bookmarksInRecentOrder() {
    if (this.recentBookmarkSource !== this.bookmarks) {
      this.recentBookmarks = [...this.bookmarks].sort((a, b) => (b.dateAdded || 0) - (a.dateAdded || 0));
      this.recentBookmarkSource = this.bookmarks;
    }
    return this.recentBookmarks;
  },

  sortBookmarks(list) {
    const sorted = [...list];
    if (this.sortBy === 'title') sorted.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    else if (this.sortBy === 'domain') sorted.sort((a, b) => (a.domain || '').localeCompare(b.domain || ''));
    else if (this.sortBy === 'folder') sorted.sort((a, b) => (a.folderPath || '').localeCompare(b.folderPath || ''));
    else if (this.sortBy === 'ai') sorted.sort((a, b) => (this.aiRecommendations[b.id]?.confidence || 0) - (this.aiRecommendations[a.id]?.confidence || 0));
    else sorted.sort((a, b) => (b.dateAdded || 0) - (a.dateAdded || 0));
    return sorted;
  },

  getCurrentTitle() {
    const smart = {
      all: { title: '全部书签' },
      duplicates: { title: '重复书签' },
      recent: { title: '最近添加' },
      unfiled: { title: '未分类书签' },
      'ai-pending': { title: 'AI 建议待确认' }
    };
    return smart[this.currentFolderId] || this.folderMap.get(String(this.currentFolderId)) || { title: '书签海报墙' };
  },

  toggleSelect(id, extendRange = false) {
    const key = String(id);
    if (extendRange && this.selectionAnchorId) {
      // Only cards actually on the wall can join a shift range: progressive
      // rendering may not have inserted the later batches yet.
      const renderedIds = this.renderedBookmarkIds.filter((id) => this.cardElementById.has(String(id)));
      const start = renderedIds.indexOf(String(this.selectionAnchorId));
      const end = renderedIds.indexOf(key);
      if (start >= 0 && end >= 0) {
        const [from, to] = start < end ? [start, end] : [end, start];
        renderedIds.slice(from, to + 1).forEach((rangeId) => {
          this.selectedIds.add(rangeId);
          this.syncCardSelection(rangeId, true);
        });
        this.renderBulkBar();
        return;
      }
    }
    const selected = !this.selectedIds.has(key);
    if (selected) this.selectedIds.add(key);
    else this.selectedIds.delete(key);
    this.selectionAnchorId = key;
    this.syncCardSelection(key, selected);
    this.renderBulkBar();
  },

  clearSelection() {
    const ids = [...this.selectedIds];
    this.selectedIds.clear();
    this.selectionAnchorId = '';
    ids.forEach((id) => this.syncCardSelection(id, false));
    this.renderBulkBar();
  },

  syncCardSelection(id, selected) {
    const card = this.cardElementById.get(String(id));
    if (!card) return;
    const dot = $('.select-dot', card);
    clearTimeout(this.cardMotionTimers.get(String(id)));
    card.classList.remove('just-selected', 'just-deselected');
    card.classList.toggle('selected', selected);
    card.classList.add(selected ? 'just-selected' : 'just-deselected');
    if (dot) {
      dot.classList.toggle('on', selected);
      dot.textContent = selected ? '✓' : '';
      dot.setAttribute('aria-pressed', String(selected));
      dot.setAttribute('aria-label', selected ? '取消选择书签' : '选择书签');
    }
    const timer = setTimeout(() => {
      card.classList.remove('just-selected', 'just-deselected');
      this.cardMotionTimers.delete(String(id));
    }, 420);
    this.cardMotionTimers.set(String(id), timer);
  },

  pressElement(el) {
    if (!el) return;
    el.classList.remove('is-pressing');
    void el.offsetWidth;
    el.classList.add('is-pressing');
    setTimeout(() => el.classList.remove('is-pressing'), 220);
  },

  renderBulkBar() {
    const has = this.selectedIds.size > 0;
    $('#bulkBar').classList.toggle('show', has);
    $('#selectedCount').textContent = this.t('selectedCount', { count: this.selectedIds.size });
    $('#bulkAiBtn').style.display = this.settings.ai.enabled ? '' : 'none';
    $('#grid')?.classList.toggle('is-organizing', this.organizing || has);
    const label = $('#manageSelectionBtn span:last-child');
    if (label) label.textContent = this.organizing || has ? '结束选择' : '选择书签';
  },

  renderAiVisibility() {
    const entry = $('#aiPendingEntry');
    if (entry) entry.hidden = !this.settings.ai.enabled || !this.bookmarks.some((bookmark) => this.aiRecommendations[bookmark.id]?.status === 'pending');
  },


  async moveBookmarks(ids, parentId, options = {}) {
    const valid = [...new Set((ids || []).filter(Boolean).map(String))]
      .filter((id) => this.bookmarkById.has(id) && String(this.bookmarkById.get(id).parentId) !== String(parentId));
    const createdFolders = options.createdFolders || [];
    if ((!valid.length && !createdFolders.length) || !parentId) {
      this.showToast('所选书签已在目标文件夹中，或已不存在');
      return false;
    }
    if (!options.skipBackup && !(await this.ensureSafetyBackupBeforeOrganize('移动书签'))) return false;
    const before = valid.map((id) => this.bookmarkById.get(String(id))).filter(Boolean)
      .map((b) => ({ id: b.id, parentId: b.parentId, index: b.index }));
    const moved = [];
    let failed = 0;
    for (const item of before) {
      try {
        await this.adapter.move(item.id, { parentId: String(parentId) });
        moved.push(item);
      } catch (error) {
        failed += 1;
        console.warn('unable to move bookmark', item.id, error);
      }
    }
    if (moved.length || createdFolders.length) this.pushUndoAction({ type: 'move', items: moved, createdFolders });
    await this.loadBookmarks();
    this.selectedIds.clear();
    this.render();
    if (moved.length) this.showUndo(`已移动 ${moved.length} 个书签${failed ? `，${failed} 个失败` : ''}`);
    else if (createdFolders.length) this.showUndo(`文件夹已创建${failed ? `，${failed} 个书签移动失败` : ''}`);
    else this.showToast('书签移动失败，请确认目标文件夹仍然存在');
    return Boolean(moved.length || createdFolders.length);
  },

  openMoveModal(ids) {
    this.moveTargetIds = ids || [];
    this.creatingFolderOnly = !this.moveTargetIds.length;
    this.newFolderParentId = this.folderMap.has(String(this.currentFolderId)) ? String(this.currentFolderId) : String(this.folders[0]?.id || '');
    this.openModal('#moveModal');
    $('#folderSearch').value = '';
    $('#newFolderName').value = '';
    $('#moveModalTitle').textContent = this.creatingFolderOnly ? '新建文件夹' : '移动到文件夹';
    $('#moveCreateBtn').textContent = this.creatingFolderOnly ? '新建文件夹' : '新建并移动';
    this.renderMoveList();
  },

  renderMoveList() {
    const q = ($('#folderSearch').value || '').toLowerCase();
    const folders = this.folders.filter((f) => !q || `${f.title} ${f.path}`.toLowerCase().includes(q));
    const parent = this.folderMap.get(String(this.newFolderParentId));
    $('#newFolderParent').textContent = `新文件夹位置：${parent?.path || '请选择文件夹'}${this.creatingFolderOnly ? '（点击列表可更改）' : ''}`;
    $('#folderList').innerHTML = folders.map((f) => `<button class="folder-choice" data-id="${escapeHtml(f.id)}"${this.creatingFolderOnly ? ` aria-pressed="${String(f.id) === this.newFolderParentId}"` : ''}><span>${iconSvg('folder')}</span><strong>${escapeHtml(f.title)}</strong><small>${escapeHtml(f.path)}</small></button>`).join('');
    $$('#folderList .folder-choice').forEach((btn) => btn.addEventListener('click', async () => {
      if (this.creatingFolderOnly) {
        this.newFolderParentId = String(btn.dataset.id);
        this.renderMoveList();
        return;
      }
      if (await this.moveBookmarks(this.moveTargetIds, btn.dataset.id)) this.closeModal('#moveModal');
    }));
  },

  async createFolderAndMove() {
    if (this.folderCreationRunning) return;
    const title = ($('#newFolderName').value || '').trim();
    if (!title) { this.showToast('请先输入新文件夹名称'); return; }
    const parentId = this.newFolderParentId;
    if (!parentId || !this.folderMap.has(String(parentId))) { this.showToast('请先选择有效的上级文件夹'); return; }
    this.folderCreationRunning = true;
    try {
      if (!(await this.ensureSafetyBackupBeforeOrganize('新建文件夹'))) return;
      const folder = await this.adapter.create({ parentId: String(parentId), title });
      await this.moveBookmarks(this.moveTargetIds, folder.id, { skipBackup: true, createdFolders: [{ id: String(folder.id), parentId: String(parentId), title }] });
      $('#newFolderName').value = '';
      this.closeModal('#moveModal');
    } catch (error) {
      console.warn('unable to create folder', error);
      this.showToast(`新建文件夹失败：${error?.message || error}`);
    } finally {
      this.folderCreationRunning = false;
    }
  },

  async deleteSelected() {
    const ids = [...this.selectedIds].filter((id) => this.bookmarkById.has(String(id)));
    if (!ids.length) return;
    if (!(await this.ensureSafetyBackupBeforeOrganize('删除书签'))) return;
    if (!confirm(`确认删除 ${ids.length} 个书签？删除后可在本页面立即撤销。`)) return;
    const deleted = ids.map((id) => this.bookmarkById.get(String(id))).filter(Boolean);
    const removed = [];
    let failed = 0;
    for (const item of deleted) {
      try {
        await this.adapter.remove(item.id);
        removed.push(item);
      } catch (error) {
        failed += 1;
        console.warn('unable to delete bookmark', item.id, error);
      }
    }
    if (removed.length) this.pushUndoAction({ type: 'delete', items: removed });
    this.selectedIds.clear();
    await this.loadBookmarks();
    this.render();
    if (removed.length) this.showUndo(`已删除 ${removed.length} 个书签${failed ? `，${failed} 个失败` : ''}`);
    else this.showToast('书签删除失败，请同步后重试');
  },

  async undo() {
    const action = this.undoStack.at(-1);
    if (!action || this.undoRunning) return;
    this.undoRunning = true;
    this.updateUndoControl();
    try {
      // Save the latest checkpoint before retrying any native bookmark changes.
      await this.persistUndoStack();
      const items = [...action.items];
      if (action.type === 'ai-apply') items.reverse();
      else if (action.type === 'delete' || action.type === 'move') items.sort((a, b) => Number(a.index || 0) - Number(b.index || 0));
      for (const item of items) {
        try {
          if (action.type === 'move') await this.adapter.move(item.id, { parentId: String(item.parentId), index: item.index });
          if (action.type === 'delete') {
            const restored = await this.adapter.create({ parentId: String(item.parentId), index: item.index, title: item.title, url: item.url });
            // Native bookmark IDs change when a deleted bookmark is recreated.
            for (const older of this.undoStack) {
              if (older === action) continue;
              for (const previous of older.items || []) if (String(previous.id) === String(item.id)) previous.id = restored.id;
            }
          }
          if (action.type === 'update') await this.adapter.update(item.id, { title: item.title, url: item.url });
          if (action.type === 'ai-apply') {
            if (item.moved) {
              await this.adapter.move(item.id, { parentId: String(item.parentId), index: item.index });
              item.moved = false;
              await this.persistUndoStack();
            }
            if (item.renamed) {
              await this.adapter.update(item.id, { title: item.title, url: item.url });
              item.renamed = false;
            }
          }
          action.items = action.items.filter((pending) => pending !== item);
        } catch (error) {
          console.warn('unable to restore bookmark; retained for retry', item.id, error);
        }
        await this.persistUndoStack();
      }
      if (!action.items.length) {
        for (const folder of [...(action.createdFolders || [])].reverse()) {
          try {
            await this.adapter.remove(folder.id);
            action.createdFolders = action.createdFolders.filter((pending) => pending !== folder);
          } catch (error) {
            console.warn('unable to remove AI-created folder during undo', folder.id, error);
          }
          await this.persistUndoStack();
        }
      }
      const remaining = action.items.length + (action.createdFolders || []).length;
      if (!remaining) {
        // Retain an empty checkpoint in memory if saving stack removal fails.
        // Retrying it must not replay already restored bookmarks.
        await this.persistUndoStack(this.undoStack.filter((entry) => entry !== action));
        this.undoStack.splice(this.undoStack.indexOf(action), 1);
      } else await this.persistUndoStack();
      await this.loadBookmarks();
      this.render();
      if (remaining) this.showUndo(`仍有 ${remaining} 项未恢复，可重试撤销；原文件夹可能已删除或书签已变更`);
      else {
        this.showToast('已撤销上一步操作');
        $('#undoToast')?.classList.remove('show');
      }
    } catch (error) {
      console.warn('undo checkpoint failed', error);
      this.showUndo('撤销未完成，请重试；恢复进度可能尚未保存，请暂勿关闭页面');
    } finally {
      this.undoRunning = false;
      this.updateUndoControl();
    }
  },

  async loadPersistedUndoStack() {
    const raw = await StorageAdapter.get(UNDO_KEY, []);
    const now = Date.now();
    return (Array.isArray(raw) ? raw : [])
      .filter((action) => action?.type && now - Number(action.createdAt || 0) <= UNDO_TTL_MS)
      .slice(-UNDO_STACK_LIMIT);
  },

  pushUndoAction(action) {
    const stored = { ...action, createdAt: Date.now() };
    this.undoStack = [...(this.undoStack || []), stored].slice(-UNDO_STACK_LIMIT);
    this.updateUndoControl();
    this.persistUndoStack().catch((err) => {
      console.warn('unable to persist undo stack', err);
      this.showToast('操作已完成，但撤销记录未能保存；请暂勿关闭页面');
    });
  },

  async persistUndoStack(stack = this.undoStack) {
    const snapshot = structuredClone((stack || []).slice(-UNDO_STACK_LIMIT));
    const write = (this.undoPersistQueue || Promise.resolve()).catch(() => {}).then(() => StorageAdapter.set(UNDO_KEY, snapshot));
    this.undoPersistQueue = write;
    await write;
  },

  updateUndoControl() {
    const button = $('#undoLastBtn');
    if (button) {
      button.hidden = !this.bookmarksLoaded || !this.undoStack?.length;
      button.disabled = Boolean(this.undoRunning);
    }
  },

  showUndo(message) {
    $('#undoMessage').textContent = message;
    $('#undoToast').classList.add('show');
    clearTimeout(this.undoTimer);
    this.undoTimer = setTimeout(() => $('#undoToast').classList.remove('show'), 8000);
  },

  openEdit(id, options = {}) {
    const b = this.bookmarkById.get(String(id));
    if (!b) return;
    this.editingId = id;
    $('#editTitle').value = b.title || '';
    $('#editUrl').value = b.url || '';
    $('#editFolderPath').textContent = b.folderPath || '未分类';
    const openBtn = $('#editOpenBtn');
    if (openBtn) {
      if (isSafeBookmarkUrl(b.url)) {
        openBtn.href = b.url;
        openBtn.removeAttribute?.('aria-disabled');
      } else {
        // This anchor has target="_blank": leaving href="#" opens a second copy
        // of the extension. Remove the link entirely for unsafe URLs.
        openBtn.removeAttribute?.('href');
        openBtn.setAttribute?.('aria-disabled', 'true');
      }
    }
    const rec = this.aiRecommendations[id];
    $('#editAiBox').innerHTML = rec && this.settings.ai.enabled ? `<div class="ai-detail"><strong>AI 建议</strong><p>移动到：${escapeHtml(rec.suggestedFolder || '—')}</p><p>置信度：${escapeHtml(String(clampNumber(rec.confidence, 0, 100, 0)))}%</p><p>${escapeHtml(rec.reason || '')}</p><button class="primary small" id="applyOneAiBtn">应用该建议</button></div>` : '<p class="muted">暂无 AI 建议。</p>';
    this.renderEditPreview(b);
    const opened = options.fromCard ? this.openEditWithMorph(options.fromCard) : false;
    if (!opened) this.openModal('#editModal');
    $('#applyOneAiBtn')?.addEventListener('click', () => this.applyRecommendation(id));
  },

  renderEditPreview(bookmark) {
    const preview = $('#editPreview');
    const img = $('#editPreviewImg');
    const tag = $('#editPreviewTag');
    if (!preview || !img) return;
    const thumb = this.getThumbnailForBookmark(bookmark);
    const src = thumb && thumb.status !== 'failed' ? this.thumbnailImageSrc(thumb) : '';
    preview.hidden = !src;
    if (!src) {
      img.removeAttribute('src');
      if (tag) tag.textContent = '';
      return;
    }
    img.src = src;
    img.alt = bookmark.title || '';
    if (tag) tag.textContent = this.thumbnailSourceLabel(thumb) || '';
  },

  // Card cover flies into the dialog preview; the dialog itself fades with the
  // root snapshot. Returns false when the browser or the card cannot support it.
  openEditWithMorph(card) {
    const shot = card?.querySelector?.('.poster-shot');
    const motion = this.motion;
    if (!shot || !motion) return false;
    const modal = $('#editModal');
    // Re-opening an already visible dialog would put the same name on the card
    // cover and the preview at once, so that case keeps the plain update.
    if (!modal || modal.classList.contains('show')) return false;
    return motion.runMorph({
      modal,
      source: shot,
      direction: 'open',
      cause: 'edit-open',
      update: () => {
        modal.classList.add('motion-instant');
        this.openModal('#editModal', { immediate: true });
        motion.afterSettled(() => modal.classList.remove('motion-instant'));
      }
    });
  },

  async saveEdit() {
    const id = this.editingId;
    const old = this.bookmarkById.get(String(id));
    if (!id || !old) return;
    const title = $('#editTitle').value.trim() || old.title;
    const url = $('#editUrl').value.trim() || old.url;
    if (!isSafeBookmarkUrl(url)) {
      this.showToast('仅支持保存 http/https 链接');
      return;
    }
    if (!(await this.ensureSafetyBackupBeforeOrganize('编辑书签'))) return;
    try {
      await this.adapter.update(id, { title, url });
    } catch (error) {
      console.warn('unable to update bookmark', id, error);
      this.showToast(`书签保存失败：${error?.message || error}`);
      return;
    }
    this.pushUndoAction({ type: 'update', items: [{ id, title: old.title, url: old.url }] });
    await this.loadBookmarks();
    this.closeModal('#editModal');
    this.render();
    this.showUndo('已更新书签信息');
  },

  async deleteFromEdit() {
    if (!this.editingId) return;
    this.selectedIds = new Set([this.editingId]);
    this.closeModal('#editModal');
    await this.deleteSelected();
  },

  openAiConfirm(mode) {
    if (!this.settings.ai.enabled) {
      this.openSettings({ tab: 'ai' });
      this.showToast(this.t('aiSettingsToast'));
      return;
    }
    const targets = mode === 'selected' ? [...this.selectedIds].map((id) => this.bookmarkById.get(String(id))).filter(Boolean) : this.getVisibleBookmarks();
    const hasSaved = Object.values(this.aiRecommendations).some((rec) => rec.status === 'pending' && this.bookmarkById.has(String(rec.bookmarkId)));
    if (!targets.length && !hasSaved) { this.showToast(this.t('empty')); return; }
    if (this.aiRunning) { this.showToast('AI 预整理正在后台进行，请等待完成'); return; }
    this.aiTargets = [...new Map(targets.map((bookmark) => [String(bookmark.id), bookmark])).values()];
    this.openModal('#aiModal');
    this.renderAiConfirm();
  },

  async clearAiRecommendations() {
    if (!confirm('确认清除所有 AI 推荐记录？')) return;
    this.aiRecommendations = {};
    this.aiCurrentResultIds.clear();
    await StorageAdapter.set(AI_KEY, {});
    this.render();
    this.showToast('已清除 AI 推荐记录');
  },

  exportBackup(options = {}) {
    const includeApiKey = Boolean(options.includeApiKey ?? $('#includeApiKeyInSettingsExport')?.checked);
    if (includeApiKey && this.settings.ai?.apiKey && !confirm('导出的插件设置将包含 AI API Key。请只在迁移到可信设备时使用，是否继续？')) return;
    const data = {
      exportedAt: new Date().toISOString(),
      appVersion: APP_VERSION,
      type: 'plugin-settings',
      secretsIncluded: includeApiKey,
      settings: this.settingsForExport({ includeApiKey }),
      aiRecommendations: this.aiRecommendations,
      thumbnailCacheCount: Object.keys(this.thumbnailCache || {}).length,
      bookmarksCount: this.bookmarks.length
    };
    this.downloadTextFile(`bookmark-poster-wall-settings-${timestampForFile()}.json`, JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
    this.showToast(includeApiKey ? '已导出插件设置（包含 API Key）' : '已导出插件设置（API Key 已脱敏）');
  },

  settingsForExport(options = {}) {
    const settings = structuredClone(this.settings || {});
    if (!options.includeApiKey && settings.ai) {
      settings.ai.apiKey = settings.ai.apiKey ? '[redacted-local-only]' : '';
      settings.ai.apiKeyRedacted = Boolean(this.settings?.ai?.apiKey);
    }
    return settings;
  },

  async exportAllBookmarks(format = 'html', options = {}) {
    const tree = await this.adapter.getTree();
    const flat = BookmarkUtils.flattenTree(tree);
    const stamp = timestampForFile();
    if (format === 'json') {
      const data = {
        exportedAt: new Date().toISOString(),
        appVersion: APP_VERSION,
        type: 'all-browser-bookmarks',
        restoreHint: '这是完整 JSON 备份，适合开发者审查；如需导回浏览器，优先使用同次导出的 HTML 文件。',
        bookmarksCount: flat.bookmarks.length,
        foldersCount: flat.folders.length,
        tree
      };
      this.downloadTextFile(`browser-bookmarks-backup-${stamp}.json`, JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
      await this.markBookmarkBackup('json');
      if (!options.silent) this.showToast(`已导出全部书签 JSON 备份（${flat.bookmarks.length} 个书签）`);
      return;
    }
    const html = this.buildBookmarksHtml(tree);
    this.downloadTextFile(`browser-bookmarks-backup-${stamp}.html`, html, 'text/html;charset=utf-8');
    await this.markBookmarkBackup('html');
    if (!options.silent) this.showToast(`已导出可导回浏览器的 HTML 书签备份（${flat.bookmarks.length} 个书签）`);
  },

  buildBookmarksHtml(tree) {
    const created = Math.floor(Date.now() / 1000);
    const lines = [
      '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
      '<!-- This is an automatically generated file. It will be read and overwritten. DO NOT EDIT! -->',
      '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
      '<TITLE>Bookmarks</TITLE>',
      '<H1>Bookmarks</H1>',
      '<DL><p>'
    ];
    const walk = (nodes, depth = 1) => {
      const pad = '    '.repeat(depth);
      for (const node of nodes || []) {
        if (node.url) {
          const addDate = Math.floor((node.dateAdded || Date.now()) / 1000);
          lines.push(`${pad}<DT><A HREF="${escapeAttr(node.url)}" ADD_DATE="${addDate}">${escapeHtml(node.title || node.url)}</A>`);
        } else {
          const title = node.title || '未命名文件夹';
          const addDate = Math.floor((node.dateAdded || Date.now()) / 1000);
          lines.push(`${pad}<DT><H3 ADD_DATE="${addDate}" LAST_MODIFIED="${created}">${escapeHtml(title)}</H3>`);
          lines.push(`${pad}<DL><p>`);
          walk(node.children || [], depth + 1);
          lines.push(`${pad}</DL><p>`);
        }
      }
    };
    const rootChildren = tree?.[0]?.children || tree || [];
    walk(rootChildren, 1);
    lines.push('</DL><p>');
    return lines.join('\n');
  },

  downloadTextFile(filename, content, type = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  openBookmarkManager() {
    const url = 'chrome://bookmarks/';
    try {
      if (globalThis.chrome?.tabs?.create) {
        chrome.tabs.create({ url }, () => {
          const err = chrome.runtime?.lastError;
          if (err) this.showToast('请手动打开 chrome://bookmarks/ 后导入 HTML 备份');
        });
        return;
      }
    } catch (_) {}
    this.showToast('请手动打开 chrome://bookmarks/ 后导入 HTML 备份');
  },

  async markBookmarkBackup(format) {
    this.settings.safety = this.settings.safety || {};
    this.settings.safety.lastBookmarkExportAt = Date.now();
    this.settings.safety.lastBookmarkExportFormat = format;
    this.settings.onboarding = this.settings.onboarding || {};
    this.settings.onboarding.bookmarkBackupDone = true;
    await this.saveSettings();
    this.renderOnboardingBackupStatus();
    if ($('#lastBookmarkBackupText')) $('#lastBookmarkBackupText').textContent = this.getLastBackupText();
  },

  renderOnboardingBackupStatus() {
    const el = $('#onboardingBackupStatus');
    if (!el) return;
    const last = this.settings.safety?.lastBookmarkExportAt;
    if (last) {
      el.classList.add('ok');
      el.innerHTML = `${iconSvg('shield')} 已完成书签备份：${new Date(last).toLocaleString()}（${this.settings.safety?.lastBookmarkExportFormat || 'html'}）`;
    } else {
      el.classList.remove('ok');
      el.innerHTML = `${iconSvg('shield')} 建议先导出全部书签，确认有备份后再开始移动或删除。`;
    }
  },

  getLastBackupText() {
    const last = this.settings.safety?.lastBookmarkExportAt;
    return last ? `${new Date(last).toLocaleString()}（${this.settings.safety?.lastBookmarkExportFormat || 'html'}）` : '尚未导出';
  },

  async ensureSafetyBackupBeforeOrganize(actionName = '整理书签') {
    if (this.settings.safety?.requireBackupBeforeOrganize === false) return true;
    if (this.settings.safety?.lastBookmarkExportAt) return true;
    const ok = confirm(`在${actionName}前，建议先导出全部书签备份，防止误操作导致书签丢失。\n\n点击“确定”会先导出 HTML 备份，然后继续本次操作；点击“取消”将停止本次操作。`);
    if (!ok) return false;
    await this.exportAllBookmarks('html', { source: 'safety-before-action', silent: true });
    return true;
  },

  getTopModal() {
    return $$('.modal.show:not(.closing)').reverse()[0] || null;
  },

  closeTopModal(modal = this.getTopModal()) {
    if (!modal) return;
    if (modal.id === 'settingsModal') this.closeSettings();
    else if (modal.id === 'onboardingModal') this.closeOnboarding(false);
    else if (modal.id === 'helpModal') this.closeHelp();
    else this.closeModal(`#${modal.id}`);
  },

  getFocusableElements(root) {
    if (!root) return [];
    return $$('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', root)
      .filter((element) => {
        if (element.hidden || element.getAttribute('aria-hidden') === 'true') return false;
        const style = globalThis.getComputedStyle?.(element);
        if (style?.display === 'none' || style?.visibility === 'hidden') return false;
        return !element.getClientRects || element.getClientRects().length > 0;
      });
  },

  focusModal(modal) {
    if (!modal || !modal.classList.contains('show')) return;
    const target = $('[data-initial-focus]', modal) || this.getFocusableElements(modal)[0] || modal;
    if (target === modal && !modal.hasAttribute('tabindex')) modal.setAttribute('tabindex', '-1');
    target.focus?.({ preventScroll: true });
  },

  trapModalFocus(event, modal) {
    const focusable = this.getFocusableElements(modal);
    if (!focusable.length) {
      event.preventDefault();
      this.focusModal(modal);
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  },

  restoreModalFocus(selector) {
    const target = this.modalReturnFocus.get(selector);
    this.modalReturnFocus.delete(selector);
    const nextModal = this.getTopModal();
    if (nextModal) {
      if (target?.isConnected && nextModal.contains(target)) target.focus?.({ preventScroll: true });
      else this.focusModal(nextModal);
      return;
    }
    if (target?.isConnected && !target.closest?.('.modal.closing')) target.focus?.({ preventScroll: true });
  },

  openModal(selector, options = {}) {
    const modal = $(selector);
    if (!modal) return;
    clearTimeout(this.modalCloseTimers[selector]);
    const active = document.activeElement;
    if (active && active !== document.body && !modal.contains(active)) this.modalReturnFocus.set(selector, active);
    modal.classList.remove('closing');
    modal.classList.add('show');
    modal.setAttribute('aria-hidden', 'false');
    if (options.immediate) modal.offsetHeight;
    if (options.focus !== false) {
      const focus = () => this.focusModal(modal);
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus);
      else setTimeout(focus, 0);
    }
  },

  closeModal(selector, options = {}) {
    const modal = $(selector);
    if (!modal || !modal.classList.contains('show')) return;
    if (selector === '#editModal' && options.morph !== false && !options.immediate && this.closeEditWithMorph(modal)) return;
    if (selector === '#captureScopeModal') {
      this.captureScopeTargets = null;
      if (modal.dataset.fromSettings === 'true') $('#settingsModal').inert = false;
      if (!options.startingCapture) this.scheduleViewportWork();
    }
    clearTimeout(this.modalCloseTimers[selector]);
    if (options.immediate) {
      modal.classList.remove('show', 'closing');
      modal.setAttribute('aria-hidden', 'true');
      this.restoreModalFocus(selector);
      return;
    }
    modal.classList.add('closing');
    this.modalCloseTimers[selector] = setTimeout(() => {
      modal.classList.remove('show', 'closing');
      modal.setAttribute('aria-hidden', 'true');
      this.restoreModalFocus(selector);
    }, 180);
  },

  closeEditWithMorph(modal) {
    const motion = this.motion;
    if (!motion) return false;
    const preview = modal.querySelector('[data-motion-poster]');
    if (!preview || preview.hidden) return false;
    const card = this.cardElementById.get(String(this.editingId));
    const shot = card?.querySelector?.('.poster-shot');
    if (!shot || !shot.isConnected) return false;
    return motion.runMorph({
      modal,
      source: shot,
      direction: 'close',
      cause: 'edit-close',
      update: () => {
        modal.classList.add('motion-instant');
        // Skip the 180ms CSS close: the snapshot is already showing the dialog.
        this.closeModal('#editModal', { immediate: true });
        motion.afterSettled(() => modal.classList.remove('motion-instant'));
      }
    });
  },
  showFatalError(err) {
    const grid = $('#grid');
    if (grid) grid.innerHTML = `<div class="empty-state"><div class="empty-icon">!</div><h3>书签加载失败</h3><p>${escapeHtml(err?.message || err || '未知错误')}</p><p>请在扩展详情页确认已授予 bookmarks 权限，然后点击右上角刷新。</p></div>`;
    this.showToast(`书签加载失败：${err?.message || err}`);
  },
  showToast(message) {
    $('#toast').textContent = message;
    $('#toast').classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 3000);
  }
};

// Keep the existing in-memory aliases and legacy cache readable, but persist
// each image payload once. Metadata remains small and independently addressable.
function thumbnailRecordBytes(record, cache) {
  if (!record || typeof record !== 'object') return 0;
  const known = cache && cache.get(record);
  if (known !== undefined) return known;
  const payload = typeof record.dataUrl === 'string'
    ? record.dataUrl
    : (typeof record.imageUrl === 'string' ? record.imageUrl : '');
  const meta = (record.url?.length || 0) + (record.domain?.length || 0)
    + (record.source?.length || 0) + (record.failedReason?.length || 0);
  const bytes = (Number.isFinite(record.bytes) ? record.bytes : payload.length) + meta + 160;
  if (cache) cache.set(record, bytes);
  return bytes;
}

function encodeThumbnailCache(cache) {
  const images = [];
  const imageIds = new Map();
  const entries = Object.entries(cache || {}).map(([key, record]) => {
    if (!record || typeof record !== 'object' || !record.dataUrl) return [key, record];
    if (!imageIds.has(record.dataUrl)) {
      imageIds.set(record.dataUrl, images.length);
      images.push(record.dataUrl);
    }
    const { dataUrl, ...metadata } = record;
    return [key, metadata, imageIds.get(dataUrl)];
  });
  return { format: 'bookmarkwall-images-v1', entries, images };
}

function decodeThumbnailCache(value) {
  if (value?.format !== 'bookmarkwall-images-v1') return value;
  return Object.fromEntries(value.entries.map(([key, record, imageId]) => [
    key, Number.isInteger(imageId) ? { ...record, dataUrl: value.images[imageId] } : record
  ]));
}

function deepMerge(target, source) {
  for (const [key, value] of Object.entries(source || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) target[key] = deepMerge(target[key] || {}, value);
    else target[key] = value;
  }
  return target;
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
}
function escapeAttr(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
function timestampForFile(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}
function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
function shorten(value, max = 32) { const s = String(value || ''); return s.length > max ? `${s.slice(0, max - 1)}…` : s; }
function faviconUrl(url) { const d = BookmarkUtils.getDomain(url); return d ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=64` : ''; }
function siteFaviconUrl(url) {
  return faviconUrl(url);
}
function hashCode(value) {
  const text = String(value || '');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash << 5) - hash + text.charCodeAt(i);
  return Math.abs(hash);
}
function pathFromUrl(url) { try { return new URL(url).pathname; } catch (_) { return ''; } }
function parseJsonArray(content) {
  if (Array.isArray(content)) return content;
  const cleaned = String(content || '').replace(/^```json/i, '').replace(/^```/, '').replace(/```$/, '').trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start < 0 || end <= start) throw new Error('AI 响应中没有可识别的 JSON 数组');
  const parsed = JSON.parse(cleaned.slice(start, end + 1));
  if (!Array.isArray(parsed)) throw new Error('AI 响应不是 JSON 数组');
  return parsed;
}


function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function clampConcurrency(value) {
  return clampNumber(value, 1, MAX_SCREENSHOT_CONCURRENCY, 2);
}

function safeOrigin(url) {
  try {
    return new URL(url).origin;
  } catch (_) {
    return String(url || '');
  }
}

// Network hiccups are worth one retry; a blank page or a strip crop is not.
function isTransientCaptureError(error) {
  const text = String(error?.message || error || '');
  return /timeout|超时|net::|ERR_|Navigation|Target closed|detached|Cannot access|ECONN|socket/i.test(text);
}

function formatEta(ms) {
  const seconds = Math.max(0, Math.round(Number(ms) / 1000));
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `剩约 ${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return rest ? `剩约 ${minutes} 分 ${rest} 秒` : `剩约 ${minutes} 分`;
  const hours = Math.floor(minutes / 60);
  return `剩约 ${hours} 小时 ${minutes % 60} 分`;
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeCaptureTiming({ captureTimeout, captureAfterLoad, captureDelay } = {}) {
  const defaults = DefaultSettings.thumbnails;
  return {
    captureTimeout: clampNumber(captureTimeout ?? defaults.captureTimeout, 1000, 90000, defaults.captureTimeout),
    captureAfterLoad: clampNumber(captureAfterLoad ?? defaults.captureAfterLoad, 0, 30000, defaults.captureAfterLoad),
    captureDelay: clampNumber(captureDelay ?? defaults.captureDelay, 600, 20000, defaults.captureDelay)
  };
}

const ICON_PATHS = {
  sort: '<path d="M4 6h16M4 12h11M4 18h6"/>',
  grid: '<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>',
  bookmark: '<path d="M6 4.5A2.5 2.5 0 0 1 8.5 2h7A2.5 2.5 0 0 1 18 4.5V21l-6-3.2L6 21V4.5z"/><path d="M9 6h6M9 9h5"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="M15 15l4 4"/>',
  star: '<path d="M12 3.8l2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.5-4.8 2.5.9-5.4-3.9-3.8 5.4-.8L12 3.8z"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',
  copy: '<rect x="8" y="8" width="10" height="10" rx="2"/><path d="M6 14H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v1"/>',
  sparkle: '<path d="M12 3l1.2 5.1L18 10l-4.8 1.9L12 17l-1.2-5.1L6 10l4.8-1.9L12 3z"/><path d="M5 15l.6 2.4L8 18l-2.4.6L5 21l-.6-2.4L2 18l2.4-.6L5 15z"/>',
  folder: '<path d="M3.5 6.5A2.5 2.5 0 0 1 6 4h4l2 2h6a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 18 19H6a2.5 2.5 0 0 1-2.5-2.5v-10z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  gear: '<path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"/><path d="M19 12a7.3 7.3 0 0 0-.1-1l2-1.5-2-3.4-2.4 1a7.7 7.7 0 0 0-1.7-1L14.5 3h-5l-.3 3.1a7.7 7.7 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.5a7.3 7.3 0 0 0 0 2l-2 1.5 2 3.4 2.4-1a7.7 7.7 0 0 0 1.7 1l.3 3.1h5l.3-3.1a7.7 7.7 0 0 0 1.7-1l2.4 1 2-3.4-2-1.5c.1-.3.1-.7.1-1z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.8 9a2.4 2.4 0 0 1 4.6 1.1c0 1.7-2.4 2.1-2.4 3.9"/><path d="M12 17h.01"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M5 17l5-5 3 3 2-2 4 4"/>',
  window: '<rect x="4" y="5" width="16" height="14" rx="2.4"/><path d="M4 9h16"/><path d="M8 7h.01M11 7h.01M14 7h.01"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.2 2.4 3.2 5.2 3.2 8.5s-1 6.1-3.2 8.5c-2.2-2.4-3.2-5.2-3.2-8.5S9.8 5.9 12 3.5z"/>',
  warning: '<path d="M12 4l9 16H3L12 4z"/><path d="M12 9v5"/><path d="M12 17h.01"/>',
  crop: '<path d="M6 3v12a3 3 0 0 0 3 3h12"/><path d="M3 6h12a3 3 0 0 1 3 3v12"/><path d="M9 9h6v6H9z"/>',
  document: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v5h5"/><path d="M9 12h6M9 16h6"/>',
  download: '<path d="M12 3v11"/><path d="M7 10l5 5 5-5"/><path d="M5 19h14"/>',
  database: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 10v6"/><path d="M12 7h.01"/>',
  trash: '<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 14h10l1-14"/><path d="M9 7V4h6v3"/>',
  refresh: '<path d="M20 12a8 8 0 0 1-14.7 4.4"/><path d="M4 12A8 8 0 0 1 18.7 7.6"/><path d="M18 4v4h-4M6 20v-4h4"/>',
  undo: '<path d="M9 14l-4-4 4-4"/><path d="M5 10h8a6 6 0 0 1 0 12h-2"/>',
  move: '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/><path d="M4 5h6M4 19h6"/>',
  edit: '<path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="M14 7l3 3"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  minimize: '<path d="M6 12h12"/>',
  expand: '<path d="M8 3H3v5"/><path d="M16 3h5v5"/><path d="M8 21H3v-5"/><path d="M16 21h5v-5"/><path d="M3 3l7 7"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/><path d="M21 21l-7-7"/>',
  shield: '<path d="M12 3l7 3v5c0 4.6-3 8.7-7 10-4-1.3-7-5.4-7-10V6l7-3z"/><path d="M9 12l2 2 4-5"/>',
  eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="3"/>',
  camera: '<path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2l1.2-1.6A1.5 1.5 0 0 1 10.9 3.8h2.2a1.5 1.5 0 0 1 1.2.6L15.5 6h2A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5v-8z"/><circle cx="12" cy="12.5" r="3.2"/>',
  rocket: '<path d="M12 3c3.5 1 6 3.5 7 7l-4 4-5-5 2-6z"/><path d="M8 13l-3 3 3 1 1 3 3-3"/><circle cx="14" cy="8" r="1.5"/>',
};

function iconSvg(name, extraClass = '') {
  const cls = `ui-icon ${extraClass}`.trim();
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS[name] || ICON_PATHS.grid}</svg>`;
}

function installStaticIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    if (!el.dataset.iconInstalled) {
      el.innerHTML = iconSvg(el.dataset.icon);
      el.dataset.iconInstalled = '1';
    }
  });
}

function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function isSafeBookmarkUrl(url) {
  try {
    return /^https?:$/.test(new URL(String(url || '')).protocol);
  } catch (_) { return false; }
}
function safeOpenUrl(url) {
  if (!isSafeBookmarkUrl(url)) return false;
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}
function normalizeDisplayDomain(domain) {
  return String(domain || 'website')
    .replace(/^www\./i, '')
    .replace(/\/$/, '')
    .trim() || 'website';
}

function normalizePosterTitle(title, domain) {
  const cleaned = String(title || '')
    .replace(/\s+/g, ' ')
    .replace(/[｜|·•-]+\s*$/, '')
    .trim();
  return cleaned || domain || '未命名书签';
}

const LOCAL_COVER_PALETTE = [
  { bg0: '#162849', bg1: '#274d8e', accent: '#6ea4ff', muted: 'rgba(226,238,255,.72)', text: '#f8fbff' },
  { bg0: '#251d47', bg1: '#49388c', accent: '#b7a4ff', muted: 'rgba(237,232,255,.72)', text: '#faf8ff' },
  { bg0: '#113433', bg1: '#1d665c', accent: '#6dd8c6', muted: 'rgba(218,248,242,.74)', text: '#f4fffc' },
  { bg0: '#35221a', bg1: '#754731', accent: '#f2b184', muted: 'rgba(255,235,220,.74)', text: '#fffaf5' },
  { bg0: '#1d2738', bg1: '#354863', accent: '#9bb5d9', muted: 'rgba(225,235,248,.72)', text: '#f7faff' },
  { bg0: '#2c1e36', bg1: '#653a6e', accent: '#e5a1dc', muted: 'rgba(249,230,247,.72)', text: '#fff8fe' }
];

function localCoverTheme(domain, title) {
  const seed = hashCode(normalizeDisplayDomain(domain || title));
  return LOCAL_COVER_PALETTE[seed % LOCAL_COVER_PALETTE.length];
}

function domainInitials(text) {
  const clean = String(text || 'W')
    .replace(/^(?:www|cn|zh|en|m|docs|doc|app|blog)\./i, '')
    .replace(/\.[a-z]{2,}$/i, '')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5]+/g, ' ')
    .trim();
  if (!clean) return 'W';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

// Many cards share the same domain and local icon.
const localIconCache = new Map();
function localBookmarkIconDataUri(text) {
  const key = String(text || 'bookmark');
  const cached = localIconCache.get(key);
  if (cached) return cached;
  const initials = domainInitials(text);
  const theme = localCoverTheme(text, initials);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="18" fill="${theme.bg1}"/><rect x="6" y="6" width="52" height="52" rx="14" fill="${theme.bg0}" opacity=".32"/><circle cx="52" cy="12" r="9" fill="${theme.accent}" opacity=".36"/><text x="32" y="39" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="22" font-weight="800" fill="#fff">${initials}</text></svg>`;
  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  if (localIconCache.size > 400) localIconCache.clear();
  localIconCache.set(key, uri);
  return uri;
}


// Local features share explicit dependencies; no remote code or bundler is needed.
App.featureContext = () => ({
  $, $$, APP_VERSION, MAX_SCREENSHOT_CONCURRENCY, STORAGE_KEY, AI_KEY,
  THUMBNAIL_KEY, UNDO_KEY, THUMBNAIL_SCHEMA_VERSION, APP_HISTORY_MARKER, SETTINGS_TABS, POSTER_SESSION_LIMIT,
  POSTER_VISIBLE_LIMIT, SCREENSHOT_RETRY_WINDOW, CAPTURE_TAB_GROUP_TITLE, CAPTURE_TAB_GROUP_COLOR, CAPTURE_ENGINE_VERSION, ProviderTemplates, DefaultSettings,
  StorageAdapter, BookmarkUtils, thumbnailRecordBytes, encodeThumbnailCache, decodeThumbnailCache, deepMerge,
  escapeHtml, escapeAttr, timestampForFile, formatBytes, shorten, faviconUrl,
  siteFaviconUrl, hashCode, pathFromUrl, parseJsonArray, arrayBufferToBase64, clampConcurrency,
  safeOrigin, isTransientCaptureError, formatEta, clampNumber, normalizeCaptureTiming, iconSvg, installStaticIcons,
  delay, isSafeBookmarkUrl, safeOpenUrl, normalizeDisplayDomain, normalizePosterTitle, localCoverTheme,
  domainInitials, localBookmarkIconDataUri
});
BookmarkWallSettings.install(App, App.featureContext());
App.featurePromises = new Map();
App.loadedFeatures = new Set();
App.loadFeature = async function (feature) {
  if (this.loadedFeatures.has(feature)) return;
  if (!this.featurePromises.has(feature)) {
    const files = { posters: './features/posters.js?v=lean-1', ai: './features/ai.js?v=lean-1' };
    if (!files[feature]) throw new Error('Unknown local feature');
    const pending = import(files[feature]).then((module) => {
      module.install(this, this.featureContext());
      this.loadedFeatures.add(feature);
    }).catch((error) => {
      this.featurePromises.delete(feature);
      throw error;
    });
    this.featurePromises.set(feature, pending);
  }
  await this.featurePromises.get(feature);
};
const lazyMethods = {
  "posters": [
    "repairFailedPosters",
    "generatePosters",
    "canUseScreenshotApi",
    "generateMetaPosters",
    "generateScreenshotPosters",
    "describeCaptureStep",
    "captureConcurrencyForStrategy",
    "adaptiveConcurrencyLimit",
    "recordPosterOutcome",
    "capturePosterWithRetry",
    "captureBookmarkWithStrategy",
    "validateCapturedPosterResult",
    "captureBookmarkWithRepairLadder",
    "tryFallbackPoster",
    "showScreenshotProgressModal",
    "updateScreenshotProgress",
    "hidePosterProgressHud",
    "fetchPosterForBookmark",
    "fetchImageAsDataUrl",
    "posterOptions",
    "captureViewportProfile",
    "canUseCaptureTabGroups",
    "captureTabGroupIdNone",
    "getTabByIdSafe",
    "getWindowByIdSafe",
    "getCaptureTabGroupSafe",
    "groupTabsSafe",
    "updateCaptureTabGroup",
    "ensureCaptureTabWorkspace",
    "ensureCaptureTabWorkspaceLocked",
    "createCaptureWindow",
    "captureBookmarkInWindow",
    "captureWindowVisibleTab",
    "prepareTabForScreenshot",
    "captureBookmarkPage",
    "waitForTabComplete",
    "removeWindowSafe",
    "removeTabSafe",
    "trackCaptureWindow",
    "trackCaptureTab",
    "untrackCaptureWindow",
    "untrackCaptureTab",
    "cleanupActiveCaptureSurfaces"
  ],
  "ai": [
    "renderAiConfirm",
    "openSavedAiResults",
    "runAiPreprocess",
    "classifyBatch",
    "prepareAiBookmarkPayload",
    "fetchAiPageContext",
    "renderAiResults",
    "renderAiResultRow",
    "applyRecommendation",
    "applyHighConfidence",
    "applySelectedAiRecommendations",
    "resolveAiRecommendationFolder",
    "applyAiRecommendations",
    "ignoreAllAi"
  ]
};
for (const [feature, names] of Object.entries(lazyMethods)) {
  for (const method of names) {
    App[method] = async function (...args) {
      // Optional permissions must be requested before importing a module:
      // Chrome ties the request to the original button click.
      const options = args[1];
      if (feature === 'posters' && options?.userInitiated === true) {
        if (!(await this.requestScreenshotPermissionsFromUser())) { this.showToast('未获得网页截图权限，可在网页海报设置中重新授权'); return; }
        args[1] = { ...options, userInitiated: false, permissionsReady: true };
      }
      try {
        if (feature === 'posters' && this.posterMigrationPromise) await this.posterMigrationPromise;
        await this.loadFeature(feature);
      } catch (error) {
        this.showToast('功能加载失败，请刷新后重试');
        throw error;
      }
      return this[method](...args);
    };
  }
}

window.App = App;
document.addEventListener('DOMContentLoaded', () => App.init().catch((err) => { console.error(err); App.showFatalError?.(err); }));
