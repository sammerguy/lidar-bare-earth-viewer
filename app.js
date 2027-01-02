import { PointCloudRenderer } from "./renderer.js?v=17";
import { SceneCamera } from "./camera.js?v=17";
import { HillshadeRenderer } from "./hillshade.js?v=17";
import { ElevationProfileChart, drawOverlay2D } from "./profile.js?v=17";
import { createCrsProjector, createMercatorLocalProjector, buildGeoJson, buildGpx, buildKml, downloadTextFile } from "./geo.js?v=17";
import { makeDemCacheKey, getCachedDem, putCachedDem, getDemCacheStats, clearDemCache } from "./cache.js?v=17";
import { UsgsMapPicker, fetchUsgs3depTile, geocodeSearch, geocodeSuggest } from "./usgs.js?v=17";
import { discoverUsgsEptDataset, collectEptNodes } from "./ept.js?v=17";

const canvas = document.getElementById("gl-canvas");
const overlay2d = document.getElementById("overlay-2d");
const renderer = new PointCloudRenderer(canvas);
const hillshade = new HillshadeRenderer(renderer.gl, canvas);

// UI elements
const emptyState = document.getElementById("empty-state");
const heroDropzone = document.getElementById("hero-dropzone");
const sidebarDropzone = document.getElementById("sidebar-dropzone");
const windowDropOverlay = document.getElementById("window-drop-overlay");
const fileInput = document.getElementById("file-input");

const heroImportMode = document.getElementById("hero-import-mode");
const sidebarImportMode = document.getElementById("sidebar-import-mode");
const heroDemRes = document.getElementById("hero-dem-res");
const sidebarDemRes = document.getElementById("sidebar-dem-res");

const heroLocalFiles = document.getElementById("hero-local-files");
const heroLocalChips = document.getElementById("hero-local-chips");
const sidebarLocalWrap = document.getElementById("sidebar-local-wrap");
const sidebarLocalChips = document.getElementById("sidebar-local-chips");

const sidebar = document.getElementById("sidebar");
const sidebarOpenBtn = document.getElementById("sidebar-open-btn");
const sidebarCloseBtn = document.getElementById("sidebar-close-btn");
const sheetBackdrop = document.getElementById("sheet-backdrop");
const sheetGrabBar = document.getElementById("sheet-grab-bar");
const btnUiModeToggle = document.getElementById("btn-ui-mode-toggle");

// Desktop top-right actions & Mobile adaptive chrome
const viewportTopActions = document.getElementById("viewport-top-actions");
const btnShareSpot = document.getElementById("btn-share-spot");
const btnCloseScene = document.getElementById("btn-close-scene");
const mobileTopBar = document.getElementById("mobile-top-bar");
const mTab2d = document.getElementById("m-tab-2d");
const mTab3d = document.getElementById("m-tab-3d");
const mNavSeg = document.getElementById("m-nav-seg");
const mNavOrbit = document.getElementById("m-nav-orbit");
const mNavFly = document.getElementById("m-nav-fly");
const mBtnShare = document.getElementById("m-btn-share");
const mBtnClose = document.getElementById("m-btn-close");
const mobileToolBanner = document.getElementById("mobile-tool-banner");
const mToolBannerText = document.getElementById("m-tool-banner-text");
const mToolBannerDone = document.getElementById("m-tool-banner-done");
const mobileFlyPad = document.getElementById("mobile-fly-pad");
const flyStickBase = document.getElementById("fly-stick-base");
const flyStickKnob = document.getElementById("fly-stick-knob");
const btnFlyUp = document.getElementById("btn-fly-up");
const btnFlyDown = document.getElementById("btn-fly-down");
const mobileBottomBar = document.getElementById("mobile-bottom-bar");
const mBtnMap = document.getElementById("m-btn-map");
const mBtnQuick = document.getElementById("m-btn-quick");
const mQuickIco = document.getElementById("m-quick-ico");
const mQuickLbl = document.getElementById("m-quick-lbl");
const mBtnMeasure = document.getElementById("m-btn-measure");
const mBtnPin = document.getElementById("m-btn-pin");
const mBtnControls = document.getElementById("m-btn-controls");

const progressBox = document.getElementById("progress-box");
const progressName = document.getElementById("progress-name");
const progressPct = document.getElementById("progress-pct");
const progressFill = document.getElementById("progress-fill");
const progressStatus = document.getElementById("progress-status");
const floatingProgress = document.getElementById("floating-progress");
const fpName = document.getElementById("fp-name");
const fpPct = document.getElementById("fp-pct");
const fpFill = document.getElementById("fp-fill");
const fpStatus = document.getElementById("fp-status");

const crsLabel = document.getElementById("crs-label");
const tileListEl = document.getElementById("tile-list");
const tileCountEl = document.getElementById("tile-count");
const btnClearTiles = document.getElementById("btn-clear-tiles");

const chkGround = document.getElementById("chk-ground");
const chkCanopy = document.getElementById("chk-canopy");
const chkBounds = document.getElementById("chk-bounds");
const selSurface = document.getElementById("sel-surface");
const selColor = document.getElementById("sel-color");
const rngBrightness = document.getElementById("rng-brightness");
const valBrightness = document.getElementById("val-brightness");
const rngSun = document.getElementById("rng-sun");
const valSun = document.getElementById("val-sun");
const rngSunAz3d = document.getElementById("rng-sun-az3d");
const valSunAz3d = document.getElementById("val-sun-az3d");
const rngSunAlt3d = document.getElementById("rng-sun-alt3d");
const valSunAlt3d = document.getElementById("val-sun-alt3d");
const chkEdl = document.getElementById("chk-edl");
const rngEdl = document.getElementById("rng-edl");
const valEdl = document.getElementById("val-edl");
const rngPtSize = document.getElementById("rng-ptsize");
const valPtSize = document.getElementById("val-ptsize");
const rngZScale = document.getElementById("rng-zscale");
const valZScale = document.getElementById("val-zscale");
const rngBudget = document.getElementById("rng-budget");
const valBudget = document.getElementById("val-budget");

const btnModeFly = document.getElementById("btn-mode-fly");
const btnModeOrbit = document.getElementById("btn-mode-orbit");
const rngSpeed = document.getElementById("rng-speed");
const valSpeed = document.getElementById("val-speed");

const btnViewIso = document.getElementById("btn-view-iso");
const btnViewTop = document.getElementById("btn-view-top");
const btnViewLow = document.getElementById("btn-view-low");
const btnViewFit = document.getElementById("btn-view-fit");
const btnMeasure = document.getElementById("btn-measure");
const btnPin3d = document.getElementById("btn-pin-3d");
const btnClearMeasure = document.getElementById("btn-clear-measure");
const rowAtlas3d = document.getElementById("row-atlas-3d");
const btnAtlasPick3d = document.getElementById("btn-atlas-pick-3d");
const rowAtlas2d = document.getElementById("row-atlas-2d");
const btnAtlasPick2d = document.getElementById("btn-atlas-pick-2d");
const btnUsgsSendAtlas = document.getElementById("btn-usgs-send-atlas");

const legend = document.getElementById("legend");
const legendBar = document.getElementById("legend-bar");
const legendMin = document.getElementById("legend-min");
const legendMax = document.getElementById("legend-max");
const legendUnit = document.getElementById("legend-unit");
const measureBox = document.getElementById("measure-box");

const hudFps = document.getElementById("hud-fps");
const hudPts = document.getElementById("hud-pts");
const hudCam = document.getElementById("hud-cam");
const hudHint = document.getElementById("hud-hint");

// 2D Hillshade & Workspace Mode UI elements
const tab3d = document.getElementById("tab-3d");
const tab2d = document.getElementById("tab-2d");
const controls3d = document.getElementById("controls-3d");
const controls2d = document.getElementById("controls-2d");
const selHsMode = document.getElementById("sel-hs-mode");
const hsDemMeta = document.getElementById("hs-dem-meta");
const sunDial = document.getElementById("sun-dial");
const sunRay = document.getElementById("sun-ray");
const sunDot = document.getElementById("sun-dot");
const valHsAz = document.getElementById("val-hs-az");
const valHsAlt = document.getElementById("val-hs-alt");
const valHsAz2 = document.getElementById("val-hs-az2");
const valHsAlt2 = document.getElementById("val-hs-alt2");
const rngHsAz = document.getElementById("rng-hs-az");
const rngHsAlt = document.getElementById("rng-hs-alt");
const btnHsSunReset = document.getElementById("btn-hs-sun-reset");
const rngHsZ = document.getElementById("rng-hs-z");
const valHsZ = document.getElementById("val-hs-z");
const rngHsContrast = document.getElementById("rng-hs-contrast");
const valHsContrast = document.getElementById("val-hs-contrast");
const rngHsSmooth = document.getElementById("rng-hs-smooth");
const valHsSmooth = document.getElementById("val-hs-smooth");
const rowHsLrm = document.getElementById("row-hs-lrm");
const rngHsLrm = document.getElementById("rng-hs-lrm");
const valHsLrm = document.getElementById("val-hs-lrm");
const chkHsContours = document.getElementById("chk-hs-contours");
const rowHsCint = document.getElementById("row-hs-cint");
const selHsCint = document.getElementById("sel-hs-cint");
const btnHsFit = document.getElementById("btn-hs-fit");
const btnHs1to1 = document.getElementById("btn-hs-1to1");
const btnMeasure2d = document.getElementById("btn-measure-2d");
const btnPin2d = document.getElementById("btn-pin-2d");
const btnClearMeasure2d = document.getElementById("btn-clear-measure-2d");
const btnFlyHere = document.getElementById("btn-fly-here");
const btnBlink2d = document.getElementById("btn-blink-2d");
const btnExportPng = document.getElementById("btn-export-png");
const btnExportPgw = document.getElementById("btn-export-pgw");

const wpCountEl = document.getElementById("wp-count");
const wpListEl = document.getElementById("wp-list");
const btnExportGeojson = document.getElementById("btn-export-geojson");
const btnExportGpx = document.getElementById("btn-export-gpx");
const btnExportKml = document.getElementById("btn-export-kml");
const btnClearWps = document.getElementById("btn-clear-wps");
const cacheStatusEl = document.getElementById("cache-status");
const btnClearCache = document.getElementById("btn-clear-cache");
const statusToast = document.getElementById("status-toast");

// USGS 3DEP Streaming Modal elements
const btnHeroUsgs = document.getElementById("btn-hero-usgs");
const btnSidebarUsgs = document.getElementById("btn-sidebar-usgs");
const usgsModal = document.getElementById("usgs-modal");
const btnUsgsClose = document.getElementById("btn-usgs-close");
const btnUsgsDesktopMode = document.getElementById("btn-usgs-desktop-mode");
const btnHeroDesktopMode = document.getElementById("btn-hero-desktop-mode");
const btnUsgsLocalFile = document.getElementById("btn-usgs-local-file");
const usgsSearchForm = document.getElementById("usgs-search-form");
const usgsSearchInput = document.getElementById("usgs-search-input");
const usgsSuggestions = document.getElementById("usgs-suggestions");
const btnMapSat = document.getElementById("btn-map-sat");
const btnMapStreet = document.getElementById("btn-map-street");
const usgsMapCanvas = document.getElementById("usgs-map-canvas");
const btnMapZin = document.getElementById("btn-map-zin");
const btnMapZout = document.getElementById("btn-map-zout");
const btnMapLocate = document.getElementById("btn-map-locate");
const usgsCenterBadge = document.getElementById("usgs-center-badge");
const selUsgsSource = document.getElementById("sel-usgs-source");
const selUsgsBox = document.getElementById("sel-usgs-box");
const usgsStatusMsg = document.getElementById("usgs-status-msg");
const btnUsgsLoad = document.getElementById("btn-usgs-load");

const profilePanel = document.getElementById("profile-panel");
const profileStats = document.getElementById("profile-stats");
const profileCanvas = document.getElementById("profile-canvas");
const btnProfileScale = document.getElementById("btn-profile-scale");
const btnProfileCsv = document.getElementById("btn-profile-csv");
const btnProfileClose = document.getElementById("btn-profile-close");

// Application State
const UI_MODE_STORAGE_KEY = "lidar_ui_mode_override_v1";
let isMobileUi = false;
let mobileSheetOpen = false;
let viewMode = "3d"; // "3d" | "2d"
let demDirty = false;
let hasFitted2d = false;
let lastHover2d = null;
let previewPoint2d = null; // local [lx, ly, lz] rubber-band preview after placing A
let profileHoverSample = null;
let worldOrigin = null;
let crsProjector = null;

const profileChart = new ElevationProfileChart(profileCanvas, (sample) => {
  profileHoverSample = sample;
});
let sceneUnits = "ft";
let measureMode = false;
let pinMode = false;
let atlasPickMode = false;
const IS_LOCAL_HOST =
  window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
const ATLAS_BRIDGE_CHANNEL =
  IS_LOCAL_HOST && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("local-atlas-bridge")
    : null;
const ATLAS_QUEUE_KEY = "earthworks_local_atlas_inbox_v1";
const HS_ID_TO_NAME = ["hillshade", "multidir", "slope", "blend", "lrm", "elev", "rrim"];
let hsPrevMode = 2; // Default Space blink partner: Inverted Slope (Earthworks)
let nextTileId = 1;
let nextWpId = 1;
let toastTimer = null;
let pendingCacheEntry = null;
let activeJobMeta = null;
let pendingGeoJsonFeatures = null;
let pendingEptJob = null;
const loadQueue = [];
let isProcessingQueue = false;

const worker = new Worker("./las-worker.js?v=17");

const camera = new SceneCamera(
  canvas,
  (mode) => updateModeUI(mode),
  (speed) => {
    rngSpeed.value = String(Math.min(2500, Math.max(20, speed)));
    valSpeed.textContent = String(speed);
  }
);
camera.setGroundSampler(
  (lx, ly) => estimateLocalZAt(lx, ly),
  () => renderer.settings.zScale
);

function updateModeUI(mode) {
  btnModeFly.classList.toggle("active", mode === "fly");
  btnModeOrbit.classList.toggle("active", mode === "orbit");
  syncAdaptiveChrome();
  if (viewMode === "2d") {
    hudHint.innerHTML =
      "<b>2D Hillshade:</b> Drag pan · Scroll zoom · <b>M</b> or Shift+Click for Measure &amp; Cross-Section · V switch 3D";
    return;
  }
  if (mode === "fly") {
    hudHint.innerHTML =
      "<b>Fly:</b> Drag to look · W/A/S/D move · Q/E down/up · Shift fast · Scroll zoom · V switch 2D Hillshade";
  } else {
    hudHint.innerHTML =
      "<b>Orbit:</b> Left-drag orbit · Right-drag pan · Scroll zoom · W/A/S/D pan · V switch 2D Hillshade";
  }
}

