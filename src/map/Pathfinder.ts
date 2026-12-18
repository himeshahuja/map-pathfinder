import { RoadGraph, BudgetError, pathLength, mercator, MAX_TILES } from './graph';
import { Z, EXTENT } from './tiles';
import { ALGORITHMS, type AlgoKey, type Search } from './algorithms';
import { type BaseMap, type Theme, alpha, createMap } from './maps';
import { tokens } from '../design/tokens';

// Default view: UVA Grounds to the Downtown Mall, Charlottesville.
const DEFAULT_VIEW = { lat: 38.0335, lon: -78.4925, zoom: 14.6 };
const DEMO = { start: [38.0356, -78.5034] as const, end: [38.0302, -78.4801] as const };
export const SPEEDS = [1, 2, 4, 8, 16, 32, 64, 128, 512, 4096]; // nodes settled per frame

// Search colours, from the design tokens. Start and goal differ by shape
// (circle, square) as well as by position, so colour is never the only cue.
const PALETTES: Record<Theme, {
  road: string; explored: [string, string]; path: string; casing: string; marker: string; ring: string;
}> = {
  cardstock: {
    road: alpha(tokens.ink, 0.14),
    explored: [alpha(tokens.forest, 0.85), alpha(tokens.forestMoss, 0.75)],
    path: tokens.spark,
    casing: tokens.ink,
    marker: tokens.ink,
    ring: tokens.cardstock,
  },
  forest: {
    road: alpha(tokens.onForest, 0.1),
    explored: [alpha(tokens.onForest, 0.7), tokens.forestMoss],
    path: tokens.spark,
    casing: tokens.forestDeep,
    marker: tokens.onForest,
    ring: tokens.forestDeep,
  },
};

export type LatLon = [number, number];
export type StatusKind = '' | 'warn' | 'error';

export interface Result {
  visited: number | null;
  ms: number | null;
  length: number | null;
  path?: number[] | null;
  incomplete?: boolean;
  overBudget?: boolean;
}

/** What the panel shows; the controller pushes a new copy whenever it changes. */
export interface Hooks {
  status(text: string, kind?: StatusKind): void;
  live(text: string): void;
  results(results: Map<AlgoKey, Result>, shownKey: AlgoKey | null): void;
  ready(ok: boolean): void;
  /** The controller switched algorithm (a results row was clicked). */
  algo(key: AlgoKey): void;
}

interface Run { key: AlgoKey; gen: Search; visited: number; waiting: boolean }

export const fmtKm = (m: number | null) => (m == null ? 'n/a' : `${(m / 1000).toFixed(2)} km`);

/**
 * Owns the road graph, the basemap and the two canvas layers over it, and
 * animates searches. The React panel drives it through the public methods.
 */
export class Pathfinder {
  graph = new RoadGraph();
  map: BaseMap;
  speed = 7;
  algo: AlgoKey = 'astar';
  private theme: Theme;
  private C: (typeof PALETTES)[Theme];
  private ctxE: CanvasRenderingContext2D;
  private ctxT: CanvasRenderingContext2D;
  private view = { k: 1, ox: 0, oy: 0 };
  private dpr = 1;
  private redrawQueued = false;
  private clickToken = 0;
  private compareToken = 0;
  private ro: ResizeObserver;
  private state = {
    startLL: null as LatLon | null,
    endLL: null as LatLon | null,
    start: -1,
    end: -1,
    startPromise: null as Promise<number> | null,
    exFrom: [] as number[],
    exTo: [] as number[],
    exSide: [] as number[],
    path: null as number[] | null,
    pathT: 1,
    run: null as Run | null,
    raf: 0,
    results: new Map<AlgoKey, Result>(),
    shownKey: null as AlgoKey | null,
  };

