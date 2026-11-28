// Settings stay separate from bookmark rendering and screenshot execution.
(function (root) {
  const layoutPreviewFields = new Set(['settingsThemeSelect', 'settingsCardSizeSelect', 'settingsPosterAspectSelect', 'showFolderTag', 'showDate']);
  const captureProfileFields = new Set(['screenshotStrategy', 'captureSize', 'posterConcurrentNumber', 'cropMode']);

  root.BookmarkWallSettings = { install(app, api) {
    const { $, $$, STORAGE_KEY, POSTER_SESSION_LIMIT, POSTER_VISIBLE_LIMIT, ProviderTemplates, StorageAdapter, formatBytes, clampConcurrency, clampNumber, normalizeCaptureTiming } = api;
    Object.assign(app, {
  bindSettingsEvents() {
    if (this.settingsEventsBound) return;
    this.settingsEventsBound = true;
    $$('.settings-nav button[data-tab]').forEach((button) => button.addEventListener('click', () => {
      this.activeSettingsTab = button.dataset.tab; this.renderSettingsTabs();
    }));
    $('#settingsDockPrimary').addEventListener('click', () => this.handleSettingsDockPrimary());
    $('#settingsDockSecondary').addEventListener('click', () => this.handleSettingsDockSecondary());
    $('#settingsModal').addEventListener('input', (event) => {
      if (!event.target.closest('.settings-panel') || event.target.id === 'includeApiKeyInSettingsExport') return;
      this.markSettingsEdited();
      if (layoutPreviewFields.has(event.target.id)) this.updateLayoutPreview();
    });
    $('[data-panel="thumbnail"]').addEventListener('change', (event) => {
      const { id, value } = event.target;
      if (id === 'posterConcurrentNumber') this.syncConcurrencyInput(value);
      if (captureProfileFields.has(id)) this.renderCaptureProfile();
    });
    const search = $('#preferenceSearch');
    search.addEventListener('input', () => this.findSettings(search.value));
    search.addEventListener('focus', () => this.findSettings(search.value));
    $('.preference-search').addEventListener('focusout', (event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) $('#preferenceMatches').hidden = true;
    });
    $('.preference-search').addEventListener('keydown', (event) => {
      if ($('#preferenceMatches').hidden) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        search.focus();
        $('#preferenceMatches').hidden = true;
      } else if (event.target === search && ['ArrowDown', 'Enter'].includes(event.key) && !event.isComposing) {
        event.preventDefault();
        $('#preferenceMatches button')?.focus();
      }
    });
    $('#requestScreenshotPermissionBtn').addEventListener('click', async () => {
      const granted = await this.requestScreenshotPermissionsFromUser($('#screenshotStrategy').value);

      if (granted) {
        if (!this.hasPosterGenerationConsent()) await this.grantPosterGenerationConsent({ autoGenerate: this.settings.thumbnails?.autoGenerate !== false });
        else {
          this.settings.thumbnails = this.settings.thumbnails || {};
          this.settings.thumbnails.autoPaused = false;
          this.settings.thumbnails.autoPauseReason = '';
          // Keep the saved automatic-generation preference.
          if (this.posterQueueState === 'stopped') this.posterQueueState = 'idle';
          await this.saveSettings();
        }
        this.renderPosterTask?.();
        this.kickoffAutoPosters?.('permission-grant');
        this.showToast('已获得网页截图权限');
      }
      this.updateScreenshotPermissionUi(granted);
    });
    $('#generateVisiblePostersBtn').addEventListener('click', () => this.openCaptureScope({ fromSettings: true }));
    $('#repairFailedPostersBtn').addEventListener('click', () => this.runSettingsRepair());
    $('#clearThumbsBtn').addEventListener('click', () => this.clearThumbnailCache());
    $('#pruneThumbnailCacheBtn').addEventListener('click', () => this.pruneThumbnailCache());
    $('#exportBookmarksHtmlBtn').addEventListener('click', () => this.exportAllBookmarks('html', { source: 'settings' }));
    $('#exportBookmarksJsonBtn').addEventListener('click', () => this.exportAllBookmarks('json', { source: 'settings' }));
    $('#openBookmarkManagerBtn').addEventListener('click', () => this.openBookmarkManager());
    $('#exportBtn').addEventListener('click', () => this.exportBackup());
    $('#clearAiBtn').addEventListener('click', () => this.clearAiRecommendations());
    $('#testAiBtn').addEventListener('click', () => this.startAiConnectionTest());
    $('#providerSelect').addEventListener('change', (event) => this.applyProviderTemplate(event.target.value));
    $('#saveAndRunAiBtn').addEventListener('click', async () => {
      await this.collectAndSaveSettings({ silent: true }); this.closeSettings(); this.openAiConfirm('visible');
    });
    this.bindPosterPresetControls();
  },

  openSettings(options = {}) {
    const alreadyOpen = this.currentManagedModal() === 'settings' && !$('#settingsModal').classList.contains('closing');
    this.bindSettingsEvents();
    const tab = { basic: 'appearance', privacy: 'data', about: 'data' }[options.tab] || options.tab;
    if (this.isKnownSettingsTab(tab)) this.activeSettingsTab = tab;
    this.openModal('#settingsModal');
    if (!alreadyOpen) this.fillSettingsForm();
    this.renderSettingsTabs({ syncHistory: false });
    if (options.syncHistory !== false) this.syncAppHistory({ modal: 'settings', settingsTab: this.activeSettingsTab }, { replace: Boolean(options.replaceHistory || alreadyOpen) });
  },

  closeSettings(options = {}) {
    this.closeModal('#settingsModal');
    if (options.syncHistory !== false) this.syncAppHistory({ modal: null }, { replace: true });
  },

  fillSettingsForm() {
    $('#preferenceSearch').value = '';
    $('#preferenceMatches').hidden = true;
    $('#aiEnabled').checked = this.settings.ai.enabled;
    $('#providerSelect').value = this.settings.ai.provider || 'local';
    $('#providerName').value = this.settings.ai.providerName || '';
    $('#baseUrl').value = this.settings.ai.baseUrl || '';
    $('#apiKey').value = this.settings.ai.apiKey || '';
    $('#modelName').value = this.settings.ai.model || '';
    $('#batchSize').value = this.settings.ai.batchSize || 30;
    if ($('#settingsLanguageSelect')) $('#settingsLanguageSelect').value = this.locale();
    if ($('#themeSelect')) $('#themeSelect').value = this.settings.theme || 'light';
    if ($('#settingsThemeSelect')) $('#settingsThemeSelect').value = this.settings.theme || 'light';
    if ($('#settingsCardSizeSelect')) $('#settingsCardSizeSelect').value = this.settings.cardSize || 'large';
    $('#minConfidence').value = this.settings.ai.minConfidence ?? 70;
    $('#applyThreshold').value = this.settings.ai.applyThreshold ?? 85;
    $('#sendMeta').checked = this.settings.ai.sendMeta;
    $('#sendBody').checked = this.settings.ai.sendBody;
    $('#allowRename').checked = this.settings.ai.allowRename;
    $('#allowCreateFolder').checked = this.settings.ai.allowCreateFolder;
    $('#showFolderTag').checked = this.settings.showFolderTag;
    $('#showDate').checked = this.settings.showDate;
    $('#remoteFavicons').checked = this.settings.remoteFavicons === true;
    $('#autoGeneratePosters').checked = this.settings.thumbnails?.autoGenerate !== false;
    $('#useRealThumbs').checked = this.settings.thumbnails?.useReal !== false;
    $('#posterMode').value = this.settings.thumbnails?.generationMode || 'screenshot-first';
    $('#screenshotStrategy').value = this.settings.thumbnails?.screenshotStrategy || 'quiet-window';
    this.syncCaptureTimingInputs();
    $('#captureQuality').value = this.settings.thumbnails?.captureQuality || 82;
    $('#fallbackToOg').checked = this.settings.thumbnails?.fallbackToOg !== false;
    this.syncConcurrencyInput(this.settings.thumbnails?.concurrent || 2);
    $('#captureSize') && ($('#captureSize').value = `${this.settings.thumbnails?.captureWidth || 1440}x${this.settings.thumbnails?.captureHeight || 900}`);
    if ($('#posterAspectSelect')) $('#posterAspectSelect').value = this.settings.thumbnails?.posterAspect || 'landscape';
    if ($('#settingsPosterAspectSelect')) $('#settingsPosterAspectSelect').value = this.settings.thumbnails?.posterAspect || 'landscape';
    $('#cropMode') && ($('#cropMode').value = this.settings.thumbnails?.cropMode || 'smart');
    $('#whitePageEnhance') && ($('#whitePageEnhance').checked = this.settings.thumbnails?.whitePageEnhance !== false);
    if ($('#requireBackupBeforeOrganize')) $('#requireBackupBeforeOrganize').checked = this.settings.safety?.requireBackupBeforeOrganize !== false;
    if ($('#lastBookmarkBackupText')) $('#lastBookmarkBackupText').textContent = this.getLastBackupText();
    $('#settingsDockHint').textContent = '设置保存在本机';
    $('#settingsDockPrimary').disabled = true;
    $('#includeApiKeyInSettingsExport').checked = false;
    this.updateLayoutPreview();
  },

  syncCaptureTimingInputs() {
    for (const [id, ms] of Object.entries(normalizeCaptureTiming(this.settings.thumbnails))) {
      const input = $(`#${id}`);
      if (input) input.value = String(ms / 1000);
    }
  },

  markSettingsEdited() {
    const save = $('#settingsDockPrimary');
    if (!save.disabled) return;
    $('#settingsDockHint').textContent = '有尚未保存的更改';
    save.disabled = false;
  },

  async runSettingsRepair() {
    if (this.posterQueueRunning) return;
    if (!this.hasPosterGenerationConsent()) {
      this.showToast('请先允许生成网页海报');
      $('#requestScreenshotPermissionBtn').focus();
      return;
    }
    if (!(await this.requestScreenshotPermissionsFromUser())) {
      this.updateScreenshotPermissionUi(false);
      this.showToast('尚未获得网页截图权限');
      return;
    }
    if (!(await this.savePendingCaptureSettings())) return;
    this.closeSettings();
    await this.repairFailedPosters('all', { permissionsReady: true });
  },

  async savePendingCaptureSettings() {
    if ($('#settingsDockPrimary').disabled) return true;
    try {
      await this.collectAndSaveSettings({ silent: true });
      return true;
    } catch {
      this.showToast('设置保存失败，海报任务尚未启动');
      return false;
    }
  },

  findSettings(value) {
    const results = $('#preferenceMatches');
    const query = value.trim().toLowerCase();
    results.replaceChildren();
    results.hidden = !query;
    if (!query) return;
    for (const control of $$('.settings-panel input[id], .settings-panel select[id], .settings-panel button[id]')) {
      const label = control.closest('label');
      const title = label?.querySelector('b')?.textContent || label?.firstChild?.textContent.trim() || control.textContent.trim();
      const tab = control.closest('[data-panel]').dataset.panel;
      const category = $('.settings-nav [data-tab="' + tab + '"]').textContent.trim();
      if (!(category + ' ' + title + ' ' + (label?.textContent || '')).toLowerCase().includes(query)) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = title;
      const path = document.createElement('small');
      path.textContent = category;
      button.append(path);
      button.addEventListener('click', () => {
        this.activeSettingsTab = tab;
        this.renderSettingsTabs();
        const details = control.closest('details');
        if (details) details.open = true;
        $('#preferenceSearch').value = '';
        results.hidden = true;
        control.scrollIntoView({ block: 'center' });
        if (control.disabled) {
          const heading = control.closest('section')?.querySelector('h3');
          if (heading) { heading.tabIndex = -1; heading.focus(); }
        } else control.focus({ preventScroll: true });
      });
      results.append(button);
    }
    if (!results.childElementCount) results.textContent = '没有匹配的设置项';
  },

  updateLayoutPreview() {
    const preview = $('#layoutPreview');
    preview.dataset.theme = $('#settingsThemeSelect').value;
    preview.dataset.size = $('#settingsCardSizeSelect').value;
    preview.dataset.aspect = $('#settingsPosterAspectSelect').value;
    preview.classList.toggle('with-folder', $('#showFolderTag').checked);
    preview.classList.toggle('with-date', $('#showDate').checked);
    $('#layoutPreviewCaption').textContent = $('#settingsCardSizeSelect').selectedOptions[0].text + '卡片 · ' + $('#settingsPosterAspectSelect').selectedOptions[0].text;
  },

  updateScreenshotPermissionUi(granted) {
    const status = $('#screenshotPermissionStatus');
    const btn = $('#requestScreenshotPermissionBtn');
    if (status) {
      status.textContent = granted
        ? '浏览器已允许访问书签网页。'
        : '授权后可打开书签网页并将海报保存在本机。';
      status.classList.toggle('ok', Boolean(granted));
    }
    if (btn) {
      const ready = granted && this.hasPosterGenerationConsent();
      btn.disabled = ready;
      btn.textContent = ready ? '已授权' : '允许生成网页海报';
    }
  },

  async refreshScreenshotPermissionStatus() {
    if (!globalThis.chrome?.permissions?.contains) {
      $('#screenshotPermissionStatus').textContent = '预览模式使用示例封面。安装扩展后可生成真实截图。';
      $('#requestScreenshotPermissionBtn').disabled = true;
      return;
    }
    const granted = await this.ensureScreenshotPermissions({ userInitiated: false }).catch(() => false);
    this.updateScreenshotPermissionUi(granted);
  },

  renderSettingsTabs(options = {}) {
    $$('.settings-nav button[data-tab]').forEach((btn) => {
      const active = btn.dataset.tab === this.activeSettingsTab;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    $$('.settings-panel').forEach((panel) => panel.classList.toggle('active', panel.dataset.panel === this.activeSettingsTab));
    this.renderSettingsHeader();
    if (this.activeSettingsTab === 'thumbnail') {
      this.renderCaptureProfile();
      this.refreshScreenshotPermissionStatus();
    }
    this.renderSettingsSummaries();
    if (options.syncHistory !== false && $('#settingsModal')?.classList.contains('show')) {
      this.syncAppHistory({ modal: 'settings', settingsTab: this.activeSettingsTab }, { replace: true });
    }
  },

  renderSettingsHeader() {
    const copy = {
      appearance: ['外观与布局', '预览海报比例、卡片大小和书签信息'],
      thumbnail: ['网页海报', '优先使用本机缓存，授权后按需生成'],
      data: ['数据与备份', '备份书签，管理本机缓存'],
      ai: ['AI 预整理', '配置服务，确认建议后再应用']
    };
    const [title, subtitle] = copy[this.activeSettingsTab] || copy.appearance;
    $('#settingsPanelTitle').textContent = title;
    $('#settingsPanelSubtitle').textContent = subtitle;
  },


  renderCaptureProfile() {
    const strategy = $('#screenshotStrategy')?.value || this.settings.thumbnails?.screenshotStrategy || 'quiet-window';
    const strategyLabel = strategy === 'quiet-window' ? '临时窗口' : strategy === 'active-tabs' ? '当前标签页' : '兼容补拍';
    const viewport = ($('#captureSize')?.value || `${this.settings.thumbnails?.captureWidth || 1440}x${this.settings.thumbnails?.captureHeight || 900}`).replace('x', ' × ');
    const concurrent = clampConcurrency($('#posterConcurrentNumber')?.value || this.settings.thumbnails?.concurrent || 2);
    const effectiveConcurrent = strategy === 'active-tabs' ? '1（前台）' : String(concurrent);
    if ($('#shotSummaryEngine')) $('#shotSummaryEngine').textContent = strategyLabel;
    if ($('#shotSummaryConcurrent')) $('#shotSummaryConcurrent').textContent = effectiveConcurrent;
    if ($('#shotSummaryViewport')) $('#shotSummaryViewport').textContent = viewport;
    this.syncPosterPresetCards();
  },

  renderSettingsSummaries() {
    const modal = $('#settingsModal');
    if (!modal?.classList.contains('show') || modal.classList.contains('closing')) return;
    if (this.activeSettingsTab === 'thumbnail') {
      const failedPosters = this.getFailedPosterBookmarks('all').length;
      $('#captureLastResult').textContent = this.lastCaptureSummary || '本次打开后尚无生成记录';
      $('#generateVisiblePostersBtn').disabled = this.posterQueueRunning;
      $('#failedPosterCount').textContent = failedPosters ? `${failedPosters} 个失败` : '暂无失败';
      $('#repairFailedPostersBtn').disabled = !failedPosters || this.posterQueueRunning;
    } else if (this.activeSettingsTab === 'data') {
      const cacheStats = this.thumbnailCacheStats();
      $('#thumbnailCacheSummary').textContent = cacheStats.entries ? `${cacheStats.records} 项 / ${formatBytes(cacheStats.bytes)}` : '暂无缓存';
      $('#pruneThumbnailCacheBtn').disabled = !cacheStats.entries;
    }
  },

  async handleSettingsDockPrimary() {
    try {
      await this.collectAndSaveSettings();
    } catch (error) {
      this.markSettingsEdited();
      this.showToast('保存失败，请检查本机存储后重试');
    }
  },


  handleSettingsDockSecondary() {
    this.closeSettings();
  },


  applyProviderTemplate(providerKey) {
    const template = ProviderTemplates[providerKey] || ProviderTemplates.custom;
    $('#providerName').value = template.name;
    $('#baseUrl').value = template.baseUrl;
    $('#modelName').value = template.model;
  },

  async collectAndSaveSettings(options = {}) {
    const previous = this.settings;
    const next = structuredClone(previous);
    next.language = $('#settingsLanguageSelect')?.value || next.language || 'zh-CN';
    next.theme = $('#settingsThemeSelect')?.value || $('#themeSelect')?.value || next.theme || 'light';
    next.cardSize = $('#settingsCardSizeSelect')?.value || $('#sizeSelect')?.value || next.cardSize || 'large';
    next.showFolderTag = $('#showFolderTag').checked;
    next.showDate = $('#showDate').checked;
    next.remoteFavicons = $('#remoteFavicons').checked;
    next.thumbnails = next.thumbnails || {};
    const previousAutoGenerate = next.thumbnails.autoGenerate;
    const nextAutoGenerate = $('#autoGeneratePosters')?.checked !== false;
    next.thumbnails.autoGenerate = nextAutoGenerate;
    // Only switching the toggle OFF -> ON is an explicit "go again" after a stop.
    // Saving unrelated settings must not silently restart a queue the user stopped.
    if (nextAutoGenerate === true && previousAutoGenerate === false) {
      next.thumbnails.autoPaused = false;
      next.thumbnails.autoPauseReason = '';

    }
    next.thumbnails.useReal = $('#useRealThumbs')?.checked !== false;
    next.thumbnails.askPermission = true;
    next.thumbnails.backgroundLimit = POSTER_SESSION_LIMIT;
    next.thumbnails.visibleLimit = POSTER_VISIBLE_LIMIT;
    next.thumbnails.generationMode = $('#posterMode')?.value || 'screenshot-first';
    next.thumbnails.screenshotStrategy = $('#screenshotStrategy')?.value || 'quiet-window';
    const timingInput = (id) => {
      const seconds = $(`#${id}`)?.value;
      return seconds ? Number(seconds) * 1000 : next.thumbnails[id];
    };
    Object.assign(next.thumbnails, normalizeCaptureTiming({
      captureTimeout: timingInput('captureTimeout'),
      captureAfterLoad: timingInput('captureAfterLoad'),
      captureDelay: timingInput('captureDelay')
    }));
    next.thumbnails.captureQuality = clampNumber($('#captureQuality')?.value, 45, 95, 82);
    next.thumbnails.fallbackToOg = $('#fallbackToOg')?.checked !== false;
    next.thumbnails.concurrent = clampConcurrency($('#posterConcurrentNumber')?.value || this.settings.thumbnails?.concurrent || 2);
    const sizeValue = $('#captureSize')?.value || '1440x900';
    const [cw, ch] = sizeValue.split('x').map((n) => Number(n));
    next.thumbnails.captureWidth = cw || 1440;
    next.thumbnails.captureHeight = ch || 900;
    next.thumbnails.posterAspect = $('#settingsPosterAspectSelect')?.value || $('#posterAspectSelect')?.value || next.thumbnails.posterAspect || 'landscape';
    next.thumbnails.cropMode = $('#cropMode')?.value || 'smart';
    next.thumbnails.whitePageEnhance = $('#whitePageEnhance')?.checked !== false;
    next.safety = next.safety || {};
    if ($('#requireBackupBeforeOrganize')) next.safety.requireBackupBeforeOrganize = $('#requireBackupBeforeOrganize').checked;
    next.ai.enabled = $('#aiEnabled').checked;
    next.ai.provider = $('#providerSelect').value;
    next.ai.providerName = $('#providerName').value.trim() || ProviderTemplates[next.ai.provider]?.name || '本地模拟';
    next.ai.baseUrl = $('#baseUrl').value.trim().replace(/\/+$/, '');
    next.ai.apiKey = $('#apiKey').value.trim();
    next.ai.model = $('#modelName').value.trim() || ProviderTemplates[next.ai.provider]?.model || 'local-demo';
    next.ai.batchSize = clampNumber($('#batchSize').value, 1, 100, 30);
    next.ai.minConfidence = clampNumber($('#minConfidence').value, 0, 100, 70);
    next.ai.applyThreshold = clampNumber($('#applyThreshold').value, 0, 100, 85);
    next.ai.sendMeta = $('#sendMeta').checked;
    next.ai.sendBody = $('#sendBody').checked;
    next.ai.allowRename = $('#allowRename').checked;
    next.ai.allowCreateFolder = $('#allowCreateFolder').checked;
    await this.saveSettings(next);
    this.settings = next;
    this.syncCaptureTimingInputs();
    if (nextAutoGenerate && previousAutoGenerate === false && this.posterQueueState === 'stopped') this.posterQueueState = 'idle';
    if (next.theme !== previous.theme) this.applyTheme();
    this.syncToolbarSelects();
    const wallChanged = ['language', 'cardSize', 'showFolderTag', 'showDate', 'remoteFavicons'].some((key) => next[key] !== previous[key])
      || ['useReal', 'posterAspect'].some((key) => next.thumbnails[key] !== previous.thumbnails?.[key])
      || next.ai.enabled !== previous.ai.enabled;
    if (wallChanged) this.render();
    else {
      this.renderPosterTask();
      this.scheduleViewportWork();
    }
    this.renderSettingsSummaries();
    if ($('#settingsDockHint')) $('#settingsDockHint').textContent = '已保存到本机';
    if ($('#settingsDockPrimary')) $('#settingsDockPrimary').disabled = true;
    if (!options.silent) this.showToast('设置已保存');
  },

  async saveSettings(settings = this.settings) { await StorageAdapter.set(STORAGE_KEY, settings); },


  async startAiConnectionTest() {
    const result = $('#testResult');
    try {
      const provider = $('#providerSelect').value;
      const baseUrl = $('#baseUrl').value.trim().replace(/\/+$/, '');
      if (provider !== 'local') {
        this.validateAiBaseUrl(baseUrl);
        if (!(await this.requestAiPermissionsFromUser(provider, baseUrl))) throw new Error('未获得 AI 服务商访问权限');
      }
      await this.loadFeature('ai');
      await this.testAiConnection({ permissionsReady: true });
    } catch (error) {
      result.textContent = error.message;
      result.className = 'test-result error';
    }
  },

  requestAiPermissionsFromUser(provider, baseUrl, includePageContext = false) {
    if (provider === 'local' || !globalThis.chrome?.permissions?.request) return Promise.resolve(true);
    const url = this.validateAiBaseUrl(baseUrl);
    const origins = includePageContext ? ['http://*/*', 'https://*/*'] : [`${url.origin}/*`];
    return this.chromePermissionCall('request', { origins });
  },

  async ensureOriginPermission(baseUrl) {
    if (!globalThis.chrome?.permissions?.request || !baseUrl) return true;
    this.validateAiBaseUrl(baseUrl);
    const origin = `${new URL(baseUrl).origin}/*`;
    return this.chromePermissionCall('contains', { origins: [origin] });
  },

  validateAiBaseUrl(baseUrl) {
    let url;
    try { url = new URL(baseUrl); }
    catch (_) { throw new Error('AI Base URL 格式无效'); }
    const host = url.hostname.toLowerCase();
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
    const allowedProtocol = url.protocol === 'https:' || isLocal && url.protocol === 'http:';
    if (!allowedProtocol) {
      throw new Error('AI Base URL 必须使用 HTTPS，只有 localhost 调试地址可以使用 HTTP');
    }
    return url;
  },

  aiHeaders() {
    const headers = { 'Content-Type': 'application/json' };
    if (this.settings.ai.apiKey) headers.Authorization = `Bearer ${this.settings.ai.apiKey}`;
    return headers;
  },




  bindPosterPresetControls() {
    $$('.poster-preset').forEach((button) => {
      if (button.dataset.presetBound === '1') return;
      button.dataset.presetBound = '1';
      button.addEventListener('click', () => this.applyPosterPreset(button.dataset));
    });
  },

  applyPosterPreset(data) {
    if (!data) return;
    const strategy = $('#screenshotStrategy');
    const captureSize = $('#captureSize');
    const cropMode = $('#cropMode');
    if (strategy && data.strategy) strategy.value = data.strategy;
    if (captureSize && data.size) captureSize.value = data.size;
    if (cropMode && data.crop) cropMode.value = data.crop;
    this.markSettingsEdited();
    if (data.concurrent) this.syncConcurrencyInput(data.concurrent);
    this.renderCaptureProfile();
  },

  syncPosterPresetCards() {
    const strategy = $('#screenshotStrategy')?.value || '';
    const size = $('#captureSize')?.value || '';
    const crop = $('#cropMode')?.value || '';
    const concurrent = String(clampConcurrency($('#posterConcurrentNumber')?.value || this.settings.thumbnails?.concurrent || 2));
    $$('.poster-preset').forEach((button) => {
      const active = button.dataset.strategy === strategy
        && button.dataset.size === size
        && button.dataset.crop === crop
        && String(clampConcurrency(button.dataset.concurrent || 2)) === concurrent;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  },

  syncConcurrencyInput(value) {
    const current = this.settings.thumbnails?.concurrent || 2;
    const v = clampConcurrency(String(value ?? '').trim() === '' ? current : value);
    const number = $('#posterConcurrentNumber');
    if (number && String(number.value) !== String(v)) number.value = String(v);
  }
    });
  } };
})(globalThis);
