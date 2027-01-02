// Zero-Dependency USGS 3DEP 1-Meter Bare-Earth Streaming Engine + Interactive Satellite/OSM Map Picker.
// Streams Float32 GeoTIFF elevation tiles directly from USGS elevation.nationalmap.gov into the viewer.

const R_EARTH = 6378137.0;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const M_TO_FT = 3.280839895013123;
const FT_TO_M = 0.3048;

export function latLonToMercator(lat, lon) {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const x = R_EARTH * lon * DEG2RAD;
  const y = R_EARTH * Math.log(Math.tan(Math.PI / 4 + (clamped * DEG2RAD) / 2));
  return { x, y };
}

export function mercatorToLatLon(x, y) {
  const lon = (x / R_EARTH) * RAD2DEG;
  const lat = (2 * Math.atan(Math.exp(y / R_EARTH)) - Math.PI / 2) * RAD2DEG;
  return { lat, lon };
}

// ---- Pure-JS TIFF / GeoTIFF Float32 Decoder (Strips & Tiles, Uncompressed / LZW / Deflate) ----

function decodeTiffLzw(srcBytes) {
  // Standard TIFF MSB-first LZW (Clear=256, EOI=257)
  const out = [];
  let bitPos = 0;
  const totalBits = srcBytes.length * 8;

  const readBits = (n) => {
    if (bitPos + n > totalBits) return 257;
    let val = 0;
    for (let i = 0; i < n; i++) {
      const byteIdx = bitPos >> 3;
      const bitIdx = 7 - (bitPos & 7);
      val = (val << 1) | ((srcBytes[byteIdx] >> bitIdx) & 1);
      bitPos++;
    }
    return val;
  };

  let table = [];
  let codeSize = 9;
  const initTable = () => {
    table = new Array(4096);
    for (let i = 0; i < 256; i++) table[i] = [i];
    table.length = 258;
    codeSize = 9;
  };

  initTable();
  let oldCode = -1;

  while (true) {
    const code = readBits(codeSize);
    if (code === 257) break; // EOI
    if (code === 256) {
      initTable();
      oldCode = -1;
      continue;
    }

    let entry;
    if (code < table.length && table[code] !== undefined) {
      entry = table[code];
    } else if (code === table.length && oldCode !== -1 && table[oldCode]) {
      const prev = table[oldCode];
      entry = prev.concat(prev[0]);
    } else {
      break;
    }

    for (let i = 0; i < entry.length; i++) out.push(entry[i]);

    if (oldCode !== -1 && table.length < 4096) {
      table.push(table[oldCode].concat(entry[0]));
      // TIFF LZW increments codeSize one code earlier than GIF (at 511, 1023, 2047)
      if (table.length === 511) codeSize = 10;
      else if (table.length === 1023) codeSize = 11;
      else if (table.length === 2047) codeSize = 12;
    }
    oldCode = code;
  }

  return new Uint8Array(out);
}

async function decodeDeflate(srcBytes) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Browser does not support DecompressionStream for compressed GeoTIFF.");
  }
  const ds = new DecompressionStream("deflate");
  const writer = ds.writable.getWriter();
  writer.write(srcBytes);
  writer.close();
  const ab = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(ab);
}

