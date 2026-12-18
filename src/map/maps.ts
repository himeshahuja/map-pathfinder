// MapLibre basemap with OpenFreeMap vector tiles (free, no API key), behind the
// small interface the drawing code uses. The Positron style is recoloured into
// the Cardstock & Forest palette as it loads, so the map reads as printed paper.
import maplibregl, { type StyleSpecification, type LayerSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { tokens } from '../design/tokens';

export type Theme = 'cardstock' | 'forest';

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';

/** A `#RRGGBB` token with an alpha, as an rgba() string. */
export function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

interface MapPalette {
  land: string; park: string; water: string; built: string;
  road: string; roadMajor: string; casing: string; rail: string; boundary: string;
  label: string; labelSoft: string; halo: string;
}

const MAP_PALETTES: Record<Theme, MapPalette> = {
  cardstock: {
    land: tokens.cardstock,
    park: alpha(tokens.cardstockDeep, 0.7),
    water: alpha(tokens.forestMoss, 0.32),
    built: alpha(tokens.cardstockDeep, 0.55),
    road: tokens.cardstockLight,
    roadMajor: tokens.cardstockLight,
    casing: tokens.cardstockDeep,
    rail: tokens.cardstockDeep,
    boundary: alpha(tokens.inkSoft, 0.35),
    label: tokens.ink,
    labelSoft: tokens.inkSoft,
    halo: tokens.cardstock,
  },
  forest: {
    land: tokens.forestDeep,
    park: alpha(tokens.forest, 0.8),
    water: alpha(tokens.forestMoss, 0.45),
    built: alpha(tokens.forest, 0.7),
    road: tokens.forest,
    roadMajor: tokens.forestMid,
    casing: tokens.forest,
    rail: tokens.forest,
    boundary: alpha(tokens.onForest, 0.25),
    label: tokens.onForest,
    labelSoft: tokens.onForestSoft,
    halo: tokens.forestDeep,
  },
};

/** Gives a Positron layer a palette colour according to what it draws. */
function recolorLayer(layer: LayerSpecification, P: MapPalette): LayerSpecification {
  const id = layer.id;
  const paint: Record<string, unknown> = { ...('paint' in layer ? layer.paint : {}) };
  switch (layer.type) {
    case 'background':
      paint['background-color'] = P.land;
      break;
    case 'fill':
      paint['fill-color'] = id === 'water' ? P.water
        : id === 'park' || id.startsWith('landcover') ? P.park
        : id.includes('pier') ? P.land
        : P.built;
      if ('fill-outline-color' in paint) paint['fill-outline-color'] = P.built;
      break;
    case 'line':
      paint['line-color'] = id === 'waterway' ? P.water
        : id.startsWith('boundary') ? P.boundary
        : id.startsWith('railway') ? P.rail
        : id.includes('casing') ? P.casing
        : id.includes('pier') ? P.land
        : id.includes('major') || id.includes('motorway') || id.includes('runway') ? P.roadMajor
        : P.road;
      break;
    case 'symbol':
      if ('text-color' in paint || layer.layout?.['text-field']) {
        paint['text-color'] = id.startsWith('label_') ? P.label : P.labelSoft;
        paint['text-halo-color'] = P.halo;
      }
      break;
  }
  return { ...layer, paint } as LayerSpecification;
}

function recolor(style: StyleSpecification, theme: Theme): StyleSpecification {
  const P = MAP_PALETTES[theme];
  return { ...style, layers: style.layers.map((l) => recolorLayer(l, P)) };
}

/** A blank style in the theme's ground colour, shown until Positron arrives. */
const blank = (theme: Theme): StyleSpecification => ({
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': MAP_PALETTES[theme].land } }],
});

export interface BaseMap {
  toPixel(lat: number, lon: number): { x: number; y: number };
  bounds(): { s: number; w: number; n: number; e: number };
  zoom(): number;
  onClick(cb: (lat: number, lon: number) => void): void;
  onView(cb: () => void): void;
  setTheme(name: Theme): void;
  flyTo(lat: number, lon: number, zoom: number): void;
  fitBounds(points: [number, number][], padding: { top: number; bottom: number; left: number; right: number }): void;
  remove(): void;
}

export function createMap(el: HTMLElement, view: { lat: number; lon: number; zoom: number }, theme: Theme): BaseMap {
  const map = new maplibregl.Map({
    container: el,
    style: blank(theme),
    center: [view.lon, view.lat],
    zoom: view.zoom,
    // The overlay assumes a north-up, flat map.
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    attributionControl: { compact: true },
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');

  const applyTheme = (name: Theme) => {
    map.setStyle(STYLE_URL, { transformStyle: (_prev, next) => recolor(next, name) });
  };
  applyTheme(theme);

  return {
    toPixel: (lat, lon) => map.project([lon, lat]),
    bounds() {
      const b = map.getBounds();
      return { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() };
    },
    zoom: () => map.getZoom(),
    onClick: (cb) => { map.on('click', (e) => cb(e.lngLat.lat, e.lngLat.lng)); },
    onView: (cb) => { map.on('move', cb); },
    setTheme: applyTheme,
    flyTo: (lat, lon, zoom) => { map.flyTo({ center: [lon, lat], zoom, speed: 1.6 }); },
    fitBounds(points, padding) {
      const lats = points.map((p) => p[0]);
      const lons = points.map((p) => p[1]);
      map.fitBounds(
        [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
        { padding, maxZoom: 16, duration: 900 },
      );
    },
    remove: () => map.remove(),
  };
}
