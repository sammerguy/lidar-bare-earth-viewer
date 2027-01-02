// WebGL2 2D Bare-Earth Hillshade, Multi-Directional Hillshade, Inverted Slope,
// Local Relief Model (LRM), Contour Overlay, and Native 1:1 PNG + PGW Exporter.

const QUAD_VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const HILLSHADE_FS = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uDemTex;
uniform vec2 uDemSize;
uniform vec2 uCanvasSize;
uniform vec2 uPan;      // center in normalized DEM coords [0..1]
uniform float uZoom;    // screen pixels per DEM texel
uniform float uCellSize;
uniform float uZFactor;
uniform float uAzimuthRad;
uniform float uAltitudeRad;
uniform float uSmooth;
uniform float uContrast;
uniform float uLrmRadius;
uniform int uMode;      // 0 Hillshade, 1 Multi-Dir, 2 Inv Slope, 3 HS+Slope, 4 LRM, 5 Elev+HS
uniform int uContours;
uniform float uContourInterval;
uniform float uMinZ;
uniform float uMaxZ;
uniform float uWorldOriginZ;
uniform int uExportPass; // 1 = direct 1:1 full-mosaic render (no pan/zoom, Y-flipped for PNG)

out vec4 fragColor;

const float NODATA = -1e8;

float fetchRaw(ivec2 p) {
  ivec2 c = clamp(p, ivec2(0), ivec2(uDemSize) - ivec2(1));
  return texelFetch(uDemTex, c, 0).r;
}

// Manual bilinear sample of R32F texture (works on 100% of WebGL2 GPUs without OES_texture_float_linear)
float sampleBilinear(vec2 texCoord) {
  vec2 p = texCoord - 0.5;
  ivec2 i0 = ivec2(floor(p));
  vec2 f = fract(p);
  float z00 = fetchRaw(i0);
  float z10 = fetchRaw(i0 + ivec2(1, 0));
  float z01 = fetchRaw(i0 + ivec2(0, 1));
  float z11 = fetchRaw(i0 + ivec2(1, 1));

  // If any corner is NODATA, fall back to nearest valid
  if (z00 < NODATA || z10 < NODATA || z01 < NODATA || z11 < NODATA) {
    float c = fetchRaw(ivec2(floor(texCoord)));
    return c;
  }
  float a = mix(z00, z10, f.x);
  float b = mix(z01, z11, f.x);
  return mix(a, b, f.y);
}

float sampleElev(vec2 tc, float fallback) {
  if (tc.x < 0.0 || tc.y < 0.0 || tc.x > uDemSize.x || tc.y > uDemSize.y) {
    return fallback;
  }
  float z = sampleBilinear(tc);
  if (z < NODATA) return fallback;
  if (uSmooth <= 0.01) return z;

  // Optional subtle 3x3 Gaussian denoise for silky cartographic shading
  float zL = sampleBilinear(tc + vec2(-1.0, 0.0));
  float zR = sampleBilinear(tc + vec2( 1.0, 0.0));
  float zD = sampleBilinear(tc + vec2( 0.0,-1.0));
  float zU = sampleBilinear(tc + vec2( 0.0, 1.0));
  if (zL < NODATA) zL = z;
  if (zR < NODATA) zR = z;
  if (zD < NODATA) zD = z;
  if (zU < NODATA) zU = z;
  float blurred = (4.0 * z + zL + zR + zD + zU) * 0.125;
  return mix(z, blurred, uSmooth);
}

vec3 rampTerrain(float t) {
  // High-contrast vivid topographic relief palette
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.14, 0.42, 0.62);
  vec3 c1 = vec3(0.18, 0.68, 0.46);
  vec3 c2 = vec3(0.76, 0.85, 0.34);
  vec3 c3 = vec3(0.92, 0.62, 0.24);
  vec3 c4 = vec3(0.78, 0.36, 0.26);
  vec3 c5 = vec3(0.97, 0.95, 0.90);
  if (t < 0.20) return mix(c0, c1, t / 0.20);
  if (t < 0.44) return mix(c1, c2, (t - 0.20) / 0.24);
  if (t < 0.68) return mix(c2, c3, (t - 0.44) / 0.24);
  if (t < 0.88) return mix(c3, c4, (t - 0.68) / 0.20);
  return mix(c4, c5, (t - 0.88) / 0.12);
}

float calcHillshade(vec3 N, float az, float alt) {
  vec3 L = vec3(
    sin(az) * cos(alt),
    cos(az) * cos(alt),
    sin(alt)
  );
  float diff = clamp(dot(N, L), 0.0, 1.0);
  // Crisp Python/archaeological silver-white flats + deep ink-black steep cuts & ditches
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float spec = pow(clamp(dot(N, H), 0.0, 1.0), 20.0) * 0.14;
  return clamp(pow(diff, 0.88) * 1.04 + spec, 0.0, 1.0);
}

