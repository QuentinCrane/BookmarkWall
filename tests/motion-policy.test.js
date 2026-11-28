const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

function ok(condition, message) {
  assert.ok(condition, message);
  console.log(`✓ ${message}`);
}

function loadMotion() {
  const sandbox = { console };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join('src', 'motion.js'), 'utf8'), sandbox, { filename: 'src/motion.js' });
  return sandbox.BookmarkWallMotion;
}

const motion = loadMotion();
const { MotionCoordinator, viewTransitionNameFor, rectIsEligible, visibleRatio, collectCandidates } = motion;

function rect(top, left, width, height) {
  return { top, left, width, height, right: left + width, bottom: top + height };
}

function fakeClassList() {
  const values = new Set();
  return {
    values,
    add: (name) => values.add(name),
    remove: (name) => values.delete(name),
    toggle: (name, on) => (on ? values.add(name) : values.delete(name)),
    contains: (name) => values.has(name)
  };
}

function makeCard(id, box) {
  return {
    dataset: id === undefined ? {} : { id: String(id) },
    style: {},
    hidden: false,
    getBoundingClientRect: () => box
  };
}

function makeGrid(cards) {
  const grid = {
    items: cards,
    querySelectorAll: () => grid.items,
    querySelector: () => null
  };
  return grid;
}

