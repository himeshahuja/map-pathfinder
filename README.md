<p align="center">
  <img src="public/favicon.svg" alt="" width="72">
</p>

<h1 align="center">Map Pathfinder</h1>

<p align="center">Watch search algorithms race across real road networks.</p>

<p align="center">
  <a href="https://himeshahuja.github.io/map-pathfinder/"><img src="https://img.shields.io/badge/live_demo-open-CDEB3B?style=flat-square&labelColor=1F3D2B" alt="Live demo"></a>
  <img src="https://img.shields.io/badge/React-1F3D2B?style=flat-square" alt="React">
  <img src="https://img.shields.io/badge/TypeScript-1F3D2B?style=flat-square" alt="TypeScript">
  <img src="https://img.shields.io/badge/MapLibre-1F3D2B?style=flat-square" alt="MapLibre">
  <img src="https://img.shields.io/badge/tests-Vitest-3A6B4A?style=flat-square" alt="Tested with Vitest">
</p>

<p align="center">
  <img src="docs/demo.gif" alt="Dijkstra floods the streets of Charlottesville in every direction, then bidirectional A* finds the same route almost directly" width="100%">
</p>

## Usage

- **Click** anywhere to set the start, then again to set the goal. The route runs as soon as both are down.
- **Jump to a place** searches for a city, street or landmark, so the two points can be cities apart.
- **Algorithm** switches the search and reruns it from the same two points.
- **Speed** sets how many nodes the search settles per frame, from 1 to 4,096.
- **Compare all** runs every algorithm and lists nodes visited, route length (with how far each is over the shortest) and compute time. Click a row to replay that search.
- **Respect one-way streets** searches with or without real traffic direction.
- **Cardstock** and **Forest** switch the basemap between a light paper map and a dark green one.

## Implementation

- **Road data on demand:** the app fetches [OpenFreeMap](https://openfreemap.org/) vector tiles (OpenMapTiles schema, zoom 14) itself and decodes their road geometry with a small built-in protobuf reader (`src/map/tiles.ts`). Before expanding a node, the search makes sure the tiles around it have loaded, so roads are fetched only where the frontier goes and long trips need no up-front download.
- **Building the graph:** each road is clipped exactly to its tile, and vertices within about 1 m are merged so neighbouring tiles join up. Tiles simplify roads, which can drop the shared vertex where a side street meets a straight road, so any road end lying on another road is joined to it by splitting that road there. One-way flags set edge direction. Clicks snap to the nearest street, preferring real streets over parking-lot service roads (`src/map/graph.ts`).
- **Searches as generators:** every algorithm (`src/map/algorithms.ts`) yields each node as it is settled, and pauses with a "need these tiles" signal when the frontier reaches unloaded roads. The UI animates any of them step by step.
- **Rendering:** the basemap is [MapLibre](https://maplibre.org/) with OpenFreeMap's Positron style, recoloured into the Cardstock & Forest palette as it loads (`src/map/maps.ts`). Loaded roads are drawn from one cached `Path2D` per tile; the explored edges and the route sit on two canvas layers above it. The route is the one spark-coloured mark on screen, and start and goal differ by shape (circle and square) as well as position.
- **Design system:** the panel is built from the Cardstock & Forest components in `src/design/`, and the whole page, map included, sits under the `<Paper>` grain.

### Algorithms

| Algorithm | Optimal? | Idea |
| --- | --- | --- |
| A* | yes | Dijkstra guided by straight-line distance to the goal |
| Bidirectional A* | yes | A* from both ends, balanced with averaged straight-line estimates so the meeting point is on the shortest path |
| Weighted A* | no | A* that trusts the estimate 1.6× more: far fewer nodes, slightly longer routes |
| Dijkstra | yes | Expands outward by road distance in every direction |
| Bidirectional Dijkstra | yes | Searches from both ends and stops where they meet |
| Greedy best-first | no | Always heads for whatever looks closest to the goal |
| Breadth-first search | no | Fewest road segments, ignores length |
| Bidirectional BFS | no | Breadth-first from both ends, meeting in the middle |
| Depth-first search | no | Follows one road as far as it goes, then backtracks |

## Development

```sh
npm install
npm run dev     # local dev server
npm test        # graph and algorithm tests on a synthetic street grid
npm run build   # type check, then a production build in dist/
```

| Path | What it holds |
| --- | --- |
| `src/map/tiles.ts` | fetches and decodes the vector tiles |
| `src/map/graph.ts` | the road graph that grows as tiles load |
| `src/map/algorithms.ts` | the nine searches, as generators |
| `src/map/maps.ts` | the MapLibre basemap and its palette recolouring |
| `src/map/Pathfinder.ts` | the canvas layers, the search animation and point picking |
| `src/App.tsx` | the control panel |
| `src/design/` | the Cardstock & Forest components |

Every push to `main` runs the tests, builds the site and publishes it to GitHub Pages.

Map data © OpenStreetMap contributors.