// ---- Adaptive Device Detection & Mobile/Desktop Chrome ----
function detectAutoMobile() {
  const w = window.innerWidth || 1024;
  const h = window.innerHeight || 768;
  const minDim = Math.min(w, h);
  const coarse = Boolean(
    window.matchMedia &&
      (window.matchMedia("(pointer: coarse)").matches ||
        window.matchMedia("(any-pointer: coarse)").matches)
  );
  const hasTouch = (navigator.maxTouchPoints || 0) > 0;
  return w <= 820 || ((coarse || hasTouch) && minDim <= 560) || (coarse && minDim <= 680);
}

function getSavedUiModeOverride() {
  try {
    const v = localStorage.getItem(UI_MODE_STORAGE_KEY);
    return v === "mobile" || v === "desktop" ? v : "";
  } catch {
    return "";
  }
}

function setMobileSheetOpen(open) {
  mobileSheetOpen = Boolean(open);
  if (!isMobileUi) {
    if (sheetBackdrop) sheetBackdrop.classList.add("hidden");
    return;
  }
  sidebar.classList.toggle("hidden", !mobileSheetOpen);
  if (sheetBackdrop) sheetBackdrop.classList.toggle("hidden", !mobileSheetOpen);
  if (mBtnControls) mBtnControls.classList.toggle("accent-active", mobileSheetOpen);
}

function syncAdaptiveChrome() {
  const hasScene = renderer.tiles.length > 0;
  const hasGps = Boolean(hasScene && worldOrigin && crsProjector);

  if (viewportTopActions) {
    viewportTopActions.classList.toggle("hidden", !hasScene || isMobileUi);
  }
  if (btnShareSpot) {
    btnShareSpot.classList.toggle("hidden", !hasGps);
  }

  if (mobileTopBar) {
    mobileTopBar.classList.toggle("hidden", !(isMobileUi && hasScene));
  }
  if (mobileBottomBar) {
    mobileBottomBar.classList.toggle("hidden", !(isMobileUi && hasScene));
  }
  if (mBtnShare) {
    mBtnShare.classList.toggle("hidden", !hasGps);
  }
  if (mTab2d) mTab2d.classList.toggle("active", viewMode === "2d");
  if (mTab3d) mTab3d.classList.toggle("active", viewMode === "3d");
  if (mNavSeg) {
    mNavSeg.classList.toggle("hidden", !(isMobileUi && hasScene && viewMode === "3d"));
  }
  if (mNavOrbit) mNavOrbit.classList.toggle("active", camera.mode === "orbit");
  if (mNavFly) mNavFly.classList.toggle("active", camera.mode === "fly");

  if (mQuickIco && mQuickLbl) {
    if (viewMode === "2d") {
      mQuickIco.textContent = "⚡";
      mQuickLbl.textContent = "Flip";
    } else {
      mQuickIco.textContent = "⌖";
      mQuickLbl.textContent = "Reset";
    }
  }
  if (mBtnMeasure) mBtnMeasure.classList.toggle("active", measureMode);
  if (mBtnPin) mBtnPin.classList.toggle("pin-active", pinMode);
  if (mBtnControls) mBtnControls.classList.toggle("accent-active", isMobileUi && mobileSheetOpen);

  if (mobileToolBanner && mToolBannerText) {
    const showToolBanner = isMobileUi && hasScene && (measureMode || pinMode);
    mobileToolBanner.classList.toggle("hidden", !showToolBanner);
    if (pinMode) {
      mToolBannerText.textContent = "Tap terrain to drop a GPS pin";
    } else if (measureMode) {
      mToolBannerText.textContent =
        renderer.measurePoints.length === 1
          ? "Tap Point B for Cross-Section"
          : "Tap Point A on terrain to measure";
    }
  }

  const showFlyPad = isMobileUi && hasScene && viewMode === "3d" && camera.mode === "fly";
  if (mobileFlyPad) {
    mobileFlyPad.classList.toggle("hidden", !showFlyPad);
  }
  if (!showFlyPad) {
    camera.setVirtualMove(0, 0, 0);
  }
}

function applyUiMode(mode, { isInitial = false } = {}) {
  const nextMobile = mode === "mobile";
  const changed = nextMobile !== isMobileUi || isInitial;
  isMobileUi = nextMobile;

  document.body.classList.toggle("ui-mobile", isMobileUi);
  document.body.classList.toggle("ui-desktop", !isMobileUi);

  renderer.setDeviceProfile({ isMobile: isMobileUi });
  hillshade.setDeviceProfile({ isMobile: isMobileUi });

  if (btnUiModeToggle) {
    btnUiModeToggle.textContent = isMobileUi ? "🖥 Desktop" : "📱 Mobile";
    btnUiModeToggle.title = isMobileUi
      ? "Switch to Desktop sidebar layout"
      : "Switch to Mobile touch layout";
  }

  if (isMobileUi) {
    if (isInitial) {
      if (selUsgsSource) selUsgsSource.value = "ept_high";
      heroDemRes.value = "fast";
      sidebarDemRes.value = "fast";
      renderer.settings.pointBudget = 1_000_000;
      rngBudget.value = "1.0";
      valBudget.textContent = "1.0M";
    }
    if (changed) {
      camera.setMode("orbit");
      setMobileSheetOpen(false);
    }
  } else if (changed) {
    mobileSheetOpen = false;
    if (sheetBackdrop) sheetBackdrop.classList.add("hidden");
    sidebar.classList.remove("hidden");
    sidebarOpenBtn.classList.add("hidden");
  }

  syncAdaptiveChrome();
  if (viewMode === "2d" && hillshade.hasMosaic()) {
    hillshade.fitView(!sidebar.classList.contains("hidden"));
  }
  if (!profilePanel.classList.contains("hidden")) {
    profileChart.draw();
  }
  if (!usgsModal.classList.contains("hidden")) {
    requestAnimationFrame(() => usgsMap.draw());
  }
}

function closeScene({ reopenMobilePicker = true } = {}) {
  renderer.clearAllTiles();
  renderer.waypoints = [];
  refreshWaypointList();
  clearMeasurements();
  setMeasureMode(false);
  setPinMode(false);
  setAtlasPickMode(false);
  worldOrigin = null;
  crsProjector = null;
  demDirty = true;
  hasFitted2d = false;
  syncDemMosaic(false);
  refreshTileList();
  updateLegend();
  if (isMobileUi) {
    setMobileSheetOpen(false);
  }
  syncAdaptiveChrome();
  showToast("Scene closed");
  if (isMobileUi && reopenMobilePicker) {
    openUsgsModal();
  }
}

function getCurrentSpotShareUrl() {
  if (renderer.tiles.length === 0 || !worldOrigin || !crsProjector) return null;
  let gps = null;
  const b = renderer.getSceneBounds();
  if (viewMode === "2d" && hillshade.hasMosaic()) {
    const c = hillshade.getViewportCenterLocal(!sidebar.classList.contains("hidden"));
    if (c) {
      gps = crsProjector.toLatLon(c.lx + worldOrigin.x, c.ly + worldOrigin.y);
    }
  } else if (camera.mode === "orbit" && camera.target) {
    gps = crsProjector.toLatLon(camera.target[0] + worldOrigin.x, camera.target[1] + worldOrigin.y);
  }
  if (!gps && b) {
    const cx = (b.minX + b.maxX) * 0.5 + worldOrigin.x;
    const cy = (b.minY + b.maxY) * 0.5 + worldOrigin.y;
    gps = crsProjector.toLatLon(cx, cy);
  }
  if (!gps || !Number.isFinite(gps.lat) || !Number.isFinite(gps.lon)) return null;

  let span = 3000;
  if (b) {
    const rawSpan = Math.max(b.maxX - b.minX, b.maxY - b.minY);
    if (Number.isFinite(rawSpan) && rawSpan > 500) {
      span = Math.max(1500, Math.min(12000, Math.round(rawSpan / 500) * 500));
    }
  }

  const params = new URLSearchParams({
    lat: gps.lat.toFixed(6),
    lon: gps.lon.toFixed(6),
    span: String(span),
    mode: viewMode,
    hsMode: HS_ID_TO_NAME[hillshade.settings.mode] || "hillshade",
    az: String(Math.round(viewMode === "2d" ? hillshade.settings.azimuthDeg : renderer.settings.sunAzDeg)),
    alt: String(Math.round(viewMode === "2d" ? hillshade.settings.altitudeDeg : renderer.settings.sunAltDeg)),
  });
  return {
    lat: gps.lat,
    lon: gps.lon,
    url: `${window.location.origin}${window.location.pathname}#${params.toString()}`,
  };
}

async function shareCurrentSpot() {
  const spot = getCurrentSpotShareUrl();
  if (!spot) {
    showToast("Load a georeferenced USGS or LAS tile first");
    return;
  }
  if (navigator.share) {
    try {
      await navigator.share({
        title: "LiDAR Bare-Earth Terrain Spot",
        text: `Explore this bare-earth LiDAR spot (${spot.lat.toFixed(5)}, ${spot.lon.toFixed(5)})`,
        url: spot.url,
      });
      return;
    } catch (err) {
      if (err && err.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(spot.url);
    showToast("🔗 Copied shareable spot link!", 2400);
  } catch {
    prompt("Copy shareable spot link:", spot.url);
  }
}

function syncDemMosaic(forceFit = false) {
  hillshade.rebuildMosaic(renderer.tiles);
  demDirty = false;
  if (hillshade.hasMosaic()) {
    hsDemMeta.textContent = `${hillshade.mosaicW}×${hillshade.mosaicH} px · ${hillshade.cellSize.toFixed(2)} ${sceneUnits}/px`;
    if (forceFit || !hasFitted2d) {
      hillshade.fitView(!sidebar.classList.contains("hidden"));
      hasFitted2d = true;
    }
  } else {
    hsDemMeta.textContent = "Load .las tiles to build DEM";
    hasFitted2d = false;
  }
}

function setProgressVisibility(visible) {
  progressBox.classList.toggle("hidden", !visible);
  if (floatingProgress) {
    const showFloat = visible && (isMobileUi || sidebar.classList.contains("hidden"));
    floatingProgress.classList.toggle("hidden", !showFloat);
  }
}

function updateProgressUI({ name, pct, status }) {
  if (name !== undefined) {
    progressName.textContent = name;
    if (fpName) fpName.textContent = name;
  }
  if (pct !== undefined) {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    progressPct.textContent = `${clamped}%`;
    progressFill.style.width = `${clamped}%`;
    if (fpPct) fpPct.textContent = `${clamped}%`;
    if (fpFill) fpFill.style.width = `${clamped}%`;
  }
  if (status !== undefined) {
    progressStatus.textContent = status;
    if (fpStatus) fpStatus.textContent = status;
  }
}

function showToast(text, durationMs = 1700) {
  statusToast.textContent = text;
  statusToast.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    statusToast.classList.add("hidden");
  }, durationMs);
}

async function copyGpsText(lat, lon) {
  const txt = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
  try {
    await navigator.clipboard.writeText(txt);
    showToast(`Copied GPS: ${txt}`);
  } catch {
    prompt("Copy GPS coordinates:", txt);
  }
}

async function refreshCacheStatus() {
  const st = await getDemCacheStats();
  if (st.count === 0) {
    cacheStatusEl.textContent = "TIN Cache: empty";
    btnClearCache.classList.add("hidden");
  } else {
    cacheStatusEl.textContent = `TIN Cache: ${st.count} tile${st.count === 1 ? "" : "s"} (${formatSize(st.bytes)})`;
    btnClearCache.classList.remove("hidden");
  }
}
refreshCacheStatus();

btnClearCache.addEventListener("click", async () => {
  await clearDemCache();
  await refreshCacheStatus();
  showToast("Cleared browser TIN DEM cache");
});

// ---- USGS 3DEP Map Picker & Bare-Earth Streamer ----
const usgsMap = new UsgsMapPicker(usgsMapCanvas, (lat, lon) => {
  usgsCenterBadge.textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
});

function openUsgsModal() {
  // If a tile with GPS projection is already loaded, center the map right on it!
  if (worldOrigin && crsProjector && renderer.tiles.length > 0) {
    const b = renderer.getSceneBounds();
    if (b) {
      const cx = (b.minX + b.maxX) * 0.5 + worldOrigin.x;
      const cy = (b.minY + b.maxY) * 0.5 + worldOrigin.y;
      const gps = crsProjector.toLatLon(cx, cy);
      if (gps && isFinite(gps.lat) && isFinite(gps.lon)) {
        usgsMap.setCenter(gps.lat, gps.lon, 14);
      }
    }
  }
  usgsStatusMsg.textContent = "";
  usgsModal.classList.remove("hidden");
  requestAnimationFrame(() => usgsMap.draw());
  setTimeout(() => {
    if (!usgsModal.classList.contains("hidden")) usgsMap.draw();
  }, 80);
}

function closeUsgsModal() {
  hideUsgsSuggestions();
  usgsModal.classList.add("hidden");
}

btnHeroUsgs.addEventListener("click", openUsgsModal);
btnSidebarUsgs.addEventListener("click", openUsgsModal);
btnUsgsClose.addEventListener("click", closeUsgsModal);
if (btnUsgsLocalFile) {
  btnUsgsLocalFile.addEventListener("click", () => fileInput.click());
}
usgsModal.addEventListener("click", (e) => {
  if (e.target === usgsModal) closeUsgsModal();
});

btnMapSat.addEventListener("click", () => {
  btnMapSat.classList.add("active");
  btnMapStreet.classList.remove("active");
  usgsMap.setLayer("satellite");
});
btnMapStreet.addEventListener("click", () => {
  btnMapStreet.classList.add("active");
  btnMapSat.classList.remove("active");
  usgsMap.setLayer("street");
});
btnMapZin.addEventListener("click", () => usgsMap.zoomBy(1));
btnMapZout.addEventListener("click", () => usgsMap.zoomBy(-1));
if (btnMapLocate) {
  btnMapLocate.addEventListener("click", () => {
    if (!navigator.geolocation) {
      usgsStatusMsg.textContent = "GPS location is not supported in this browser";
      return;
    }
    usgsStatusMsg.textContent = "Locating via GPS…";
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        usgsMap.setCenter(latitude, longitude, 15);
        usgsStatusMsg.textContent = `Centered on your GPS (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`;
      },
      (err) => {
        usgsStatusMsg.textContent =
          err && err.code === 1
            ? "Location permission denied"
            : "Unable to get GPS location";
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  });
}
selUsgsBox.addEventListener("change", () => {
  usgsMap.setBoxFeet(parseInt(selUsgsBox.value, 10) || 3000);
});
if (selUsgsSource) {
  selUsgsSource.addEventListener("change", () => {
    if (isMobileUi && selUsgsSource.value === "ept_ultra") {
      usgsStatusMsg.textContent = "Tip: Ultra uses more mobile RAM — Fast or 1m DEM is safer on phones";
    } else if (usgsStatusMsg.textContent.startsWith("Tip: Ultra")) {
      usgsStatusMsg.textContent = "";
    }
  });
}