function unshuffleFloatPredictor(bytes, rowCount, rowPixels, littleEndian) {
  // TIFF Predictor 3 (floating-point horizontal differencing + byte plane shuffling)
  const stride = rowPixels * 4;
  const out = new Uint8Array(bytes.length);
  for (let r = 0; r < rowCount; r++) {
    const base = r * stride;
    if (base + stride > bytes.length) break;
    // Undo horizontal byte differencing across the row
    const tmp = new Uint8Array(stride);
    tmp[0] = bytes[base];
    for (let i = 1; i < stride; i++) {
      tmp[i] = (bytes[base + i] + tmp[i - 1]) & 0xff;
    }
    // Re-interleave 4 byte planes back into IEEE-754 Float32 order
    for (let x = 0; x < rowPixels; x++) {
      const dst = base + x * 4;
      if (littleEndian) {
        out[dst + 3] = tmp[x];
        out[dst + 2] = tmp[rowPixels + x];
        out[dst + 1] = tmp[rowPixels * 2 + x];
        out[dst + 0] = tmp[rowPixels * 3 + x];
      } else {
        out[dst + 0] = tmp[x];
        out[dst + 1] = tmp[rowPixels + x];
        out[dst + 2] = tmp[rowPixels * 2 + x];
        out[dst + 3] = tmp[rowPixels * 3 + x];
      }
    }
  }
  return out;
}

async function parseFloat32Tiff(buf) {
  const dv = new DataView(buf);
  const b0 = dv.getUint8(0);
  const b1 = dv.getUint8(1);
  let le;
  if (b0 === 0x49 && b1 === 0x49) le = true;       // "II" little-endian
  else if (b0 === 0x4d && b1 === 0x4d) le = false; // "MM" big-endian
  else throw new Error("USGS did not return a valid GeoTIFF image.");

  const magic = dv.getUint16(2, le);
  if (magic !== 42) throw new Error(`Unsupported TIFF magic (${magic}).`);

  const ifdOffset = dv.getUint32(4, le);
  const numEntries = dv.getUint16(ifdOffset, le);

  const TYPE_SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
  const tags = {};

  for (let i = 0; i < numEntries; i++) {
    const off = ifdOffset + 2 + i * 12;
    const tag = dv.getUint16(off, le);
    const type = dv.getUint16(off + 2, le);
    const count = dv.getUint32(off + 4, le);
    const typeSize = TYPE_SIZES[type] || 1;
    const totalBytes = count * typeSize;
    const valOff = totalBytes <= 4 ? off + 8 : dv.getUint32(off + 8, le);

    const vals = [];
    for (let k = 0; k < count; k++) {
      const p = valOff + k * typeSize;
      if (p + typeSize > buf.byteLength) break;
      if (type === 1 || type === 7) vals.push(dv.getUint8(p));
      else if (type === 3) vals.push(dv.getUint16(p, le));
      else if (type === 4) vals.push(dv.getUint32(p, le));
      else if (type === 9) vals.push(dv.getInt32(p, le));
      else if (type === 11) vals.push(dv.getFloat32(p, le));
      else if (type === 12) vals.push(dv.getFloat64(p, le));
      else vals.push(dv.getUint8(p));
    }
    tags[tag] = count === 1 ? vals[0] : vals;
  }

  const width = tags[256];
  const height = tags[257];
  const bps = Array.isArray(tags[258]) ? tags[258][0] : tags[258] || 32;
  const compression = tags[259] || 1;
  const predictor = tags[317] || 1;
  const sampleFormat = Array.isArray(tags[339]) ? tags[339][0] : tags[339] || 3;

  if (!width || !height) throw new Error("Missing width/height in USGS GeoTIFF.");
  if (bps !== 32) throw new Error(`Expected 32-bit float GeoTIFF, got ${bps}-bit.`);

  const out = new Float32Array(width * height);
  const bytesView = new Uint8Array(buf);

  const decompressBlock = async (offset, byteCount, rowsInBlock, colsInBlock) => {
    let raw = bytesView.subarray(offset, offset + byteCount);
    if (compression === 1) {
      // Uncompressed
    } else if (compression === 5) {
      raw = decodeTiffLzw(raw);
    } else if (compression === 8 || compression === 32946) {
      raw = await decodeDeflate(raw);
    } else {
      throw new Error(`Unsupported GeoTIFF compression code: ${compression}`);
    }
    if (predictor === 3) {
      raw = unshuffleFloatPredictor(raw, rowsInBlock, colsInBlock, le);
    }
    return raw;
  };

  const toArray = (v) => (Array.isArray(v) ? v : v !== undefined ? [v] : []);

  if (tags[273] !== undefined) {
    // Stripped TIFF
    const offsets = toArray(tags[273]);
    const counts = toArray(tags[279]);
    const rowsPerStrip = tags[278] || height;
    let curRow = 0;

    for (let s = 0; s < offsets.length && curRow < height; s++) {
      const rows = Math.min(rowsPerStrip, height - curRow);
      const raw = await decompressBlock(offsets[s], counts[s], rows, width);
      const bdv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      const pixels = Math.min(rows * width, Math.floor(raw.byteLength / 4));
      for (let i = 0; i < pixels; i++) {
        const val = sampleFormat === 3 ? bdv.getFloat32(i * 4, le) : bdv.getInt32(i * 4, le);
        out[curRow * width + i] = val;
      }
      curRow += rows;
    }
  } else if (tags[324] !== undefined) {
    // Tiled TIFF
    const tileW = tags[322];
    const tileH = tags[323];
    const offsets = toArray(tags[324]);
    const counts = toArray(tags[325]);
    const tilesAcross = Math.ceil(width / tileW);
    const tilesDown = Math.ceil(height / tileH);

    let tidx = 0;
    for (let ty = 0; ty < tilesDown; ty++) {
      for (let tx = 0; tx < tilesAcross; tx++) {
        if (tidx >= offsets.length) break;
        const raw = await decompressBlock(offsets[tidx], counts[tidx], tileH, tileW);
        const bdv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        const yStart = ty * tileH;
        const xStart = tx * tileW;
        const yEnd = Math.min(height, yStart + tileH);
        const xEnd = Math.min(width, xStart + tileW);

        for (let y = yStart; y < yEnd; y++) {
          const ly = y - yStart;
          const dstRow = y * width;
          for (let x = xStart; x < xEnd; x++) {
            const lx = x - xStart;
            const p = (ly * tileW + lx) * 4;
            if (p + 4 <= raw.byteLength) {
              out[dstRow + x] =
                sampleFormat === 3 ? bdv.getFloat32(p, le) : bdv.getInt32(p, le);
            }
          }
        }
        tidx++;
      }
    }
  } else {
    throw new Error("Unsupported GeoTIFF layout (neither strips nor tiles found).");
  }

  return { width, height, data: out };
}