void main() {
  vec2 tc;
  if (uExportPass == 1) {
    // Exact 1:1 texel centers for pixel-perfect PNG export (vUv.y=0 -> North top row)
    tc = vec2(floor(vUv.x * uDemSize.x) + 0.5, floor((1.0 - vUv.y) * uDemSize.y) + 0.5);
  } else {
    vec2 screenPx = (vUv - 0.5) * uCanvasSize;
    tc = uPan * uDemSize + screenPx / max(uZoom, 1e-4);
  }

  if (tc.x < 0.0 || tc.y < 0.0 || tc.x > uDemSize.x || tc.y > uDemSize.y) {
    fragColor = vec4(0.043, 0.063, 0.090, 1.0);
    return;
  }

  float zC = sampleBilinear(tc);
  if (zC < NODATA) {
    fragColor = vec4(0.043, 0.063, 0.090, 1.0);
    return;
  }

  // Tight 1-pixel central difference (numpy.gradient style) at 0% smooth for razor-sharp TIN edges;
  // smoothly blends into 3x3 Horn kernel only if the user raises the Smooth slider above 0%.
  float d = sampleElev(tc + vec2(-1.0,  0.0), zC);
  float f = sampleElev(tc + vec2( 1.0,  0.0), zC);
  float b = sampleElev(tc + vec2( 0.0, -1.0), zC);
  float h = sampleElev(tc + vec2( 0.0,  1.0), zC);

  float dzdx = ((f - d) / max(2.0 * uCellSize, 1e-4)) * uZFactor;
  float dzdy = ((h - b) / max(2.0 * uCellSize, 1e-4)) * uZFactor;

  if (uSmooth > 0.01) {
    float a = sampleElev(tc + vec2(-1.0, -1.0), zC);
    float c = sampleElev(tc + vec2( 1.0, -1.0), zC);
    float g = sampleElev(tc + vec2(-1.0,  1.0), zC);
    float i = sampleElev(tc + vec2( 1.0,  1.0), zC);
    float inv8 = 1.0 / max(8.0 * uCellSize, 1e-4);
    float hornX = ((c + 2.0 * f + i) - (a + 2.0 * d + g)) * inv8 * uZFactor;
    float hornY = ((g + 2.0 * h + i) - (a + 2.0 * b + c)) * inv8 * uZFactor;
    dzdx = mix(dzdx, hornX, min(1.0, uSmooth * 2.0));
    dzdy = mix(dzdy, hornY, min(1.0, uSmooth * 2.0));
  }

  vec3 N = normalize(vec3(-dzdx, -dzdy, 1.0));
  float grad = length(vec2(dzdx, dzdy));
  float slopeDeg = degrees(atan(grad));

  vec3 col = vec3(0.5);

  if (uMode == 0) {
    // Classic Crisp TIN Hillshade (bright silver flats, deep dark banks & ditches)
    float hs = calcHillshade(N, uAzimuthRad, uAltitudeRad);
    // Subtle micro-slope darkening keeps narrow incised gullies & creek walls sharp
    float crevice = 1.0 - clamp(slopeDeg / 65.0, 0.0, 1.0) * 0.22;
    hs = clamp((hs * crevice - 0.5) * uContrast + 0.54, 0.0, 1.0);
    col = vec3(hs);
  } else if (uMode == 1) {
    // Multi-Directional Hillshade (6 azimuths, eliminates directional shadows)
    float hs = 0.0;
    hs += calcHillshade(N, uAzimuthRad, uAltitudeRad) * 0.28;
    hs += calcHillshade(N, uAzimuthRad + 0.7854, uAltitudeRad) * 0.18;
    hs += calcHillshade(N, uAzimuthRad - 0.7854, uAltitudeRad) * 0.18;
    hs += calcHillshade(N, uAzimuthRad + 1.5708, uAltitudeRad) * 0.13;
    hs += calcHillshade(N, uAzimuthRad - 1.5708, uAltitudeRad) * 0.13;
    hs += calcHillshade(N, uAzimuthRad + 3.1416, uAltitudeRad) * 0.10;
    hs = clamp((hs - 0.5) * uContrast + 0.5, 0.0, 1.0);
    col = vec3(hs);
  } else if (uMode == 2) {
    // Inverted Slope (White flat ground -> Charcoal steep edges/pits/banks)
    float s = clamp(slopeDeg / (48.0 / max(uContrast, 0.25)), 0.0, 1.0);
    float v = 1.0 - pow(s, 0.78);
    col = vec3(v);
  } else if (uMode == 3) {
    // Hillshade + Inverted Slope Blend (Archaeology / Earthworks gold standard)
    float hs = calcHillshade(N, uAzimuthRad, uAltitudeRad);
    float s = clamp(slopeDeg / (52.0 / max(uContrast, 0.25)), 0.0, 1.0);
    float invSlope = 1.0 - pow(s, 0.85) * 0.78;
    float combined = clamp(mix(hs, hs * invSlope, 0.82), 0.0, 1.0);
    combined = clamp((combined - 0.5) * (0.85 + 0.35 * uContrast) + 0.5, 0.0, 1.0);
    col = vec3(combined);
  } else if (uMode == 4) {
    // Local Relief Model (LRM): subtracts broad terrain trend to isolate subtle pits/berms
    float r1 = max(4.0, uLrmRadius * 0.5);
    float r2 = max(8.0, uLrmRadius);
    float sum = 0.0;
    for (int k = 0; k < 8; k++) {
      float ang = float(k) * 0.78539816;
      vec2 dir = vec2(cos(ang), sin(ang));
      sum += sampleElev(tc + dir * r1, zC);
      sum += sampleElev(tc + dir * r2, zC);
    }
    float trend = sum / 16.0;
    float rel = (zC - trend) * uZFactor;
    float norm = clamp(0.5 + rel * (0.14 * uContrast), 0.0, 1.0);
    // Blend slight hillshade so 3D form stays readable
    float hs = calcHillshade(N, uAzimuthRad, uAltitudeRad);
    // Diverging: depressions vivid cobalt-blue, flat bright ivory, mounds vivid orange-red
    vec3 lowCol = vec3(0.06, 0.24, 0.58);
    vec3 midCol = vec3(0.93, 0.93, 0.91);
    vec3 hiCol  = vec3(0.88, 0.24, 0.10);
    vec3 lrmCol = norm < 0.5
      ? mix(lowCol, midCol, norm * 2.0)
      : mix(midCol, hiCol, (norm - 0.5) * 2.0);
    col = clamp(lrmCol * mix(0.76, 1.16, hs), 0.0, 1.0);
  } else if (uMode == 5) {
    // Shaded Elevation (High-Contrast Relief + Multi-Dir Hillshade)
    float tZ = (zC - uMinZ) / max(uMaxZ - uMinZ, 1e-4);
    vec3 baseCol = rampTerrain(tZ);
    float hs = calcHillshade(N, uAzimuthRad, uAltitudeRad) * 0.65 +
               calcHillshade(N, uAzimuthRad + 1.1, uAltitudeRad) * 0.35;
    hs = clamp((hs - 0.5) * uContrast + 0.5, 0.0, 1.0);
    col = clamp(baseCol * mix(0.45, 1.32, hs), 0.0, 1.0);
  } else {
    // Red Relief Image Map (RRIM) — archaeological gold standard for subtle bare-earth features
    float r1 = max(4.0, uLrmRadius * 0.5);
    float r2 = max(8.0, uLrmRadius);
    float sum = 0.0;
    for (int k = 0; k < 8; k++) {
      float ang = float(k) * 0.78539816;
      vec2 dir = vec2(cos(ang), sin(ang));
      sum += sampleElev(tc + dir * r1, zC);
      sum += sampleElev(tc + dir * r2, zC);
    }
    float openness = clamp(0.55 + ((zC - sum / 16.0) * uZFactor) * 0.16, 0.22, 1.0);
    float slopeNorm = clamp(slopeDeg / (42.0 / max(uContrast, 0.3)), 0.0, 1.0);
    // Flat ground bright warm white, steep slopes vivid crimson/scarlet, ridges bright, valleys shaded
    vec3 flatCol = vec3(0.96, 0.94, 0.90) * openness;
    vec3 steepCol = vec3(0.84, 0.10, 0.08) * mix(0.55, 1.05, openness);
    col = clamp(mix(flatCol, steepCol, pow(slopeNorm, 0.78)), 0.0, 1.0);
  }

  // Optional Crisp Elevation Contours
  if (uContours == 1 && uContourInterval > 0.01) {
    float realZ = zC + uWorldOriginZ;
    float stepV = realZ / uContourInterval;
    float fw = max(fwidth(stepV), 0.015);
    float distLine = abs(fract(stepV + 0.5) - 0.5) / fw;
    float minorAlpha = 1.0 - smoothstep(0.4, 1.2, distLine);

    float idxStep = realZ / (uContourInterval * 5.0);
    float idxFw = max(fwidth(idxStep), 0.015);
    float idxDist = abs(fract(idxStep + 0.5) - 0.5) / idxFw;
    float majorAlpha = 1.0 - smoothstep(0.6, 1.5, idxDist);

    vec3 lineCol = (uMode == 5) ? vec3(0.08, 0.07, 0.06) : vec3(0.10, 0.42, 0.62);
    col = mix(col, lineCol, minorAlpha * 0.35);
    col = mix(col, lineCol * 0.65, majorAlpha * 0.68);
  }

  fragColor = vec4(col, 1.0);
}
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Hillshade shader compile error: ${log}`);
  }
  return sh;
}

function linkProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Hillshade program link error: ${log}`);
  }
  return prog;
}

