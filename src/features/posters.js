// Loaded only when this feature is used.
export function install(app, api) {
  const { POSTER_SESSION_LIMIT, CAPTURE_TAB_GROUP_TITLE, CAPTURE_TAB_GROUP_COLOR, CAPTURE_ENGINE_VERSION, BookmarkUtils, shorten, hashCode, arrayBufferToBase64, clampConcurrency, safeOrigin, isTransientCaptureError, delay, normalizeDisplayDomain, normalizePosterTitle, normalizeCaptureTiming } = api;
  // Chrome allows two captureVisibleTab calls per second.
  const CAPTURE_MIN_INTERVAL_MS = 560;
  const CAPTURE_VISIBILITY_CHECK_MS = 350;
  const captureControllers = new Set();
  const stoppedError = () => new Error('截图队列已停止');
  const cancelCaptureWaits = () => {
    for (const controller of captureControllers) controller.abort(stoppedError());
  };
  const waitForCaptureDelay = async (ms, signal) => {
    signal.throwIfAborted();
    if (!ms) return;
    await new Promise((resolve, reject) => {
      const cancel = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', cancel);
        resolve();
      }, ms);
      signal.addEventListener('abort', cancel, { once: true });
    });
  };
  // Errors from creating the capture surface say nothing about the bookmark.
  const captureSetupError = (message) => Object.assign(new Error(message), { captureSetup: true });
  const isDeadCaptureSurfaceError = (error) => /No (tab|window) with id|Tabs cannot be edited right now/i.test(String(error?.message || error || ''));
  Object.assign(app, {
  async repairFailedPosters(scope = 'all', options = {}) {
    if (!this.hasPosterGenerationConsent()) {
      await this.maybeShowOnboarding(true);
      this.showToast('请先阅读引导并确认允许生成真实海报');
      return;
    }
    if (this.posterQueueRunning) {
      this.showToast('海报队列正在运行，请稍后再补拍失败项');
      return;
    }
    const targets = this.getFailedPosterBookmarks(scope);
    if (!targets.length) {
      this.showToast('当前没有需要补拍的失败海报');
      this.renderSettingsSummaries();
      return;
    }
    const limit = this.posterLimitForBatch(this.settings.thumbnails?.backgroundLimit, POSTER_SESSION_LIMIT, targets.length);
    this.showToast(`开始补拍 ${targets.length} 个失败海报`);
    await this.generateScreenshotPosters(targets.slice(0, limit), {
      strategy: 'repair-ladder',
      userInitiated: options.permissionsReady !== true && options.userInitiated === true
    });
    const remaining = this.getFailedPosterBookmarks(scope).length;
    this.showToast(remaining ? `补拍完成，仍有 ${remaining} 个需要稍后再试` : '失败海报已全部补拍完成');
    this.renderSettingsSummaries();
  },

  async generatePosters(bookmarks, options = {}) {
    if (!this.hasPosterGenerationConsent()) {
      await this.maybeShowOnboarding(true);
      this.showToast('请先在引导页确认允许生成真实海报');
      return;
    }
    const targets = (bookmarks || []).filter((b) => b?.url && /^https?:/i.test(b.url));
    if (!targets.length || this.posterQueueRunning) return;
    // A stopped queue stays stopped until the user explicitly starts it again;
    // manual actions (visible generate / repair) still bypass this guard.
    if (this.posterQueueState === 'stopped' && options.userInitiated !== true && options.permissionsReady !== true) return;
    const mode = options.forceScreenshot ? 'screenshot-first' : (this.settings.thumbnails?.generationMode || 'screenshot-first');
    if (options.userInitiated === true) {
      const strategy = mode === 'og-first' ? 'og-first' : (this.settings.thumbnails?.screenshotStrategy || 'quiet-window');
      // This must run before the first await in the capture pipeline, otherwise
      // Chrome treats the optional-permission request as an automatic request.
      const granted = await this.requestScreenshotPermissionsFromUser(strategy);
      if (!granted) {
        this.showToast('未授予截图所需权限，本次未开始生成；请再次点击生成并允许权限');
        return;
      }
      options = { ...options, userInitiated: false, permissionsReady: true };
    }
    if (mode === 'og-first' || !this.canUseScreenshotApi()) {
      await this.generateMetaPosters(targets, options);
      return;
    }
    await this.generateScreenshotPosters(targets, options);
  },

  canUseScreenshotApi() {
    return Boolean(globalThis.chrome?.tabs?.captureVisibleTab && globalThis.chrome?.tabs?.create);
  },

  async generateMetaPosters(bookmarks, options = {}) {
    if (!bookmarks?.length || this.posterQueueRunning) return;
    this.posterQueueRunning = true;
    this.posterAbort = false;
    this.posterQueueState = 'running';
    this.posterQueueStartedAt = Date.now();
    clearTimeout(this.posterHudHideTimer);
    this.posterStats = { done: 0, total: bookmarks.length, success: 0, failed: 0, screenshot: 0, fallback: 0 };
    this.renderPosterTask();
    {
      const granted = await this.ensureScreenshotPermissions({ userInitiated: options.userInitiated === true, strategy: 'og-first' });
      if (!granted) {
        this.posterQueueRunning = false;
        this.posterAbort = false;
        this.posterQueueState = 'stopped';
        this.settings.thumbnails.autoPaused = true;
        this.settings.thumbnails.autoPauseReason = 'permission';
        await this.saveSettings();
        this.renderPosterTask();
        this.showToast('未授予网页访问权限，已停止网页封面生成');
        return;
      }
    }
    const concurrent = clampConcurrency(this.settings.thumbnails?.concurrent || 4);
    const initialConcurrency = this.adaptiveConcurrencyLimit(concurrent);
    this.posterConcurrencyCap = initialConcurrency;
    this.posterConcurrencyLimit = initialConcurrency;
    this.posterConsecutiveFailures = 0;
    this.posterConsecutiveSuccesses = 0;
    let cursor = 0;
    const worker = async (workerId) => {
      while (cursor < bookmarks.length && !this.posterAbort) {
        if (this.posterQueueState === 'paused') { await delay(220); continue; }
        if (workerId >= this.posterConcurrencyLimit) { await delay(260); continue; }
        const bookmark = bookmarks[cursor++];
        if (options.automatic && (document.hidden || this.settings.thumbnails?.autoGenerate === false || !this.getViewportBookmarks().some((item) => String(item.id) === String(bookmark.id)))) continue;
        try {
          const record = await this.fetchPosterForBookmark(bookmark);
          if (record?.imageUrl || record?.dataUrl || record?.imageKey) { this.posterStats.success += 1; this.posterStats.fallback += 1; }
          else this.posterStats.failed += 1;
        } catch (err) {
          console.warn('meta poster failed', bookmark.url, err);
          await this.savePosterRecord(bookmark, { source: 'failed', status: 'failed', screenshotFailedAt: Date.now(), failedReason: err?.message || '生成失败' });
          this.posterStats.failed += 1;
        } finally {
          this.posterStats.done += 1;
          const pct = bookmarks.length ? Math.round((this.posterStats.done / bookmarks.length) * 100) : 0;
          this.renderPosterTask({
            show: true,
            pct,
            title: '正在生成网页海报',
            text: `已处理 ${this.posterStats.done} / ${bookmarks.length}`,
            done: this.posterStats.done,
            total: bookmarks.length
          });
          this.queuePosterGridRefresh(bookmark.id, options.silent ? 900 : 500);
        }
      }
    };
    let queueError = null;
    try {
      const workers = Array.from({ length: Math.min(initialConcurrency, bookmarks.length) }, (_, index) => worker(index).catch((error) => {
        this.posterAbort = true;
        throw error;
      }));
      const outcomes = await Promise.allSettled(workers);
      queueError = outcomes.find((outcome) => outcome.status === 'rejected')?.reason || null;
      if (queueError) console.warn('poster generation stopped', queueError);
    } finally {
      const stopped = this.posterQueueState === 'stopped';
      this.posterQueueRunning = false;
      this.posterAbort = false;
      this.posterQueueState = stopped ? 'stopped' : 'idle';
      this.flushPosterGridRefresh();
      try { await this.flushThumbnailCacheSave(); }
      catch (err) { console.warn('thumbnail cache save failed', err); }
      this.lastCaptureSummary = `网页封面 ${this.posterStats.success} · 失败 ${this.posterStats.failed}`;
      this.posterBatchFinished();
      this.hidePosterProgressHud(options.silent ? 900 : 1600);
    }
    if (queueError) this.showToast('网页海报生成中断，请检查存储空间后重试');
    else if (!options.silent) this.showToast(`已生成 ${this.posterStats.success} 个网页海报`);
  },

  async generateScreenshotPosters(bookmarks, options = {}) {
    if (!bookmarks?.length || this.posterQueueRunning) return;
    const targets = bookmarks.filter((b) => b?.url && /^https?:/i.test(b.url));
    if (!targets.length) return;
    const strategy = options.strategy || this.settings.thumbnails?.screenshotStrategy || 'quiet-window';
    if (options.userInitiated === true) {
      const granted = await this.requestScreenshotPermissionsFromUser(strategy);
      if (!granted) {
        this.showToast('未授予截图所需权限，本次未开始生成；请再次点击生成并允许权限');
        return;
      }
      options = { ...options, userInitiated: false, permissionsReady: true };
    }
    if (this.posterQueueRunning) return;
    this.posterQueueRunning = true;
    this.posterAbort = false;
    this.posterQueueState = 'running';
    this.posterQueueStartedAt = Date.now();
    clearTimeout(this.posterHudHideTimer);
    this.posterStats = { done: 0, total: targets.length, success: 0, failed: 0, screenshot: 0, fallback: 0 };
    this.showScreenshotProgressModal(targets.length);
    let writeError = null;
    const workerTemps = new Map();
    const requestedConcurrency = clampConcurrency(this.settings.thumbnails?.concurrent || 4);
    const concurrency = this.captureConcurrencyForStrategy(strategy, requestedConcurrency, targets.length);
    this.posterConcurrencyCap = concurrency;
    this.posterConcurrencyLimit = this.adaptiveConcurrencyLimit(concurrency);
    this.posterConsecutiveFailures = 0;
    this.posterConsecutiveSuccesses = 0;
    const activeOrigins = new Set();
    const originQueues = new Map();
    for (const bookmark of targets) {
      const origin = safeOrigin(bookmark.url);
      if (!originQueues.has(origin)) originQueues.set(origin, { items: [], next: 0 });
      originQueues.get(origin).items.push(bookmark);
    }
    let captureFinished;
    let notifyCaptureFinished;
    let permissionDenied = false;
    let setupError = null;

    const nextTarget = () => {
      if (this.posterAbort || (options.automatic && (document.hidden || this.settings.thumbnails?.autoGenerate === false || this.settings.thumbnails?.useReal === false || this.settings.thumbnails?.autoPaused === true))) {
        originQueues.clear();
        return null;
      }
      if (!originQueues.size) return null;
      const visible = options.automatic ? new Set(this.getViewportBookmarks().map((bookmark) => String(bookmark.id))) : null;
      for (const [origin, queue] of originQueues) {
        if (activeOrigins.has(origin)) continue;
        while (queue.next < queue.items.length) {
          const bookmark = queue.items[queue.next++];
          if (queue.next === queue.items.length) originQueues.delete(origin);
          if (!visible || visible.has(String(bookmark.id))) return { bookmark, origin };
        }
      }
      return null;
    };

    const worker = async (workerId) => {
      while (!this.posterAbort) {
        if (this.posterQueueState === 'paused') { await delay(220); continue; }
        // Extra workers stay parked until the adaptive limit lets them in again,
        // but must leave once the queue is drained; otherwise the batch never
        // settles and every later automatic run is blocked.
        if (workerId >= this.posterConcurrencyLimit) {
          if (!originQueues.size) break;
          await delay(260);
          continue;
        }
        const target = nextTarget();
        if (!target) {
          if (!originQueues.size) break;
          // Every remaining origin is busy. Wait for a capture to release one.
          captureFinished ??= new Promise((resolve) => { notifyCaptureFinished = resolve; });
          await captureFinished;
          continue;
        }
        const { bookmark, origin } = target;
        activeOrigins.add(origin);
        let succeeded = false;
        let counted = true;
        try {
          this.setCardCapturing?.(bookmark.id, true);
          this.updateScreenshotProgress(this.posterStats.done, targets.length, bookmark, this.describeCaptureStep(strategy));
          if (this.posterAbort) { counted = false; return; }
          const result = await this.capturePosterWithRetry(bookmark, strategy, workerId, workerTemps);
          if (this.posterAbort) { counted = false; return; }
          try {
            await this.savePosterRecord(bookmark, { dataUrl: result.dataUrl, source: result.source || 'screenshot', captureEngine: CAPTURE_ENGINE_VERSION });
          } catch (error) {
            writeError = error;
            this.posterAbort = true;
            counted = false;
            return;
          }
          this.posterStats.success += 1;
          this.posterStats.screenshot += 1;
          succeeded = true;
        } catch (err) {
          console.warn('screenshot poster failed', bookmark.url, err);
          if (this.posterAbort) { counted = false; return; }
          const accessRevoked = /permission|cannot access|<all_urls>/i.test(err?.message || '') &&
            !(await this.ensureScreenshotPermissions({ userInitiated: false }));
          if (err?.captureInterrupted || accessRevoked) {
            permissionDenied = accessRevoked;
            this.posterQueueState = 'stopped';
            this.settings.thumbnails.autoPaused = true;
            this.settings.thumbnails.autoPauseReason = accessRevoked ? 'permission' : 'interrupted';
            this.posterAbort = true;
            counted = false;
            await this.saveSettings();
            return;
          }
          if (err?.captureSetup) {
            // The capture surface itself could not be created. That says nothing
            // about this bookmark, so do not mark it failed; stop the batch and
            // let the scheduler back off instead of burning through every card.
            setupError = setupError || err;
            this.captureSetupFailedAt = Date.now();
            this.posterAbort = true;
            counted = false;
            return;
          }
          const fallback = this.settings.thumbnails?.fallbackToOg !== false
            ? await this.tryFallbackPoster(bookmark, err)
            : null;
          if (this.posterAbort) { counted = false; return; }
          if (fallback && (fallback.dataUrl || fallback.imageUrl || fallback.imageKey)) {
            this.posterStats.success += 1;
            this.posterStats.fallback += 1;
            succeeded = true;
          } else {
            await this.savePosterRecord(bookmark, { source: 'failed', status: 'failed', screenshotFailedAt: Date.now(), failedReason: err?.message || '截图失败', captureEngine: CAPTURE_ENGINE_VERSION });
            this.posterStats.failed += 1;
          }
        } finally {
          if (this.posterAbort) cancelCaptureWaits();
          activeOrigins.delete(origin);
          notifyCaptureFinished?.();
          notifyCaptureFinished = null;
          captureFinished = null;
          this.setCardCapturing?.(bookmark.id, false);
          if (counted) {
            this.posterStats.done += 1;
            this.recordPosterOutcome(succeeded);
            this.updateScreenshotProgress(this.posterStats.done, targets.length, bookmark, '已写入本机缓存');
            this.queuePosterGridRefresh(bookmark.id, options.silent ? 650 : 350);
          }
        }
      }
    };

    try {
      const permissionsGranted = await this.ensureScreenshotPermissions({
        userInitiated: options.userInitiated === true,
        strategy
      });
      if (!permissionsGranted) {
        permissionDenied = true;
        this.posterQueueState = 'stopped';
        this.settings.thumbnails.autoPaused = true;
        this.settings.thumbnails.autoPauseReason = 'permission';
        await this.saveSettings();
        this.showToast(options.userInitiated
          ? '未授予截图所需权限，本次未开始生成；请再次点击生成并允许权限'
          : '自动截图已停止；可在整理菜单中生成海报并重新授权');
        return;
      }
      await Promise.allSettled(Array.from({ length: concurrency }, (_, index) => worker(index).catch((error) => {
        writeError = error;
        this.posterAbort = true;
        cancelCaptureWaits();
      })));
      if (writeError) {
        this.posterQueueState = 'stopped';
        this.settings.thumbnails.autoPaused = true;
        this.settings.thumbnails.autoPauseReason = 'storage';
        await this.saveSettings().catch(() => {});
      }
    } finally {
      const stopped = this.posterQueueState === 'stopped';
      const interrupted = permissionDenied || (this.posterAbort && !setupError);
      const leftoverTemps = [...workerTemps.values()].filter(Boolean);
      await Promise.all(leftoverTemps.map((temp) => this.releaseCaptureTemp(temp)));
      workerTemps.clear();
      await this.cleanupActiveCaptureSurfaces();
      this.posterQueueRunning = false;
      this.posterAbort = false;
      this.clearCapturingCards?.();
      // "stopped" survives the run so a later render cannot silently restart it.
      this.posterQueueState = stopped ? 'stopped' : 'idle';
      this.flushPosterGridRefresh();
      try { await this.flushThumbnailCacheSave(); }
      catch (err) { console.warn('thumbnail cache save failed', err); }
      const counts = `网页截图 ${this.posterStats.screenshot} · 替代封面 ${this.posterStats.fallback} · 失败 ${this.posterStats.failed}`;
      this.lastCaptureSummary = writeError ? '缓存保存失败，请检查本机存储空间后重试。'
        : setupError ? '临时窗口未能启动，可重新生成。'
        : permissionDenied ? '等待浏览器授权。' : counts;
      this.posterBatchFinished();
      if (setupError) {
        this.renderPosterTask({
          show: true,
          pct: targets.length ? Math.round(this.posterStats.done / targets.length * 100) : 0,
          title: '截图窗口未能启动',
          text: '稍后会自动重试；也可在整理菜单中重新生成',
          done: this.posterStats.done,
          total: targets.length
        });
        this.hidePosterProgressHud(2400);
        if (!options.silent) this.showToast(`截图窗口未能启动：${shorten(setupError.message || '', 60)}`);
      } else if (!options.silent) {
        if (interrupted) {
          this.renderPosterTask({
            show: true,
            pct: targets.length ? Math.round(this.posterStats.done / targets.length * 100) : 0,
            title: permissionDenied ? '未开始生成海报' : '海报生成已停止',
            text: `已处理 ${this.posterStats.done} / ${targets.length}${stopped ? '，可在提示条里继续' : ''}`,
            done: this.posterStats.done,
            total: targets.length
          });
          this.hidePosterProgressHud(900);
        } else {
          const parts = [`网页截图 ${this.posterStats.screenshot} 个`];
          if (this.posterStats.fallback) parts.push(`封面替代 ${this.posterStats.fallback} 个`);
          if (this.posterStats.failed) parts.push(`失败 ${this.posterStats.failed} 个`);
          this.updateScreenshotProgress(targets.length, targets.length, null, `已完成：${parts.join('，')}`);
          this.hidePosterProgressHud(1800);
          this.showToast(`海报已更新：${parts.join('，')}`);
        }
      } else {
        this.hidePosterProgressHud(900);
      }
    }
  },

  describeCaptureStep(strategy) {
    if (strategy === 'repair-ladder') return '正在临时窗口中重新加载网页';
    if (strategy === 'quiet-window') return '正在用临时截图窗口加载网页';
    return '正在当前窗口创建截图标签页';
  },

  captureConcurrencyForStrategy(strategy, requestedConcurrency, total) {
    const base = Math.min(clampConcurrency(requestedConcurrency || 1), Math.max(1, total || 1));
    if (strategy === 'active-tabs') return 1;
    if (strategy === 'repair-ladder') return Math.min(2, base);
    return base;
  },

  // Low-memory machines get a smaller starting budget; everything else starts
  // at the configured value and adapts from there.
  adaptiveConcurrencyLimit(configured) {
    const memory = Number(globalThis.navigator?.deviceMemory) || 0;
    if (memory && memory <= 2) return Math.max(1, Math.min(configured, 2));
    return Math.max(1, configured);
  },

  // Consecutive failures shrink the pool so a broken site cannot keep dragging
  // the whole queue down; a run of successes grows it back to the cap.
  recordPosterOutcome(captured) {
    if (captured) {
      this.posterConsecutiveFailures = 0;
      this.posterConsecutiveSuccesses = (this.posterConsecutiveSuccesses || 0) + 1;
      if (this.posterConsecutiveSuccesses >= 5 && this.posterConcurrencyLimit < this.posterConcurrencyCap) {
        this.posterConcurrencyLimit += 1;
        this.posterConsecutiveSuccesses = 0;
      }
      return;
    }
    this.posterConsecutiveSuccesses = 0;
    this.posterConsecutiveFailures = (this.posterConsecutiveFailures || 0) + 1;
    if (this.posterConsecutiveFailures >= 2 && this.posterConcurrencyLimit > 1) {
      this.posterConcurrencyLimit -= 1;
      this.posterConsecutiveFailures = 0;
    }
  },

  // One retry for network-ish failures. A rejected poster (blank page, strip
  // crop) is deterministic, so retrying it would only waste a screenshot slot.
  async capturePosterWithRetry(bookmark, strategy, workerId, workerTemps, attempts = 2) {
    const maxAttempts = strategy === 'repair-ladder' ? 1 : attempts;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const result = await this.captureBookmarkWithStrategy(
          bookmark,
          strategy,
          () => workerTemps.get(workerId),
          async () => {
            const temp = await this.createCaptureWindow();
            workerTemps.set(workerId, temp);
            return temp;
          },
          async () => {
            const temp = workerTemps.get(workerId);
            workerTemps.delete(workerId);
            await this.releaseCaptureTemp(temp);
          }
        );
        await this.validateCapturedPosterResult(result);
        return result;
      } catch (error) {
        lastError = error;
        // The worker's capture tab was closed underneath us (for example the
        // user closed the capture window). Drop it so the retry opens a new one.
        const deadSurface = isDeadCaptureSurfaceError(error);
        if (deadSurface) {
          const temp = workerTemps.get(workerId);
          workerTemps.delete(workerId);
          await this.releaseCaptureTemp(temp);
        }
        if (error?.captureInterrupted || error?.captureSetup || attempt >= maxAttempts - 1 || this.posterAbort || !(deadSurface || isTransientCaptureError(error))) break;
        await delay(700 + attempt * 500);
      }
    }
    throw lastError;
  },

  async releaseCaptureTemp(temp) {
    // Pool tabs share one capture window; closing the window here would kill
    // every other worker's tab.
    if (temp?.tabId != null) await this.removeTabSafe(temp.tabId);
  },

  async captureBookmarkWithStrategy(bookmark, strategy, getTemp, createTemp, discardTemp) {
    if (strategy === 'repair-ladder') {
      return this.captureBookmarkWithRepairLadder(bookmark, getTemp, createTemp, discardTemp);
    }
    if (strategy === 'active-tabs') {
      const dataUrl = await this.captureBookmarkPage(bookmark.url);
      return { dataUrl, source: 'screenshot' };
    }
    const temp = getTemp?.() || await createTemp();
    const dataUrl = await this.captureBookmarkInWindow(temp.windowId, temp.tabId, bookmark.url);
    return { dataUrl, source: 'screenshot' };
  },

  async validateCapturedPosterResult(result) {
    if (!result?.dataUrl) throw new Error('未获取到截图');
    if (result.posterQuality) return result;
    const quality = await inspectPosterImageQuality(result.dataUrl);
    if (quality.stripLike) {
      throw new Error(`截图内容过于空白或呈条状（white=${Math.round(quality.whiteRatio * 100)}%，nonBg=${Math.round(quality.nonBgRatio * 100)}%）`);
    }
    result.posterQuality = quality;
    return result;
  },

  async captureBookmarkWithRepairLadder(bookmark, getTemp, createTemp, discardTemp) {
    const failures = [];
    const attempt = async (label, task) => {
      try {
        return await this.validateCapturedPosterResult(await task());
      } catch (error) {
        if (error?.captureInterrupted || this.posterAbort) throw error;
        failures.push(`${label}: ${error?.message || error}`);
        return null;
      }
    };

    const windowAttempt = async (label) => {
      const temp = getTemp?.() || await createTemp();
      return attempt(label, async () => ({
        dataUrl: await this.captureBookmarkInWindow(temp.windowId, temp.tabId, bookmark.url),
        source: 'screenshot'
      }));
    };

    const compatible = await windowAttempt('截图标签页');
    if (compatible) return compatible;

    await discardTemp?.();
    const freshTab = await windowAttempt('新建截图标签页');
    if (freshTab) return freshTab;

    throw new Error(`补拍链路全部失败：${failures.join('；')}`);
  },

  // Builds the replacement image and saves it exactly once. Saving an already
  // stored record a second time used to drop its image bytes (the store only
  // keeps data URLs), so a good fallback was replaced by an empty "failed" card.
  async tryFallbackPoster(bookmark, error) {
    let poster = null;
    try {
      poster = await this.buildMetaPoster(bookmark);
    } catch (fallbackErr) {
      console.warn('fallback poster failed', bookmark.url, fallbackErr);
    }
    if (this.posterAbort) return null;
    if (!poster?.dataUrl) {
      poster = { source: 'fallback-card', dataUrl: createDesignedFallbackPoster(bookmark, this.posterOptions()) };
    }
    return await this.savePosterRecord(bookmark, {
      status: 'ready',
      ...poster,
      captureEngine: CAPTURE_ENGINE_VERSION,
      screenshotFailedAt: Date.now(),
      screenshotError: error?.message || '截图失败'
    });
  },

  showScreenshotProgressModal(total) {
    this.renderPosterTask({
      show: true,
      pct: 0,
      title: '正在生成真实网页海报',
      text: '正在准备截图窗口',
      done: 0,
      total
    });
  },

  updateScreenshotProgress(done, total, bookmark, text) {
    const pct = total ? Math.round((done / total) * 100) : 0;
    this.renderPosterTask({
      show: true,
      pct,
      title: '正在生成真实网页海报',
      text: bookmark ? `${text}：${shorten(bookmark.title, 30)}` : text,
      done,
      total
    });
  },

  hidePosterProgressHud(delayMs = 0) {
    clearTimeout(this.posterHudHideTimer);
    this.posterHudHideTimer = setTimeout(() => {
      if (!this.posterQueueRunning) this.renderPosterTask({ show: this.posterQueueState === 'stopped' });
    }, delayMs);
  },


  async fetchPosterForBookmark(bookmark) {
    const poster = await this.buildMetaPoster(bookmark);
    if (this.posterAbort) return null;
    return await this.savePosterRecord(bookmark, { status: 'ready', ...poster });
  },

  // Returns an unsaved poster payload: the public cover image when the page has
  // a usable one, otherwise a designed local card. Never throws.
  async buildMetaPoster(bookmark) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8500);
    const designedFallback = (reason = 'no-og-image') => ({
      source: 'fallback-card',
      dataUrl: createDesignedFallbackPoster(bookmark, this.posterOptions()),
      fallbackReason: reason
    });
    if (!this.adapter?.isChrome) return designedFallback('demo-mode-no-remote-fetch');
    try {
      const res = await fetch(bookmark.url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        credentials: 'omit',
        cache: 'force-cache'
      });
      const type = res.headers.get('content-type') || '';
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!/text\/html|application\/xhtml\+xml|text\//i.test(type)) return designedFallback('non-html');
      const html = await res.text();
      const meta = BookmarkUtils.extractPosterMeta(html, res.url || bookmark.url);
      if (!meta.imageUrl) return designedFallback('no-public-image');

      let dataUrl = '';
      try {
        dataUrl = await this.fetchImageAsDataUrl(meta.imageUrl);
      } catch (err) {
        console.warn('poster image download failed', meta.imageUrl, err);
      }
      if (!dataUrl) return designedFallback('public-image-download-failed');

      const quality = await inspectPosterImageQuality(dataUrl);
      if (quality.stripLike) return designedFallback('public-image-low-quality');

      return {
        source: 'og-image',
        dataUrl,
        title: meta.title || bookmark.title,
        description: meta.description || '',
        siteName: meta.siteName || ''
      };
    } catch (err) {
      console.warn('metadata fallback failed, using local poster', bookmark.url, err);
      return designedFallback(err?.message || 'metadata-fetch-failed');
    } finally {
      clearTimeout(timer);
    }
  },

  async fetchImageAsDataUrl(imageUrl, byteLimit = 2200000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(imageUrl, { credentials: 'omit', cache: 'force-cache', signal: controller.signal });
      if (!res.ok) throw new Error(`image HTTP ${res.status}`);
      const type = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim() || 'image/jpeg';
      if (!/^image\//i.test(type)) throw new Error('not an image');
      const length = Number(res.headers.get('content-length') || 0);
      if (length && length > byteLimit) return '';
      const buffer = await res.arrayBuffer();
      if (buffer.byteLength > byteLimit) return '';
      const dataUrl = `data:${type};base64,${arrayBufferToBase64(buffer)}`;
      if (/image\/(png|jpe?g|webp)/i.test(type)) return await downscaleImage(dataUrl, 900, 560, 0.78);
      return dataUrl;
    } finally {
      clearTimeout(timer);
    }
  },

  posterOptions() {
    const portrait = this.settings.thumbnails?.posterAspect === 'portrait';
    return {
      width: portrait ? 540 : 840,
      height: portrait ? 810 : 472,
      quality: Number(this.settings.thumbnails?.captureQuality || 84) / 100,
      cropMode: this.settings.thumbnails?.cropMode || 'smart',
      whitePageEnhance: this.settings.thumbnails?.whitePageEnhance !== false
    };
  },

  captureViewportProfile() {
    if (this.settings.thumbnails?.posterAspect === 'portrait') return { width: 390, height: 844, mobile: true };
    return {
      width: Number(this.settings.thumbnails?.captureWidth || 1365),
      height: Number(this.settings.thumbnails?.captureHeight || 768),
      mobile: false
    };
  },

  canUseCaptureTabGroups() {
    return Boolean(globalThis.chrome?.tabs?.group && globalThis.chrome?.tabGroups?.update);
  },

  captureTabGroupIdNone() {
    return globalThis.chrome?.tabGroups?.TAB_GROUP_ID_NONE ?? -1;
  },

  getTabByIdSafe(tabId) {
    return new Promise((resolve) => {
      if (!globalThis.chrome?.tabs?.get || tabId == null) { resolve(null); return; }
      try {
        chrome.tabs.get(tabId, (tab) => {
          const err = chrome.runtime?.lastError;
          resolve(err ? null : tab || null);
        });
      } catch (_) { resolve(null); }
    });
  },

  getWindowByIdSafe(windowId) {
    return new Promise((resolve) => {
      if (!globalThis.chrome?.windows?.get || windowId == null) { resolve(null); return; }
      try {
        chrome.windows.get(windowId, (win) => {
          const err = chrome.runtime?.lastError;
          resolve(err ? null : win || null);
        });
      } catch (_) { resolve(null); }
    });
  },

  getCaptureTabGroupSafe(groupId) {
    return new Promise((resolve) => {
      if (!globalThis.chrome?.tabGroups?.get || groupId == null || groupId === this.captureTabGroupIdNone()) { resolve(null); return; }
      try {
        chrome.tabGroups.get(groupId, (group) => {
          const err = chrome.runtime?.lastError;
          resolve(err ? null : group || null);
        });
      } catch (_) { resolve(null); }
    });
  },

  groupTabsSafe(tabIds, groupId = null, windowId = null) {
    return new Promise((resolve) => {
      if (!this.canUseCaptureTabGroups() || !tabIds?.length) { resolve(null); return; }
      const options = { tabIds };
      if (groupId != null && groupId !== this.captureTabGroupIdNone()) options.groupId = Number(groupId);
      // A new group defaults to the *current* window, which moved capture tabs
      // out of their capture window and into the user's window.
      else if (windowId != null) options.createProperties = { windowId: Number(windowId) };
      try {
        chrome.tabs.group(options, (nextGroupId) => {
          const err = chrome.runtime?.lastError;
          resolve(err ? null : nextGroupId);
        });
      } catch (_) { resolve(null); }
    });
  },

  updateCaptureTabGroup(groupId, options = {}) {
    return new Promise((resolve) => {
      if (!this.canUseCaptureTabGroups() || groupId == null || groupId === this.captureTabGroupIdNone()) { resolve(false); return; }
      try {
        chrome.tabGroups.update(groupId, {
          title: CAPTURE_TAB_GROUP_TITLE,
          color: CAPTURE_TAB_GROUP_COLOR,
          collapsed: options.collapsed !== false
        }, () => {
          const err = chrome.runtime?.lastError;
          resolve(!err);
        });
      } catch (_) { resolve(false); }
    });
  },

  async ensureCaptureTabWorkspace(tabId, options = {}) {
    if (!this.canUseCaptureTabGroups()) return null;
    const tab = await this.getTabByIdSafe(tabId);
    if (!tab?.id || tab.windowId == null) return null;
    const win = await this.getWindowByIdSafe(tab.windowId);
    if (win?.type && win.type !== 'normal') return null;

    const windowId = Number(tab.windowId);
    const previousTask = this.captureTabGroupTasksByWindow.get(windowId) || Promise.resolve();
    const task = previousTask
      .catch(() => null)
      .then(() => this.ensureCaptureTabWorkspaceLocked(tab, windowId, options));
    this.captureTabGroupTasksByWindow.set(windowId, task);
    try {
      return await task;
    } finally {
      if (this.captureTabGroupTasksByWindow.get(windowId) === task) {
        this.captureTabGroupTasksByWindow.delete(windowId);
      }
    }
  },

  async ensureCaptureTabWorkspaceLocked(tab, windowId, options = {}) {
    let groupId = this.captureTabGroupsByWindow.get(windowId);
    if (groupId != null && !(await this.getCaptureTabGroupSafe(groupId))) {
      this.captureTabGroupsByWindow.delete(windowId);
      this.activeCaptureTabGroups.delete(Number(groupId));
      groupId = null;
    }

    if (groupId != null && tab.groupId !== groupId) {
      const movedGroupId = await this.groupTabsSafe([tab.id], groupId);
      if (movedGroupId == null) {
        this.captureTabGroupsByWindow.delete(windowId);
        this.activeCaptureTabGroups.delete(Number(groupId));
        groupId = null;
      } else {
        groupId = movedGroupId;
      }
    }

    if (groupId == null || groupId === this.captureTabGroupIdNone()) {
      groupId = await this.groupTabsSafe([tab.id], null, windowId);
      if (groupId == null || groupId === this.captureTabGroupIdNone()) return null;
    }

    groupId = Number(groupId);
    this.captureTabGroupsByWindow.set(windowId, groupId);
    this.activeCaptureTabGroups.add(groupId);
    await this.updateCaptureTabGroup(groupId, { collapsed: options.collapsed !== false });
    return groupId;
  },

  // Window size clamped to the screen this page is on. Chrome rejects bounds
  // that are less than half on-screen, which used to fail every capture on
  // small or scaled displays ("Bounds must be at least 50% within visible screen space").
  captureWindowBounds() {
    const viewport = this.captureViewportProfile();
    const s = globalThis.screen || {};
    const availW = Math.max(320, Number(s.availWidth) || 1280);
    const availH = Math.max(240, Number(s.availHeight) || 800);
    const availLeft = Number(s.availLeft) || 0;
    const availTop = Number(s.availTop) || 0;
    const wantW = viewport.mobile ? viewport.width + 24 : viewport.width;
    // Normal windows spend ~90px on the tab strip and toolbar.
    const wantH = viewport.height + 90;
    const width = Math.round(Math.min(wantW, availW));
    const height = Math.round(Math.min(wantH, availH));
    return {
      width,
      height,
      left: Math.round(availLeft + Math.max(0, availW - width - 16)),
      top: Math.round(availTop + Math.max(0, availH - height - 16))
    };
  },

  createWindowSafe(options) {
    return new Promise((resolve, reject) => {
      try {
        chrome.windows.create(options, (created) => {
          const err = chrome.runtime?.lastError;
          if (err) reject(new Error(err.message)); else resolve(created);
        });
      } catch (err) { reject(err); }
    });
  },

  // One shared capture window for the whole batch. Separate windows per worker
  // were stacked at the same position, so they covered each other and the
  // hidden ones stopped painting.
  async ensureCaptureHost() {
    const host = this.captureHost;
    if (host?.windowId != null && await this.getWindowByIdSafe(host.windowId)) return host;
    if (host) { this.untrackCaptureWindow(host.windowId); this.captureHost = null; }
    if (!this.captureHostPromise) {
      this.captureHostPromise = this.createCaptureHostWindow()
        .finally(() => { this.captureHostPromise = null; });
    }
    return this.captureHostPromise;
  },

  async createCaptureHostWindow() {
    if (!globalThis.chrome?.windows?.create) throw captureSetupError('当前浏览器不支持截图窗口');
    // A normal window, not a popup: popup windows show a single tab, so extra
    // worker tabs inside one stayed "unloaded" and the capture grabbed the
    // other worker's page instead.
    const base = { url: 'about:blank', type: 'normal', focused: false };
    let win = null;
    try {
      win = await this.createWindowSafe({ ...base, ...this.captureWindowBounds() });
    } catch (err) {
      if (!/bounds|screen/i.test(String(err?.message || ''))) throw captureSetupError(err?.message || '无法创建截图窗口');
      // Let Chrome choose a valid placement when our estimate is still rejected.
      try { win = await this.createWindowSafe(base); }
      catch (retryErr) { throw captureSetupError(retryErr?.message || '无法创建截图窗口'); }
    }
    const tab = win?.tabs?.[0];
    if (win?.id == null || !tab?.id) {
      if (win?.id != null) await this.removeWindowSafe(win.id);
      throw captureSetupError('无法创建临时截图窗口');
    }
    this.trackCaptureWindow(win.id);
    this.captureHost = { windowId: win.id, spareTabId: tab.id };
    return this.captureHost;
  },

  // Gives a worker its own tab inside the shared capture window.
  async createCaptureWindow() {
    const host = await this.ensureCaptureHost();
    let tabId = null;
    if (host.spareTabId != null) {
      tabId = host.spareTabId;
      host.spareTabId = null;
    } else {
      const tab = await new Promise((resolve, reject) => {
        chrome.tabs.create({ windowId: host.windowId, url: 'about:blank', active: false }, (created) => {
          const err = chrome.runtime?.lastError;
          if (err) reject(captureSetupError(err.message)); else resolve(created);
        });
      });
      tabId = tab?.id;
    }
    if (tabId == null) throw captureSetupError('无法创建截图标签页');
    this.trackCaptureTab(tabId);
    // Label the window's tabs before navigation starts so grouping never races
    // with tab activation or capture.
    await this.ensureCaptureTabWorkspace(tabId, { collapsed: false }).catch(() => null);
    return { windowId: host.windowId, tabId };
  },

  activeTabInWindow(windowId) {
    return new Promise((resolve) => {
      try {
        chrome.tabs.query({ windowId, active: true }, (tabs) => {
          void chrome.runtime?.lastError;
          resolve(tabs?.[0] || null);
        });
      } catch (_) { resolve(null); }
    });
  },

  // Start navigation in parallel, then give each page the active tab before
  // waiting for completion. Some sites defer loading until they can paint.
  async captureBookmarkInWindow(windowId, tabId, url, { foreground = false } = {}) {
    if (this.posterAbort) throw stoppedError();
    const { captureTimeout, captureAfterLoad, captureDelay: resourceBudget } = normalizeCaptureTiming(this.settings.thumbnails);
    // Subscribe before navigating. Start the deadline when this tab receives
    // its turn in the capture window, so queued tabs get time to render too.
    const controller = new AbortController();
    const { signal } = controller;
    const removed = globalThis.chrome?.tabs?.onRemoved;
    const tabClosed = (id) => { if (id === tabId) controller.abort(new Error(`No tab with id: ${tabId}`)); };
    const loadError = () => new Error('网页加载超时或标签页已关闭（Navigation timeout）');
    captureControllers.add(controller);
    try {
      removed?.addListener?.(tabClosed);
      const loadReady = this.waitForTabComplete(tabId, 0, url, { beforeNavigate: true, signal });
      await this.navigateCaptureTab(tabId, url);
      const img = await this.withCaptureSlot(async () => {
        signal.throwIfAborted();
        if (this.posterAbort) throw stoppedError();
        const loadTimer = setTimeout(() => controller.abort(loadError()), captureTimeout);
        let restoreFocus = null;
        const revealIfHidden = async () => {
          const info = await this.prepareTabForScreenshot(tabId, { visibilityOnly: true, signal });
          if (info.visibility === 'hidden') restoreFocus = await this.revealCaptureWindow(windowId);
        };
        try {
          if (!foreground) {
            await this.activateTab(tabId);
            const loadedEarly = await Promise.race([loadReady, delay(CAPTURE_VISIBILITY_CHECK_MS).then(() => null)]);
            if (loadedEarly === null) await revealIfHidden();
          }
          const didLoad = await loadReady;
          signal.throwIfAborted();
          if (!didLoad) throw loadError();
          clearTimeout(loadTimer);
          if (this.posterAbort) throw stoppedError();
          const loaded = await this.getTabByIdSafe(tabId);
          if (!loaded || !/^https?:/i.test(loaded.url || '')) throw new Error('网页未能打开（Navigation interrupted）');

          // Give visibility-gated scripts the configured delay before checking their assets.
          if (captureAfterLoad && !foreground && !restoreFocus) await revealIfHidden();
          await waitForCaptureDelay(captureAfterLoad, signal);
          if (this.posterAbort) throw stoppedError();
          const resourceWaitStarted = Date.now();
          const ready = await this.prepareTabForScreenshot(tabId, { resourceBudget, signal });
          if (!foreground && !restoreFocus && (ready.painted === false || ready.timeout)) {
            restoreFocus = await this.revealCaptureWindow(windowId);
            if (restoreFocus) {
              const wasHidden = ready.visibility === 'hidden';
              if (wasHidden) await waitForCaptureDelay(captureAfterLoad, signal);
              const remaining = wasHidden ? resourceBudget : Math.max(0, resourceBudget - (Date.now() - resourceWaitStarted));
              await this.prepareTabForScreenshot(tabId, { resourceBudget: remaining, signal });
            }
          }
          signal.throwIfAborted();
          return await this.captureWindowVisibleTab(windowId, tabId, loaded.url);
        } finally {
          clearTimeout(loadTimer);
          await restoreFocus?.();
        }
      });
      return await posterizeScreenshot(img, this.posterOptions());
    } finally {
      controller.abort();
      removed?.removeListener?.(tabClosed);
      captureControllers.delete(controller);
    }
  },

  // If Chrome has occluded the capture window, briefly reveal it. Restore
  // the prior Chrome window only if the user has left the capture window focused.
  async revealCaptureWindow(windowId) {
    const windows = globalThis.chrome?.windows;
    if (!windows?.getLastFocused || !windows?.update || this.posterAbort) return null;
    const previous = await windows.getLastFocused().catch(() => null);
    if (!previous?.focused || previous.id === windowId) return null;
    const captureWindow = await this.getWindowByIdSafe(windowId);
    if (!captureWindow || this.posterAbort) return null;
    const options = captureWindow.state === 'minimized' ? { focused: true, state: 'normal' } : { focused: true };
    try { await windows.update(windowId, options); }
    catch (_) { return null; }
    return async () => {
      if ((await this.getWindowByIdSafe(windowId))?.focused) {
        await windows.update(previous.id, { focused: true }).catch(() => {});
      }
    };
  },

  navigateCaptureTab(tabId, url) {
    return new Promise((resolve, reject) => {
      chrome.tabs.update(tabId, { url }, (tab) => {
        const err = chrome.runtime?.lastError;
        if (err) reject(new Error(err.message)); else resolve(tab);
      });
    });
  },

  activateTab(tabId) {
    return new Promise((resolve, reject) => {
      chrome.tabs.update(tabId, { active: true }, (tab) => {
        const err = chrome.runtime?.lastError;
        if (err) reject(new Error(err.message)); else resolve(tab);
      });
    });
  },

  // Keep each tab active from readiness checks through the captured frame.
  withCaptureSlot(task) {
    const next = (this.captureSlotChain || Promise.resolve()).then(task, task);
    this.captureSlotChain = next.catch(() => {});
    return next;
  },

  async captureWindowVisibleTab(windowId, tabId, expectedUrl) {
    const assertTarget = async () => {
      if (this.posterAbort) throw new Error('截图队列已停止');
      const front = await this.activeTabInWindow(windowId);
      if (front?.id !== tabId || front.url !== expectedUrl || front.pendingUrl || front.status !== 'complete') {
        throw Object.assign(new Error('截图页面发生切换，已停止取帧'), { captureInterrupted: true });
      }
    };
    const capture = async () => {
      const wait = (this.lastVisibleCaptureAt || 0) + CAPTURE_MIN_INTERVAL_MS - Date.now();
      if (wait > 0) await delay(wait);
      await assertTarget();
      const frame = await new Promise((resolve, reject) => {
        this.lastVisibleCaptureAt = Date.now();
        chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: Number(this.settings.thumbnails?.captureQuality || 82) }, (img) => {
          const err = chrome.runtime?.lastError;
          if (err) reject(new Error(err.message)); else resolve(img);
        });
      });
      await assertTarget();
      return frame;
    };
    try {
      return await capture();
    } catch (err) {
      if (!/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND|quota/i.test(String(err?.message || ''))) throw err;
      await delay(1100);
      return capture();
    }
  },

  // Wait only for work still pending on the visible page. A shared resource
  // budget lets complete pages finish as soon as the viewport has painted.
  async prepareTabForScreenshot(tabId, { resourceBudget = 1800, visibilityOnly = false, signal } = {}) {
    signal?.throwIfAborted();
    if (!globalThis.chrome?.scripting?.executeScript) return { ok: true };
    const injected = new Promise((resolve) => {
      try {
        chrome.scripting.executeScript({
          target: { tabId },
          args: [resourceBudget, visibilityOnly],
          func: async (budgetMs, probe) => {
            const result = (painted) => ({ ok: true, painted, visibility: document.visibilityState });
            if (probe || document.hidden) return result(false);
            const waitUpTo = async (work, ms) => {
              let timer;
              try { return await Promise.race([work, new Promise((done) => { timer = setTimeout(done, ms); })]); }
              finally { clearTimeout(timer); }
            };
            const resources = new AbortController();
            let frame = null;
            try {
              document.documentElement.style.scrollBehavior = 'auto';
              if (document.body) document.body.style.scrollBehavior = 'auto';
              window.scrollTo(0, 0);
              // Give scripts resumed by visibilitychange a chance to add their initial content.
              await new Promise((done) => setTimeout(done, 100));
              const visibleImages = [...document.images].filter((img) => {
                const rect = img.getBoundingClientRect();
                return rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
              }).slice(0, 32);
              const imageReady = visibleImages.map(async (img) => {
                if (!img.complete) await new Promise((done) => {
                  const options = { once: true, signal: resources.signal };
                  img.addEventListener('load', done, options);
                  img.addEventListener('error', done, options);
                });
                await img.decode?.().catch(() => {});
              });
              await waitUpTo(Promise.all([document.fonts?.ready, ...imageReady]), budgetMs);
              if (document.hidden) return result(false);
              const painted = await waitUpTo(new Promise((done) => {
                frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => done(true)); });
              }), 400);
              return result(painted === true);
            } catch (_) {
              return result(false);
            } finally {
              resources.abort();
              if (frame != null) cancelAnimationFrame(frame);
            }
          }
        }, (results) => {
          const err = chrome.runtime?.lastError;
          resolve(err ? { ok: false, error: err.message } : (results?.[0]?.result || { ok: true }));
        });
      } catch (err) { resolve({ ok: false, error: err?.message || String(err) }); }
    });
    let timer;
    let cancel;
    const deadline = visibilityOnly ? 600 : resourceBudget + 1200;
    const limit = new Promise((resolve, reject) => {
      cancel = () => reject(signal.reason);
      signal?.addEventListener('abort', cancel, { once: true });
      timer = setTimeout(() => resolve({ ok: false, timeout: true }), deadline);
    });
    const info = await Promise.race([injected, limit]).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    });
    if (info?.error && /error page|chrome-error/i.test(info.error)) {
      throw new Error('网页无法打开（net::ERR_PAGE_LOAD）');
    }
    if (info?.error && /No tab with id/i.test(info.error)) throw new Error(info.error);
    return info;
  },

  async captureBookmarkPage(url) {
    const tab = await new Promise((resolve, reject) => {
      chrome.tabs.create({ url: 'about:blank', active: true }, (created) => {
        const err = chrome.runtime?.lastError;
        if (err) reject(new Error(err.message)); else resolve(created);
      });
    });
    this.trackCaptureTab(tab.id);
    try {
      await this.ensureCaptureTabWorkspace(tab.id, { collapsed: false });
      return await this.captureBookmarkInWindow(tab.windowId, tab.id, url, { foreground: true });
    } finally {
      this.untrackCaptureTab(tab.id);
      await this.removeTabSafe(tab.id);
    }
  },

  // Resolves once the tab finished loading the page we asked for. A tab that
  // still reports "complete" for its previous page must not end the wait.
  waitForTabComplete(tabId, timeout = 15000, expectedUrl = '', options = {}) {
    return new Promise((resolve) => {
      let settled = false;
      let sawLoading = false;
      let pollTimer = null;
      const cancel = () => finish(false);
      const finish = (loaded) => {
        if (settled) return;
        settled = true;
        options.signal?.removeEventListener('abort', cancel);
        clearTimeout(timer);
        clearTimeout(pollTimer);
        chrome.tabs.onUpdated.removeListener(listener);
        chrome.tabs.onRemoved?.removeListener?.(removedListener);
        resolve(loaded);
      };
      const timer = timeout > 0 ? setTimeout(cancel, timeout) : null;
      const listener = (id, info) => {
        if (id !== tabId) return;
        if (info.status === 'loading') sawLoading = true;
        if (info.status === 'complete' && (sawLoading || !expectedUrl)) finish(true);
      };
      const removedListener = (id) => { if (id === tabId) cancel(); };
      options.signal?.addEventListener('abort', cancel, { once: true });
      chrome.tabs.onUpdated.addListener(listener);
      chrome.tabs.onRemoved?.addListener?.(removedListener);
      const checkCurrent = () => {
        if (settled) return;
        try {
          chrome.tabs.get(tabId, (tab) => {
            void chrome.runtime?.lastError;
            if (!tab) { cancel(); return; }
            if (tab.status === 'loading') sawLoading = true;
            const onTarget = !expectedUrl || (!tab.pendingUrl && tab.url && tab.url !== 'about:blank' && (tab.url === expectedUrl || (options.beforeNavigate && sawLoading)));
            if (tab.status === 'complete' && onTarget) finish(true);
            else if (!settled) pollTimer = setTimeout(checkCurrent, 350);
          });
        } catch (_) {}
      };
      // When registered before chrome.tabs.update(), skip the immediate check so
      // the tab's previous "complete" status cannot prematurely settle the wait.
      if (options.beforeNavigate) pollTimer = setTimeout(checkCurrent, 450);
      else checkCurrent();
    });
  },

  removeWindowSafe(windowId) {
    return new Promise((resolve) => {
      if (!globalThis.chrome?.windows?.remove || windowId == null) { this.untrackCaptureWindow(windowId); resolve(false); return; }
      try {
        chrome.windows.remove(windowId, () => {
          this.untrackCaptureWindow(windowId);
          const err = chrome.runtime?.lastError;
          resolve(!err);
        });
      } catch (_) {
        this.untrackCaptureWindow(windowId);
        resolve(false);
      }
    });
  },

  removeTabSafe(tabId) {
    return new Promise((resolve) => {
      if (!globalThis.chrome?.tabs?.remove || tabId == null) { this.untrackCaptureTab(tabId); resolve(false); return; }
      try {
        chrome.tabs.remove(tabId, () => {
          this.untrackCaptureTab(tabId);
          const err = chrome.runtime?.lastError;
          resolve(!err);
        });
      } catch (_) {
        this.untrackCaptureTab(tabId);
        resolve(false);
      }
    });
  },

  trackCaptureWindow(windowId) {
    if (windowId != null) this.activeCaptureWindows.add(Number(windowId));
  },

  trackCaptureTab(tabId) {
    if (tabId != null) this.activeCaptureTabs.add(Number(tabId));
  },

  untrackCaptureWindow(windowId) {
    if (windowId == null) return;
    const numericWindowId = Number(windowId);
    this.activeCaptureWindows.delete(numericWindowId);
    const groupId = this.captureTabGroupsByWindow.get(numericWindowId);
    if (groupId != null) this.activeCaptureTabGroups.delete(Number(groupId));
    this.captureTabGroupsByWindow.delete(numericWindowId);
  },

  untrackCaptureTab(tabId) {
    if (tabId != null) this.activeCaptureTabs.delete(Number(tabId));
  },

  async cleanupActiveCaptureSurfaces(options = {}) {
    cancelCaptureWaits();
    const windows = [...this.activeCaptureWindows];
    const tabs = [...this.activeCaptureTabs];
    this.captureHost = null;
    this.activeCaptureWindows.clear();
    this.activeCaptureTabs.clear();
    this.activeCaptureTabGroups.clear();
    this.captureTabGroupsByWindow.clear();
    this.captureTabGroupTasksByWindow.clear();
    const jobs = [
      ...windows.map((windowId) => this.removeWindowSafe(windowId)),
      ...tabs.map((tabId) => this.removeTabSafe(tabId))
    ];
    if (options.fireAndForget) {
      jobs.forEach((job) => job.catch?.(() => {}));
      return;
    }
    await Promise.all(jobs);
  }
  });