// ---- Fetch USGS 3DEP 1-Meter Bare-Earth Elevation & Build Viewer Tile Payload ----

export async function fetchUsgs3depTile({ lat, lon, boxFeet, tileId, isMobile = false, onStatus }) {
  const t0 = performance.now();
  const halfGroundM = (boxFeet * FT_TO_M) * 0.5;
  const cosLat = Math.max(0.1, Math.cos(lat * DEG2RAD));
  const halfMerc = halfGroundM / cosLat;
  const centerM = latLonToMercator(lat, lon);

  const minMx = centerM.x - halfMerc;
  const maxMx = centerM.x + halfMerc;
  const minMy = centerM.y - halfMerc;
  const maxMy = centerM.y + halfMerc;

  // Pick crisp native ~1m/px resolution capped cleanly (1152px mobile, 1600px desktop)
  const groundM = boxFeet * FT_TO_M;
  const maxPx = isMobile ? 1152 : 1600;
  const pxSize = Math.max(320, Math.min(maxPx, Math.round(groundM / 1.0)));

  const params = new URLSearchParams({
    bbox: `${minMx.toFixed(2)},${minMy.toFixed(2)},${maxMx.toFixed(2)},${maxMy.toFixed(2)}`,
    bboxSR: "3857",
    imageSR: "3857",
    size: `${pxSize},${pxSize}`,
    format: "tiff",
    pixelType: "F32",
    noData: "-999999",
    interpolation: "RSP_BilinearInterpolation",
    f: "image",
  });

  const url = `https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?${params}`;
  if (onStatus) onStatus(`Requesting ${pxSize}×${pxSize} bare-earth DEM from USGS 3DEP…`);

  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`USGS 3DEP returned HTTP ${resp.status}. Please try again or pick a location inside the US.`);
  }
  const ctype = (resp.headers.get("content-type") || "").toLowerCase();
  if (ctype.includes("json") || ctype.includes("html") || ctype.includes("text")) {
    const txt = await resp.text();
    throw new Error(`USGS returned an error instead of GeoTIFF: ${txt.slice(0, 180)}`);
  }

  const buf = await resp.arrayBuffer();
  if (onStatus) onStatus("Decoding Float32 GeoTIFF elevation grid…");

  const tiff = await parseFloat32Tiff(buf);
  const { width, height, data } = tiff;
  const total = width * height;

  // Flip Y (GeoTIFF row 0 = North -> Viewer DEM row 0 = South), convert meters -> feet, clean NODATA
  const demFt = new Float32Array(total);
  const validMask = new Uint8Array(total);
  let minZ = Infinity;
  let maxZ = -Infinity;
  let validCount = 0;

  for (let y = 0; y < height; y++) {
    const srcRow = (height - 1 - y) * width;
    const dstRow = y * width;
    for (let x = 0; x < width; x++) {
      const zm = data[srcRow + x];
      if (isFinite(zm) && zm > -500 && zm < 10000) {
        const zft = zm * M_TO_FT;
        demFt[dstRow + x] = zft;
        validMask[dstRow + x] = 1;
        validCount++;
        if (zft < minZ) minZ = zft;
        if (zft > maxZ) maxZ = zft;
      }
    }
  }

  if (validCount === 0) {
    throw new Error("No USGS 3DEP elevation coverage found at this location (make sure the box is inside the United States).");
  }

  // Fill any rare NODATA edge pixels with nearest valid neighbor
  if (validCount < total) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let last = NaN;
      for (let x = 0; x < width; x++) {
        if (validMask[row + x]) last = demFt[row + x];
        else if (!isNaN(last)) { demFt[row + x] = last; validMask[row + x] = 2; }
      }
      last = NaN;
      for (let x = width - 1; x >= 0; x--) {
        if (validMask[row + x] === 1) last = demFt[row + x];
        else if (validMask[row + x] === 0 && !isNaN(last)) { demFt[row + x] = last; validMask[row + x] = 2; }
      }
    }
    for (let x = 0; x < width; x++) {
      let last = NaN;
      for (let y = 0; y < height; y++) {
        const idx = y * width + x;
        if (validMask[idx]) last = demFt[idx];
        else if (!isNaN(last)) { demFt[idx] = last; validMask[idx] = 2; }
      }
      last = NaN;
      for (let y = height - 1; y >= 0; y--) {
        const idx = y * width + x;
        if (validMask[idx]) last = demFt[idx];
        else if (!isNaN(last)) { demFt[idx] = last; validMask[idx] = 2; }
      }
    }
  }

  // Shift elevations relative to originZ = minZ for clean Float32 precision
  const originZ = minZ;
  const localDem = new Float32Array(total);
  const sampStep = Math.max(1, Math.floor(total / 20000));
  const samp = new Float32Array(Math.ceil(total / sampStep));
  let sk = 0;
  for (let i = 0; i < total; i++) {
    const lz = demFt[i] - originZ;
    localDem[i] = lz;
    if (i % sampStep === 0 && sk < samp.length) samp[sk++] = lz;
  }

  const sSub = samp.subarray(0, sk).sort();
  let zP2 = 0;
  let zP98 = Math.max(maxZ - originZ, 1.0);
  if (sk > 20) {
    zP2 = sSub[Math.floor(sk * 0.02)];
    zP98 = sSub[Math.floor(sk * 0.98)];
    if (zP98 <= zP2 + 0.1) {
      zP2 = 0;
      zP98 = Math.max(maxZ - originZ, 1.0);
    }
  }

  const halfFt = boxFeet * 0.5;
  const cellFt = boxFeet / width;
  const elapsedMs = Math.round(performance.now() - t0);
  const label = `USGS 3DEP (${lat.toFixed(4)}, ${lon.toFixed(4)})`;

  return {
    id: tileId,
    name: label,
    isUsgs: true,
    mercatorCenter: { mx: centerM.x, my: centerM.y, lat, lon },
    origin: { x: 0, y: 0, z: originZ },
    header: {
      version: "3DEP-1m",
      pdrf: 0,
      numPoints: total,
      crsName: `USGS 3DEP 1m Bare Earth (${lat.toFixed(3)}°, ${lon.toFixed(3)}°)`,
      crsWkt: "",
      units: "ft",
      worldBounds: {
        minX: -halfFt,
        maxX: halfFt,
        minY: -halfFt,
        maxY: halfFt,
        minZ,
        maxZ,
      },
      localBounds: {
        minX: -halfFt,
        maxX: halfFt,
        minY: -halfFt,
        maxY: halfFt,
        minZ: 0,
        maxZ: maxZ - originZ,
        allMinZ: 0,
        allMaxZ: maxZ - originZ,
      },
    },
    stats: {
      totalPoints: total,
      groundCount: total,
      canopyTotalCount: 0,
      canopyKeptCount: 0,
      noiseCount: 0,
      autoClassified: false,
      intP2: 0,
      intP98: 65535,
      zP2,
      zP98,
      elapsedMs,
      fromUsgs: true,
    },
    groundSubtiles: [],
    canopySubtiles: [],
    dem: {
      width,
      height,
      cellSizeX: cellFt,
      cellSizeY: cellFt,
      bounds: {
        minX: -halfFt,
        maxX: halfFt,
        minY: -halfFt,
        maxY: halfFt,
      },
      buffer: localDem.buffer,
    },
  };
}

