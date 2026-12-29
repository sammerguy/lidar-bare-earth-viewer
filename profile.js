// Interactive FugroViewer-Style Elevation Cross-Section Chart & 2D Map Measurement Overlay

function niceStep(range, targetTicks) {
  if (range <= 0) return 1;
  const rough = range / Math.max(1, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  let step;
  if (norm <= 1.2) step = 1;
  else if (norm <= 2.5) step = 2;
  else if (norm <= 5.5) step = 5;
  else step = 10;
  return step * mag;
}

function compassDir(deg) {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(((deg % 360) / 45)) % 8];
}

export class ElevationProfileChart {
  constructor(canvas, onHoverSample) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onHoverSample = onHoverSample;

    this.profile = null;
    this.units = "ft";
    this.trueScale = false; // false = Auto-Fit vertical relief, true = 1:1 physical slope
    this.hoverIdx = -1;

    this._pad = { left: 54, right: 16, top: 14, bottom: 26 };

    const updateHoverFromClient = (clientX) => {
      if (!this.profile) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const plotW = Math.max(1, rect.width - this._pad.left - this._pad.right);
      const t = Math.max(0, Math.min(1, (x - this._pad.left) / plotW));
      const idx = Math.round(t * (this.profile.samples.length - 1));
      if (idx !== this.hoverIdx) {
        this.hoverIdx = idx;
        this.draw();
        if (this.onHoverSample) {
          this.onHoverSample(this.profile.samples[idx] || null);
        }
      }
    };

