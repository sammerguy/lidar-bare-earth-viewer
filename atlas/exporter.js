// Earthworks Atlas — Pure-JS ZIP Packager for Vetted Offline Researcher Bundles & QGIS GeoJSON Exports.
// Guarantees:
//  1. Strips all `private` sites (unless explicitly changed) and ALWAYS strips `private_refs` & PDFs.
//  2. Generates zero-install `file://` bundles with inlined `data.js` (no CORS / ES-module errors)
//     AND a clean standalone `sites.geojson` right in the archive root for QGIS / ArcGIS.

(function (global) {
  "use strict";

  var NS = (global.EarthworksAtlas = global.EarthworksAtlas || {});
  var Schema = NS.Schema;

  // ---- Pure-JS CRC-32 & PKZIP Builder (Store method 0 — instant, universal compatibility) ----
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function buildZipBlob(files) {
    var encoder = new TextEncoder();
    var now = new Date();
    var dosTime =
      ((now.getHours() & 0x1f) << 11) |
      ((now.getMinutes() & 0x3f) << 5) |
      ((now.getSeconds() >> 1) & 0x1f);
    var dosDate =
      (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
      (((now.getMonth() + 1) & 0x0f) << 5) |
      (now.getDate() & 0x1f);

    var localParts = [];
    var centralParts = [];
    var offset = 0;

    for (var i = 0; i < files.length; i++) {
      var nameBytes = encoder.encode(files[i].name);
      var dataBytes =
        files[i].bytes instanceof Uint8Array
          ? files[i].bytes
          : encoder.encode(String(files[i].text || ""));
      var crc = crc32(dataBytes);
      var size = dataBytes.length;

      // Local File Header (30 bytes + name)
      var lh = new Uint8Array(30 + nameBytes.length);
      var ldv = new DataView(lh.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true); // version needed
      ldv.setUint16(6, 0x0800, true); // UTF-8 flag
      ldv.setUint16(8, 0, true); // store (no compression)
      ldv.setUint16(10, dosTime, true);
      ldv.setUint16(12, dosDate, true);
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, size, true);
      ldv.setUint32(22, size, true);
      ldv.setUint16(26, nameBytes.length, true);
      ldv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);

      localParts.push(lh, dataBytes);

      // Central Directory Header (46 bytes + name)
      var ch = new Uint8Array(46 + nameBytes.length);
      var cdv = new DataView(ch.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint16(12, dosTime, true);
      cdv.setUint16(14, dosDate, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, size, true);
      cdv.setUint32(24, size, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint16(30, 0, true);
      cdv.setUint16(32, 0, true);
      cdv.setUint16(34, 0, true);
      cdv.setUint16(36, 0, true);
      cdv.setUint32(38, 0, true);
      cdv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);

      centralParts.push(ch);
      offset += lh.length + size;
    }

    var cdSize = 0;
    for (var j = 0; j < centralParts.length; j++) cdSize += centralParts[j].length;

    var eocd = new Uint8Array(22);
    var edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(4, 0, true);
    edv.setUint16(6, 0, true);
    edv.setUint16(8, files.length, true);
    edv.setUint16(10, files.length, true);
    edv.setUint32(12, cdSize, true);
    edv.setUint32(16, offset, true);
    edv.setUint16(20, 0, true);

    return new Blob(localParts.concat(centralParts, [eocd]), { type: "application/zip" });
  }

  function downloadBlob(filename, blob) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 8000);
  }

  function exportSanitizedGeoJson(collection, options) {
    var res = Schema.sanitizeForExport(collection, options);
    var text = JSON.stringify(res.geojson, null, 2) + "\n";
    var stamp = new Date().toISOString().slice(0, 10);
    var filename = (options && options.filename) || "earthworks_vetted_" + stamp + ".geojson";
    downloadBlob(filename, new Blob([text], { type: "application/geo+json; charset=utf-8" }));
    return res;
  }

  function buildDataJs(sanitizedGeojson, viewerBaseUrl, stewardshipNotice) {
    var payload = {
      readOnly: true,
      exportedAt: new Date().toISOString(),
      viewerBaseUrl: viewerBaseUrl || "https://sammerguy.github.io/lidar-bare-earth-viewer/",
      stewardshipNotice: stewardshipNotice || Schema.DEFAULT_STEWARDSHIP_NOTICE,
      geojson: sanitizedGeojson,
    };
    // Escape </script> defensively so inlined JS can never break HTML parsing if embedded
    var jsonStr = JSON.stringify(payload, null, 2).replace(/<\/script/gi, "<\\/script");
    return (
      "// Auto-generated read-only Earthworks Atlas data bundle for zero-install file:// opening.\n" +
      "// Standalone QGIS-compatible GeoJSON is also provided alongside this file as sites.geojson.\n" +
      "window.__PRELOADED_ATLAS__ = " +
      jsonStr +
      ";\n"
    );
  }

  function buildResearcherReadme(title, siteCount, renderCount, viewerBaseUrl) {
    return (
      title +
      " — Offline Researcher Bundle\n" +
      "============================================================\n\n" +
      "Sites included: " +
      siteCount +
      "\n" +
      "Custom LiDAR renders included: " +
      renderCount +
      "\n" +
      "Exported: " +
      new Date().toISOString().slice(0, 10) +
      "\n\n" +
      "HOW TO OPEN (ZERO INSTALL REQUIRED)\n" +
      "-----------------------------------\n" +
      "1. Extract (unzip) this entire folder onto your computer.\n" +
      "2. Double-click `atlas.html` to open it directly in Chrome, Edge, or Firefox.\n" +
      "   - No Python, no server, and no software installation is required.\n" +
      "   - The map opens in Read-Only mode with all site cards, filters, citations,\n" +
      "     and pre-rendered Hillshade / LRM / RRIM crops loaded locally.\n" +
      "3. Click `Fly in 3D` or `2D LiDAR Relief` on any site to open the interactive\n" +
      "   Bare-Earth LiDAR Viewer (" +
      viewerBaseUrl +
      ") centered on that site.\n" +
      "   - Coordinates are passed in the URL `#hash` fragment only, which stays\n" +
      "     inside your browser and is never sent in HTTP requests.\n\n" +
      "USING IN QGIS / ARCGIS\n" +
      "----------------------\n" +
      "- Drag and drop `sites.geojson` directly into QGIS or ArcGIS Pro.\n" +
      "- Standard WGS84 (EPSG:4326) GeoJSON containing site coordinates, OAI IDs,\n" +
      "  status tags, notes, and bibliographic citations (no copyrighted PDFs).\n\n" +
      "SITE PROTECTION\n" +
      "---------------\n" +
      "Please read `DATA_STEWARDSHIP_NOTICE.txt`. Do not publish exact site\n" +
      "coordinates publicly.\n"
    );
  }

  var SHELL_ASSETS = [
    "atlas.html",
    "atlas/atlas.css",
    "atlas/schema.js",
    "atlas/data-io.js",
    "atlas/exporter.js",
    "atlas/atlas.js",
    "vendor/leaflet/leaflet.js",
    "vendor/leaflet/leaflet.css",
    "vendor/leaflet/LICENSE",
  ];

  async function fetchAssetBytes(relPath) {
    var resp = await fetch("./" + relPath, { cache: "no-store" });
    if (!resp.ok) throw new Error("Failed to bundle " + relPath + " (HTTP " + resp.status + ")");
    return new Uint8Array(await resp.arrayBuffer());
  }

  async function exportResearcherZip(collection, renderBlobResolver, options) {
    var opts = options || {};
    var viewerBaseUrl =
      opts.viewerBaseUrl || "https://sammerguy.github.io/lidar-bare-earth-viewer/";
    var res = Schema.sanitizeForExport(collection, opts);
    var sanitized = res.geojson;
    var notice = sanitized.metadata.stewardship_notice || Schema.DEFAULT_STEWARDSHIP_NOTICE;

    var zipEntries = [];
    var bundledShell = true;

    // 1. Bundle clean offline Atlas shell + local Leaflet (works over file://!)
    try {
      for (var i = 0; i < SHELL_ASSETS.length; i++) {
        var assetPath = SHELL_ASSETS[i];
        var bytes = await fetchAssetBytes(assetPath);
        zipEntries.push({ name: assetPath, bytes: bytes });
      }
    } catch (_) {
      // If running from file:// itself, fetch("./atlas.html") is blocked by browser same-origin rules.
      bundledShell = false;
    }

    // 2. Inline data.js (for zero-install file:// opening) + standalone sites.geojson (for QGIS)
    zipEntries.push({
      name: "data.js",
      text: buildDataJs(sanitized, viewerBaseUrl, notice),
    });
    zipEntries.push({
      name: "sites.geojson",
      text: JSON.stringify(sanitized, null, 2) + "\n",
    });

    // 3. Copy ONLY custom image renders referenced by approved sites (NEVER private-refs or PDFs!)
    var copiedRenders = 0;
    for (var r = 0; r < res.referencedRenderFiles.length; r++) {
      var relFile = Schema.sanitizeRenderPath(res.referencedRenderFiles[r]);
      if (!relFile) continue;
      var blob = renderBlobResolver ? await renderBlobResolver(relFile) : null;
      if (blob) {
        var imgBytes = new Uint8Array(await blob.arrayBuffer());
        zipEntries.push({ name: relFile, bytes: imgBytes });
        copiedRenders++;
      }
    }

    // 4. Stewardship notice & researcher README
    zipEntries.push({
      name: "DATA_STEWARDSHIP_NOTICE.txt",
      text: notice + "\n",
    });
    zipEntries.push({
      name: "README_FOR_RESEARCHERS.txt",
      text: buildResearcherReadme(
        sanitized.metadata.title,
        sanitized.features.length,
        copiedRenders,
        viewerBaseUrl
      ),
    });

    var zipBlob = buildZipBlob(zipEntries);
    var stamp = new Date().toISOString().slice(0, 10);
    var slug = Schema.makeSafeId(sanitized.metadata.title, 0).slice(0, 40);
    var outFilename = opts.filename || slug + "_Researcher_Bundle_" + stamp + ".zip";
    downloadBlob(outFilename, zipBlob);

    return {
      filename: outFilename,
      siteCount: sanitized.features.length,
      excludedPrivateCount: res.excludedPrivateCount,
      strippedRefCount: res.strippedRefCount,
      copiedRenders: copiedRenders,
      bundledShell: bundledShell,
      sizeBytes: zipBlob.size,
    };
  }

  NS.Exporter = {
    buildZipBlob: buildZipBlob,
    buildDataJs: buildDataJs,
    exportSanitizedGeoJson: exportSanitizedGeoJson,
    exportResearcherZip: exportResearcherZip,
  };
})(window);
