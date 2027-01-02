// WKT CRS Parser, Inverse Map Projections (Lambert Conformal Conic 2SP & Transverse Mercator -> WGS84 Lat/Lon),
// and GPX 1.1 / KML 2.2 Waypoint Exporters.

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function extractBlock(wkt, keyword) {
  const idx = wkt.indexOf(keyword + "[");
  if (idx === -1) return "";
  let depth = 0;
  let start = idx + keyword.length;
  for (let i = start; i < wkt.length; i++) {
    if (wkt[i] === "[") depth++;
    else if (wkt[i] === "]") {
      depth--;
      if (depth === 0) return wkt.slice(idx, i + 1);
    }
  }
  return wkt.slice(idx);
}

function getParam(block, names) {
  for (const name of names) {
    const re = new RegExp(`PARAMETER\\["${name}"\\s*,\\s*([-+0-9.eE]+)\\]`, "i");
    const m = block.match(re);
    if (m) return parseFloat(m[1]);
  }
  return null;
}

// Find the linear UNIT[...] belonging to PROJCS (top-level inside PROJCS, skipping nested GEOGCS)
function getProjLinearUnitToMeters(projBlock) {
  let depth = 0;
  let topContent = "";
  const openIdx = projBlock.indexOf("[");
  if (openIdx === -1) return 1.0;

  let i = openIdx + 1;
  while (i < projBlock.length) {
    const ch = projBlock[i];
    if (ch === "[") depth++;
    else if (ch === "]") {
      if (depth === 0) break;
      depth--;
    }
    if (depth === 0) {
      // Check if we're at a top-level UNIT[...]
      if (projBlock.slice(i, i + 5).toUpperCase() === "UNIT[") {
        let uDepth = 0;
        let end = i + 4;
        for (let j = i + 4; j < projBlock.length; j++) {
          if (projBlock[j] === "[") uDepth++;
          else if (projBlock[j] === "]") {
            uDepth--;
            if (uDepth === 0) { end = j; break; }
          }
        }
        const unitStr = projBlock.slice(i, end + 1);
        const m = unitStr.match(/UNIT\["[^"]*"\s*,\s*([-+0-9.eE]+)/i);
        if (m) return parseFloat(m[1]);
      }
      topContent += ch;
    }
    i++;
  }
  if (/ftUS|US survey foot|US_survey_foot/i.test(projBlock)) return 0.3048006096012192;
  if (/foot|feet/i.test(projBlock)) return 0.3048;
  return 1.0;
}

export function createMercatorLocalProjector(centerMx, centerMy, centerLat, units = "ft") {
  const toMeters = units === "m" ? 1.0 : 0.3048;
  const cosLat = Math.max(0.1, Math.cos(centerLat * DEG2RAD));
  const R = 6378137.0;
  return {
    type: "MERCATOR_LOCAL",
    toLatLon(x, y) {
      // x, y are ground units relative to center (origin = 0,0)
      const mx = centerMx + (x * toMeters) / cosLat;
      const my = centerMy + (y * toMeters) / cosLat;
      const lon = (mx / R) * RAD2DEG;
      const lat = (2 * Math.atan(Math.exp(my / R)) - Math.PI / 2) * RAD2DEG;
      return { lat, lon };
    },
    fromLatLon(lat, lon) {
      const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
      const mx = R * lon * DEG2RAD;
      const my = R * Math.log(Math.tan(Math.PI / 4 + (clamped * DEG2RAD) / 2));
      const x = ((mx - centerMx) * cosLat) / toMeters;
      const y = ((my - centerMy) * cosLat) / toMeters;
      return { x, y };
    },
  };
}

function attachNumericalInverse(proj) {
  if (!proj || typeof proj.toLatLon !== "function") return proj;
  proj.fromLatLon = function fromLatLon(targetLat, targetLon, hintX = 0, hintY = 0) {
    let x = Number.isFinite(hintX) ? hintX : 0;
    let y = Number.isFinite(hintY) ? hintY : 0;
    const eps = 10.0;
    for (let iter = 0; iter < 8; iter++) {
      const cur = proj.toLatLon(x, y);
      const dLat = targetLat - cur.lat;
      const dLon = targetLon - cur.lon;
      if (Math.abs(dLat) < 1e-8 && Math.abs(dLon) < 1e-8) break;
      const px = proj.toLatLon(x + eps, y);
      const py = proj.toLatLon(x, y + eps);
      const j00 = (px.lat - cur.lat) / eps;
      const j01 = (py.lat - cur.lat) / eps;
      const j10 = (px.lon - cur.lon) / eps;
      const j11 = (py.lon - cur.lon) / eps;
      const det = j00 * j11 - j01 * j10;
      if (!Number.isFinite(det) || Math.abs(det) < 1e-18) break;
      const dx = (dLat * j11 - dLon * j01) / det;
      const dy = (j00 * dLon - j10 * dLat) / det;
      x += dx;
      y += dy;
      if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) break;
    }
    return { x, y };
  };
  return proj;
}