// Live autocomplete dropdown for USGS US place-name search (ArcGIS -> Photon -> Nominatim)
let suggestTimer = null;
let suggestAbort = null;
let suggestItems = [];
let suggestActiveIdx = -1;

function hideUsgsSuggestions() {
  if (!usgsSuggestions) return;
  usgsSuggestions.classList.add("hidden");
  usgsSuggestions.innerHTML = "";
  suggestItems = [];
  suggestActiveIdx = -1;
}

function selectUsgsSuggestion(item) {
  if (!item) return;
  usgsSearchInput.value = item.label;
  hideUsgsSuggestions();
  usgsMap.setCenter(item.lat, item.lon, 14);
  usgsStatusMsg.textContent = "";
}

function renderUsgsSuggestions(items) {
  if (!usgsSuggestions) return;
  suggestItems = items;
  suggestActiveIdx = -1;
  if (!items || items.length === 0) {
    hideUsgsSuggestions();
    return;
  }
  usgsSuggestions.innerHTML = "";
  items.forEach((item, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "usgs-sug-item";
    btn.setAttribute("role", "option");
    btn.innerHTML = `
      <span class="usgs-sug-main">${escapeHtml(item.label)}</span>
      <span class="usgs-sug-sub">${escapeHtml(item.sub || "")}</span>
    `;
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      selectUsgsSuggestion(item);
    });
    btn.addEventListener("click", () => selectUsgsSuggestion(item));
    btn.dataset.idx = String(idx);
    usgsSuggestions.appendChild(btn);
  });
  usgsSuggestions.classList.remove("hidden");
}

function highlightUsgsSuggestion(nextIdx) {
  if (!usgsSuggestions || suggestItems.length === 0) return;
  suggestActiveIdx = ((nextIdx % suggestItems.length) + suggestItems.length) % suggestItems.length;
  const rows = usgsSuggestions.querySelectorAll(".usgs-sug-item");
  rows.forEach((r, i) => r.classList.toggle("active", i === suggestActiveIdx));
}

usgsSearchInput.addEventListener("input", () => {
  const q = usgsSearchInput.value.trim();
  if (suggestTimer) clearTimeout(suggestTimer);
  if (suggestAbort) {
    suggestAbort.abort();
    suggestAbort = null;
  }
  if (q.length < 2) {
    hideUsgsSuggestions();
    return;
  }
  suggestTimer = setTimeout(async () => {
    const ctrl = new AbortController();
    suggestAbort = ctrl;
    try {
      const list = await geocodeSuggest(q, ctrl.signal);
      if (suggestAbort === ctrl) {
        renderUsgsSuggestions(list);
      }
    } catch (err) {
      if (!err || err.name !== "AbortError") {
        hideUsgsSuggestions();
      }
    }
  }, 240);
});

usgsSearchInput.addEventListener("keydown", (e) => {
  if (!usgsSuggestions || usgsSuggestions.classList.contains("hidden") || suggestItems.length === 0) return;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    highlightUsgsSuggestion(suggestActiveIdx + 1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    highlightUsgsSuggestion(suggestActiveIdx <= 0 ? suggestItems.length - 1 : suggestActiveIdx - 1);
  } else if (e.key === "Enter" && suggestActiveIdx >= 0) {
    e.preventDefault();
    selectUsgsSuggestion(suggestItems[suggestActiveIdx]);
  } else if (e.key === "Escape") {
    hideUsgsSuggestions();
  }
});

document.addEventListener("click", (e) => {
  if (!usgsSuggestions || usgsSuggestions.classList.contains("hidden")) return;
  if (!e.target.closest(".usgs-search-wrap")) {
    hideUsgsSuggestions();
  }
});

usgsSearchForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (suggestActiveIdx >= 0 && suggestItems[suggestActiveIdx]) {
    selectUsgsSuggestion(suggestItems[suggestActiveIdx]);
    return;
  }
  hideUsgsSuggestions();
  const q = usgsSearchInput.value.trim();
  if (!q) return;
  usgsStatusMsg.textContent = "Searching…";
  try {
    const res = await geocodeSearch(q);
    if (!res) {
      usgsStatusMsg.textContent = "Location not found in US";
      return;
    }
    usgsMap.setCenter(res.lat, res.lon, 14);
    usgsStatusMsg.textContent = "";
  } catch (err) {
    usgsStatusMsg.textContent = err.message || "Search failed";
  }
});

const HS_MODE_NAME_TO_ID = {
  hillshade: 0,
  multidir: 1,
  slope: 2,
  blend: 3,
  lrm: 4,
  elev: 5,
  rrim: 6,
};

function applyStreamedTileToScene(tilePayload, { lat, lon, mode, hsMode, az, alt, label }) {
  // Replace existing scene cleanly so coordinates, GPS projector, and bounds match streamed tile
  renderer.clearAllTiles();
  renderer.waypoints = [];
  refreshWaypointList();
  clearMeasurements();

  worldOrigin = tilePayload.origin;
  sceneUnits = "ft";
  crsProjector = createMercatorLocalProjector(
    tilePayload.mercatorCenter.mx,
    tilePayload.mercatorCenter.my,
    tilePayload.mercatorCenter.lat,
    "ft"
  );
  crsLabel.textContent = tilePayload.header.crsName;
  crsLabel.title = tilePayload.header.crsName;

  // Ensure Solid TIN mode is active so USGS DEM/EPT renders immediately in 3D
  if (renderer.settings.surfaceMode === "points") {
    renderer.settings.surfaceMode = "mesh";
    selSurface.value = "mesh";
  }

  // Optional sun & 2D relief presets
  if (Number.isFinite(az)) {
    const a = ((az % 360) + 360) % 360;
    renderer.settings.sunAzDeg = a;
    hillshade.settings.azimuthDeg = a;
    rngSunAz3d.value = String(Math.round(a));
    valSunAz3d.textContent = `${Math.round(a)}°`;
    updateSunDialVisual();
  }
  if (Number.isFinite(alt)) {
    const el = Math.max(5, Math.min(85, alt));
    renderer.settings.sunAltDeg = el;
    hillshade.settings.altitudeDeg = el;
    rngSunAlt3d.value = String(Math.round(el));
    valSunAlt3d.textContent = `${Math.round(el)}°`;
    updateSunDialVisual();
  }
  if (hsMode !== null && hsMode !== undefined && hsMode !== "") {
    const resolved =
      typeof hsMode === "number"
        ? hsMode
        : /^\d+$/.test(String(hsMode))
          ? parseInt(String(hsMode), 10)
          : HS_MODE_NAME_TO_ID[String(hsMode).toLowerCase()];
    if (Number.isInteger(resolved) && resolved >= 0 && resolved <= 6) {
      hillshade.settings.mode = resolved;
      selHsMode.value = String(resolved);
      rowHsLrm.classList.toggle("hidden", resolved !== 4 && resolved !== 6);
    }
  }

  renderer.addTile(tilePayload);
  demDirty = true;
  hasFitted2d = false;
  emptyState.classList.add("hidden");
  refreshTileList();
  updateLegend();

  const targetMode = mode || (isMobileUi ? "2d" : viewMode);
  if (targetMode === "2d" && viewMode !== "2d") {
    setViewMode("2d", false);
  } else if (targetMode === "3d" && viewMode !== "3d") {
    setViewMode("3d", false);
  }

  camera.fitBounds(renderer.getSceneBounds(), "iso", renderer.settings.zScale);
  if (viewMode === "2d") {
    syncDemMosaic(true);
  }
  if (isMobileUi) {
    setMobileSheetOpen(false);
  }
  syncAdaptiveChrome();

  // Drop a labeled center pin if requested (e.g. from local Atlas deep-link)
  if (label && label.trim()) {
    const centerZ = estimateLocalZAt(0, 0);
    renderer.waypoints.push({
      id: nextWpId++,
      name: label.trim().slice(0, 120),
      lx: 0,
      ly: 0,
      localZ: centerZ,
      x: worldOrigin.x,
      y: worldOrigin.y,
      z: worldOrigin.z + centerZ,
      lat,
      lon,
    });
    refreshWaypointList();
  }
  if (pendingGeoJsonFeatures) {
    applyGeoJsonFeaturesToScene(pendingGeoJsonFeatures);
  }
}

async function fetchUsgsEptTile({ lat, lon, boxFeet, detail = "ultra", onStatus }) {
  const dataset = await discoverUsgsEptDataset(lat, lon, onStatus);
  if (!dataset) return null;

  if (onStatus) {
    onStatus(`Found ${dataset.workunit} (${dataset.ql}) — scanning octree…`);
  }
  const plan = await collectEptNodes({
    baseUrl: dataset.baseUrl,
    ept: dataset.ept,
    lat,
    lon,
    boxFeet,
    detail,
    mobileSafe: isMobileUi,
    onStatus,
  });

  if (!plan.nodes || plan.nodes.length === 0) return null;

  const jobId = nextTileId++;
  return await new Promise((resolve, reject) => {
    pendingEptJob = { id: jobId, resolve, reject, onStatus };
    worker.postMessage({
      type: "loadUsgsEpt",
      id: jobId,
      baseUrl: dataset.baseUrl,
      ept: dataset.ept,
      nodes: plan.nodes,
      lat,
      lon,
      boxFeet,
      mercatorCenter: plan.mercatorCenter,
      queryBoundsMerc: plan.queryBoundsMerc,
      workunit: dataset.workunit,
      ql: dataset.ql,
      estSpacingFt: plan.estSpacingFt,
      importMode: sidebarImportMode.value,
      demResMode: sidebarDemRes.value,
      isMobile: isMobileUi,
    });
  });
}

async function streamUsgsAt({
  lat,
  lon,
  boxFeet = 3000,
  source = "ept_ultra", // "ept_ultra" | "ept_high" | "dem_1m"
  mode = null,
  hsMode = null,
  az = null,
  alt = null,
  label = "",
  onStatus = null,
}) {
  const clampedSpan = Math.max(1000, Math.min(12000, Math.round(Number(boxFeet) || 3000)));
  let tilePayload = null;

  if (source === "ept_ultra" || source === "ept_high") {
    try {
      tilePayload = await fetchUsgsEptTile({
        lat,
        lon,
        boxFeet: clampedSpan,
        detail: source === "ept_ultra" ? "ultra" : "high",
        onStatus,
      });
      if (!tilePayload && onStatus) {
        onStatus("No raw EPT LiDAR at this location — falling back to 1m USGS 3DEP DEM…");
      }
    } catch (eptErr) {
      if (onStatus) {
        onStatus(`EPT stream unavailable (${eptErr.message || eptErr}) — falling back to 1m DEM…`);
      }
      tilePayload = null;
    }
  }

  if (!tilePayload) {
    tilePayload = await fetchUsgs3depTile({
      lat,
      lon,
      boxFeet: clampedSpan,
      tileId: nextTileId++,
      isMobile: isMobileUi,
      onStatus: (s) => {
        if (onStatus) onStatus(s);
      },
    });
  }

  applyStreamedTileToScene(tilePayload, { lat, lon, mode, hsMode, az, alt, label });
  return tilePayload;
}

btnUsgsLoad.addEventListener("click", async () => {
  const boxFeet = parseInt(selUsgsBox.value, 10) || 3000;
  const source = selUsgsSource ? selUsgsSource.value : "ept_ultra";
  btnUsgsLoad.disabled = true;
  usgsStatusMsg.textContent =
    source === "dem_1m" ? "Connecting to USGS 3DEP 1m DEM…" : "Discovering USGS 3DEP raw LiDAR (EPT)…";
  try {
    const tilePayload = await streamUsgsAt({
      lat: usgsMap.lat,
      lon: usgsMap.lon,
      boxFeet,
      source,
      onStatus: (s) => { usgsStatusMsg.textContent = s; },
    });
    closeUsgsModal();
    if (tilePayload.stats && tilePayload.stats.fromUsgsEpt) {
      showToast(
        `Streamed ${formatPts(tilePayload.stats.groundCount)} bare-earth EPT pts (${tilePayload.stats.eptQl}, ~${(tilePayload.stats.estSpacingFt || 1.5).toFixed(1)} ft) in ${(tilePayload.stats.elapsedMs / 1000).toFixed(1)}s`,
        3600
      );
    } else {
      showToast(`Streamed ${boxFeet.toLocaleString()} ft USGS 3DEP 1m tile in ${(tilePayload.stats.elapsedMs / 1000).toFixed(1)}s`);
    }
  } catch (err) {
    usgsStatusMsg.textContent = err.message || String(err);
  } finally {
    btnUsgsLoad.disabled = false;
  }
});

function setViewMode(nextMode, syncCameraFrom2d = false) {
  if (nextMode === viewMode) return;
  const leaving2d = viewMode === "2d" && nextMode === "3d";
  let center2d = null;
  if (leaving2d && syncCameraFrom2d && hillshade.hasMosaic()) {
    center2d = hillshade.getViewportCenterLocal(!sidebar.classList.contains("hidden"));
  }

  viewMode = nextMode;
  const is2d = viewMode === "2d";
  camera.enabled = !is2d;
  tab3d.classList.toggle("active", !is2d);
  tab2d.classList.toggle("active", is2d);
  controls3d.classList.toggle("hidden", is2d);
  controls2d.classList.toggle("hidden", !is2d);
  overlay2d.classList.toggle("hidden", !is2d);

  if (is2d && (demDirty || (!hillshade.hasMosaic() && renderer.tiles.length > 0))) {
    syncDemMosaic(!hasFitted2d);
  }
  if (leaving2d && center2d) {
    const dist = Math.max(120, Math.min(1800, center2d.visibleSpan * 0.95));
    camera.flyToPoint(center2d.lx, center2d.ly, center2d.localZ, dist, renderer.settings.zScale);
  }
  updateMeasureUI();
  updateLegend();
  updateModeUI(camera.mode);
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 ** 3)).toFixed(2) + " GB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function formatPts(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(n);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Keep hero & sidebar import mode and TIN resolution selectors synchronized
heroImportMode.addEventListener("change", () => {
  sidebarImportMode.value = heroImportMode.value;
});
sidebarImportMode.addEventListener("change", () => {
  heroImportMode.value = sidebarImportMode.value;
});
heroDemRes.addEventListener("change", () => {
  sidebarDemRes.value = heroDemRes.value;
});
sidebarDemRes.addEventListener("change", () => {
  heroDemRes.value = sidebarDemRes.value;
});

// ---- Queue & Worker Management ----
function enqueueSources(sources) {
  const valid = sources.filter((s) => /\.(las|laz)$/i.test(s.name));
  if (valid.length === 0) {
    alert("Please drop or select .las or .laz LiDAR files (or .geojson waypoints).");
    return;
  }
  // If switching from a streamed USGS tile back to local .las files, reset scene cleanly
  if (renderer.tiles.some((t) => t.stats && t.stats.fromUsgs)) {
    renderer.clearAllTiles();
    renderer.waypoints = [];
    refreshWaypointList();
    clearMeasurements();
    worldOrigin = null;
    crsProjector = null;
    demDirty = true;
    hasFitted2d = false;
  }
  for (const src of valid) {
    loadQueue.push(src);
  }
  processNextInQueue();
}