// ---- Lightweight Interactive Slippy Map Picker (ESRI Satellite + OpenStreetMap) ----

export class UsgsMapPicker {
  constructor(canvas, onCenterChange) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onCenterChange = onCenterChange;

    this.lat = 39.7666;
    this.lon = -84.6493;
    this.zoom = 13;
    this.boxFeet = 3000;
    this.layer = "satellite"; // "satellite" | "street"

    this.tileCache = new Map();
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.touches = new Map();
    this.pinchDist = 0;

    this._bindEvents();
  }

  setCenter(lat, lon, zoom) {
    this.lat = Math.max(18, Math.min(72, lat));
    this.lon = Math.max(-175, Math.min(-64, lon));
    if (typeof zoom === "number") this.zoom = Math.max(4, Math.min(18, zoom));
    this._notify();
    this.draw();
  }

  setBoxFeet(ft) {
    this.boxFeet = ft;
    this.draw();
  }

  setLayer(layer) {
    this.layer = layer;
    this.draw();
  }

  zoomBy(delta) {
    this.zoom = Math.max(4, Math.min(18, this.zoom + delta));
    this._notify();
    this.draw();
  }

  _notify() {
    if (this.onCenterChange) {
      this.onCenterChange(this.lat, this.lon, this.zoom);
    }
  }

  _latLonToWorldPx(lat, lon, z) {
    const scale = 256 * Math.pow(2, z);
    const x = ((lon + 180) / 360) * scale;
    const sinLat = Math.sin(lat * DEG2RAD);
    const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
    return { x, y };
  }

  _worldPxToLatLon(wx, wy, z) {
    const scale = 256 * Math.pow(2, z);
    const lon = (wx / scale) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * wy) / scale;
    const lat = RAD2DEG * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    return { lat, lon };
  }

  _getTile(z, tx, ty) {
    const key = `${this.layer}/${z}/${tx}/${ty}`;
    let entry = this.tileCache.get(key);
    if (entry) return entry;

    const img = new Image();
    img.crossOrigin = "anonymous";
    entry = { img, loaded: false, failed: false };
    this.tileCache.set(key, entry);

    // Keep tile cache compact
    if (this.tileCache.size > 220) {
      const firstKey = this.tileCache.keys().next().value;
      this.tileCache.delete(firstKey);
    }

    img.onload = () => {
      entry.loaded = true;
      this.draw();
    };
    img.onerror = () => {
      entry.failed = true;
    };

    if (this.layer === "satellite") {
      img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${tx}`;
    } else {
      img.src = `https://tile.openstreetmap.org/${z}/${tx}/${ty}.png`;
    }
    return entry;
  }

  draw() {
    const canvas = this.canvas;
    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = Math.max(100, canvas.clientWidth || 640);
    const cssH = Math.max(100, canvas.clientHeight || 400);
    if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#0b121c";
    ctx.fillRect(0, 0, cssW, cssH);

    const zInt = Math.floor(this.zoom);
    const zScale = Math.pow(2, this.zoom - zInt);
    const tileDrawSize = 256 * zScale;
    const centerPx = this._latLonToWorldPx(this.lat, this.lon, zInt);
    const maxTile = Math.pow(2, zInt);

    const halfW = (cssW * 0.5) / zScale;
    const halfH = (cssH * 0.5) / zScale;
    const txMin = Math.floor((centerPx.x - halfW) / 256);
    const txMax = Math.floor((centerPx.x + halfW) / 256);
    const tyMin = Math.max(0, Math.floor((centerPx.y - halfH) / 256));
    const tyMax = Math.min(maxTile - 1, Math.floor((centerPx.y + halfH) / 256));

    for (let ty = tyMin; ty <= tyMax; ty++) {
      for (let tx = txMin; tx <= txMax; tx++) {
        const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
        const dx = (tx * 256 - centerPx.x) * zScale + cssW * 0.5;
        const dy = (ty * 256 - centerPx.y) * zScale + cssH * 0.5;
        const tile = this._getTile(zInt, wrappedX, ty);
        if (tile.loaded) {
          ctx.drawImage(tile.img, dx, dy, tileDrawSize + 0.5, tileDrawSize + 0.5);
        } else {
          ctx.strokeStyle = "rgba(148, 178, 214, 0.12)";
          ctx.strokeRect(dx, dy, tileDrawSize, tileDrawSize);
        }
      }
    }

    // Draw exact real-world capture footprint box centered on map
    const metersPerPx = (156543.03392 * Math.cos(this.lat * DEG2RAD)) / Math.pow(2, this.zoom);
    const boxPx = (this.boxFeet * FT_TO_M) / Math.max(metersPerPx, 1e-4);
    const bx = cssW * 0.5 - boxPx * 0.5;
    const by = cssH * 0.5 - boxPx * 0.5;

    // Subtle dim mask outside box
    ctx.fillStyle = "rgba(7, 11, 18, 0.35)";
    ctx.fillRect(0, 0, cssW, Math.max(0, by));
    ctx.fillRect(0, Math.min(cssH, by + boxPx), cssW, Math.max(0, cssH - (by + boxPx)));
    ctx.fillRect(0, Math.max(0, by), Math.max(0, bx), Math.min(cssH, boxPx));
    ctx.fillRect(Math.min(cssW, bx + boxPx), Math.max(0, by), Math.max(0, cssW - (bx + boxPx)), Math.min(cssH, boxPx));

    // Glowing cyan capture box
    ctx.fillStyle = "rgba(56, 189, 248, 0.10)";
    ctx.fillRect(bx, by, boxPx, boxPx);
    ctx.strokeStyle = "#0b1017";
    ctx.lineWidth = 4;
    ctx.strokeRect(bx, by, boxPx, boxPx);
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, boxPx, boxPx);

    // Center crosshair
    const cx = cssW * 0.5;
    const cy = cssH * 0.5;
    ctx.strokeStyle = "rgba(251, 191, 36, 0.9)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx - 8, cy);
    ctx.lineTo(cx + 8, cy);
    ctx.moveTo(cx, cy - 8);
    ctx.lineTo(cx, cy + 8);
    ctx.stroke();

    // Footprint size pill above box
    const pill = `${this.boxFeet.toLocaleString()} × ${this.boxFeet.toLocaleString()} ft`;
    ctx.font = "bold 11.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    const tw = ctx.measureText(pill).width + 14;
    const py = Math.max(16, by - 14);
    ctx.fillStyle = "rgba(11, 16, 23, 0.88)";
    ctx.strokeStyle = "rgba(56, 189, 248, 0.75)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(cx - tw * 0.5, py - 10, tw, 20, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#e0f2fe";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(pill, cx, py);

    // Attribution
    ctx.font = "10px sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    const attr = this.layer === "satellite" ? "Imagery © Esri | Elevation: USGS 3DEP" : "Map © OpenStreetMap | Elevation: USGS 3DEP";
    ctx.fillText(attr, cssW - 8, cssH - 6);

    ctx.restore();
  }

  _panBy(dx, dy) {
    const p = this._latLonToWorldPx(this.lat, this.lon, this.zoom);
    const next = this._worldPxToLatLon(p.x - dx, p.y - dy, this.zoom);
    this.lat = Math.max(18, Math.min(72, next.lat));
    this.lon = Math.max(-175, Math.min(-64, next.lon));
    this._notify();
    this.draw();
  }

  _bindEvents() {
    const el = this.canvas;
    el.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    window.addEventListener("mousemove", (e) => {
      if (!this.dragging) return;
      this._panBy(e.clientX - this.lastX, e.clientY - this.lastY);
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    window.addEventListener("mouseup", () => {
      this.dragging = false;
    });
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.65 : -0.65;
        this.zoomBy(delta);
      },
      { passive: false }
    );
    el.addEventListener(
      "touchstart",
      (e) => {
        for (const t of e.changedTouches) {
          this.touches.set(t.identifier, { x: t.clientX, y: t.clientY });
        }
        if (this.touches.size === 2) {
          const pts = Array.from(this.touches.values());
          this.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        }
      },
      { passive: true }
    );
    el.addEventListener(
      "touchmove",
      (e) => {
        e.preventDefault();
        if (this.touches.size === 1 && e.changedTouches.length === 1) {
          const t = e.changedTouches[0];
          const prev = this.touches.get(t.identifier);
          if (prev) {
            this._panBy(t.clientX - prev.x, t.clientY - prev.y);
            prev.x = t.clientX;
            prev.y = t.clientY;
          }
        } else if (this.touches.size === 2) {
          for (const t of e.changedTouches) {
            const prev = this.touches.get(t.identifier);
            if (prev) { prev.x = t.clientX; prev.y = t.clientY; }
          }
          const pts = Array.from(this.touches.values());
          const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (this.pinchDist > 1) {
            this.zoomBy(Math.log2(d / this.pinchDist));
          }
          this.pinchDist = d;
        }
      },
      { passive: false }
    );
    const endT = (e) => {
      for (const t of e.changedTouches) this.touches.delete(t.identifier);
    };
    el.addEventListener("touchend", endT, { passive: true });
    el.addEventListener("touchcancel", endT, { passive: true });
  }
}

