// WebGL2 Point Cloud + Solid 3D Bare-Earth Polygon Terrain Renderer
// Features: Void-Filled 3D Polygon Mesh, Progressive LOD Points, Frustum Culling,
// High-Visibility Color Palettes, Directional 3D Sunlight, Eye-Dome Lighting (EDL),
// Tile Wireframes, and Exact Depth-Unprojected Picking.

const POINT_STRIDE = 16;
const MESH_STRIDE = 20; // float32 x, y, z, dzdx, dzdy

const SHARED_RAMPS_GLSL = `
vec3 rampRelief(float t) {
  // High-contrast vivid topographic relief palette (maximum readability)
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.14, 0.42, 0.62); // Deep valley teal-blue
  vec3 c1 = vec3(0.18, 0.68, 0.46); // Bright lowland emerald
  vec3 c2 = vec3(0.76, 0.85, 0.34); // Sunlit chartreuse-gold
  vec3 c3 = vec3(0.92, 0.62, 0.24); // Warm ridge amber-ochre
  vec3 c4 = vec3(0.78, 0.36, 0.26); // Rich terracotta crest
  vec3 c5 = vec3(0.97, 0.95, 0.90); // Crisp sunlit ivory peak
  if (t < 0.20) return mix(c0, c1, t / 0.20);
  if (t < 0.44) return mix(c1, c2, (t - 0.20) / 0.24);
  if (t < 0.68) return mix(c2, c3, (t - 0.44) / 0.24);
  if (t < 0.88) return mix(c3, c4, (t - 0.68) / 0.20);
  return mix(c4, c5, (t - 0.88) / 0.12);
}

vec3 rampCividis(float t) {
  // High-visibility colorblind-safe cobalt -> slate -> bright gold -> cream
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.10, 0.22, 0.44);
  vec3 c1 = vec3(0.28, 0.44, 0.56);
  vec3 c2 = vec3(0.56, 0.60, 0.54);
  vec3 c3 = vec3(0.86, 0.74, 0.32);
  vec3 c4 = vec3(0.99, 0.94, 0.68);
  if (t < 0.25) return mix(c0, c1, t / 0.25);
  if (t < 0.50) return mix(c1, c2, (t - 0.25) / 0.25);
  if (t < 0.78) return mix(c2, c3, (t - 0.50) / 0.28);
  return mix(c3, c4, (t - 0.78) / 0.22);
}

vec3 rampTurboBright(float t) {
  // Perceptual Turbo spectrum with lifted low end so valleys never look muddy black
  t = clamp(t, 0.0, 1.0);
  float ts = mix(0.08, 0.96, t);
  const vec4 r = vec4(0.13572138, 4.61539260, -42.66032258, 132.13108234);
  const vec4 g = vec4(0.09140261, 2.19418839, 4.84296658, -14.18503333);
  const vec4 b = vec4(0.10667330, 12.64194608, -60.58204836, 110.36276771);
  const vec2 r2 = vec2(-152.94239396, 59.28637943);
  const vec2 g2 = vec2(4.27729857, 2.82956604);
  const vec2 b2 = vec2(-89.90310912, 27.34824973);
  vec4 v4 = vec4(1.0, ts, ts * ts, ts * ts * ts);
  vec2 v2 = v4.zw * v4.z;
  vec3 col = clamp(vec3(
    dot(v4, r) + dot(v2, r2),
    dot(v4, g) + dot(v2, g2),
    dot(v4, b) + dot(v2, b2)
  ), 0.0, 1.0);
  return mix(col, vec3(1.0), 0.06);
}
`;

const POINT_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in float aIntensity;
layout(location = 2) in float aClass;
layout(location = 3) in float aReturnInfo;

uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uZScale;
uniform float uPointSize;
uniform float uMinZ;
uniform float uMaxZ;
uniform float uIntMin;
uniform float uIntMax;
uniform float uBrightness;
uniform int uColorMode;
uniform int uAttenuate;

out vec3 vColor;
out float vPointSize;

${SHARED_RAMPS_GLSL}