async function processNextInQueue() {
  if (isProcessingQueue || loadQueue.length === 0) return;
  isProcessingQueue = true;

  const src = loadQueue.shift();
  const id = nextTileId++;
  const demResMode = sidebarDemRes.value;
  const cacheKey = makeDemCacheKey(src.name, src.size, demResMode);

  setProgressVisibility(true);
  updateProgressUI({ name: src.name, pct: 0, status: "Checking TIN cache…" });

  pendingCacheEntry = await getCachedDem(cacheKey);
  const skipDemBuild = Boolean(pendingCacheEntry && pendingCacheEntry.buffer);
  activeJobMeta = { cacheKey, name: src.name, size: src.size, demResMode, fromCache: skipDemBuild };
  updateProgressUI({ status: skipDemBuild ? "TIN cache hit! Streaming LAS…" : "Reading LAS header…" });

  worker.postMessage({
    type: "loadTile",
    id,
    source: src,
    worldOrigin,
    importMode: sidebarImportMode.value,
    demResMode,
    skipDemBuild,
    isMobile: isMobileUi,
  });
}

worker.onmessage = (e) => {
  const msg = e.data;
  if (pendingEptJob && msg.id === pendingEptJob.id) {
    if (msg.type === "progress") {
      const pct = Math.round(msg.fraction * 100);
      updateProgressUI({ pct, status: msg.status || "" });
      if (pendingEptJob.onStatus) pendingEptJob.onStatus(msg.status || "");
      return;
    }
    if (msg.type === "error") {
      const job = pendingEptJob;
      pendingEptJob = null;
      job.reject(new Error(msg.error || "EPT stream failed"));
      return;
    }
    if (msg.type === "tileReady") {
      const job = pendingEptJob;
      pendingEptJob = null;
      job.resolve(msg);
      return;
    }
  }

  if (msg.type === "progress") {
    const pct = Math.round(msg.fraction * 100);
    updateProgressUI({ pct, status: msg.status || "" });
    return;
  }

  if (msg.type === "error") {
    isProcessingQueue = false;
    setProgressVisibility(false);
    alert(`Failed to load tile: ${msg.error}`);
    processNextInQueue();
    return;
  }

  if (msg.type === "tileReady") {
    const wasEmpty = renderer.tiles.length === 0;
    if (!worldOrigin) {
      worldOrigin = msg.origin;
    }
    if (!crsProjector && msg.header.crsWkt) {
      crsProjector = createCrsProjector(msg.header.crsWkt);
    }
    if (msg.header.units && msg.header.units !== "units") {
      sceneUnits = msg.header.units;
    }
    if (msg.header.crsName) {
      crsLabel.textContent = msg.header.crsName;
      crsLabel.title = msg.header.crsName;
    } else if (wasEmpty) {
      crsLabel.textContent = `LAS ${msg.header.version} (Fmt ${msg.header.pdrf})`;
    }

    // Re-attach cached TIN DEM (shifted cleanly to current worldOrigin!) or save newly built DEM to cache
    if (pendingCacheEntry && pendingCacheEntry.buffer) {
      const ce = pendingCacheEntry;
      const cloned = ce.buffer.slice(0);
      const dz = (ce.demOriginZ ?? 0) - worldOrigin.z;
      if (Math.abs(dz) > 1e-6) {
        const arr = new Float32Array(cloned);
        for (let i = 0; i < arr.length; i++) arr[i] += dz;
      }
      const wb = ce.worldBounds;
      msg.dem = {
        width: ce.width,
        height: ce.height,
        cellSizeX: ce.cellSizeX,
        cellSizeY: ce.cellSizeY,
        bounds: {
          minX: wb.minX - worldOrigin.x,
          maxX: wb.maxX - worldOrigin.x,
          minY: wb.minY - worldOrigin.y,
          maxY: wb.maxY - worldOrigin.y,
        },
        buffer: cloned,
      };
      if (typeof ce.zP2 === "number") msg.stats.zP2 = ce.zP2 + dz;
      if (typeof ce.zP98 === "number") msg.stats.zP98 = ce.zP98 + dz;
      msg.stats.fromCache = true;
    } else if (msg.dem && msg.dem.buffer && activeJobMeta) {
      const toCache = {
        key: activeJobMeta.cacheKey,
        name: activeJobMeta.name,
        size: activeJobMeta.size,
        demResMode: activeJobMeta.demResMode,
        width: msg.dem.width,
        height: msg.dem.height,
        cellSizeX: msg.dem.cellSizeX,
        cellSizeY: msg.dem.cellSizeY,
        worldBounds: msg.header.worldBounds,
        demOriginZ: worldOrigin.z,
        zP2: msg.stats.zP2,
        zP98: msg.stats.zP98,
        buffer: msg.dem.buffer.slice(0),
      };
      putCachedDem(toCache).then(refreshCacheStatus);
    }
    pendingCacheEntry = null;
    activeJobMeta = null;

    renderer.addTile(msg);
    demDirty = true;
    emptyState.classList.add("hidden");
    refreshTileList();
    updateLegend();

    if (wasEmpty) {
      camera.fitBounds(renderer.getSceneBounds(), "iso", renderer.settings.zScale);
      if (isMobileUi && viewMode !== "2d") {
        setViewMode("2d", false);
      }
    }
    if (viewMode === "2d") {
      syncDemMosaic(wasEmpty);
    }
    if (isMobileUi) {
      setMobileSheetOpen(false);
    }
    syncAdaptiveChrome();
    if (pendingGeoJsonFeatures) {
      applyGeoJsonFeaturesToScene(pendingGeoJsonFeatures);
    }

    isProcessingQueue = false;
    if (loadQueue.length === 0) {
      setProgressVisibility(false);
    } else {
      processNextInQueue();
    }
  }
};

function refreshTileList() {
  const tiles = renderer.tiles;
  tileCountEl.textContent = String(tiles.length);
  btnClearTiles.classList.toggle("hidden", tiles.length === 0);

  if (tiles.length === 0) {
    tileListEl.innerHTML = `<div class="tile-empty">No tiles loaded yet</div>`;
    emptyState.classList.remove("hidden");
    legend.classList.add("hidden");
    worldOrigin = null;
    crsProjector = null;
    crsLabel.textContent = "Drop .las tiles to begin";
    syncAdaptiveChrome();
    return;
  }

  tileListEl.innerHTML = "";
  for (const t of tiles) {
    const item = document.createElement("div");
    item.className = "tile-item";

    const autoTag = t.stats.fromUsgsEpt
      ? `<span class="tile-pill">⚡ EPT ${escapeHtml(t.stats.eptQl || "LiDAR")} (${formatPts(t.stats.groundCount)} pts)</span>`
      : t.stats.fromUsgs
        ? `<span class="tile-pill">🌎 USGS 3DEP 1m</span>`
        : t.stats.autoClassified
          ? `<span class="tile-pill">Auto-filtered</span>`
          : `<span class="tile-pill">Bare Earth: ${formatPts(t.stats.groundCount)}</span>`;
    const cacheTag = t.stats.fromCache ? `<span class="tile-pill">⚡ Cached TIN</span>` : "";
    const noiseTag =
      t.stats.noiseCount > 0 ? `<span>-${t.stats.noiseCount} noise</span>` : "";
    const timeTag = `<span>${(t.stats.elapsedMs / 1000).toFixed(1)}s</span>`;

    const safeName = escapeHtml(t.name);
    item.innerHTML = `
      <div class="tile-item-top">
        <span class="tile-name" title="${safeName}">${safeName}</span>
        <div class="tile-actions">
          <button class="tile-act-btn vis" title="Toggle visibility">${t.visible ? "👁" : "⊘"}</button>
          <button class="tile-act-btn fly" title="Fly to tile">⌖</button>
          <button class="tile-act-btn del" title="Remove tile">✕</button>
        </div>
      </div>
      <div class="tile-meta">
        ${autoTag}
        ${cacheTag}
        ${noiseTag}
        ${timeTag}
      </div>
    `;

    item.querySelector(".vis").addEventListener("click", () => {
      t.visible = !t.visible;
      renderer.recomputeGlobalRanges();
      demDirty = true;
      if (viewMode === "2d") syncDemMosaic(false);
      refreshTileList();
      updateLegend();
    });

    item.querySelector(".fly").addEventListener("click", () => {
      if (viewMode === "2d") {
        setViewMode("3d");
      }
      camera.fitBounds(t.header.localBounds, "iso", renderer.settings.zScale);
      if (isMobileUi) setMobileSheetOpen(false);
    });

    item.querySelector(".del").addEventListener("click", () => {
      renderer.removeTile(t.id);
      demDirty = true;
      if (viewMode === "2d") syncDemMosaic(true);
      refreshTileList();
      updateLegend();
    });

    tileListEl.appendChild(item);
  }
}

function updateLegend() {
  if (renderer.tiles.length === 0 || !worldOrigin) {
    legend.classList.add("hidden");
    return;
  }
  if (viewMode === "2d") {
    if (hillshade.settings.mode === 5 && hillshade.hasMosaic()) {
      legend.classList.remove("hidden");
      legendBar.className = "legend-bar ramp-terrain";
      legendMin.textContent = (worldOrigin.z + hillshade.minZ).toFixed(1);
      legendMax.textContent = (worldOrigin.z + hillshade.maxZ).toFixed(1);
      legendUnit.textContent = `Elev (${sceneUnits})`;
    } else {
      legend.classList.add("hidden");
    }
    return;
  }
  const mode = renderer.settings.colorMode;
  if (mode === 7) {
    legend.classList.add("hidden");
    return;
  }
  legend.classList.remove("hidden");
  legendBar.className = "legend-bar";

  if (mode === 6) {
    legendBar.classList.add("ramp-gray");
    legendMin.textContent = Math.round(renderer.settings.intMin);
    legendMax.textContent = Math.round(renderer.settings.intMax);
    legendUnit.textContent = "Intensity";
  } else {
    if (mode === 0 || mode === 5) legendBar.classList.add("ramp-earth");
    else if (mode === 1) legendBar.classList.add("ramp-silver");
    else if (mode === 2) legendBar.classList.add("ramp-relief");
    else if (mode === 3) legendBar.classList.add("ramp-cividis");
    else legendBar.classList.add("ramp-turbo");

    const zLo = worldOrigin.z + renderer.settings.minZ;
    const zHi = worldOrigin.z + renderer.settings.maxZ;
    legendMin.textContent = zLo.toFixed(1);
    legendMax.textContent = zHi.toFixed(1);
    legendUnit.textContent = `Elev (${sceneUnits})`;
  }
}

// ---- Drag-and-Drop + File Picker ----
function bindDropTarget(el) {
  el.addEventListener("click", () => fileInput.click());
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });
  el.addEventListener("dragover", (e) => {
    e.preventDefault();
    el.classList.add("drag-over");
  });
  el.addEventListener("dragleave", () => el.classList.remove("drag-over"));
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth = 0;
    el.classList.remove("drag-over");
    windowDropOverlay.classList.add("hidden");
    handleFileList(e.dataTransfer.files);
  });
}

bindDropTarget(heroDropzone);
bindDropTarget(sidebarDropzone);

fileInput.addEventListener("change", () => {
  if (fileInput.files && fileInput.files.length > 0) {
    handleFileList(fileInput.files);
    fileInput.value = "";
  }
});

function estimateLocalZAt(lx, ly) {
  if (hillshade.hasMosaic()) {
    const hz = hillshade.sampleElevationLocal(lx, ly);
    if (hz !== null && Number.isFinite(hz)) return hz;
  }
  for (const t of renderer.tiles) {
    if (!t.dem || !t.dem.buffer) continue;
    const d = t.dem;
    const b = d.bounds;
    if (lx >= b.minX && lx <= b.maxX && ly >= b.minY && ly <= b.maxY) {
      const spanX = Math.max(b.maxX - b.minX, 1e-6);
      const spanY = Math.max(b.maxY - b.minY, 1e-6);
      const col = Math.max(0, Math.min(d.width - 1, Math.round(((lx - b.minX) / spanX) * (d.width - 1))));
      const row = Math.max(0, Math.min(d.height - 1, Math.round(((ly - b.minY) / spanY) * (d.height - 1))));
      const arr = d._f32 || (d._f32 = new Float32Array(d.buffer));
      const z = arr[row * d.width + col];
      if (Number.isFinite(z) && z > -9e5) return z;
    }
  }
  const b = renderer.getSceneBounds();
  return b ? (b.minZ + b.maxZ) * 0.5 : 0;
}

function extractGeoJsonLatLon(geom) {
  if (!geom || !geom.type) return null;
  if (geom.type === "Point" && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    return { lon: Number(geom.coordinates[0]), lat: Number(geom.coordinates[1]) };
  }
  const pts = [];
  const collect = (arr) => {
    if (!Array.isArray(arr)) return;
    if (typeof arr[0] === "number" && typeof arr[1] === "number") {
      pts.push(arr);
    } else {
      for (const item of arr) collect(item);
    }
  };
  collect(geom.coordinates);
  if (pts.length === 0) return null;
  let sumLon = 0;
  let sumLat = 0;
  for (const p of pts) {
    sumLon += Number(p[0]);
    sumLat += Number(p[1]);
  }
  return { lon: sumLon / pts.length, lat: sumLat / pts.length };
}

function applyGeoJsonFeaturesToScene(features) {
  if (!worldOrigin || !crsProjector || typeof crsProjector.fromLatLon !== "function") {
    return 0;
  }
  const b = renderer.getSceneBounds();
  if (!b) return 0;
  const padX = Math.max(500, (b.maxX - b.minX) * 0.35);
  const padY = Math.max(500, (b.maxY - b.minY) * 0.35);
  const hintX = worldOrigin.x + (b.minX + b.maxX) * 0.5;
  const hintY = worldOrigin.y + (b.minY + b.maxY) * 0.5;

  let added = 0;
  for (const feat of features) {
    const pt = extractGeoJsonLatLon(feat && feat.geometry);
    if (!pt || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lon)) continue;
    const proj = crsProjector.fromLatLon(pt.lat, pt.lon, hintX, hintY);
    if (!proj || !Number.isFinite(proj.x) || !Number.isFinite(proj.y)) continue;
    const lx = proj.x - worldOrigin.x;
    const ly = proj.y - worldOrigin.y;
    if (lx < b.minX - padX || lx > b.maxX + padX || ly < b.minY - padY || ly > b.maxY + padY) {
      continue;
    }
    const props = (feat && feat.properties) || {};
    const name = props.name || props.oai_id || props.title || `Feature ${renderer.waypoints.length + 1}`;
    const already = renderer.waypoints.some(
      (w) => w.name === name && Math.hypot(w.lx - lx, w.ly - ly) < 2
    );
    if (already) continue;
    const localZ = estimateLocalZAt(lx, ly);
    renderer.waypoints.push({
      id: nextWpId++,
      name: String(name).slice(0, 120),
      lx,
      ly,
      localZ,
      x: proj.x,
      y: proj.y,
      z: worldOrigin.z + localZ,
      lat: pt.lat,
      lon: pt.lon,
    });
    added++;
  }
  if (added > 0) {
    refreshWaypointList();
    showToast(`Plotted ${added} local GeoJSON feature${added === 1 ? "" : "s"} in scene`, 2600);
  }
  return added;
}

