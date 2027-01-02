# LiDAR Bare-Earth Fly-Through & Hillshade Viewer

An offline-capable, zero-dependency WebGL2 viewer for loading, stitching, and exploring uncompressed `.las` LiDAR tiles directly in your browser—with automatic noise & vegetation stripping, a solid 3D bare-earth polygon surface, 0.5 ft/px Delaunay TIN 2D Hillshade & Slope rendering, elevation cross-sections, and GPS waypoint export.

**Live Web App (GitHub Pages):** https://sammerguy.github.io/lidar-bare-earth-viewer/

> **100% Local & Private:** All `.las` parsing, Delaunay TIN triangulation, WebGL2 rendering, GPS coordinate conversion, and PNG/CSV/GPX/KML exports run completely inside your browser. Your LiDAR files never leave your device.

## Quick Start

### Option 1: Use in Browser or Install Offline (PWA)
1. Open **https://sammerguy.github.io/lidar-bare-earth-viewer/** in Chrome, Edge, Brave, or Firefox.
2. Drag and drop 1–6+ uncompressed `.las` files onto the page (or click to browse).
3. *(Optional)* Click **`⬇ Install`** (or Chrome/Edge’s Install App button) to install it as a standalone app that works 100% offline.

### Option 2: Run Locally (Python 3 — Zero Dependencies)
```bash
git clone https://github.com/sammerguy/lidar-bare-earth-viewer.git
cd lidar-bare-earth-viewer
python3 server.py
```
Open **http://localhost:8765** in your browser. Any `.las` files placed in the same folder also appear as one-click quick-load chips. *(By default `server.py` binds `127.0.0.1` for safety; set `LIDAR_HOST=0.0.0.0` if port-forwarding from a VM.)*

## Features

- **Adaptive Mobile & Desktop UI:** Automatically detects phones/touchscreens vs. laptops/desktops at one shareable URL (with a manual `📱 Mobile` / `🖥 Desktop` toggle for tablets and foldables). Mobile launches straight into a full-screen USGS US Map picker (with a `📁 .las/.laz` file button), opens in 2D Hillshade first, provides Google Earth-style 3D Orbit (1-finger rotate + 2-finger pinch & pan) plus an optional on-screen Fly thumb pad, and auto-tunes safe GPU/RAM budgets (`ept_high`, 1250px TIN, 400×400 mesh, 1.0M point budget) to prevent mobile browser crashes.
- **USGS 3DEP Live US Streaming (`🌎 Stream from USGS Map`):** Pan/zoom an interactive Satellite or Street map anywhere in the US with live place-name autocomplete (ArcGIS / Photon / Nominatim), `📍` GPS Near Me locate, and `🔗 Share Spot` deep links. Streams raw QL1/QL2 USGS 3DEP EPT `.laz` point clouds (sub-foot TIN + trees + intensity) or instant 1-meter Float32 bare-earth GeoTIFFs—no `.las` download needed.
- **Drag-and-Drop Multi-Tile Loader:** Drop 1–6+ `.las` or compressed `.laz` files (LAS 1.0–1.4, Point Formats 0–10, decoded via local `laz-perf` WebAssembly) anywhere on the page. Multiple tiles stitch seamlessly in real-world coordinates using a shared origin.
- **Automatic Bare Earth & Noise Stripping:**
  - Strips ASPRS noise (`Class 7`, `Class 18`, and `withheld` flags) automatically.
  - Displays **Bare Earth (`Class 2`)** by default with a live **Show Trees / Above Ground** toggle.
  - Includes a fallback grid minimum-Z ground filter for unclassified `.las` files.
- **3D Fly-Through & Faceted TIN Surface (`V`):**
  - Builds a high-resolution **adaptive-diagonal bare-earth TIN mesh** (700×700 ~980K triangles on desktop, 400×400 ~320K triangles on mobile) that aligns triangle edges along ridges, earthworks, and creek banks (`Solid TIN Surface`, `TIN + Points`, or `Points Only`).
  - Signature muted **Classic Earth (TIN)** hypsometric palette plus **Shaded Silver**, **High-Contrast Relief**, **Cividis**, **Turbo Bright**, **Elevation + Intensity**, **Intensity**, and **Classification**, with live **3D Sun Azimuth & Altitude** grazing sunlight, matte clay shading, and **Eye-Dome Lighting (EDL)** for point modes.