void main() {
  vec3 pos = vec3(aPos.x, aPos.y, aPos.z * uZScale);
  gl_Position = uViewProj * vec4(pos, 1.0);

  float dist = length(pos - uCamPos);
  float atten = uAttenuate == 1 ? clamp(540.0 / max(dist, 20.0), 0.78, 2.4) : 1.0;
  float sz = clamp(uPointSize * atten, 1.0, 14.0);
  gl_PointSize = sz;
  vPointSize = sz;

  float tZ = clamp((aPos.z - uMinZ) / max(uMaxZ - uMinZ, 1e-4), 0.0, 1.0);
  float tI = clamp((aIntensity - uIntMin) / max(uIntMax - uIntMin, 1.0), 0.0, 1.0);
  vec3 col = vec3(0.8);

  if (uColorMode == 0) {
    // High-Contrast Relief
    col = rampRelief(tZ) * mix(0.88, 1.12, pow(tI, 0.8));
  } else if (uColorMode == 1) {
    // Shaded Silver (TIN / FugroViewer style)
    col = mix(vec3(0.68, 0.72, 0.77), vec3(0.95, 0.96, 0.98), tZ * 0.55 + pow(tI, 0.85) * 0.45);
  } else if (uColorMode == 2) {
    // High-Vis Cividis (Blue-Gold)
    col = rampCividis(tZ);
  } else if (uColorMode == 3) {
    // Elevation (Turbo Bright)
    col = rampTurboBright(tZ);
  } else if (uColorMode == 4) {
    // Elevation + Intensity Blend
    vec3 elev = rampRelief(tZ);
    float shade = mix(0.62, 1.32, pow(tI, 0.80));
    col = elev * shade;
  } else if (uColorMode == 5) {
    // Intensity (Enhanced Grayscale)
    float g = mix(0.12, 0.98, pow(tI, 0.78));
    col = vec3(g);
  } else {
    // Classification (vivid ground vs canopy)
    int cls = int(aClass + 0.5);
    if (cls == 2) {
      col = mix(vec3(0.76, 0.58, 0.36), vec3(0.96, 0.82, 0.56), tZ) * mix(0.84, 1.14, tI);
    } else {
      col = mix(vec3(0.18, 0.62, 0.34), vec3(0.45, 0.90, 0.48), tZ);
    }
  }

  vColor = clamp(col * uBrightness, 0.0, 1.0);
}
`;

const POINT_FS = `#version 300 es
precision highp float;

in vec3 vColor;
in float vPointSize;
out vec4 fragColor;

void main() {
  if (vPointSize > 2.6) {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    if (dot(p, p) > 1.0) discard;
  }
  fragColor = vec4(vColor, 1.0);
}
`;

const MESH_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aGrad; // (dzdx, dzdy) from high-res DEM

uniform mat4 uViewProj;
uniform float uZScale;

out float vRawZ;
out vec2 vGrad;
out vec3 vWorldPos;

void main() {
  vec3 pos = vec3(aPos.x, aPos.y, aPos.z * uZScale);
  vWorldPos = pos;
  vRawZ = aPos.z;
  vGrad = aGrad;
  gl_Position = uViewProj * vec4(pos, 1.0);
}
`;

const MESH_FS = `#version 300 es
precision highp float;

in float vRawZ;
in vec2 vGrad;
in vec3 vWorldPos;

uniform vec3 uCamPos;
uniform float uZScale;
uniform float uMinZ;
uniform float uMaxZ;
uniform float uBrightness;
uniform float uSunStrength;
uniform float uSunAzRad;
uniform float uSunAltRad;
uniform int uColorMode;

out vec4 fragColor;

${SHARED_RAMPS_GLSL}

void main() {
  float tZ = clamp((vRawZ - uMinZ) / max(uMaxZ - uMinZ, 1e-4), 0.0, 1.0);

  // Exact surface normal dynamically scaled by live Z-Exaggeration
  vec2 g = vGrad * uZScale;
  vec3 N = normalize(vec3(-g.x, -g.y, 1.0));
  float slopeMag = length(g);
  float slopeNorm = clamp(atan(slopeMag) / 1.05, 0.0, 1.0);

  // Primary directional sun + subtle warm/cool hemisphere sky fill
  vec3 L = normalize(vec3(
    sin(uSunAzRad) * cos(uSunAltRad),
    cos(uSunAzRad) * cos(uSunAltRad),
    sin(uSunAltRad)
  ));
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 H = normalize(L + V);

  float ndotl = clamp(dot(N, L), 0.0, 1.0);
  // Secondary soft bounce light from opposite side so back-slopes never go flat black
  float backFill = clamp(dot(N, normalize(vec3(-L.x, -L.y, 0.65))), 0.0, 1.0);
  float spec = pow(clamp(dot(N, H), 0.0, 1.0), 22.0) * 0.16;

  float lit = mix(
    1.0,
    0.42 + 0.72 * ndotl + 0.14 * backFill + spec,
    clamp(uSunStrength, 0.0, 1.5)
  );
  // Subtle slope-crease darkening makes subtle earthworks, pits, and banks stand out
  float slopeAccent = mix(1.0, 1.0 - slopeNorm * 0.24, clamp(uSunStrength, 0.0, 1.2));

  vec3 baseCol = vec3(0.8);
  if (uColorMode == 0) {
    baseCol = rampRelief(tZ);
  } else if (uColorMode == 1) {
    // Crisp bright silver/clay FugroViewer TIN style
    baseCol = mix(vec3(0.76, 0.79, 0.83), vec3(0.95, 0.96, 0.98), tZ);
  } else if (uColorMode == 2) {
    baseCol = rampCividis(tZ);
  } else if (uColorMode == 3) {
    baseCol = rampTurboBright(tZ);
  } else if (uColorMode == 4) {
    baseCol = rampRelief(tZ);
  } else if (uColorMode == 5) {
    baseCol = mix(vec3(0.50), vec3(0.92), tZ);
  } else {
    baseCol = mix(vec3(0.76, 0.58, 0.36), vec3(0.96, 0.82, 0.56), tZ);
  }

  vec3 shaded = baseCol * lit * slopeAccent * uBrightness;
  fragColor = vec4(clamp(shaded, 0.0, 1.0), 1.0);
}
`;