async function handleGeoJsonFile(file) {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const features =
      parsed && parsed.type === "FeatureCollection" && Array.isArray(parsed.features)
        ? parsed.features
        : parsed && parsed.type === "Feature"
          ? [parsed]
          : [];
    if (features.length === 0) {
      showToast("GeoJSON contained no valid features", 2500);
      return;
    }
    pendingGeoJsonFeatures = features;
    if (renderer.tiles.length > 0 && crsProjector) {
      const added = applyGeoJsonFeaturesToScene(features);
      if (added === 0) {
        showToast(`Loaded ${features.length} GeoJSON features (none inside current tile bounds)`, 3000);
      }
    } else {
      showToast(`Queued ${features.length} GeoJSON features — drop a .las tile or stream USGS to plot`, 3000);
    }
  } catch (err) {
    alert(`Failed to parse GeoJSON: ${err.message || err}`);
  }
}

function handleFileList(fileList) {
  const sources = [];
  const geoFiles = [];
  for (const f of fileList) {
    if (/\.(geojson|json)$/i.test(f.name)) {
      geoFiles.push(f);
    } else {
      sources.push({ name: f.name, size: f.size, file: f });
    }
  }
  for (const gf of geoFiles) {
    handleGeoJsonFile(gf);
  }
  if (sources.length > 0) {
    closeUsgsModal();
    if (isMobileUi) setMobileSheetOpen(false);
    enqueueSources(sources);
  }
}

// Whole-window drag & drop support
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) {
    dragDepth++;
    windowDropOverlay.classList.remove("hidden");
  }
});
window.addEventListener("dragover", (e) => {
  if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) {
    e.preventDefault();
  }
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) windowDropOverlay.classList.add("hidden");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  windowDropOverlay.classList.add("hidden");
  if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
    handleFileList(e.dataTransfer.files);
  }
});

// ---- Discover local .las files when running on localhost server.py ----
async function fetchLocalFiles() {
  const isLocalHost =
    window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
  if (!isLocalHost) return;
  try {
    const resp = await fetch("./api/local-files");
    if (!resp.ok) return;
    const data = await resp.json();
    const files = data.files || [];
    if (files.length === 0) return;

    heroLocalFiles.classList.remove("hidden");
    sidebarLocalWrap.classList.remove("hidden");

    const buildChips = (container) => {
      container.innerHTML = "";
      for (const f of files) {
        const chip = document.createElement("button");
        chip.className = "local-chip";
        chip.type = "button";
        const nameSpan = document.createElement("span");
        nameSpan.textContent = f.name;
        const sizeSpan = document.createElement("span");
        sizeSpan.className = "chip-size";
        sizeSpan.textContent = formatSize(f.size);
        chip.appendChild(nameSpan);
        chip.appendChild(sizeSpan);
        chip.addEventListener("click", () => {
          enqueueSources([{ name: f.name, size: f.size, url: f.url }]);
        });
        container.appendChild(chip);
      }
    };
    buildChips(heroLocalChips);
    buildChips(sidebarLocalChips);
  } catch {
    // Ignore when running offline or hosted statically
  }
}
fetchLocalFiles();

// ---- Control Bindings ----
sidebarCloseBtn.addEventListener("click", () => {
  if (isMobileUi) {
    setMobileSheetOpen(false);
    return;
  }
  sidebar.classList.add("hidden");
  sidebarOpenBtn.classList.remove("hidden");
  if (!profilePanel.classList.contains("hidden")) profileChart.draw();
});
sidebarOpenBtn.addEventListener("click", () => {
  sidebar.classList.remove("hidden");
  sidebarOpenBtn.classList.add("hidden");
  if (!profilePanel.classList.contains("hidden")) profileChart.draw();
});
if (sheetBackdrop) {
  sheetBackdrop.addEventListener("click", () => setMobileSheetOpen(false));
}
if (sheetGrabBar) {
  sheetGrabBar.addEventListener("click", () => setMobileSheetOpen(false));
}
function switchUiModeManual(nextMode) {
  try {
    localStorage.setItem(UI_MODE_STORAGE_KEY, nextMode);
  } catch {
    // Ignore storage errors
  }
  applyUiMode(nextMode);
  showToast(`Switched to ${nextMode === "mobile" ? "Mobile" : "Desktop"} UI`);
}

if (btnUiModeToggle) {
  btnUiModeToggle.addEventListener("click", () => {
    switchUiModeManual(isMobileUi ? "desktop" : "mobile");
  });
}
if (btnUsgsDesktopMode) {
  btnUsgsDesktopMode.addEventListener("click", () => {
    switchUiModeManual("desktop");
    if (renderer.tiles.length === 0) closeUsgsModal();
  });
}
if (btnHeroDesktopMode) {
  btnHeroDesktopMode.addEventListener("click", () => switchUiModeManual("desktop"));
}

// Top-right Close Scene & Share Spot (Desktop + Mobile)
if (btnCloseScene) btnCloseScene.addEventListener("click", () => closeScene());
if (btnShareSpot) btnShareSpot.addEventListener("click", shareCurrentSpot);
if (mBtnClose) mBtnClose.addEventListener("click", () => closeScene());
if (mBtnShare) mBtnShare.addEventListener("click", shareCurrentSpot);

// Mobile Top Bar & Bottom Thumb Toolbar bindings
if (mTab2d) mTab2d.addEventListener("click", () => setViewMode("2d"));
if (mTab3d) mTab3d.addEventListener("click", () => setViewMode("3d", true));
if (mNavOrbit) {
  mNavOrbit.addEventListener("click", () => {
    camera.setMode("orbit");
    showToast("Orbit: 1-finger spin · 2-finger pan/zoom", 1900);
  });
}
if (mNavFly) {
  mNavFly.addEventListener("click", () => {
    camera.setMode("fly");
    showToast("Fly: Left thumb move · Right drag steer", 1900);
  });
}
if (mBtnMap) {
  mBtnMap.addEventListener("click", () => {
    setMobileSheetOpen(false);
    openUsgsModal();
  });
}
if (mBtnQuick) {
  mBtnQuick.addEventListener("click", () => {
    if (viewMode === "2d") {
      blinkHillshadeStyle();
    } else {
      camera.fitBounds(renderer.getSceneBounds(), "iso", renderer.settings.zScale);
      showToast("View reset");
    }
  });
}
if (mBtnMeasure) {
  mBtnMeasure.addEventListener("click", () => {
    setMobileSheetOpen(false);
    setMeasureMode(!measureMode);
  });
}
if (mBtnPin) {
  mBtnPin.addEventListener("click", () => {
    setMobileSheetOpen(false);
    setPinMode(!pinMode);
  });
}
if (mBtnControls) {
  mBtnControls.addEventListener("click", () => setMobileSheetOpen(!mobileSheetOpen));
}
if (mToolBannerDone) {
  mToolBannerDone.addEventListener("click", () => {
    setMeasureMode(false);
    setPinMode(false);
  });
}

// Mobile 3D Fly Virtual Thumb Pad & Altitude Buttons
let flyStickPointerId = null;
let flyStickFwd = 0;
let flyStickRight = 0;
let flyAltDir = 0;

function syncVirtualFlight() {
  camera.setVirtualMove(flyStickFwd, flyStickRight, flyAltDir);
}

if (flyStickBase && flyStickKnob) {
  const maxR = 32;
  const updateStick = (clientX, clientY) => {
    const rect = flyStickBase.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    flyStickKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    flyStickRight = dx / maxR;
    flyStickFwd = -dy / maxR;
    syncVirtualFlight();
  };
  const resetStick = () => {
    flyStickPointerId = null;
    flyStickFwd = 0;
    flyStickRight = 0;
    flyStickKnob.style.transform = "translate(0px, 0px)";
    syncVirtualFlight();
  };
  flyStickBase.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    flyStickPointerId = e.pointerId;
    flyStickBase.setPointerCapture(e.pointerId);
    updateStick(e.clientX, e.clientY);
  });
  flyStickBase.addEventListener("pointermove", (e) => {
    if (e.pointerId !== flyStickPointerId) return;
    e.preventDefault();
    updateStick(e.clientX, e.clientY);
  });
  flyStickBase.addEventListener("pointerup", (e) => {
    if (e.pointerId === flyStickPointerId) resetStick();
  });
  flyStickBase.addEventListener("pointercancel", (e) => {
    if (e.pointerId === flyStickPointerId) resetStick();
  });
}

const bindHoldAlt = (btn, dir) => {
  if (!btn) return;
  const start = (e) => {
    e.preventDefault();
    flyAltDir = dir;
    syncVirtualFlight();
  };
  const stop = () => {
    if (flyAltDir === dir) {
      flyAltDir = 0;
      syncVirtualFlight();
    }
  };
  btn.addEventListener("pointerdown", start);
  btn.addEventListener("pointerup", stop);
  btn.addEventListener("pointercancel", stop);
  btn.addEventListener("pointerleave", stop);
};
bindHoldAlt(btnFlyUp, 1);
bindHoldAlt(btnFlyDown, -1);

chkGround.addEventListener("change", () => {
  renderer.settings.showGround = chkGround.checked;
});
chkCanopy.addEventListener("change", () => {
  renderer.settings.showCanopy = chkCanopy.checked;
  renderer.recomputeGlobalRanges();
  updateLegend();
});
chkBounds.addEventListener("change", () => {
  renderer.settings.showTileBounds = chkBounds.checked;
});

selSurface.addEventListener("change", () => {
  renderer.settings.surfaceMode = selSurface.value;
});

selColor.addEventListener("change", () => {
  renderer.settings.colorMode = parseInt(selColor.value, 10);
  updateLegend();
});

rngBrightness.addEventListener("input", () => {
  const v = parseFloat(rngBrightness.value);
  renderer.settings.brightness = v;
  valBrightness.textContent = `${Math.round(v * 100)}%`;
});

rngSun.addEventListener("input", () => {
  const v = parseFloat(rngSun.value);
  renderer.settings.sunStrength = v;
  valSun.textContent = `${Math.round(v * 100)}%`;
});

rngSunAz3d.addEventListener("input", () => {
  const az = parseFloat(rngSunAz3d.value);
  renderer.settings.sunAzDeg = az;
  hillshade.settings.azimuthDeg = az;
  valSunAz3d.textContent = `${Math.round(az)}°`;
  updateSunDialVisual();
});

rngSunAlt3d.addEventListener("input", () => {
  const alt = parseFloat(rngSunAlt3d.value);
  renderer.settings.sunAltDeg = alt;
  hillshade.settings.altitudeDeg = alt;
  valSunAlt3d.textContent = `${Math.round(alt)}°`;
  updateSunDialVisual();
});

chkEdl.addEventListener("change", () => {
  renderer.settings.edlEnabled = chkEdl.checked;
});
rngEdl.addEventListener("input", () => {
  const v = parseFloat(rngEdl.value);
  renderer.settings.edlStrength = v;
  valEdl.textContent = v.toFixed(2);
});
rngPtSize.addEventListener("input", () => {
  const v = parseFloat(rngPtSize.value);
  renderer.settings.pointSize = v;
  valPtSize.textContent = v.toFixed(1);
});
rngZScale.addEventListener("input", () => {
  const v = parseFloat(rngZScale.value);
  renderer.settings.zScale = v;
  valZScale.textContent = `${v.toFixed(1)}×`;
});
rngBudget.addEventListener("input", () => {
  const m = parseFloat(rngBudget.value);
  renderer.settings.pointBudget = Math.round(m * 1e6);
  valBudget.textContent = `${m.toFixed(1)}M`;
});

btnModeFly.addEventListener("click", () => camera.setMode("fly"));
btnModeOrbit.addEventListener("click", () => camera.setMode("orbit"));
rngSpeed.addEventListener("input", () => {
  const v = parseInt(rngSpeed.value, 10);
  camera.flySpeed = v;
  valSpeed.textContent = String(v);
});

btnViewIso.addEventListener("click", () => {
  camera.fitBounds(renderer.getSceneBounds(), "iso", renderer.settings.zScale);
  if (isMobileUi) setMobileSheetOpen(false);
});
btnViewTop.addEventListener("click", () => {
  camera.fitBounds(renderer.getSceneBounds(), "top", renderer.settings.zScale);
  if (isMobileUi) setMobileSheetOpen(false);
});
btnViewLow.addEventListener("click", () => {
  camera.fitBounds(renderer.getSceneBounds(), "low", renderer.settings.zScale);
  if (isMobileUi) setMobileSheetOpen(false);
});
btnViewFit.addEventListener("click", () => {
  camera.fitBounds(renderer.getSceneBounds(), "iso", renderer.settings.zScale);
  if (isMobileUi) setMobileSheetOpen(false);
});

btnClearTiles.addEventListener("click", () => {
  closeScene({ reopenMobilePicker: false });
});

// ---- 2D Hillshade / Slope Studio Controls & Pan/Zoom ----
tab3d.addEventListener("click", () => setViewMode("3d", true));
tab2d.addEventListener("click", () => setViewMode("2d"));

const HS_MODE_LABELS = [
  "Classic Hillshade",
  "Multi-Directional Hillshade",
  "Inverted Slope (Earthworks)",
  "Hillshade + Slope Blend",
  "Local Relief Model (LRM)",
  "Shaded Elevation",
  "Red Relief Image Map (RRIM)",
];

function blinkHillshadeStyle() {
  if (viewMode !== "2d") return;
  const cur = hillshade.settings.mode;
  const next = hsPrevMode === cur ? (cur === 0 ? 2 : 0) : hsPrevMode;
  hsPrevMode = cur;
  hillshade.settings.mode = next;
  selHsMode.value = String(next);
  rowHsLrm.classList.toggle("hidden", next !== 4 && next !== 6);
  updateLegend();
  showToast(`2D Style: ${HS_MODE_LABELS[next] || "Hillshade"}`);
}

btnBlink2d.addEventListener("click", blinkHillshadeStyle);
btnFlyHere.addEventListener("click", () => {
  setViewMode("3d", true);
  if (isMobileUi) setMobileSheetOpen(false);
});