  constructor(
    mapEl: HTMLElement,
    wrap: HTMLElement,
    private cvExplored: HTMLCanvasElement,
    private cvTop: HTMLCanvasElement,
    theme: Theme,
    private hooks: Hooks,
  ) {
    this.theme = theme;
    this.C = PALETTES[theme];
    this.ctxE = cvExplored.getContext('2d')!;
    this.ctxT = cvTop.getContext('2d')!;
    this.graph.onTile = () => this.redrawAll();
    this.map = createMap(mapEl, DEFAULT_VIEW, theme);
    this.map.onClick((lat, lon) => this.handleClick(lat, lon));
    this.map.onView(() => this.redrawAll());
    this.ro = new ResizeObserver(() => this.resizeCanvases());
    this.ro.observe(wrap);
    this.resizeCanvases();
    this.loadDemo();
  }

  dispose() {
    // Anything still in flight (tile loads, the demo) must not reach the old panel.
    const noop = () => {};
    this.hooks = { status: noop, live: noop, results: noop, ready: noop, algo: noop };
    this.graph.onTile = noop;
    this.clickToken++;
    this.compareToken++;
    this.stopRun();
    this.ro.disconnect();
    cancelAnimationFrame(this.state.raf);
    this.redrawQueued = true; // blocks further redraws
    this.map.remove();
  }

  // --- Canvas layers ----------------------------------------------------------

