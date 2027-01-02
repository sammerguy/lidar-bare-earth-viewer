// Z-Up 3D Camera supporting both Fly Mode (WASD + Mouse Look / Mobile Thumb Pad)
// and Orbit Mode (Drag Orbit / Right-Drag Pan / Wheel Zoom / 2-Finger Pinch & Pan).

function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const nf = 1.0 / (near - far);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1.0;
  out[14] = 2.0 * far * near * nf;
  return out;
}

function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let zlen = Math.hypot(zx, zy, zz) || 1;
  zx /= zlen; zy /= zlen; zz /= zlen;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xlen = Math.hypot(xx, xy, xz);
  if (xlen < 1e-6) {
    xx = 1; xy = 0; xz = 0;
  } else {
    xx /= xlen; xy /= xlen; xz /= xlen;
  }

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  const out = new Float32Array(16);
  out[0] = xx; out[4] = xy; out[8] = xz; out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[1] = yx; out[5] = yy; out[9] = yz; out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[2] = zx; out[6] = zy; out[10] = zz; out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[3] = 0;  out[7] = 0;  out[11] = 0;  out[15] = 1;
  return out;
}

function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    out[c * 4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function mat4Invert(a) {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  const out = new Float32Array(16);
  if (!det) return out;
  det = 1.0 / det;

  out[0]  = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  out[1]  = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2]  = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  out[3]  = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4]  = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  out[5]  = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6]  = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  out[7]  = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8]  = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  out[9]  = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return out;
}

export class SceneCamera {
  constructor(canvas, onModeChange, onSpeedChange) {
    this.canvas = canvas;
    this.onModeChange = onModeChange;
    this.onSpeedChange = onSpeedChange;

    this.mode = "fly"; // "fly" | "orbit"
    this.enabled = true;
    this.fovDeg = 55;
    this.near = 2.0;
    this.far = 35000.0;

    // Fly state (Z-up: X=East, Y=North, Z=Up)
    // yaw = 0 looks North (+Y), yaw = PI/2 looks East (+X)
    this.pos = [0, -900, 520];
    this.yaw = 0;
    this.pitch = -0.45;
    this.flySpeed = 350; // units per second

    // Orbit state
    this.target = [0, 0, 50];
    this.orbitDist = 1100;

    this.keys = new Set();
    this.dragging = false;
    this.dragButton = 0;
    this.lastX = 0;
    this.lastY = 0;
    this.dragMoved = 0;

    // Touch pinch/pan state
    this.touches = new Map();
    this.lastPinchDist = 0;
    this.lastPinchMidX = 0;
    this.lastPinchMidY = 0;

    // Virtual mobile flight pad state (fwd, right, up in [-1..1])
    this.virtualMove = { fwd: 0, right: 0, up: 0 };
    this._smoothVirtual = { fwd: 0, right: 0, up: 0 };
    this.getTerrainZAt = null; // Optional callback (lx, ly) => localZ (unscaled)
    this.getZScale = () => 1.0;

    this._bindEvents();
  }

  setMode(nextMode) {
    if (nextMode === this.mode) return;
    if (nextMode === "orbit") {
      // Place orbit pivot directly ahead of fly camera
      const fwd = this.getForward();
      const dist = Math.max(120, Math.min(this.orbitDist, 2200));
      this.target = [
        this.pos[0] + fwd[0] * dist,
        this.pos[1] + fwd[1] * dist,
        this.pos[2] + fwd[2] * dist,
      ];
      this.orbitDist = dist;
    } else {
      // Sync fly pos from orbit
      this._syncOrbitPos();
    }
    this.mode = nextMode;
    if (this.onModeChange) this.onModeChange(this.mode);
  }

  getForward() {
    const cp = Math.cos(this.pitch);
    return [
      Math.sin(this.yaw) * cp,
      Math.cos(this.yaw) * cp,
      Math.sin(this.pitch),
    ];
  }

  getRight() {
    return [Math.cos(this.yaw), -Math.sin(this.yaw), 0];
  }

  _syncOrbitPos() {
    const fwd = this.getForward();
    this.pos = [
      this.target[0] - fwd[0] * this.orbitDist,
      this.target[1] - fwd[1] * this.orbitDist,
      this.target[2] - fwd[2] * this.orbitDist,
    ];
  }

