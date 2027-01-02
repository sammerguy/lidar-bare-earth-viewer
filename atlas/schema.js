// Earthworks Atlas — RFC 7946 GeoJSON Schema, Privacy Filter & Copyright Stripper.
// Classic script (no ES module syntax) so atlas.html works identically over file://, localhost, and HTTPS.

(function (global) {
  "use strict";

  var NS = (global.EarthworksAtlas = global.EarthworksAtlas || {});

  var ALLOWED_IMAGE_EXT_RE = /\.(png|jpe?g|webp|svg)$/i;
  var BLOCKED_DOC_EXT_RE = /\.(pdf|docx?|epub|djvu|tiff?)$/i;
  var TRINOMIAL_RE = /\b(\d{1,2}[A-Za-z]{2}\d{1,5})\b/;

  var SITE_TYPES = {
    mound: { label: "Mound", color: "#38bdf8", short: "M" },
    enclosure: { label: "Enclosure", color: "#a78bfa", short: "E" },
    hilltop_fort: { label: "Hilltop Fortification", color: "#f97316", short: "F" },
    effigy: { label: "Effigy", color: "#34d399", short: "G" },
    earthwork_complex: { label: "Earthwork Complex", color: "#f472b6", short: "C" },
    cemetery: { label: "Cemetery / Burial", color: "#94a3b8", short: "B" },
    possible: { label: "Possible / Unverified", color: "#fbbf24", short: "?" },
    other: { label: "Other Site", color: "#60a5fa", short: "S" },
  };

  var SITE_STATUSES = {
    rediscovered_lidar: {
      label: "Previously Lost — Visible in LiDAR",
      badge: "Rediscovered (LiDAR)",
      color: "#10b981",
    },
    extant: {
      label: "Extant (Confirmed)",
      badge: "Extant",
      color: "#38bdf8",
    },
    plowed_faint: {
      label: "Plowed / Faint Relief",
      badge: "Faint Relief",
      color: "#f59e0b",
    },
    excavated_destroyed: {
      label: "Excavated / Destroyed",
      badge: "Excavated / Destroyed",
      color: "#ef4444",
    },
    unconfirmed: {
      label: "Unconfirmed / Historical Lead",
      badge: "Historical Lead",
      color: "#94a3b8",
    },
  };

  var VISIBILITIES = {
    private: {
      label: "Private (Local Only — Never Exported)",
      badge: "Private",
      color: "#ef4444",
    },
    researcher: {
      label: "Vetted Researcher (Included in Exports)",
      badge: "Researcher",
      color: "#38bdf8",
    },
    public_summary: {
      label: "Open Academic / Public Park",
      badge: "Open Park",
      color: "#10b981",
    },
  };

  var RENDER_KINDS = {
    hillshade: "Hillshade",
    lrm: "Local Relief Model (LRM)",
    rrim: "Red Relief (RRIM)",
    slope: "Inverted Slope",
    "3d_tin": "3D Bare-Earth TIN",
    historic_map: "Historic Topo / Survey",
    field_photo: "Field Photo",
    other: "Other Image",
  };

  var DEFAULT_STEWARDSHIP_NOTICE =
    "CONFIDENTIAL ACADEMIC RESEARCH DATASET — SITE STEWARDSHIP NOTICE\n\n" +
    "The archaeological site locations, coordinates, and LiDAR relief renders in this archive are shared " +
    "exclusively for academic research, preservation, and educational study.\n\n" +
    "Please DO NOT publish exact coordinates, upload this dataset to public websites or social media, " +
    "or redistribute it outside vetted academic/preservation channels. Respect all private property " +
    "boundaries and applicable federal, state, and tribal heritage protection laws.";

  function makeSafeId(seed, fallbackIndex) {
    var base = String(seed || "")
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (base) return base;
    return "site_" + String((fallbackIndex || 0) + 1);
  }

  function extractTrinomial(text) {
    var m = String(text || "").match(TRINOMIAL_RE);
    return m ? m[1] : "";
  }

  function sanitizeRenderPath(rawPath) {
    var s = String(rawPath || "")
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\.?\//, "");
    if (!s) return "";
    if (/^(https?:|javascript:|data:)/i.test(s)) return "";
    if (s.indexOf("..") !== -1) return "";
    if (s.toLowerCase().indexOf("private-refs/") === 0) return "";
    if (BLOCKED_DOC_EXT_RE.test(s)) return "";
    if (!ALLOWED_IMAGE_EXT_RE.test(s)) return "";
    var base = s.split("/").pop();
    if (!base) return "";
    return "renders/" + base;
  }

  function normalizeCitations(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var item = raw[i];
      if (!item) continue;
      if (typeof item === "string") {
        var trimmed = item.trim();
        if (trimmed) out.push({ source: trimmed, page: "" });
      } else if (typeof item === "object") {
        var src = String(item.source || item.title || "").trim();
        var pg = String(item.page || item.pages || "").trim();
        if (src) out.push({ source: src, page: pg });
      }
    }
    return out;
  }

  function normalizeRenders(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var item = raw[i];
      if (!item) continue;
      var file = "";
      var kind = "hillshade";
      var caption = "";
      if (typeof item === "string") {
        file = sanitizeRenderPath(item);
      } else if (typeof item === "object") {
        file = sanitizeRenderPath(item.file || item.path || item.src || "");
        kind = RENDER_KINDS[item.kind] ? item.kind : "hillshade";
        caption = String(item.caption || "").trim();
      }
      if (file) {
        out.push({ file: file, kind: kind, caption: caption });
      }
    }
    return out;
  }

  function normalizePreset(raw, siteType) {
    var defaultSpan = siteType === "enclosure" || siteType === "hilltop_fort" || siteType === "earthwork_complex" ? 4500 : 2500;
    var p = raw && typeof raw === "object" ? raw : {};
    var span = parseInt(p.span_ft, 10);
    if (!isFinite(span) || span < 1000 || span > 12000) span = defaultSpan;
    var mode = p.mode === "2d" ? "2d" : "3d";
    var hsMode = typeof p.hs_mode === "string" && p.hs_mode ? p.hs_mode : "lrm";
    var az = Number(p.sun_az);
    var alt = Number(p.sun_alt);
    return {
      span_ft: span,
      mode: mode,
      hs_mode: hsMode,
      sun_az: isFinite(az) ? Math.round(((az % 360) + 360) % 360) : 315,
      sun_alt: isFinite(alt) ? Math.max(5, Math.min(85, Math.round(alt))) : 30,
      local_las: String(p.local_las || "").trim(),
    };
  }

  function normalizeGeometry(geom) {
    if (!geom || typeof geom !== "object" || !geom.type || !geom.coordinates) return null;
    if (geom.type === "Point") {
      var lon = Number(geom.coordinates[0]);
      var lat = Number(geom.coordinates[1]);
      if (!isFinite(lat) || !isFinite(lon)) return null;
      return { type: "Point", coordinates: [lon, lat] };
    }
    if (geom.type === "Polygon" || geom.type === "MultiPolygon" || geom.type === "LineString" || geom.type === "MultiLineString") {
      return JSON.parse(JSON.stringify(geom));
    }
    return null;
  }

  function normalizeFeature(raw, index) {
    if (!raw || typeof raw !== "object") return null;
    var geom = normalizeGeometry(raw.geometry);
    if (!geom) return null;
    var props = raw.properties && typeof raw.properties === "object" ? raw.properties : {};
    var name = String(props.name || props.title || "Untitled Earthwork").trim();
    var oaiId = String(props.oai_id || extractTrinomial(name) || "").trim();
    var siteType = SITE_TYPES[props.site_type] ? props.site_type : "mound";
    var status = SITE_STATUSES[props.status] ? props.status : "unconfirmed";
    var visibility = VISIBILITIES[props.visibility] ? props.visibility : "private";
    var privateRefs = Array.isArray(props.private_refs)
      ? props.private_refs.map(function (r) { return String(r || "").trim(); }).filter(Boolean)
      : [];

    var id = raw.id ? String(raw.id) : makeSafeId(oaiId || name, index);

    return {
      type: "Feature",
      id: id,
      geometry: geom,
      properties: {
        name: name,
        oai_id: oaiId,
        county: String(props.county || "").trim(),
        state: String(props.state || "OH").trim(),
        layer: String(props.layer || "").trim(),
        site_type: siteType,
        status: status,
        visibility: visibility,
        notes: String(props.notes || props.description || "").trim(),
        citations: normalizeCitations(props.citations),
        renders: normalizeRenders(props.renders),
        lidar_preset: normalizePreset(props.lidar_preset, siteType),
        private_refs: privateRefs,
      },
    };
  }

  function normalizeCollection(raw) {
    var featuresIn = [];
    var metaIn = {};
    if (raw && raw.type === "FeatureCollection" && Array.isArray(raw.features)) {
      featuresIn = raw.features;
      metaIn = raw.metadata && typeof raw.metadata === "object" ? raw.metadata : {};
    } else if (raw && raw.type === "Feature") {
      featuresIn = [raw];
    }

    var features = [];
    var seenIds = {};
    for (var i = 0; i < featuresIn.length; i++) {
      var f = normalizeFeature(featuresIn[i], i);
      if (!f) continue;
      var baseId = f.id;
      var suffix = 2;
      while (seenIds[f.id]) {
        f.id = baseId + "_" + suffix++;
      }
      seenIds[f.id] = true;
      features.push(f);
    }

    return {
      type: "FeatureCollection",
      metadata: {
        title: String(metaIn.title || "Earthworks Research Atlas").trim(),
        region: String(metaIn.region || "").trim(),
        updated_at: String(metaIn.updated_at || new Date().toISOString()),
        stewardship_notice: String(metaIn.stewardship_notice || DEFAULT_STEWARDSHIP_NOTICE),
      },
      features: features,
    };
  }

  function getFeatureCentroid(feature) {
    if (!feature || !feature.geometry) return null;
    var g = feature.geometry;
    if (g.type === "Point") {
      return { lat: Number(g.coordinates[1]), lon: Number(g.coordinates[0]) };
    }
    var pts = [];
    function walk(arr) {
      if (!Array.isArray(arr)) return;
      if (typeof arr[0] === "number" && typeof arr[1] === "number") {
        pts.push(arr);
      } else {
        for (var i = 0; i < arr.length; i++) walk(arr[i]);
      }
    }
    walk(g.coordinates);
    if (pts.length === 0) return null;
    var sumLon = 0;
    var sumLat = 0;
    for (var j = 0; j < pts.length; j++) {
      sumLon += Number(pts[j][0]);
      sumLat += Number(pts[j][1]);
    }
    return { lat: sumLat / pts.length, lon: sumLon / pts.length };
  }

  function roundCoords(coords, decimals) {
    if (!Array.isArray(coords)) return coords;
    if (typeof coords[0] === "number") {
      return coords.map(function (n) {
        return Number(Number(n).toFixed(decimals));
      });
    }
    return coords.map(function (c) {
      return roundCoords(c, decimals);
    });
  }

  /**
   * Produces a vetted, copyright-safe GeoJSON copy for academic transfer:
   *  - Excludes all features whose visibility is not in allowedVisibilities (private excluded by default).
   *  - Strips all `private_refs` and rejects any PDF/document paths.
   *  - Keeps only standard citations, coordinates, notes, lidar_preset, and safe custom image renders.
   */
  function sanitizeForExport(collection, options) {
    var opts = options || {};
    var allowedVis = opts.allowedVisibilities || ["researcher", "public_summary"];
    var allowSet = {};
    for (var i = 0; i < allowedVis.length; i++) allowSet[allowedVis[i]] = true;

    var normalized = normalizeCollection(collection);
    var outFeatures = [];
    var referencedRenders = {};
    var excludedPrivateCount = 0;
    var strippedRefCount = 0;

    for (var j = 0; j < normalized.features.length; j++) {
      var feat = normalized.features[j];
      var p = feat.properties;
      if (!allowSet[p.visibility]) {
        excludedPrivateCount++;
        continue;
      }

      if (p.private_refs && p.private_refs.length > 0) {
        strippedRefCount += p.private_refs.length;
      }

      var cleanRenders = [];
      for (var r = 0; r < p.renders.length; r++) {
        var safeFile = sanitizeRenderPath(p.renders[r].file);
        if (safeFile) {
          cleanRenders.push({
            file: safeFile,
            kind: p.renders[r].kind || "hillshade",
            caption: p.renders[r].caption || "",
          });
          referencedRenders[safeFile] = true;
        }
      }

      var geomCopy = JSON.parse(JSON.stringify(feat.geometry));
      if (typeof opts.coordDecimals === "number" && opts.coordDecimals >= 1) {
        geomCopy.coordinates = roundCoords(geomCopy.coordinates, opts.coordDecimals);
      }

      var cleanPreset = {
        span_ft: p.lidar_preset.span_ft,
        mode: p.lidar_preset.mode,
        hs_mode: p.lidar_preset.hs_mode,
        sun_az: p.lidar_preset.sun_az,
        sun_alt: p.lidar_preset.sun_alt,
      };

      outFeatures.push({
        type: "Feature",
        id: feat.id,
        geometry: geomCopy,
        properties: {
          name: p.name,
          oai_id: p.oai_id,
          county: p.county,
          state: p.state,
          layer: p.layer,
          site_type: p.site_type,
          status: p.status,
          visibility: p.visibility,
          notes: p.notes,
          citations: p.citations.slice(),
          renders: cleanRenders,
          lidar_preset: cleanPreset,
        },
      });
    }

    var notice = String(opts.stewardshipNotice || normalized.metadata.stewardship_notice || DEFAULT_STEWARDSHIP_NOTICE);
    var sanitized = {
      type: "FeatureCollection",
      metadata: {
        title: String(opts.title || normalized.metadata.title || "Earthworks Research Atlas"),
        region: normalized.metadata.region || "",
        exported_at: new Date().toISOString(),
        stewardship_notice: notice,
      },
      features: outFeatures,
    };

    return {
      geojson: sanitized,
      referencedRenderFiles: Object.keys(referencedRenders).sort(),
      excludedPrivateCount: excludedPrivateCount,
      strippedRefCount: strippedRefCount,
    };
  }

  /**
   * Builds a hash-fragment URL into the LiDAR Bare-Earth Viewer (#lat=...&lon=...).
   * Using `#` ensures coordinates stay strictly client-side and are never sent in HTTP requests.
   */
  function buildViewerHashUrl(feature, viewerBaseUrl, overrideMode, overrideHsMode) {
    var center = getFeatureCentroid(feature);
    if (!center) return "";
    var p = (feature && feature.properties) || {};
    var preset = p.lidar_preset || normalizePreset(null, p.site_type);
    var mode = overrideMode || preset.mode || "3d";
    var hsMode = overrideHsMode || preset.hs_mode || "lrm";
    var label = p.oai_id && p.name.indexOf(p.oai_id) === -1 ? p.name + " (" + p.oai_id + ")" : p.name || "";

    var spanFt = preset.span_ft || 2500;
    var params = new URLSearchParams();
    params.set("lat", center.lat.toFixed(6));
    params.set("lon", center.lon.toFixed(6));
    params.set("span", String(spanFt));
    params.set("source", spanFt <= 4500 ? "ept_ultra" : "ept_high");
    params.set("mode", mode);
    params.set("hsMode", hsMode);
    params.set("az", String(preset.sun_az));
    params.set("alt", String(preset.sun_alt));
    if (label) params.set("label", label);

    var base = viewerBaseUrl || "./index.html";
    return base.replace(/#.*$/, "") + "#" + params.toString();
  }

  NS.Schema = {
    SITE_TYPES: SITE_TYPES,
    SITE_STATUSES: SITE_STATUSES,
    VISIBILITIES: VISIBILITIES,
    RENDER_KINDS: RENDER_KINDS,
    DEFAULT_STEWARDSHIP_NOTICE: DEFAULT_STEWARDSHIP_NOTICE,
    ALLOWED_IMAGE_EXT_RE: ALLOWED_IMAGE_EXT_RE,
    BLOCKED_DOC_EXT_RE: BLOCKED_DOC_EXT_RE,
    makeSafeId: makeSafeId,
    extractTrinomial: extractTrinomial,
    sanitizeRenderPath: sanitizeRenderPath,
    normalizeFeature: normalizeFeature,
    normalizeCollection: normalizeCollection,
    getFeatureCentroid: getFeatureCentroid,
    sanitizeForExport: sanitizeForExport,
    buildViewerHashUrl: buildViewerHashUrl,
  };
})(window);