export function createCrsProjector(wkt) {
  if (!wkt || typeof wkt !== "string") return null;

  const projBlock = extractBlock(wkt, "PROJCS");
  const geogBlock = extractBlock(projBlock || wkt, "GEOGCS");

  // Extract ellipsoid (default GRS80 / WGS84)
  let a = 6378137.0;
  let invF = 298.257222101;
  const sphMatch = (geogBlock || wkt).match(/SPHEROID\["[^"]*"\s*,\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)/i);
  if (sphMatch) {
    a = parseFloat(sphMatch[1]);
    invF = parseFloat(sphMatch[2]);
  }
  const f = invF > 0 ? 1.0 / invF : 0;
  const e2 = 2 * f - f * f;
  const e = Math.sqrt(Math.max(0, e2));

  // Geographic CRS directly in degrees
  if (!projBlock && geogBlock) {
    return {
      type: "geographic",
      toLatLon(x, y) {
        return { lat: y, lon: x };
      },
    };
  }
  if (!projBlock) return null;

  const toMeters = getProjLinearUnitToMeters(projBlock);
  const projMatch = projBlock.match(/PROJECTION\["([^"]+)"\]/i);
  const projName = projMatch ? projMatch[1] : "";

  // 1. Lambert Conformal Conic 2SP (Ohio South/North, most US State Plane LCC zones)
  if (/Lambert_Conformal_Conic_2SP|Lambert_Conformal_Conic/i.test(projName)) {
    const lat1Deg = getParam(projBlock, ["standard_parallel_1", "Latitude of 1st standard parallel"]);
    const lat2Deg = getParam(projBlock, ["standard_parallel_2", "Latitude of 2nd standard parallel"]);
    const lat0Deg = getParam(projBlock, ["latitude_of_origin", "Latitude of false origin"]);
    const lon0Deg = getParam(projBlock, ["central_meridian", "Longitude of false origin"]);
    const feRaw = getParam(projBlock, ["false_easting", "Easting at false origin"]) ?? 0;
    const fnRaw = getParam(projBlock, ["false_northing", "Northing at false origin"]) ?? 0;

    if (lat1Deg === null || lat0Deg === null || lon0Deg === null) return null;

    const phi1 = lat1Deg * DEG2RAD;
    const phi2 = (lat2Deg !== null ? lat2Deg : lat1Deg) * DEG2RAD;
    const phi0 = lat0Deg * DEG2RAD;
    const lon0 = lon0Deg * DEG2RAD;
    const fe = feRaw * toMeters;
    const fn = fnRaw * toMeters;

    const calcM = (phi) => Math.cos(phi) / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
    const calcT = (phi) => {
      const es = e * Math.sin(phi);
      return Math.tan(Math.PI / 4 - phi / 2) / Math.pow((1 - es) / (1 + es), e / 2);
    };

    const m1 = calcM(phi1);
    const m2 = calcM(phi2);
    const t0 = calcT(phi0);
    const t1 = calcT(phi1);
    const t2 = calcT(phi2);

    const n = Math.abs(phi1 - phi2) < 1e-10 ? Math.sin(phi1) : (Math.log(m1) - Math.log(m2)) / (Math.log(t1) - Math.log(t2));
    const F = m1 / (n * Math.pow(t1, n));
    const rho0 = a * F * Math.pow(t0, n);
    const signN = n >= 0 ? 1 : -1;

    return attachNumericalInverse({
      type: "LCC_2SP",
      toLatLon(x, y) {
        const dx = x * toMeters - fe;
        const dy = rho0 - (y * toMeters - fn);
        const rho = signN * Math.hypot(dx, dy);
        if (Math.abs(rho) < 1e-9) {
          return { lat: signN * 90, lon: lon0Deg };
        }
        const theta = Math.atan2(signN * dx, signN * dy);
        const t = Math.pow(rho / (a * F), 1 / n);

        let phi = Math.PI / 2 - 2 * Math.atan(t);
        for (let iter = 0; iter < 8; iter++) {
          const es = e * Math.sin(phi);
          const next = Math.PI / 2 - 2 * Math.atan(t * Math.pow((1 - es) / (1 + es), e / 2));
          if (Math.abs(next - phi) < 1e-12) { phi = next; break; }
          phi = next;
        }
        const lon = lon0 + theta / n;
        return { lat: phi * RAD2DEG, lon: lon * RAD2DEG };
      },
    });
  }

  // 2. Transverse Mercator (UTM & State Plane TM zones)
  if (/Transverse_Mercator/i.test(projName)) {
    const lat0Deg = getParam(projBlock, ["latitude_of_origin", "Latitude of natural origin"]) ?? 0;
    const lon0Deg = getParam(projBlock, ["central_meridian", "Longitude of natural origin"]);
    const k0 = getParam(projBlock, ["scale_factor", "Scale factor at natural origin"]) ?? 0.9996;
    const feRaw = getParam(projBlock, ["false_easting", "False easting"]) ?? 0;
    const fnRaw = getParam(projBlock, ["false_northing", "False northing"]) ?? 0;

    if (lon0Deg === null) return null;

    const phi0 = lat0Deg * DEG2RAD;
    const lon0 = lon0Deg * DEG2RAD;
    const fe = feRaw * toMeters;
    const fn = fnRaw * toMeters;
    const ep2 = e2 / (1 - e2);
    const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

    const meridionalArc = (phi) =>
      a *
      ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * phi -
        ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) * Math.sin(2 * phi) +
        ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) * Math.sin(4 * phi) -
        ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * phi));

    const M0 = meridionalArc(phi0);

    return attachNumericalInverse({
      type: "TM",
      toLatLon(x, y) {
        const xm = x * toMeters - fe;
        const ym = y * toMeters - fn;
        const M = M0 + ym / k0;
        const mu = M / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256));

        const phi1 =
          mu +
          ((3 * e1) / 2 - (27 * e1 * e1 * e1) / 32) * Math.sin(2 * mu) +
          ((21 * e1 * e1) / 16 - (55 * e1 * e1 * e1 * e1) / 32) * Math.sin(4 * mu) +
          ((151 * e1 * e1 * e1) / 96) * Math.sin(6 * mu) +
          ((1097 * e1 * e1 * e1 * e1) / 512) * Math.sin(8 * mu);

        const sinP = Math.sin(phi1);
        const cosP = Math.cos(phi1);
        const tanP = Math.tan(phi1);
        const N1 = a / Math.sqrt(1 - e2 * sinP * sinP);
        const T1 = tanP * tanP;
        const C1 = ep2 * cosP * cosP;
        const R1 = (a * (1 - e2)) / Math.pow(1 - e2 * sinP * sinP, 1.5);
        const D = xm / (N1 * k0);

        const lat =
          phi1 -
          ((N1 * tanP) / R1) *
            ((D * D) / 2 -
              ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * Math.pow(D, 4)) / 24 +
              ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * Math.pow(D, 6)) / 720);

        const lon =
          lon0 +
          (D -
            ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
            ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * Math.pow(D, 5)) / 120) /
            cosP;

        return { lat: lat * RAD2DEG, lon: lon * RAD2DEG };
      },
    });
  }

  return null;
}