  fitBounds(bounds, preset = "iso", zScale = 1.0) {
    if (!bounds) return;
    const cx = (bounds.minX + bounds.maxX) * 0.5;
    const cy = (bounds.minY + bounds.maxY) * 0.5;
    const cz = ((bounds.minZ + bounds.maxZ) * 0.5) * zScale;
    const sx = bounds.maxX - bounds.minX;
    const sy = bounds.maxY - bounds.minY;
    const sz = Math.max(20, (bounds.maxZ - bounds.minZ) * zScale);
    const radius = Math.max(150, Math.hypot(sx, sy, sz) * 0.5);

    this.target = [cx, cy, cz];
    this.far = Math.max(35000, radius * 25);
    this.near = Math.max(1.0, radius * 0.002);
    this.flySpeed = Math.round(Math.max(80, Math.min(2000, radius * 0.45)));
    if (this.onSpeedChange) this.onSpeedChange(this.flySpeed);

    if (preset === "top") {
      this.yaw = 0;
      this.pitch = -1.55;
      this.orbitDist = radius * 2.15;
    } else if (preset === "low") {
      this.yaw = 0.55;
      this.pitch = -0.22;
      this.orbitDist = radius * 1.15;
    } else {
      // Isometric 3D view
      this.yaw = 0.62;
      this.pitch = -0.58;
      this.orbitDist = radius * 1.85;
    }
    this._syncOrbitPos();
  }

  // Smoothly jump 3D camera to hover right above and look at a specific local point (e.g. from 2D Hillshade)
  flyToPoint(lx, ly, lz, dist = 260, zScale = 1.0) {
    const tz = lz * zScale;
    this.target = [lx, ly, tz];
    this.orbitDist = Math.max(80, Math.min(2500, dist));
    this.pitch = -0.62;
    this._syncOrbitPos();
  }

  setGroundSampler(fn, zScaleFn) {
    this.getTerrainZAt = typeof fn === "function" ? fn : null;
    this.getZScale = typeof zScaleFn === "function" ? zScaleFn : () => 1.0;
  }

  setVirtualMove(fwd = 0, right = 0, up = 0) {
    this.virtualMove.fwd = fwd;
    this.virtualMove.right = right;
    this.virtualMove.up = up;
  }

  _clampOrbitToTerrain() {
    if (!this.getTerrainZAt) return;
    const zScale = this.getZScale ? this.getZScale() : 1.0;
    const gz = this.getTerrainZAt(this.target[0], this.target[1]);
    if (gz !== null && Number.isFinite(gz)) {
      const targetGroundZ = gz * zScale;
      // Gently anchor orbit pivot to the actual ground elevation so 2-finger pan never drifts into sky/underground
      this.target[2] = this.target[2] * 0.72 + targetGroundZ * 0.28;
    }
    this._syncOrbitPos();
    const camGz = this.getTerrainZAt(this.pos[0], this.pos[1]);
    if (camGz !== null && Number.isFinite(camGz)) {
      const minCamZ = camGz * zScale + 14;
      if (this.pos[2] < minCamZ) {
        this.pos[2] = minCamZ;
      }
    }
  }