export class HillshadeRenderer {
  constructor(gl, canvas) {
    this.gl = gl;
    this.canvas = canvas;
    this.prog = linkProgram(gl, QUAD_VS, HILLSHADE_FS);
    this.emptyVao = gl.createVertexArray();

    this.u = {
      demTex: gl.getUniformLocation(this.prog, "uDemTex"),
      demSize: gl.getUniformLocation(this.prog, "uDemSize"),
      canvasSize: gl.getUniformLocation(this.prog, "uCanvasSize"),
      pan: gl.getUniformLocation(this.prog, "uPan"),
      zoom: gl.getUniformLocation(this.prog, "uZoom"),
      cellSize: gl.getUniformLocation(this.prog, "uCellSize"),
      zFactor: gl.getUniformLocation(this.prog, "uZFactor"),
      azimuthRad: gl.getUniformLocation(this.prog, "uAzimuthRad"),
      altitudeRad: gl.getUniformLocation(this.prog, "uAltitudeRad"),
      smooth: gl.getUniformLocation(this.prog, "uSmooth"),
      contrast: gl.getUniformLocation(this.prog, "uContrast"),
      lrmRadius: gl.getUniformLocation(this.prog, "uLrmRadius"),
      mode: gl.getUniformLocation(this.prog, "uMode"),
      contours: gl.getUniformLocation(this.prog, "uContours"),
      contourInterval: gl.getUniformLocation(this.prog, "uContourInterval"),
      minZ: gl.getUniformLocation(this.prog, "uMinZ"),
      maxZ: gl.getUniformLocation(this.prog, "uMaxZ"),
      worldOriginZ: gl.getUniformLocation(this.prog, "uWorldOriginZ"),
      exportPass: gl.getUniformLocation(this.prog, "uExportPass"),
    };

    this.demTex = null;
    this.mosaicW = 0;
    this.mosaicH = 0;
    this.mosaicData = null;
    this.mosaicBounds = null;
    this.cellSize = 1.0;
    this.minZ = 0;
    this.maxZ = 100;

    // 2D Viewport state
    this.pan = [0.5, 0.5]; // normalized [0..1] center
    this.zoom = 1.0;       // physical pixels per DEM texel
    this.maxDpr = 2;

    this.settings = {
      mode: 0,           // 0 Crisp TIN Hillshade, 1 Multi-Dir, 2 Inv Slope, 3 HS+Slope, 4 LRM, 5 Elev+HS, 6 RRIM
      azimuthDeg: 315,   // NW classic GIS sun
      altitudeDeg: 35,   // Crisp low-medium sun angle for earthworks
      zFactor: 2.5,      // High micro-relief clarity for archaeological & bare-earth TIN renders
      smooth: 0.0,       // 0% smooth by default for tack-sharp 1-pixel TIN edges
      contrast: 1.30,
      lrmRadius: 22,
      contours: false,
      contourInterval: 5.0,
    };
  }