export function buildGeoJson(waypoints, units = "ft") {
  const features = waypoints
    .filter((w) => w.lat !== null && w.lon !== null)
    .map((w) => ({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [Number(w.lon.toFixed(7)), Number(w.lat.toFixed(7))],
      },
      properties: {
        name: w.name,
        elevation: Number(w.z.toFixed(2)),
        units,
      },
    }));
  return JSON.stringify({ type: "FeatureCollection", features }, null, 2) + "\n";
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildGpx(waypoints, units = "ft") {
  const toMeters = units === "m" ? 1.0 : 0.3048006096012192;
  const now = new Date().toISOString();
  const wpts = waypoints
    .filter((w) => w.lat !== null && w.lon !== null)
    .map((w) => {
      const eleM = (w.z * toMeters).toFixed(2);
      const desc = `Elev: ${w.z.toFixed(2)} ${units} | E: ${w.x.toFixed(1)} N: ${w.y.toFixed(1)}`;
      return `  <wpt lat="${w.lat.toFixed(7)}" lon="${w.lon.toFixed(7)}">
    <ele>${eleM}</ele>
    <name>${escapeXml(w.name)}</name>
    <desc>${escapeXml(desc)}</desc>
  </wpt>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="LiDAR Bare-Earth Viewer" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>LiDAR Waypoints</name>
    <time>${now}</time>
  </metadata>
${wpts}
</gpx>
`;
}

export function buildKml(waypoints, units = "ft") {
  const toMeters = units === "m" ? 1.0 : 0.3048006096012192;
  const marks = waypoints
    .filter((w) => w.lat !== null && w.lon !== null)
    .map((w) => {
      const eleM = (w.z * toMeters).toFixed(2);
      const desc = `Elev: ${w.z.toFixed(2)} ${units} | E: ${w.x.toFixed(1)}, N: ${w.y.toFixed(1)}`;
      return `    <Placemark>
      <name>${escapeXml(w.name)}</name>
      <description>${escapeXml(desc)}</description>
      <Point>
        <coordinates>${w.lon.toFixed(7)},${w.lat.toFixed(7)},${eleM}</coordinates>
      </Point>
    </Placemark>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>LiDAR Bare-Earth Waypoints</name>
${marks}
  </Document>
</kml>
`;
}

export function downloadTextFile(filename, content, mime = "text/plain") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
