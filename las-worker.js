// Background Web Worker for streaming LAS 1.0-1.4 files, stripping noise & trees,
// and partitioning points into 4x4 progressive-LOD spatial sub-tiles.

const GRID = 4;
const NUM_CELLS = GRID * GRID;
const CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB streaming chunks
const STRIDE_BYTES = 16; // float32 x,y,z (12B) + uint16 intensity (2B) + uint8 cls (1B) + uint8 ret (1B)
const STRIDE_U32 = 4;
const CANOPY_CAP_SMART = 600_000; // Smart cap per tile for toggleable canopy preview (~9.6 MB)
const M_TO_FT = 3.280839895013123;
const DEG2RAD = Math.PI / 180;

// Lazy-loaded local WebAssembly LAZ decompressor (vendor/laz-perf)
let lazPerfPromise = null;
function getLazPerf() {
  if (!lazPerfPromise) {
    importScripts("./vendor/laz-perf/laz-perf.js");
    lazPerfPromise = createLazPerf({
      locateFile: (p) => (p.endsWith(".wasm") ? "./vendor/laz-perf/laz-perf.wasm" : p),
    });
  }
  return lazPerfPromise;
}

async function readAllBytes(source) {
  if (source.file) {
    return new Uint8Array(await source.file.arrayBuffer());
  }
  const resp = await fetch(source.url);
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} while downloading ${source.name}`);
  }
  return new Uint8Array(await resp.arrayBuffer());
}

function readAscii(bytes, start, len) {
  let out = "";
  const end = Math.min(bytes.length, start + len);
  for (let i = start; i < end; i++) {
    const c = bytes[i];
    if (c === 0) break;
    if (c >= 32 && c <= 126) out += String.fromCharCode(c);
  }
  return out.trim();
}

async function readSlice(source, start, end) {
  if (source.file) {
    return await source.file.slice(start, end).arrayBuffer();
  }
  const resp = await fetch(source.url, {
    headers: { Range: `bytes=${start}-${end - 1}` },
  });
  if (!resp.ok && resp.status !== 206) {
    throw new Error(`HTTP ${resp.status} while streaming ${source.name}`);
  }
  return await resp.arrayBuffer();
}

function parseHeader(buf) {
  const dv = new DataView(buf);
  const bytes = new Uint8Array(buf);
  if (
    bytes[0] !== 0x4c || // L
    bytes[1] !== 0x41 || // A
    bytes[2] !== 0x53 || // S
    bytes[3] !== 0x46    // F
  ) {
    throw new Error("Invalid LAS file signature (expected 'LASF').");
  }

  const verMajor = dv.getUint8(24);
  const verMinor = dv.getUint8(25);
  const headerSize = dv.getUint16(94, true);
  const offsetToPoints = dv.getUint32(96, true);
  const numVlrs = dv.getUint32(100, true);
  const rawPdrf = dv.getUint8(104);
  const isCompressed = rawPdrf >= 128;
  const pdrf = rawPdrf & 0x3f;
  const pointLen = dv.getUint16(105, true);
  const legacyNumPoints = dv.getUint32(107, true);

  const scaleX = dv.getFloat64(131, true);
  const scaleY = dv.getFloat64(139, true);
  const scaleZ = dv.getFloat64(147, true);
  const offsetX = dv.getFloat64(155, true);
  const offsetY = dv.getFloat64(163, true);
  const offsetZ = dv.getFloat64(171, true);

  const maxX = dv.getFloat64(179, true);
  const minX = dv.getFloat64(187, true);
  const maxY = dv.getFloat64(195, true);
  const minY = dv.getFloat64(203, true);
  const maxZ = dv.getFloat64(211, true);
  const minZ = dv.getFloat64(219, true);

  let numPoints = legacyNumPoints;
  if ((verMajor > 1 || verMinor >= 4) && headerSize >= 375 && buf.byteLength >= 255) {
    const ext = Number(dv.getBigUint64(247, true));
    if (ext > 0) numPoints = ext;
  }

  if (pdrf > 10) {
    throw new Error(`Unsupported LAS Point Data Record Format: ${pdrf}`);
  }

  return {
    version: `${verMajor}.${verMinor}`,
    isCompressed,
    headerSize,
    offsetToPoints,
    numVlrs,
    pdrf,
    pointLen,
    numPoints,
    scaleX,
    scaleY,
    scaleZ,
    offsetX,
    offsetY,
    offsetZ,
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
  };
}

function parseCrsFromVlrs(vlrBuf, numVlrs) {
  const dv = new DataView(vlrBuf);
  const bytes = new Uint8Array(vlrBuf);
  let pos = 0;
  let crsName = "";
  let crsWkt = "";
  let units = "units";

  for (let i = 0; i < numVlrs; i++) {
    if (pos + 54 > vlrBuf.byteLength) break;
    const recordId = dv.getUint16(pos + 18, true);
    const recLen = dv.getUint16(pos + 20, true);
    const dataStart = pos + 54;
    if (dataStart + recLen > vlrBuf.byteLength) break;

    if (recordId === 2112 || recordId === 2111 || recordId === 34737) {
      const text = readAscii(bytes, dataStart, Math.min(recLen, 8192));
      if (!crsWkt && /(?:COMPD_CS|PROJCS|GEOGCS)\[/.test(text)) {
        crsWkt = text;
      }
      const m = text.match(/(?:COMPD_CS|PROJCS|GEOGCS)\["([^"]+)"/);
      if (m && !crsName) crsName = m[1];
      if (/ftUS|foot|feet|US_survey_foot/i.test(text)) {
        units = "ft";
      } else if (/metre|meter|UNIT\["m"/i.test(text)) {
        units = "m";
      }
    }
    pos = dataStart + recLen;
  }

  return { crsName, crsWkt, units };
}

class PointCellBuffer {
  constructor(initialCap = 4096) {
    this.cap = initialCap;
    this.count = 0;
    this.buf = new ArrayBuffer(this.cap * STRIDE_BYTES);
    this.f32 = new Float32Array(this.buf);
    this.u16 = new Uint16Array(this.buf);
    this.u8 = new Uint8Array(this.buf);
    this.minX = Infinity;
    this.maxX = -Infinity;
    this.minY = Infinity;
    this.maxY = -Infinity;
    this.minZ = Infinity;
    this.maxZ = -Infinity;
  }

  grow() {
    const nextCap = Math.max(this.cap * 2, 8192);
    const nextBuf = new ArrayBuffer(nextCap * STRIDE_BYTES);
    new Uint8Array(nextBuf).set(this.u8);
    this.buf = nextBuf;
    this.cap = nextCap;
    this.f32 = new Float32Array(this.buf);
    this.u16 = new Uint16Array(this.buf);
    this.u8 = new Uint8Array(this.buf);
  }

  push(x, y, z, intensity, cls, retInfo) {
    if (this.count >= this.cap) this.grow();
    const idx = this.count;
    const fOff = idx * 4;
    this.f32[fOff] = x;
    this.f32[fOff + 1] = y;
    this.f32[fOff + 2] = z;
    this.u16[idx * 8 + 6] = intensity;
    const bOff = idx * 16;
    this.u8[bOff + 14] = cls;
    this.u8[bOff + 15] = retInfo;
    this.count = idx + 1;

    if (x < this.minX) this.minX = x;
    if (x > this.maxX) this.maxX = x;
    if (y < this.minY) this.minY = y;
    if (y > this.maxY) this.maxY = y;
    if (z < this.minZ) this.minZ = z;
    if (z > this.maxZ) this.maxZ = z;
  }

  // Trim to exact size and apply deterministic Fisher-Yates shuffle so any prefix [0..K)
  // is a uniform, alias-free progressive LOD representation of this sub-tile.
  finalizeAndShuffle(seed) {
    const n = this.count;
    if (n === 0) return null;
    const exactBuf = this.buf.slice(0, n * STRIDE_BYTES);
    const u32 = new Uint32Array(exactBuf);

    // Mulberry32 PRNG — fast & deterministic
    let s = (seed | 0) || 0x9e3779b9;
    for (let i = n - 1; i > 0; i--) {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      const j = (r * (i + 1)) | 0;

      const ai = i * STRIDE_U32;
      const aj = j * STRIDE_U32;
      const t0 = u32[ai], t1 = u32[ai + 1], t2 = u32[ai + 2], t3 = u32[ai + 3];
      u32[ai] = u32[aj];
      u32[ai + 1] = u32[aj + 1];
      u32[ai + 2] = u32[aj + 2];
      u32[ai + 3] = u32[aj + 3];
      u32[aj] = t0;
      u32[aj + 1] = t1;
      u32[aj + 2] = t2;
      u32[aj + 3] = t3;
    }

    return {
      count: n,
      buffer: exactBuf,
      bounds: {
        minX: this.minX,
        maxX: this.maxX,
        minY: this.minY,
        maxY: this.maxY,
        minZ: this.minZ,
        maxZ: this.maxZ,
      },
    };
  }
}

// Fallback bare-earth classifier when an input .las has NO pre-classified Class 2 ground points:
// computes local minimum-Z surface on a coarse grid and separates ground vs above-ground.
function classifyUnclassifiedCells(canopyCells, tileBounds, units) {
  const groundCells = Array.from({ length: NUM_CELLS }, () => new PointCellBuffer(2048));
  const newCanopyCells = Array.from({ length: NUM_CELLS }, () => new PointCellBuffer(2048));
  const cellSize = units === "m" ? 3.5 : 12.0; // ~12 ft or 3.5 m ground filter window
  const zThresh = units === "m" ? 0.65 : 2.1;  // ~2.1 ft above local minimum => ground

  const gxCount = Math.max(1, Math.ceil((tileBounds.maxX - tileBounds.minX) / cellSize));
  const gyCount = Math.max(1, Math.ceil((tileBounds.maxY - tileBounds.minY) / cellSize));
  const gridMinZ = new Float32Array(gxCount * gyCount);
  gridMinZ.fill(Infinity);

  // Pass 1: find lowest Z per coarse cell
  for (let c = 0; c < NUM_CELLS; c++) {
    const src = canopyCells[c];
    const f32 = src.f32;
    for (let i = 0; i < src.count; i++) {
      const f = i * 4;
      const x = f32[f];
      const y = f32[f + 1];
      const z = f32[f + 2];
      let ix = Math.floor((x - tileBounds.minX) / cellSize);
      let iy = Math.floor((y - tileBounds.minY) / cellSize);
      if (ix < 0) ix = 0; else if (ix >= gxCount) ix = gxCount - 1;
      if (iy < 0) iy = 0; else if (iy >= gyCount) iy = gyCount - 1;
      const gi = iy * gxCount + ix;
      if (z < gridMinZ[gi]) gridMinZ[gi] = z;
    }
  }

  // Pass 2: split into ground vs above-ground
  let gCount = 0;
  let cCount = 0;
  for (let c = 0; c < NUM_CELLS; c++) {
    const src = canopyCells[c];
    const f32 = src.f32;
    const u16 = src.u16;
    const u8 = src.u8;
    for (let i = 0; i < src.count; i++) {
      const f = i * 4;
      const x = f32[f];
      const y = f32[f + 1];
      const z = f32[f + 2];
      const inten = u16[i * 8 + 6];
      const retInfo = u8[i * 16 + 15];
      let ix = Math.floor((x - tileBounds.minX) / cellSize);
      let iy = Math.floor((y - tileBounds.minY) / cellSize);
      if (ix < 0) ix = 0; else if (ix >= gxCount) ix = gxCount - 1;
      if (iy < 0) iy = 0; else if (iy >= gyCount) iy = gyCount - 1;
      const baseZ = gridMinZ[iy * gxCount + ix];
      if (z <= baseZ + zThresh) {
        groundCells[c].push(x, y, z, inten, 2, retInfo);
        gCount++;
      } else {
        newCanopyCells[c].push(x, y, z, inten, 1, retInfo);
        cCount++;
      }
    }
  }
  return { groundCells, canopyCells: newCanopyCells, gCount, cCount };
}

// ---- Pure-JS 2D Sweep-Hull Delaunay Triangulator (exact Float64 predicates) ----
function orient2dCCW(px, py, qx, qy, rx, ry) {
  return (qy - py) * (rx - qx) - (qx - px) * (ry - qy) < 0;
}

function inCircleCW(ax, ay, bx, by, cx, cy, px, py) {
  const dx = ax - px, dy = ay - py;
  const ex = bx - px, ey = by - py;
  const fx = cx - px, fy = cy - py;
  const ap = dx * dx + dy * dy;
  const bp = ex * ex + ey * ey;
  const cp = fx * fx + fy * fy;
  return (
    dx * (ey * cp - bp * fy) -
      dy * (ex * cp - bp * fx) +
      ap * (ex * fy - ey * fx) <
    0
  );
}

function circumradiusSq(ax, ay, bx, by, cx, cy) {
  const dx = bx - ax, dy = by - ay;
  const ex = cx - ax, ey = cy - ay;
  const det = dx * ey - dy * ex;
  if (Math.abs(det) < 1e-12) return Infinity;
  const bl = dx * dx + dy * dy;
  const cl = ex * ex + ey * ey;
  const d = 0.5 / det;
  const x = (ey * bl - dy * cl) * d;
  const y = (dx * cl - ex * bl) * d;
  return x * x + y * y;
}

function circumcenter(ax, ay, bx, by, cx, cy) {
  const dx = bx - ax, dy = by - ay;
  const ex = cx - ax, ey = cy - ay;
  const bl = dx * dx + dy * dy;
  const cl = ex * ex + ey * ey;
  const d = 0.5 / (dx * ey - dy * ex);
  return {
    x: ax + (ey * bl - dy * cl) * d,
    y: ay + (dx * cl - ex * bl) * d,
  };
}

// Fast iterative quicksort sorting index array `ids` by `dists[id]`
function sortIdsByDist(ids, dists, n) {
  const stack = new Int32Array(128);
  let top = 0;
  stack[top++] = 0;
  stack[top++] = n - 1;

  while (top > 0) {
    const right = stack[--top];
    const left = stack[--top];
    if (right - left <= 20) {
      for (let i = left + 1; i <= right; i++) {
        const temp = ids[i];
        const tempDist = dists[temp];
        let j = i - 1;
        while (j >= left && dists[ids[j]] > tempDist) {
          ids[j + 1] = ids[j];
          j--;
        }
        ids[j + 1] = temp;
      }
      continue;
    }

    const mid = (left + right) >> 1;
    let tmp = ids[mid]; ids[mid] = ids[left + 1]; ids[left + 1] = tmp;
    if (dists[ids[left]] > dists[ids[right]]) {
      tmp = ids[left]; ids[left] = ids[right]; ids[right] = tmp;
    }
    if (dists[ids[left + 1]] > dists[ids[right]]) {
      tmp = ids[left + 1]; ids[left + 1] = ids[right]; ids[right] = tmp;
    }
    if (dists[ids[left]] > dists[ids[left + 1]]) {
      tmp = ids[left]; ids[left] = ids[left + 1]; ids[left + 1] = tmp;
    }

    let i = left + 1;
    let j = right;
    const pivotId = ids[left + 1];
    const pivotDist = dists[pivotId];

    while (true) {
      do { i++; } while (dists[ids[i]] < pivotDist);
      do { j--; } while (dists[ids[j]] > pivotDist);
      if (j < i) break;
      tmp = ids[i]; ids[i] = ids[j]; ids[j] = tmp;
    }
    ids[left + 1] = ids[j];
    ids[j] = pivotId;

    // Push larger partition first so stack depth stays O(log N)
    if (right - i + 1 >= j - left) {
      if (i < right) { stack[top++] = i; stack[top++] = right; }
      if (left < j - 1) { stack[top++] = left; stack[top++] = j - 1; }
    } else {
      if (left < j - 1) { stack[top++] = left; stack[top++] = j - 1; }
      if (i < right) { stack[top++] = i; stack[top++] = right; }
    }
  }
}

function pseudoAngle(dx, dy) {
  const denom = Math.abs(dx) + Math.abs(dy);
  if (denom === 0) return 0;
  const p = dx / denom;
  return (dy > 0 ? 3 - p : 1 + p) / 4; // [0..1)
}

function delaunayTriangulate(coords, n) {
  if (n < 3) return null;

  let minX = Infinity, minY = Infinity;
  let maxX = -Infinity, maxY = -Infinity;
  const ids = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const x = coords[2 * i];
    const y = coords[2 * i + 1];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    ids[i] = i;
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;

  // 1. Seed point i0 closest to center
  let minDist = Infinity;
  let i0 = 0;
  for (let i = 0; i < n; i++) {
    const dx = coords[2 * i] - cx;
    const dy = coords[2 * i + 1] - cy;
    const d = dx * dx + dy * dy;
    if (d < minDist) { minDist = d; i0 = i; }
  }
  const i0x = coords[2 * i0];
  const i0y = coords[2 * i0 + 1];

  // 2. Seed point i1 closest to i0
  minDist = Infinity;
  let i1 = -1;
  for (let i = 0; i < n; i++) {
    if (i === i0) continue;
    const dx = coords[2 * i] - i0x;
    const dy = coords[2 * i + 1] - i0y;
    const d = dx * dx + dy * dy;
    if (d < minDist && d > 0) { minDist = d; i1 = i; }
  }
  if (i1 === -1) return null;
  let i1x = coords[2 * i1];
  let i1y = coords[2 * i1 + 1];

  // 3. Seed point i2 minimizing circumradius with (i0, i1)
  let minRadius = Infinity;
  let i2 = -1;
  for (let i = 0; i < n; i++) {
    if (i === i0 || i === i1) continue;
    const r = circumradiusSq(i0x, i0y, i1x, i1y, coords[2 * i], coords[2 * i + 1]);
    if (r < minRadius) { minRadius = r; i2 = i; }
  }
  if (i2 === -1 || !isFinite(minRadius)) return null;
  let i2x = coords[2 * i2];
  let i2y = coords[2 * i2 + 1];

  // Orient seed triangle CW so orient2dCCW is false
  if (orient2dCCW(i0x, i0y, i1x, i1y, i2x, i2y)) {
    const ti = i1; i1 = i2; i2 = ti;
    const tx = i1x; i1x = i2x; i2x = tx;
    const ty = i1y; i1y = i2y; i2y = ty;
  }

  const center = circumcenter(i0x, i0y, i1x, i1y, i2x, i2y);
  const centerX = center.x;
  const centerY = center.y;

  const dists = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const dx = coords[2 * i] - centerX;
    const dy = coords[2 * i + 1] - centerY;
    dists[i] = dx * dx + dy * dy;
  }
  sortIdsByDist(ids, dists, n);

  const maxTris = Math.max(2 * n - 5, 0);
  const triangles = new Uint32Array(maxTris * 3);
  const halfedges = new Int32Array(maxTris * 3);
  const hullPrev = new Uint32Array(n);
  const hullNext = new Uint32Array(n);
  const hullTri = new Uint32Array(n);
  const hashSize = Math.ceil(Math.sqrt(n));
  const hullHash = new Int32Array(hashSize);
  hullHash.fill(-1);

  const hashKey = (x, y) => Math.floor(pseudoAngle(x - centerX, y - centerY) * hashSize) % hashSize;

  let trianglesLen = 0;
  const link = (a, b) => {
    halfedges[a] = b;
    if (b !== -1) halfedges[b] = a;
  };
  const addTriangle = (p0, p1, p2, a, b, c) => {
    const t = trianglesLen;
    triangles[t] = p0;
    triangles[t + 1] = p1;
    triangles[t + 2] = p2;
    link(t, a);
    link(t + 1, b);
    link(t + 2, c);
    trianglesLen += 3;
    return t;
  };

  let hullStart = i0;
  hullNext[i0] = hullPrev[i2] = i1;
  hullNext[i1] = hullPrev[i0] = i2;
  hullNext[i2] = hullPrev[i1] = i0;
  hullTri[i0] = 0;
  hullTri[i1] = 1;
  hullTri[i2] = 2;

  hullHash[hashKey(i0x, i0y)] = i0;
  hullHash[hashKey(i1x, i1y)] = i1;
  hullHash[hashKey(i2x, i2y)] = i2;

  addTriangle(i0, i1, i2, -1, -1, -1);

  let edgeStack = new Uint32Array(2048);
  const legalize = (startEdge) => {
    let a = startEdge;
    let sp = 0;
    while (true) {
      const b = halfedges[a];
      if (b === -1) {
        if (sp > 0) { a = edgeStack[--sp]; continue; }
        break;
      }
      const a0 = a - (a % 3);
      const ar = a0 + ((a + 2) % 3);
      const al = a0 + ((a + 1) % 3);
      const b0 = b - (b % 3);
      const bl = b0 + ((b + 2) % 3);
      const br = b0 + ((b + 1) % 3);

      const p0 = triangles[ar];
      const pr = triangles[a];
      const pl = triangles[al];
      const p1 = triangles[bl];

      const illegal = inCircleCW(
        coords[2 * pr], coords[2 * pr + 1],
        coords[2 * pl], coords[2 * pl + 1],
        coords[2 * p0], coords[2 * p0 + 1],
        coords[2 * p1], coords[2 * p1 + 1]
      );

      if (illegal) {
        triangles[a] = p1;
        triangles[b] = p0;

        const hbl = halfedges[bl];
        const har = halfedges[ar];

        // Explicitly maintain hullTri invariant if a hull halfedge moved during flip
        if (hbl === -1 && hullTri[p1] === bl) {
          hullTri[p1] = a;
        }
        if (har === -1 && hullTri[p0] === ar) {
          hullTri[p0] = b;
        }

        link(a, hbl);
        link(b, har);
        link(ar, bl);

        if (sp >= edgeStack.length) {
          const grown = new Uint32Array(edgeStack.length * 2);
          grown.set(edgeStack);
          edgeStack = grown;
        }
        edgeStack[sp++] = br;
        // Continue checking `a` immediately
      } else {
        if (sp > 0) { a = edgeStack[--sp]; continue; }
        break;
      }
    }
  };

  let xp = NaN, yp = NaN;
  for (let k = 0; k < n; k++) {
    const i = ids[k];
    const x = coords[2 * i];
    const y = coords[2 * i + 1];

    if (k > 0 && Math.abs(x - xp) <= 1e-8 && Math.abs(y - yp) <= 1e-8) continue;
    xp = x;
    yp = y;
    if (i === i0 || i === i1 || i === i2) continue;

    // Find a visible edge on the convex hull via angular hash table
    let start = 0;
    const key = hashKey(x, y);
    for (let j = 0; j < hashSize; j++) {
      start = hullHash[(key + j) % hashSize];
      if (start !== -1 && start !== hullNext[start]) break;
    }
    start = hullPrev[start];
    let e = start;
    let q;
    while (
      (q = hullNext[e]),
      !orient2dCCW(x, y, coords[2 * e], coords[2 * e + 1], coords[2 * q], coords[2 * q + 1])
    ) {
      e = q;
      if (e === start) {
        e = -1;
        break;
      }
    }
    if (e === -1) continue;

    // Walk backward along hull to find first visible edge
    let t = addTriangle(e, i, hullNext[e], -1, -1, hullTri[e]);
    hullTri[i] = t + 1;
    hullTri[e] = t;
    legalize(t + 2);

    // Walk forward through remaining visible hull edges
    let nVert = hullNext[e];
    while (
      (q = hullNext[nVert]),
      orient2dCCW(x, y, coords[2 * nVert], coords[2 * nVert + 1], coords[2 * q], coords[2 * q + 1])
    ) {
      t = addTriangle(nVert, i, q, hullTri[i], -1, hullTri[nVert]);
      hullTri[i] = t + 1;
      hullNext[nVert] = nVert; // mark removed
      legalize(t + 2);
      nVert = q;
    }

    // Walk backward from start edge if needed
    if (e === start) {
      while (
        (q = hullPrev[e]),
        orient2dCCW(x, y, coords[2 * q], coords[2 * q + 1], coords[2 * e], coords[2 * e + 1])
      ) {
        t = addTriangle(q, i, e, -1, hullTri[e], hullTri[q]);
        hullTri[q] = t;
        hullNext[e] = e; // mark removed
        legalize(t + 2);
        e = q;
      }
    }

    hullStart = hullPrev[i] = e;
    hullNext[e] = hullPrev[nVert] = i;
    hullNext[i] = nVert;

    hullHash[hashKey(x, y)] = i;
    hullHash[hashKey(coords[2 * e], coords[2 * e + 1])] = e;
  }

  return triangles.subarray(0, trianglesLen);
}

// Rasterize a 2D Delaunay TIN onto a Float32 DEM grid using exact barycentric plane interpolation
function rasterizeTinToDem(coords, zVals, triangles, width, height) {
  const total = width * height;
  const dem = new Float32Array(total);
  const valid = new Uint8Array(total);
  const triCount = triangles.length / 3;

  for (let t = 0; t < triCount; t++) {
    const i0 = triangles[t * 3];
    const i1 = triangles[t * 3 + 1];
    const i2 = triangles[t * 3 + 2];

    const x0 = coords[2 * i0], y0 = coords[2 * i0 + 1], z0 = zVals[i0];
    const x1 = coords[2 * i1], y1 = coords[2 * i1 + 1], z1 = zVals[i1];
    const x2 = coords[2 * i2], y2 = coords[2 * i2 + 1], z2 = zVals[i2];

    // Signed 2x area (note: triangles are CW so denom = (y1-y2)*(x0-x2) + (x2-x1)*(y0-y2) != 0)
    const denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (Math.abs(denom) < 1e-10) continue;
    const invDenom = 1.0 / denom;

    const minPx = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxPx = Math.min(width - 1, Math.floor(Math.max(x0, x1, x2)));
    const minPy = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxPy = Math.min(height - 1, Math.floor(Math.max(y0, y1, y2)));

    const a0 = (y1 - y2) * invDenom;
    const b0 = (x2 - x1) * invDenom;
    const a1 = (y2 - y0) * invDenom;
    const b1 = (x0 - x2) * invDenom;
    const eps = -1e-5;

    for (let py = minPy; py <= maxPy; py++) {
      const cy = py + 0.5;
      const dy = cy - y2;
      const row = py * width;
      const w0Base = b0 * dy;
      const w1Base = b1 * dy;

      for (let px = minPx; px <= maxPx; px++) {
        const dx = px + 0.5 - x2;
        const w0 = a0 * dx + w0Base;
        if (w0 < eps) continue;
        const w1 = a1 * dx + w1Base;
        if (w1 < eps) continue;
        const w2 = 1.0 - w0 - w1;
        if (w2 < eps) continue;

        const idx = row + px;
        dem[idx] = w0 * z0 + w1 * z1 + w2 * z2;
        valid[idx] = 1;
      }
    }
  }

  // Fill any rare 1-2px border pixels just outside the tile's exact convex hull
  // using fast horizontal + vertical nearest-valid sweep (preserves crisp TIN edges!)
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let last = NaN;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      if (valid[idx]) last = dem[idx];
      else if (!isNaN(last)) { dem[idx] = last; valid[idx] = 2; }
    }
    last = NaN;
    for (let x = width - 1; x >= 0; x--) {
      const idx = row + x;
      if (valid[idx] === 1) last = dem[idx];
      else if (valid[idx] === 0 && !isNaN(last)) { dem[idx] = last; valid[idx] = 2; }
    }
  }
  for (let x = 0; x < width; x++) {
    let last = NaN;
    for (let y = 0; y < height; y++) {
      const idx = y * width + x;
      if (valid[idx]) last = dem[idx];
      else if (!isNaN(last)) { dem[idx] = last; valid[idx] = 2; }
    }
    last = NaN;
    for (let y = height - 1; y >= 0; y--) {
      const idx = y * width + x;
      if (valid[idx]) last = dem[idx];
      else if (!isNaN(last)) { dem[idx] = last; valid[idx] = 2; }
    }
  }

  return dem;
}

// Rasterizes bare-earth ground points into a high-res Float32 DEM using true 2D Delaunay TIN
// (matching SciPy LinearNDInterpolator bare-earth TIN sharpness).
function buildBareEarthDem(groundCells, localBounds, units, demResMode, reportProgress, isMobile = false) {
  const spanX = Math.max(localBounds.maxX - localBounds.minX, 1e-3);
  const spanY = Math.max(localBounds.maxY - localBounds.minY, 1e-3);
  const isUltra = demResMode !== "fast";
  const targetStep = units === "m" ? (isUltra ? 0.16 : 0.32) : (isUltra ? 0.5 : 1.0);
  const maxDim = isUltra ? (isMobile ? 1800 : 2500) : (isMobile ? 1150 : 1300);

  let width = Math.max(64, Math.min(maxDim, Math.round(spanX / targetStep)));
  let height = Math.max(64, Math.min(maxDim, Math.round(spanY / targetStep)));
  const cellSize = Math.max(spanX / width, spanY / height);
  width = Math.max(64, Math.min(maxDim, Math.round(spanX / cellSize)));
  height = Math.max(64, Math.min(maxDim, Math.round(spanY / cellSize)));

  const total = width * height;
  // Collapse sub-pixel duplicates while preserving EXACT floating-point sub-pixel centroids (fx, fy, z)
  const sumFx = new Float32Array(total);
  const sumFy = new Float32Array(total);
  const sumZ = new Float32Array(total);
  const cnt = new Uint16Array(total);

  const invX = width / spanX;
  const invY = height / spanY;
  const minX = localBounds.minX;
  const minY = localBounds.minY;

  let occupied = 0;
  for (let c = 0; c < groundCells.length; c++) {
    const cell = groundCells[c];
    const f32 = cell.f32;
    const n = cell.count;
    for (let i = 0; i < n; i++) {
      const f = i * 4;
      const fx = (f32[f] - minX) * invX;
      const fy = (f32[f + 1] - minY) * invY;
      let gx = fx | 0;
      let gy = fy | 0;
      if (gx < 0) gx = 0; else if (gx >= width) gx = width - 1;
      if (gy < 0) gy = 0; else if (gy >= height) gy = height - 1;
      const idx = gy * width + gx;
      if (cnt[idx] === 0) occupied++;
      if (cnt[idx] < 65535) {
        sumFx[idx] += fx - gx;
        sumFy[idx] += fy - gy;
        sumZ[idx] += f32[f + 2];
        cnt[idx]++;
      }
    }
  }

  if (occupied === 0) return null;

  // Build exact sub-pixel vertex arrays for Delaunay TIN (device-aware vertex cap for safety)
  const maxVerts = isMobile ? (isUltra ? 1_200_000 : 750_000) : 2_400_000;
  const keepRatio = occupied > maxVerts ? maxVerts / occupied : 1.0;
  const estVerts = Math.min(occupied, maxVerts);
  const coords = new Float64Array(estVerts * 2);
  const zVals = new Float32Array(estVerts);
  let vCount = 0;
  let accum = 0;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      const k = cnt[idx];
      if (k === 0) continue;
      if (keepRatio < 1.0) {
        accum += keepRatio;
        if (accum < 1.0) continue;
        accum -= 1.0;
      }
      if (vCount >= estVerts) break;
      const invK = 1.0 / k;
      coords[2 * vCount] = x + sumFx[idx] * invK;
      coords[2 * vCount + 1] = y + sumFy[idx] * invK;
      zVals[vCount] = sumZ[idx] * invK;
      vCount++;
    }
    if (vCount >= estVerts) break;
  }

  if (reportProgress) {
    reportProgress(0.93, `Triangulating ${(vCount / 1e6).toFixed(2)}M bare-earth TIN vertices…`);
  }

  const triangles = delaunayTriangulate(coords, vCount);
  let demArr = null;

  if (triangles && triangles.length >= 3) {
    if (reportProgress) {
      reportProgress(0.96, `Rasterizing ${width}×${height} TIN DEM (${(triangles.length / 3e6).toFixed(2)}M tris)…`);
    }
    demArr = rasterizeTinToDem(coords, zVals, triangles, width, height);
  } else {
    // Degenerate fallback: populate directly from cell averages
    demArr = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      demArr[i] = cnt[i] > 0 ? sumZ[i] / cnt[i] : 0;
    }
  }

  return {
    width,
    height,
    cellSizeX: spanX / width,
    cellSizeY: spanY / height,
    bounds: {
      minX: localBounds.minX,
      maxX: localBounds.maxX,
      minY: localBounds.minY,
      maxY: localBounds.maxY,
    },
    buffer: demArr.buffer,
  };
}

self.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type === "peekHeader") {
    try {
      const hdrBuf = await readSlice(msg.source, 0, Math.min(375, msg.source.size || 375));
      const hdr = parseHeader(hdrBuf);
      self.postMessage({ type: "headerPeek", id: msg.id, header: hdr });
    } catch (err) {
      self.postMessage({ type: "error", id: msg.id, error: err.message || String(err) });
    }
    return;
  }

  if (msg.type === "loadUsgsEpt") {
    await handleLoadUsgsEpt(msg);
    return;
  }

  if (msg.type !== "loadTile") return;

  const { id, source, worldOrigin, importMode = "bare_earth_plus_canopy", demResMode = "ultra", skipDemBuild = false, isMobile = false } = msg;

  try {
    const t0 = performance.now();
    const hdrBuf = await readSlice(source, 0, Math.min(375, source.size || 375));
    const hdr = parseHeader(hdrBuf);

    let crsInfo = { crsName: "", units: "units" };
    if (hdr.numVlrs > 0 && hdr.offsetToPoints > hdr.headerSize) {
      const vlrBytes = Math.min(hdr.offsetToPoints - hdr.headerSize, 65536);
      const vlrBuf = await readSlice(source, hdr.headerSize, hdr.headerSize + vlrBytes);
      crsInfo = parseCrsFromVlrs(vlrBuf, hdr.numVlrs);
    }

    const origin = worldOrigin || {
      x: (hdr.minX + hdr.maxX) * 0.5,
      y: (hdr.minY + hdr.maxY) * 0.5,
      z: hdr.minZ,
    };

    const spanX = Math.max(hdr.maxX - hdr.minX, 1e-6);
    const spanY = Math.max(hdr.maxY - hdr.minY, 1e-6);
    const invSpanX = GRID / spanX;
    const invSpanY = GRID / spanY;

    const estPerCell = Math.max(2048, Math.ceil((hdr.numPoints * 0.6) / NUM_CELLS));
    let groundCells = Array.from({ length: NUM_CELLS }, () => new PointCellBuffer(estPerCell));
    let canopyCells =
      importMode === "bare_earth_only"
        ? null
        : Array.from({ length: NUM_CELLS }, () => new PointCellBuffer(4096));

    // Decide canopy sampling stride for smart mode (lower cap on mobile to stay well within RAM)
    const canopyCap = isMobile ? 250_000 : CANOPY_CAP_SMART;
    let canopyStep = 1;
    if (importMode === "bare_earth_plus_canopy" && hdr.numPoints > canopyCap) {
      canopyStep = Math.max(1, Math.floor((hdr.numPoints * 0.5) / canopyCap));
    }

    const pLen = hdr.pointLen;
    const isFmt6Plus = hdr.pdrf >= 6;
    const pointsPerChunk = Math.max(1, Math.floor(CHUNK_BYTES / pLen));
    const totalPoints = hdr.numPoints;

    let readPoints = 0;
    let groundCount = 0;
    let canopyKeptCount = 0;
    let canopyTotalCount = 0;
    let noiseCount = 0;

    // Intensity reservoir for automatic 2%-98% contrast stretch
    const intSampleMax = 40000;
    const intSamples = new Uint16Array(intSampleMax);
    let intSampleCount = 0;
    const intSampleStride = Math.max(1, Math.floor(totalPoints / intSampleMax));

    let groundMinZ = Infinity;
    let groundMaxZ = -Infinity;
    let allMinZ = Infinity;
    let allMaxZ = -Infinity;

    // Keep raw unclassified buffer only if needed (first chunk detects whether Class 2 exists!)
    let hasPreclassifiedGround = false;
    let checkedPreclass = false;

    const sx = hdr.scaleX, sy = hdr.scaleY, sz = hdr.scaleZ;
    const ox = hdr.offsetX, oy = hdr.offsetY, oz = hdr.offsetZ;
    const wox = origin.x, woy = origin.y, woz = origin.z;
    const hMinX = hdr.minX, hMinY = hdr.minY;

    const ingestPointRecord = (dv, bytes, off, gIdx) => {
      let cls, withheld, retInfo;
      if (isFmt6Plus) {
        cls = bytes[off + 16];
        withheld = (bytes[off + 15] & 0x04) !== 0;
        retInfo = bytes[off + 14];
      } else {
        const cb = bytes[off + 15];
        cls = cb & 0x1f;
        withheld = (cb & 0x80) !== 0;
        const rb = bytes[off + 14];
        retInfo = (rb & 0x07) | (((rb >> 3) & 0x07) << 4);
      }

      if (withheld || cls === 7 || cls === 18) {
        noiseCount++;
        return;
      }

      const isGround = cls === 2;
      if (!isGround) {
        canopyTotalCount++;
        if (!canopyCells || (canopyStep > 1 && canopyTotalCount % canopyStep !== 0)) {
          return;
        }
      }

      const wx = dv.getInt32(off, true) * sx + ox;
      const wy = dv.getInt32(off + 4, true) * sy + oy;
      const wz = dv.getInt32(off + 8, true) * sz + oz;
      const intensity = dv.getUint16(off + 12, true);

      const lx = wx - wox;
      const ly = wy - woy;
      const lz = wz - woz;

      let gx = ((wx - hMinX) * invSpanX) | 0;
      let gy = ((wy - hMinY) * invSpanY) | 0;
      if (gx < 0) gx = 0; else if (gx >= GRID) gx = GRID - 1;
      if (gy < 0) gy = 0; else if (gy >= GRID) gy = GRID - 1;
      const cellIdx = gy * GRID + gx;

      if (isGround) {
        groundCells[cellIdx].push(lx, ly, lz, intensity, cls, retInfo);
        groundCount++;
        if (lz < groundMinZ) groundMinZ = lz;
        if (lz > groundMaxZ) groundMaxZ = lz;
      } else {
        canopyCells[cellIdx].push(lx, ly, lz, intensity, cls, retInfo);
        canopyKeptCount++;
      }

      if (lz < allMinZ) allMinZ = lz;
      if (lz > allMaxZ) allMaxZ = lz;

      if (intSampleCount < intSampleMax && gIdx % intSampleStride === 0) {
        intSamples[intSampleCount++] = intensity;
      }
    };

    if (hdr.isCompressed) {
      self.postMessage({
        type: "progress",
        id,
        fraction: 0.05,
        status: "Loading laz-perf WASM & reading compressed .laz…",
      });
      const [lp, rawBytes] = await Promise.all([getLazPerf(), readAllBytes(source)]);
      const dataPtr = lp._malloc(rawBytes.length);
      const ptPtr = lp._malloc(Math.max(pLen, 128));
      const laszip = new lp.LASZip();
      try {
        lp.HEAPU8.set(rawBytes, dataPtr);
        laszip.open(dataPtr, rawBytes.length);
        const lzCount = laszip.getCount();
        const lzPointLen = laszip.getPointLength();
        const countToRead = lzCount > 0 ? lzCount : totalPoints;

        // First quick pass up to 4096 pts to detect Class 2 presence
        let seenGround = false;
        const probeMax = Math.min(countToRead, 4096);
        const probeBuf = new Uint8Array(probeMax * lzPointLen);
        for (let i = 0; i < probeMax; i++) {
          laszip.getPoint(ptPtr);
          const rec = lp.HEAPU8.subarray(ptPtr, ptPtr + lzPointLen);
          probeBuf.set(rec, i * lzPointLen);
          const c = isFmt6Plus ? rec[16] : rec[15] & 0x1f;
          if (c === 2) seenGround = true;
        }
        hasPreclassifiedGround = seenGround;
        checkedPreclass = true;
        if (!hasPreclassifiedGround && !canopyCells) {
          canopyCells = Array.from({ length: NUM_CELLS }, () => new PointCellBuffer(estPerCell));
          canopyStep = 1;
        } else if (!hasPreclassifiedGround) {
          canopyStep = 1;
        }

        const probeDv = new DataView(probeBuf.buffer);
        for (let i = 0; i < probeMax; i++) {
          ingestPointRecord(probeDv, probeBuf, i * lzPointLen, i);
        }
        readPoints = probeMax;

        const progressStep = 65536;
        for (let i = probeMax; i < countToRead; i++) {
          laszip.getPoint(ptPtr);
          const heapDv = new DataView(lp.HEAPU8.buffer, ptPtr, lzPointLen);
          const heapBytes = lp.HEAPU8.subarray(ptPtr, ptPtr + lzPointLen);
          ingestPointRecord(heapDv, heapBytes, 0, i);
          if ((i & (progressStep - 1)) === 0) {
            self.postMessage({
              type: "progress",
              id,
              fraction: Math.min(0.92, i / countToRead),
              status: `Decompressing LAZ ${(i / 1e6).toFixed(2)}M / ${(countToRead / 1e6).toFixed(2)}M pts…`,
            });
          }
        }
        readPoints = countToRead;
      } finally {
        laszip.delete();
        lp._free(dataPtr);
        lp._free(ptPtr);
      }
    } else {
      while (readPoints < totalPoints) {
        const batchPts = Math.min(pointsPerChunk, totalPoints - readPoints);
        const byteStart = hdr.offsetToPoints + readPoints * pLen;
        const byteEnd = byteStart + batchPts * pLen;

        const chunkBuf = await readSlice(source, byteStart, byteEnd);
        const dv = new DataView(chunkBuf);
        const bytes = new Uint8Array(chunkBuf);
        const actualPts = Math.floor(chunkBuf.byteLength / pLen);

        if (!checkedPreclass) {
          checkedPreclass = true;
          // Peek across first batch to see if Class 2 exists
          for (let i = 0; i < actualPts; i += 4) {
            const off = i * pLen;
            const c = isFmt6Plus ? bytes[off + 16] : bytes[off + 15] & 0x1f;
            if (c === 2) {
              hasPreclassifiedGround = true;
              break;
            }
          }
          // If NO preclassified ground exists, make sure we collect points into canopyCells for fallback filter
          if (!hasPreclassifiedGround && !canopyCells) {
            canopyCells = Array.from({ length: NUM_CELLS }, () => new PointCellBuffer(estPerCell));
            canopyStep = 1;
          } else if (!hasPreclassifiedGround) {
            canopyStep = 1;
          }
        }

        for (let i = 0; i < actualPts; i++) {
          ingestPointRecord(dv, bytes, i * pLen, readPoints + i);
        }

        readPoints += actualPts;
        self.postMessage({
          type: "progress",
          id,
          fraction: Math.min(0.92, readPoints / totalPoints),
          status: `Streaming ${(readPoints / 1e6).toFixed(2)}M / ${(totalPoints / 1e6).toFixed(2)}M pts…`,
        });
      }
    }

    let autoClassified = false;
    if (groundCount === 0 && canopyCells && canopyKeptCount > 0) {
      self.postMessage({
        type: "progress",
        id,
        fraction: 0.94,
        status: "Unclassified file detected — running bare-earth ground filter…",
      });
      const localBounds = {
        minX: hdr.minX - origin.x,
        maxX: hdr.maxX - origin.x,
        minY: hdr.minY - origin.y,
        maxY: hdr.maxY - origin.y,
      };
      const res = classifyUnclassifiedCells(canopyCells, localBounds, crsInfo.units);
      groundCells = res.groundCells;
      canopyCells = importMode === "bare_earth_only" ? null : res.canopyCells;
      groundCount = res.gCount;
      canopyKeptCount = canopyCells ? res.cCount : 0;
      autoClassified = true;

      groundMinZ = Infinity;
      groundMaxZ = -Infinity;
      for (const cell of groundCells) {
        if (cell.count > 0) {
          if (cell.minZ < groundMinZ) groundMinZ = cell.minZ;
          if (cell.maxZ > groundMaxZ) groundMaxZ = cell.maxZ;
        }
      }
    }

    let dem = null;
    if (!skipDemBuild) {
      self.postMessage({
        type: "progress",
        id,
        fraction: 0.92,
        status: "Generating bare-earth Hillshade DEM…",
      });

      const tileLocalBounds = {
        minX: hdr.minX - origin.x,
        maxX: hdr.maxX - origin.x,
        minY: hdr.minY - origin.y,
        maxY: hdr.maxY - origin.y,
      };
      dem = buildBareEarthDem(groundCells, tileLocalBounds, crsInfo.units, demResMode, (fraction, status) => {
        self.postMessage({ type: "progress", id, fraction, status });
      }, isMobile);
    } else {
      self.postMessage({
        type: "progress",
        id,
        fraction: 0.96,
        status: "Using cached TIN DEM — finalizing LOD…",
      });
    }

    // Compute robust 2% - 98% bare-earth elevation range from DEM for crisp color contrast
    let zP2 = isFinite(groundMinZ) ? groundMinZ : hdr.minZ - origin.z;
    let zP98 = isFinite(groundMaxZ) ? groundMaxZ : hdr.maxZ - origin.z;
    if (dem && dem.buffer) {
      const dArr = new Float32Array(dem.buffer);
      const step = Math.max(1, Math.floor(dArr.length / 20000));
      const samp = new Float32Array(Math.ceil(dArr.length / step));
      let k = 0;
      for (let i = 0; i < dArr.length; i += step) {
        samp[k++] = dArr[i];
      }
      const sSub = samp.subarray(0, k).sort();
      if (k > 20) {
        zP2 = sSub[Math.floor(k * 0.02)];
        zP98 = sSub[Math.floor(k * 0.98)];
        if (zP98 <= zP2 + 0.1) {
          zP2 = sSub[0];
          zP98 = Math.max(sSub[k - 1], zP2 + 1.0);
        }
      }
    }

    self.postMessage({
      type: "progress",
      id,
      fraction: 0.97,
      status: "Building progressive LOD sub-tiles…",
    });

    // Compute robust 2% - 98% intensity range
    let intP2 = 0;
    let intP98 = 65535;
    if (intSampleCount > 10) {
      const sorted = intSamples.subarray(0, intSampleCount).sort();
      intP2 = sorted[Math.floor(intSampleCount * 0.02)];
      intP98 = sorted[Math.floor(intSampleCount * 0.98)];
      if (intP98 <= intP2) intP98 = intP2 + 1;
    }

    const transferables = [];
    if (dem && dem.buffer) {
      transferables.push(dem.buffer);
    }
    const groundSubtiles = [];
    const canopySubtiles = [];

    for (let c = 0; c < NUM_CELLS; c++) {
      const gChunk = groundCells[c].finalizeAndShuffle(0x1337 + c * 997);
      if (gChunk) {
        groundSubtiles.push(gChunk);
        transferables.push(gChunk.buffer);
      }
      if (canopyCells) {
        const cChunk = canopyCells[c].finalizeAndShuffle(0x7331 + c * 997);
        if (cChunk) {
          canopySubtiles.push(cChunk);
          transferables.push(cChunk.buffer);
        }
      }
    }

    const elapsedMs = Math.round(performance.now() - t0);

    self.postMessage(
      {
        type: "tileReady",
        id,
        name: source.name,
        origin,
        header: {
          version: hdr.version,
          pdrf: hdr.pdrf,
          numPoints: hdr.numPoints,
          crsName: crsInfo.crsName,
          crsWkt: crsInfo.crsWkt || "",
          units: crsInfo.units,
          worldBounds: {
            minX: hdr.minX,
            maxX: hdr.maxX,
            minY: hdr.minY,
            maxY: hdr.maxY,
            minZ: hdr.minZ,
            maxZ: hdr.maxZ,
          },
          localBounds: {
            minX: hdr.minX - origin.x,
            maxX: hdr.maxX - origin.x,
            minY: hdr.minY - origin.y,
            maxY: hdr.maxY - origin.y,
            minZ: isFinite(groundMinZ) ? groundMinZ : hdr.minZ - origin.z,
            maxZ: isFinite(groundMaxZ) ? groundMaxZ : hdr.maxZ - origin.z,
            allMinZ: isFinite(allMinZ) ? allMinZ : hdr.minZ - origin.z,
            allMaxZ: isFinite(allMaxZ) ? allMaxZ : hdr.maxZ - origin.z,
          },
        },
        stats: {
          totalPoints: hdr.numPoints,
          groundCount,
          canopyTotalCount,
          canopyKeptCount,
          noiseCount,
          autoClassified,
          intP2,
          intP98,
          zP2,
          zP98,
          elapsedMs,
        },
        groundSubtiles,
        canopySubtiles,
        dem,
      },
      transferables
    );
  } catch (err) {
    self.postMessage({
      type: "error",
      id,
      error: err.message || String(err),
    });
  }
};

// ---- High-Resolution USGS 3DEP EPT Point-Cloud Streamer (Parallel LAZ Fetch + WASM Decode + Delaunay TIN) ----
async function handleLoadUsgsEpt(msg) {
  const {
    id,
    baseUrl,
    ept,
    nodes,
    lat,
    lon,
    boxFeet,
    mercatorCenter,
    queryBoundsMerc,
    workunit,
    ql,
    estSpacingFt,
    importMode = "bare_earth_plus_canopy",
    demResMode = "ultra",
    isMobile = false,
  } = msg;

  try {
    const t0 = performance.now();
    if (!nodes || nodes.length === 0) {
      throw new Error("No EPT LiDAR nodes intersect this area.");
    }

    self.postMessage({
      type: "progress",
      id,
      fraction: 0.04,
      status: `Initializing laz-perf WASM for ${workunit} (${nodes.length} EPT nodes)…`,
    });

    const lp = await getLazPerf();

    // Detect vertical unit from EPT WKT (USGS 3DEP EPT is almost always EPSG:3857 meters + NAVD88 meters)
    const srsWkt = (ept && ept.srs && ept.srs.wkt) || "";
    const vertMatch = srsWkt.match(/VERT_CS\[[\s\S]*?UNIT\["([^"]+)"/i);
    const zToFeet = vertMatch && /foot|feet|ftUS/i.test(vertMatch[1]) ? 1.0 : M_TO_FT;

    const cosLat = Math.max(0.15, Math.cos(lat * DEG2RAD));
    const centerMx = mercatorCenter.mx;
    const centerMy = mercatorCenter.my;
    const qMinX = queryBoundsMerc.minX;
    const qMaxX = queryBoundsMerc.maxX;
    const qMinY = queryBoundsMerc.minY;
    const qMaxY = queryBoundsMerc.maxY;

    const halfFt = boxFeet * 0.5;
    const spanFt = Math.max(boxFeet, 1e-6);
    const invSpanX = GRID / spanFt;
    const invSpanY = GRID / spanFt;

    let groundCells = Array.from({ length: NUM_CELLS }, () => new PointCellBuffer(8192));
    let canopyCells =
      importMode === "bare_earth_only"
        ? null
        : Array.from({ length: NUM_CELLS }, () => new PointCellBuffer(4096));

    const canopyStep = importMode === "bare_earth_plus_canopy" ? (isMobile ? 4 : 2) : 1;

    let totalInBox = 0;
    let groundCount = 0;
    let canopyTotalCount = 0;
    let canopyKeptCount = 0;
    let noiseCount = 0;
    let groundMinZ = Infinity;
    let groundMaxZ = -Infinity;
    let allMinZ = Infinity;
    let allMaxZ = -Infinity;

    const intSampleMax = 40000;
    const intSamples = new Uint16Array(intSampleMax);
    let intSampleCount = 0;

    // Fetch & decode EPT .laz nodes with device-appropriate concurrent downloads
    const CONCURRENCY = isMobile ? 6 : 10;
    let nextIdx = 0;
    let completed = 0;
    let failedNodes = 0;

    const decodeLazNode = (rawBytes) => {
      if (!rawBytes || rawBytes.byteLength < 227) return;
      const hdr = parseHeader(rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + Math.min(375, rawBytes.byteLength)));
      const sx = hdr.scaleX, sy = hdr.scaleY, sz = hdr.scaleZ;
      const ox = hdr.offsetX, oy = hdr.offsetY, oz = hdr.offsetZ;
      const isFmt6Plus = hdr.pdrf >= 6;
      const pLen = hdr.pointLen;

      const dataPtr = lp._malloc(rawBytes.byteLength);
      const ptPtr = lp._malloc(Math.max(pLen, 128));
      const laszip = new lp.LASZip();
      try {
        lp.HEAPU8.set(rawBytes, dataPtr);
        laszip.open(dataPtr, rawBytes.byteLength);
        const count = laszip.getCount();
        const recLen = laszip.getPointLength();

        for (let i = 0; i < count; i++) {
          laszip.getPoint(ptPtr);
          const heapDv = new DataView(lp.HEAPU8.buffer, ptPtr, recLen);
          const wxMerc = heapDv.getInt32(0, true) * sx + ox;
          if (wxMerc < qMinX || wxMerc > qMaxX) continue;
          const wyMerc = heapDv.getInt32(4, true) * sy + oy;
          if (wyMerc < qMinY || wyMerc > qMaxY) continue;

          const heapBytes = lp.HEAPU8.subarray(ptPtr, ptPtr + recLen);
          let cls, withheld, retInfo;
          if (isFmt6Plus) {
            cls = heapBytes[16];
            withheld = (heapBytes[15] & 0x04) !== 0;
            retInfo = heapBytes[14];
          } else {
            const cb = heapBytes[15];
            cls = cb & 0x1f;
            withheld = (cb & 0x80) !== 0;
            const rb = heapBytes[14];
            retInfo = (rb & 0x07) | (((rb >> 3) & 0x07) << 4);
          }

          if (withheld || cls === 7 || cls === 18) {
            noiseCount++;
            continue;
          }

          const wzFt = (heapDv.getInt32(8, true) * sz + oz) * zToFeet;
          if (!Number.isFinite(wzFt) || wzFt < -500 || wzFt > 25000) {
            noiseCount++;
            continue;
          }

          totalInBox++;
          const isGround = cls === 2;
          if (!isGround) {
            canopyTotalCount++;
            if (!canopyCells || (canopyStep > 1 && canopyTotalCount % canopyStep !== 0)) {
              continue;
            }
          }

          const intensity = heapDv.getUint16(12, true);
          const lx = (wxMerc - centerMx) * cosLat * M_TO_FT;
          const ly = (wyMerc - centerMy) * cosLat * M_TO_FT;

          let gx = ((lx + halfFt) * invSpanX) | 0;
          let gy = ((ly + halfFt) * invSpanY) | 0;
          if (gx < 0) gx = 0; else if (gx >= GRID) gx = GRID - 1;
          if (gy < 0) gy = 0; else if (gy >= GRID) gy = GRID - 1;
          const cellIdx = gy * GRID + gx;

          if (isGround) {
            groundCells[cellIdx].push(lx, ly, wzFt, intensity, cls, retInfo);
            groundCount++;
            if (wzFt < groundMinZ) groundMinZ = wzFt;
            if (wzFt > groundMaxZ) groundMaxZ = wzFt;
          } else {
            canopyCells[cellIdx].push(lx, ly, wzFt, intensity, cls, retInfo);
            canopyKeptCount++;
          }

          if (wzFt < allMinZ) allMinZ = wzFt;
          if (wzFt > allMaxZ) allMaxZ = wzFt;

          if (intSampleCount < intSampleMax && (totalInBox & 15) === 0) {
            intSamples[intSampleCount++] = intensity;
          }
        }
      } finally {
        laszip.delete();
        lp._free(dataPtr);
        lp._free(ptPtr);
      }
    };

    const runPoolWorker = async () => {
      while (true) {
        const idx = nextIdx++;
        if (idx >= nodes.length) break;
        const node = nodes[idx];
        try {
          const resp = await fetch(`${baseUrl}/ept-data/${node.key}.laz`);
          if (resp.ok) {
            const ab = await resp.arrayBuffer();
            decodeLazNode(new Uint8Array(ab));
          } else {
            failedNodes++;
          }
        } catch {
          failedNodes++;
        }
        completed++;
        if (completed === nodes.length || completed % 4 === 0) {
          self.postMessage({
            type: "progress",
            id,
            fraction: 0.06 + (completed / nodes.length) * 0.78,
            status: `Streaming ${ql || "3DEP"} EPT ${completed}/${nodes.length} nodes (${(groundCount / 1e6).toFixed(2)}M bare-earth pts)…`,
          });
        }
      }
    };

    const workers = [];
    for (let w = 0; w < Math.min(CONCURRENCY, nodes.length); w++) {
      workers.push(runPoolWorker());
    }
    await Promise.all(workers);

    if (groundCount === 0 && canopyKeptCount === 0) {
      throw new Error(`No LiDAR points found in ${workunit} for this footprint (${failedNodes} failed nodes).`);
    }

    // Shift raw elevations to local Z relative to true ground minimum elevation (preserves Float32 precision!)
    const originZ = Number.isFinite(groundMinZ) ? groundMinZ : allMinZ;
    const shiftCellZ = (cells) => {
      if (!cells) return;
      for (const cell of cells) {
        for (let i = 0; i < cell.count; i++) {
          cell.f32[i * 4 + 2] -= originZ;
        }
        if (cell.count > 0) {
          cell.minZ -= originZ;
          cell.maxZ -= originZ;
        }
      }
    };
    shiftCellZ(groundCells);
    shiftCellZ(canopyCells);

    if (Number.isFinite(groundMinZ)) {
      groundMinZ -= originZ;
      groundMaxZ -= originZ;
    }
    allMinZ -= originZ;
    allMaxZ -= originZ;

    // Fallback bare-earth classifier if legacy EPT had no Class 2 ground points
    let autoClassified = false;
    const tileLocalBounds = {
      minX: -halfFt,
      maxX: halfFt,
      minY: -halfFt,
      maxY: halfFt,
    };

    if (groundCount === 0 && canopyCells && canopyKeptCount > 0) {
      self.postMessage({
        type: "progress",
        id,
        fraction: 0.86,
        status: "Unclassified EPT detected — running bare-earth ground filter…",
      });
      const res = classifyUnclassifiedCells(canopyCells, tileLocalBounds, "ft");
      groundCells = res.groundCells;
      canopyCells = importMode === "bare_earth_only" ? null : res.canopyCells;
      groundCount = res.gCount;
      canopyKeptCount = canopyCells ? res.cCount : 0;
      autoClassified = true;
      groundMinZ = Infinity;
      groundMaxZ = -Infinity;
      for (const cell of groundCells) {
        if (cell.count > 0) {
          if (cell.minZ < groundMinZ) groundMinZ = cell.minZ;
          if (cell.maxZ > groundMaxZ) groundMaxZ = cell.maxZ;
        }
      }
    }

    self.postMessage({
      type: "progress",
      id,
      fraction: 0.88,
      status: "Building bare-earth Delaunay TIN DEM…",
    });

    const dem = buildBareEarthDem(groundCells, tileLocalBounds, "ft", demResMode, (fraction, status) => {
      self.postMessage({ type: "progress", id, fraction, status });
    }, isMobile);

    // Robust 2%-98% elevation range
    let zP2 = Number.isFinite(groundMinZ) ? groundMinZ : 0;
    let zP98 = Number.isFinite(groundMaxZ) ? groundMaxZ : Math.max(1, allMaxZ);
    if (dem && dem.buffer) {
      const dArr = new Float32Array(dem.buffer);
      const step = Math.max(1, Math.floor(dArr.length / 20000));
      const samp = new Float32Array(Math.ceil(dArr.length / step));
      let k = 0;
      for (let i = 0; i < dArr.length; i += step) samp[k++] = dArr[i];
      const sSub = samp.subarray(0, k).sort();
      if (k > 20) {
        zP2 = sSub[Math.floor(k * 0.02)];
        zP98 = sSub[Math.floor(k * 0.98)];
        if (zP98 <= zP2 + 0.1) {
          zP2 = sSub[0];
          zP98 = Math.max(sSub[k - 1], zP2 + 1.0);
        }
      }
    }

    let intP2 = 0;
    let intP98 = 65535;
    if (intSampleCount > 10) {
      const sorted = intSamples.subarray(0, intSampleCount).sort();
      intP2 = sorted[Math.floor(intSampleCount * 0.02)];
      intP98 = sorted[Math.floor(intSampleCount * 0.98)];
      if (intP98 <= intP2) intP98 = intP2 + 1;
    }

    const transferables = [];
    if (dem && dem.buffer) transferables.push(dem.buffer);

    const groundSubtiles = [];
    const canopySubtiles = [];
    for (let c = 0; c < NUM_CELLS; c++) {
      const gChunk = groundCells[c].finalizeAndShuffle(0x1337 + c * 997);
      if (gChunk) {
        groundSubtiles.push(gChunk);
        transferables.push(gChunk.buffer);
      }
      if (canopyCells) {
        const cChunk = canopyCells[c].finalizeAndShuffle(0x7331 + c * 997);
        if (cChunk) {
          canopySubtiles.push(cChunk);
          transferables.push(cChunk.buffer);
        }
      }
    }

    const elapsedMs = Math.round(performance.now() - t0);
    const tileName = `USGS EPT ${ql || "LiDAR"} (${lat.toFixed(4)}, ${lon.toFixed(4)})`;

    self.postMessage(
      {
        type: "tileReady",
        id,
        name: tileName,
        origin: { x: 0, y: 0, z: originZ },
        mercatorCenter,
        header: {
          version: "EPT-LAZ",
          pdrf: 6,
          numPoints: totalInBox,
          crsName: `USGS 3DEP EPT · ${workunit} (${ql || "LiDAR"}, ~${(estSpacingFt || 1.5).toFixed(1)} ft)`,
          crsWkt: "",
          units: "ft",
          worldBounds: {
            minX: -halfFt,
            maxX: halfFt,
            minY: -halfFt,
            maxY: halfFt,
            minZ: originZ,
            maxZ: originZ + (Number.isFinite(groundMaxZ) ? groundMaxZ : allMaxZ),
          },
          localBounds: {
            minX: -halfFt,
            maxX: halfFt,
            minY: -halfFt,
            maxY: halfFt,
            minZ: Number.isFinite(groundMinZ) ? groundMinZ : 0,
            maxZ: Number.isFinite(groundMaxZ) ? groundMaxZ : Math.max(1, allMaxZ),
            allMinZ: Number.isFinite(allMinZ) ? allMinZ : 0,
            allMaxZ: Number.isFinite(allMaxZ) ? allMaxZ : 1,
          },
        },
        stats: {
          totalPoints: totalInBox,
          groundCount,
          canopyTotalCount,
          canopyKeptCount,
          noiseCount,
          autoClassified,
          intP2,
          intP98,
          zP2,
          zP98,
          elapsedMs,
          fromUsgs: true,
          fromUsgsEpt: true,
          eptWorkunit: workunit,
          eptQl: ql || "LiDAR",
          estSpacingFt,
        },
        groundSubtiles,
        canopySubtiles,
        dem,
      },
      transferables
    );
  } catch (err) {
    self.postMessage({
      type: "error",
      id,
      error: err.message || String(err),
    });
  }
}