  update(dt) {
    if (!this.enabled) return false;
    // Smooth virtual joystick input for fluid mobile flight
    const alpha = Math.min(1, dt * 14);
    this._smoothVirtual.fwd += (this.virtualMove.fwd - this._smoothVirtual.fwd) * alpha;
    this._smoothVirtual.right += (this.virtualMove.right - this._smoothVirtual.right) * alpha;
    this._smoothVirtual.up += (this.virtualMove.up - this._smoothVirtual.up) * alpha;

    const hasVirtual =
      Math.abs(this._smoothVirtual.fwd) > 0.01 ||
      Math.abs(this._smoothVirtual.right) > 0.01 ||
      Math.abs(this._smoothVirtual.up) > 0.01;
    if (this.keys.size === 0 && !hasVirtual) return false;
    let speed = this.flySpeed;
    if (this.keys.has("ShiftLeft") || this.keys.has("ShiftRight")) speed *= 3.0;
    if (this.keys.has("AltLeft") || this.keys.has("AltRight")) speed *= 0.25;
    const step = speed * dt;

    const fwd = this.getForward();
    const right = this.getRight();
    let dx = 0, dy = 0, dz = 0;

    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) {
      dx += fwd[0]; dy += fwd[1]; dz += fwd[2];
    }
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) {
      dx -= fwd[0]; dy -= fwd[1]; dz -= fwd[2];
    }
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) {
      dx += right[0]; dy += right[1];
    }
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) {
      dx -= right[0]; dy -= right[1];
    }
    if (this.keys.has("KeyE") || this.keys.has("Space")) {
      dz += 1;
    }
    if (this.keys.has("KeyQ") || this.keys.has("KeyC")) {
      dz -= 1;
    }

    if (hasVirtual) {
      // Virtual joystick moves forward along look ray + horizontal strafe + smooth vertical climb/descend
      dx += fwd[0] * this._smoothVirtual.fwd + right[0] * this._smoothVirtual.right;
      dy += fwd[1] * this._smoothVirtual.fwd + right[1] * this._smoothVirtual.right;
      dz += fwd[2] * this._smoothVirtual.fwd + this._smoothVirtual.up * 0.85;
    }

    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return false;
    const mag = hasVirtual && this.keys.size === 0 ? Math.min(1, len) * step * 0.85 : step;
    dx = (dx / len) * mag;
    dy = (dy / len) * mag;
    dz = (dz / len) * mag;

    if (this.mode === "fly") {
      this.pos[0] += dx;
      this.pos[1] += dy;
      this.pos[2] += dz;
    } else {
      this.target[0] += dx;
      this.target[1] += dy;
      this.target[2] += dz;
      this._syncOrbitPos();
    }
    return true;
  }

  getMatrices(aspect) {
    if (this.mode === "orbit") {
      this._syncOrbitPos();
    }
    const fwd = this.getForward();
    const eye = this.pos;
    const look = [eye[0] + fwd[0], eye[1] + fwd[1], eye[2] + fwd[2]];
    const up = Math.abs(this.pitch) > 1.54 ? [Math.sin(this.yaw), Math.cos(this.yaw), 0] : [0, 0, 1];
    const view = mat4LookAt(eye, look, up);
    const proj = mat4Perspective((this.fovDeg * Math.PI) / 180, aspect, this.near, this.far);
    const viewProj = mat4Multiply(proj, view);
    const invViewProj = mat4Invert(viewProj);
    return { view, proj, viewProj, invViewProj, near: this.near, far: this.far, camPos: eye };
  }

  _bindEvents() {
    const el = this.canvas;
    el.addEventListener("contextmenu", (e) => e.preventDefault());

    el.addEventListener("mousedown", (e) => {
      if (!this.enabled) return;
      if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
      this.dragging = true;
      this.dragButton = e.button;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.dragMoved = 0;
    });

    window.addEventListener("mousemove", (e) => {
      if (!this.enabled || !this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.dragMoved += Math.hypot(dx, dy);

      const isPan =
        this.dragButton === 2 ||
        this.dragButton === 1 ||
        (this.mode === "orbit" && e.shiftKey);

      if (this.mode === "fly" && !isPan) {
        // Free mouse-look
        this.yaw += dx * 0.0042;
        this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - dy * 0.0042));
      } else if (this.mode === "fly" && isPan) {
        // Right-drag in fly mode pans laterally/vertically
        const panScale = this.flySpeed * 0.0022;
        const right = this.getRight();
        this.pos[0] -= right[0] * dx * panScale;
        this.pos[1] -= right[1] * dx * panScale;
        this.pos[2] += dy * panScale;
      } else if (this.mode === "orbit" && !isPan) {
        this.yaw += dx * 0.0052;
        this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - dy * 0.0052));
        this._syncOrbitPos();
      } else {
        // Orbit pan
        const panScale = this.orbitDist * 0.0014;
        const right = this.getRight();
        const fwd = this.getForward();
        // Camera up vector
        const upX = right[1] * fwd[2] - right[2] * fwd[1];
        const upY = right[2] * fwd[0] - right[0] * fwd[2];
        const upZ = right[0] * fwd[1] - right[1] * fwd[0];
        this.target[0] += (-right[0] * dx + upX * dy) * panScale;
        this.target[1] += (-right[1] * dx + upY * dy) * panScale;
        this.target[2] += (-right[2] * dx + upZ * dy) * panScale;
        this._syncOrbitPos();
      }
    });

    window.addEventListener("mouseup", () => {
      this.dragging = false;
    });

    el.addEventListener(
      "wheel",
      (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        const dir = Math.sign(e.deltaY);
        if (this.mode === "orbit") {
          const factor = dir > 0 ? 1.14 : 1 / 1.14;
          this.orbitDist = Math.max(15, Math.min(25000, this.orbitDist * factor));
          this._syncOrbitPos();
        } else {
          if (e.ctrlKey || e.shiftKey) {
            // Adjust flight speed
            const factor = dir > 0 ? 0.85 : 1.18;
            this.flySpeed = Math.round(Math.max(20, Math.min(4000, this.flySpeed * factor)));
            if (this.onSpeedChange) this.onSpeedChange(this.flySpeed);
          } else {
            // Scroll zooms forward/backward along view ray in fly mode (super intuitive!)
            const fwd = this.getForward();
            const step = -dir * Math.max(25, this.flySpeed * 0.22);
            this.pos[0] += fwd[0] * step;
            this.pos[1] += fwd[1] * step;
            this.pos[2] += fwd[2] * step;
          }
        }
      },
      { passive: false }
    );

    // Touch controls (1 finger = orbit/look, 2 fingers = pinch zoom/dolly + 2-finger pan)
    el.addEventListener(
      "touchstart",
      (e) => {
        if (!this.enabled) return;
        if (this.touches.size === 0) {
          this.dragMoved = 0;
        }
        for (const t of e.changedTouches) {
          this.touches.set(t.identifier, { x: t.clientX, y: t.clientY });
        }
        if (this.touches.size === 2) {
          const pts = Array.from(this.touches.values());
          this.lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          this.lastPinchMidX = (pts[0].x + pts[1].x) * 0.5;
          this.lastPinchMidY = (pts[0].y + pts[1].y) * 0.5;
        }
      },
      { passive: true }
    );

    el.addEventListener(
      "touchmove",
      (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        if (this.touches.size === 1 && e.changedTouches.length === 1) {
          const t = e.changedTouches[0];
          const prev = this.touches.get(t.identifier);
          if (prev) {
            const dx = t.clientX - prev.x;
            const dy = t.clientY - prev.y;
            this.dragMoved += Math.hypot(dx, dy);
            if (this.mode === "orbit") {
              // Natural Google Earth grab-and-spin direction + tilt clamped above terrain horizon
              this.yaw -= dx * 0.0055;
              this.pitch = Math.max(-1.54, Math.min(-0.08, this.pitch - dy * 0.0052));
              this._clampOrbitToTerrain();
            } else {
              // Fly mode look/steer
              this.yaw += dx * 0.0046;
              this.pitch = Math.max(-1.52, Math.min(1.45, this.pitch - dy * 0.0046));
            }
            prev.x = t.clientX;
            prev.y = t.clientY;
          }
        } else if (this.touches.size === 2) {
          for (const t of e.changedTouches) {
            const prev = this.touches.get(t.identifier);
            if (prev) {
              prev.x = t.clientX;
              prev.y = t.clientY;
            }
          }
          const pts = Array.from(this.touches.values());
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          const midX = (pts[0].x + pts[1].x) * 0.5;
          const midY = (pts[0].y + pts[1].y) * 0.5;
          const delta = dist - this.lastPinchDist;
          const mdx = midX - this.lastPinchMidX;
          const mdy = midY - this.lastPinchMidY;
          this.dragMoved += Math.abs(delta) + Math.hypot(mdx, mdy);

          this.lastPinchDist = dist;
          this.lastPinchMidX = midX;
          this.lastPinchMidY = midY;

          const right = this.getRight();
          const fwd = this.getForward();

          if (this.mode === "orbit") {
            // Smooth proportional pinch zoom
            if (this.lastPinchDist > 8 && Math.abs(delta) > 0.25) {
              const prevDist = Math.max(8, dist - delta);
              const ratio = Math.max(0.75, Math.min(1.33, prevDist / dist));
              this.orbitDist = Math.max(30, Math.min(25000, this.orbitDist * ratio));
            }
            // Ground-locked horizontal XY pan across terrain surface (never drifts into sky or underground!)
            const panScale = this.orbitDist * 0.0021;
            const fwdHorizX = Math.sin(this.yaw);
            const fwdHorizY = Math.cos(this.yaw);
            this.target[0] += (-right[0] * mdx + fwdHorizX * mdy) * panScale;
            this.target[1] += (-right[1] * mdx + fwdHorizY * mdy) * panScale;
            this._clampOrbitToTerrain();
          } else {
            // Fly mode: pinch dolly + 2-finger lateral/vertical strafe
            const step = delta * Math.max(1.5, this.flySpeed * 0.008);
            const panScale = this.flySpeed * 0.0022;
            this.pos[0] += fwd[0] * step - right[0] * mdx * panScale;
            this.pos[1] += fwd[1] * step - right[1] * mdx * panScale;
            this.pos[2] += fwd[2] * step + mdy * panScale;
          }
        }
      },
      { passive: false }
    );

    const endTouch = (e) => {
      for (const t of e.changedTouches) this.touches.delete(t.identifier);
      if (this.touches.size === 2) {
        const pts = Array.from(this.touches.values());
        this.lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        this.lastPinchMidX = (pts[0].x + pts[1].x) * 0.5;
        this.lastPinchMidY = (pts[0].y + pts[1].y) * 0.5;
      }
    };
    el.addEventListener("touchend", endTouch, { passive: true });
    el.addEventListener("touchcancel", endTouch, { passive: true });

    window.addEventListener("keydown", (e) => {
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) return;
      this.keys.add(e.code);
      if (e.code === "Space") e.preventDefault();
    });
    window.addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener("blur", () => {
      this.keys.clear();
      this.dragging = false;
    });
  }
}
