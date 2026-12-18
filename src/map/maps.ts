// MapLibre basemap with OpenFreeMap vector tiles (free, no API key), behind the
// small interface the drawing code uses.
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

export type Theme = 'dark' | 'light';

const STYLES: Record<Theme, string> = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/positron',
};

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
    style: STYLES[theme],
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

  return {
    toPixel: (lat, lon) => map.project([lon, lat]),
    bounds() {
      const b = map.getBounds();
      return { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() };
    },
    zoom: () => map.getZoom(),
    onClick: (cb) => { map.on('click', (e) => cb(e.lngLat.lat, e.lngLat.lng)); },
    onView: (cb) => { map.on('move', cb); },
    setTheme: (name) => { map.setStyle(STYLES[name]); },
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