function encodeCanvasImage(canvas, quality = 0.84) {
  try {
    const webp = canvas.toDataURL('image/webp', quality);
    if (webp && webp.startsWith('data:image/webp')) return webp;
  } catch (_) {}
  return canvas.toDataURL('image/jpeg', quality);
}

function downscaleImage(dataUrl, maxWidth = 960, maxHeight = 600, quality = 0.82) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(maxWidth / img.width, maxHeight / img.height, 1);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(encodeCanvasImage(canvas, quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function posterizeScreenshot(dataUrl, options = {}) {
  const outW = Number(options.width || 840);
  const outH = Number(options.height || 472);
  const quality = Math.max(0.45, Math.min(0.94, Number(options.quality || 0.84)));
  const cropMode = options.cropMode || 'smart';
  const whitePageEnhance = options.whitePageEnhance !== false;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const crop = computePosterCrop(img, outW / outH, cropMode);
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        const stats = sampleImageStats(img, crop);
        if (whitePageEnhance && stats.whiteRatio > 0.62) {
          // Crisp studio paper mat for bright/white doc pages so they read
          // cleanly without blending into light cards or showing raw scrollbars.
          const bgGrad = ctx.createLinearGradient(0, 0, outW, outH);
          bgGrad.addColorStop(0, '#eef2f7');
          bgGrad.addColorStop(1, '#e3e9f3');
          ctx.fillStyle = bgGrad;
          ctx.fillRect(0, 0, outW, outH);
          const scale = outW / 840;
          const pad = Math.round(14 * scale);
          const radius = Math.round(10 * scale);
          const innerW = outW - pad * 2;
          const innerH = outH - pad * 2;
          // Trim ~16px off the right edge of wide desktop shots to drop the OS scrollbar.
          const trimmedCrop = crop.w > 700
            ? { ...crop, w: Math.max(crop.w - 16, crop.w * 0.96) }
            : crop;
          ctx.save();
          ctx.shadowColor = 'rgba(15, 23, 42, 0.09)';
          ctx.shadowBlur = Math.round(16 * scale);
          ctx.shadowOffsetY = Math.round(4 * scale);
          ctx.fillStyle = '#ffffff';
          roundRect(ctx, pad, pad, innerW, innerH, radius);
          ctx.fill();
          ctx.restore();
          ctx.save();
          roundRect(ctx, pad, pad, innerW, innerH, radius);
          ctx.clip();
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(pad, pad, innerW, innerH);
          drawCover(ctx, img, trimmedCrop, pad, pad, innerW, innerH, 0);
          ctx.restore();
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.08)';
          ctx.lineWidth = 1;
          roundRect(ctx, pad + 0.5, pad + 0.5, innerW - 1, innerH - 1, radius);
          ctx.stroke();
        } else {
          drawCover(ctx, img, crop, 0, 0, outW, outH, 0);
        }
        resolve(encodeCanvasImage(canvas, quality));
      } catch (err) {
        console.warn('posterize failed', err);
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function computePosterCrop(img, targetAspect, cropMode = 'smart') {
  const w = img.width;
  const h = img.height;
  let box = { x: 0, y: 0, w, h };
  let anchorY = 0;
  if (cropMode === 'smart') {
    const detected = detectContentBox(img);
    // For webpage screenshots, many pages have a very white background with only
    // thin horizontal text / navigation lines. Only trust the detected box when
    // it represents a real visual region; otherwise use the top viewport crop.
    const canUseDetected = detected
      && detected.w >= w * 0.42
      && detected.h >= h * 0.42
      && (detected.w / Math.max(1, detected.h)) < 4.8;
    if (canUseDetected) {
      const startsNearTop = detected.y <= h * 0.14;
      const expandX = detected.w * 0.08;
      const expandY = detected.h * 0.10;
      const topY = startsNearTop ? 0 : Math.max(0, detected.y - expandY);
      const bottomY = Math.min(h, detected.y + detected.h + expandY);
      box = {
        x: Math.max(0, detected.x - expandX),
        y: topY,
        w: Math.min(w, detected.w + expandX * 2),
        h: Math.max(1, bottomY - topY)
      };
      // Preserve top headers/navbars instead of slicing through them.
      anchorY = startsNearTop ? 0 : 0.14;
    } else {
      box = { x: 0, y: 0, w, h: Math.min(h, Math.round(w / targetAspect)) };
      anchorY = 0;
    }
  } else if (cropMode === 'top') {
    box = { x: 0, y: 0, w, h: Math.min(h, Math.round(w / targetAspect)) };
    anchorY = 0;
  } else {
    box = { x: 0, y: 0, w, h };
    anchorY = 0;
  }
  return fitAspectInside(box, w, h, targetAspect, anchorY);
}

function detectContentBox(img) {
  const max = 420;
  const scale = Math.min(max / img.width, max / img.height, 1);
  const sw = Math.max(1, Math.round(img.width * scale));
  const sh = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;
  let minX = sw, minY = sh, maxX = 0, maxY = 0, count = 0;
  for (let y = 0; y < sh; y += 2) {
    for (let x = 0; x < sw; x += 2) {
      const i = (y * sw + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      const white = r > 244 && g > 244 && b > 244;
      const nearBg = Math.max(r, g, b) - Math.min(r, g, b) < 6 && r > 236;
      if (a > 20 && !white && !nearBg) {
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); count += 1;
      }
    }
  }
  if (count < 80 || minX >= maxX || minY >= maxY) return null;
  return { x: minX / scale, y: minY / scale, w: (maxX - minX) / scale, h: (maxY - minY) / scale };
}

function fitAspectInside(box, imgW, imgH, aspect, anchorY = 0) {
  let { x, y, w, h } = box;
  const current = w / h;
  if (current > aspect) {
    const newW = h * aspect;
    x += (w - newW) / 2;
    w = newW;
  } else {
    const newH = w / aspect;
    y += (h - newH) * anchorY;
    h = newH;
  }
  if (x < 0) x = 0;
  if (y < 0) y = 0;
  if (x + w > imgW) x = imgW - w;
  if (y + h > imgH) y = imgH - h;
  // Safety net: never return an extremely thin crop. If the computed crop is
  // too short, use a normal top viewport crop instead.
  if (h < imgH * 0.30 || w / Math.max(1, h) > aspect * 3) {
    return { x: 0, y: 0, w: imgW, h: Math.min(imgH, Math.round(imgW / aspect)) };
  }
  return { x: Math.max(0, x), y: Math.max(0, y), w: Math.min(imgW, w), h: Math.min(imgH, h) };
}

function sampleImageStats(img, crop) {
  const sw = 120;
  const sh = 68;
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;
  let white = 0;
  const total = sw * sh;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 242 && data[i + 1] > 242 && data[i + 2] > 242) white += 1;
  }
  return { whiteRatio: white / total };
}