function parseCoordQuery(q) {
  const coordMatch = q.match(/^([-+]?\d+(?:\.\d+)?)\s*[,\s]\s*([-+]?\d+(?:\.\d+)?)$/);
  if (!coordMatch) return null;
  const lat = parseFloat(coordMatch[1]);
  const lon = parseFloat(coordMatch[2]);
  if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
    return {
      lat,
      lon,
      label: `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
      sub: "WGS84 Coordinates",
    };
  }
  return null;
}

async function queryArcGisGeocode(q, limit = 6, signal) {
  const params = new URLSearchParams({
    SingleLine: q,
    sourceCountry: "USA",
    outFields: "Match_addr,PlaceName,City,RegionAbbr,Type",
    maxLocations: String(limit),
    f: "json",
  });
  const resp = await fetch(
    `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?${params}`,
    { signal }
  );
  if (!resp.ok) throw new Error(`ArcGIS HTTP ${resp.status}`);
  const data = await resp.json();
  const cands = Array.isArray(data?.candidates) ? data.candidates : [];
  const out = [];
  const seen = new Set();
  for (const c of cands) {
    const lat = Number(c?.location?.y);
    const lon = Number(c?.location?.x);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const addr = String(c.address || c?.attributes?.Match_addr || "").trim();
    if (!addr) continue;
    const key = `${addr.toLowerCase()}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const a = c.attributes || {};
    const subParts = [a.Type, a.City && !addr.includes(a.City) ? a.City : "", a.RegionAbbr && !addr.includes(a.RegionAbbr) ? a.RegionAbbr : ""].filter(Boolean);
    out.push({
      lat,
      lon,
      label: addr,
      sub: subParts.join(" · ") || `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
    });
  }
  return out;
}

async function queryPhotonGeocode(q, limit = 6, signal) {
  const params = new URLSearchParams({
    q,
    limit: String(limit),
    lang: "en",
    bbox: "-179.15,18.91,-66.95,71.39",
  });
  const resp = await fetch(`https://photon.komoot.io/api/?${params}`, { signal });
  if (!resp.ok) throw new Error(`Photon HTTP ${resp.status}`);
  const data = await resp.json();
  const feats = Array.isArray(data?.features) ? data.features : [];
  const out = [];
  for (const f of feats) {
    const coords = f?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lon = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const p = f.properties || {};
    const name = p.name || p.street || p.city || "";
    const parts = [name, p.city && p.city !== name ? p.city : "", p.county && !p.city ? p.county : "", p.state].filter(Boolean);
    if (parts.length === 0) continue;
    out.push({
      lat,
      lon,
      label: parts.join(", "),
      sub: p.osm_value || p.type || `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
    });
  }
  return out;
}

async function queryNominatimGeocode(q, limit = 5, signal) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=${limit}&countrycodes=us&q=${encodeURIComponent(q)}`;
  const resp = await fetch(url, { signal });
  if (!resp.ok) throw new Error(`Search failed (HTTP ${resp.status})`);
  const arr = await resp.json();
  if (!Array.isArray(arr)) return [];
  return arr.map((item) => {
    const lat = parseFloat(item.lat);
    const lon = parseFloat(item.lon);
    const parts = String(item.display_name || q).split(",").map((s) => s.trim());
    return {
      lat,
      lon,
      label: parts.slice(0, 3).join(", "),
      sub: parts.slice(3, 5).join(", ") || `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
    };
  });
}

export async function geocodeSuggest(query, signal) {
  const q = query.trim();
  if (!q || q.length < 2) return [];
  const coord = parseCoordQuery(q);
  if (coord) return [coord];

  try {
    const arc = await queryArcGisGeocode(q, 6, signal);
    if (arc.length > 0) return arc;
  } catch (err) {
    if (err && err.name === "AbortError") throw err;
  }

  try {
    const ph = await queryPhotonGeocode(q, 6, signal);
    if (ph.length > 0) return ph;
  } catch (err) {
    if (err && err.name === "AbortError") throw err;
  }

  return await queryNominatimGeocode(q, 5, signal);
}

export async function geocodeSearch(query) {
  const q = query.trim();
  if (!q) return null;
  const coord = parseCoordQuery(q);
  if (coord) return coord;
  const list = await geocodeSuggest(q);
  return list.length > 0 ? list[0] : null;
}
