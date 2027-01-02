// Earthworks Atlas — Local-First Data I/O, Pure-JS ZIP/KMZ Reader, Google My Maps Importer & File System Access API.
// Classic script (works identically over file://, localhost, and HTTPS with zero external dependencies).

(function (global) {
  "use strict";

  var NS = (global.EarthworksAtlas = global.EarthworksAtlas || {});
  var Schema = NS.Schema;

  function guessImageMime(filename) {
    var lower = String(filename || "").toLowerCase();
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    if (lower.endsWith(".webp")) return "image/webp";
    if (lower.endsWith(".svg")) return "image/svg+xml";
    return "application/octet-stream";
  }

  function sanitizeFilename(name) {
    return String(name || "image.png")
      .split(/[\\/]/)
      .pop()
      .replace(/[^A-Za-z0-9._-]+/g, "_")
      .replace(/^_+/, "");
  }

  // ---- Pure-JS ZIP Reader (Store + Deflate-Raw via native DecompressionStream) ----
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("This browser does not support DecompressionStream for compressed .kmz/.zip archives.");
    }
    var ds = new DecompressionStream("deflate-raw");
    var writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    var ab = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(ab);
  }

  async function readZipEntries(arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    var dv = new DataView(arrayBuffer);
    var len = bytes.length;

    // Locate End of Central Directory (EOCD) signature 0x06054b50
    var minStart = Math.max(0, len - 65557);
    var eocdPos = -1;
    for (var i = len - 22; i >= minStart; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos === -1) {
      throw new Error("Not a valid ZIP / KMZ archive (EOCD header not found).");
    }

    var totalEntries = dv.getUint16(eocdPos + 10, true);
    var cdOffset = dv.getUint32(eocdPos + 16, true);
    var decoder = new TextDecoder("utf-8");

    var entries = [];
    var ptr = cdOffset;
    for (var n = 0; n < totalEntries && ptr + 46 <= len; n++) {
      if (dv.getUint32(ptr, true) !== 0x02014b50) break;
      var method = dv.getUint16(ptr + 10, true);
      var compSize = dv.getUint32(ptr + 20, true);
      var nameLen = dv.getUint16(ptr + 28, true);
      var extraLen = dv.getUint16(ptr + 30, true);
      var commentLen = dv.getUint16(ptr + 32, true);
      var localHeaderOffset = dv.getUint32(ptr + 42, true);

      var entryName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;

      if (entryName.endsWith("/")) continue;
      if (localHeaderOffset + 30 > len) continue;
      if (dv.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;

      var lhNameLen = dv.getUint16(localHeaderOffset + 26, true);
      var lhExtraLen = dv.getUint16(localHeaderOffset + 28, true);
      var dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      var slice = bytes.subarray(dataStart, dataStart + compSize);

      var contentBytes;
      if (method === 0) {
        contentBytes = slice.slice();
      } else if (method === 8) {
        contentBytes = await inflateRaw(slice);
      } else {
        continue; // unsupported compression method
      }

      entries.push({ name: entryName, bytes: contentBytes });
    }
    return entries;
  }

  // ---- Google My Maps KML / KMZ Parser ----
  function guessTypeFromText(name, notes) {
    var txt = (name + " " + notes).toLowerCase();
    if (/hilltop|fortification|\bfort\b/.test(txt)) return "hilltop_fort";
    if (/enclosure|circle|square|octag|geometric|wall|works/.test(txt)) return "enclosure";
    if (/effigy|serpent|alligator/.test(txt)) return "effigy";
    if (/cemetery|burial/.test(txt)) return "cemetery";
    if (/poss\.|possible|probable|suspected|\?/.test(txt)) return "possible";
    if (/mound/.test(txt)) return "mound";
    return "other";
  }

  function guessStatusFromText(name, notes) {
    var txt = (name + " " + notes).toLowerCase();
    if (/excavated|destroyed|leveled|quarried|paved|gone/.test(txt)) return "excavated_destroyed";
    if (/lost|plowed|faint|scar/.test(txt)) return "plowed_faint";
    if (/poss\.|possible|unconfirmed/.test(txt)) return "unconfirmed";
    return "extant";
  }

  function stripHtmlKeepText(html) {
    var div = document.createElement("div");
    div.innerHTML = String(html || "").replace(/<br\s*\/?>/gi, "\n");
    return (div.textContent || div.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
  }

  function extractImgSourcesFromHtml(html) {
    var out = [];
    var re = /<img[^>]+src=["']([^"']+)["']/gi;
    var m;
    while ((m = re.exec(String(html || ""))) !== null) {
      out.push(m[1]);
    }
    return out;
  }

  function parseKmlCoordString(str) {
    var pts = [];
    var tokens = String(str || "").trim().split(/\s+/);
    for (var i = 0; i < tokens.length; i++) {
      var parts = tokens[i].split(",");
      if (parts.length < 2) continue;
      var lon = parseFloat(parts[0]);
      var lat = parseFloat(parts[1]);
      if (isFinite(lat) && isFinite(lon)) {
        pts.push([lon, lat]);
      }
    }
    return pts;
  }

  function parseKmlText(kmlText, embeddedImageMap) {
    var parser = new DOMParser();
    var xml = parser.parseFromString(kmlText, "application/xml");
    var parseErr = xml.querySelector("parsererror");
    if (parseErr) {
      throw new Error("Invalid KML XML: " + parseErr.textContent.slice(0, 140));
    }

    var docNameEl = xml.querySelector("Document > name");
    var docTitle = docNameEl ? docNameEl.textContent.trim() : "Imported Earthworks Atlas";
    var features = [];
    var renderBlobs = {};
    var usedRenderNames = {};

    function claimRenderBlob(rawRef, siteId) {
      if (!embeddedImageMap || !rawRef) return null;
      var norm = String(rawRef).replace(/\\/g, "/").replace(/^\.?\//, "");
      var bytes = embeddedImageMap[norm] || embeddedImageMap[norm.toLowerCase()];
      if (!bytes) {
        var baseOnly = norm.split("/").pop().toLowerCase();
        bytes = embeddedImageMap["__base__" + baseOnly];
      }
      if (!bytes) return null;

      var extMatch = norm.match(/\.(png|jpe?g|webp|svg)$/i);
      var ext = extMatch ? extMatch[0].toLowerCase() : ".jpg";
      var cleanBase = sanitizeFilename(siteId + "_" + norm.split("/").pop());
      if (!Schema.ALLOWED_IMAGE_EXT_RE.test(cleanBase)) cleanBase += ext;

      var outPath = "renders/" + cleanBase;
      var idx = 2;
      while (usedRenderNames[outPath]) {
        outPath = "renders/" + cleanBase.replace(/(\.[^.]+)$/, "_" + idx++ + "$1");
      }
      usedRenderNames[outPath] = true;
      renderBlobs[outPath] = new Blob([bytes], { type: guessImageMime(outPath) });
      return outPath;
    }

    function walkContainer(node, layerName) {
      var children = node.children || [];
      for (var i = 0; i < children.length; i++) {
        var el = children[i];
        var tag = el.localName || el.nodeName;
        if (tag === "Folder" || tag === "Document") {
          var folderNameEl = null;
          for (var c = 0; c < el.children.length; c++) {
            if ((el.children[c].localName || el.children[c].nodeName) === "name") {
              folderNameEl = el.children[c];
              break;
            }
          }
          var nextLayer = tag === "Folder" && folderNameEl ? folderNameEl.textContent.trim() : layerName;
          walkContainer(el, nextLayer);
        } else if (tag === "Placemark") {
          var nameEl = el.querySelector("name");
          var descEl = el.querySelector("description");
          var name = nameEl ? nameEl.textContent.trim() : "Untitled Site";
          var rawDesc = descEl ? descEl.textContent : "";
          var notes = stripHtmlKeepText(rawDesc);

          var geometry = null;
          var pointEl = el.querySelector("Point > coordinates");
          var polyEl = el.querySelector("Polygon outerBoundaryIs LinearRing coordinates");
          var lineEl = el.querySelector("LineString > coordinates");

          if (pointEl) {
            var pPts = parseKmlCoordString(pointEl.textContent);
            if (pPts.length > 0) geometry = { type: "Point", coordinates: pPts[0] };
          } else if (polyEl) {
            var ring = parseKmlCoordString(polyEl.textContent);
            if (ring.length >= 3) {
              var first = ring[0];
              var last = ring[ring.length - 1];
              if (first[0] !== last[0] || first[1] !== last[1]) ring.push(first.slice());
              geometry = { type: "Polygon", coordinates: [ring] };
            }
          } else if (lineEl) {
            var lPts = parseKmlCoordString(lineEl.textContent);
            if (lPts.length >= 2) geometry = { type: "LineString", coordinates: lPts };
          }

          if (!geometry) continue;

          var oaiId = Schema.extractTrinomial(name + " " + notes);
          var siteId = Schema.makeSafeId(oaiId || name, features.length);
          var siteType = guessTypeFromText(name, notes);
          var status = guessStatusFromText(name, notes);

          // Collect images embedded in description HTML or gx_media_links
          var imgRefs = extractImgSourcesFromHtml(rawDesc);
          var dataEls = el.querySelectorAll("ExtendedData Data");
          for (var d = 0; d < dataEls.length; d++) {
            var dName = (dataEls[d].getAttribute("name") || "").toLowerCase();
            var valEl = dataEls[d].querySelector("value");
            var valTxt = valEl ? valEl.textContent.trim() : "";
            if (!valTxt) continue;
            if (dName === "gx_media_links") {
              var parts = valTxt.split(/\s+/);
              for (var p = 0; p < parts.length; p++) imgRefs.push(parts[p]);
            }
          }

          var renders = [];
          for (var r = 0; r < imgRefs.length; r++) {
            var claimed = claimRenderBlob(imgRefs[r], siteId);
            if (claimed) {
              renders.push({ file: claimed, kind: "hillshade", caption: "Imported from Google My Maps" });
            }
          }

          // Extract simple book/page citations if present (e.g. "Pg 202 The Mound Builders")
          var citations = [];
          var pgMatch = notes.match(/\b(?:pg\.?|p\.?)\s*(\d+[a-z]?)\s+([A-Z][A-Za-z0-9 '&-]{3,45})/);
          if (pgMatch) {
            citations.push({ source: pgMatch[2].trim(), page: pgMatch[1].trim() });
          }

          features.push(
            Schema.normalizeFeature(
              {
                type: "Feature",
                id: siteId,
                geometry: geometry,
                properties: {
                  name: name,
                  oai_id: oaiId,
                  county: "",
                  state: "OH",
                  layer: layerName || "",
                  site_type: siteType,
                  status: status,
                  // Default to PRIVATE on import so sensitive sites are never exported until explicitly approved!
                  visibility: "private",
                  notes: notes,
                  citations: citations,
                  renders: renders,
                },
              },
              features.length
            )
          );
        }
      }
    }

    walkContainer(xml.documentElement, "");
    var collection = Schema.normalizeCollection({
      type: "FeatureCollection",
      metadata: { title: docTitle, updated_at: new Date().toISOString() },
      features: features,
    });
    return { geojson: collection, renderBlobs: renderBlobs };
  }

  async function importKmzOrZip(file) {
    var ab = await file.arrayBuffer();
    var entries = await readZipEntries(ab);
    var decoder = new TextDecoder("utf-8");

    // Case 1: Exported Atlas Bundle (.zip with sites.geojson + renders/*)
    var geojsonEntry = entries.find(function (e) {
      return /(^|\/)sites\.geojson$/i.test(e.name) || /\.geojson$/i.test(e.name);
    });
    if (geojsonEntry) {
      var parsed = JSON.parse(decoder.decode(geojsonEntry.bytes));
      var renderBlobs = {};
      for (var i = 0; i < entries.length; i++) {
        var e = entries[i];
        var safePath = Schema.sanitizeRenderPath(e.name);
        if (safePath) {
          renderBlobs[safePath] = new Blob([e.bytes], { type: guessImageMime(safePath) });
        }
      }
      return {
        sourceKind: "zip-bundle",
        geojson: Schema.normalizeCollection(parsed),
        renderBlobs: renderBlobs,
      };
    }

    // Case 2: Google My Maps .kmz (doc.kml + embedded images)
    var kmlEntry = entries.find(function (e) {
      return /\.kml$/i.test(e.name);
    });
    if (!kmlEntry) {
      throw new Error("Archive contains neither a .geojson file nor a .kml file.");
    }
    var embedded = {};
    for (var j = 0; j < entries.length; j++) {
      var ent = entries[j];
      if (Schema.ALLOWED_IMAGE_EXT_RE.test(ent.name)) {
        var norm = ent.name.replace(/\\/g, "/").replace(/^\.?\//, "");
        embedded[norm] = ent.bytes;
        embedded[norm.toLowerCase()] = ent.bytes;
        embedded["__base__" + norm.split("/").pop().toLowerCase()] = ent.bytes;
      }
    }
    var res = parseKmlText(decoder.decode(kmlEntry.bytes), embedded);
    return {
      sourceKind: "kmz",
      geojson: res.geojson,
      renderBlobs: res.renderBlobs,
    };
  }

  // ---- File System Access API (Local Folder Read & Write) ----
  async function openLocalFolder() {
    if (typeof window.showDirectoryPicker !== "function") {
      throw new Error("Your browser does not support File System Access API. Use 'Load Files / Drop Folder' instead.");
    }
    var dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
    var geojson = null;
    var renderBlobs = {};

    // Read sites.geojson (or first .geojson in folder)
    var geoFileHandle = null;
    try {
      geoFileHandle = await dirHandle.getFileHandle("sites.geojson");
    } catch (_) {
      for await (var entry of dirHandle.values()) {
        if (entry.kind === "file" && /\.geojson$/i.test(entry.name)) {
          geoFileHandle = entry;
          break;
        }
      }
    }

    if (geoFileHandle) {
      var f = await geoFileHandle.getFile();
      geojson = Schema.normalizeCollection(JSON.parse(await f.text()));
    } else {
      geojson = Schema.normalizeCollection({ type: "FeatureCollection", features: [] });
    }

    // Read renders/ subfolder (images only — strictly skips private-refs/ and PDFs!)
    try {
      var rendersDir = await dirHandle.getDirectoryHandle("renders");
      for await (var rEntry of rendersDir.values()) {
        if (rEntry.kind === "file" && Schema.ALLOWED_IMAGE_EXT_RE.test(rEntry.name)) {
          var imgFile = await rEntry.getFile();
          renderBlobs["renders/" + rEntry.name] = imgFile;
        }
      }
    } catch (_) {
      // renders/ folder does not exist yet — fine!
    }

    return {
      dirHandle: dirHandle,
      folderName: dirHandle.name,
      geojson: geojson,
      renderBlobs: renderBlobs,
    };
  }

  async function saveToLocalFolder(dirHandle, collection, renderBlobs) {
    if (!dirHandle) throw new Error("No local folder handle open.");
    var normalized = Schema.normalizeCollection(collection);
    normalized.metadata.updated_at = new Date().toISOString();

    var geoHandle = await dirHandle.getFileHandle("sites.geojson", { create: true });
    var writable = await geoHandle.createWritable();
    await writable.write(JSON.stringify(normalized, null, 2) + "\n");
    await writable.close();

    var savedRenders = 0;
    var keys = Object.keys(renderBlobs || {});
    if (keys.length > 0) {
      var rendersDir = await dirHandle.getDirectoryHandle("renders", { create: true });
      for (var i = 0; i < keys.length; i++) {
        var relPath = Schema.sanitizeRenderPath(keys[i]);
        var blob = renderBlobs[keys[i]];
        if (!relPath || !blob) continue;
        var baseName = relPath.split("/").pop();
        var fh = await rendersDir.getFileHandle(baseName, { create: true });
        var w = await fh.createWritable();
        await w.write(blob);
        await w.close();
        savedRenders++;
      }
    }
    return { features: normalized.features.length, savedRenders: savedRenders };
  }

  // ---- Local server.py (--data) Adapter ----
  async function checkLocalServerData() {
    if (window.location.protocol === "file:") return { mounted: false };
    var host = window.location.hostname;
    if (host !== "localhost" && host !== "127.0.0.1") return { mounted: false };
    try {
      var resp = await fetch("./api/atlas-status", { cache: "no-store" });
      if (!resp.ok) return { mounted: false };
      return await resp.json();
    } catch (_) {
      return { mounted: false };
    }
  }

  async function loadFromLocalServer() {
    var resp = await fetch("./local-data/sites.geojson", { cache: "no-store" });
    if (!resp.ok) {
      if (resp.status === 404) {
        return Schema.normalizeCollection({ type: "FeatureCollection", features: [] });
      }
      throw new Error("Failed to read local-data/sites.geojson (HTTP " + resp.status + ")");
    }
    return Schema.normalizeCollection(await resp.json());
  }

  async function saveToLocalServer(collection, dirtyRenderBlobs) {
    var normalized = Schema.normalizeCollection(collection);
    normalized.metadata.updated_at = new Date().toISOString();

    var resp = await fetch("./local-data/sites.geojson", {
      method: "PUT",
      headers: { "Content-Type": "application/geo+json" },
      body: JSON.stringify(normalized, null, 2),
    });
    if (!resp.ok) {
      throw new Error("Local server refused save (HTTP " + resp.status + ")");
    }

    var keys = Object.keys(dirtyRenderBlobs || {});
    for (var i = 0; i < keys.length; i++) {
      var rel = Schema.sanitizeRenderPath(keys[i]);
      var blob = dirtyRenderBlobs[keys[i]];
      if (!rel || !blob) continue;
      var base = rel.split("/").pop();
      await fetch("./local-data/renders/" + encodeURIComponent(base), {
        method: "PUT",
        body: blob,
      });
    }
    return await resp.json();
  }

  // ---- Generic FileList Loader (Drag-Drop or File/Folder Input) ----
  async function loadFromFileList(fileList) {
    var files = Array.from(fileList || []);
    if (files.length === 0) throw new Error("No files selected.");

    // Single .kmz or .zip bundle
    if (files.length === 1 && /\.(kmz|zip)$/i.test(files[0].name)) {
      return await importKmzOrZip(files[0]);
    }
    // Single .kml
    if (files.length === 1 && /\.kml$/i.test(files[0].name)) {
      var kmlRes = parseKmlText(await files[0].text(), {});
      return { sourceKind: "kml", geojson: kmlRes.geojson, renderBlobs: kmlRes.renderBlobs };
    }

    // Folder or mixed selection: find .geojson / .kml + any render images (strictly ignore private-refs/ & PDFs)
    var geoFile = null;
    var kmlFile = null;
    var renderBlobs = {};

    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var rel = String(f.webkitRelativePath || f.name).replace(/\\/g, "/");
      if (/private-refs\//i.test(rel) || Schema.BLOCKED_DOC_EXT_RE.test(rel)) {
        continue; // Never load copyrighted PDFs or private-refs
      }
      if (/\.geojson$/i.test(f.name) || f.name.toLowerCase() === "sites.json") {
        if (!geoFile || f.name.toLowerCase() === "sites.geojson") geoFile = f;
      } else if (/\.kml$/i.test(f.name)) {
        kmlFile = f;
      } else if (Schema.ALLOWED_IMAGE_EXT_RE.test(f.name)) {
        renderBlobs["renders/" + f.name] = f;
      }
    }

    if (geoFile) {
      var parsed = JSON.parse(await geoFile.text());
      return {
        sourceKind: "geojson",
        geojson: Schema.normalizeCollection(parsed),
        renderBlobs: renderBlobs,
      };
    }
    if (kmlFile) {
      var embedded = {};
      var rKeys = Object.keys(renderBlobs);
      for (var k = 0; k < rKeys.length; k++) {
        var b = new Uint8Array(await renderBlobs[rKeys[k]].arrayBuffer());
        var bn = rKeys[k].split("/").pop().toLowerCase();
        embedded["__base__" + bn] = b;
      }
      var res = parseKmlText(await kmlFile.text(), embedded);
      return { sourceKind: "kml", geojson: res.geojson, renderBlobs: res.renderBlobs };
    }

    throw new Error("Could not find a .geojson, .kmz, .kml, or .zip bundle in the dropped files.");
  }

  // ---- Local Browser Workspace Persistence (IndexedDB — 100% Private On-Device) ----
  var IDB_NAME = "earthworks_atlas_local_workspace_v1";
  var IDB_STORE = "workspace";

  function openWorkspaceDb() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      var req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("Failed to open IndexedDB")); };
    });
  }

  async function saveWorkspaceCache(collection, renderBlobs, meta) {
    if (window.location.protocol === "file:") return false;
    try {
      var db = await openWorkspaceDb();
      var tx = db.transaction(IDB_STORE, "readwrite");
      var store = tx.objectStore(IDB_STORE);
      store.put(
        {
          geojson: Schema.normalizeCollection(collection),
          savedAt: new Date().toISOString(),
          folderName: (meta && meta.folderName) || "",
          dirty: Boolean(meta && meta.dirty),
        },
        "current"
      );
      if (renderBlobs) {
        var keys = Object.keys(renderBlobs);
        for (var i = 0; i < keys.length; i++) {
          var rel = Schema.sanitizeRenderPath(keys[i]);
          var blob = renderBlobs[keys[i]];
          if (rel && blob) {
            store.put(blob, "render:" + rel);
          }
        }
      }
      await new Promise(function (resolve, reject) {
        tx.oncomplete = resolve;
        tx.onerror = function () { reject(tx.error); };
      });
      db.close();
      return true;
    } catch (_) {
      return false;
    }
  }

  async function loadWorkspaceCache() {
    if (window.location.protocol === "file:") return null;
    try {
      var db = await openWorkspaceDb();
      var tx = db.transaction(IDB_STORE, "readonly");
      var store = tx.objectStore(IDB_STORE);
      var current = await new Promise(function (resolve, reject) {
        var r = store.get("current");
        r.onsuccess = function () { resolve(r.result || null); };
        r.onerror = function () { reject(r.error); };
      });
      if (!current || !current.geojson || !Array.isArray(current.geojson.features) || current.geojson.features.length === 0) {
        db.close();
        return null;
      }

      // Load all stored render blobs
      var renderBlobs = {};
      await new Promise(function (resolve, reject) {
        var curReq = store.openCursor();
        curReq.onsuccess = function () {
          var cursor = curReq.result;
          if (!cursor) { resolve(); return; }
          var k = String(cursor.key || "");
          if (k.indexOf("render:") === 0 && cursor.value) {
            renderBlobs[k.slice("render:".length)] = cursor.value;
          }
          cursor.continue();
        };
        curReq.onerror = function () { reject(curReq.error); };
      });
      db.close();
      return {
        geojson: Schema.normalizeCollection(current.geojson),
        renderBlobs: renderBlobs,
        savedAt: current.savedAt || "",
        folderName: current.folderName || "",
        dirty: Boolean(current.dirty),
      };
    } catch (_) {
      return null;
    }
  }

  async function clearWorkspaceCache() {
    if (window.location.protocol === "file:") return;
    try {
      var db = await openWorkspaceDb();
      var tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).clear();
      await new Promise(function (resolve) { tx.oncomplete = resolve; tx.onerror = resolve; });
      db.close();
    } catch (_) {
      // Ignore
    }
  }

  NS.DataIO = {
    guessImageMime: guessImageMime,
    sanitizeFilename: sanitizeFilename,
    readZipEntries: readZipEntries,
    parseKmlText: parseKmlText,
    importKmzOrZip: importKmzOrZip,
    openLocalFolder: openLocalFolder,
    saveToLocalFolder: saveToLocalFolder,
    checkLocalServerData: checkLocalServerData,
    loadFromLocalServer: loadFromLocalServer,
    saveToLocalServer: saveToLocalServer,
    loadFromFileList: loadFromFileList,
    saveWorkspaceCache: saveWorkspaceCache,
    loadWorkspaceCache: loadWorkspaceCache,
    clearWorkspaceCache: clearWorkspaceCache,
  };
})(window);