    this.canvas.addEventListener("mousemove", (e) => updateHoverFromClient(e.clientX));
    this.canvas.addEventListener("mouseleave", () => {
      if (this.hoverIdx !== -1) {
        this.hoverIdx = -1;
        this.draw();
        if (this.onHoverSample) this.onHoverSample(null);
      }
    });
    this.canvas.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches.length > 0) {
          e.preventDefault();
          updateHoverFromClient(e.touches[0].clientX);
        }
      },
      { passive: false }
    );
    this.canvas.addEventListener("touchend", () => {
      this.hoverIdx = -1;
      this.draw();
      if (this.onHoverSample) this.onHoverSample(null);
    });
  }

  setProfile(profile, units = "ft") {
    this.profile = profile;
    this.units = units;
    this.hoverIdx = -1;
    this.draw();
  }

  setTrueScale(enabled) {
    this.trueScale = Boolean(enabled);
    this.draw();
  }

  formatSummaryHtml() {
    const p = this.profile;
    if (!p) return "";
    const u = this.units;
    const sign = p.dz >= 0 ? "+" : "";
    const dir = compassDir(p.bearingDeg);
    return `
      <span>Dist: <b>${p.horizDist.toFixed(1)} ${u}</b></span>
      <span>3D: <b>${p.surfaceDist3d.toFixed(1)} ${u}</b></span>
      <span>ΔZ: <b>${sign}${p.dz.toFixed(2)} ${u}</b> (${p.avgGradePct.toFixed(1)}%)</span>
      <span>Relief: <b>${p.relief.toFixed(2)} ${u}</b> (${p.minZ.toFixed(1)}–${p.maxZ.toFixed(1)})</span>
      <span>Bearing: <b>${dir} ${Math.round(p.bearingDeg)}°</b></span>
    `;
  }

  draw() {
    const canvas = this.canvas;
    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = Math.max(100, canvas.clientWidth || 560);
    const cssH = Math.max(80, canvas.clientHeight || 160);
    if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    const p = this.profile;
    if (!p) {
      ctx.restore();
      return;
    }

    const pad = this._pad;
    const plotW = Math.max(10, cssW - pad.left - pad.right);
    const plotH = Math.max(10, cssH - pad.top - pad.bottom);

    // Compute Y-axis bounds (Auto-Fit vs 1:1 True Physical Slope)
    let yMin, yMax;
    if (this.trueScale) {
      const midZ = (p.minZ + p.maxZ) * 0.5;
      const unitsPerPx = p.horizDist / plotW;
      const halfSpan = Math.max((unitsPerPx * plotH) * 0.5, Math.max(p.relief * 0.6, 1.0));
      yMin = midZ - halfSpan;
      yMax = midZ + halfSpan;
    } else {
      const margin = Math.max(p.relief * 0.12, 0.5);
      yMin = p.minZ - margin;
      yMax = p.maxZ + margin;
    }
    const ySpan = Math.max(yMax - yMin, 1e-4);

    const toX = (dist) => pad.left + (dist / p.horizDist) * plotW;
    const toY = (z) => pad.top + (1.0 - (z - yMin) / ySpan) * plotH;

    // Subtle plot background
    ctx.fillStyle = "rgba(8, 13, 21, 0.65)";
    ctx.fillRect(pad.left, pad.top, plotW, plotH);

    // Horizontal elevation gridlines + Y labels
    const yStep = niceStep(ySpan, Math.max(3, Math.floor(plotH / 34)));
    const firstY = Math.ceil(yMin / yStep) * yStep;
    ctx.font = "10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let z = firstY; z <= yMax + 1e-6; z += yStep) {
      const py = toY(z);
      if (py < pad.top - 1 || py > pad.top + plotH + 1) continue;
      ctx.strokeStyle = "rgba(148, 178, 214, 0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, py);
      ctx.lineTo(pad.left + plotW, py);
      ctx.stroke();

      ctx.fillStyle = "#94a9c4";
      const lbl = yStep < 1 ? z.toFixed(1) : z.toFixed(0);
      ctx.fillText(lbl, pad.left - 6, py);
    }

    // Vertical distance gridlines + X labels
    const xStep = niceStep(p.horizDist, Math.max(4, Math.floor(plotW / 85)));
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let d = 0; d <= p.horizDist + 1e-6; d += xStep) {
      const px = toX(d);
      ctx.strokeStyle = "rgba(148, 178, 214, 0.11)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, pad.top);
      ctx.lineTo(px, pad.top + plotH);
      ctx.stroke();

      ctx.fillStyle = "#94a9c4";
      ctx.fillText(`${Math.round(d)}${this.units}`, px, pad.top + plotH + 6);
    }

    // Plot area border
    ctx.strokeStyle = "rgba(148, 178, 214, 0.25)";
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);

    // Clip to plot area before drawing terrain silhouette & line
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.left, pad.top, plotW, plotH);
    ctx.clip();

    // Build terrain fill polygon
    const samples = p.samples;
    const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
    grad.addColorStop(0, "rgba(56, 189, 248, 0.42)");
    grad.addColorStop(0.55, "rgba(52, 211, 153, 0.22)");
    grad.addColorStop(1, "rgba(15, 23, 42, 0.08)");

    let started = false;
    let firstX = pad.left;
    let lastX = pad.left;
    ctx.beginPath();
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      if (s.z === null) continue;
      const px = toX(s.dist);
      const py = toY(s.z);
      if (!started) {
        firstX = px;
        ctx.moveTo(px, pad.top + plotH);
        ctx.lineTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
      lastX = px;
    }
    if (started) {
      ctx.lineTo(lastX, pad.top + plotH);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }

    // Crisp elevation profile line
    ctx.beginPath();
    let penDown = false;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      if (s.z === null) {
        penDown = false;
        continue;
      }
      const px = toX(s.dist);
      const py = toY(s.z);
      if (!penDown) {
        ctx.moveTo(px, py);
        penDown = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2.0;
    ctx.stroke();

    // Endpoint A and B badges on chart edges
    ctx.font = "bold 10px sans-serif";
    ctx.fillStyle = "#fbbf24";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("A", pad.left + 4, pad.top + 3);
    ctx.textAlign = "right";
    ctx.fillText("B", pad.left + plotW - 4, pad.top + 3);

    // Interactive Hover Crosshair & Floating Readout
    if (this.hoverIdx >= 0 && this.hoverIdx < samples.length) {
      const hs = samples[this.hoverIdx];
      if (hs && hs.z !== null) {
        const hx = toX(hs.dist);
        const hy = toY(hs.z);

        ctx.strokeStyle = "rgba(251, 191, 36, 0.75)";
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, pad.top);
        ctx.lineTo(hx, pad.top + plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = "#fbbf24";
        ctx.fill();
        ctx.strokeStyle = "#0b1017";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Compact floating tooltip inside chart
        const dA = hs.z - p.startZ;
        const text = `Dist ${hs.dist.toFixed(1)}${this.units} · Z ${hs.z.toFixed(2)}${this.units} (${dA >= 0 ? "+" : ""}${dA.toFixed(2)}) · Slope ${hs.slopeDeg.toFixed(1)}°`;
        ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
        const tw = ctx.measureText(text).width + 14;
        const th = 20;
        let tx = hx + 10;
        if (tx + tw > pad.left + plotW - 4) tx = hx - tw - 10;
        tx = Math.max(pad.left + 4, tx);
        const ty = pad.top + 4;

        ctx.fillStyle = "rgba(11, 16, 23, 0.92)";
        ctx.strokeStyle = "rgba(251, 191, 36, 0.65)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(tx, ty, tw, th, 5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#f8fafc";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(text, tx + 7, ty + th * 0.5);
      }
    }

    ctx.restore();
    ctx.restore();
  }

  exportCsv(baseName = "elevation_profile") {
    if (!this.profile) return;
    const rows = ["distance,easting,northing,elevation,slope_deg,slope_pct"];
    for (const s of this.profile.samples) {
      if (s.z === null) continue;
      rows.push(
        `${s.dist.toFixed(3)},${s.x.toFixed(3)},${s.y.toFixed(3)},${s.z.toFixed(3)},${s.slopeDeg.toFixed(2)},${s.slopePct.toFixed(2)}`
      );
    }
    const blob = new Blob([rows.join("\n") + "\n"], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${baseName}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

// Draw 2D vector measurement pins (A / B), cross-section line, waypoint markers, and synced hover dot
export function drawOverlay2D(overlayCanvas, hillshade, measurePts, previewPt, hoverSample, units, waypoints = []) {
  const ctx = overlayCanvas.getContext("2d");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = Math.max(1, overlayCanvas.clientWidth);
  const cssH = Math.max(1, overlayCanvas.clientHeight);
  const physW = Math.floor(cssW * dpr);
  const physH = Math.floor(cssH * dpr);
  if (overlayCanvas.width !== physW || overlayCanvas.height !== physH) {
    overlayCanvas.width = physW;
    overlayCanvas.height = physH;
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssW, cssH);

  if (!hillshade.hasMosaic()) {
    ctx.restore();
    return;
  }

  // Draw saved Waypoint Pins (emerald markers with crisp dark outline + label pill)
  if (waypoints.length > 0) {
    ctx.font = "bold 11px -apple-system, BlinkMacSystemFont, sans-serif";
    for (let i = 0; i < waypoints.length; i++) {
      const wp = waypoints[i];
      const pt = hillshade.localToClientCss(wp.lx, wp.ly);
      if (!pt) continue;
      if (pt.x < -60 || pt.y < -60 || pt.x > cssW + 60 || pt.y > cssH + 60) continue;

      // Pin circle
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = "#34d399";
      ctx.fill();
      ctx.strokeStyle = "#0b1017";
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Label tag to the right
      const lbl = wp.name || `Pin ${i + 1}`;
      const tw = ctx.measureText(lbl).width + 10;
      const th = 18;
      const lx = pt.x + 11;
      const ly = pt.y - th * 0.5;
      ctx.fillStyle = "rgba(11, 16, 23, 0.88)";
      ctx.strokeStyle = "rgba(52, 211, 153, 0.78)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(lx, ly, tw, th, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#ecfdf5";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(lbl, lx + 5, pt.y + 0.5);
    }
  }

  if (measurePts.length === 0) {
    ctx.restore();
    return;
  }

  const pA = hillshade.localToClientCss(measurePts[0][0], measurePts[0][1]);
  if (!pA) {
    ctx.restore();
    return;
  }

  const hasB = measurePts.length >= 2;
  const endLocal = hasB ? measurePts[1] : previewPt;
  const pB = endLocal ? hillshade.localToClientCss(endLocal[0], endLocal[1]) : null;

  // Draw line A -> B (solid gold when placed, dashed rubber-band when previewing)
  if (pB) {
    ctx.save();
    if (!hasB) ctx.setLineDash([7, 5]);
    // Dark outline halo for high contrast on white snow-bright hillshades
    ctx.strokeStyle = "rgba(8, 12, 18, 0.85)";
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(pA.x, pA.y);
    ctx.lineTo(pB.x, pB.y);
    ctx.stroke();

    ctx.strokeStyle = hasB ? "#fbbf24" : "rgba(251, 191, 36, 0.82)";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(pA.x, pA.y);
    ctx.lineTo(pB.x, pB.y);
    ctx.stroke();
    ctx.restore();

    // Distance pill at midpoint
    const dx = endLocal[0] - measurePts[0][0];
    const dy = endLocal[1] - measurePts[0][1];
    const dist = Math.hypot(dx, dy);
    const dz = endLocal[2] - measurePts[0][2];
    const midX = (pA.x + pB.x) * 0.5;
    const midY = (pA.y + pB.y) * 0.5 - 14;
    const label = `${dist.toFixed(1)} ${units} · ΔZ ${dz >= 0 ? "+" : ""}${dz.toFixed(1)} ${units}`;

    ctx.font = "bold 11.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    const tw = ctx.measureText(label).width + 14;
    const th = 22;
    ctx.fillStyle = "rgba(11, 16, 23, 0.90)";
    ctx.strokeStyle = "rgba(251, 191, 36, 0.85)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(midX - tw * 0.5, midY - th * 0.5, tw, th, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#fef3c7";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, midX, midY);
  }

  // Draw Pin helper
  const drawPin = (pt, letter) => {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 10, 0, Math.PI * 2);
    ctx.fillStyle = "#fbbf24";
    ctx.fill();
    ctx.strokeStyle = "#0b1017";
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.font = "bold 11px sans-serif";
    ctx.fillStyle = "#0b1017";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(letter, pt.x, pt.y + 0.5);
  };

  drawPin(pA, "A");
  if (hasB && pB) {
    drawPin(pB, "B");
  }

  // Draw synced hover cursor dot from Elevation Cross-Section chart!
  if (hasB && hoverSample) {
    const pH = hillshade.localToClientCss(hoverSample.lx, hoverSample.ly);
    if (pH) {
      ctx.beginPath();
      ctx.arc(pH.x, pH.y, 8, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(56, 189, 248, 0.32)";
      ctx.fill();
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(pH.x, pH.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
    }
  }

  ctx.restore();
}
