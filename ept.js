// High-Resolution USGS 3DEP Entwine Point Tile (EPT) Discovery & Octree Traversal.
// Discovers QL1/QL2 raw LiDAR point clouds on AWS S3 `usgs-lidar-public` via the official
// USGS 3DEP Elevation Index spatial query and selects intersecting LAZ octree nodes.

import { latLonToMercator } from "./usgs.js?v=17";

const DEG2RAD = Math.PI / 180;
const FT_TO_M = 0.3048;
const M_TO_FT = 3.280839895013123;
const S3_EPT_BASE = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public";
const USGS_INDEX_QUERY =
  "https://index.nationalmap.gov/arcgis/rest/services/3DEPElevationIndex/MapServer/24/query";

const eptJsonCache = new Map();
const hierCache = new Map();

function qlRank(ql) {
  const s = String(ql || "").toUpperCase();
  if (s.includes("QL 0") || s.includes("QL0")) return 4;
  if (s.includes("QL 1") || s.includes("QL1")) return 3;
  if (s.includes("QL 2") || s.includes("QL2")) return 2;
  if (s.includes("QL 3") || s.includes("QL3")) return 1;
  return 0;
}

async function probeEptJson(datasetName) {
  if (eptJsonCache.has(datasetName)) {
    return eptJsonCache.get(datasetName);
  }
  const baseUrl = `${S3_EPT_BASE}/${encodeURIComponent(datasetName)}`;
  try {
    const resp = await fetch(`${baseUrl}/ept.json`);
    if (!resp.ok) {
      eptJsonCache.set(datasetName, null);
      return null;
    }
    const ept = await resp.json();
    if (!ept || !Array.isArray(ept.bounds) || ept.bounds.length < 6) {
      eptJsonCache.set(datasetName, null);
      return null;
    }
    const hit = { datasetName, baseUrl, ept };
    eptJsonCache.set(datasetName, hit);
    return hit;
  } catch {
    return null;
  }
}

/**
 * Discovers the highest-quality (QL1/QL2) USGS 3DEP EPT point cloud covering (lat, lon).
 * Returns { workunit, project, ql, baseUrl, ept } or null if no EPT dataset covers this point.
 */
export async function discoverUsgsEptDataset(lat, lon, onStatus) {
  if (onStatus) onStatus("Checking USGS 3DEP raw LiDAR (EPT) index…");

  const params = new URLSearchParams({
    geometry: `${lon.toFixed(6)},${lat.toFixed(6)}`,
    geometryType: "esriGeometryPoint",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "workunit,project,ql,lpc_pub_date,lpc_category",
    returnGeometry: "false",
    f: "json",
  });

  const resp = await fetch(`${USGS_INDEX_QUERY}?${params.toString()}`);
  if (!resp.ok) {
    throw new Error(`USGS 3DEP Index query failed (HTTP ${resp.status})`);
  }
  const data = await resp.json();
  const feats = (data && Array.isArray(data.features) ? data.features : [])
    .map((f) => f && f.attributes)
    .filter((a) => a && (a.workunit || a.project));

  // Sort by Quality Level descending (QL0 > QL1 > QL2 > Other), then newest publication date
  feats.sort((a, b) => {
    const rDiff = qlRank(b.ql) - qlRank(a.ql);
    if (rDiff !== 0) return rDiff;
    return (Number(b.lpc_pub_date) || 0) - (Number(a.lpc_pub_date) || 0);
  });

  const tried = new Set();
  for (const attr of feats) {
    const wu = String(attr.workunit || "").trim();
    const proj = String(attr.project || "").trim();
    const candidates = [];
    if (wu) {
      candidates.push(wu);
      if (!wu.startsWith("USGS_LPC_")) candidates.push(`USGS_LPC_${wu}`);
    }
    if (proj && proj !== wu) {
      candidates.push(proj);
      if (!proj.startsWith("USGS_LPC_")) candidates.push(`USGS_LPC_${proj}`);
    }

    for (const cand of candidates) {
      if (!cand || tried.has(cand)) continue;
      tried.add(cand);
      if (onStatus) onStatus(`Probing USGS EPT: ${cand}…`);
      const hit = await probeEptJson(cand);
      if (hit) {
        return {
          workunit: hit.datasetName,
          project: proj || hit.datasetName,
          ql: attr.ql || "3DEP",
          baseUrl: hit.baseUrl,
          ept: hit.ept,
        };
      }
    }
  }

  return null;
}

async function fetchHierarchyJson(baseUrl, key) {
  const cacheKey = `${baseUrl}|${key}`;
  if (hierCache.has(cacheKey)) return hierCache.get(cacheKey);
  const resp = await fetch(`${baseUrl}/ept-hierarchy/${key}.json`);
  if (!resp.ok) throw new Error(`Failed to fetch EPT hierarchy ${key} (HTTP ${resp.status})`);
  const json = await resp.json();
  if (hierCache.size > 400) {
    hierCache.delete(hierCache.keys().next().value);
  }
  hierCache.set(cacheKey, json);
  return json;
}

/**
 * Traverses the EPT octree hierarchy for the exact ground box around (lat, lon)
 * and chooses the optimal depth for crisp sub-foot / sub-2ft earthwork detail.
 */