function updateSunDialVisual() {
  const az = hillshade.settings.azimuthDeg;
  const alt = hillshade.settings.altitudeDeg;
  renderer.settings.sunAzDeg = az;
  renderer.settings.sunAltDeg = alt;
  if (rngSunAz3d) rngSunAz3d.value = String(Math.round(az));
  if (valSunAz3d) valSunAz3d.textContent = `${Math.round(az)}°`;
  if (rngSunAlt3d) rngSunAlt3d.value = String(Math.max(8, Math.min(80, Math.round(alt))));
  if (valSunAlt3d) valSunAlt3d.textContent = `${Math.round(alt)}°`;
  const rad = (az * Math.PI) / 180;
  // Altitude 90° -> center (r=0), Altitude 5° -> outer ring (r=48)
  const r = ((90 - alt) / 85) * 48;
  const cx = 60 + Math.sin(rad) * r;
  const cy = 60 - Math.cos(rad) * r;
  sunDot.setAttribute("cx", cx.toFixed(1));
  sunDot.setAttribute("cy", cy.toFixed(1));
  sunRay.setAttribute("x2", cx.toFixed(1));
  sunRay.setAttribute("y2", cy.toFixed(1));
  valHsAz.textContent = `${Math.round(az)}°`;
  valHsAz2.textContent = `${Math.round(az)}°`;
  valHsAlt.textContent = `${Math.round(alt)}°`;
  valHsAlt2.textContent = `${Math.round(alt)}°`;
  rngHsAz.value = String(Math.round(az));
  rngHsAlt.value = String(Math.round(alt));
}
updateSunDialVisual();

let dialDragging = false;
function updateSunFromPointer(clientX, clientY) {
  const rect = sunDial.getBoundingClientRect();
  const dx = ((clientX - rect.left) / rect.width) * 120 - 60;
  const dy = ((clientY - rect.top) / rect.height) * 120 - 60;
  let az = (Math.atan2(dx, -dy) * 180) / Math.PI;
  if (az < 0) az += 360;
  const dist = Math.min(48, Math.hypot(dx, dy));
  const alt = Math.max(5, Math.min(85, Math.round(90 - (dist / 48) * 85)));
  hillshade.settings.azimuthDeg = Math.round(az);
  hillshade.settings.altitudeDeg = alt;
  updateSunDialVisual();
}

sunDial.addEventListener("pointerdown", (e) => {
  dialDragging = true;
  sunDial.setPointerCapture(e.pointerId);
  updateSunFromPointer(e.clientX, e.clientY);
});
sunDial.addEventListener("pointermove", (e) => {
  if (!dialDragging) return;
  updateSunFromPointer(e.clientX, e.clientY);
});
sunDial.addEventListener("pointerup", () => {
  dialDragging = false;
});

rngHsAz.addEventListener("input", () => {
  hillshade.settings.azimuthDeg = parseFloat(rngHsAz.value);
  updateSunDialVisual();
});
rngHsAlt.addEventListener("input", () => {
  hillshade.settings.altitudeDeg = parseFloat(rngHsAlt.value);
  updateSunDialVisual();
});
btnHsSunReset.addEventListener("click", () => {
  hillshade.settings.azimuthDeg = 315;
  hillshade.settings.altitudeDeg = 35;
  updateSunDialVisual();
});

selHsMode.addEventListener("change", () => {
  const prev = hillshade.settings.mode;
  const m = parseInt(selHsMode.value, 10);
  if (m !== prev) hsPrevMode = prev;
  hillshade.settings.mode = m;
  rowHsLrm.classList.toggle("hidden", m !== 4 && m !== 6);
  updateLegend();
});
rngHsZ.addEventListener("input", () => {
  const v = parseFloat(rngHsZ.value);
  hillshade.settings.zFactor = v;
  valHsZ.textContent = `${v.toFixed(1)}×`;
});
rngHsContrast.addEventListener("input", () => {
  const v = parseFloat(rngHsContrast.value);
  hillshade.settings.contrast = v;
  valHsContrast.textContent = v.toFixed(2);
});
rngHsSmooth.addEventListener("input", () => {
  const v = parseFloat(rngHsSmooth.value);
  hillshade.settings.smooth = v;
  valHsSmooth.textContent = `${Math.round(v * 100)}%`;
});
rngHsLrm.addEventListener("input", () => {
  const v = parseInt(rngHsLrm.value, 10);
  hillshade.settings.lrmRadius = v;
  valHsLrm.textContent = `${v} px`;
});
chkHsContours.addEventListener("change", () => {
  hillshade.settings.contours = chkHsContours.checked;
  rowHsCint.classList.toggle("hidden", !chkHsContours.checked);
});
selHsCint.addEventListener("change", () => {
  hillshade.settings.contourInterval = parseFloat(selHsCint.value);
});
btnHsFit.addEventListener("click", () => {
  hillshade.fitView(!sidebar.classList.contains("hidden"));
});
btnHs1to1.addEventListener("click", () => {
  if (!hillshade.hasMosaic()) return;
  hillshade.zoom = 1.0;
});

function exportBaseName() {
  const modeNames = ["hillshade", "multidir_hillshade", "slope", "hillshade_slope", "lrm", "shaded_elev", "rrim"];
  const suffix = modeNames[hillshade.settings.mode] || "hillshade";
  if (renderer.tiles.length === 1) {
    return renderer.tiles[0].name.replace(/\.las$/i, "") + "_" + suffix;
  }
  return `lidar_${renderer.tiles.length}tiles_${suffix}`;
}

btnExportPng.addEventListener("click", () => {
  if (!hillshade.hasMosaic()) {
    alert("Load at least one .las tile first.");
    return;
  }
  hillshade.exportPng(exportBaseName(), worldOrigin ? worldOrigin.z : 0);
});

btnExportPgw.addEventListener("click", () => {
  if (!hillshade.hasMosaic() || !worldOrigin) {
    alert("Load at least one .las tile first.");
    return;
  }
  hillshade.exportWorldFile(exportBaseName(), worldOrigin);
});

// 2D Canvas Pan / Zoom / Hover / Measure / Touch controls
let pan2dActive = false;
let pan2dLastX = 0;
let pan2dLastY = 0;
let pan2dMoved = 0;
const touches2d = new Map();
let pinch2dDist = 0;

canvas.addEventListener("mousedown", (e) => {
  if (viewMode !== "2d") return;
  pan2dActive = true;
  pan2dLastX = e.clientX;
  pan2dLastY = e.clientY;
  pan2dMoved = 0;
});

window.addEventListener("mousemove", (e) => {
  if (viewMode !== "2d") return;
  if (pan2dActive) {
    const dx = e.clientX - pan2dLastX;
    const dy = e.clientY - pan2dLastY;
    pan2dMoved += Math.hypot(dx, dy);
    hillshade.panByCssPixels(dx, dy);
    pan2dLastX = e.clientX;
    pan2dLastY = e.clientY;
  } else {
    lastHover2d = hillshade.sampleAtClientPoint(e.clientX, e.clientY, worldOrigin);
    if (renderer.measurePoints.length === 1 && (measureMode || e.shiftKey) && lastHover2d) {
      previewPoint2d = [lastHover2d.lx, lastHover2d.ly, lastHover2d.localZ];
    } else {
      previewPoint2d = null;
    }
  }
});

window.addEventListener("mouseup", () => {
  pan2dActive = false;
});

canvas.addEventListener(
  "wheel",
  (e) => {
    if (viewMode !== "2d") return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
    hillshade.zoomAtClientPoint(e.clientX, e.clientY, factor);
  },
  { passive: false }
);