const FULLSCREEN_VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const EDL_FS = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uColorTex;
uniform sampler2D uDepthTex;
uniform vec2 uTexelSize;
uniform float uNear;
uniform float uFar;
uniform float uEdlStrength;
uniform float uEdlRadius;
uniform int uEdlEnabled;

out vec4 fragColor;

float linearLogDepth(float d) {
  float z = d * 2.0 - 1.0;
  float lin = (2.0 * uNear * uFar) / max(uFar + uNear - z * (uFar - uNear), 1e-5);
  return log2(max(lin, 1e-4));
}

void main() {
  vec4 col = texture(uColorTex, vUv);
  float dCenter = texture(uDepthTex, vUv).r;

  if (dCenter >= 0.99999) {
    // Refined twilight slate sky gradient for clearer terrain silhouette contrast
    vec3 bgBottom = vec3(0.095, 0.130, 0.185);
    vec3 bgTop = vec3(0.042, 0.062, 0.095);
    fragColor = vec4(mix(bgBottom, bgTop, vUv.y), 1.0);
    return;
  }

  if (uEdlEnabled == 0 || uEdlStrength <= 0.001) {
    fragColor = vec4(col.rgb, 1.0);
    return;
  }

  float logCenter = linearLogDepth(dCenter);
  float sum = 0.0;
  float count = 0.0;

  const vec2 offsets[8] = vec2[8](
    vec2( 1.0,  0.0), vec2(-1.0,  0.0),
    vec2( 0.0,  1.0), vec2( 0.0, -1.0),
    vec2( 0.7071,  0.7071), vec2(-0.7071,  0.7071),
    vec2( 0.7071, -0.7071), vec2(-0.7071, -0.7071)
  );

  for (int i = 0; i < 8; i++) {
    vec2 uvN = vUv + offsets[i] * uTexelSize * uEdlRadius;
    float dN = texture(uDepthTex, uvN).r;
    if (dN < 0.99999) {
      float logN = linearLogDepth(dN);
      sum += max(0.0, logCenter - logN);
      count += 1.0;
    }
  }

  float response = (count > 0.0) ? (sum / count) : 0.0;
  // Lifted shadow floor (0.32) keeps steep crevices legible instead of crushed black
  float shade = exp(-response * 260.0 * uEdlStrength);
  fragColor = vec4(col.rgb * clamp(shade, 0.32, 1.0), 1.0);
}
`;

const PICK_FS = `#version 300 es
precision highp float;
uniform sampler2D uDepthTex;
uniform vec2 uPickUv;
out vec4 fragColor;

void main() {
  float d = texture(uDepthTex, uPickUv).r;
  if (d >= 0.99999) {
    fragColor = vec4(0.0, 0.0, 0.0, 0.0);
    return;
  }
  float scaled = clamp(d, 0.0, 1.0) * 16777215.0;
  float r = floor(scaled / 65536.0);
  float rem = scaled - r * 65536.0;
  float g = floor(rem / 256.0);
  float b = floor(rem - g * 256.0);
  fragColor = vec4(r / 255.0, g / 255.0, b / 255.0, 1.0);
}
`;

const LINE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
uniform float uZScale;
void main() {
  gl_Position = uViewProj * vec4(aPos.x, aPos.y, aPos.z * uZScale, 1.0);
}
`;