export async function collectEptNodes({
  baseUrl,
  ept,
  lat,
  lon,
  boxFeet = 2500,
  detail = "ultra", // "ultra" | "high"
  mobileSafe = false,
  onStatus,
}) {
  const centerMerc = latLonToMercator(lat, lon);
  const cosLat = Math.max(0.15, Math.cos(lat * DEG2RAD));
  const halfGroundM = (boxFeet * 0.5) * FT_TO_M;
  const halfMerc = halfGroundM / cosLat;

  const qMinX = centerMerc.x - halfMerc;
  const qMaxX = centerMerc.x + halfMerc;
  const qMinY = centerMerc.y - halfMerc;
  const qMaxY = centerMerc.y + halfMerc;

  const bounds = ept.bounds;
  const cubeSize = bounds[3] - bounds[0];
  const span = ept.span || 128;

  // Target nominal ground spacing (meters) scaled smoothly to box size, detail mode & device tier
  let targetSpacingM;
  if (detail === "ultra") {
    targetSpacingM = mobileSafe
      ? (boxFeet <= 2000 ? 0.48 : boxFeet <= 3500 ? 0.65 : boxFeet <= 6500 ? 1.15 : 1.9)
      : (boxFeet <= 2000 ? 0.35 : boxFeet <= 3500 ? 0.45 : boxFeet <= 6500 ? 0.85 : 1.5);
  } else {
    targetSpacingM = mobileSafe
      ? (boxFeet <= 2000 ? 0.65 : boxFeet <= 3500 ? 0.95 : boxFeet <= 6500 ? 1.6 : 2.5)
      : (boxFeet <= 2000 ? 0.55 : boxFeet <= 3500 ? 0.85 : boxFeet <= 6500 ? 1.4 : 2.2);
  }

  // Max depth needed to reach targetSpacingM: (cubeSize / span) * cosLat / 2^d <= targetSpacingM
  const baseSpacingM = (cubeSize / span) * cosLat;
  const desiredMaxDepth = Math.max(
    4,
    Math.min(16, Math.ceil(Math.log2(Math.max(1, baseSpacingM / targetSpacingM))))
  );

  const intersects = (d, x, y) => {
    const step = cubeSize / Math.pow(2, d);
    const nx0 = bounds[0] + x * step;
    const ny0 = bounds[1] + y * step;
    return !(nx0 + step < qMinX || nx0 > qMaxX || ny0 + step < qMinY || ny0 > qMaxY);
  };

  if (onStatus) onStatus("Scanning EPT octree hierarchy…");

  const nodesByDepth = new Map();
  const pendingHiers = ["0-0-0-0"];
  const visitedHiers = new Set(["0-0-0-0"]);

  while (pendingHiers.length > 0) {
    const batch = pendingHiers.splice(0, 6);
    const results = await Promise.all(batch.map((k) => fetchHierarchyJson(baseUrl, k)));
    for (const h of results) {
      for (const [key, count] of Object.entries(h)) {
        const parts = key.split("-");
        if (parts.length !== 4) continue;
        const d = parseInt(parts[0], 10);
        if (d > desiredMaxDepth) continue;
        const x = parseInt(parts[1], 10);
        const y = parseInt(parts[2], 10);
        if (!intersects(d, x, y)) continue;

        if (count === -1) {
          if (!visitedHiers.has(key)) {
            visitedHiers.add(key);
            pendingHiers.push(key);
          }
        } else if (count > 0) {
          let arr = nodesByDepth.get(d);
          if (!arr) {
            arr = [];
            nodesByDepth.set(d, arr);
          }
          arr.push({ key, depth: d, count });
        }
      }
    }
  }

  // Accumulate depths from 0 upward, respecting a safe browser memory/bandwidth cap
  const maxNodesCap = mobileSafe
    ? (detail === "ultra" ? 130 : 80)
    : (detail === "ultra" ? 260 : 140);
  const maxRawPtsCap = mobileSafe
    ? (detail === "ultra" ? 5_500_000 : 3_000_000)
    : (detail === "ultra" ? 12_000_000 : 6_000_000);
  const depths = Array.from(nodesByDepth.keys()).sort((a, b) => a - b);

  const selectedNodes = [];
  let totalNodePoints = 0;
  let actualMaxDepth = 0;

  for (const d of depths) {
    const layerNodes = nodesByDepth.get(d);
    const layerPts = layerNodes.reduce((acc, n) => acc + n.count, 0);
    // Always include up to depth 9; stop adding deeper full levels only if adding this level exceeds our safety cap
    if (
      d > 9 &&
      selectedNodes.length > 12 &&
      (selectedNodes.length + layerNodes.length > maxNodesCap || totalNodePoints + layerPts > maxRawPtsCap)
    ) {
      break;
    }
    for (const n of layerNodes) {
      selectedNodes.push(n);
    }
    totalNodePoints += layerPts;
    actualMaxDepth = d;
  }

  const estSpacingFt = (baseSpacingM / Math.pow(2, actualMaxDepth)) * M_TO_FT;

  return {
    nodes: selectedNodes,
    mercatorCenter: { mx: centerMerc.x, my: centerMerc.y, lat },
    queryBoundsMerc: { minX: qMinX, maxX: qMaxX, minY: qMinY, maxY: qMaxY },
    maxDepth: actualMaxDepth,
    estSpacingFt,
    totalNodePoints,
  };
}