function drawCover(ctx, img, crop, x, y, w, h, anchorY = 0) {
  const srcAspect = crop.w / crop.h;
  const dstAspect = w / h;
  let sx = crop.x, sy = crop.y, sw = crop.w, sh = crop.h;
  if (srcAspect > dstAspect) {
    sw = crop.h * dstAspect;
    sx = crop.x + (crop.w - sw) / 2;
  } else {
    sh = crop.w / dstAspect;
    sy = crop.y + (crop.h - sh) * anchorY;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function drawContain(ctx, img, crop, x, y, w, h) {
  const scale = Math.min(w / crop.w, h / crop.h);
  const dw = crop.w * scale;
  const dh = crop.h * scale;
  ctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function inspectPosterImageQuality(dataUrl) {
  return new Promise((resolve) => {
    if (!dataUrl) {
      resolve({ stripLike: true, whiteRatio: 1, nonBgRatio: 0, contentHeightRatio: 0 });
      return;
    }
    const img = new Image();
    img.onload = () => {
      try {
        const sw = 160;
        const sh = 90;
        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, sw, sh);
        const data = ctx.getImageData(0, 0, sw, sh).data;
        let white = 0;
        let nonBg = 0;
        let colored = 0;
        let dark = 0;
        let minY = sh;
        let maxY = 0;
        const total = sw * sh;
        for (let y = 0; y < sh; y += 1) {
          for (let x = 0; x < sw; x += 1) {
            const i = (y * sw + x) * 4;
            const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
            if (a < 12) continue;
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const isWhite = r > 244 && g > 244 && b > 244;
            const isNearBg = max - min < 8 && r > 232 && g > 232 && b > 232;
            if (isWhite) white += 1;
            if (!isWhite && !isNearBg) {
              nonBg += 1;
              minY = Math.min(minY, y);
              maxY = Math.max(maxY, y);
            }
            if (max - min > 32 && max > 80) colored += 1;
            if (r < 70 && g < 70 && b < 70) dark += 1;
          }
        }
        const whiteRatio = white / total;
        const nonBgRatio = nonBg / total;
        const coloredRatio = colored / total;
        const darkRatio = dark / total;
        const contentHeightRatio = nonBg ? (maxY - minY + 1) / sh : 0;
        // Bad captures are typically almost all white/gray and contain only a few
        // horizontal hairlines.  Reject those so the UI falls back to a designed card
        // instead of saving a strip-like screenshot.
        const stripLike =
          nonBgRatio < 0.022 ||
          (whiteRatio > 0.86 && nonBgRatio < 0.075 && coloredRatio < 0.020 && darkRatio < 0.035) ||
          (contentHeightRatio < 0.18 && nonBgRatio < 0.12);
        resolve({ stripLike, whiteRatio, nonBgRatio, coloredRatio, darkRatio, contentHeightRatio });
      } catch (err) {
        console.warn('poster quality inspect failed', err);
        resolve({ stripLike: false, whiteRatio: 0, nonBgRatio: 1, contentHeightRatio: 1 });
      }
    };
    img.onerror = () => resolve({ stripLike: true, whiteRatio: 1, nonBgRatio: 0, contentHeightRatio: 0 });
    img.src = dataUrl;
  });
}

function createDesignedFallbackPoster(bookmark, options = {}) {
  const outW = Number(options.width || 840);
  const outH = Number(options.height || 472);
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  const domain = normalizeDisplayDomain(bookmark?.domain || BookmarkUtils.getDomain(bookmark?.url || '') || 'website');
  const title = normalizePosterTitle(bookmark?.title || domain || '未命名书签', domain);
  const folder = shorten(bookmark?.folderPath || '未分类', 18);
  const theme = fallbackPosterTheme(domain, title);
  const scale = outW / 640;

  drawFallbackBackground(ctx, outW, outH, theme, scale);
  drawFallbackDecor(ctx, outW, outH, theme, scale);
  drawFallbackBrowserShell(ctx, outW, outH, domain, theme, scale);
  drawFallbackHero(ctx, outW, outH, domain, title, folder, theme, scale);
  drawFallbackStatusBand(ctx, outW, outH, domain, theme, scale);

  return encodeCanvasImage(canvas, Math.max(0.82, Math.min(0.94, Number(options.quality || 0.88))));
}

function fallbackPosterTheme(domain, title) {
  const seed = hashCode(`${domain}|${title}`);
  const palette = [
    { bg0: '#0f1b33', bg1: '#1a2f56', bg2: '#2558b8', accent: '#6fa4ff', accent2: '#dce9ff', chip: '#eaf2ff', text: '#f8fafc' },
    { bg0: '#1c1934', bg1: '#2f295c', bg2: '#5b46b8', accent: '#b19dff', accent2: '#eae4ff', chip: '#f2edff', text: '#f8fafc' },
    { bg0: '#0d2b2a', bg1: '#164744', bg2: '#1b7a6b', accent: '#6bd8c5', accent2: '#d5f7f0', chip: '#e7fff5', text: '#f8fafc' },
    { bg0: '#271e1b', bg1: '#42312a', bg2: '#8a5337', accent: '#f1b288', accent2: '#fde8d8', chip: '#fff4ec', text: '#fdf8f4' },
    { bg0: '#eef3fb', bg1: '#e1eaf8', bg2: '#cddcf3', accent: '#2f63d6', accent2: '#172033', chip: '#ffffff', text: '#162032', light: true },
    { bg0: '#edf5f1', bg1: '#deede6', bg2: '#c5dfd4', accent: '#1f7a5c', accent2: '#14231d', chip: '#ffffff', text: '#13241d', light: true }
  ];
  return { ...palette[seed % palette.length], seed };
}

function drawFallbackBackground(ctx, outW, outH, theme) {
  const grad = ctx.createLinearGradient(0, 0, outW, outH);
  grad.addColorStop(0, theme.bg0);
  grad.addColorStop(0.58, theme.bg1);
  grad.addColorStop(1, theme.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, outW, outH);
}

function drawFallbackDecor(ctx, outW, outH, theme, scale) {
  // Subtle ambient glow + fine architectural dot grid (no busy stripes).
  ctx.save();
  const glow = ctx.createRadialGradient(outW * 0.82, outH * 0.16, 12 * scale, outW * 0.82, outH * 0.16, outW * 0.52);
  glow.addColorStop(0, theme.light ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.14)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, outW, outH);

  ctx.fillStyle = theme.light ? 'rgba(22,32,50,0.06)' : 'rgba(255,255,255,0.07)';
  const step = Math.max(18, Math.round(22 * scale));
  for (let y = step; y < outH; y += step) {
    for (let x = step; x < outW; x += step) {
      ctx.beginPath();
      ctx.arc(x, y, 1.1 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawFallbackBrowserShell(ctx, outW, outH, domain, theme, scale) {
  // Minimal frosted window chrome bar across the top edge.
  const barH = 34 * scale;
  ctx.save();
  ctx.fillStyle = theme.light ? 'rgba(255,255,255,0.58)' : 'rgba(255,255,255,0.07)';
  ctx.fillRect(0, 0, outW, barH);
  ctx.fillStyle = theme.light ? 'rgba(22,32,50,0.08)' : 'rgba(255,255,255,0.10)';
  ctx.fillRect(0, barH, outW, 1);

  const dots = theme.light ? ['rgba(15,23,42,0.18)', 'rgba(15,23,42,0.14)', 'rgba(15,23,42,0.10)'] : ['rgba(255,255,255,0.34)', 'rgba(255,255,255,0.24)', 'rgba(255,255,255,0.16)'];
  dots.forEach((color, idx) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc((20 + idx * 13) * scale, barH / 2, 3.6 * scale, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.font = `600 ${Math.round(11 * scale)}px "Segoe UI","PingFang SC","Microsoft YaHei UI",sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = theme.light ? 'rgba(22,32,50,0.55)' : 'rgba(255,255,255,0.62)';
  ctx.fillText(shorten(domain, 42), outW - 18 * scale, barH / 2);
  ctx.restore();
}

function drawFallbackHero(ctx, outW, outH, domain, title, folder, theme, scale) {
  const padX = 36 * scale;
  const initials = posterInitials(domain, title);
  const badgeSize = 54 * scale;
  const badgeY = Math.round(outH * 0.24);

  // Clean architectural monogram tile.
  ctx.save();
  ctx.shadowColor = theme.light ? 'rgba(15,23,42,0.10)' : 'rgba(0,0,0,0.28)';
  ctx.shadowBlur = 18 * scale;
  ctx.shadowOffsetY = 6 * scale;
  ctx.fillStyle = theme.light ? '#ffffff' : 'rgba(255,255,255,0.14)';
  roundRect(ctx, padX, badgeY, badgeSize, badgeSize, 14 * scale);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = theme.light ? 'rgba(15,23,42,0.08)' : 'rgba(255,255,255,0.20)';
  ctx.lineWidth = 1;
  roundRect(ctx, padX, badgeY, badgeSize, badgeSize, 14 * scale);
  ctx.stroke();

  ctx.fillStyle = theme.light ? theme.accent : '#ffffff';
  ctx.font = `800 ${Math.round(21 * scale)}px "Segoe UI","PingFang SC","Microsoft YaHei UI",sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials, padX + badgeSize / 2, badgeY + badgeSize / 2 + 1 * scale);

  // Left-aligned editorial title.
  ctx.save();
  ctx.fillStyle = theme.text;
  ctx.font = `700 ${Math.round(25 * scale)}px "Segoe UI","PingFang SC","Microsoft YaHei UI",sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const titleY = badgeY + badgeSize + 36 * scale;
  const maxWidth = outW - padX * 2;
  const lineHeight = 32 * scale;
  const words = String(title || '').split(/\s+/).filter(Boolean);
  const tokens = words.length > 1 ? words : String(title || '').split('');
  const useWords = words.length > 1;
  let line = '';
  const lines = [];
  let truncated = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const next = useWords ? `${line}${line ? ' ' : ''}${tokens[i]}` : `${line}${tokens[i]}`;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = tokens[i];
      if (lines.length >= 2) { truncated = true; break; }
    } else line = next;
  }
  if (line && lines.length < 2) lines.push(line);
  else if (line && lines.length >= 2) truncated = true;
  if (truncated && lines.length === 2) lines[1] = lines[1].length > 1 ? `${lines[1].slice(0, -1)}…` : lines[1];
  lines.forEach((l, idx) => ctx.fillText(l, padX, titleY + idx * lineHeight));
  ctx.restore();
}

function drawFallbackChip(ctx, x, y, text, theme, scale, variant = 0) {
  const chipText = shorten(text, 18);
  ctx.save();
  ctx.font = `600 ${Math.round(11 * scale)}px "Segoe UI","PingFang SC","Microsoft YaHei UI",sans-serif`;
  const w = Math.min(130 * scale, Math.max(60 * scale, ctx.measureText(chipText).width + 22 * scale));
  const h = 24 * scale;
  ctx.fillStyle = theme.light ? 'rgba(255,255,255,0.72)' : 'rgba(255,255,255,0.12)';
  roundRect(ctx, x, y, w, h, 8 * scale);
  ctx.fill();
  ctx.fillStyle = theme.light ? (variant ? theme.accent : '#475569') : 'rgba(255,255,255,0.82)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(chipText, x + 11 * scale, y + h / 2 + 0.5 * scale);
  ctx.restore();
}

function drawFallbackStatusBand(ctx, outW, outH, domain, theme, scale) {
  const y = outH - 36 * scale;
  const padX = 36 * scale;
  ctx.save();
  ctx.font = `600 ${Math.round(11 * scale)}px "Segoe UI","PingFang SC","Microsoft YaHei UI",sans-serif`;
  ctx.fillStyle = theme.light ? 'rgba(22,32,50,0.48)' : 'rgba(255,255,255,0.52)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(shorten(domain, 34), padX, y);

  const pill = '本地封面';
  const pillW = 66 * scale;
  const pillH = 22 * scale;
  ctx.fillStyle = theme.light ? 'rgba(255,255,255,0.78)' : 'rgba(255,255,255,0.14)';
  roundRect(ctx, outW - padX - pillW, y - pillH / 2, pillW, pillH, 999);
  ctx.fill();
  ctx.fillStyle = theme.light ? theme.accent : 'rgba(255,255,255,0.88)';
  ctx.textAlign = 'center';
  ctx.fillText(pill, outW - padX - pillW / 2, y + 0.5 * scale);
  ctx.restore();
}

function posterInitials(domain, title) {
  const base = (domain || title || 'W').replace(/\.[a-z]{2,}$/i, '').replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, ' ').trim();
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  const text = parts[0] || title || 'W';
  return String(text).slice(0, 2).toUpperCase();
}

function wrapCanvasTextCentered(ctx, text, centerX, y, maxWidth, lineHeight, maxLines = 2) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const chars = String(text || '').split('');
  const useWords = words.length > 1;
  const tokens = useWords ? words : chars;
  let line = '';
  let lines = [];
  let truncated = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const testLine = useWords ? `${line}${line ? ' ' : ''}${token}` : `${line}${token}`;
    if (ctx.measureText(testLine).width > maxWidth && line) {
      lines.push(line);
      line = token;
      if (lines.length >= maxLines) { truncated = true; break; }
    } else {
      line = testLine;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  else if (line && lines.length >= maxLines) truncated = true;
  if (lines.length > maxLines) lines = lines.slice(0, maxLines);
  // Only ellipsise when text was really dropped; the old shorten() call passed
  // the full length as its limit and therefore never changed anything.
  if (truncated && lines.length === maxLines) {
    const last = lines.length - 1;
    lines[last] = lines[last].length > 1 ? `${lines[last].slice(0, -1)}…` : lines[last];
  }
  const startY = y - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((l, idx) => ctx.fillText(l, centerX, startY + idx * lineHeight));
}


  app.posterHelpers = { downscaleImage, posterizeScreenshot, computePosterCrop, detectContentBox, fitAspectInside, sampleImageStats, drawCover, drawContain, roundRect, inspectPosterImageQuality, createDesignedFallbackPoster, fallbackPosterTheme, drawFallbackBackground, drawFallbackDecor, drawFallbackBrowserShell, drawFallbackHero, drawFallbackChip, drawFallbackStatusBand, posterInitials, wrapCanvasTextCentered };
}