const LINE_FS = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 fragColor;
void main() {
  fragColor = uColor;
}
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Shader compile error: ${log}`);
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
    throw new Error(`Program link error: ${log}`);
  }
  return prog;
}

function extractFrustumPlanes(m) {
  const planes = [
    [m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]],
    [m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]],
    [m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]],
    [m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]],
    [m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]],
    [m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]],
  ];
  for (let i = 0; i < 6; i++) {
    const p = planes[i];
    const len = Math.hypot(p[0], p[1], p[2]) || 1;
    p[0] /= len;
    p[1] /= len;
    p[2] /= len;
    p[3] /= len;
  }
  return planes;
}

function aabbInFrustum(planes, minX, maxX, minY, maxY, minZ, maxZ) {
  for (let i = 0; i < 6; i++) {
    const p = planes[i];
    const px = p[0] >= 0 ? maxX : minX;
    const py = p[1] >= 0 ? maxY : minY;
    const pz = p[2] >= 0 ? maxZ : minZ;
    if (p[0] * px + p[1] * py + p[2] * pz + p[3] < 0) return false;
  }
  return true;
}

function distPointToAABB(cx, cy, cz, minX, maxX, minY, maxY, minZ, maxZ) {
  const dx = cx < minX ? minX - cx : cx > maxX ? cx - maxX : 0;
  const dy = cy < minY ? minY - cy : cy > maxY ? cy - maxY : 0;
  const dz = cz < minZ ? minZ - cz : cz > maxZ ? cz - maxZ : 0;
  return Math.hypot(dx, dy, dz);
}

export class PointCloudRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", {
      antialias: false,
      alpha: false,
      depth: true,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    });
    if (!gl) {
      throw new Error("WebGL2 is required but not available in this browser.");
    }
    this.gl = gl;

    this.pointProg = linkProgram(gl, POINT_VS, POINT_FS);
    this.meshProg = linkProgram(gl, MESH_VS, MESH_FS);
    this.edlProg = linkProgram(gl, FULLSCREEN_VS, EDL_FS);
    this.pickProg = linkProgram(gl, FULLSCREEN_VS, PICK_FS);
    this.lineProg = linkProgram(gl, LINE_VS, LINE_FS);

    this.uPoint = {
      viewProj: gl.getUniformLocation(this.pointProg, "uViewProj"),
      camPos: gl.getUniformLocation(this.pointProg, "uCamPos"),
      zScale: gl.getUniformLocation(this.pointProg, "uZScale"),
      pointSize: gl.getUniformLocation(this.pointProg, "uPointSize"),
      minZ: gl.getUniformLocation(this.pointProg, "uMinZ"),
      maxZ: gl.getUniformLocation(this.pointProg, "uMaxZ"),
      intMin: gl.getUniformLocation(this.pointProg, "uIntMin"),
      intMax: gl.getUniformLocation(this.pointProg, "uIntMax"),
      brightness: gl.getUniformLocation(this.pointProg, "uBrightness"),
      colorMode: gl.getUniformLocation(this.pointProg, "uColorMode"),
      attenuate: gl.getUniformLocation(this.pointProg, "uAttenuate"),
    };

    this.uMesh = {
      viewProj: gl.getUniformLocation(this.meshProg, "uViewProj"),
      camPos: gl.getUniformLocation(this.meshProg, "uCamPos"),
      zScale: gl.getUniformLocation(this.meshProg, "uZScale"),
      minZ: gl.getUniformLocation(this.meshProg, "uMinZ"),
      maxZ: gl.getUniformLocation(this.meshProg, "uMaxZ"),
      brightness: gl.getUniformLocation(this.meshProg, "uBrightness"),
      sunStrength: gl.getUniformLocation(this.meshProg, "uSunStrength"),
      sunAzRad: gl.getUniformLocation(this.meshProg, "uSunAzRad"),
      sunAltRad: gl.getUniformLocation(this.meshProg, "uSunAltRad"),
      colorMode: gl.getUniformLocation(this.meshProg, "uColorMode"),
    };

    this.uEdl = {
      colorTex: gl.getUniformLocation(this.edlProg, "uColorTex"),
      depthTex: gl.getUniformLocation(this.edlProg, "uDepthTex"),
      texelSize: gl.getUniformLocation(this.edlProg, "uTexelSize"),
      near: gl.getUniformLocation(this.edlProg, "uNear"),
      far: gl.getUniformLocation(this.edlProg, "uFar"),
      edlStrength: gl.getUniformLocation(this.edlProg, "uEdlStrength"),
      edlRadius: gl.getUniformLocation(this.edlProg, "uEdlRadius"),
      edlEnabled: gl.getUniformLocation(this.edlProg, "uEdlEnabled"),
    };

    this.uPick = {
      depthTex: gl.getUniformLocation(this.pickProg, "uDepthTex"),
      pickUv: gl.getUniformLocation(this.pickProg, "uPickUv"),
    };

    this.uLine = {
      viewProj: gl.getUniformLocation(this.lineProg, "uViewProj"),
      zScale: gl.getUniformLocation(this.lineProg, "uZScale"),
      color: gl.getUniformLocation(this.lineProg, "uColor"),
    };

    this.emptyVao = gl.createVertexArray();

    this.lineVao = gl.createVertexArray();
    this.lineVbo = gl.createBuffer();
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);

    this.fbo = null;
    this.colorTex = null;
    this.depthTex = null;
    this.fboW = 0;
    this.fboH = 0;
    this.dpr = 1;

    // 1x1 pick FBO
    this.pickFbo = gl.createFramebuffer();
    this.pickTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.pickTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.pickTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.tiles = [];
    this.measurePoints = [];
    this.waypoints = []; // [{ lx, ly, localZ, name }]
    this.lastRenderedPoints = 0;
    this.lastRenderedTris = 0;
    this.lastVisibleSubtiles = 0;

    this.settings = {
      surfaceMode: "hybrid", // "hybrid" (Polygons + Points) | "mesh" (Solid Polygons) | "points"
      colorMode: 0,          // 0 Relief, 1 Shaded Silver, 2 Cividis, 3 Turbo Bright, 4 Elev+Int, 5 Intensity, 6 Class
      pointSize: 2.5,
      zScale: 1.0,
      brightness: 1.12,
      sunStrength: 1.0,
      sunAzDeg: 315,
      sunAltDeg: 38,
      pointBudget: 3_000_000,
      edlEnabled: true,
      edlStrength: 0.65,
      edlRadius: 1.35,
      showGround: true,
      showCanopy: false,
      showTileBounds: true,
      attenuate: true,
      minZ: 0,
      maxZ: 100,
      intMin: 0,
      intMax: 20000,
    };

    this.resize();
  }

  resize() {
    const gl = this.gl;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    if (this.fboW === w && this.fboH === h && this.fbo) return;

    this.fboW = w;
    this.fboH = h;
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    if (this.colorTex) gl.deleteTexture(this.colorTex);
    if (this.depthTex) gl.deleteTexture(this.depthTex);

    this.colorTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.depthTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.depthTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.DEPTH_COMPONENT24,
      w,
      h,
      0,
      gl.DEPTH_COMPONENT,
      gl.UNSIGNED_INT,
      null
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.colorTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depthTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // Build a continuous void-filled 3D triangle polygon mesh from the tile's bare-earth DEM
  _buildTerrainMesh(dem) {
    if (!dem || !dem.buffer || dem.width < 2 || dem.height < 2) return null;
    const gl = this.gl;
    const src = new Float32Array(dem.buffer);
    const dw = dem.width;
    const dh = dem.height;
    const b = dem.bounds;
    const spanX = Math.max(b.maxX - b.minX, 1e-3);
    const spanY = Math.max(b.maxY - b.minY, 1e-3);

    // Crisp 384x384 quad mesh (~295K triangles per tile, ~3.25 ft spacing on Ohio tiles)
    const maxSegs = 384;
    const segX = Math.min(maxSegs, dw - 1);
    const segY = Math.min(maxSegs, dh - 1);
    const vxCount = segX + 1;
    const vyCount = segY + 1;
    const numVerts = vxCount * vyCount;

    const verts = new Float32Array(numVerts * 5); // x, y, z, dzdx, dzdy
    const stepXWorld = spanX / segX;
    const stepYWorld = spanY / segY;

    const sampleDem = (fx, fy) => {
      const cx = Math.max(0, Math.min(dw - 1, fx));
      const cy = Math.max(0, Math.min(dh - 1, fy));
      const x0 = Math.floor(cx);
      const y0 = Math.floor(cy);
      const x1 = Math.min(dw - 1, x0 + 1);
      const y1 = Math.min(dh - 1, y0 + 1);
      const tx = cx - x0;
      const ty = cy - y0;
      const r0 = y0 * dw;
      const r1 = y1 * dw;
      const z00 = src[r0 + x0];
      const z10 = src[r0 + x1];
      const z01 = src[r1 + x0];
      const z11 = src[r1 + x1];
      const top = z00 + (z10 - z00) * tx;
      const bot = z01 + (z11 - z01) * tx;
      return top + (bot - top) * ty;
    };

    let minZ = Infinity;
    let maxZ = -Infinity;
    let ptr = 0;

    for (let gy = 0; gy < vyCount; gy++) {
      const v = gy / segY;
      const wy = b.minY + v * spanY;
      const fy = v * (dh - 1);
      for (let gx = 0; gx < vxCount; gx++) {
        const u = gx / segX;
        const wx = b.minX + u * spanX;
        const fx = u * (dw - 1);
        const wz = sampleDem(fx, fy);

        // High-res central-difference gradients from the underlying 1600x1600 DEM
        const zL = sampleDem(fx - 1.25, fy);
        const zR = sampleDem(fx + 1.25, fy);
        const zD = sampleDem(fx, fy - 1.25);
        const zU = sampleDem(fx, fy + 1.25);
        const dzdx = (zR - zL) / Math.max(2.5 * dem.cellSizeX, 1e-4);
        const dzdy = (zU - zD) / Math.max(2.5 * dem.cellSizeY, 1e-4);

        verts[ptr++] = wx;
        verts[ptr++] = wy;
        verts[ptr++] = wz;
        verts[ptr++] = dzdx;
        verts[ptr++] = dzdy;

        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
    }

    const numIndices = segX * segY * 6;
    const indices = new Uint32Array(numIndices);
    let ip = 0;
    for (let gy = 0; gy < segY; gy++) {
      const r0 = gy * vxCount;
      const r1 = (gy + 1) * vxCount;
      for (let gx = 0; gx < segX; gx++) {
        const i00 = r0 + gx;
        const i10 = i00 + 1;
        const i01 = r1 + gx;
        const i11 = i01 + 1;
        // Two counter-clockwise triangles per quad
        indices[ip++] = i00;
        indices[ip++] = i10;
        indices[ip++] = i11;
        indices[ip++] = i00;
        indices[ip++] = i11;
        indices[ip++] = i01;
      }
    }

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, MESH_STRIDE, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, MESH_STRIDE, 12);

    gl.bindVertexArray(null);

    return {
      vao,
      vbo,
      ibo,
      indexCount: numIndices,
      triCount: segX * segY * 2,
      bounds: { minX: b.minX, maxX: b.maxX, minY: b.minY, maxY: b.maxY, minZ, maxZ },
    };
  }

  _uploadSubtile(chunk) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, chunk.buffer, gl.STATIC_DRAW);

    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, POINT_STRIDE, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.UNSIGNED_SHORT, false, POINT_STRIDE, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.UNSIGNED_BYTE, false, POINT_STRIDE, 14);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.UNSIGNED_BYTE, false, POINT_STRIDE, 15);

    gl.bindVertexArray(null);

    const b = chunk.bounds;
    const radius = Math.hypot(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ) * 0.5;
    return {
      vao,
      vbo,
      count: chunk.count,
      bounds: b,
      radius: Math.max(radius, 10),
    };
  }

  addTile(tilePayload) {
    const groundSubtiles = tilePayload.groundSubtiles.map((c) => this._uploadSubtile(c));
    const canopySubtiles = tilePayload.canopySubtiles.map((c) => this._uploadSubtile(c));
    const mesh = this._buildTerrainMesh(tilePayload.dem);

    const tile = {
      id: tilePayload.id,
      name: tilePayload.name,
      visible: true,
      header: tilePayload.header,
      stats: tilePayload.stats,
      groundSubtiles,
      canopySubtiles,
      dem: tilePayload.dem || null,
      mesh,
    };
    this.tiles.push(tile);
    this.recomputeGlobalRanges();
    return tile;
  }

  removeTile(tileId) {
    const idx = this.tiles.findIndex((t) => t.id === tileId);
    if (idx === -1) return;
    const tile = this.tiles[idx];
    const gl = this.gl;
    for (const s of tile.groundSubtiles) {
      gl.deleteBuffer(s.vbo);
      gl.deleteVertexArray(s.vao);
    }
    for (const s of tile.canopySubtiles) {
      gl.deleteBuffer(s.vbo);
      gl.deleteVertexArray(s.vao);
    }
    if (tile.mesh) {
      gl.deleteBuffer(tile.mesh.vbo);
      gl.deleteBuffer(tile.mesh.ibo);
      gl.deleteVertexArray(tile.mesh.vao);
    }
    this.tiles.splice(idx, 1);
    this.recomputeGlobalRanges();
  }

  clearAllTiles() {
    while (this.tiles.length > 0) {
      this.removeTile(this.tiles[0].id);
    }
    this.measurePoints = [];
  }

  recomputeGlobalRanges() {
    if (this.tiles.length === 0) return;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let intMin = Infinity;
    let intMax = -Infinity;

    for (const t of this.tiles) {
      if (!t.visible) continue;
      const b = t.header.localBounds;
      // Use robust 2%-98% bare-earth percentiles when trees are off so colors pop across actual terrain
      const loZ = this.settings.showCanopy
        ? b.allMinZ
        : (typeof t.stats.zP2 === "number" ? t.stats.zP2 : b.minZ);
      const hiZ = this.settings.showCanopy
        ? b.allMaxZ
        : (typeof t.stats.zP98 === "number" ? t.stats.zP98 : b.maxZ);
      if (loZ < minZ) minZ = loZ;
      if (hiZ > maxZ) maxZ = hiZ;
      if (t.stats.intP2 < intMin) intMin = t.stats.intP2;
      if (t.stats.intP98 > intMax) intMax = t.stats.intP98;
    }
    if (isFinite(minZ) && isFinite(maxZ)) {
      this.settings.minZ = minZ;
      this.settings.maxZ = Math.max(maxZ, minZ + 1);
    }
    if (isFinite(intMin) && isFinite(intMax)) {
      this.settings.intMin = intMin;
      this.settings.intMax = Math.max(intMax, intMin + 1);
    }
  }

  getSceneBounds() {
    if (this.tiles.length === 0) return null;
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (const t of this.tiles) {
      const b = t.header.localBounds;
      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxY > maxY) maxY = b.maxY;
      if (b.minZ < minZ) minZ = b.minZ;
      if (b.maxZ > maxZ) maxZ = b.maxZ;
    }
    return { minX, maxX, minY, maxY, minZ, maxZ };
  }

  render(camera) {
    this.resize();
    const gl = this.gl;
    const s = this.settings;
    const w = this.fboW;
    const h = this.fboH;
    const aspect = w / Math.max(1, h);

    const { viewProj, near, far, camPos } = camera.getMatrices(aspect);
    const planes = extractFrustumPlanes(viewProj);

    const drawMesh = s.showGround && (s.surfaceMode === "hybrid" || s.surfaceMode === "mesh");
    const drawGroundPoints = s.showGround && (s.surfaceMode === "hybrid" || s.surfaceMode === "points");
    const drawCanopyPoints = s.showCanopy;

    // --- PASS 1: Render Solid Polygon Mesh + Progressive-LOD Points into Color + 24-bit Depth FBO ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clearDepth(1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 1A. Solid Bare-Earth Polygon Terrain Mesh (fills 100% of blank voids!)
    let drawnTris = 0;
    if (drawMesh && this.tiles.length > 0) {
      if (drawGroundPoints) {
        // Subtle depth push so bare-earth LiDAR points sit crisply on top of polygons with zero Z-fighting
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.5, 2.5);
      }

      gl.useProgram(this.meshProg);
      gl.uniformMatrix4fv(this.uMesh.viewProj, false, viewProj);
      gl.uniform3f(this.uMesh.camPos, camPos[0], camPos[1], camPos[2]);
      gl.uniform1f(this.uMesh.zScale, s.zScale);
      gl.uniform1f(this.uMesh.minZ, s.minZ);
      gl.uniform1f(this.uMesh.maxZ, s.maxZ);
      gl.uniform1f(this.uMesh.brightness, s.brightness);
      gl.uniform1f(this.uMesh.sunStrength, s.sunStrength);
      gl.uniform1f(this.uMesh.sunAzRad, (s.sunAzDeg * Math.PI) / 180);
      gl.uniform1f(this.uMesh.sunAltRad, (s.sunAltDeg * Math.PI) / 180);
      gl.uniform1i(this.uMesh.colorMode, s.colorMode);

      for (const tile of this.tiles) {
        if (!tile.visible || !tile.mesh) continue;
        const b = tile.mesh.bounds;
        if (!aabbInFrustum(planes, b.minX, b.maxX, b.minY, b.maxY, b.minZ * s.zScale, b.maxZ * s.zScale)) {
          continue;
        }
        gl.bindVertexArray(tile.mesh.vao);
        gl.drawElements(gl.TRIANGLES, tile.mesh.indexCount, gl.UNSIGNED_INT, 0);
        drawnTris += tile.mesh.triCount;
      }
      gl.bindVertexArray(null);
      if (drawGroundPoints) {
        gl.disable(gl.POLYGON_OFFSET_FILL);
      }
    }

    // 1B. Progressive-LOD LiDAR Points
    const candidates = [];
    let totalWeight = 0;
    let totalAvail = 0;

    if (drawGroundPoints || drawCanopyPoints) {
      for (const tile of this.tiles) {
        if (!tile.visible) continue;

        const lists = [];
        if (drawGroundPoints) lists.push({ list: tile.groundSubtiles, bias: 1.0 });
        if (drawCanopyPoints) lists.push({ list: tile.canopySubtiles, bias: 0.75 });

        for (const { list, bias } of lists) {
          for (const sub of list) {
            const b = sub.bounds;
            const bMinZ = b.minZ * s.zScale;
            const bMaxZ = b.maxZ * s.zScale;
            if (!aabbInFrustum(planes, b.minX, b.maxX, b.minY, b.maxY, bMinZ, bMaxZ)) {
              continue;
            }
            const d = distPointToAABB(
              camPos[0],
              camPos[1],
              camPos[2],
              b.minX,
              b.maxX,
              b.minY,
              b.maxY,
              bMinZ,
              bMaxZ
            );
            const weight = bias * (sub.radius / Math.max(d, 35.0));
            candidates.push({ sub, weight, drawCount: sub.count });
            totalWeight += weight;
            totalAvail += sub.count;
          }
        }
      }
    }

    const budget = s.pointBudget;
    if (totalAvail > budget && totalWeight > 0) {
      let remainingBudget = budget;
      let remainingWeight = totalWeight;
      const locked = new Uint8Array(candidates.length);

      for (let pass = 0; pass < 3; pass++) {
        let changed = false;
        for (let i = 0; i < candidates.length; i++) {
          if (locked[i]) continue;
          const c = candidates[i];
          const share = Math.floor((c.weight / Math.max(remainingWeight, 1e-6)) * remainingBudget);
          if (share >= c.sub.count) {
            c.drawCount = c.sub.count;
            remainingBudget -= c.sub.count;
            remainingWeight -= c.weight;
            locked[i] = 1;
            changed = true;
          } else {
            c.drawCount = Math.max(Math.min(2000, c.sub.count), share);
          }
        }
        if (!changed || remainingBudget <= 0) break;
      }
    }

    let drawnPts = 0;
    if (candidates.length > 0) {
      gl.useProgram(this.pointProg);
      gl.uniformMatrix4fv(this.uPoint.viewProj, false, viewProj);
      gl.uniform3f(this.uPoint.camPos, camPos[0], camPos[1], camPos[2]);
      gl.uniform1f(this.uPoint.zScale, s.zScale);
      gl.uniform1f(this.uPoint.pointSize, s.pointSize * this.dpr);
      gl.uniform1f(this.uPoint.minZ, s.minZ);
      gl.uniform1f(this.uPoint.maxZ, s.maxZ);
      gl.uniform1f(this.uPoint.intMin, s.intMin);
      gl.uniform1f(this.uPoint.intMax, s.intMax);
      gl.uniform1f(this.uPoint.brightness, s.brightness);
      gl.uniform1i(this.uPoint.colorMode, s.colorMode);
      gl.uniform1i(this.uPoint.attenuate, s.attenuate ? 1 : 0);

      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        if (c.drawCount <= 0) continue;
        gl.bindVertexArray(c.sub.vao);
        gl.drawArrays(gl.POINTS, 0, c.drawCount);
        drawnPts += c.drawCount;
      }
      gl.bindVertexArray(null);
    }

    this.lastRenderedPoints = drawnPts;
    this.lastRenderedTris = drawnTris;
    this.lastVisibleSubtiles = candidates.length;

    // --- PASS 2: Eye-Dome Lighting + Sky Background ---
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);

    gl.useProgram(this.edlProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.uniform1i(this.uEdl.colorTex, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.depthTex);
    gl.uniform1i(this.uEdl.depthTex, 1);

    gl.uniform2f(this.uEdl.texelSize, 1.0 / w, 1.0 / h);
    gl.uniform1f(this.uEdl.near, near);
    gl.uniform1f(this.uEdl.far, far);
    gl.uniform1f(this.uEdl.edlStrength, s.edlStrength);
    gl.uniform1f(this.uEdl.edlRadius, s.edlRadius * this.dpr);
    gl.uniform1i(this.uEdl.edlEnabled, s.edlEnabled ? 1 : 0);

    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    // --- PASS 3: Optional Tile Outlines & Measurement Overlay ---
    if (s.showTileBounds && this.tiles.length > 0) {
      const verts = [];
      for (const t of this.tiles) {
        if (!t.visible) continue;
        const b = t.header.localBounds;
        const z = b.minZ;
        verts.push(
          b.minX, b.minY, z, b.maxX, b.minY, z,
          b.maxX, b.minY, z, b.maxX, b.maxY, z,
          b.maxX, b.maxY, z, b.minX, b.maxY, z,
          b.minX, b.maxY, z, b.minX, b.minY, z
        );
      }
      if (verts.length > 0) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(this.lineProg);
        gl.uniformMatrix4fv(this.uLine.viewProj, false, viewProj);
        gl.uniform1f(this.uLine.zScale, s.zScale);
        gl.uniform4f(this.uLine.color, 0.35, 0.82, 1.0, 0.50);
        gl.bindVertexArray(this.lineVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STREAM_DRAW);
        gl.drawArrays(gl.LINES, 0, verts.length / 3);
        gl.bindVertexArray(null);
        gl.disable(gl.BLEND);
      }
    }

    if (this.measurePoints.length > 0) {
      const mVerts = [];
      const pinH = 22.0 / Math.max(0.25, s.zScale);
      for (const p of this.measurePoints) {
        mVerts.push(p[0], p[1], p[2], p[0], p[1], p[2] + pinH);
        mVerts.push(p[0] - 8, p[1], p[2], p[0] + 8, p[1], p[2]);
        mVerts.push(p[0], p[1] - 8, p[2], p[0], p[1] + 8, p[2]);
      }
      if (this.measurePoints.length === 2) {
        const a = this.measurePoints[0];
        const b = this.measurePoints[1];
        mVerts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      }
      gl.useProgram(this.lineProg);
      gl.uniformMatrix4fv(this.uLine.viewProj, false, viewProj);
      gl.uniform1f(this.uLine.zScale, s.zScale);
      gl.uniform4f(this.uLine.color, 1.0, 0.85, 0.2, 1.0);
      gl.bindVertexArray(this.lineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mVerts), gl.STREAM_DRAW);
      gl.drawArrays(gl.LINES, 0, mVerts.length / 3);
      gl.bindVertexArray(null);
    }

    // 3D Waypoint Pin Markers (bright emerald spikes visible while flying)
    if (this.waypoints.length > 0) {
      const wVerts = [];
      const pinH = 32.0 / Math.max(0.25, s.zScale);
      const r = 7.0;
      for (const wp of this.waypoints) {
        const x = wp.lx, y = wp.ly, z = wp.localZ;
        const topZ = z + pinH;
        // Stem + diamond flag at top
        wVerts.push(x, y, z, x, y, topZ);
        wVerts.push(x - r, y, topZ, x, y + r, topZ);
        wVerts.push(x, y + r, topZ, x + r, y, topZ);
        wVerts.push(x + r, y, topZ, x, y - r, topZ);
        wVerts.push(x, y - r, topZ, x - r, y, topZ);
        // Base cross
        wVerts.push(x - 6, y, z, x + 6, y, z);
        wVerts.push(x, y - 6, z, x, y + 6, z);
      }
      gl.useProgram(this.lineProg);
      gl.uniformMatrix4fv(this.uLine.viewProj, false, viewProj);
      gl.uniform1f(this.uLine.zScale, s.zScale);
      gl.uniform4f(this.uLine.color, 0.20, 0.92, 0.65, 1.0);
      gl.bindVertexArray(this.lineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(wVerts), gl.STREAM_DRAW);
      gl.drawArrays(gl.LINES, 0, wVerts.length / 3);
      gl.bindVertexArray(null);
    }
  }

  pickAt(clientX, clientY, camera) {
    if (!this.depthTex || this.tiles.length === 0) return null;
    const rect = this.canvas.getBoundingClientRect();
    const u = (clientX - rect.left) / Math.max(1, rect.width);
    const v = 1.0 - (clientY - rect.top) / Math.max(1, rect.height);
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;

    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
    gl.viewport(0, 0, 1, 1);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.pickProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.depthTex);
    gl.uniform1i(this.uPick.depthTex, 0);
    gl.uniform2f(this.uPick.pickUv, u, v);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    const px = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    if (px[3] === 0) return null;
    const depth = (px[0] * 65536 + px[1] * 256 + px[2]) / 16777215.0;

    const aspect = this.fboW / Math.max(1, this.fboH);
    const { invViewProj } = camera.getMatrices(aspect);
    const ndcX = u * 2.0 - 1.0;
    const ndcY = v * 2.0 - 1.0;
    const ndcZ = depth * 2.0 - 1.0;

    const m = invViewProj;
    const wx = m[0] * ndcX + m[4] * ndcY + m[8] * ndcZ + m[12];
    const wy = m[1] * ndcX + m[5] * ndcY + m[9] * ndcZ + m[13];
    const wz = m[2] * ndcX + m[6] * ndcY + m[10] * ndcZ + m[14];
    const ww = m[3] * ndcX + m[7] * ndcY + m[11] * ndcZ + m[15];
    if (Math.abs(ww) < 1e-8) return null;

    return [wx / ww, wy / ww, (wz / ww) / this.settings.zScale];
  }
}