function makeDoc(options = {}) {
  const doc = {
    documentElement: { classList: fakeClassList() },
    visibilityState: options.hidden ? 'hidden' : 'visible',
    defaultView: {
      innerWidth: 1200,
      innerHeight: 800,
      matchMedia: (query) => ({ matches: options.reduced === true && query.includes('prefers-reduced-motion') }),
      setTimeout: options.setTimeout || ((fn, ms) => setTimeout(fn, ms)),
      clearTimeout: options.clearTimeout || ((handle) => clearTimeout(handle))
    }
  };
  if (options.noApi !== true) {
    doc.startViewTransition = (update) => {
      doc.transitions.push(update);
      if (options.throwOnStart) throw new Error('transition refused');
      let finishResolve = null;
      const result = {
        ready: options.rejectReady ? Promise.reject(new Error('duplicate name')) : Promise.resolve(),
        finished: options.neverFinish
          ? new Promise(() => {})
          : new Promise((resolve) => { finishResolve = resolve; })
      };
      doc.finishTransition = () => {
        if (finishResolve) finishResolve();
        finishResolve = null;
      };
      // The browser captures the old state first, then calls the update
      // callback on a later task, then settles the transition.
      queueMicrotask(() => {
        try {
          update();
        } catch (_) {
          // The real API rejects `ready` instead of throwing here.
        }
        if (!options.neverFinish && !options.manualFinish) queueMicrotask(doc.finishTransition);
      });
      result.ready.catch(() => {});
      return result;
    };
  }
  doc.transitions = [];
  return doc;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function testNames() {
  const first = viewTransitionNameFor('4581');
  ok(first === viewTransitionNameFor('4581'), 'view transition names are deterministic for the same bookmark id');
  ok(first !== viewTransitionNameFor('4582'), 'different bookmark ids get different names');
  ok(/^bw-card-[a-z0-9]+$/.test(first), 'names are valid CSS custom identifiers');
  const weird = viewTransitionNameFor('a b/c:中文');
  ok(/^bw-card-[a-z0-9]+$/.test(weird), 'ids with unsafe characters still produce a safe name');
  ok(viewTransitionNameFor('') === viewTransitionNameFor('') && /^bw-card-/.test(viewTransitionNameFor('')), 'empty ids stay stable instead of throwing');
}

function testVisibility() {
  const viewport = { width: 1200, height: 800 };
  ok(rectIsEligible(rect(100, 100, 200, 150), viewport), 'fully visible cards are eligible');
  ok(!rectIsEligible(rect(900, 100, 200, 150), viewport), 'cards below the viewport are skipped');
  ok(!rectIsEligible(rect(-400, 100, 200, 150), viewport), 'cards scrolled far above are skipped');
  ok(rectIsEligible(rect(700, 100, 200, 150), viewport), 'partially visible cards with enough area are kept');
  ok(!rectIsEligible(rect(795, 100, 200, 160), viewport), 'barely peeking cards are skipped');
  ok(!rectIsEligible(rect(10, 10, 0, 0), viewport), 'zero-sized cards are skipped');
  ok(Math.abs(visibleRatio(rect(0, 0, 100, 100), { width: 50, height: 100 }) - 0.5) < 0.001, 'visible ratio measures the visible share');
}

function testCollect() {
  const cards = [
    makeCard('1', rect(20, 20, 200, 150)),
    makeCard('2', rect(20, 300, 200, 150)),
    makeCard('2', rect(20, 600, 200, 150)),
    makeCard('3', rect(2000, 20, 200, 150)),
    makeCard(undefined, rect(20, 20, 200, 150))
  ];
  const picked = collectCandidates(cards, (card) => card.getBoundingClientRect(), { width: 1200, height: 800 }, { limit: 10 });
  ok(picked.length === 2, 'only visible cards with an id are collected');
  ok(picked[0].id === '1' && picked[1].id === '2', 'collection keeps DOM order');
  const names = new Set(picked.map((item) => item.name));
  ok(names.size === picked.length, 'collected names are unique within one transaction');
  const capped = collectCandidates(cards, (card) => card.getBoundingClientRect(), { width: 1200, height: 800 }, { limit: 1 });
  ok(capped.length === 1, 'candidate collection honours the snapshot budget');
}

async function testRunAnimatesMatchingCards() {
  const doc = makeDoc({ manualFinish: true });
  const before = [makeCard('1', rect(20, 20, 200, 150)), makeCard('2', rect(20, 300, 200, 150))];
  const grid = makeGrid(before);
  const coordinator = new MotionCoordinator(doc, { watchdogMs: 0 });
  let updates = 0;
  coordinator.run({
    grid,
    cause: 'sort',
    update: () => {
      updates += 1;
      grid.items = [makeCard('2', rect(20, 20, 200, 150)), makeCard('3', rect(20, 300, 200, 150))];
    }
  });
  ok(updates === 0, 'the grid update waits for the old state to be captured');
  ok(before[0].style.viewTransitionName === viewTransitionNameFor('1'), 'surviving old cards are named before the snapshot');
  ok(before[1].style.viewTransitionName === viewTransitionNameFor('2'), 'every surviving old card gets its own name');
  ok(doc.documentElement.classList.contains(motion.RUNNING_FLAG), 'the running flag mutes the old stagger animation');
  ok(coordinator.isRunning(), 'the coordinator reports an in-flight transaction');

  await tick();
  ok(updates === 1, 'the update callback runs inside the transition');
  ok(grid.items[0].style.viewTransitionName === viewTransitionNameFor('2'), 'the same bookmark id keeps the same name after the re-render');
  ok(!grid.items[1].style.viewTransitionName, 'cards that only appear in the new state stay unnamed so Chrome keeps the other snapshots');
  ok(grid.items[0].style.viewTransitionClass === 'poster', 'named cards carry the poster class for rounded snapshots');
  ok(coordinator.isRunning(), 'the transaction stays open until the animation settles');

  doc.finishTransition();
  await tick();
  ok(!coordinator.isRunning(), 'the transaction settles when the transition finishes');
  ok(!before[1].style.viewTransitionName && !grid.items[0].style.viewTransitionName, 'temporary names are cleared after the transition');
  ok(!grid.items[0].style.viewTransitionClass, 'the poster class is cleared together with the name');
  ok(!doc.documentElement.classList.contains(motion.RUNNING_FLAG), 'the running flag is removed after settling');
}

async function testFallbacks() {
  const reducedDoc = makeDoc({ reduced: true });
  const reducedGrid = makeGrid([makeCard('1', rect(20, 20, 200, 150))]);
  const reducedCoordinator = new MotionCoordinator(reducedDoc, { watchdogMs: 0 });
  let reducedUpdates = 0;
  reducedCoordinator.run({ grid: reducedGrid, update: () => { reducedUpdates += 1; } });
  ok(reducedUpdates === 1 && reducedDoc.transitions.length === 0, 'reduced motion skips the snapshot but still updates');
  ok(reducedCoordinator.stats.skipped === 1, 'skipped transitions are counted');

  const hiddenDoc = makeDoc({ hidden: true });
  const hiddenCoordinator = new MotionCoordinator(hiddenDoc, { watchdogMs: 0 });
  ok(!hiddenCoordinator.canAnimate(), 'a hidden tab never starts a transition');

  const legacyDoc = makeDoc({ noApi: true });
  const legacyCoordinator = new MotionCoordinator(legacyDoc, { watchdogMs: 0 });
  const legacyGrid = makeGrid([makeCard('1', rect(20, 20, 200, 150))]);
  let legacyUpdates = 0;
  legacyCoordinator.run({ grid: legacyGrid, update: () => { legacyUpdates += 1; } });
  ok(legacyUpdates === 1 && !legacyCoordinator.isRunning(), 'browsers without the API fall back to a direct update');

  const emptyCoordinator = new MotionCoordinator(makeDoc(), { watchdogMs: 0 });
  const emptyGrid = makeGrid([makeCard('9', rect(4000, 20, 200, 150))]);
  let emptyUpdates = 0;
  emptyCoordinator.run({ grid: emptyGrid, update: () => { emptyUpdates += 1; } });
  ok(emptyUpdates === 1 && !emptyCoordinator.isRunning(), 'a grid with no visible cards is not snapshotted');
}

async function testThrowAndAbort() {
  const throwDoc = makeDoc({ throwOnStart: true });
  const throwGrid = makeGrid([makeCard('1', rect(20, 20, 200, 150))]);
  const throwCoordinator = new MotionCoordinator(throwDoc, { watchdogMs: 0 });
  let throwUpdates = 0;
  const result = throwCoordinator.run({ grid: throwGrid, update: () => { throwUpdates += 1; } });
  ok(result === null && throwUpdates === 1, 'a refused transition still applies the update exactly once');
  ok(!throwCoordinator.isRunning() && !throwDoc.documentElement.classList.contains(motion.RUNNING_FLAG), 'a refused transition leaves no running state behind');
  ok(!throwGrid.items[0].style.viewTransitionName, 'a refused transition clears the temporary name');

  const abortDoc = makeDoc({ rejectReady: true });
  const abortGrid = makeGrid([makeCard('1', rect(20, 20, 200, 150))]);
  const abortCoordinator = new MotionCoordinator(abortDoc, { watchdogMs: 0 });
  let abortUpdates = 0;
  abortCoordinator.run({ grid: abortGrid, update: () => { abortUpdates += 1; } });
  await tick();
  ok(abortUpdates === 1, 'a rejected ready promise does not lose the DOM update');
  ok(abortCoordinator.stats.aborted === 1, 'rejected ready promises are counted as aborted animations');
  ok(!abortGrid.items[0].style.viewTransitionName, 'an aborted animation clears its names');
  ok(!abortCoordinator.isRunning(), 'an aborted animation still settles');
}

async function testDeferredWorkAndOverlap() {
  const doc = makeDoc({ neverFinish: true });
  const grid = makeGrid([makeCard('1', rect(20, 20, 200, 150))]);
  const coordinator = new MotionCoordinator(doc, { watchdogMs: 0 });
  let settled = 0;
  coordinator.run({ grid, update: () => {} });
  coordinator.afterSettled(() => { settled += 1; });
  ok(settled === 0, 'deferred work waits while a snapshot is in flight');
  ok(coordinator.isRunning(), 'an unfinished transition stays running');

  // A second run supersedes the first; the first settlement must not strip the
  // names the new run depends on.
  coordinator.run({ grid, update: () => {} });
  const second = grid.items[0].style.viewTransitionName;
  ok(settled === 1, 'superseded transactions flush their deferred work');
  ok(second === viewTransitionNameFor('1'), 'the newer transaction renames the cards it owns');
  ok(coordinator.stats.superseded === 1, 'overlapping transactions are counted');
  coordinator._settle(1);
  ok(coordinator.isRunning() && coordinator.active.token === 2, 'a stale settlement cannot close the newer transaction');
  ok(grid.items[0].style.viewTransitionName === second, 'a stale settlement keeps the newer transaction names intact');

  // Redirect the coordinator to a finished transition so the queue flushes.
  const liveDoc = makeDoc();
  const liveGrid = makeGrid([makeCard('2', rect(20, 20, 200, 150))]);
  const liveCoordinator = new MotionCoordinator(liveDoc, { watchdogMs: 0 });
  let flushed = 0;
  liveCoordinator.run({ grid: liveGrid, update: () => {} });
  liveCoordinator.afterSettled(() => { flushed += 1; });
  await tick();
  ok(flushed === 1, 'deferred work runs once the snapshot settles');
}

async function testWatchdogRespectsFinishedTransition() {
  let fireWatchdog = null;
  const doc = makeDoc({
    manualFinish: true,
    setTimeout: (fn) => { fireWatchdog = fn; return 7; },
    clearTimeout: () => { fireWatchdog = null; }
  });
  const grid = makeGrid([makeCard('1', rect(20, 20, 200, 150))]);
  const coordinator = new MotionCoordinator(doc, { watchdogMs: 5 });
  coordinator.run({ grid, update: () => {} });
  await tick();
  ok(typeof fireWatchdog === 'function', 'an armed watchdog exists while a transition runs');

  // Simulate a finished promise resolving just before the watchdog fires.
  coordinator.active.finishedSettled = true;
  fireWatchdog();
  ok(coordinator.isRunning(), 'the watchdog leaves a finished transition to its own settle callback');

  doc.finishTransition();
  await tick();
  ok(!coordinator.isRunning() && coordinator.stats.completed === 1,
    'a finished transition still settles exactly once');
  ok(!grid.items[0].style.viewTransitionName, 'names are cleared after the finished transition settles');
}

async function testLeavingCards() {
  const doc = makeDoc({ manualFinish: true });
  const before = [makeCard('1', rect(20, 20, 200, 150)), makeCard('2', rect(20, 300, 200, 150))];
  const grid = makeGrid(before);
  const coordinator = new MotionCoordinator(doc, { watchdogMs: 0 });
  coordinator.run({
    grid,
    cause: 'folder',
    survivingIds: new Set(['2']),
    update: () => { grid.items = [makeCard('2', rect(20, 20, 200, 150))]; }
  });
  ok(before[0].style.viewTransitionClass === motion.LEAVING_CLASS, 'cards that leave the view fade out instead of lingering over the new wall');
  ok(before[1].style.viewTransitionClass === motion.POSTER_CLASS, 'cards that survive keep the shared poster class');
  doc.finishTransition();
  await tick();
  ok(!before[0].style.viewTransitionClass && !before[1].style.viewTransitionClass, 'leaving and shared classes are cleared together');
}

async function testMorph() {
  const doc = makeDoc({ manualFinish: true });
  const shot = makeCard('1', rect(20, 20, 200, 150));
  const preview = { style: {}, hidden: false };
  const modal = { querySelector: () => preview };
  const coordinator = new MotionCoordinator(doc, { watchdogMs: 0 });
  let opened = 0;
  const started = coordinator.runMorph({
    modal,
    source: shot,
    direction: 'open',
    update: () => { opened += 1; }
  });
  ok(started === true, 'opening the edit dialog starts a shared-poster transition');
  ok(shot.style.viewTransitionName === motion.POSTER_NAME, 'the card cover owns the shared name before the dialog opens');
  await tick();
  ok(opened === 1, 'the dialog opens inside the transition');
  ok(!shot.style.viewTransitionName, 'the card cover releases its name once the dialog owns it');
  ok(preview.style.viewTransitionName === motion.POSTER_NAME, 'the dialog preview takes over the shared name');
  doc.finishTransition();
  await tick();
  ok(!preview.style.viewTransitionName, 'the shared name is cleared after the morph');

  const hiddenPreview = { style: {}, hidden: true };
  const coordinatorTwo = new MotionCoordinator(makeDoc(), { watchdogMs: 0 });
  const skipped = coordinatorTwo.runMorph({
    modal: { querySelector: () => hiddenPreview },
    source: makeCard('2', rect(20, 20, 200, 150)),
    direction: 'open',
    update: () => {}
  });
  ok(skipped === false, 'cards without a real poster do not start a morph');
}

function testAssetsWired() {
  const html = fs.readFileSync('index.html', 'utf8');
  const css = fs.readFileSync('src/styles.css', 'utf8') + fs.readFileSync('src/motion.css', 'utf8');
  const app = require('./helpers/app-source').appSource();
  ok(html.indexOf('src/motion.js') > -1 && html.indexOf('src/motion.js') < html.indexOf('src/app.js'), 'index.html loads motion.js before app.js');
  ok(html.includes('id="editPreview"') && html.includes('data-motion-poster'), 'the edit dialog exposes a shared poster target');
  ok(css.includes('::view-transition-group(*)') && css.includes('html.bw-vt-running .poster-card'), 'CSS pauses the old stagger while a snapshot runs');
  ok(!/view-transition-name\s*:/.test(css), 'no static view-transition-name leaks between page loads');
  ok(app.includes("runLayoutMotion('sort'") && app.includes("runLayoutMotion('size'") && app.includes("runLayoutMotion('aspect'"), 'sort, size and aspect changes share one motion path');
  ok(app.includes('motion.afterSettled') && app.includes('cancelProgressiveCardRender'), 'progressive card rendering waits for the transition');
  const motionSrc = fs.readFileSync(path.join('src', 'motion.js'), 'utf8');
  ok(motionSrc.includes('finishedSettled'), 'the watchdog distinguishes finished animations from stuck ones');
  ok(!motionSrc.includes('The DOM update already ran here'), 'the morph fallback comment no longer misleads');
}

async function main() {
  testNames();
  testVisibility();
  testCollect();
  await testRunAnimatesMatchingCards();
  await testFallbacks();
  await testThrowAndAbort();
  await testDeferredWorkAndOverlap();
  await testWatchdogRespectsFinishedTransition();
  await testLeavingCards();
  await testMorph();
  testAssetsWired();
  console.log('Motion policy tests passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