  setDeviceProfile({ isMobile }) {
    this.maxDpr = isMobile ? 1.5 : 2;
  }

  _useDesktopSidebarPad(sidebarVisible) {
    return sidebarVisible && !document.body.classList.contains("ui-mobile") && window.innerWidth > 820;
  }

  hasMosaic() {
    return Boolean(this.demTex && this.mosaicW > 0 && this.mosaicH > 0);
  }

  // Stitch all visible tiles' Float32 bare-earth DEMs into a single GPU R32F mosaic
  rebuildMosaic(tiles) {
    const gl = this.gl;
    const valid = tiles.filter((t) => t.visible && t.dem && t.dem.buffer);

    if (valid.length === 0) {
      if (this.demTex) {
        gl.deleteTexture(this.demTex);
        this.demTex = null;
      }
      this.mosaicW = 0;
      this.mosaicH = 0;
      this.mosaicData = null;
      this.mosaicBounds = null;
      return;
    }

    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let finestCell = Infinity;

    for (const t of valid) {
      const b = t.dem.bounds;
      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxY > maxY) maxY = b.maxY;
      const c = Math.min(t.dem.cellSizeX, t.dem.cellSizeY);
      if (c < finestCell) finestCell = c;
    }

    const spanX = Math.max(maxX - minX, 1e-3);
    const spanY = Math.max(maxY - minY, 1e-3);
    const maxTex = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096, 8192);

    let cellSize = finestCell;
    let w = Math.round(spanX / cellSize);
    let h = Math.round(spanY / cellSize);
    if (w > maxTex || h > maxTex) {
      const scale = Math.max(w / maxTex, h / maxTex);
      cellSize *= scale;
      w = Math.max(1, Math.min(maxTex, Math.round(spanX / cellSize)));
      h = Math.max(1, Math.min(maxTex, Math.round(spanY / cellSize)));
    }

    let mosaic;
    let minZ = Infinity;
    let maxZ = -Infinity;

    // Fast path for single tile: ZERO bilinear resampling blur — upload exact native TIN DEM 1:1!
    if (valid.length === 1 && valid[0].dem.width <= maxTex && valid[0].dem.height <= maxTex) {
      const d = valid[0].dem;
      w = d.width;
      h = d.height;
      mosaic = new Float32Array(d.buffer);
      for (let i = 0; i < mosaic.length; i++) {
        const z = mosaic[i];
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    } else {
      mosaic = new Float32Array(w * h);
      mosaic.fill(-1e9);

      // Composite each tile's Float32 TIN DEM onto the stitched mosaic grid
      for (const t of valid) {
        const d = t.dem;
        const src = new Float32Array(d.buffer);
        const tb = d.bounds;
        const tSpanX = Math.max(tb.maxX - tb.minX, 1e-6);
        const tSpanY = Math.max(tb.maxY - tb.minY, 1e-6);
        const isExactScale =
          Math.abs(d.cellSizeX - spanX / w) < 1e-3 &&
          Math.abs(d.cellSizeY - spanY / h) < 1e-3;

        const x0 = Math.max(0, Math.floor(((tb.minX - minX) / spanX) * w));
        const x1 = Math.min(w - 1, Math.ceil(((tb.maxX - minX) / spanX) * w));
        const y0 = Math.max(0, Math.floor(((tb.minY - minY) / spanY) * h));
        const y1 = Math.min(h - 1, Math.ceil(((tb.maxY - minY) / spanY) * h));

        for (let my = y0; my <= y1; my++) {
          const wy = minY + ((my + 0.5) / h) * spanY;
          const fy = ((wy - tb.minY) / tSpanY) * d.height - 0.5;
          if (fy < -0.5 || fy > d.height - 0.5) continue;
          const sy0 = Math.max(0, Math.min(d.height - 1, Math.floor(fy)));
          const sy1 = Math.min(d.height - 1, sy0 + 1);
          const syNearest = Math.max(0, Math.min(d.height - 1, Math.round(fy)));
          const ty = Math.max(0, Math.min(1, fy - sy0));
          const sRow0 = sy0 * d.width;
          const sRow1 = sy1 * d.width;
          const sRowN = syNearest * d.width;
          const dstRow = my * w;

          for (let mx = x0; mx <= x1; mx++) {
            const wx = minX + ((mx + 0.5) / w) * spanX;
            const fx = ((wx - tb.minX) / tSpanX) * d.width - 0.5;
            if (fx < -0.5 || fx > d.width - 0.5) continue;
            let z;
            if (isExactScale) {
              const sxN = Math.max(0, Math.min(d.width - 1, Math.round(fx)));
              z = src[sRowN + sxN];
            } else {
              const sx0 = Math.max(0, Math.min(d.width - 1, Math.floor(fx)));
              const sx1 = Math.min(d.width - 1, sx0 + 1);
              const tx = Math.max(0, Math.min(1, fx - sx0));
              const z00 = src[sRow0 + sx0];
              const z10 = src[sRow0 + sx1];
              const z01 = src[sRow1 + sx0];
              const z11 = src[sRow1 + sx1];
              const top = z00 + (z10 - z00) * tx;
              const bot = z01 + (z11 - z01) * tx;
              z = top + (bot - top) * ty;
            }
            mosaic[dstRow + mx] = z;
            if (z < minZ) minZ = z;
            if (z > maxZ) maxZ = z;
          }
        }
      }
    }

    if (!this.demTex) {
      this.demTex = gl.createTexture();
    }
    gl.bindTexture(gl.TEXTURE_2D, this.demTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, w, h, 0, gl.RED, gl.FLOAT, mosaic);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);

    this.mosaicW = w;
    this.mosaicH = h;
    this.mosaicData = mosaic;
    this.mosaicBounds = { minX, maxX, minY, maxY };
    this.cellSize = spanX / w;

    // Use 2%-98% bare-earth percentiles when available for crisp elevation shading
    let p2 = Infinity;
    let p98 = -Infinity;
    for (const t of valid) {
      if (typeof t.stats?.zP2 === "number" && t.stats.zP2 < p2) p2 = t.stats.zP2;
      if (typeof t.stats?.zP98 === "number" && t.stats.zP98 > p98) p98 = t.stats.zP98;
    }
    this.minZ = isFinite(p2) ? p2 : (isFinite(minZ) ? minZ : 0);
    this.maxZ = isFinite(p98) ? Math.max(p98, this.minZ + 1) : (isFinite(maxZ) ? Math.max(maxZ, this.minZ + 1) : 100);
  }

  fitView(sidebarVisible = true) {
    if (!this.hasMosaic()) return;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    const cw = Math.max(1, this.canvas.width);
    const ch = Math.max(1, this.canvas.height);
    const desktopPad = this._useDesktopSidebarPad(sidebarVisible);
    const leftPad = desktopPad ? 295 * dpr : 16 * dpr;
    const vertPad = document.body.classList.contains("ui-mobile") ? 132 * dpr : 76 * dpr;
    const usableW = Math.max(120, cw - leftPad - 24 * dpr);
    const usableH = Math.max(120, ch - vertPad);

    this.zoom = Math.min(usableW / this.mosaicW, usableH / this.mosaicH) * 0.94;
    // Shift pan slightly left so the mosaic centers cleanly in the area right of the desktop sidebar
    const shiftPx = desktopPad ? -leftPad * 0.5 : 0;
    this.pan = [0.5 + shiftPx / (this.zoom * this.mosaicW), 0.5];
  }

  panByCssPixels(dxCss, dyCss) {
    if (!this.hasMosaic()) return;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    this.pan[0] -= (dxCss * dpr) / (this.zoom * this.mosaicW);
    this.pan[1] += (dyCss * dpr) / (this.zoom * this.mosaicH);
  }

  zoomAtClientPoint(clientX, clientY, factor) {
    if (!this.hasMosaic()) return;
    const rect = this.canvas.getBoundingClientRect();
    const u = (clientX - rect.left) / Math.max(1, rect.width);
    const v = 1.0 - (clientY - rect.top) / Math.max(1, rect.height);
    const screenX = (u - 0.5) * this.canvas.width;
    const screenY = (v - 0.5) * this.canvas.height;

    // Texel coordinate under cursor before zoom
    const tcX = this.pan[0] * this.mosaicW + screenX / this.zoom;
    const tcY = this.pan[1] * this.mosaicH + screenY / this.zoom;

    const nextZoom = Math.max(0.08, Math.min(24.0, this.zoom * factor));
    this.zoom = nextZoom;

    // Keep exact same texel under cursor after zoom
    this.pan[0] = (tcX - screenX / nextZoom) / this.mosaicW;
    this.pan[1] = (tcY - screenY / nextZoom) / this.mosaicH;
  }

  // Return local (lx, ly, localZ, visibleSpan) of the current 2D viewport center (offset for sidebar)
  getViewportCenterLocal(sidebarVisible = true) {
    if (!this.hasMosaic() || !this.mosaicBounds) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    const leftPad = this._useDesktopSidebarPad(sidebarVisible) ? 295 * dpr : 0;
    const screenX = leftPad * 0.5;
    const tcX = this.pan[0] * this.mosaicW + screenX / Math.max(this.zoom, 1e-4);
    const tcY = this.pan[1] * this.mosaicH;
    const b = this.mosaicBounds;
    const lx = b.minX + (tcX / this.mosaicW) * (b.maxX - b.minX);
    const ly = b.minY + (tcY / this.mosaicH) * (b.maxY - b.minY);
    const lz = this.sampleElevationLocal(lx, ly);
    const usablePx = Math.max(200, Math.min(this.canvas.width - leftPad, this.canvas.height));
    const visibleSpan = (usablePx / Math.max(this.zoom, 0.05)) * this.cellSize;
    return {
      lx,
      ly,
      localZ: lz !== null ? lz : (this.minZ + this.maxZ) * 0.5,
      visibleSpan,
    };
  }

  // Center 2D viewport on a specific local (lx, ly) point (e.g. clicking a waypoint)
  centerOnLocal(lx, ly, minZoom = 2.0, sidebarVisible = true) {
    if (!this.hasMosaic() || !this.mosaicBounds) return;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    const leftPad = this._useDesktopSidebarPad(sidebarVisible) ? 295 * dpr : 0;
    const b = this.mosaicBounds;
    const tcX = ((lx - b.minX) / Math.max(b.maxX - b.minX, 1e-6)) * this.mosaicW;
    const tcY = ((ly - b.minY) / Math.max(b.maxY - b.minY, 1e-6)) * this.mosaicH;
    this.zoom = Math.max(this.zoom, minZoom);
    const shiftPx = -leftPad * 0.5;
    this.pan = [(tcX + shiftPx / this.zoom) / this.mosaicW, tcY / this.mosaicH];
  }

  // Exact O(1) hover/click readout in world coordinates + local slope
  sampleAtClientPoint(clientX, clientY, worldOrigin) {
    if (!this.hasMosaic() || !this.mosaicData || !worldOrigin) return null;
    const rect = this.canvas.getBoundingClientRect();
    const u = (clientX - rect.left) / Math.max(1, rect.width);
    const v = 1.0 - (clientY - rect.top) / Math.max(1, rect.height);
    const screenX = (u - 0.5) * this.canvas.width;
    const screenY = (v - 0.5) * this.canvas.height;

    const tcX = this.pan[0] * this.mosaicW + screenX / this.zoom;
    const tcY = this.pan[1] * this.mosaicH + screenY / this.zoom;
    const ix = Math.floor(tcX);
    const iy = Math.floor(tcY);
    if (ix < 0 || iy < 0 || ix >= this.mosaicW || iy >= this.mosaicH) return null;

    const z = this.mosaicData[iy * this.mosaicW + ix];
    if (z < -1e8) return null;

    const b = this.mosaicBounds;
    const lx = b.minX + (tcX / this.mosaicW) * (b.maxX - b.minX);
    const ly = b.minY + (tcY / this.mosaicH) * (b.maxY - b.minY);

    // Local slope via central difference
    const ixL = Math.max(0, ix - 1), ixR = Math.min(this.mosaicW - 1, ix + 1);
    const iyD = Math.max(0, iy - 1), iyU = Math.min(this.mosaicH - 1, iy + 1);
    let zL = this.mosaicData[iy * this.mosaicW + ixL]; if (zL < -1e8) zL = z;
    let zR = this.mosaicData[iy * this.mosaicW + ixR]; if (zR < -1e8) zR = z;
    let zD = this.mosaicData[iyD * this.mosaicW + ix]; if (zD < -1e8) zD = z;
    let zU = this.mosaicData[iyU * this.mosaicW + ix]; if (zU < -1e8) zU = z;

    const dzdx = (zR - zL) / (Math.max(1, ixR - ixL) * this.cellSize);
    const dzdy = (zU - zD) / (Math.max(1, iyU - iyD) * this.cellSize);
    const grad = Math.hypot(dzdx, dzdy);
    const slopeDeg = (Math.atan(grad) * 180) / Math.PI;
    const slopePct = grad * 100;

    return {
      x: lx + worldOrigin.x,
      y: ly + worldOrigin.y,
      z: z + worldOrigin.z,
      lx,
      ly,
      localZ: z,
      slopeDeg,
      slopePct,
    };
  }

  // Project local (lx, ly) to exact CSS pixel coordinates on the 2D viewport
  localToClientCss(lx, ly) {
    if (!this.hasMosaic() || !this.mosaicBounds) return null;
    const b = this.mosaicBounds;
    const spanX = Math.max(b.maxX - b.minX, 1e-6);
    const spanY = Math.max(b.maxY - b.minY, 1e-6);
    const tcX = ((lx - b.minX) / spanX) * this.mosaicW;
    const tcY = ((ly - b.minY) / spanY) * this.mosaicH;

    const screenX = (tcX - this.pan[0] * this.mosaicW) * this.zoom;
    const screenY = (tcY - this.pan[1] * this.mosaicH) * this.zoom;
    const cw = Math.max(1, this.canvas.width);
    const ch = Math.max(1, this.canvas.height);
    const cssX = (screenX / cw + 0.5) * this.canvas.clientWidth;
    const cssY = (0.5 - screenY / ch) * this.canvas.clientHeight;
    return { x: cssX, y: cssY };
  }

  // Bilinear elevation lookup at local (lx, ly) from the stitched TIN DEM
  sampleElevationLocal(lx, ly) {
    if (!this.hasMosaic() || !this.mosaicData || !this.mosaicBounds) return null;
    const b = this.mosaicBounds;
    const spanX = Math.max(b.maxX - b.minX, 1e-6);
    const spanY = Math.max(b.maxY - b.minY, 1e-6);
    const fx = ((lx - b.minX) / spanX) * this.mosaicW - 0.5;
    const fy = ((ly - b.minY) / spanY) * this.mosaicH - 0.5;
    if (fx < -0.5 || fy < -0.5 || fx > this.mosaicW - 0.5 || fy > this.mosaicH - 0.5) return null;

    const x0 = Math.max(0, Math.min(this.mosaicW - 1, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(this.mosaicH - 1, Math.floor(fy)));
    const x1 = Math.min(this.mosaicW - 1, x0 + 1);
    const y1 = Math.min(this.mosaicH - 1, y0 + 1);
    const tx = Math.max(0, Math.min(1, fx - x0));
    const ty = Math.max(0, Math.min(1, fy - y0));

    const r0 = y0 * this.mosaicW;
    const r1 = y1 * this.mosaicW;
    const z00 = this.mosaicData[r0 + x0];
    const z10 = this.mosaicData[r0 + x1];
    const z01 = this.mosaicData[r1 + x0];
    const z11 = this.mosaicData[r1 + x1];
    if (z00 < -1e8 || z10 < -1e8 || z01 < -1e8 || z11 < -1e8) {
      const ix = Math.max(0, Math.min(this.mosaicW - 1, Math.round(fx)));
      const iy = Math.max(0, Math.min(this.mosaicH - 1, Math.round(fy)));
      const zn = this.mosaicData[iy * this.mosaicW + ix];
      return zn < -1e8 ? null : zn;
    }
    const top = z00 + (z10 - z00) * tx;
    const bot = z01 + (z11 - z01) * tx;
    return top + (bot - top) * ty;
  }

  // Sample a high-resolution bare-earth elevation cross-section between two local points
  sampleProfile(p1Local, p2Local, worldOrigin, numSamples = 400) {
    if (!this.hasMosaic() || !p1Local || !p2Local || !worldOrigin) return null;
    const dx = p2Local[0] - p1Local[0];
    const dy = p2Local[1] - p1Local[1];
    const horizDist = Math.hypot(dx, dy);
    if (horizDist < 1e-4) return null;

    let bearingDeg = (Math.atan2(dx, dy) * 180) / Math.PI;
    if (bearingDeg < 0) bearingDeg += 360;

    const count = Math.max(32, Math.min(800, Math.max(numSamples, Math.ceil(horizDist / Math.max(this.cellSize * 0.5, 0.25)))));
    const samples = [];
    let minZ = Infinity;
    let maxZ = -Infinity;
    let surfaceDist3d = 0;
    let prevValid = null;

    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const lx = p1Local[0] + dx * t;
      const ly = p1Local[1] + dy * t;
      const dist = horizDist * t;
      const localZ = this.sampleElevationLocal(lx, ly);
      const z = localZ === null ? null : localZ + worldOrigin.z;
      const sample = {
        t,
        dist,
        lx,
        ly,
        x: lx + worldOrigin.x,
        y: ly + worldOrigin.y,
        z,
        slopePct: 0,
        slopeDeg: 0,
      };
      if (z !== null) {
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
        if (prevValid) {
          const dd = dist - prevValid.dist;
          const dzStep = z - prevValid.z;
          surfaceDist3d += Math.hypot(dd, dzStep);
          if (dd > 1e-4) {
            const g = Math.abs(dzStep) / dd;
            sample.slopePct = g * 100;
            sample.slopeDeg = (Math.atan(g) * 180) / Math.PI;
          }
        }
        prevValid = sample;
      }
      samples.push(sample);
    }

    if (!isFinite(minZ) || !isFinite(maxZ)) return null;

    // Endpoint elevations (prefer exact DEM sample at endpoints)
    const startSample = samples.find((s) => s.z !== null);
    let endSample = null;
    for (let i = samples.length - 1; i >= 0; i--) {
      if (samples[i].z !== null) { endSample = samples[i]; break; }
    }
    const startZ = startSample ? startSample.z : minZ;
    const endZ = endSample ? endSample.z : maxZ;
    const dz = endZ - startZ;
    const avgGradePct = (Math.abs(dz) / horizDist) * 100;

    return {
      samples,
      horizDist,
      surfaceDist3d,
      startZ,
      endZ,
      dz,
      avgGradePct,
      bearingDeg,
      minZ,
      maxZ,
      relief: maxZ - minZ,
    };
  }

  _bindUniforms(worldOriginZ, exportPass) {
    const gl = this.gl;
    const s = this.settings;
    gl.useProgram(this.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.demTex);
    gl.uniform1i(this.u.demTex, 0);

    gl.uniform2f(this.u.demSize, this.mosaicW, this.mosaicH);
    gl.uniform2f(this.u.canvasSize, this.canvas.width, this.canvas.height);
    gl.uniform2f(this.u.pan, this.pan[0], this.pan[1]);
    gl.uniform1f(this.u.zoom, this.zoom);
    gl.uniform1f(this.u.cellSize, this.cellSize);
    gl.uniform1f(this.u.zFactor, s.zFactor);
    gl.uniform1f(this.u.azimuthRad, (s.azimuthDeg * Math.PI) / 180);
    gl.uniform1f(this.u.altitudeRad, (s.altitudeDeg * Math.PI) / 180);
    gl.uniform1f(this.u.smooth, s.smooth);
    gl.uniform1f(this.u.contrast, s.contrast);
    gl.uniform1f(this.u.lrmRadius, s.lrmRadius);
    gl.uniform1i(this.u.mode, s.mode);
    gl.uniform1i(this.u.contours, s.contours ? 1 : 0);
    gl.uniform1f(this.u.contourInterval, s.contourInterval);
    gl.uniform1f(this.u.minZ, this.minZ);
    gl.uniform1f(this.u.maxZ, this.maxZ);
    gl.uniform1f(this.u.worldOriginZ, worldOriginZ || 0);
    gl.uniform1i(this.u.exportPass, exportPass ? 1 : 0);
  }

  render(worldOriginZ = 0) {
    const gl = this.gl;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);

    if (!this.hasMosaic()) {
      gl.clearColor(0.043, 0.063, 0.090, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }

    this._bindUniforms(worldOriginZ, false);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  // Render full 1:1 native-resolution stitched hillshade/slope PNG offscreen & trigger download
  exportPng(baseName, worldOriginZ = 0) {
    if (!this.hasMosaic()) return false;
    const gl = this.gl;
    const w = this.mosaicW;
    const h = this.mosaicH;

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    this._bindUniforms(worldOriginZ, true);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    const pixels = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);

    const off = document.createElement("canvas");
    off.width = w;
    off.height = h;
    const ctx = off.getContext("2d");
    const imgData = ctx.createImageData(w, h);
    // Note: in exportPass=1, vUv.y=0 (bottom of FBO = row 0 in readPixels) already sampled North (top of image),
    // so readPixels row 0 IS the top row of the final PNG! Direct copy!
    imgData.data.set(pixels);
    ctx.putImageData(imgData, 0, 0);

    off.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${baseName}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }, "image/png");
    return true;
  }

  // Export matching ESRI .pgw World File so exported PNG drops georeferenced straight into QGIS/GIS
  exportWorldFile(baseName, worldOrigin) {
    if (!this.hasMosaic() || !this.mosaicBounds || !worldOrigin) return false;
    const b = this.mosaicBounds;
    const pxX = (b.maxX - b.minX) / this.mosaicW;
    const pxY = (b.maxY - b.minY) / this.mosaicH;
    const topLeftCenterX = worldOrigin.x + b.minX + pxX * 0.5;
    const topLeftCenterY = worldOrigin.y + b.maxY - pxY * 0.5;

    const lines = [
      pxX.toFixed(8),
      "0.00000000",
      "0.00000000",
      (-pxY).toFixed(8),
      topLeftCenterX.toFixed(4),
      topLeftCenterY.toFixed(4),
      "",
    ].join("\n");

    const blob = new Blob([lines], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${baseName}.pgw`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return true;
  }
}
