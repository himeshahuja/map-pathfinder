import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Paper, Tag } from './design';
import { ALGORITHMS, type AlgoKey } from './map/algorithms';
import { Pathfinder, SPEEDS, fmtKm, type Result, type StatusKind } from './map/Pathfinder';
import type { Theme } from './map/maps';

const THEME_KEY = 'mapPathfinder.basemap';
const ALGO_KEYS = Object.keys(ALGORITHMS) as AlgoKey[];
const THEMES: { key: Theme; label: string }[] = [
  { key: 'cardstock', label: 'Cardstock' },
  { key: 'forest', label: 'Forest' },
];

function loadTheme(): Theme {
  try { return localStorage.getItem(THEME_KEY) === 'forest' ? 'forest' : 'cardstock'; } catch { return 'cardstock'; }
}

export default function App() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const exploredRef = useRef<HTMLCanvasElement>(null);
  const topRef = useRef<HTMLCanvasElement>(null);
  const pf = useRef<Pathfinder | null>(null);

  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [algo, setAlgo] = useState<AlgoKey>('astar');
  const [speed, setSpeed] = useState(7);
  const [oneway, setOneway] = useState(true);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<{ text: string; kind: StatusKind }>({ text: '', kind: '' });
  const [live, setLive] = useState('');
  const [results, setResults] = useState<{ map: Map<AlgoKey, Result>; shown: AlgoKey | null }>({ map: new Map(), shown: null });
  const [query, setQuery] = useState('');

  useEffect(() => {
    const p = new Pathfinder(mapRef.current!, wrapRef.current!, exploredRef.current!, topRef.current!, theme, {
      status: (text, kind = '') => setStatus({ text, kind }),
      live: setLive,
      results: (map, shown) => setResults({ map, shown }),
      ready: setReady,
      algo: setAlgo,
    });
    pf.current = p;
    return () => { p.dispose(); pf.current = null; };
    // The map is created once; theme changes go through setTheme below.
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* private mode */ }
    if (pf.current && pf.current.currentTheme !== theme) pf.current.setTheme(theme);
  }, [theme]);

  useEffect(() => { if (pf.current) pf.current.speed = speed; }, [speed]);
  useEffect(() => { if (pf.current) pf.current.algo = algo; }, [algo]);

  const chooseAlgo = (key: AlgoKey) => {
    setAlgo(key);
    if (ready) pf.current?.startRun(key);
  };

  const search = (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (q) pf.current?.searchPlace(q);
  };

  const lengths = [...results.map.values()].map((r) => r.length).filter((l): l is number => l != null);
  const shortest = lengths.length ? Math.min(...lengths) : null;

  return (
    <Paper>
      <div className="map-wrap" ref={wrapRef}>
        <div className="map" ref={mapRef} />
        <canvas ref={exploredRef} />
        <canvas ref={topRef} />
      </div>

      <aside className="panel" aria-label="Map Pathfinder controls">
        <header className="panel__head">
          <div className="panel__title">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={32} height={32} />
            <h1>Map Pathfinder</h1>
          </div>
          <p className="panel__lede">Search algorithms racing across real road networks.</p>
          <div className="basemap" role="group" aria-label="Basemap">
            {THEMES.map((t) => (
              <button key={t.key} type="button" aria-pressed={theme === t.key} onClick={() => setTheme(t.key)}>
                {t.label}
              </button>
            ))}
          </div>
        </header>

        <div className="panel__body">
          <form className="search" onSubmit={search}>
            <label className="label" htmlFor="place">Jump to a place</label>
            <div className="search__row">
              <input id="place" className="field__input" type="search" placeholder="City, street or landmark" autoComplete="off"
                spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
              <Button type="submit" variant="secondary">Go</Button>
            </div>
          </form>

          <div className="control">
            <label className="label" htmlFor="algo">Algorithm</label>
            <div className="select">
              <select id="algo" className="field__input" value={algo} onChange={(e) => chooseAlgo(e.target.value as AlgoKey)}>
                {ALGO_KEYS.map((k) => <option key={k} value={k}>{ALGORITHMS[k].name}</option>)}
              </select>
            </div>
            <p className="note">{ALGORITHMS[algo].desc}</p>
          </div>

          <div className="control">
            <label className="label" htmlFor="speed">
              Speed <span className="label__value">{SPEEDS[speed - 1].toLocaleString()} nodes / frame</span>
            </label>
            <input type="range" id="speed" min={1} max={10} value={speed} onChange={(e) => setSpeed(+e.target.value)} />
          </div>

          <label className="check">
            <input type="checkbox" checked={oneway} onChange={(e) => { setOneway(e.target.checked); pf.current?.setOneway(e.target.checked); }} />
            Respect one-way streets
          </label>

          <div className="actions">
            <Button disabled={!ready} onClick={() => pf.current?.startRun(algo)}>Run</Button>
            <Button variant="secondary" disabled={!ready} onClick={() => pf.current?.compareAll()}>Compare all</Button>
            <Button variant="secondary" onClick={() => pf.current?.clear()}>Clear</Button>
          </div>

          <p className={`status ${status.kind}`} role="status">{status.text}</p>
          <p className="live">{live}</p>

          {results.map.size > 0 && (
            <table className="results">
              <thead><tr><th>Algorithm</th><th>Visited</th><th>Length</th><th>Time</th></tr></thead>
              <tbody>
                {ALGO_KEYS.filter((k) => results.map.has(k)).map((k) => {
                  const r = results.map.get(k)!;
                  let tag = null;
                  if (r.length != null && shortest != null) {
                    const over = (r.length / shortest - 1) * 100;
                    tag = over < 0.05
                      ? <Tag variant="final">Shortest</Tag>
                      : <Tag>+{over.toFixed(over < 10 ? 1 : 0)}%</Tag>;
                  }
                  return (
                    <tr key={k} className={k === results.shown ? 'active' : ''} onClick={() => pf.current?.replay(k)}>
                      <td>{ALGORITHMS[k].name}</td>
                      <td>{r.visited == null ? '–' : r.visited.toLocaleString()}</td>
                      <td>{r.overBudget ? <Tag variant="archive">Map limit</Tag> : <>{fmtKm(r.length)}{tag}</>}</td>
                      <td>{r.ms == null ? '–' : `${r.ms < 10 ? r.ms.toFixed(1) : Math.round(r.ms)} ms`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          <ul className="legend">
            <li><i className="key key--start" />Start</li>
            <li><i className="key key--goal" />Goal</li>
            <li><i className="key key--fwd" />Explored</li>
            <li><i className="key key--bwd" />Explored from goal</li>
            <li><i className="key key--path" />Path</li>
          </ul>

          <p className="credit">Road data © OpenStreetMap contributors</p>
        </div>
      </aside>
    </Paper>
  );
}
