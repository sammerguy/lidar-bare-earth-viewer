// Earthworks Research Atlas — Interactive Local-First Leaflet UI, Filters, Gallery & Author Editor.
// Classic script (no ES module syntax) so atlas.html works identically over file://, localhost, and HTTPS.

(function (global) {
  "use strict";

  var NS = global.EarthworksAtlas;
  var Schema = NS.Schema;
  var DataIO = NS.DataIO;
  var Exporter = NS.Exporter;

  // ---- Application State ----
  var state = {
    readOnly: false,
    viewerBaseUrl: window.location.protocol === "file:"
      ? "https://sammerguy.github.io/lidar-bare-earth-viewer/"
      : "./index.html",
    collection: Schema.normalizeCollection({ type: "FeatureCollection", features: [] }),
    selectedId: null,
    editMode: false,
    drawMode: null, // null | "point" | "polygon"
    polyPoints: [],
    measureActive: false,
    measurePoints: [],
    dirHandle: null,
    serverMounted: false,
    dirty: false,
    // Render asset registry: "renders/foo.png" -> { blob, url }
    renderAssets: {},
    dirtyRenderBlobs: {},
    filters: {
      query: "",
      onlyRediscovered: false,
      status: "all",
      type: "all",
      county: "all",
      visibility: "all",
    },
  };

  // ---- DOM References ----
  var el = {
    stewardshipBanner: document.getElementById("stewardship-banner"),
    btnViewNotice: document.getElementById("btn-view-notice"),
    btnDismissBanner: document.getElementById("btn-dismiss-banner"),
    emptyOverlay: document.getElementById("empty-overlay"),
    emptyServerRow: document.getElementById("empty-server-row"),
    btnOpenFolder: document.getElementById("btn-open-folder"),
    btnImportFiles: document.getElementById("btn-import-files"),
    btnStartBlank: document.getElementById("btn-start-blank"),
    btnLoadServer: document.getElementById("btn-load-server"),
    dropOverlay: document.getElementById("drop-overlay"),
    inputImportFile: document.getElementById("input-import-file"),
    inputRenderFile: document.getElementById("input-render-file"),

    sidebar: document.getElementById("sidebar"),
    btnSidebarOpen: document.getElementById("btn-sidebar-open"),
    btnSidebarClose: document.getElementById("btn-sidebar-close"),
    atlasTitle: document.getElementById("atlas-title"),
    atlasSubtitle: document.getElementById("atlas-subtitle"),
    modeBadge: document.getElementById("mode-badge"),

    authorToolbar: document.getElementById("author-toolbar"),
    researcherToolbar: document.getElementById("researcher-toolbar"),
    btnTbFolder: document.getElementById("btn-tb-folder"),
    btnTbImport: document.getElementById("btn-tb-import"),
    btnTbEdit: document.getElementById("btn-tb-edit"),
    btnTbSave: document.getElementById("btn-tb-save"),
    btnTbExport: document.getElementById("btn-tb-export"),
    btnRoNotice: document.getElementById("btn-ro-notice"),
    btnRoGeojson: document.getElementById("btn-ro-geojson"),

    editBar: document.getElementById("edit-bar"),
    btnAddPoint: document.getElementById("btn-add-point"),
    btnDrawPoly: document.getElementById("btn-draw-poly"),
    btnFinishPoly: document.getElementById("btn-finish-poly"),
    btnCancelDraw: document.getElementById("btn-cancel-draw"),

    searchInput: document.getElementById("search-input"),
    btnFilterRediscovered: document.getElementById("btn-filter-rediscovered"),
    countRediscovered: document.getElementById("count-rediscovered"),
    filterStatus: document.getElementById("filter-status"),
    filterType: document.getElementById("filter-type"),
    filterCounty: document.getElementById("filter-county"),
    filterVisibility: document.getElementById("filter-visibility"),
    filterCountLabel: document.getElementById("filter-count-label"),
    btnFitAll: document.getElementById("btn-fit-all"),
    siteList: document.getElementById("site-list"),

    basemapBtns: document.getElementById("basemap-btns"),
    chkHillshadeOverlay: document.getElementById("chk-hillshade-overlay"),
    rngHillshadeOpacity: document.getElementById("rng-hillshade-opacity"),
    valHillshadeOpacity: document.getElementById("val-hillshade-opacity"),
    chkLabelsOverlay: document.getElementById("chk-labels-overlay"),
    btnMeasureDist: document.getElementById("btn-measure-dist"),
    hudCoords: document.getElementById("hud-coords"),
    hudMeasure: document.getElementById("hud-measure"),

    detailDrawer: document.getElementById("detail-drawer"),
    btnDetailClose: document.getElementById("btn-detail-close"),
    detailBadges: document.getElementById("detail-badges"),
    detailTitle: document.getElementById("detail-title"),
    detailLoc: document.getElementById("detail-loc"),
    btnLaunch3d: document.getElementById("btn-launch-3d"),
    btnLaunch2d: document.getElementById("btn-launch-2d"),
    detailGallerySection: document.getElementById("detail-gallery-section"),
    detailGallery: document.getElementById("detail-gallery"),
    detailNotes: document.getElementById("detail-notes"),
    detailCitationsSection: document.getElementById("detail-citations-section"),
    detailCitations: document.getElementById("detail-citations"),
    detailCoords: document.getElementById("detail-coords"),
    btnCopyCoords: document.getElementById("btn-copy-coords"),
    detailPresetMeta: document.getElementById("detail-preset-meta"),
    detailPrivateSection: document.getElementById("detail-private-section"),
    detailPrivateRefs: document.getElementById("detail-private-refs"),
    detailAuthorActions: document.getElementById("detail-author-actions"),
    btnDetailEdit: document.getElementById("btn-detail-edit"),
    btnDetailDelete: document.getElementById("btn-detail-delete"),

    editorModal: document.getElementById("editor-modal"),
    editorModalTitle: document.getElementById("editor-modal-title"),
    btnEditorClose: document.getElementById("btn-editor-close"),
    btnEditorCancel: document.getElementById("btn-editor-cancel"),
    editorForm: document.getElementById("editor-form"),
    edName: document.getElementById("ed-name"),
    edOai: document.getElementById("ed-oai"),
    edType: document.getElementById("ed-type"),
    edStatus: document.getElementById("ed-status"),
    edVisibility: document.getElementById("ed-visibility"),
    edCounty: document.getElementById("ed-county"),
    edState: document.getElementById("ed-state"),
    edLat: document.getElementById("ed-lat"),
    edLon: document.getElementById("ed-lon"),
    edNotes: document.getElementById("ed-notes"),
    edCitationsList: document.getElementById("ed-citations-list"),
    btnAddCitation: document.getElementById("btn-add-citation"),
    edRendersList: document.getElementById("ed-renders-list"),
    btnAddRender: document.getElementById("btn-add-render"),
    edSpan: document.getElementById("ed-span"),
    edHsMode: document.getElementById("ed-hs-mode"),
    edSunAz: document.getElementById("ed-sun-az"),
    edSunAlt: document.getElementById("ed-sun-alt"),
    edPrivateRefs: document.getElementById("ed-private-refs"),

    exportModal: document.getElementById("export-modal"),
    btnExportClose: document.getElementById("btn-export-close"),
    expIncResearcher: document.getElementById("exp-inc-researcher"),
    expIncPublic: document.getElementById("exp-inc-public"),
    exportSummaryBox: document.getElementById("export-summary-box"),
    expTitle: document.getElementById("exp-title"),
    expViewerUrl: document.getElementById("exp-viewer-url"),
    expNotice: document.getElementById("exp-notice"),
    btnDoExportZip: document.getElementById("btn-do-export-zip"),
    btnDoExportGeojson: document.getElementById("btn-do-export-geojson"),
    exportStatus: document.getElementById("export-status"),

    noticeModal: document.getElementById("notice-modal"),
    noticeModalText: document.getElementById("notice-modal-text"),
    btnNoticeClose: document.getElementById("btn-notice-close"),
    btnNoticeOk: document.getElementById("btn-notice-ok"),

    lightbox: document.getElementById("lightbox"),
    lightboxImg: document.getElementById("lightbox-img"),
    lightboxCaption: document.getElementById("lightbox-caption"),
    btnLightboxClose: document.getElementById("btn-lightbox-close"),

    toast: document.getElementById("toast"),
  };

  // ---- Utilities ----
  var toastTimer = null;
  function showToast(msg, ms) {
    el.toast.textContent = msg;
    el.toast.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.toast.classList.add("hidden");
    }, ms || 2600);
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function registerRenderBlobs(blobMap, markDirty) {
    var keys = Object.keys(blobMap || {});
    for (var i = 0; i < keys.length; i++) {
      var rel = Schema.sanitizeRenderPath(keys[i]);
      if (!rel || !blobMap[keys[i]]) continue;
      if (state.renderAssets[rel] && state.renderAssets[rel].url) {
        URL.revokeObjectURL(state.renderAssets[rel].url);
      }
      var blob = blobMap[keys[i]];
      state.renderAssets[rel] = {
        blob: blob,
        url: URL.createObjectURL(blob),
      };
      if (markDirty) state.dirtyRenderBlobs[rel] = blob;
    }
  }

  function resolveRenderDisplayUrl(relPath) {
    var safe = Schema.sanitizeRenderPath(relPath);
    if (!safe) return "";
    if (state.renderAssets[safe]) return state.renderAssets[safe].url;
    if (state.readOnly) {
      // Relative path inside unzipped researcher bundle works directly over file://!
      return "./" + safe;
    }
    if (state.serverMounted) {
      return "./local-data/" + safe;
    }
    return "./" + safe;
  }

  async function resolveRenderBlobForExport(relPath) {
    var safe = Schema.sanitizeRenderPath(relPath);
    if (!safe) return null;
    if (state.renderAssets[safe] && state.renderAssets[safe].blob) {
      return state.renderAssets[safe].blob;
    }
    if (state.serverMounted) {
      try {
        var resp = await fetch("./local-data/" + safe, { cache: "no-store" });
        if (resp.ok) return await resp.blob();
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  // ---- Initialize Leaflet Map (Local Offline Vendor) ----
  var map = L.map("map", {
    center: [39.42, -84.56], // Southwest Ohio default center until dataset loads
    zoom: 11,
    zoomControl: false,
    preferCanvas: true,
  });
  L.control.zoom({ position: "bottomleft" }).addTo(map);

  var basemaps = {
    satellite: L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 19, attribution: "Esri World Imagery" }
    ),
    historic_topo: L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/USA_Topo_Maps/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 15, attribution: "USGS Historic Topographic Quads (Esri)" }
    ),
    usgs_topo: L.tileLayer(
      "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 16, attribution: "USGS The National Map" }
    ),
    osm: L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors",
    }),
  };

  var hillshadeOverlay = L.tileLayer(
    "https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 16, opacity: 0.55, attribution: "USGS 3DEP Shaded Relief" }
  );

  var labelsOverlay = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 19, opacity: 0.85 }
  );

  var activeBasemapKey = "satellite";
  basemaps.satellite.addTo(map);
  hillshadeOverlay.addTo(map);
  labelsOverlay.addTo(map);

  var sitesLayerGroup = L.layerGroup().addTo(map);
  var drawLayerGroup = L.layerGroup().addTo(map);
  var measureLayerGroup = L.layerGroup().addTo(map);
  var featureLayerById = {};

  function setBasemap(key) {
    if (!basemaps[key] || key === activeBasemapKey) return;
    map.removeLayer(basemaps[activeBasemapKey]);
    basemaps[key].addTo(map);
    basemaps[key].bringToBack();
    activeBasemapKey = key;
    var btns = el.basemapBtns.querySelectorAll(".seg-btn");
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle("active", btns[i].getAttribute("data-base") === key);
    }
  }

  el.basemapBtns.addEventListener("click", function (e) {
    var btn = e.target.closest(".seg-btn");
    if (!btn) return;
    setBasemap(btn.getAttribute("data-base"));
  });

  el.chkHillshadeOverlay.addEventListener("change", function () {
    if (el.chkHillshadeOverlay.checked) {
      hillshadeOverlay.addTo(map);
      hillshadeOverlay.setOpacity(parseFloat(el.rngHillshadeOpacity.value));
    } else {
      map.removeLayer(hillshadeOverlay);
    }
  });

  el.rngHillshadeOpacity.addEventListener("input", function () {
    var op = parseFloat(el.rngHillshadeOpacity.value);
    el.valHillshadeOpacity.textContent = Math.round(op * 100) + "%";
    hillshadeOverlay.setOpacity(op);
    if (!el.chkHillshadeOverlay.checked && op > 0) {
      el.chkHillshadeOverlay.checked = true;
      hillshadeOverlay.addTo(map);
    }
  });

  el.chkLabelsOverlay.addEventListener("change", function () {
    if (el.chkLabelsOverlay.checked) labelsOverlay.addTo(map);
    else map.removeLayer(labelsOverlay);
  });

  // ---- Custom SVG Marker Factory (No external Leaflet marker PNGs needed!) ----
  function makeSiteIcon(feature, isSelected) {
    var p = feature.properties;
    var typeMeta = Schema.SITE_TYPES[p.site_type] || Schema.SITE_TYPES.other;
    var isRediscovered = p.status === "rediscovered_lidar";
    var fill = isRediscovered ? "#10b981" : typeMeta.color;
    var ring = isSelected ? "#ffffff" : isRediscovered ? "#a7f3d0" : "#0b1017";
    var size = isSelected ? 34 : 28;
    var svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      size +
      '" height="' +
      size +
      '" viewBox="0 0 32 32">' +
      (isRediscovered
        ? '<circle cx="16" cy="14" r="13" fill="rgba(16,185,129,0.28)" />'
        : "") +
      '<path d="M16 2C10.5 2 6 6.4 6 11.9c0 6.8 10 18.1 10 18.1s10-11.3 10-18.1C26 6.4 21.5 2 16 2z" fill="' +
      fill +
      '" stroke="' +
      ring +
      '" stroke-width="' +
      (isSelected ? "2.6" : "1.8") +
      '"/>' +
      '<text x="16" y="15.8" text-anchor="middle" fill="#0b1017" font-family="sans-serif" font-size="11" font-weight="800">' +
      escapeHtml(typeMeta.short) +
      "</text></svg>";

    return L.divIcon({
      className: "ew-pin",
      html: svg,
      iconSize: [size, size],
      iconAnchor: [size / 2, size - 2],
      popupAnchor: [0, -(size - 4)],
    });
  }

  // ---- Filtering & Rendering ----
  function getFilteredFeatures() {
    var f = state.filters;
    var q = f.query.trim().toLowerCase();
    return state.collection.features.filter(function (feat) {
      var p = feat.properties;
      if (f.onlyRediscovered && p.status !== "rediscovered_lidar") return false;
      if (f.status !== "all" && p.status !== f.status) return false;
      if (f.type !== "all" && p.site_type !== f.type) return false;
      if (f.county !== "all" && (p.county || "(Unspecified)") !== f.county) return false;
      if (!state.readOnly && f.visibility !== "all" && p.visibility !== f.visibility) return false;
      if (q) {
        var citeText = (p.citations || [])
          .map(function (c) { return c.source + " " + c.page; })
          .join(" ");
        var hay = (
          p.name + " " + p.oai_id + " " + p.county + " " + p.layer + " " + p.notes + " " + citeText
        ).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function refreshCountyDropdown() {
    var counties = {};
    var features = state.collection.features;
    for (var i = 0; i < features.length; i++) {
      var c = features[i].properties.county || "(Unspecified)";
      counties[c] = true;
    }
    var prev = el.filterCounty.value;
    var list = Object.keys(counties).sort();
    el.filterCounty.innerHTML = '<option value="all">All Counties</option>';
    for (var j = 0; j < list.length; j++) {
      var opt = document.createElement("option");
      opt.value = list[j];
      opt.textContent = list[j];
      el.filterCounty.appendChild(opt);
    }
    if (counties[prev]) el.filterCounty.value = prev;
    else {
      el.filterCounty.value = "all";
      state.filters.county = "all";
    }
  }

  function renderAll(fitMapBounds) {
    var total = state.collection.features.length;
    var rediscoveredCount = state.collection.features.filter(function (x) {
      return x.properties.status === "rediscovered_lidar";
    }).length;

    el.atlasTitle.textContent = state.collection.metadata.title || "Earthworks Atlas";
    el.atlasSubtitle.textContent =
      total + " site" + (total === 1 ? "" : "s") + (state.dirty ? " · Unsaved changes" : "");
    el.countRediscovered.textContent = String(rediscoveredCount);
    el.btnTbSave.classList.toggle("hidden", state.readOnly || total === 0);

    refreshCountyDropdown();
    var filtered = getFilteredFeatures();
    el.filterCountLabel.textContent = "Showing " + filtered.length + " of " + total;

    // 1. Rebuild Leaflet layers
    sitesLayerGroup.clearLayers();
    featureLayerById = {};
    var boundsLatLngs = [];

    for (var i = 0; i < filtered.length; i++) {
      (function (feat) {
        var p = feat.properties;
        var isSel = feat.id === state.selectedId;
        var typeMeta = Schema.SITE_TYPES[p.site_type] || Schema.SITE_TYPES.other;
        var statusMeta = Schema.SITE_STATUSES[p.status] || Schema.SITE_STATUSES.unconfirmed;
        var color = p.status === "rediscovered_lidar" ? "#10b981" : typeMeta.color;

        var layer;
        if (feat.geometry.type === "Point") {
          var lat = feat.geometry.coordinates[1];
          var lon = feat.geometry.coordinates[0];
          layer = L.marker([lat, lon], { icon: makeSiteIcon(feat, isSel) });
          boundsLatLngs.push([lat, lon]);
        } else {
          layer = L.geoJSON(feat, {
            style: {
              color: isSel ? "#ffffff" : color,
              weight: isSel ? 3 : 2,
              fillColor: color,
              fillOpacity: isSel ? 0.34 : 0.2,
            },
          });
          var c = Schema.getFeatureCentroid(feat);
          if (c) boundsLatLngs.push([c.lat, c.lon]);
        }

        var tooltipText =
          "<strong>" +
          escapeHtml(p.name) +
          "</strong>" +
          (p.oai_id ? " (" + escapeHtml(p.oai_id) + ")" : "") +
          "<br><span style='color:#94a3b8;font-size:11px;'>" +
          escapeHtml(statusMeta.badge) +
          "</span>";
        layer.bindTooltip(tooltipText, { direction: "top", offset: [0, -14] });
        layer.on("click", function () {
          if (state.drawMode || state.measureActive) return;
          selectSite(feat.id, false);
        });
        layer.addTo(sitesLayerGroup);
        featureLayerById[feat.id] = layer;
      })(filtered[i]);
    }

    // 2. Rebuild sidebar list
    if (filtered.length === 0) {
      el.siteList.innerHTML =
        '<div class="site-empty">' +
        (total === 0
          ? "No earthworks loaded yet.<br>Open a local folder, import a Google My Maps <code>.kmz</code>, or enable Edit Mode to add sites."
          : "No sites match the current filters.") +
        "</div>";
    } else {
      el.siteList.innerHTML = "";
      for (var j = 0; j < filtered.length; j++) {
        (function (feat) {
          var p = feat.properties;
          var typeMeta = Schema.SITE_TYPES[p.site_type] || Schema.SITE_TYPES.other;
          var statusMeta = Schema.SITE_STATUSES[p.status] || Schema.SITE_STATUSES.unconfirmed;
          var card = document.createElement("div");
          card.className = "site-card" + (feat.id === state.selectedId ? " selected" : "");

          var pills =
            '<span class="pill ' +
            (p.status === "rediscovered_lidar" ? "rediscovered" : "") +
            '"><span class="pill-dot" style="background:' +
            statusMeta.color +
            '"></span>' +
            escapeHtml(statusMeta.badge) +
            "</span>" +
            '<span class="pill">' +
            escapeHtml(typeMeta.label) +
            "</span>";

          if (p.renders && p.renders.length > 0) {
            pills += '<span class="pill">🖼 ' + p.renders.length + "</span>";
          }
          if (!state.readOnly && p.visibility === "private") {
            pills += '<span class="pill private">🔒 Private</span>';
          }

          card.innerHTML =
            '<div class="site-card-top">' +
            '<span class="site-card-name">' +
            escapeHtml(p.name) +
            "</span>" +
            (p.oai_id ? '<span class="oai-tag">' + escapeHtml(p.oai_id) + "</span>" : "") +
            "</div>" +
            '<div class="site-card-meta">' +
            pills +
            "</div>";

          card.addEventListener("click", function () {
            selectSite(feat.id, true);
          });
          el.siteList.appendChild(card);
        })(filtered[j]);
      }
    }

    if (fitMapBounds && boundsLatLngs.length > 0) {
      if (boundsLatLngs.length === 1) {
        map.setView(boundsLatLngs[0], 15);
      } else {
        map.fitBounds(L.latLngBounds(boundsLatLngs).pad(0.18), { maxZoom: 15 });
      }
    }
  }

  function findFeatureById(id) {
    for (var i = 0; i < state.collection.features.length; i++) {
      if (state.collection.features[i].id === id) return state.collection.features[i];
    }
    return null;
  }

  function selectSite(id, panToSite) {
    var feat = findFeatureById(id);
    if (!feat) return;
    state.selectedId = id;
    renderAll(false);
    openDetailDrawer(feat);

    if (panToSite) {
      var center = Schema.getFeatureCentroid(feat);
      if (center) {
        map.flyTo([center.lat, center.lon], Math.max(map.getZoom(), 15), { duration: 0.65 });
      }
    }
  }

  function openDetailDrawer(feat) {
    var p = feat.properties;
    var typeMeta = Schema.SITE_TYPES[p.site_type] || Schema.SITE_TYPES.other;
    var statusMeta = Schema.SITE_STATUSES[p.status] || Schema.SITE_STATUSES.unconfirmed;
    var visMeta = Schema.VISIBILITIES[p.visibility] || Schema.VISIBILITIES.private;
    var center = Schema.getFeatureCentroid(feat);

    var badgesHtml =
      '<span class="pill ' +
      (p.status === "rediscovered_lidar" ? "rediscovered" : "") +
      '"><span class="pill-dot" style="background:' +
      statusMeta.color +
      '"></span>' +
      escapeHtml(statusMeta.label) +
      "</span>" +
      '<span class="pill">' +
      escapeHtml(typeMeta.label) +
      "</span>";
    if (p.oai_id) {
      badgesHtml += '<span class="oai-tag">' + escapeHtml(p.oai_id) + "</span>";
    }
    if (!state.readOnly) {
      badgesHtml +=
        '<span class="pill ' +
        (p.visibility === "private" ? "private" : "") +
        '">' +
        escapeHtml(visMeta.badge) +
        "</span>";
    }
    el.detailBadges.innerHTML = badgesHtml;
    el.detailTitle.textContent = p.name;
    el.detailLoc.textContent = [p.county ? p.county + " County" : "", p.state, p.layer]
      .filter(Boolean)
      .join(" · ");

    // 1-Click LiDAR Viewer #hash links (strictly client-side)
    el.btnLaunch3d.href = Schema.buildViewerHashUrl(feat, state.viewerBaseUrl, "3d", p.lidar_preset.hs_mode);
    el.btnLaunch2d.href = Schema.buildViewerHashUrl(feat, state.viewerBaseUrl, "2d", p.lidar_preset.hs_mode);

    // Pre-rendered LiDAR Gallery
    if (p.renders && p.renders.length > 0) {
      el.detailGallerySection.classList.remove("hidden");
      el.detailGallery.innerHTML = "";
      for (var i = 0; i < p.renders.length; i++) {
        (function (rend) {
          var src = resolveRenderDisplayUrl(rend.file);
          var thumb = document.createElement("div");
          thumb.className = "render-thumb";
          var kindLabel = Schema.RENDER_KINDS[rend.kind] || rend.kind || "LiDAR";
          thumb.innerHTML =
            '<img src="' +
            escapeHtml(src) +
            '" alt="' +
            escapeHtml(rend.caption || kindLabel) +
            '" loading="lazy" />' +
            '<div class="render-thumb-meta">' +
            '<span class="render-kind-tag">' +
            escapeHtml(kindLabel) +
            "</span>" +
            "<span>" +
            escapeHtml(rend.caption || rend.file.split("/").pop()) +
            "</span></div>";
          thumb.addEventListener("click", function () {
            el.lightboxImg.src = src;
            el.lightboxCaption.textContent =
              p.name + " — " + kindLabel + (rend.caption ? ": " + rend.caption : "");
            el.lightbox.classList.remove("hidden");
          });
          el.detailGallery.appendChild(thumb);
        })(p.renders[i]);
      }
    } else {
      el.detailGallerySection.classList.add("hidden");
    }

    el.detailNotes.textContent = p.notes || "No field or LiDAR notes recorded yet.";

    // Citations
    if (p.citations && p.citations.length > 0) {
      el.detailCitationsSection.classList.remove("hidden");
      el.detailCitations.innerHTML = "";
      for (var c = 0; c < p.citations.length; c++) {
        var li = document.createElement("li");
        li.textContent = p.citations[c].source + (p.citations[c].page ? ", p. " + p.citations[c].page : "");
        el.detailCitations.appendChild(li);
      }
    } else {
      el.detailCitationsSection.classList.add("hidden");
    }

    if (center) {
      el.detailCoords.textContent = center.lat.toFixed(6) + ", " + center.lon.toFixed(6);
      el.btnCopyCoords.onclick = function () {
        var txt = center.lat.toFixed(6) + ", " + center.lon.toFixed(6);
        if (navigator.clipboard) {
          navigator.clipboard.writeText(txt).then(function () {
            showToast("Copied WGS84 coordinates: " + txt);
          });
        } else {
          prompt("Copy WGS84 coordinates:", txt);
        }
      };
    }

    var pr = p.lidar_preset || {};
    el.detailPresetMeta.textContent =
      "LiDAR Preset: " +
      (pr.span_ft || 2500).toLocaleString() +
      " ft · 2D " +
      String(pr.hs_mode || "lrm").toUpperCase() +
      " · Sun " +
      (pr.sun_az || 315) +
      "° / " +
      (pr.sun_alt || 30) +
      "°";

    // Local-only private refs (NEVER shown in read-only mode)
    if (!state.readOnly && p.private_refs && p.private_refs.length > 0) {
      el.detailPrivateSection.classList.remove("hidden");
      el.detailPrivateRefs.innerHTML = "";
      for (var r = 0; r < p.private_refs.length; r++) {
        var rli = document.createElement("li");
        rli.textContent = p.private_refs[r];
        el.detailPrivateRefs.appendChild(rli);
      }
    } else {
      el.detailPrivateSection.classList.add("hidden");
    }

    el.detailAuthorActions.classList.toggle("hidden", state.readOnly);
    el.detailDrawer.classList.remove("hidden");
  }

  el.btnDetailClose.addEventListener("click", function () {
    el.detailDrawer.classList.add("hidden");
    state.selectedId = null;
    renderAll(false);
  });

  // ---- Distance Measurement Tool ----
  function haversineMeters(a, b) {
    var R = 6371000;
    var toRad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toRad;
    var dLon = (b.lng - a.lng) * toRad;
    var s1 = Math.sin(dLat / 2);
    var s2 = Math.sin(dLon / 2);
    var h = s1 * s1 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * s2 * s2;
    return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  function bearingDeg(a, b) {
    var toRad = Math.PI / 180;
    var lat1 = a.lat * toRad;
    var lat2 = b.lat * toRad;
    var dLon = (b.lng - a.lng) * toRad;
    var y = Math.sin(dLon) * Math.cos(lat2);
    var x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  function resetMeasure() {
    state.measurePoints = [];
    measureLayerGroup.clearLayers();
    el.hudMeasure.classList.add("hidden");
  }

  el.btnMeasureDist.addEventListener("click", function () {
    state.measureActive = !state.measureActive;
    el.btnMeasureDist.classList.toggle("active", state.measureActive);
    if (state.measureActive) {
      cancelDrawing();
      showToast("Click 2 points on the map to measure distance & bearing");
    } else {
      resetMeasure();
    }
  });

  // ---- Map Mouse & Click Handling (Coords, Measure, Add Point, Draw Enclosure Polygon) ----
  map.on("mousemove", function (e) {
    el.hudCoords.textContent = e.latlng.lat.toFixed(6) + ", " + e.latlng.lng.toFixed(6);
  });

  map.on("click", function (e) {
    if (state.measureActive) {
      if (state.measurePoints.length >= 2) resetMeasure();
      state.measurePoints.push(e.latlng);
      L.circleMarker(e.latlng, { radius: 5, color: "#10b981", fillOpacity: 1 }).addTo(measureLayerGroup);
      if (state.measurePoints.length === 2) {
        var a = state.measurePoints[0];
        var b = state.measurePoints[1];
        L.polyline([a, b], { color: "#10b981", weight: 2.5, dashArray: "6 5" }).addTo(measureLayerGroup);
        var m = haversineMeters(a, b);
        var ft = m * 3.28084;
        var brg = bearingDeg(a, b);
        el.hudMeasure.textContent =
          "Dist: " +
          (ft >= 5280 ? (ft / 5280).toFixed(2) + " mi" : Math.round(ft).toLocaleString() + " ft") +
          " (" +
          Math.round(m).toLocaleString() +
          " m) · Brg " +
          Math.round(brg) +
          "°";
        el.hudMeasure.classList.remove("hidden");
      }
      return;
    }

    if (state.readOnly || !state.drawMode) return;

    if (state.drawMode === "point") {
      cancelDrawing();
      openEditorModal(null, {
        type: "Point",
        coordinates: [Number(e.latlng.lng.toFixed(6)), Number(e.latlng.lat.toFixed(6))],
      });
      return;
    }

    if (state.drawMode === "polygon") {
      state.polyPoints.push([Number(e.latlng.lng.toFixed(6)), Number(e.latlng.lat.toFixed(6))]);
      redrawPolygonSketch();
    }
  });

  function redrawPolygonSketch() {
    drawLayerGroup.clearLayers();
    if (state.polyPoints.length === 0) return;
    var latlngs = state.polyPoints.map(function (c) { return [c[1], c[0]]; });
    for (var i = 0; i < latlngs.length; i++) {
      L.circleMarker(latlngs[i], { radius: 4, color: "#38bdf8", fillOpacity: 1 }).addTo(drawLayerGroup);
    }
    if (latlngs.length >= 2) {
      L.polygon(latlngs, { color: "#38bdf8", weight: 2, fillOpacity: 0.2, dashArray: "5 4" }).addTo(drawLayerGroup);
    }
    el.btnFinishPoly.classList.toggle("hidden", state.polyPoints.length < 3);
  }

  function cancelDrawing() {
    state.drawMode = null;
    state.polyPoints = [];
    drawLayerGroup.clearLayers();
    el.btnAddPoint.classList.remove("active");
    el.btnDrawPoly.classList.remove("active");
    el.btnFinishPoly.classList.add("hidden");
    el.btnCancelDraw.classList.add("hidden");
    map.getContainer().style.cursor = "";
  }

  el.btnTbEdit.addEventListener("click", function () {
    if (state.readOnly) return;
    state.editMode = !state.editMode;
    el.btnTbEdit.classList.toggle("active", state.editMode);
    el.editBar.classList.toggle("hidden", !state.editMode);
    if (!state.editMode) cancelDrawing();
  });

  el.btnAddPoint.addEventListener("click", function () {
    cancelDrawing();
    state.drawMode = "point";
    el.btnAddPoint.classList.add("active");
    el.btnCancelDraw.classList.remove("hidden");
    map.getContainer().style.cursor = "crosshair";
    showToast("Click anywhere on the map to place a new earthwork site");
  });

  el.btnDrawPoly.addEventListener("click", function () {
    cancelDrawing();
    state.drawMode = "polygon";
    el.btnDrawPoly.classList.add("active");
    el.btnCancelDraw.classList.remove("hidden");
    map.getContainer().style.cursor = "crosshair";
    showToast("Click vertices around the enclosure, then click ✓ Finish");
  });

  el.btnFinishPoly.addEventListener("click", function () {
    if (state.polyPoints.length < 3) return;
    var ring = state.polyPoints.slice();
    ring.push(ring[0].slice());
    cancelDrawing();
    openEditorModal(null, { type: "Polygon", coordinates: [ring] }, "enclosure");
  });

  el.btnCancelDraw.addEventListener("click", cancelDrawing);

  // ---- Site Editor Modal ----
  var editingFeatureId = null;
  var editingGeometry = null;
  var editingRenders = [];
  var editingCitations = [];

  function renderEditorCitations() {
    el.edCitationsList.innerHTML = "";
    for (var i = 0; i < editingCitations.length; i++) {
      (function (idx) {
        var row = document.createElement("div");
        row.className = "dyn-row";
        row.innerHTML =
          '<input type="text" style="flex:3" placeholder="e.g. MacLean, J.P. (1879). The Mound Builders" value="' +
          escapeHtml(editingCitations[idx].source) +
          '" />' +
          '<input type="text" style="flex:1" placeholder="Page" value="' +
          escapeHtml(editingCitations[idx].page) +
          '" />' +
          '<button type="button" class="icon-btn" title="Remove">✕</button>';
        var inputs = row.querySelectorAll("input");
        inputs[0].addEventListener("input", function () { editingCitations[idx].source = inputs[0].value; });
        inputs[1].addEventListener("input", function () { editingCitations[idx].page = inputs[1].value; });
        row.querySelector("button").addEventListener("click", function () {
          editingCitations.splice(idx, 1);
          renderEditorCitations();
        });
        el.edCitationsList.appendChild(row);
      })(i);
    }
  }

  function renderEditorRenders() {
    el.edRendersList.innerHTML = "";
    var kindOpts = Object.keys(Schema.RENDER_KINDS)
      .map(function (k) {
        return '<option value="' + k + '">' + escapeHtml(Schema.RENDER_KINDS[k]) + "</option>";
      })
      .join("");
    for (var i = 0; i < editingRenders.length; i++) {
      (function (idx) {
        var row = document.createElement("div");
        row.className = "dyn-row";
        row.innerHTML =
          '<input type="text" style="flex:2" value="' +
          escapeHtml(editingRenders[idx].file) +
          '" readonly />' +
          '<select style="flex:1.4">' +
          kindOpts +
          "</select>" +
          '<input type="text" style="flex:2" placeholder="Caption" value="' +
          escapeHtml(editingRenders[idx].caption) +
          '" />' +
          '<button type="button" class="icon-btn" title="Remove">✕</button>';
        var sel = row.querySelector("select");
        sel.value = editingRenders[idx].kind || "hillshade";
        sel.addEventListener("change", function () { editingRenders[idx].kind = sel.value; });
        var cap = row.querySelectorAll("input")[1];
        cap.addEventListener("input", function () { editingRenders[idx].caption = cap.value; });
        row.querySelector("button").addEventListener("click", function () {
          editingRenders.splice(idx, 1);
          renderEditorRenders();
        });
        el.edRendersList.appendChild(row);
      })(i);
    }
  }

  function openEditorModal(feature, newGeometry, defaultType) {
    if (state.readOnly) return;
    editingFeatureId = feature ? feature.id : null;
    editingGeometry = feature ? JSON.parse(JSON.stringify(feature.geometry)) : newGeometry;
    var p = feature ? feature.properties : {};
    var center = Schema.getFeatureCentroid({ geometry: editingGeometry }) || { lat: 39.42, lon: -84.56 };

    el.editorModalTitle.textContent = feature ? "Edit Earthwork Site" : "Add New Earthwork Site";
    el.edName.value = p.name || "";
    el.edOai.value = p.oai_id || "";
    el.edType.value = p.site_type || defaultType || "mound";
    el.edStatus.value = p.status || "rediscovered_lidar";
    el.edVisibility.value = p.visibility || "private";
    el.edCounty.value = p.county || "";
    el.edState.value = p.state || "OH";
    el.edLat.value = center.lat.toFixed(6);
    el.edLon.value = center.lon.toFixed(6);
    el.edLat.disabled = editingGeometry && editingGeometry.type !== "Point";
    el.edLon.disabled = editingGeometry && editingGeometry.type !== "Point";
    el.edNotes.value = p.notes || "";

    var pr = p.lidar_preset || {};
    el.edSpan.value = pr.span_ft || (el.edType.value === "enclosure" ? 4500 : 2500);
    el.edHsMode.value = pr.hs_mode || "lrm";
    el.edSunAz.value = pr.sun_az !== undefined ? pr.sun_az : 315;
    el.edSunAlt.value = pr.sun_alt !== undefined ? pr.sun_alt : 30;
    el.edPrivateRefs.value = (p.private_refs || []).join("\n");

    editingCitations = (p.citations || []).map(function (c) {
      return { source: c.source, page: c.page };
    });
    editingRenders = (p.renders || []).map(function (r) {
      return { file: r.file, kind: r.kind, caption: r.caption };
    });
    renderEditorCitations();
    renderEditorRenders();
    el.editorModal.classList.remove("hidden");
  }

  el.btnAddCitation.addEventListener("click", function () {
    editingCitations.push({ source: "", page: "" });
    renderEditorCitations();
  });

  el.btnAddRender.addEventListener("click", function () {
    el.inputRenderFile.value = "";
    el.inputRenderFile.click();
  });

  el.inputRenderFile.addEventListener("change", function () {
    var files = Array.from(el.inputRenderFile.files || []);
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!Schema.ALLOWED_IMAGE_EXT_RE.test(f.name)) continue;
      var safeName = DataIO.sanitizeFilename(f.name);
      var rel = "renders/" + safeName;
      var mapObj = {};
      mapObj[rel] = f;
      registerRenderBlobs(mapObj, true);
      editingRenders.push({ file: rel, kind: "hillshade", caption: "" });
    }
    renderEditorRenders();
  });

  el.editorForm.addEventListener("submit", function (e) {
    e.preventDefault();
    var geom = editingGeometry;
    if (!geom || geom.type === "Point") {
      geom = {
        type: "Point",
        coordinates: [parseFloat(el.edLon.value), parseFloat(el.edLat.value)],
      };
    }

    var privRefs = el.edPrivateRefs.value
      .split(/\r?\n/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);

    var feat = Schema.normalizeFeature(
      {
        type: "Feature",
        id: editingFeatureId || Schema.makeSafeId(el.edOai.value || el.edName.value, state.collection.features.length),
        geometry: geom,
        properties: {
          name: el.edName.value.trim(),
          oai_id: el.edOai.value.trim(),
          county: el.edCounty.value.trim(),
          state: el.edState.value.trim() || "OH",
          site_type: el.edType.value,
          status: el.edStatus.value,
          visibility: el.edVisibility.value,
          notes: el.edNotes.value.trim(),
          citations: editingCitations.filter(function (c) { return c.source.trim(); }),
          renders: editingRenders,
          lidar_preset: {
            span_ft: parseInt(el.edSpan.value, 10) || 2500,
            mode: "3d",
            hs_mode: el.edHsMode.value,
            sun_az: parseInt(el.edSunAz.value, 10) || 315,
            sun_alt: parseInt(el.edSunAlt.value, 10) || 30,
          },
          private_refs: privRefs,
        },
      },
      state.collection.features.length
    );

    if (editingFeatureId) {
      for (var i = 0; i < state.collection.features.length; i++) {
        if (state.collection.features[i].id === editingFeatureId) {
          state.collection.features[i] = feat;
          break;
        }
      }
    } else {
      state.collection.features.push(feat);
    }

    state.dirty = true;
    el.editorModal.classList.add("hidden");
    selectSite(feat.id, false);
    persistLocalWorkspaceAsync();
    showToast("Saved site locally — persisted in browser (click 💾 Save to write files to disk)");
  });

  el.btnEditorClose.addEventListener("click", function () { el.editorModal.classList.add("hidden"); });
  el.btnEditorCancel.addEventListener("click", function () { el.editorModal.classList.add("hidden"); });

  el.btnDetailEdit.addEventListener("click", function () {
    var feat = findFeatureById(state.selectedId);
    if (feat) openEditorModal(feat);
  });

  el.btnDetailDelete.addEventListener("click", function () {
    var feat = findFeatureById(state.selectedId);
    if (!feat) return;
    if (!confirm('Delete "' + feat.properties.name + '" from this local session?')) return;
    state.collection.features = state.collection.features.filter(function (x) {
      return x.id !== feat.id;
    });
    state.selectedId = null;
    state.dirty = true;
    el.detailDrawer.classList.add("hidden");
    renderAll(false);
    persistLocalWorkspaceAsync();
    showToast("Site removed from local workspace");
  });

  // ---- Export Modal & Vetted Packager ----
  function getExportOptions() {
    var allowed = [];
    if (el.expIncResearcher.checked) allowed.push("researcher");
    if (el.expIncPublic.checked) allowed.push("public_summary");
    return {
      allowedVisibilities: allowed,
      title: el.expTitle.value.trim() || state.collection.metadata.title || "Earthworks Research Atlas",
      viewerBaseUrl: el.expViewerUrl.value.trim() || "https://sammerguy.github.io/lidar-bare-earth-viewer/",
      stewardshipNotice: el.expNotice.value.trim() || Schema.DEFAULT_STEWARDSHIP_NOTICE,
    };
  }

  function refreshExportPreview() {
    var opts = getExportOptions();
    var res = Schema.sanitizeForExport(state.collection, opts);
    el.exportSummaryBox.innerHTML =
      "<strong>Pre-Export Privacy Check:</strong><br>" +
      "• Sites included: <strong>" +
      res.geojson.features.length +
      "</strong><br>" +
      "• Private sites excluded: <strong>" +
      res.excludedPrivateCount +
      "</strong><br>" +
      "• Local private PDF / reference links stripped: <strong>" +
      res.strippedRefCount +
      "</strong><br>" +
      "• Custom LiDAR render images included: <strong>" +
      res.referencedRenderFiles.length +
      "</strong>";
  }

  el.btnTbExport.addEventListener("click", function () {
    el.expTitle.value = state.collection.metadata.title || "Southwest Ohio Earthworks Research Atlas";
    el.expNotice.value = state.collection.metadata.stewardship_notice || Schema.DEFAULT_STEWARDSHIP_NOTICE;
    el.exportStatus.textContent = "";
    refreshExportPreview();
    el.exportModal.classList.remove("hidden");
  });

  el.expIncResearcher.addEventListener("change", refreshExportPreview);
  el.expIncPublic.addEventListener("change", refreshExportPreview);
  el.btnExportClose.addEventListener("click", function () { el.exportModal.classList.add("hidden"); });

  el.btnDoExportGeojson.addEventListener("click", function () {
    var res = Exporter.exportSanitizedGeoJson(state.collection, getExportOptions());
    el.exportStatus.textContent =
      "Downloaded sanitized QGIS GeoJSON (" +
      res.geojson.features.length +
      " sites; " +
      res.excludedPrivateCount +
      " private excluded, " +
      res.strippedRefCount +
      " private refs stripped).";
  });

  el.btnDoExportZip.addEventListener("click", async function () {
    el.btnDoExportZip.disabled = true;
    el.exportStatus.textContent = "Building self-contained offline researcher archive…";
    try {
      var res = await Exporter.exportResearcherZip(
        state.collection,
        resolveRenderBlobForExport,
        getExportOptions()
      );
      el.exportStatus.textContent =
        "Exported " +
        res.filename +
        " (" +
        res.siteCount +
        " sites, " +
        res.copiedRenders +
        " renders, " +
        res.excludedPrivateCount +
        " private excluded)" +
        (res.bundledShell
          ? " — ready for zero-install double-click opening!"
          : " — note: run via localhost server.py to bundle atlas.html + Leaflet inside the zip.");
    } catch (err) {
      el.exportStatus.textContent = "Export error: " + (err.message || err);
    } finally {
      el.btnDoExportZip.disabled = false;
    }
  });

  // ---- Loading & Saving Workflows ----
  function persistLocalWorkspaceAsync(extraBlobs) {
    if (state.readOnly) return;
    var blobsToStore = {};
    if (extraBlobs) {
      var ek = Object.keys(extraBlobs);
      for (var i = 0; i < ek.length; i++) blobsToStore[ek[i]] = extraBlobs[ek[i]];
    } else {
      var rk = Object.keys(state.renderAssets);
      for (var j = 0; j < rk.length; j++) {
        if (state.renderAssets[rk[j]] && state.renderAssets[rk[j]].blob) {
          blobsToStore[rk[j]] = state.renderAssets[rk[j]].blob;
        }
      }
    }
    DataIO.saveWorkspaceCache(state.collection, blobsToStore, {
      folderName: state.dirHandle ? state.dirHandle.name : "",
      dirty: state.dirty,
    });
  }

  function applyLoadedDataset(geojson, renderBlobs, label, markDirty) {
    state.collection = Schema.normalizeCollection(geojson);
    if (renderBlobs) registerRenderBlobs(renderBlobs, Boolean(markDirty));
    state.selectedId = null;
    state.dirty = Boolean(markDirty);
    el.emptyOverlay.classList.add("hidden");
    el.detailDrawer.classList.add("hidden");
    renderAll(true);
    persistLocalWorkspaceAsync(renderBlobs);
    showToast(label || "Loaded " + state.collection.features.length + " sites");
  }

  async function handleOpenFolder() {
    try {
      var res = await DataIO.openLocalFolder();
      state.dirHandle = res.dirHandle;
      state.serverMounted = false;
      applyLoadedDataset(
        res.geojson,
        res.renderBlobs,
        "Opened local folder '" + res.folderName + "' (" + res.geojson.features.length + " sites)",
        false
      );
    } catch (err) {
      if (err && err.name === "AbortError") return;
      alert(err.message || String(err));
    }
  }

  async function handleImportFiles(fileList) {
    try {
      var res = await DataIO.loadFromFileList(fileList);
      var count = res.geojson.features.length;
      var imgCount = Object.keys(res.renderBlobs || {}).length;
      if (res.sourceKind === "kmz" || res.sourceKind === "kml") {
        // Ask whether to merge into current workspace or replace if workspace already has sites
        if (state.collection.features.length > 0 && confirm("Merge " + count + " imported KMZ/KML sites into your current Atlas? (Cancel to replace)")) {
          var existing = state.collection.features.concat(res.geojson.features);
          state.collection = Schema.normalizeCollection({
            type: "FeatureCollection",
            metadata: state.collection.metadata,
            features: existing,
          });
          registerRenderBlobs(res.renderBlobs, true);
          state.dirty = true;
          el.emptyOverlay.classList.add("hidden");
          renderAll(true);
          persistLocalWorkspaceAsync(res.renderBlobs);
          showToast("Merged " + count + " KMZ sites & " + imgCount + " images (marked Private by default)", 3800);
          return;
        }
        applyLoadedDataset(
          res.geojson,
          res.renderBlobs,
          "Imported " + count + " Google My Maps sites & " + imgCount + " images (all defaulted to Private)",
          true
        );
      } else {
        applyLoadedDataset(
          res.geojson,
          res.renderBlobs,
          "Loaded " + count + " sites & " + imgCount + " renders",
          false
        );
      }
    } catch (err) {
      alert("Import failed: " + (err.message || err));
    }
  }

  async function handleSaveLocal() {
    if (state.readOnly) return;
    try {
      if (state.dirHandle) {
        var res = await DataIO.saveToLocalFolder(state.dirHandle, state.collection, state.dirtyRenderBlobs);
        state.dirty = false;
        state.dirtyRenderBlobs = {};
        renderAll(false);
        persistLocalWorkspaceAsync();
        showToast("Saved " + res.features + " sites & " + res.savedRenders + " new renders to local folder");
        return;
      }
      if (state.serverMounted) {
        var srvRes = await DataIO.saveToLocalServer(state.collection, state.dirtyRenderBlobs);
        state.dirty = false;
        state.dirtyRenderBlobs = {};
        renderAll(false);
        showToast("Saved " + srvRes.features + " sites to mounted local folder");
        return;
      }
      // If user started from a .kmz import without opening a folder first, let them pick a local folder to save master copy (or download master GeoJSON)
      if (typeof window.showDirectoryPicker === "function") {
        var picked = await window.showDirectoryPicker({ mode: "readwrite" });
        state.dirHandle = picked;
        var allBlobs = {};
        var rKeys = Object.keys(state.renderAssets);
        for (var i = 0; i < rKeys.length; i++) {
          if (state.renderAssets[rKeys[i]] && state.renderAssets[rKeys[i]].blob) {
            allBlobs[rKeys[i]] = state.renderAssets[rKeys[i]].blob;
          }
        }
        var saved = await DataIO.saveToLocalFolder(state.dirHandle, state.collection, allBlobs);
        state.dirty = false;
        state.dirtyRenderBlobs = {};
        renderAll(false);
        persistLocalWorkspaceAsync();
        showToast("Saved full master Atlas (" + saved.features + " sites & " + saved.savedRenders + " renders) to '" + picked.name + "'", 3500);
      } else {
        var masterJson = JSON.stringify(Schema.normalizeCollection(state.collection), null, 2) + "\n";
        var blob = new Blob([masterJson], { type: "application/geo+json; charset=utf-8" });
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = "sites_master_private.geojson";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
        state.dirty = false;
        renderAll(false);
        showToast("Downloaded full private master GeoJSON (sites_master_private.geojson)", 3200);
      }
    } catch (err) {
      if (err && err.name === "AbortError") return;
      alert("Save failed: " + (err.message || err));
    }
  }

  el.btnOpenFolder.addEventListener("click", handleOpenFolder);
  el.btnTbFolder.addEventListener("click", handleOpenFolder);
  el.btnImportFiles.addEventListener("click", function () { el.inputImportFile.click(); });
  el.btnTbImport.addEventListener("click", function () { el.inputImportFile.click(); });
  el.inputImportFile.addEventListener("change", function () {
    if (el.inputImportFile.files && el.inputImportFile.files.length > 0) {
      handleImportFiles(el.inputImportFile.files);
      el.inputImportFile.value = "";
    }
  });
  el.btnStartBlank.addEventListener("click", function () {
    el.emptyOverlay.classList.add("hidden");
    state.editMode = true;
    el.btnTbEdit.classList.add("active");
    el.editBar.classList.remove("hidden");
    renderAll(false);
    showToast("Started blank local Atlas — click + Add Point or ⬠ Draw Enclosure");
  });
  el.btnTbSave.addEventListener("click", handleSaveLocal);

  // Whole-window Drag & Drop (disabled in Read-Only mode)
  var dragDepth = 0;
  window.addEventListener("dragenter", function (e) {
    if (state.readOnly) return;
    if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) {
      dragDepth++;
      el.dropOverlay.classList.remove("hidden");
    }
  });
  window.addEventListener("dragover", function (e) {
    if (state.readOnly) return;
    if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) e.preventDefault();
  });
  window.addEventListener("dragleave", function () {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) el.dropOverlay.classList.add("hidden");
  });
  window.addEventListener("drop", function (e) {
    if (state.readOnly) return;
    e.preventDefault();
    dragDepth = 0;
    el.dropOverlay.classList.add("hidden");
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleImportFiles(e.dataTransfer.files);
    }
  });

  // ---- Filter & Sidebar Controls ----
  el.searchInput.addEventListener("input", function () {
    state.filters.query = el.searchInput.value;
    renderAll(false);
  });
  el.btnFilterRediscovered.addEventListener("click", function () {
    state.filters.onlyRediscovered = !state.filters.onlyRediscovered;
    el.btnFilterRediscovered.classList.toggle("active", state.filters.onlyRediscovered);
    renderAll(false);
  });
  el.filterStatus.addEventListener("change", function () {
    state.filters.status = el.filterStatus.value;
    renderAll(false);
  });
  el.filterType.addEventListener("change", function () {
    state.filters.type = el.filterType.value;
    renderAll(false);
  });
  el.filterCounty.addEventListener("change", function () {
    state.filters.county = el.filterCounty.value;
    renderAll(false);
  });
  el.filterVisibility.addEventListener("change", function () {
    state.filters.visibility = el.filterVisibility.value;
    renderAll(false);
  });
  el.btnFitAll.addEventListener("click", function () { renderAll(true); });

  el.btnSidebarClose.addEventListener("click", function () {
    el.sidebar.classList.add("hidden");
    el.btnSidebarOpen.classList.remove("hidden");
  });
  el.btnSidebarOpen.addEventListener("click", function () {
    el.sidebar.classList.remove("hidden");
    el.btnSidebarOpen.classList.add("hidden");
  });

  // ---- Stewardship Notice & Lightbox ----
  function openNoticeModal() {
    el.noticeModalText.textContent =
      state.collection.metadata.stewardship_notice || Schema.DEFAULT_STEWARDSHIP_NOTICE;
    el.noticeModal.classList.remove("hidden");
  }
  el.btnViewNotice.addEventListener("click", openNoticeModal);
  el.btnRoNotice.addEventListener("click", openNoticeModal);
  el.btnNoticeClose.addEventListener("click", function () { el.noticeModal.classList.add("hidden"); });
  el.btnNoticeOk.addEventListener("click", function () { el.noticeModal.classList.add("hidden"); });
  el.btnDismissBanner.addEventListener("click", function () {
    el.stewardshipBanner.classList.add("hidden");
    document.body.classList.remove("has-banner");
  });

  el.btnRoGeojson.addEventListener("click", function () {
    Exporter.exportSanitizedGeoJson(state.collection, {
      allowedVisibilities: ["researcher", "public_summary"],
    });
    showToast("Downloaded vetted GeoJSON layer for QGIS / ArcGIS");
  });

  el.btnLightboxClose.addEventListener("click", function () { el.lightbox.classList.add("hidden"); });
  el.lightbox.addEventListener("click", function (e) {
    if (e.target === el.lightbox) el.lightbox.classList.add("hidden");
  });

  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      el.lightbox.classList.add("hidden");
      el.editorModal.classList.add("hidden");
      el.exportModal.classList.add("hidden");
      el.noticeModal.classList.add("hidden");
      cancelDrawing();
    }
  });

  // ---- Local-Only Bridge Receiver (Points & LiDAR Crops Sent from Local LiDAR Viewer) ----
  var ATLAS_QUEUE_KEY = "earthworks_local_atlas_inbox_v1";
  var handledBridgeIds = {};

  function dataUrlToBlob(dataUrl) {
    try {
      var parts = String(dataUrl).split(",");
      if (parts.length < 2) return null;
      var mimeMatch = parts[0].match(/:([^;]+);/);
      var mime = mimeMatch ? mimeMatch[1] : "image/png";
      var bin = atob(parts[1]);
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    } catch (_) {
      return null;
    }
  }

  function ingestPointFromLiDAR(payload) {
    if (state.readOnly || !payload || payload.type !== "atlasAddPoint") return;
    if (payload.id && handledBridgeIds[payload.id]) return;
    if (payload.id) handledBridgeIds[payload.id] = true;

    var lat = Number(payload.lat);
    var lon = Number(payload.lon);
    if (!isFinite(lat) || !isFinite(lon)) return;

    // Close landing overlay if still showing
    el.emptyOverlay.classList.add("hidden");

    // Prepare attached LiDAR snapshot render if captured
    var attachedRenders = [];
    if (payload.snapshotDataUrl) {
      var blob = dataUrlToBlob(payload.snapshotDataUrl);
      if (blob) {
        var stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        var kind = payload.renderKind || "hillshade";
        var relPath = "renders/lidar_" + kind + "_" + stamp + ".png";
        var blobMap = {};
        blobMap[relPath] = blob;
        registerRenderBlobs(blobMap, true);
        attachedRenders.push({
          file: relPath,
          kind: kind,
          caption: "Captured from LiDAR Viewer (" + kind.toUpperCase() + ")",
        });
      }
    }

    map.flyTo([lat, lon], Math.max(map.getZoom(), 16), { duration: 0.6 });

    // Open Add New Earthwork Site form pre-filled with exact GPS, LiDAR preset, and captured render!
    openEditorModal(null, { type: "Point", coordinates: [lon, lat] }, "mound");
    if (payload.name && !/^Spot \d+$/.test(payload.name)) {
      el.edName.value = payload.name;
    }
    el.edStatus.value = "rediscovered_lidar";
    el.edVisibility.value = "private";
    if (payload.hsMode) el.edHsMode.value = payload.hsMode;
    if (isFinite(Number(payload.sunAz))) el.edSunAz.value = String(Math.round(Number(payload.sunAz)));
    if (isFinite(Number(payload.sunAlt))) el.edSunAlt.value = String(Math.round(Number(payload.sunAlt)));
    if (isFinite(Number(payload.elev))) {
      el.edNotes.value = "Spotted in bare-earth LiDAR (Elev: " + Number(payload.elev).toFixed(1) + " " + (payload.units || "ft") + ").";
    }
    if (attachedRenders.length > 0) {
      editingRenders = attachedRenders;
      renderEditorRenders();
    }
    showToast("📌 Received LiDAR point (" + lat.toFixed(5) + ", " + lon.toFixed(5) + ") — fill details & click Save Site", 4000);
  }

  function drainLiDARInbox() {
    if (state.readOnly) return;
    try {
      var raw = localStorage.getItem(ATLAS_QUEUE_KEY);
      if (!raw) return;
      var items = JSON.parse(raw);
      localStorage.removeItem(ATLAS_QUEUE_KEY);
      if (Array.isArray(items) && items.length > 0) {
        ingestPointFromLiDAR(items[items.length - 1]);
      }
    } catch (_) {
      // Ignore storage errors on file://
    }
  }

  function startLocalLiDARBridge() {
    if (state.readOnly) return;
    if (typeof BroadcastChannel !== "undefined") {
      var ch = new BroadcastChannel("local-atlas-bridge");
      ch.onmessage = function (ev) {
        // Clear any matching queued copy so focus doesn't double-open it
        try { localStorage.removeItem(ATLAS_QUEUE_KEY); } catch (_) {}
        ingestPointFromLiDAR(ev.data);
      };
    }
    window.addEventListener("focus", drainLiDARInbox);
    drainLiDARInbox();
  }

  // ---- Startup Mode Detection (Preloaded Researcher Bundle vs Local Server vs Empty Reader) ----
  async function boot() {
    // 1. Check for inlined data.js (Exported Offline Researcher Bundle over file://!)
    if (global.__PRELOADED_ATLAS__ && global.__PRELOADED_ATLAS__.geojson) {
      var pre = global.__PRELOADED_ATLAS__;
      state.readOnly = pre.readOnly !== false;
      if (pre.viewerBaseUrl) state.viewerBaseUrl = pre.viewerBaseUrl;
      state.collection = Schema.normalizeCollection(pre.geojson);
      if (pre.stewardshipNotice) {
        state.collection.metadata.stewardship_notice = pre.stewardshipNotice;
      }

      if (state.readOnly) {
        el.modeBadge.textContent = "Read-Only";
        el.modeBadge.className = "mode-badge readonly";
        el.authorToolbar.classList.add("hidden");
        el.researcherToolbar.classList.remove("hidden");
        el.filterVisibility.classList.add("hidden");
        el.stewardshipBanner.classList.remove("hidden");
        document.body.classList.add("has-banner");
      }

      el.emptyOverlay.classList.add("hidden");
      renderAll(true);
      return;
    }

    // 2. Check if local server.py --data is mounted on localhost
    var status = await DataIO.checkLocalServerData();
    if (status && status.mounted) {
      state.serverMounted = true;
      el.emptyServerRow.classList.remove("hidden");
      el.btnLoadServer.textContent =
        "⚡ Open Mounted Local Folder (" + (status.folderName || "local-data") + ")";
      el.btnLoadServer.addEventListener("click", async function () {
        try {
          var gj = await DataIO.loadFromLocalServer();
          applyLoadedDataset(gj, null, "Loaded mounted local folder (" + gj.features.length + " sites)", false);
        } catch (err) {
          alert(err.message || String(err));
        }
      });
      // Auto-load immediately if sites.geojson exists in the mounted folder
      if (status.hasGeojson) {
        try {
          var autoGj = await DataIO.loadFromLocalServer();
          applyLoadedDataset(
            autoGj,
            null,
            "Loaded local folder '" + (status.folderName || "local-data") + "' (" + autoGj.features.length + " sites)",
            false
          );
          startLocalLiDARBridge();
          return;
        } catch (_) {
          // Fall back to landing overlay
        }
      }
    }

    // 3. Restore persisted local browser workspace (IndexedDB — instant across refreshes!)
    var cached = await DataIO.loadWorkspaceCache();
    if (cached && cached.geojson && cached.geojson.features.length > 0) {
      state.collection = cached.geojson;
      if (cached.renderBlobs) registerRenderBlobs(cached.renderBlobs, cached.dirty);
      state.dirty = Boolean(cached.dirty);
      el.emptyOverlay.classList.add("hidden");
      renderAll(true);
      startLocalLiDARBridge();
      showToast(
        "Restored " + state.collection.features.length + " sites from local browser storage",
        2400
      );
      return;
    }

    renderAll(false);
    startLocalLiDARBridge();
  }

  boot();
})(window);