- **2D Delaunay TIN Hillshade & Slope Studio (`V`):**
  - Pure-JS 2D sweep-hull **Delaunay TIN** triangulator & exact barycentric scanline rasterizer at **0.5 ft/px (`2500×2500` Ultra)** or **1.0 ft/px (`1250×1250` Fast)** with 1:1 native zero-resample textures (up to `8192×8192`) and a tight 1-pixel gradient derivative.
  - 7 real-time GPU modes: **Classic TIN Hillshade**, **Multi-Directional Hillshade**, **Inverted Slope (Earthworks)**, **Hillshade + Slope Blend**, **Local Relief Model (LRM)**, **Red Relief Image Map (RRIM)**, and **Shaded Elevation**, plus optional **Elevation Contour Lines**.
  - Interactive **Sun Compass Dial**, **`Space`** one-key style flip, **Right-click / Double-click "Fly Here in 3D"**, and **1:1 Full-Res PNG + georeferenced `.pgw` Worldfile** export.
- **2D & 3D Measurement & Elevation Cross-Section (`M` or `Shift+Click`):**
  - Drop `A → B` to measure horizontal distance, 3D surface distance, ΔZ, grade %, total relief, and compass bearing.
  - Interactive bottom **Elevation Cross-Section** chart with **Auto-Fit Z / 1:1 True Slope**, live bi-directional hover dot synced onto the 2D map line, and **CSV** export.
- **GPS (Lat/Lon) & Waypoint Pins (`P` or `Alt+Click`):**
  - Parses embedded WKT projections (Lambert Conformal Conic 2SP & Transverse Mercator/UTM) for live WGS84 Lat/Lon readout, **Copy GPS**, **Open in Google Maps**, named 2D/3D waypoint pins, and **GPX / KML** export.
- **Browser IndexedDB TIN Cache:** Caches built bare-earth TIN DEMs locally so reopening previously triangulated tiles skips the Delaunay wait.

## Controls

| Action | 3D Fly (`F`) / Orbit (`O`) | 2D Hillshade (`V`) |
| :--- | :--- | :--- |
| **Switch 3D ↔ 2D** | `V` | `V` (syncs center to 3D) |
| **Navigate** | Drag look · `W/A/S/D` + `Q/E` · `Shift` boost · Scroll | Drag pan · Scroll zoom · Right-click **Fly Here in 3D** |
| **Presets** | `1` Top · `2` / `R` 3D Iso · `3` Low Fly | `R` Fit View · `Space` flip last 2 styles |
| **Measure / Profile** | `M` or `Shift+Click` | `M` or `Shift+Click` (`A → B` cross-section) |
| **Drop GPS Pin** | `P` or `Alt+Click` | `P` or `Alt+Click` |
| **UI** | `H` hide/show sidebar · `Esc` clear | Same |

## Architecture

- `index.html`, `styles.css`, `app.js` — UI, drag-and-drop loader, state management, and PWA registration
- `las-worker.js` — Web Worker LAS 1.0–1.4 chunked parser, bare-earth filter, 4×4 progressive LOD shuffler, and 2D Delaunay TIN rasterizer
- `renderer.js` — WebGL2 3D polygon surface + point cloud engine with EDL and depth picking
- `hillshade.js` — WebGL2 2D Hillshade/Slope/LRM/RRIM engine, profile sampler, and PNG/`.pgw` exporter
- `profile.js` — Interactive Elevation Cross-Section chart and 2D vector measurement/waypoint overlay
- `camera.js` — Z-up Fly/Orbit/touch camera controller
- `geo.js` — WKT CRS parser, LCC-2SP & Transverse Mercator inverse projections to Lat/Lon, and GPX/KML exporters
- `cache.js` — IndexedDB browser cache for bare-earth TIN DEMs
- `usgs.js` — Interactive Satellite/OSM US map picker and pure-JS Float32 GeoTIFF streamer for USGS 3DEP Elevation ImageServer
- `sw.js`, `manifest.json`, `icon-192.png`, `icon-512.png` — Offline-capable PWA assets
- `server.py` — Optional zero-dependency local Python 3 HTTP server with `Range` streaming

## Notes

- GitHub Pages deploys directly from `main` / `/(root)`.
- `v1.0-stable` git tag marks the pre-USGS rollback point.
- Local autostart runs via `/home/droid/.config/systemd/user/lidar-viewer.service` with `LIDAR_HOST=0.0.0.0`.

## Disclaimer

For visualization and exploratory terrain analysis only—not intended for legal land surveying or safety-critical navigation.

## License

MIT — see [LICENSE](./LICENSE).