canvas.addEventListener(
  "touchstart",
  (e) => {
    if (viewMode !== "2d") return;
    if (touches2d.size === 0) {
      pan2dMoved = 0;
    }
    for (const t of e.changedTouches) {
      touches2d.set(t.identifier, { x: t.clientX, y: t.clientY });
    }
    if (touches2d.size === 2) {
      const pts = Array.from(touches2d.values());
      pinch2dDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  },
  { passive: true }
);

canvas.addEventListener(
  "touchmove",
  (e) => {
    if (viewMode !== "2d") return;
    e.preventDefault();
    if (touches2d.size === 1 && e.changedTouches.length === 1) {
      const t = e.changedTouches[0];
      const prev = touches2d.get(t.identifier);
      if (prev) {
        const dx = t.clientX - prev.x;
        const dy = t.clientY - prev.y;
        pan2dMoved += Math.hypot(dx, dy);
        hillshade.panByCssPixels(dx, dy);
        prev.x = t.clientX;
        prev.y = t.clientY;
      }
    } else if (touches2d.size === 2) {
      for (const t of e.changedTouches) {
        const prev = touches2d.get(t.identifier);
        if (prev) {
          pan2dMoved += Math.hypot(t.clientX - prev.x, t.clientY - prev.y);
          prev.x = t.clientX;
          prev.y = t.clientY;
        }
      }
      const pts = Array.from(touches2d.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (pinch2dDist > 1) {
        const cx = (pts[0].x + pts[1].x) * 0.5;
        const cy = (pts[0].y + pts[1].y) * 0.5;
        hillshade.zoomAtClientPoint(cx, cy, dist / pinch2dDist);
      }
      pinch2dDist = dist;
    }
  },
  { passive: false }
);

const endTouch2d = (e) => {
  for (const t of e.changedTouches) touches2d.delete(t.identifier);
};
canvas.addEventListener("touchend", endTouch2d, { passive: true });
canvas.addEventListener("touchcancel", endTouch2d, { passive: true });

// Right-click or double-click on 2D Hillshade -> "Fly Here in 3D" right above that exact spot!
canvas.addEventListener("contextmenu", (e) => {
  if (viewMode !== "2d" || !hillshade.hasMosaic() || !worldOrigin) return;
  e.preventDefault();
  const hit2d = hillshade.sampleAtClientPoint(e.clientX, e.clientY, worldOrigin);
  if (!hit2d) return;
  setViewMode("3d", false);
  camera.flyToPoint(hit2d.lx, hit2d.ly, hit2d.localZ, 240, renderer.settings.zScale);
  showToast("Flew to 2D spot in 3D (press V to return)");
});

canvas.addEventListener("dblclick", (e) => {
  if (measureMode || pinMode || atlasPickMode || !worldOrigin) return;
  if (viewMode === "2d") {
    if (!hillshade.hasMosaic()) return;
    const hit2d = hillshade.sampleAtClientPoint(e.clientX, e.clientY, worldOrigin);
    if (!hit2d) return;
    setViewMode("3d", false);
    camera.flyToPoint(hit2d.lx, hit2d.ly, hit2d.localZ, 240, renderer.settings.zScale);
    showToast("Flew to 2D spot in 3D");
    return;
  }
  const hit = renderer.pickAt(e.clientX, e.clientY, camera);
  if (!hit) return;
  const dist = Math.max(120, Math.min(camera.orbitDist * 0.65, 550));
  camera.flyToPoint(hit[0], hit[1], hit[2], dist, renderer.settings.zScale);
  showToast("Focused on terrain spot", 1400);
});

// Touch double-tap focus (2D -> Jump to 3D spot; 3D -> Focus & zoom onto tapped terrain feature)
let lastTapTime = 0;
let lastTapX = 0;
let lastTapY = 0;
canvas.addEventListener(
  "touchend",
  (e) => {
    if (e.touches.length !== 0 || e.changedTouches.length !== 1) return;
    if (measureMode || pinMode || atlasPickMode || !worldOrigin) return;
    const moved = viewMode === "2d" ? pan2dMoved : camera.dragMoved;
    if (moved > 10) return;
    const t = e.changedTouches[0];
    const now = performance.now();
    const dt = now - lastTapTime;
    const distPx = Math.hypot(t.clientX - lastTapX, t.clientY - lastTapY);
    if (dt > 40 && dt < 320 && distPx < 32) {
      lastTapTime = 0;
      if (viewMode === "2d") {
        if (!hillshade.hasMosaic()) return;
        const hit2d = hillshade.sampleAtClientPoint(t.clientX, t.clientY, worldOrigin);
        if (!hit2d) return;
        setViewMode("3d", false);
        camera.flyToPoint(hit2d.lx, hit2d.ly, hit2d.localZ, 240, renderer.settings.zScale);
        showToast("Flew to spot in 3D");
      } else {
        const hit = renderer.pickAt(t.clientX, t.clientY, camera);
        if (!hit) return;
        const dist = Math.max(120, Math.min(camera.orbitDist * 0.65, 550));
        camera.flyToPoint(hit[0], hit[1], hit[2], dist, renderer.settings.zScale);
        showToast("Focused on terrain spot", 1400);
      }
    } else {
      lastTapTime = now;
      lastTapX = t.clientX;
      lastTapY = t.clientY;
    }
  },
  { passive: true }
);

// ---- Waypoint Pins & GPS Helpers ----
function addWaypointFromLocal(lx, ly, localZ) {
  if (!worldOrigin) return;
  const wx = lx + worldOrigin.x;
  const wy = ly + worldOrigin.y;
  const wz = localZ + worldOrigin.z;
  const gps = crsProjector ? crsProjector.toLatLon(wx, wy) : null;
  const wp = {
    id: nextWpId++,
    name: `Spot ${renderer.waypoints.length + 1}`,
    lx,
    ly,
    localZ,
    x: wx,
    y: wy,
    z: wz,
    lat: gps ? gps.lat : null,
    lon: gps ? gps.lon : null,
  };
  renderer.waypoints.push(wp);
  refreshWaypointList();
  if (gps) {
    showToast(`Pinned ${wp.name} (${gps.lat.toFixed(5)}, ${gps.lon.toFixed(5)})`);
  } else {
    showToast(`Pinned ${wp.name} (Z: ${wz.toFixed(1)} ${sceneUnits})`);
  }
}

function refreshWaypointList() {
  const wps = renderer.waypoints;
  wpCountEl.textContent = String(wps.length);
  const hasGps = wps.some((w) => w.lat !== null && w.lon !== null);
  if (btnExportGeojson) btnExportGeojson.classList.toggle("hidden", !hasGps);
  btnExportGpx.classList.toggle("hidden", !hasGps);
  btnExportKml.classList.toggle("hidden", !hasGps);
  btnClearWps.classList.toggle("hidden", wps.length === 0);

  if (wps.length === 0) {
    wpListEl.innerHTML = `<div class="tile-empty">Press P (or Alt+Click) to mark spots</div>`;
    return;
  }

  wpListEl.innerHTML = "";
  for (const wp of wps) {
    const item = document.createElement("div");
    item.className = "tile-item";
    const gpsLine =
      wp.lat !== null && wp.lon !== null
        ? `<span>${wp.lat.toFixed(5)}, ${wp.lon.toFixed(5)}</span>`
        : `<span>E:${wp.x.toFixed(0)} N:${wp.y.toFixed(0)}</span>`;

    const safeWpName = escapeHtml(wp.name);
    item.innerHTML = `
      <div class="tile-item-top">
        <span class="tile-name" title="Click to rename">${safeWpName}</span>
        <div class="tile-actions">
          ${IS_LOCAL_HOST && wp.lat !== null ? `<button class="tile-act-btn atlas" title="Send pin + current LiDAR render to Local Atlas">📌</button>` : ""}
          ${wp.lat !== null ? `<button class="tile-act-btn copy" title="Copy GPS Lat, Lon">📋</button>` : ""}
          ${wp.lat !== null ? `<button class="tile-act-btn gmap" title="Open in Google Maps">🌐</button>` : ""}
          <button class="tile-act-btn jump" title="Jump to pin">⌖</button>
          <button class="tile-act-btn del" title="Delete pin">✕</button>
        </div>
      </div>
      <div class="tile-meta">
        ${gpsLine}
        <span>Z: ${wp.z.toFixed(1)} ${sceneUnits}</span>
      </div>
    `;

    item.querySelector(".tile-name").addEventListener("click", () => {
      const nextName = prompt("Rename waypoint:", wp.name);
      if (nextName && nextName.trim()) {
        wp.name = nextName.trim();
        refreshWaypointList();
      }
    });

    const atlasBtn = item.querySelector(".atlas");
    if (atlasBtn) {
      atlasBtn.addEventListener("click", () => {
        sendPointToLocalAtlas({
          lat: wp.lat,
          lon: wp.lon,
          elev: wp.z,
          name: wp.name,
          captureSnapshot: true,
        });
      });
    }

    const copyBtn = item.querySelector(".copy");
    if (copyBtn) copyBtn.addEventListener("click", () => copyGpsText(wp.lat, wp.lon));

    const gmapBtn = item.querySelector(".gmap");
    if (gmapBtn) {
      gmapBtn.addEventListener("click", () => {
        window.open(`https://www.google.com/maps?q=${wp.lat.toFixed(7)},${wp.lon.toFixed(7)}`, "_blank", "noopener");
      });
    }

    item.querySelector(".jump").addEventListener("click", () => {
      if (viewMode === "2d") {
        hillshade.centerOnLocal(wp.lx, wp.ly, 2.2, !sidebar.classList.contains("hidden"));
      } else {
        camera.flyToPoint(wp.lx, wp.ly, wp.localZ, 240, renderer.settings.zScale);
      }
      if (isMobileUi) setMobileSheetOpen(false);
    });

    item.querySelector(".del").addEventListener("click", () => {
      const idx = renderer.waypoints.findIndex((x) => x.id === wp.id);
      if (idx !== -1) renderer.waypoints.splice(idx, 1);
      refreshWaypointList();
    });

    wpListEl.appendChild(item);
  }
}

if (btnExportGeojson) {
  btnExportGeojson.addEventListener("click", () => {
    downloadTextFile("lidar_waypoints.geojson", buildGeoJson(renderer.waypoints, sceneUnits), "application/geo+json");
    showToast(`Exported ${renderer.waypoints.length} waypoints to GeoJSON`);
  });
}

btnExportGpx.addEventListener("click", () => {
  downloadTextFile("lidar_waypoints.gpx", buildGpx(renderer.waypoints, sceneUnits), "application/gpx+xml");
  showToast(`Exported ${renderer.waypoints.length} waypoints to GPX`);
});

btnExportKml.addEventListener("click", () => {
  downloadTextFile("lidar_waypoints.kml", buildKml(renderer.waypoints, sceneUnits), "application/vnd.google-earth.kml+xml");
  showToast(`Exported ${renderer.waypoints.length} waypoints to KML`);
});

btnClearWps.addEventListener("click", () => {
  renderer.waypoints = [];
  refreshWaypointList();
});

function setMeasureMode(on) {
  measureMode = on;
  if (on) {
    setPinMode(false);
    setAtlasPickMode(false);
  }
  btnMeasure.classList.toggle("active", on);
  btnMeasure2d.classList.toggle("active", on);
  canvas.classList.toggle("measure-cursor", measureMode || pinMode || atlasPickMode);
  if (!on) previewPoint2d = null;
  syncAdaptiveChrome();
}

function setPinMode(on) {
  pinMode = on;
  if (on) {
    if (measureMode) {
      measureMode = false;
      btnMeasure.classList.remove("active");
      btnMeasure2d.classList.remove("active");
      previewPoint2d = null;
    }
    setAtlasPickMode(false);
  }
  btnPin3d.classList.toggle("pin-active", on);
  btnPin2d.classList.toggle("pin-active", on);
  canvas.classList.toggle("measure-cursor", measureMode || pinMode || atlasPickMode);
  syncAdaptiveChrome();
}

function setAtlasPickMode(on) {
  if (!IS_LOCAL_HOST) return;
  atlasPickMode = on;
  if (on) {
    if (measureMode) {
      measureMode = false;
      btnMeasure.classList.remove("active");
      btnMeasure2d.classList.remove("active");
      previewPoint2d = null;
    }
    if (pinMode) {
      pinMode = false;
      btnPin3d.classList.remove("pin-active");
      btnPin2d.classList.remove("pin-active");
    }
  }
  if (btnAtlasPick3d) btnAtlasPick3d.classList.toggle("pin-active", on);
  if (btnAtlasPick2d) btnAtlasPick2d.classList.toggle("pin-active", on);
  canvas.classList.toggle("measure-cursor", measureMode || pinMode || atlasPickMode);
  if (on) {
    showToast("Click any earthwork on the LiDAR map to capture GPS + render into your Local Atlas", 2800);
  }
}

function captureCurrentLiDARSnapshot(clientX = null, clientY = null) {
  try {
    // Synchronously render one fresh frame right before reading pixels from WebGL2 canvas
    if (viewMode === "2d") {
      hillshade.render(worldOrigin ? worldOrigin.z : 0);
    } else {
      renderer.render(camera);
    }
    const srcW = canvas.width;
    const srcH = canvas.height;
    if (!srcW || !srcH) return null;

    const outCanvas = document.createElement("canvas");
    const ctx = outCanvas.getContext("2d");

    if (viewMode === "2d" && Number.isFinite(clientX) && Number.isFinite(clientY)) {
      // Crop a crisp square centered right on the clicked earthwork!
      const rect = canvas.getBoundingClientRect();
      const dprX = srcW / Math.max(1, rect.width);
      const dprY = srcH / Math.max(1, rect.height);
      const cx = (clientX - rect.left) * dprX;
      const cy = (clientY - rect.top) * dprY;
      const cropSize = Math.min(srcW, srcH, Math.round(Math.min(srcW, srcH) * 0.65));
      const sx = Math.max(0, Math.min(srcW - cropSize, Math.round(cx - cropSize * 0.5)));
      const sy = Math.max(0, Math.min(srcH - cropSize, Math.round(cy - cropSize * 0.5)));
      const outSize = Math.min(768, cropSize);
      outCanvas.width = outSize;
      outCanvas.height = outSize;
      ctx.drawImage(canvas, sx, sy, cropSize, cropSize, 0, 0, outSize, outSize);
      // Draw subtle crosshair ring on the clicked spot
      const px = ((cx - sx) / cropSize) * outSize;
      const py = ((cy - sy) / cropSize) * outSize;
      ctx.strokeStyle = "rgba(56, 189, 248, 0.85)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, 14, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const maxDim = 900;
      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      outCanvas.width = Math.max(1, Math.round(srcW * scale));
      outCanvas.height = Math.max(1, Math.round(srcH * scale));
      ctx.drawImage(canvas, 0, 0, outCanvas.width, outCanvas.height);
    }

    return outCanvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

function sendPointToLocalAtlas({ lat, lon, elev = null, name = "", captureSnapshot = true, clientX = null, clientY = null }) {
  if (!IS_LOCAL_HOST) return;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    showToast("No WGS84 GPS projection available for this tile", 2800);
    return;
  }

  const hsKey = HS_ID_TO_NAME[hillshade.settings.mode] || "lrm";
  const renderKind = viewMode === "2d" ? (hsKey === "multidir" || hsKey === "blend" || hsKey === "elev" ? "hillshade" : hsKey) : "3d_tin";
  const snapshotDataUrl = captureSnapshot ? captureCurrentLiDARSnapshot(clientX, clientY) : null;

  const payload = {
    type: "atlasAddPoint",
    id: `lidar_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    elev: Number.isFinite(elev) ? Number(elev.toFixed(1)) : null,
    units: sceneUnits,
    name: name || "",
    viewMode,
    hsMode: hsKey,
    renderKind,
    sunAz: Math.round(viewMode === "2d" ? hillshade.settings.azimuthDeg : renderer.settings.sunAzDeg),
    sunAlt: Math.round(viewMode === "2d" ? hillshade.settings.altitudeDeg : renderer.settings.sunAltDeg),
    snapshotDataUrl,
  };

  // Queue in localStorage (safe fallback if Atlas tab isn't open yet; stripped of oversized data if quota hit)
  try {
    const queue = JSON.parse(localStorage.getItem(ATLAS_QUEUE_KEY) || "[]");
    queue.push(payload);
    localStorage.setItem(ATLAS_QUEUE_KEY, JSON.stringify(queue.slice(-10)));
  } catch {
    try {
      const slim = { ...payload, snapshotDataUrl: null };
      const queue = JSON.parse(localStorage.getItem(ATLAS_QUEUE_KEY) || "[]");
      queue.push(slim);
      localStorage.setItem(ATLAS_QUEUE_KEY, JSON.stringify(queue.slice(-10)));
    } catch {
      // Ignore storage quota errors
    }
  }

  // Also broadcast immediately to any already-open local Atlas tab
  if (ATLAS_BRIDGE_CHANNEL) {
    ATLAS_BRIDGE_CHANNEL.postMessage(payload);
  }

  showToast(
    `📌 Sent (${lat.toFixed(5)}, ${lon.toFixed(5)})${snapshotDataUrl ? " + LiDAR render" : ""} to Local Atlas! Switch to your Atlas tab to save.`,
    3600
  );
}

// Show local-only Atlas bridge buttons strictly on localhost / 127.0.0.1 (hidden on public GitHub Pages)
if (IS_LOCAL_HOST) {
  if (rowAtlas3d) rowAtlas3d.classList.remove("hidden");
  if (rowAtlas2d) rowAtlas2d.classList.remove("hidden");
  if (btnUsgsSendAtlas) btnUsgsSendAtlas.classList.remove("hidden");
  if (btnAtlasPick3d) btnAtlasPick3d.addEventListener("click", () => setAtlasPickMode(!atlasPickMode));
  if (btnAtlasPick2d) btnAtlasPick2d.addEventListener("click", () => setAtlasPickMode(!atlasPickMode));
  if (btnUsgsSendAtlas) {
    btnUsgsSendAtlas.addEventListener("click", () => {
      sendPointToLocalAtlas({
        lat: usgsMap.lat,
        lon: usgsMap.lon,
        captureSnapshot: false,
      });
    });
  }
}

btnPin3d.addEventListener("click", () => setPinMode(!pinMode));
btnPin2d.addEventListener("click", () => setPinMode(!pinMode));

function clearMeasurements() {
  renderer.measurePoints = [];
  previewPoint2d = null;
  profileHoverSample = null;
  updateMeasureUI();
}

btnMeasure.addEventListener("click", () => setMeasureMode(!measureMode));
btnMeasure2d.addEventListener("click", () => setMeasureMode(!measureMode));
btnClearMeasure.addEventListener("click", clearMeasurements);
btnClearMeasure2d.addEventListener("click", clearMeasurements);
btnProfileClose.addEventListener("click", () => {
  setMeasureMode(false);
  clearMeasurements();
});
btnProfileScale.addEventListener("click", () => {
  const next = !profileChart.trueScale;
  profileChart.setTrueScale(next);
  btnProfileScale.textContent = next ? "1:1 True Slope" : "Auto-Fit Z";
  btnProfileScale.classList.toggle("active", next);
});
btnProfileCsv.addEventListener("click", () => {
  const base =
    renderer.tiles.length === 1
      ? renderer.tiles[0].name.replace(/\.las$/i, "") + "_profile"
      : "lidar_elevation_profile";
  profileChart.exportCsv(base);
});

window.addEventListener("resize", () => {
  if (!getSavedUiModeOverride()) {
    const autoMode = detectAutoMobile() ? "mobile" : "desktop";
    if ((autoMode === "mobile") !== isMobileUi) {
      applyUiMode(autoMode);
    }
  }
  if (!profilePanel.classList.contains("hidden")) {
    profileChart.draw();
  }
  if (!usgsModal.classList.contains("hidden")) {
    usgsMap.draw();
  }
});

function updateMeasureUI() {
  const pts = renderer.measurePoints;
  btnClearMeasure.classList.toggle("hidden", pts.length === 0);
  btnClearMeasure2d.classList.toggle("hidden", pts.length === 0);
  syncAdaptiveChrome();

  if (pts.length === 0 || !worldOrigin) {
    measureBox.classList.add("hidden");
    profilePanel.classList.add("hidden");
    profileChart.setProfile(null, sceneUnits);
    return;
  }

  const p1 = pts[0];
  const w1 = [p1[0] + worldOrigin.x, p1[1] + worldOrigin.y, p1[2] + worldOrigin.z];
  const gps1 = crsProjector ? crsProjector.toLatLon(w1[0], w1[1]) : null;
  const gpsBlock = (gps) => {
    if (!gps) return "";
    const latS = gps.lat.toFixed(6);
    const lonS = gps.lon.toFixed(6);
    return `
      <div style="color:#6ee7b7;margin-top:3px;">GPS: ${latS}, ${lonS}</div>
      <div class="gps-actions">
        <button class="gps-btn" data-copy-gps="${latS},${lonS}">📋 Copy GPS</button>
        ${IS_LOCAL_HOST ? `<button class="gps-btn" data-send-atlas="${latS},${lonS}">📌 Add to Atlas</button>` : ""}
        <a class="gps-btn" href="https://www.google.com/maps?q=${latS},${lonS}" target="_blank" rel="noopener">🌐 Google Maps</a>
      </div>
    `;
  };

  if (pts.length === 1) {
    profilePanel.classList.add("hidden");
    profileChart.setProfile(null, sceneUnits);
    measureBox.classList.remove("hidden");
    measureBox.innerHTML = `
      <div class="m-title">Point A Placed</div>
      <div>E (X): ${w1[0].toFixed(2)} ${sceneUnits}</div>
      <div>N (Y): ${w1[1].toFixed(2)} ${sceneUnits}</div>
      <div>Z (Elev): ${w1[2].toFixed(2)} ${sceneUnits}</div>
      ${gpsBlock(gps1)}
      <div style="color:var(--muted);margin-top:5px;">Click Point B to measure &amp; draw cross-section</div>
    `;
  } else {
    const p2 = pts[1];
    const w2 = [p2[0] + worldOrigin.x, p2[1] + worldOrigin.y, p2[2] + worldOrigin.z];
    const gps2 = crsProjector ? crsProjector.toLatLon(w2[0], w2[1]) : null;
    const dx = w2[0] - w1[0];
    const dy = w2[1] - w1[1];
    const dz = w2[2] - w1[2];
    const horiz = Math.hypot(dx, dy);
    const dist3d = Math.hypot(dx, dy, dz);
    const slopePct = horiz > 1e-4 ? (Math.abs(dz) / horiz) * 100 : 0;

    // Ensure DEM mosaic exists so elevation cross-section works in BOTH 2D and 3D modes!
    if ((demDirty || !hillshade.hasMosaic()) && renderer.tiles.length > 0) {
      syncDemMosaic(false);
    }
    const prof = hillshade.sampleProfile(p1, p2, worldOrigin, 400);
    if (prof) {
      profilePanel.classList.remove("hidden");
      profileChart.setProfile(prof, sceneUnits);
      profileStats.innerHTML = profileChart.formatSummaryHtml();
      measureBox.classList.toggle("hidden", viewMode === "2d");
    } else {
      profilePanel.classList.add("hidden");
      measureBox.classList.remove("hidden");
    }

    measureBox.innerHTML = `
      <div class="m-title">Measurement (A → B)</div>
      <div>3D Dist: <b>${dist3d.toFixed(2)} ${sceneUnits}</b></div>
      <div>Horiz:   ${horiz.toFixed(2)} ${sceneUnits}</div>
      <div>ΔZ Elev: ${dz >= 0 ? "+" : ""}${dz.toFixed(2)} ${sceneUnits} (${slopePct.toFixed(1)}% grade)</div>
      <div style="color:var(--muted);margin-top:4px;">A Z: ${w1[2].toFixed(2)} → B Z: ${w2[2].toFixed(2)} ${sceneUnits}</div>
      ${gpsBlock(gps2 || gps1)}
    `;
  }

  const copyBtn = measureBox.querySelector("[data-copy-gps]");
  if (copyBtn) {
    copyBtn.addEventListener("click", () => {
      const [la, lo] = copyBtn.getAttribute("data-copy-gps").split(",").map(Number);
      copyGpsText(la, lo);
    });
  }
  const atlasSendBtn = measureBox.querySelector("[data-send-atlas]");
  if (atlasSendBtn) {
    atlasSendBtn.addEventListener("click", () => {
      const [la, lo] = atlasSendBtn.getAttribute("data-send-atlas").split(",").map(Number);
      sendPointToLocalAtlas({ lat: la, lon: lo, captureSnapshot: true });
    });
  }
}

// Click-to-inspect / Measure / Drop Waypoint Pin / Send to Local Atlas in BOTH 2D and 3D modes!
canvas.addEventListener("click", (e) => {
  const wantAtlas = IS_LOCAL_HOST && atlasPickMode;
  const wantPin = pinMode || e.altKey;
  const wantMeasure = measureMode || e.shiftKey;
  if (!wantAtlas && !wantPin && !wantMeasure) return;

  if (viewMode === "2d") {
    if (pan2dMoved > 5) return;
    const hit2d = hillshade.sampleAtClientPoint(e.clientX, e.clientY, worldOrigin);
    if (!hit2d) return;
    if (wantAtlas) {
      const gps = crsProjector ? crsProjector.toLatLon(hit2d.x, hit2d.y) : null;
      addWaypointFromLocal(hit2d.lx, hit2d.ly, hit2d.localZ);
      setAtlasPickMode(false);
      if (gps) {
        sendPointToLocalAtlas({
          lat: gps.lat,
          lon: gps.lon,
          elev: hit2d.z,
          captureSnapshot: true,
          clientX: e.clientX,
          clientY: e.clientY,
        });
      } else {
        showToast("This tile has no GPS CRS projection", 2800);
      }
      return;
    }
    if (wantPin) {
      addWaypointFromLocal(hit2d.lx, hit2d.ly, hit2d.localZ);
      return;
    }
    const pt = [hit2d.lx, hit2d.ly, hit2d.localZ];
    if (renderer.measurePoints.length >= 2) {
      renderer.measurePoints = [pt];
      profileHoverSample = null;
    } else {
      renderer.measurePoints.push(pt);
    }
    previewPoint2d = null;
    updateMeasureUI();
    return;
  }

  if (camera.dragMoved > 5) return;
  const hit = renderer.pickAt(e.clientX, e.clientY, camera);
  if (!hit) return;
  if (wantAtlas) {
    const wx = hit[0] + worldOrigin.x;
    const wy = hit[1] + worldOrigin.y;
    const wz = hit[2] + worldOrigin.z;
    const gps = crsProjector ? crsProjector.toLatLon(wx, wy) : null;
    addWaypointFromLocal(hit[0], hit[1], hit[2]);
    setAtlasPickMode(false);
    if (gps) {
      sendPointToLocalAtlas({
        lat: gps.lat,
        lon: gps.lon,
        elev: wz,
        captureSnapshot: true,
        clientX: e.clientX,
        clientY: e.clientY,
      });
    } else {
      showToast("This tile has no GPS CRS projection", 2800);
    }
    return;
  }
  if (wantPin) {
    addWaypointFromLocal(hit[0], hit[1], hit[2]);
    return;
  }
  if (renderer.measurePoints.length >= 2) {
    renderer.measurePoints = [hit];
    profileHoverSample = null;
  } else {
    renderer.measurePoints.push(hit);
  }
  updateMeasureUI();
});

// Keyboard shortcuts
window.addEventListener("keydown", (e) => {
  if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) return;
  if (e.code === "KeyV") {
    setViewMode(viewMode === "3d" ? "2d" : "3d", true);
    return;
  }
  if (e.code === "KeyM") {
    setMeasureMode(!measureMode);
    return;
  }
  if (e.code === "KeyP") {
    setPinMode(!pinMode);
    return;
  }
  if (e.code === "Space" && viewMode === "2d") {
    e.preventDefault();
    blinkHillshadeStyle();
    return;
  }
  if (e.code === "Escape") {
    if (!usgsModal.classList.contains("hidden")) {
      closeUsgsModal();
      return;
    }
    setMeasureMode(false);
    setPinMode(false);
    setAtlasPickMode(false);
    clearMeasurements();
    return;
  }
  if (e.code === "KeyH") {
    const hidden = sidebar.classList.toggle("hidden");
    sidebarOpenBtn.classList.toggle("hidden", !hidden);
    if (!profilePanel.classList.contains("hidden")) profileChart.draw();
    return;
  }
  if (viewMode === "2d") {
    if (e.code === "KeyR") hillshade.fitView(!sidebar.classList.contains("hidden"));
    return;
  }
  if (e.code === "KeyF") camera.setMode("fly");
  else if (e.code === "KeyO") camera.setMode("orbit");
  else if (e.code === "Digit1") {
    camera.fitBounds(renderer.getSceneBounds(), "top", renderer.settings.zScale);
  } else if (e.code === "Digit2" || e.code === "KeyR") {
    camera.fitBounds(renderer.getSceneBounds(), "iso", renderer.settings.zScale);
  } else if (e.code === "Digit3") {
    camera.fitBounds(renderer.getSceneBounds(), "low", renderer.settings.zScale);
  }
});

// ---- Main Render Loop ----
let lastTime = performance.now();
let fpsFrames = 0;
let fpsAccum = 0;
let hudTick = 0;

function frame(now) {
  const dt = Math.min(0.1, (now - lastTime) / 1000);
  lastTime = now;

  if (viewMode === "2d") {
    hillshade.render(worldOrigin ? worldOrigin.z : 0);
    drawOverlay2D(overlay2d, hillshade, renderer.measurePoints, previewPoint2d, profileHoverSample, sceneUnits, renderer.waypoints);
  } else {
    camera.update(dt);
    renderer.render(camera);
  }

  fpsFrames++;
  fpsAccum += dt;
  hudTick += dt;

  if (fpsAccum >= 0.45) {
    const fps = Math.round(fpsFrames / fpsAccum);
    hudFps.textContent = `${fps} FPS`;
    fpsFrames = 0;
    fpsAccum = 0;
  }

  if (hudTick >= 0.15) {
    hudTick = 0;
    if (viewMode === "2d") {
      if (hillshade.hasMosaic()) {
        hudPts.textContent = `${hillshade.mosaicW}×${hillshade.mosaicH} DEM (${Math.round(hillshade.zoom * 100)}%)`;
        if (lastHover2d) {
          const gps = crsProjector ? crsProjector.toLatLon(lastHover2d.x, lastHover2d.y) : null;
          const gpsStr = gps ? `${gps.lat.toFixed(5)}, ${gps.lon.toFixed(5)} · ` : `X:${lastHover2d.x.toFixed(0)} Y:${lastHover2d.y.toFixed(0)} · `;
          hudCam.textContent = `${gpsStr}Z:${lastHover2d.z.toFixed(1)} ${sceneUnits} · Slope ${lastHover2d.slopeDeg.toFixed(1)}°`;
        } else {
          hudCam.textContent = `Hover terrain for Z & Slope`;
        }
      } else {
        hudPts.textContent = "No DEM loaded";
        hudCam.textContent = "Drop .las tiles";
      }
    } else {
      if (renderer.lastRenderedTris > 0 && renderer.lastRenderedPoints > 0) {
        hudPts.textContent = `${formatPts(renderer.lastRenderedTris)} polys · ${formatPts(renderer.lastRenderedPoints)} pts`;
      } else if (renderer.lastRenderedTris > 0) {
        hudPts.textContent = `${formatPts(renderer.lastRenderedTris)} polys (Solid)`;
      } else {
        hudPts.textContent = `${formatPts(renderer.lastRenderedPoints)} pts rendered`;
      }
      if (worldOrigin) {
        const wx = camera.pos[0] + worldOrigin.x;
        const wy = camera.pos[1] + worldOrigin.y;
        const wz = camera.pos[2] / renderer.settings.zScale + worldOrigin.z;
        hudCam.textContent = `X:${wx.toFixed(0)} Y:${wy.toFixed(0)} Z:${wz.toFixed(1)} ${sceneUnits}`;
      } else {
        hudCam.textContent = "Cam: Ready";
      }
    }
  }

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

// ---- Offline PWA Service Worker & Install Prompt ----
const pwaBadge = document.getElementById("pwa-badge");
const btnInstallPwa = document.getElementById("btn-install-pwa");
let deferredInstallPrompt = null;

const isStandalone =
  window.matchMedia("(display-mode: standalone)").matches ||
  window.navigator.standalone === true;

if (isStandalone) {
  pwaBadge.textContent = "App Mode";
  pwaBadge.classList.remove("hidden");
}

if ("serviceWorker" in navigator) {
  let swReloaded = false;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController && !swReloaded) {
      swReloaded = true;
      window.location.reload();
    }
  });
  navigator.serviceWorker
    .register("./sw.js")
    .then((reg) => {
      reg.update().catch(() => {});
      if (reg.active || navigator.serviceWorker.controller) {
        if (!isStandalone) pwaBadge.textContent = "Offline";
        pwaBadge.classList.remove("hidden");
      }
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", () => {
          if (nw.state === "activated") {
            if (!isStandalone) pwaBadge.textContent = "Offline";
            pwaBadge.classList.remove("hidden");
          }
        });
      });
    })
    .catch(() => {
      // Non-fatal: web viewer works normally even if SW is unavailable
    });
}

// Show Install button in browser tabs (triggers native prompt if available, or shows exact Chrome steps)
if (!isStandalone) {
  btnInstallPwa.classList.remove("hidden");
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  btnInstallPwa.classList.remove("hidden");
});

btnInstallPwa.addEventListener("click", async () => {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice && choice.outcome === "accepted") {
      btnInstallPwa.classList.add("hidden");
    }
    deferredInstallPrompt = null;
  } else {
    alert(
      "To install as an offline standalone app in Chrome/Edge:\n\n" +
      `1. Open ${window.location.origin}${window.location.pathname}\n` +
      "2. Tap Chrome's ⋮ menu (top-right)\n" +
      "3. Choose 'Add to Home screen' → 'Install' (or 'Cast, save, and share' → 'Install page as app')\n\n" +
      "Note: If you already installed it earlier, Chrome hides the automatic prompt—check your App Launcher for 'LiDAR Viewer'."
    );
  }
});

window.addEventListener("appinstalled", () => {
  btnInstallPwa.classList.add("hidden");
  pwaBadge.textContent = "App Mode";
  pwaBadge.classList.remove("hidden");
});

// ---- Hash-Fragment Deep-Link Auto-Launch (#lat=…&lon=…&span=…&mode=3d|2d&hsMode=…&az=…&alt=…&label=…) ----
// Uses URL hash fragments so coordinates remain strictly client-side and are never sent in HTTP requests.
let lastHandledHash = "";
async function handleHashDeepLink() {
  const raw = (window.location.hash || "").replace(/^#/, "").trim();
  if (!raw || raw === lastHandledHash) return;
  const params = new URLSearchParams(raw);
  const lat = parseFloat(params.get("lat"));
  const lon = parseFloat(params.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return;
  }
  lastHandledHash = raw;

  const span = parseInt(params.get("span") || "2500", 10);
  const defaultSource = isMobileUi
    ? (span <= 4500 ? "ept_high" : "dem_1m")
    : (span <= 4500 ? "ept_ultra" : span <= 6500 ? "ept_high" : "dem_1m");
  const source = params.get("source") || defaultSource;
  const modeParam = (params.get("mode") || (isMobileUi ? "2d" : "3d")).toLowerCase();
  const mode = modeParam === "2d" ? "2d" : "3d";
  const hsMode = params.get("hsMode") || params.get("shader") || null;
  const az = params.has("az") ? parseFloat(params.get("az")) : null;
  const alt = params.has("alt") ? parseFloat(params.get("alt")) : null;
  const label = params.get("label") || "";

  setProgressVisibility(true);
  updateProgressUI({
    name: label ? `Streaming: ${label}` : "Streaming USGS 3DEP LiDAR",
    pct: 5,
    status: "Discovering high-res USGS 3DEP EPT LiDAR…",
  });
  emptyState.classList.add("hidden");

  try {
    const tile = await streamUsgsAt({
      lat,
      lon,
      boxFeet: span,
      source,
      mode,
      hsMode,
      az,
      alt,
      label,
      onStatus: (s) => {
        updateProgressUI({ status: s });
      },
    });
    updateProgressUI({ pct: 100 });
    const kind = tile.stats && tile.stats.fromUsgsEpt
      ? `${tile.stats.eptQl || "EPT"} raw LiDAR (${formatPts(tile.stats.groundCount)} bare-earth pts)`
      : `1m USGS 3DEP DEM`;
    showToast(
      `${label ? label + " · " : ""}Loaded ${kind} in ${(tile.stats.elapsedMs / 1000).toFixed(1)}s`,
      3600
    );
  } catch (err) {
    emptyState.classList.remove("hidden");
    showToast(`USGS stream error: ${err.message || err}`, 4500);
  } finally {
    setProgressVisibility(false);
  }
}

// Initialize adaptive Mobile/Desktop UI mode before startup launch
const initialUiMode = getSavedUiModeOverride() || (detectAutoMobile() ? "mobile" : "desktop");
applyUiMode(initialUiMode, { isInitial: true });

window.addEventListener("hashchange", handleHashDeepLink);
if (window.location.hash && window.location.hash.includes("lat=")) {
  handleHashDeepLink();
} else if (isMobileUi && renderer.tiles.length === 0) {
  // Launch phones straight into the full-screen USGS 3DEP US Map picker
  openUsgsModal();
}
