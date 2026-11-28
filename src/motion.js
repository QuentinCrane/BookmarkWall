/* Bookmark Poster Wall motion coordinator.
 * Keeps object identity across the full-grid re-render by naming only the cards
 * that are actually visible, using the stable bookmark id as the transition key.
 * Works in the browser and in Node tests (no DOM assumptions at load time).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BookmarkWallMotion = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CARD_SELECTOR = '.poster-card[data-id]';
  const POSTER_NAME = 'bw-poster-flight';
  const POSTER_CLASS = 'poster';
  const LEAVING_CLASS = 'poster leaving';
  const RUNNING_FLAG = 'bw-vt-running';
  const DEFAULT_MAX_CARDS = 28;
  // A card must show at least this share of its own area before it is worth a
  // snapshot. Half-visible cards still animate, barely-visible ones do not.
  const DEFAULT_MIN_VISIBLE_RATIO = 0.35;
  const WATCHDOG_MS = 1600;

  function hashName(value) {
    const text = String(value === undefined || value === null ? '' : value);
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(36);
  }

  // Names must be a valid CSS <custom-ident>: latin letters, digits, dashes.
  // A deterministic hash keeps old and new nodes on the same name even after
  // the whole grid is re-created with innerHTML.
  function viewTransitionNameFor(id) {
    return `bw-card-${hashName(id)}`;
  }

  function prefersReducedMotion(matchMedia) {
    if (typeof matchMedia !== 'function') return false;
    try {
      const query = matchMedia('(prefers-reduced-motion: reduce)');
      return Boolean(query && query.matches);
    } catch (_) {
      return false;
    }
  }

  function supportsViewTransition(doc) {
    return Boolean(doc && typeof doc.startViewTransition === 'function');
  }

  function pageHidden(doc) {
    return Boolean(doc && doc.visibilityState === 'hidden');
  }

  function visibleRatio(rect, viewport) {
    if (!rect || !viewport) return 0;
    const width = Math.min(rect.right, viewport.width) - Math.max(rect.left, 0);
    const height = Math.min(rect.bottom, viewport.height) - Math.max(rect.top, 0);
    if (!(width > 0) || !(height > 0)) return 0;
    const area = Math.abs((rect.width || 0) * (rect.height || 0));
    if (!area) return 0;
    return (width * height) / area;
  }

  function rectIsEligible(rect, viewport, minRatio = DEFAULT_MIN_VISIBLE_RATIO) {
    if (!rect) return false;
    if (!(rect.width > 0) || !(rect.height > 0)) return false;
    return visibleRatio(rect, viewport) >= minRatio;
  }

  /**
   * Pick the cards worth animating. Order follows the DOM so the first screenful
   * wins the budget, and names stay unique even when ids sanitise to the same text.
   */
  function collectCandidates(cards, getRect, viewport, options = {}) {
    const limit = Number.isFinite(options.limit) ? Math.max(0, options.limit) : DEFAULT_MAX_CARDS;
    const minRatio = Number.isFinite(options.minRatio) ? options.minRatio : DEFAULT_MIN_VISIBLE_RATIO;
    const picked = [];
    const usedIds = new Set();
    const usedNames = new Set();
    for (const card of cards || []) {
      if (picked.length >= limit) break;
      const id = card && card.dataset ? card.dataset.id : undefined;
      if (!id || usedIds.has(String(id))) continue;
      const rect = getRect(card);
      if (!rectIsEligible(rect, viewport, minRatio)) continue;
      const name = viewTransitionNameFor(id);
      if (usedNames.has(name)) continue;
      usedIds.add(String(id));
      usedNames.add(name);
      picked.push({ id: String(id), name, node: card });
    }
    return picked;
  }

  class MotionCoordinator {
    constructor(doc, options = {}) {
      this.doc = doc || (typeof document !== 'undefined' ? document : null);
      this.maxCards = Number.isFinite(options.maxCards) ? options.maxCards : DEFAULT_MAX_CARDS;
      this.viewportCards = options.viewportCards;
      this.watchdogMs = Number.isFinite(options.watchdogMs) ? options.watchdogMs : WATCHDOG_MS;
      this.matchMedia = options.matchMedia
        || (this.doc && this.doc.defaultView && typeof this.doc.defaultView.matchMedia === 'function'
          ? this.doc.defaultView.matchMedia.bind(this.doc.defaultView)
          : null);
      this.active = null;
      this.stats = { started: 0, skipped: 0, completed: 0, aborted: 0, failed: 0, superseded: 0 };
      this._serial = 0;
      this._updating = false;
      this._named = new Set();
      this._settleQueue = [];
      this._watchdog = 0;
    }

    get supported() {
      return supportsViewTransition(this.doc);
    }

    get reducedMotion() {
      return prefersReducedMotion(this.matchMedia);
    }

    canAnimate() {
      return this.supported && !this.reducedMotion && !pageHidden(this.doc);
    }

    isRunning() {
      return Boolean(this.active);
    }

    isUpdating() {
      return this._updating;
    }

    /** Run `fn` once the current transaction has settled (immediately if idle). */
    afterSettled(fn) {
      if (typeof fn !== 'function') return;
      if (!this.active) { fn(); return; }
      this._settleQueue.push(fn);
    }

    gridCards(grid) {
      if (!grid || typeof grid.querySelectorAll !== 'function') return [];
      return [...grid.querySelectorAll(CARD_SELECTOR)];
    }

    _viewport() {
      const view = this.doc && this.doc.defaultView;
      return {
        width: (view && view.innerWidth) || (this.doc.documentElement && this.doc.documentElement.clientWidth) || 0,
        height: (view && view.innerHeight) || (this.doc.documentElement && this.doc.documentElement.clientHeight) || 0
      };
    }

    collect(grid, maxCards) {
      const cards = this.viewportCards ? this.viewportCards(grid) : this.gridCards(grid);
      if (!cards.length) return [];
      const viewport = this._viewport();
      if (!viewport.width || !viewport.height) return [];
      return collectCandidates(cards, (card) => card.getBoundingClientRect(), viewport, {
        limit: Number.isFinite(maxCards) ? maxCards : this.maxCards
      });
    }

    assignName(node, name, className = POSTER_CLASS) {
      if (!node || !node.style) return;
      node.style.viewTransitionName = name;
      // Lets the stylesheet round the flying snapshot and fade leaving cards
      // faster; ignored by browsers without view-transition-class support.
      node.style.viewTransitionClass = className;
      this._named.add(node);
    }

    clearName(node) {
      if (!node || !node.style) return;
      node.style.viewTransitionName = '';
      node.style.viewTransitionClass = '';
      this._named.delete(node);
    }

    /** Drop every temporary name so the next paint has no leftover identity. */
    releaseNames() {
      this._named.forEach((node) => {
        if (!node || !node.style) return;
        node.style.viewTransitionName = '';
        node.style.viewTransitionClass = '';
      });
      this._named.clear();
    }

    _flag(on) {
      const el = this.doc && this.doc.documentElement;
      if (!el || !el.classList) return;
      el.classList.toggle(RUNNING_FLAG, Boolean(on));
    }

    _begin(cause) {
      if (this.active) {
        this.stats.superseded += 1;
        // A superseded transaction will never settle on its own. Flush its
        // deferred callbacks now so they are not stranded until the next run.
        this._flushSettled();
      }
      this._serial += 1;
      this.releaseNames();
      // The new state is swapped in one frame: cross-fading the page would
      // double-expose its text and make the dialog look see-through.
      this._flag(true);
      this.active = { token: this._serial, cause, transition: null, finishedSettled: false };
      return this._serial;
    }

    _armWatchdog(token) {
      this._clearWatchdog();
      const view = this.doc && this.doc.defaultView;
      const setTimer = (view && view.setTimeout) || (typeof setTimeout === 'function' ? setTimeout : null);
      if (!setTimer || !this.watchdogMs) return;
      this._watchdog = setTimer(() => {
        this._watchdog = 0;
        if (!this.active || this.active.token !== token) return;
        // A finished transition already schedules its own settle; only force
        // one when the animation is genuinely stuck.
        if (this.active.finishedSettled) return;
        this._settle(token);
      }, this.watchdogMs);
    }

    _clearWatchdog() {
      if (!this._watchdog) return;
      const view = this.doc && this.doc.defaultView;
      const clear = (view && view.clearTimeout) || (typeof clearTimeout === 'function' ? clearTimeout : null);
      if (clear) clear(this._watchdog);
      this._watchdog = 0;
    }

    _settle(token) {
      if (!this.active || this.active.token !== token) return;
      this.active = null;
      this._clearWatchdog();
      this.releaseNames();
      this._flag(false);
      this.stats.completed += 1;
      this._flushSettled();
    }

    _flushSettled() {
      const queue = this._settleQueue;
      this._settleQueue = [];
      queue.forEach((fn) => {
        try {
          fn();
        } catch (error) {
          if (typeof console !== 'undefined' && console.warn) console.warn('motion settle callback failed', error);
        }
      });
    }

    _track(transition, token, cause) {
      if (this.active && this.active.token === token) this.active.transition = transition;
      this._armWatchdog(token);
      const settle = () => this._settle(token);
      if (transition && typeof transition.ready === 'object' && transition.ready) {
        transition.ready.then(() => { this.stats.started += 1; }, () => {
          // Duplicate names or an interrupted run: the DOM is already correct,
          // only the animation is skipped.
          this.stats.aborted += 1;
          this.releaseNames();
        });
      }
      if (transition && typeof transition.finished === 'object' && transition.finished) {
        const markFinished = () => {
          if (this.active && this.active.token === token) this.active.finishedSettled = true;
        };
        transition.finished.then(
          () => { markFinished(); settle(); },
          () => { markFinished(); settle(); }
        );
      } else {
        settle();
      }
    }

    _syncNames(grid, candidates) {
      const byId = new Map();
      this.gridCards(grid).forEach((node) => {
        const id = node.dataset ? node.dataset.id : undefined;
        if (id && !byId.has(String(id))) byId.set(String(id), node);
      });
      candidates.forEach((candidate) => {
        const node = byId.get(candidate.id);
        if (node) this.assignName(node, candidate.name);
      });
      // Cards that only exist in the new state deliberately stay unnamed:
      // naming them mid-update makes Chrome drop the snapshots of unrelated
      // groups in the same transition, so entries fade with the page instead.
    }

    /**
     * Animate a synchronous grid update. Cards keep their identity by bookmark
     * id; cards that only exist in one of the two states are classified through
     * `survivingIds` so the leaving ones fade out instead of lingering.
     */
    run(options = {}) {
      const { grid, update, cause = 'layout' } = options;
      if (typeof update !== 'function') throw new TypeError('motion.run requires an update callback');
      if (!grid || !this.canAnimate()) {
        this.stats.skipped += 1;
        update();
        return null;
      }
      const candidates = this.collect(grid, options.maxCards);
      if (!candidates.length) {
        this.stats.skipped += 1;
        update();
        return null;
      }
      const token = this._begin(cause);
      const survivors = options.survivingIds && typeof options.survivingIds.has === 'function'
        ? options.survivingIds
        : null;
      candidates.forEach((candidate) => {
        // Cards that will not survive the rebuild only need to leave; holding
        // them at full opacity would park stale posters on top of the new wall.
        const leaving = survivors ? !survivors.has(candidate.id) : false;
        this.assignName(candidate.node, candidate.name, leaving ? LEAVING_CLASS : POSTER_CLASS);
      });
      let transition;
      try {
        transition = this.doc.startViewTransition(() => {
          this._updating = true;
          try {
            update();
            this._syncNames(grid, candidates);
          } finally {
            this._updating = false;
          }
        });
      } catch (error) {
        this._updating = false;
        this.active = null;
        this.releaseNames();
        this._flag(false);
        this.stats.failed += 1;
        // The API refused to start, but the user's action still has to land.
        update();
        this._flushSettled();
        return null;
      }
      this._track(transition, token, cause);
      return transition;
    }

    /**
     * Shared-poster transition between a card cover and the edit dialog.
     * direction 'open' : card cover -> dialog preview
     * direction 'close': dialog preview -> card cover
     * Returns true when the transition took over the DOM update.
     */
    runMorph(options = {}) {
      const { modal, source, update, direction = 'open', cause = 'edit' } = options;
      if (typeof update !== 'function') return false;
      if (!modal || !source || !source.style || !this.canAnimate()) return false;
      const preview = modal.querySelector('[data-motion-poster]');
      if (!preview || !preview.style) return false;
      if (direction === 'open' && preview.hidden) return false;
      const token = this._begin(cause);
      if (direction === 'open') this.assignName(source, POSTER_NAME);
      else this.assignName(preview, POSTER_NAME);
      let transition;
      try {
        transition = this.doc.startViewTransition(() => {
          this._updating = true;
          try {
            if (direction === 'open') this.clearName(source);
            else this.clearName(preview);
            update();
            const target = direction === 'open'
              ? modal.querySelector('[data-motion-poster]')
              : source;
            if (target && target.style && !target.hidden) this.assignName(target, POSTER_NAME);
          } finally {
            this._updating = false;
          }
        });
      } catch (error) {
        this._updating = false;
        this.active = null;
        this.releaseNames();
        this._flag(false);
        this.stats.failed += 1;
        // startViewTransition threw before the DOM update ran, so this is the
        // only (compensating) update for the failed transition.
        update();
        this._flushSettled();
        return true;
      }
      this._track(transition, token, cause);
      return true;
    }
  }

  return {
    CARD_SELECTOR,
    POSTER_NAME,
    POSTER_CLASS,
    LEAVING_CLASS,
    RUNNING_FLAG,
    DEFAULT_MAX_CARDS,
    DEFAULT_MIN_VISIBLE_RATIO,
    viewTransitionNameFor,
    prefersReducedMotion,
    supportsViewTransition,
    pageHidden,
    visibleRatio,
    rectIsEligible,
    collectCandidates,
    MotionCoordinator
  };
});
