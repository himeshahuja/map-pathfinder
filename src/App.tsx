import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ALGORITHMS, type AlgoKey } from './map/algorithms';
import { Pathfinder, SPEEDS, fmtKm, type Result, type StatusKind } from './map/Pathfinder';
import type { Theme } from './map/maps';

const THEME_KEY = 'mapPathfinder.theme';
const ALGO_KEYS = Object.keys(ALGORITHMS) as AlgoKey[];

function loadTheme(): Theme {
  try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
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
    <>
      <div className="map-wrap" ref={wrapRef}>
        <div className="map" ref={mapRef} />
        <canvas ref={exploredRef} />
        <canvas ref={topRef} />
      </div>

      <aside className="panel">
        <header>
          <div>
            <h1>
              <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="" className="logo" width={26} height={26} />
              Map Pathfinder
            </h1>
            <p className="hint">Search algorithms racing across real road networks.</p>
          </div>
          <div className="theme-toggle" role="group" aria-label="Map theme">
            {(['dark', 'light'] as const).map((t) => (
              <button key={t} className={theme === t ? 'on' : ''} aria-label={`${t === 'dark' ? 'Dark' : 'Light'} map`} onClick={() => setTheme(t)}>
                {t === 'dark' ? 'Dark' : 'Light'}
              </button>
            ))}
          </div>
        </header>

        <form className="search" onSubmit={search}>
          <input type="search" placeholder="Jump to a place…" autoComplete="off" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
          <button type="submit">Go</button>
        </form>

        <div className="field">
          <label htmlFor="algo">Algorithm</label>
          <select id="algo" value={algo} onChange={(e) => chooseAlgo(e.target.value as AlgoKey)}>
            {ALGO_KEYS.map((k) => <option key={k} value={k}>{ALGORITHMS[k].name}</option>)}
          </select>
          <p className="hint">{ALGORITHMS[algo].desc}</p>
        </div>

        <div className="field">
          <label htmlFor="speed">
            Speed <span className="muted">{SPEEDS[speed - 1].toLocaleString()} nodes/frame</span>
          </label>
          <input type="range" id="speed" min={1} max={10} value={speed} onChange={(e) => setSpeed(+e.target.value)} />
        </div>

        <label className="check">
          <input type="checkbox" checked={oneway} onChange={(e) => { setOneway(e.target.checked); pf.current?.setOneway(e.target.checked); }} />
          {' '}Respect one-way streets
        </label>

        <div className="buttons">
          <button className="primary" disabled={!ready} onClick={() => pf.current?.startRun(algo)}>Run</button>
          <button disabled={!ready} onClick={() => pf.current?.compareAll()}>Compare all</button>
          <button onClick={() => pf.current?.clear()}>Clear</button>
        </div>

        <p className={`status ${status.kind}`}>{status.text}</p>
        <p className="live">{live}</p>

        {results.map.size > 0 && (
          <table>
            <thead><tr><th>Algorithm</th><th>Visited</th><th>Length</th><th>Time</th></tr></thead>
            <tbody>
              {ALGO_KEYS.filter((k) => results.map.has(k)).map((k) => {
                const r = results.map.get(k)!;
                let tag = null;
                if (r.length != null && shortest != null) {
                  const over = (r.length / shortest - 1) * 100;
                  tag = over < 0.05
                    ? <div className="tag">shortest</div>
                    : <div className="tag worse">+{over.toFixed(over < 10 ? 1 : 0)}%</div>;
                }
                return (
                  <tr key={k} className={k === results.shown ? 'active' : ''} onClick={() => pf.current?.replay(k)}>
                    <td>{ALGORITHMS[k].name}</td>
                    <td>{r.visited == null ? '–' : r.visited.toLocaleString()}</td>
                    <td>{r.overBudget ? <span className="tag worse">hit map limit</span> : <>{fmtKm(r.length)}{tag}</>}</td>
                    <td>{r.ms == null ? '–' : `${r.ms < 10 ? r.ms.toFixed(1) : Math.round(r.ms)} ms`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        <ul className="legend">
          <li><i className="dot start" />Start</li>
          <li><i className="dot end" />Goal</li>
          <li><i className="bar fwd" />Explored</li>
          <li><i className="bar bwd" />Explored from goal</li>
          <li><i className="bar path" />Path</li>
        </ul>

        <footer className="hint">Road data © OpenStreetMap contributors</footer>
      </aside>
    </>
  );
}