  private resizeCanvases() {
    this.dpr = window.devicePixelRatio || 1;
    for (const c of [this.cvExplored, this.cvTop]) {
      c.width = Math.round(c.clientWidth * this.dpr);
      c.height = Math.round(c.clientHeight * this.dpr);
      c.getContext('2d')!.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
    this.redrawAll();
  }

  // A linear Mercator-world -> container-pixel transform from two points, so
  // thousands of nodes can be projected without calling the map API for each.
  private updateView() {
    const b = this.map.bounds();
    const p1 = this.map.toPixel(b.n, b.w);
    const p2 = this.map.toPixel(b.s, b.e);
    const w1 = mercator(b.n, b.w);
    const w2 = mercator(b.s, b.e);
    const k = (p2.x - p1.x) / (w2.x - w1.x);
    this.view = { k, ox: p1.x - w1.x * k, oy: p1.y - w1.y * k };
  }

  private px = (i: number) => this.graph.wx[i] * this.view.k + this.view.ox;
  private py = (i: number) => this.graph.wy[i] * this.view.k + this.view.oy;

  private llPx([lat, lon]: LatLon) {
    const m = mercator(lat, lon);
    return { x: m.x * this.view.k + this.view.ox, y: m.y * this.view.k + this.view.oy };
  }

  private strokeExplored(ctx: CanvasRenderingContext2D, i0: number, i1: number, side: 0 | 1) {
    const { exSide, exFrom, exTo } = this.state;
    ctx.beginPath();
    for (let i = i0; i < i1; i++) {
      if (exSide[i] !== side) continue;
      const a = exFrom[i];
      const b = exTo[i];
      ctx.moveTo(this.px(a), this.py(a));
      ctx.lineTo(this.px(b), this.py(b));
    }
    ctx.strokeStyle = this.C.explored[side];
    ctx.lineWidth = 2.25;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  private drawExploredRange(i0: number, i1: number) {
    this.strokeExplored(this.ctxE, i0, i1, 0);
    this.strokeExplored(this.ctxE, i0, i1, 1);
  }

  // Loaded roads, one cached Path2D per tile drawn with that tile's transform.
  private drawRoads() {
    const { ctxE, view, dpr } = this;
    const w = this.cvExplored.clientWidth;
    const h = this.cvExplored.clientHeight;
    const tileWorld = 1 / 2 ** Z;
    const scale = (view.k * tileWorld) / EXTENT; // px per tile unit
    ctxE.save();
    ctxE.strokeStyle = this.C.road;
    ctxE.lineWidth = 1 / scale;
    for (const t of this.graph.tiles.values()) {
      if (!t.ready || !t.path) continue;
      const x = t.tx * tileWorld * view.k + view.ox;
      const y = t.ty * tileWorld * view.k + view.oy;
      const size = tileWorld * view.k;
      if (x > w || y > h || x + size < 0 || y + size < 0) continue;
      ctxE.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * x, dpr * y);
      ctxE.stroke(t.path);
    }
    ctxE.restore();
  }

  private redrawExplored() {
    this.ctxE.clearRect(0, 0, this.cvExplored.clientWidth, this.cvExplored.clientHeight);
    this.drawRoads();
    this.drawExploredRange(0, this.state.exFrom.length);
  }

  private drawMarker(node: number, ll: LatLon | null, shape: 'circle' | 'square') {
    if (!ll) return;
    const { ctxT, C } = this;
    const p = node >= 0 ? { x: this.px(node), y: this.py(node) } : this.llPx(ll);
    ctxT.beginPath();
    if (shape === 'circle') ctxT.arc(p.x, p.y, 8, 0, Math.PI * 2);
    else ctxT.rect(p.x - 7.5, p.y - 7.5, 15, 15);
    ctxT.fillStyle = C.marker;
    ctxT.fill();
    ctxT.lineWidth = 3;
    ctxT.strokeStyle = C.ring;
    ctxT.stroke();
  }

  private drawTop() {
    const { ctxT, C, state } = this;
    ctxT.clearRect(0, 0, this.cvTop.clientWidth, this.cvTop.clientHeight);

    const path = state.path;
    if (path && path.length > 1) {
      const segs = Math.max(1, Math.floor(state.pathT * (path.length - 1)));
      ctxT.beginPath();
      ctxT.moveTo(this.px(path[0]), this.py(path[0]));
      for (let i = 1; i <= segs; i++) ctxT.lineTo(this.px(path[i]), this.py(path[i]));
      ctxT.lineJoin = 'round';
      ctxT.lineCap = 'round';
      ctxT.strokeStyle = C.casing;
      ctxT.lineWidth = 9;
      ctxT.stroke();
      ctxT.strokeStyle = C.path;
      ctxT.lineWidth = 5;
      ctxT.stroke();
    }

    this.drawMarker(state.start, state.startLL, 'circle');
    this.drawMarker(state.end, state.endLL, 'square');
  }

  private redrawAll() {
    if (this.redrawQueued) return;
    this.redrawQueued = true;
    requestAnimationFrame(() => {
      this.redrawQueued = false;
      this.updateView();
      this.redrawExplored();
      this.drawTop();
    });
  }

  // --- Search and animation -----------------------------------------------------

  private clearSearch() {
    this.stopRun();
    const { state } = this;
    state.exFrom = [];
    state.exTo = [];
    state.exSide = [];
    state.path = null;
    state.pathT = 1;
    this.hooks.live('');
    this.redrawAll();
  }

  private stopRun() {
    this.state.run = null;
    cancelAnimationFrame(this.state.raf);
  }

  private isReady() {
    return this.state.start >= 0 && this.state.end >= 0;
  }

  private publishResults() {
    this.hooks.results(new Map(this.state.results), this.state.shownKey);
  }

  startRun(key: AlgoKey) {
    if (!this.isReady()) return;
    this.compareToken++;
    this.clearSearch();
    this.algo = key;
    const { state } = this;
    state.run = { key, gen: ALGORITHMS[key].run(this.graph, state.start, state.end), visited: 0, waiting: false };
    state.shownKey = key;
    this.publishResults();
    state.raf = requestAnimationFrame(this.frame);
  }

  /** A results row was clicked: switch to that algorithm and replay it. */
  replay(key: AlgoKey) {
    this.hooks.algo(key);
    this.startRun(key);
  }

  private liveText(run: Run) {
    return `Visited ${run.visited.toLocaleString()} nodes · ${this.graph.tileCount} map tiles loaded`;
  }

  private frame = () => {
    const { state, graph } = this;
    const run = state.run;
    if (run && !run.waiting) {
      const steps = SPEEDS[this.speed - 1];
      const i0 = state.exFrom.length;
      for (let i = 0; i < steps; i++) {
        const res = run.gen.next();
        if (res.done) { this.finishRun(run, res.value); break; }
        const e = res.value;
        if ('need' in e) {
          // The frontier reached roads that haven't loaded yet: fetch them, then carry on.
          run.waiting = true;
          graph.ensure(e.need).then(
            () => { if (state.run === run) run.waiting = false; },
            (err) => { if (state.run === run) this.failRun(run, err); },
          );
          break;
        }
        run.visited++;
        if (e.from >= 0) {
          state.exFrom.push(e.from);
          state.exTo.push(e.to);
          state.exSide.push(e.side);
        }
      }
      this.drawExploredRange(i0, state.exFrom.length);
      if (state.run === run) {
        this.hooks.status(`Running ${ALGORITHMS[run.key].name}${run.waiting ? ', loading roads…' : '…'}`);
        this.hooks.live(this.liveText(run));
      }
    }

    if (state.path && state.pathT < 1) state.pathT = Math.min(1, state.pathT + 1 / 40);
    this.drawTop();

    if (state.run || (state.path && state.pathT < 1)) state.raf = requestAnimationFrame(this.frame);
  };

  private failRun(run: Run, err: Error) {
    this.state.run = null;
    const algo = ALGORITHMS[run.key];
    if (err instanceof BudgetError) {
      this.hooks.status(`${algo.name} needed more than ${MAX_TILES} map tiles of roads.`, 'warn');
    } else {
      this.hooks.status(`Couldn't load roads: ${err.message}`, 'error');
    }
  }

  private finishRun(run: Run, path: number[] | null) {
    const { state } = this;
    state.run = null;
    const algo = ALGORITHMS[run.key];
    const result = this.measure(run.key);
    state.results.set(run.key, result);
    this.publishResults();

    if (!path) {
      this.hooks.status(`${algo.name}: no route found${this.graph.respectOneway ? ' (one-way streets may block it)' : ''}.`, 'warn');
      return;
    }
    state.path = path;
    state.pathT = 0;
    this.hooks.status(`${algo.name} found a ${fmtKm(result.length)} route.`);
    this.hooks.live(`Visited ${run.visited.toLocaleString()} nodes · ${path.length.toLocaleString()} on the path · ${this.graph.tileCount} map tiles`);
  }

  // Re-runs an algorithm off-screen, once its roads are loaded, for honest timings.
  private measure(key: AlgoKey): Result {
    const gen = ALGORITHMS[key].run(this.graph, this.state.start, this.state.end);
    const t0 = performance.now();
    let visited = 0;
    let res = gen.next();
    while (!res.done) {
      if ('need' in res.value) return { visited, ms: null, path: null, length: null, incomplete: true };
      visited++;
      res = gen.next();
    }
    const ms = performance.now() - t0;
    const path = res.value;
    return { visited, ms, path, length: path ? pathLength(this.graph, path) : null };
  }

  // Runs a search to the end without animating, loading roads as it needs them.
  private async runToEnd(key: AlgoKey, token: number) {
    const gen = ALGORITHMS[key].run(this.graph, this.state.start, this.state.end);
    let steps = 0;
    for (;;) {
      const res = gen.next();
      if (res.done) return res.value;
      if ('need' in res.value) {
        await this.graph.ensure(res.value.need);
        if (token !== this.compareToken) throw new Error('cancelled');
      } else if (++steps % 20000 === 0) {
        await new Promise((r) => setTimeout(r)); // keep the page responsive
        if (token !== this.compareToken) throw new Error('cancelled');
      }
    }
  }

  async compareAll() {
    if (!this.isReady()) return;
    this.clearSearch();
    const token = ++this.compareToken;
    const { state } = this;
    state.results.clear();
    state.shownKey = null;
    this.publishResults();
    for (const key of Object.keys(ALGORITHMS) as AlgoKey[]) {
      this.hooks.status(`Comparing: ${ALGORITHMS[key].name}…`);
      try {
        await this.runToEnd(key, token);
        state.results.set(key, this.measure(key));
      } catch (err) {
        if (token !== this.compareToken) return;
        state.results.set(key, { visited: null, ms: null, length: null, overBudget: err instanceof BudgetError });
      }
      if (token !== this.compareToken) return;
      this.publishResults();
    }
    this.hooks.status('Compared every algorithm.');
  }

  // --- Picking points -------------------------------------------------------------

  private async snap(lat: number, lon: number) {
    try { return await this.graph.nearest(lat, lon); } catch { return -1; }
  }

  private setStart(lat: number, lon: number) {
    this.stopRun();
    this.compareToken++;
    const token = ++this.clickToken;
    const { state } = this;
    state.startLL = [lat, lon];
    state.endLL = null;
    state.start = -1;
    state.end = -1;
    state.results.clear();
    this.publishResults();
    this.clearSearch();
    this.hooks.ready(false);
    this.hooks.status('Finding the nearest road…');
    state.startPromise = this.snap(lat, lon).then((node) => {
      if (token !== this.clickToken) return -1;
      if (node < 0) {
        state.startLL = null;
        this.hooks.status('No road near there.', 'warn');
      } else {
        state.start = node;
        this.hooks.status('Now pick a goal.');
      }
      this.drawTop();
      return node;
    });
  }

  private async setGoal(lat: number, lon: number) {
    const token = ++this.clickToken;
    const { state } = this;
    state.endLL = [lat, lon];
    this.drawTop();
    this.hooks.status('Finding the nearest road…');
    const [startNode, node] = await Promise.all([state.startPromise!, this.snap(lat, lon)]);
    if (token !== this.clickToken) return;
    if (startNode < 0 || node < 0) {
      state.endLL = null;
      this.hooks.status('No road near there.', 'warn');
      this.drawTop();
      return;
    }
    state.start = startNode;
    state.end = node;
    this.hooks.ready(true);
    this.fitRoute();
    this.startRun(this.algo);
  }

  private handleClick(lat: number, lon: number) {
    if (!this.state.startLL || this.state.endLL) this.setStart(lat, lon);
    else this.setGoal(lat, lon);
  }

  // Frame both points, leaving room for the panel on wide screens.
  private fitRoute() {
    const wide = window.innerWidth > 640;
    this.map.fitBounds([this.state.startLL!, this.state.endLL!], {
      top: 70,
      bottom: wide ? 70 : window.innerHeight * 0.5,
      left: wide ? 400 : 40,
      right: 70,
    });
  }

  private async loadDemo() {
    this.setStart(...DEMO.start);
    await this.state.startPromise;
    if (this.state.startLL && !this.state.endLL) this.setGoal(...DEMO.end);
  }

  // --- Panel actions ------------------------------------------------------------

  clear() {
    this.clickToken++;
    this.compareToken++;
    const { state } = this;
    state.start = state.end = -1;
    state.startLL = state.endLL = null;
    state.results.clear();
    this.publishResults();
    this.clearSearch();
    this.hooks.ready(false);
    this.hooks.status('');
  }

  async setOneway(on: boolean) {
    this.stopRun();
    this.compareToken++;
    const { state, graph } = this;
    graph.respectOneway = on;
    graph.rebuild();
    // Node ids changed; snap the points again on the rebuilt graph.
    if (state.startLL) state.start = await this.snap(...state.startLL);
    if (state.endLL) state.end = await this.snap(...state.endLL);
    state.results.clear();
    this.publishResults();
    this.clearSearch();
    this.hooks.ready(this.isReady());
    if (this.isReady()) this.startRun(this.algo);
  }

  setTheme(next: Theme) {
    this.theme = next;
    this.C = PALETTES[next];
    this.map.setTheme(next);
    this.redrawAll();
  }

  get currentTheme() { return this.theme; }

  async searchPlace(query: string) {
    this.hooks.status(`Searching for “${query}”…`);
    const params = new URLSearchParams({ format: 'jsonv2', limit: '5', q: query });
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`);
      if (!res.ok) throw new Error(String(res.status));
      const hits: { lat: string; lon: string; category: string; display_name: string }[] = await res.json();
      // Prefer towns, cities and regions over businesses that share the name.
      const hit = hits.find((h) => h.category === 'place' || h.category === 'boundary') || hits[0];
      if (!hit) { this.hooks.status(`Couldn't find “${query}”.`, 'warn'); return; }
      this.map.flyTo(+hit.lat, +hit.lon, 14);
      this.hooks.status(hit.display_name.split(',').slice(0, 2).join(','));
    } catch (err) {
      this.hooks.status(`Search failed (${(err as Error).message}).`, 'error');
    }
  }
}
