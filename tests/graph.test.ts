import { describe, expect, it } from 'vitest';
import { RoadGraph, haversine, pathLength } from '../src/map/graph';
import { EXTENT, type Way } from '../src/map/tiles';
import { ALGORITHMS, type AlgoKey } from '../src/map/algorithms';

const T = 4660; // a tile index near Charlottesville at zoom 14
const N = 8;    // an N x N street grid in the middle of tile (T, T)
const STEP = 200;
const at = (i: number) => T * EXTENT + 800 + i * STEP;

// Builds a grid graph from synthetic ways and marks every tile around it as
// loaded, so searches never pause to fetch roads.
function grid(extra: Way[] = [], respectOneway = true) {
  const g = new RoadGraph();
  g.respectOneway = respectOneway;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      g.tiles.set(`${T + dx},${T + dy}`, { tx: T + dx, ty: T + dy, ready: true, ways: [], path: null });
    }
  }
  const ways: Way[] = [];
  for (let i = 0; i < N; i++) {
    ways.push({ pts: Array.from({ length: N }, (_, j) => [at(j), at(i)]), tags: { class: 'minor', oneway: null } });
    ways.push({ pts: Array.from({ length: N }, (_, j) => [at(i), at(j)]), tags: { class: 'minor', oneway: null } });
  }
  g.addWays([...ways, ...extra]);
  return g;
}

function nodeAt(g: RoadGraph, i: number, j: number) {
  for (let k = 0; k < g.n; k++) if (g.gx[k] === at(i) && g.gy[k] === at(j)) return k;
  throw new Error('no node');
}

function solve(g: RoadGraph, key: AlgoKey, s: number, t: number) {
  const gen = ALGORITHMS[key].run(g, s, t);
  let visited = 0;
  for (;;) {
    const res = gen.next();
    if (res.done) return { path: res.value, visited };
    if ('need' in res.value) throw new Error(`search paused on node ${res.value.need}`);
    visited++;
  }
}

describe('geometry', () => {
  it('measures a degree of latitude as about 111 km', () => {
    expect(haversine(38, -78, 39, -78)).toBeGreaterThan(110_000);
    expect(haversine(38, -78, 39, -78)).toBeLessThan(112_000);
  });
});

describe('road graph', () => {
  it('joins crossing ways into one node per intersection', () => {
    expect(grid().n).toBe(N * N);
  });

  it('every algorithm finds a route, and the optimal ones agree on its length', () => {
    const g = grid();
    const s = nodeAt(g, 0, 0);
    const t = nodeAt(g, N - 1, N - 3);
    const best = pathLength(g, solve(g, 'dijkstra', s, t).path!);
    for (const key of Object.keys(ALGORITHMS) as AlgoKey[]) {
      const { path } = solve(g, key, s, t);
      expect(path, key).not.toBeNull();
      expect(path![0]).toBe(s);
      expect(path![path!.length - 1]).toBe(t);
      const len = pathLength(g, path!);
      if (['dijkstra', 'astar', 'bidirectional', 'bidirectionalAstar'].includes(key)) {
        expect(len, key).toBeCloseTo(best, 6);
      } else {
        expect(len, key).toBeGreaterThanOrEqual(best - 1e-6);
      }
    }
  });

  it('A* settles fewer nodes than Dijkstra', () => {
    const g = grid();
    const s = nodeAt(g, 0, 0);
    const t = nodeAt(g, N - 1, N - 1);
    expect(solve(g, 'astar', s, t).visited).toBeLessThan(solve(g, 'dijkstra', s, t).visited);
  });

  it('respects one-way streets unless told not to', () => {
    // A one-way spur off the grid's corner, pointing away from it.
    const spur: Way = { pts: [[at(N - 1), at(N - 1)], [at(N - 1) + STEP, at(N - 1)]], tags: { class: 'minor', oneway: 'yes' } };
    const g = grid([spur]);
    const end = g.n - 1;
    expect(solve(g, 'dijkstra', end, nodeAt(g, 0, 0)).path).toBeNull();
    expect(solve(g, 'dijkstra', nodeAt(g, 0, 0), end).path).not.toBeNull();
    const loose = grid([spur], false);
    expect(solve(loose, 'dijkstra', loose.n - 1, nodeAt(loose, 0, 0)).path).not.toBeNull();
  });
});
