import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Columns2,
  Film,
  ImagePlus,
  LayoutGrid,
  Loader2,
  RefreshCw,
  Settings2,
  Sparkles,
  Star,
  Sun,
  SwitchCamera,
  Timer,
  Zap,
} from 'lucide-react';
import {
  AspectFramingMode,
  AspectRatioMode,
  DateStampFormat,
  DateStampStyle,
  DEFAULT_RECIPE,
  ExportFormat,
  FillLightMode,
  FilmBorderMode,
  FilmRecipe,
  FilmRollShot,
  GrainMode,
  HalationMode,
  LoadedLut3D,
  LutCategory,
  LutEntry,
  LutManifest,
  SkinSoftenMode,
  SoftFocusMode,
  SourcePhoto,
  TimerSeconds,
  VignetteMode,
} from './types/film';
import { loadLut3D, parseCubeFile, parseYf4File } from './engine/lutLoader';
import { parseJpegExif } from './engine/exifUtils';
import { computeOutputDimensions, WebGLFilmEngine } from './engine/webglFilmEngine';
import { formatDateStampText } from './engine/dateStamp';
import { playDialTick, playShutterSound, playTimerBeep } from './engine/shutterAudio';
import {
  clearAllShotsFromDb,
  deleteShotFromDb,
  loadAllShotsFromDb,
  saveShotToDb,
  StoredShotRecord,
} from './engine/filmRollDb';
import { HistogramOverlay } from './components/HistogramOverlay';
import { WbShiftPad } from './components/WbShiftPad';
import { LutLibrarySheet } from './components/LutLibrarySheet';
import { FilmRollSheet } from './components/FilmRollSheet';

type DeckTab = 'filter' | 'tone' | 'texture' | 'frame';

const RECIPE_STORAGE_KEY = 'junecam_recipe_v1';
const FAVS_STORAGE_KEY = 'junecam_favs_v1';

const SAMPLES = [
  { id: 'cafe', label: '人像', path: './samples/cafe_portrait.jpg' },
  { id: 'street', label: '街景', path: './samples/tokyo_street.jpg' },
  { id: 'night', label: '夜景', path: './samples/neon_night.jpg' },
];

const CATEGORIES: { key: LutCategory; label: string }[] = [
  { key: 'all', label: '全部 35' },
  { key: 'fav', label: '常用' },
  { key: 'portrait', label: '人像' },
  { key: 'fuji', label: '富士' },
  { key: 'kodak', label: '柯达' },
  { key: 'ricoh', label: '理光·索尼' },
  { key: 'leica', label: '徕卡·哈苏' },
  { key: 'mood', label: '氛围' },
  { key: 'bw', label: '黑白' },
];

const ASPECT_CYCLE: AspectRatioMode[] = ['original', '3:2', '4:5', '1:1', '16:9', '2.35:1', '65:24'];

const ASPECT_LABELS: Record<AspectRatioMode, string> = {
  original: '原比例',
  '3:2': '3:2',
  '4:5': '4:5',
  '1:1': '1:1',
  '16:9': '16:9',
  '2.35:1': '2.35:1',
  '65:24': 'XPan',
};

const SOFT_OPTS: { value: SoftFocusMode; label: string }[] = [
  { value: 'off', label: '关闭' },
  { value: 'white-low', label: '白柔·弱' },
  { value: 'white-mid', label: '白柔·中' },
  { value: 'white-strong', label: '白柔·强' },
  { value: 'black-low', label: '黑柔·弱' },
  { value: 'black-mid', label: '黑柔·中' },
  { value: 'black-strong', label: '黑柔·强' },
];

const HALATION_OPTS: { value: HalationMode; label: string }[] = [
  { value: 'off', label: '关闭' },
  { value: 'low', label: '弱' },
  { value: 'mid', label: '中' },
  { value: 'strong', label: '强' },
];

const VIGNETTE_OPTS: { value: VignetteMode; label: string }[] = [
  { value: 'off', label: '关闭' },
  { value: 'low', label: '弱' },
  { value: 'mid', label: '中' },
  { value: 'strong', label: '强' },
];

const GRAIN_OPTS: { value: GrainMode; label: string }[] = [
  { value: 'off', label: '关闭' },
  { value: 'fuji-low', label: '细·弱' },
  { value: 'fuji-mid', label: '细·中' },
  { value: 'fuji-high', label: '细·强' },
  { value: 'hp5-low', label: '粗·弱' },
  { value: 'hp5-mid', label: '粗·中' },
  { value: 'hp5-high', label: '粗·强' },
];

const SKIN_OPTS: { value: SkinSoftenMode; label: string }[] = [
  { value: 'off', label: '关闭' },
  { value: 'low', label: '自然' },
  { value: 'mid', label: '柔润' },
  { value: 'high', label: '细腻' },
];

const BORDER_OPTS: { value: FilmBorderMode; label: string }[] = [
  { value: 'none', label: '无边框' },
  { value: 'white-classic', label: '经典白边' },
  { value: 'film-black', label: '胶片黑边' },
  { value: 'polaroid', label: '拍立得' },
];

const DATE_FMT_OPTS: { value: DateStampFormat; label: string }[] = [
  { value: 'off', label: '关闭' },
  { value: 'yy-mm-dd', label: "'YY MM DD" },
  { value: 'dd-mm-yy', label: "DD MM 'YY" },
  { value: 'mm-dd-yy', label: "MM DD 'YY" },
  { value: 'yy-mm-dd-time', label: '含时间' },
];

const DATE_STYLE_OPTS: { value: DateStampStyle; label: string }[] = [
  { value: 'orange-glow', label: '琥珀光晕' },
  { value: 'film-red', label: '胶片红' },
  { value: 'vintage-white', label: '复古纯白' },
];

const TIMER_CYCLE: TimerSeconds[] = [0, 3, 10];
const FILL_CYCLE: FillLightMode[] = ['off', 'cool-white', 'warm-pink'];

async function decodePhotoFromBlob(
  blob: Blob,
  name: string,
  id: string,
  isSample = false
): Promise<SourcePhoto> {
  const buf = await blob.arrayBuffer();
  const exif = parseJpegExif(buf);
  const objectUrl = URL.createObjectURL(blob);

  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`图片解码失败：${name}`));
    img.src = objectUrl;
  });

  return {
    id,
    name,
    image,
    objectUrl,
    rawBlob: blob,
    naturalWidth: image.naturalWidth,
    naturalHeight: image.naturalHeight,
    fileSizeBytes: blob.size,
    mimeType: blob.type || 'image/jpeg',
    exif,
    isSample,
  };
}

function hydrateStoredShot(rec: StoredShotRecord): FilmRollShot {
  return {
    id: rec.id,
    createdAt: rec.createdAt,
    name: rec.name,
    thumbUrl: URL.createObjectURL(rec.thumbBlob),
    sourceBlob: rec.sourceBlob,
    sourceName: rec.sourceName,
    sourceWidth: rec.sourceWidth,
    sourceHeight: rec.sourceHeight,
    sourceMime: rec.sourceMime,
    recipe: { ...DEFAULT_RECIPE, ...rec.recipe },
    outputWidth: rec.outputWidth,
    outputHeight: rec.outputHeight,
    exportFormat: rec.exportFormat,
    outputBytes: rec.outputBytes,
    outputUrl: URL.createObjectURL(rec.outputBlob),
    blob: rec.outputBlob,
  };
}

function triggerBlobDownload(url: string, filename: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function loadSavedRecipe(): { recipe: FilmRecipe; format: ExportFormat } {
  try {
    const raw = localStorage.getItem(RECIPE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        recipe: { ...DEFAULT_RECIPE, ...(parsed.recipe ?? {}) },
        format: parsed.format === 'png-lossless' ? 'png-lossless' : 'jpeg98',
      };
    }
  } catch {
    // ignore
  }
  return { recipe: DEFAULT_RECIPE, format: 'jpeg98' };
}

function loadSavedFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAVS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === 'string');
    }
  } catch {
    // ignore
  }
  return [];
}

interface DevelopJob {
  id: string;
  rawBlob: Blob;
  sourcePhoto?: SourcePhoto;
  sourceName: string;
  recipe: FilmRecipe;
  lutData: LoadedLut3D | null;
  lutLabel: string;
  lutCode: string;
  format: ExportFormat;
}

export default function App() {
  const initialPrefs = useMemo(() => loadSavedRecipe(), []);

  // 35 Unified LUTs & Pinned Favorites
  const [luts, setLuts] = useState<LutEntry[]>([]);
  const [favorites, setFavorites] = useState<string[]>(() => loadSavedFavorites());
  const [filterCat, setFilterCat] = useState<LutCategory>('all');
  const [activeLutData, setActiveLutData] = useState<LoadedLut3D | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number; lutLabel: string } | null>(null);
  const [offlineCached, setOfflineCached] = useState<boolean>(
    () => typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller)
  );

  // Camera-First Mode ('camera' by default!)
  const [mode, setMode] = useState<'camera' | 'photo'>('camera');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'active' | 'error'>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraRes, setCameraRes] = useState<{ w: number; h: number } | null>(null);
  const [zoomSupport, setZoomSupport] = useState<{ min: number; max: number; cur: number } | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);

  // Self-Timer & Front Screen Fill Light / Rear Torch
  const [timerSec, setTimerSec] = useState<TimerSeconds>(0);
  const [countdownLeft, setCountdownLeft] = useState<number | null>(null);
  const [fillLight, setFillLight] = useState<FillLightMode>('off');
  const [fillFlashActive, setFillFlashActive] = useState(false);

  // Photo Edit / Sample Source
  const [activeSampleId, setActiveSampleId] = useState<string>('cafe');
  const [sourcePhoto, setSourcePhoto] = useState<SourcePhoto | null>(null);

  // Recipe & Export
  const [recipe, setRecipe] = useState<FilmRecipe>(initialPrefs.recipe);
  const [exportFormat, setExportFormat] = useState<ExportFormat>(initialPrefs.format);

  // Clean UI State
  const [deckTab, setDeckTab] = useState<DeckTab>('filter');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [libOpen, setLibOpen] = useState(false);
  const [rollOpen, setRollOpen] = useState(false);
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitPos, setSplitPos] = useState(0.5);
  const [holdingOriginal, setHoldingOriginal] = useState(false);
  const [muted, setMuted] = useState(false);
  const [studioWide, setStudioWide] = useState(false);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [filmRoll, setFilmRoll] = useState<FilmRollShot[]>([]);
  const [afFocus, setAfFocus] = useState<{ x: number; y: number; visible: boolean }>({
    x: 50,
    y: 50,
    visible: false,
  });
  const [swipeHud, setSwipeHud] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; ok?: boolean } | null>(null);
  const [histData, setHistData] = useState<{
    r: Uint32Array;
    g: Uint32Array;
    b: Uint32Array;
    luma: Uint32Array;
    max: number;
  } | null>(null);
  const [canvasBox, setCanvasBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  // Refs
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const engineRef = useRef<WebGLFilmEngine | null>(null);
  const snapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const jobQueueRef = useRef<DevelopJob[]>([]);
  const processingQueueRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const afTimerRef = useRef<number | null>(null);
  const countdownIntervalRef = useRef<number | null>(null);
  const swipeHudTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const cardLongPressRef = useRef<{ timer: number | null; triggered: boolean }>({
    timer: null,
    triggered: false,
  });
  const pointerStartRef = useRef<{
    x: number;
    y: number;
    startEV: number;
    moved: boolean;
    draggingEV: boolean;
  } | null>(null);
  const evTrackDragRef = useRef<{ startY: number; startEV: number } | null>(null);
  const splitDragRef = useRef(false);
  const modeRef = useRef(mode);
  const facingRef = useRef(facingMode);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nativeCamInputRef = useRef<HTMLInputElement>(null);
  const cubeInputRef = useRef<HTMLInputElement>(null);

  modeRef.current = mode;
  facingRef.current = facingMode;

  const showToast = useCallback((text: string, ok = true) => {
    setToast({ text, ok });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  const showSwipeHud = useCallback((text: string) => {
    setSwipeHud(text);
    if (swipeHudTimerRef.current) window.clearTimeout(swipeHudTimerRef.current);
    swipeHudTimerRef.current = window.setTimeout(() => setSwipeHud(null), 950);
  }, []);

  const scheduleAfHide = useCallback((delayMs = 3400) => {
    if (afTimerRef.current) window.clearTimeout(afTimerRef.current);
    afTimerRef.current = window.setTimeout(() => {
      setAfFocus((prev) => ({ ...prev, visible: false }));
    }, delayMs);
  }, []);

  const triggerAfFocus = useCallback(
    (xPct = 50, yPct = 50, keepMs = 3400) => {
      setAfFocus({ x: Math.max(12, Math.min(88, xPct)), y: Math.max(18, Math.min(82, yPct)), visible: true });
      scheduleAfHide(keepMs);
    },
    [scheduleAfHide]
  );

  // Persist user's active recipe & export format across sessions
  useEffect(() => {
    try {
      localStorage.setItem(RECIPE_STORAGE_KEY, JSON.stringify({ recipe, format: exportFormat }));
    } catch {
      // ignore quota errors
    }
  }, [recipe, exportFormat]);

  // 1. Load 35-LUT Manifest & Hydrate Persistent IndexedDB Film Roll
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('./luts/manifest.json');
        const manifest = (await res.json()) as LutManifest;
        if (!cancelled) setLuts(manifest.luts);
      } catch (err) {
        console.error(err);
        showToast('滤镜配置加载失败，请刷新重试', false);
      }
    })();

    (async () => {
      const records = await loadAllShotsFromDb();
      if (cancelled || records.length === 0) return;
      setFilmRoll(records.map(hydrateStoredShot));
    })();

    return () => {
      cancelled = true;
    };
  }, [showToast]);

  // 2. Initialize WebGL2 Film Engine + iOS GPU context recovery
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const initEngine = () => {
      try {
        engineRef.current?.dispose(false);
        engineRef.current = new WebGLFilmEngine(canvas);
      } catch (err) {
        console.error(err);
        showToast(err instanceof Error ? err.message : 'WebGL2 初始化失败', false);
      }
    };

    initEngine();
    const onContextLost = (e: Event) => e.preventDefault();
    const onContextRestored = () => initEngine();
    canvas.addEventListener('webglcontextlost', onContextLost, false);
    canvas.addEventListener('webglcontextrestored', onContextRestored, false);

    return () => {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      engineRef.current?.dispose(false);
      engineRef.current = null;
    };
  }, [showToast]);

  // 3. Load active 3D LUT binary
  const activeLutIndex = useMemo(
    () => (recipe.lutId ? luts.findIndex((l) => l.id === recipe.lutId) : -1),
    [luts, recipe.lutId]
  );
  const activeLutEntry = activeLutIndex >= 0 ? luts[activeLutIndex] : null;

  useEffect(() => {
    if (!activeLutEntry) {
      setActiveLutData(null);
      return;
    }
    let cancelled = false;
    loadLut3D(activeLutEntry)
      .then((loaded) => {
        if (!cancelled) setActiveLutData(loaded);
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) showToast(`加载 ${activeLutEntry.zh} 失败`, false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeLutEntry, showToast]);

  // 4. Live Camera Stream Lifecycle + Auto-Resume + Torch Sync
  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraState('idle');
    setCameraRes(null);
    setZoomSupport(null);
    setTorchSupported(false);
  }, []);

  const startCamera = useCallback(
    async (facing: 'environment' | 'user') => {
      stopCamera();
      const isInsecureRemote =
        typeof window !== 'undefined' &&
        window.location.protocol !== 'https:' &&
        window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1';

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraState('error');
        setCameraError(
          isInsecureRemote
            ? '手机浏览器需在 HTTPS 链接下开启实时镜头；现在也可点下方用系统原相机或样张体验。'
            : '当前环境不支持网页实时镜头，请点击下方体验样张或导入相册原图。'
        );
        return;
      }

      setCameraState('starting');
      setCameraError(null);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 4032 },
            height: { ideal: 3024 },
          },
          audio: false,
        });
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
          setCameraRes({ w: video.videoWidth, h: video.videoHeight });
          setCameraState('active');

          const track = stream.getVideoTracks()[0];
          const caps = track?.getCapabilities?.() as
            | { zoom?: { min: number; max: number }; torch?: boolean }
            | undefined;
          if (caps?.zoom && caps.zoom.max > caps.zoom.min) {
            setZoomSupport({ min: caps.zoom.min, max: caps.zoom.max, cur: Math.max(caps.zoom.min, 1) });
          }
          setTorchSupported(Boolean(caps?.torch));
        }
      } catch (err) {
        console.error(err);
        setCameraState('error');
        setCameraError(
          isInsecureRemote
            ? '局域网 HTTP 无法唤起手机实时镜头，请使用 HTTPS 地址打开。'
            : '未检测到可用镜头或权限未允许，可直接用下方样张体验 35 款实时滤镜，或导入相册原图。'
        );
      }
    },
    [stopCamera]
  );

  // Sync hardware rear LED torch when on rear camera & torch supported
  useEffect(() => {
    if (mode !== 'camera' || facingMode !== 'environment' || !torchSupported) return;
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    track
      .applyConstraints({ advanced: [{ torch: fillLight !== 'off' } as MediaTrackConstraintSet] })
      .catch(() => {});
  }, [mode, facingMode, torchSupported, fillLight]);

  const ensureCameraAlive = useCallback(() => {
    if (modeRef.current !== 'camera') return;
    const stream = streamRef.current;
    const video = videoRef.current;
    const tracks = stream?.getVideoTracks() ?? [];
    const hasLiveTrack = tracks.length > 0 && tracks.every((t) => t.readyState === 'live');
    if (!stream || !hasLiveTrack) {
      startCamera(facingRef.current);
      return;
    }
    if (video && video.paused) {
      video.play().catch(() => startCamera(facingRef.current));
    }
  }, [startCamera]);

  useEffect(() => {
    if (mode === 'camera') {
      startCamera(facingMode);
    } else {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [mode, facingMode, startCamera, stopCamera]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') ensureCameraAlive();
    };
    const onPageShow = () => ensureCameraAlive();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('focus', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('focus', onPageShow);
    };
  }, [ensureCameraAlive]);

  const applyCameraZoom = useCallback(
    async (val: number) => {
      const track = streamRef.current?.getVideoTracks()[0];
      if (!track || !zoomSupport) return;
      const clamped = Math.max(zoomSupport.min, Math.min(zoomSupport.max, val));
      try {
        await track.applyConstraints({ advanced: [{ zoom: clamped } as MediaTrackConstraintSet] });
        setZoomSupport((prev) => (prev ? { ...prev, cur: clamped } : null));
      } catch {
        // ignore unsupported zoom
      }
    },
    [zoomSupport]
  );

  // 5. Track Canvas Displayed Rect for Exact Date Stamp & Split Overlay
  const syncCanvasBox = useCallback(() => {
    const c = canvasRef.current;
    const s = stageRef.current;
    if (!c || !s) return;
    const cr = c.getBoundingClientRect();
    const sr = s.getBoundingClientRect();
    if (cr.width > 0 && cr.height > 0) {
      setCanvasBox({
        left: cr.left - sr.left,
        top: cr.top - sr.top,
        width: cr.width,
        height: cr.height,
      });
    }
  }, []);

  useEffect(() => {
    const s = stageRef.current;
    if (!s) return;
    const ro = new ResizeObserver(() => syncCanvasBox());
    ro.observe(s);
    if (canvasRef.current) ro.observe(canvasRef.current);
    return () => ro.disconnect();
  }, [syncCanvasBox]);

  // 6. Real-Time 60fps WYSIWYG WebGL2 Render Loop
  useEffect(() => {
    let rafId = 0;
    let lastHistTime = 0;

    const renderOnce = (nowMs: number) => {
      const engine = engineRef.current;
      if (!engine || engine.gl.isContextLost()) {
        if (mode === 'camera') rafId = requestAnimationFrame(renderOnce);
        return;
      }

      const splitVal = splitEnabled ? splitPos : 1.0;
      const tSec = nowMs / 1000;

      if (mode === 'camera') {
        const video = videoRef.current;
        if (video && video.readyState >= 2 && video.videoWidth > 0) {
          if (!cameraRes || cameraRes.w !== video.videoWidth || cameraRes.h !== video.videoHeight) {
            setCameraRes({ w: video.videoWidth, h: video.videoHeight });
          }
          engine.renderPreview({
            source: video,
            srcWidth: video.videoWidth,
            srcHeight: video.videoHeight,
            recipe,
            lut: activeLutData,
            splitPos: splitVal,
            showOriginal: holdingOriginal,
            timeSec: tSec,
            seed: (nowMs * 0.001) % 10,
            mirrorX: facingMode === 'user',
          });
          syncCanvasBox();
          if (recipe.showHistogram && nowMs - lastHistTime > 120) {
            lastHistTime = nowMs;
            setHistData(engine.computeHistogram());
          }
        }
        rafId = requestAnimationFrame(renderOnce);
      } else if (sourcePhoto) {
        engine.renderPreview({
          source: sourcePhoto.image,
          srcWidth: sourcePhoto.naturalWidth,
          srcHeight: sourcePhoto.naturalHeight,
          recipe,
          lut: activeLutData,
          splitPos: splitVal,
          showOriginal: holdingOriginal,
          timeSec: tSec,
          seed: 1.0,
          mirrorX: false,
        });
        syncCanvasBox();
        if (recipe.showHistogram && nowMs - lastHistTime > 90) {
          lastHistTime = nowMs;
          setHistData(engine.computeHistogram());
        }
        if (recipe.zebra) {
          rafId = requestAnimationFrame(renderOnce);
        }
      }
    };

    rafId = requestAnimationFrame(renderOnce);
    return () => cancelAnimationFrame(rafId);
  }, [mode, facingMode, sourcePhoto, recipe, activeLutData, splitEnabled, splitPos, holdingOriginal, cameraRes, syncCanvasBox]);

  const patchRecipe = useCallback((patch: Partial<FilmRecipe>) => {
    setRecipe((prev) => ({ ...prev, ...patch }));
  }, []);

  const selectLut = useCallback(
    (id: string | null, showFeedback = false) => {
      playDialTick(muted);
      patchRecipe({ lutId: id });
      if (showFeedback) {
        if (!id) {
          showSwipeHud('00 · 原图无滤镜');
        } else {
          const idx = luts.findIndex((l) => l.id === id);
          const item = idx >= 0 ? luts[idx] : null;
          if (item) showSwipeHud(`${String(idx + 1).padStart(2, '0')} · ${item.zh}`);
        }
      }
    },
    [muted, patchRecipe, luts, showSwipeHud]
  );

  // Listen for Service Worker readiness (offline PWA cache)
  useEffect(() => {
    const onSwReady = () => setOfflineCached(true);
    window.addEventListener('junecam-sw-ready', onSwReady);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then(() => setOfflineCached(true))
        .catch(() => {});
    }
    return () => window.removeEventListener('junecam-sw-ready', onSwReady);
  }, []);

  const favSet = useMemo(() => new Set(favorites), [favorites]);

  const toggleFavorite = useCallback(
    (id: string) => {
      playDialTick(muted);
      setFavorites((prev) => {
        const exists = prev.includes(id);
        const next = exists ? prev.filter((x) => x !== id) : [id, ...prev];
        try {
          localStorage.setItem(FAVS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        const entry = luts.find((l) => l.id === id);
        if (entry) {
          showToast(exists ? `已取消置顶：${entry.zh}` : `已收藏置顶：${entry.zh}`);
        }
        return next;
      });
    },
    [muted, luts, showToast]
  );

  const visibleStripLuts = useMemo(() => {
    const mapped = luts.map((lut, idx) => ({ lut, num: idx + 1, isFav: favSet.has(lut.id) }));
    if (filterCat === 'fav') {
      return favorites
        .map((id) => mapped.find((m) => m.lut.id === id))
        .filter((x): x is { lut: LutEntry; num: number; isFav: boolean } => Boolean(x));
    }
    const list = mapped.filter(({ lut }) => filterCat === 'all' || lut.category === filterCat);
    if (filterCat === 'all') {
      list.sort((a, b) => {
        if (a.isFav && b.isFav) return favorites.indexOf(a.lut.id) - favorites.indexOf(b.lut.id);
        return Number(b.isFav) - Number(a.isFav) || a.num - b.num;
      });
    }
    return list;
  }, [luts, favSet, favorites, filterCat]);

  const stepFilter = useCallback(
    (dir: 1 | -1) => {
      if (luts.length === 0) return;
      const curIdx = recipe.lutId ? luts.findIndex((l) => l.id === recipe.lutId) : -1;
      const nextIdx = (curIdx + dir + luts.length) % luts.length;
      selectLut(luts[nextIdx].id, true);
    },
    [luts, recipe.lutId, selectLut]
  );

  const loadSamplePhoto = useCallback(
    async (sampleId: string) => {
      const target = SAMPLES.find((s) => s.id === sampleId) ?? SAMPLES[0];
      try {
        const res = await fetch(target.path);
        const blob = await res.blob();
        const photo = await decodePhotoFromBlob(blob, `${target.id}.jpg`, `sample-${target.id}`, true);
        setSourcePhoto(photo);
        setActiveSampleId(target.id);
        setMode('photo');
      } catch (err) {
        console.error(err);
        showToast('样张加载失败', false);
      }
    },
    [showToast]
  );

  const handlePhotoFile = useCallback(
    async (file: File) => {
      try {
        const photo = await decodePhotoFromBlob(file, file.name, `user-${Date.now()}`, false);
        setSourcePhoto(photo);
        setMode('photo');
        const mp = ((photo.naturalWidth * photo.naturalHeight) / 1_000_000).toFixed(1);
        showToast(`已载入原图 ${photo.naturalWidth}×${photo.naturalHeight} (${mp}MP)`);
      } catch (err) {
        console.error(err);
        showToast('图片解析失败，请选择 JPG / PNG / WebP 原图', false);
      }
    },
    [showToast]
  );

  // Smart Single-Photo Edit OR Multi-Photo 1:1 Full-Res Batch Grading!
  const handleSelectedPhotos = useCallback(
    async (fileList: FileList | File[]) => {
      const images = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
      if (images.length === 0) return;

      if (images.length === 1) {
        await handlePhotoFile(images[0]);
        return;
      }

      const engine = engineRef.current;
      if (!engine) {
        showToast('GPU 渲染引擎未就绪', false);
        return;
      }

      const recipeSnap: FilmRecipe = { ...recipe };
      const lutDataSnap = activeLutData;
      const lutLabelSnap = activeLutEntry ? activeLutEntry.zh : '原图直出';
      const lutCodeSnap = activeLutEntry ? activeLutEntry.code : 'ORIG';
      const formatSnap = exportFormat;

      setBatchProgress({ done: 0, total: images.length, lutLabel: lutLabelSnap });
      let successCount = 0;

      for (let i = 0; i < images.length; i++) {
        const file = images[i];
        try {
          const decoded = await decodePhotoFromBlob(file, file.name, `batch-${Date.now()}-${i}`, false);
          const result = await engine.exportFullResolution({
            sourcePhoto: decoded,
            recipe: recipeSnap,
            lut: lutDataSnap,
            format: formatSnap,
            lutLabel: lutLabelSnap,
            lutCode: lutCodeSnap,
          });

          const outUrl = URL.createObjectURL(result.blob);
          const thumbBlob = await new Promise<Blob>((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
              const tw = 260;
              const th = Math.max(140, Math.round((img.height / img.width) * tw));
              const tc = document.createElement('canvas');
              tc.width = tw;
              tc.height = th;
              tc.getContext('2d')!.drawImage(img, 0, 0, tw, th);
              tc.toBlob((b) => (b ? resolve(b) : reject(new Error('thumb failed'))), 'image/jpeg', 0.82);
            };
            img.onerror = () => reject(new Error('thumb decode failed'));
            img.src = outUrl;
          });

          const ext = formatSnap === 'png-lossless' ? 'png' : 'jpg';
          const base = file.name.replace(/\.[^.]+$/, '');
          const filename = `${base}_junecam_${lutCodeSnap}.${ext}`;
          const shotId = `batch-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`;

          const record: StoredShotRecord = {
            id: shotId,
            createdAt: Date.now() + i,
            name: filename,
            sourceName: file.name,
            sourceWidth: decoded.naturalWidth,
            sourceHeight: decoded.naturalHeight,
            sourceMime: decoded.mimeType,
            sourceBlob: file,
            outputWidth: result.width,
            outputHeight: result.height,
            exportFormat: formatSnap,
            outputBytes: result.blob.size,
            outputBlob: result.blob,
            thumbBlob,
            recipe: recipeSnap,
            exifDateIso: decoded.exif.dateTimeOriginal?.toISOString() ?? null,
            cameraModel: decoded.exif.cameraModel,
          };

          saveShotToDb(record).catch((err) => console.warn('Batch IndexedDB save failed:', err));

          const shot: FilmRollShot = {
            id: record.id,
            createdAt: record.createdAt,
            name: filename,
            thumbUrl: URL.createObjectURL(thumbBlob),
            sourceBlob: file,
            sourceName: file.name,
            sourceWidth: decoded.naturalWidth,
            sourceHeight: decoded.naturalHeight,
            sourceMime: decoded.mimeType,
            recipe: recipeSnap,
            outputWidth: result.width,
            outputHeight: result.height,
            exportFormat: formatSnap,
            outputBytes: result.blob.size,
            outputUrl: outUrl,
            blob: result.blob,
          };

          URL.revokeObjectURL(decoded.objectUrl);
          setFilmRoll((prev) => [shot, ...prev]);
          successCount++;
        } catch (err) {
          console.error(`Batch failed for ${file.name}:`, err);
        }
        setBatchProgress({ done: i + 1, total: images.length, lutLabel: lutLabelSnap });
      }

      setBatchProgress(null);
      if (successCount > 0) {
        showToast(`已完成 ${successCount} 张原画质批量套色，已存入左下角图库`);
      } else {
        showToast('批量套色失败，请检查所选图片格式', false);
      }
      ensureCameraAlive();
    },
    [handlePhotoFile, recipe, activeLutData, activeLutEntry, exportFormat, showToast, ensureCameraAlive]
  );

  const handleCustomLutFile = useCallback(
    async (file: File) => {
      try {
        const lower = file.name.toLowerCase();
        const res = lower.endsWith('.yf4')
          ? parseYf4File(await file.arrayBuffer(), file.name)
          : parseCubeFile(await file.text(), file.name);
        setLuts((prev) => [res.entry, ...prev]);
        setActiveLutData(res.lut);
        patchRecipe({ lutId: res.entry.id });
        showToast(`已导入 ${res.entry.title} (${res.lut.size}³)`);
      } catch (err) {
        console.error(err);
        showToast(err instanceof Error ? err.message : 'LUT 格式不支持', false);
      }
    },
    [patchRecipe, showToast]
  );

  const handleShareShot = useCallback(async (shot: FilmRollShot) => {
    try {
      const file = new File([shot.blob], shot.name, { type: shot.blob.type });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: shot.name });
        return;
      }
      triggerBlobDownload(shot.outputUrl, shot.name);
    } catch {
      // user cancelled share sheet
    }
  }, []);

  const handleShareAllShots = useCallback(async () => {
    if (filmRoll.length === 0) return;
    try {
      const files = filmRoll.map((s) => new File([s.blob], s.name, { type: s.blob.type }));
      if (navigator.canShare?.({ files })) {
        await navigator.share({ files, title: `junecam (${files.length})` });
        return;
      }
      filmRoll.forEach((s, idx) => {
        window.setTimeout(() => triggerBlobDownload(s.outputUrl, s.name), idx * 180);
      });
      showToast(`开始下载全部 ${filmRoll.length} 张原图`);
    } catch {
      // user cancelled
    }
  }, [filmRoll, showToast]);

  // Background Serial Develop & IndexedDB Persistence Queue
  const processDevelopQueue = useCallback(async () => {
    if (processingQueueRef.current) return;
    processingQueueRef.current = true;

    try {
      while (jobQueueRef.current.length > 0) {
        const job = jobQueueRef.current.shift()!;
        const engine = engineRef.current;
        if (!engine) {
          setPendingCount((c) => Math.max(0, c - 1));
          continue;
        }

        try {
          let decoded = job.sourcePhoto;
          let shouldRevokeDecoded = false;
          if (!decoded) {
            decoded = await decodePhotoFromBlob(job.rawBlob, job.sourceName, `src-${job.id}`, false);
            shouldRevokeDecoded = true;
          }

          const result = await engine.exportFullResolution({
            sourcePhoto: decoded,
            recipe: job.recipe,
            lut: job.lutData,
            format: job.format,
            lutLabel: job.lutLabel,
            lutCode: job.lutCode,
          });

          const outUrl = URL.createObjectURL(result.blob);
          const thumbBlob = await new Promise<Blob>((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
              const tw = 260;
              const th = Math.max(140, Math.round((img.height / img.width) * tw));
              const tc = document.createElement('canvas');
              tc.width = tw;
              tc.height = th;
              tc.getContext('2d')!.drawImage(img, 0, 0, tw, th);
              tc.toBlob((b) => (b ? resolve(b) : reject(new Error('thumb failed'))), 'image/jpeg', 0.82);
            };
            img.onerror = () => reject(new Error('thumb decode failed'));
            img.src = outUrl;
          });

          const ext = job.format === 'png-lossless' ? 'png' : 'jpg';
          const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
          const filename = `junecam_${stamp}_${job.lutCode}.${ext}`;

          const record: StoredShotRecord = {
            id: job.id,
            createdAt: Date.now(),
            name: filename,
            sourceName: decoded.name,
            sourceWidth: decoded.naturalWidth,
            sourceHeight: decoded.naturalHeight,
            sourceMime: decoded.mimeType,
            sourceBlob: job.rawBlob,
            outputWidth: result.width,
            outputHeight: result.height,
            exportFormat: job.format,
            outputBytes: result.blob.size,
            outputBlob: result.blob,
            thumbBlob,
            recipe: job.recipe,
            exifDateIso: decoded.exif.dateTimeOriginal?.toISOString() ?? null,
            cameraModel: decoded.exif.cameraModel,
          };

          saveShotToDb(record).catch((err) => console.warn('IndexedDB save failed:', err));

          const shot: FilmRollShot = {
            id: record.id,
            createdAt: record.createdAt,
            name: filename,
            thumbUrl: URL.createObjectURL(thumbBlob),
            sourcePhoto: shouldRevokeDecoded ? undefined : decoded,
            sourceBlob: job.rawBlob,
            sourceName: decoded.name,
            sourceWidth: decoded.naturalWidth,
            sourceHeight: decoded.naturalHeight,
            sourceMime: decoded.mimeType,
            recipe: job.recipe,
            outputWidth: result.width,
            outputHeight: result.height,
            exportFormat: job.format,
            outputBytes: result.blob.size,
            outputUrl: outUrl,
            blob: result.blob,
          };

          if (shouldRevokeDecoded) URL.revokeObjectURL(decoded.objectUrl);

          setFilmRoll((prev) => [shot, ...prev]);
          showToast(`已存入左下角图库 · ${result.width}×${result.height}`);
        } catch (err) {
          console.error(err);
          showToast(err instanceof Error ? err.message : '保存成片失败', false);
        } finally {
          setPendingCount((c) => Math.max(0, c - 1));
          ensureCameraAlive();
        }
      }
    } finally {
      processingQueueRef.current = false;
    }
  }, [showToast, ensureCameraAlive]);

  // Execute Immediate Capture (called directly or at end of Self-Timer countdown)
  const executeCaptureNow = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;

    if (mode === 'camera' && cameraState !== 'active') {
      nativeCamInputRef.current?.click();
      return;
    }

    // Front-camera screen fill flash: illuminate user's face briefly right before snapping!
    const useScreenFlash = mode === 'camera' && facingMode === 'user' && fillLight !== 'off';
    if (useScreenFlash) {
      setFillFlashActive(true);
      await new Promise((r) => window.setTimeout(r, 170));
    }

    playShutterSound(muted);
    setShutterFlash(true);
    window.setTimeout(() => setShutterFlash(false), 95);

    const recipeSnap: FilmRecipe = { ...recipe };
    const lutDataSnap = activeLutData;
    const lutLabelSnap = activeLutEntry ? activeLutEntry.zh : '原图直出';
    const lutCodeSnap = activeLutEntry ? activeLutEntry.code : 'ORIG';
    const formatSnap = exportFormat;
    const jobId = `shot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    try {
      let rawBlob: Blob | null = null;
      let existingPhoto: SourcePhoto | undefined;
      let sourceName = `junecam_${Date.now()}.jpg`;

      if (mode === 'camera') {
        const video = videoRef.current;
        const stream = streamRef.current;
        const track = stream?.getVideoTracks()[0];

        const ImgCap = (
          window as unknown as {
            ImageCapture?: new (t: MediaStreamTrack) => { takePhoto: () => Promise<Blob> };
          }
        ).ImageCapture;

        if (track && ImgCap && facingMode === 'environment') {
          try {
            const ic = new ImgCap(track);
            const rawShot = await ic.takePhoto();
            if (video && video.videoWidth > 0 && video.videoHeight > 0 && recipeSnap.aspectRatio === 'original') {
              const vfAspect = video.videoWidth / video.videoHeight;
              const probe = await decodePhotoFromBlob(rawShot, 'probe.jpg', 'probe', false);
              const shotAspect = probe.naturalWidth / probe.naturalHeight;
              if (Math.abs(shotAspect - vfAspect) > 0.04) {
                let cw = probe.naturalWidth;
                let ch = probe.naturalHeight;
                if (vfAspect > shotAspect) ch = Math.round(cw / vfAspect);
                else cw = Math.round(ch * vfAspect);
                const cx = Math.floor((probe.naturalWidth - cw) / 2);
                const cy = Math.floor((probe.naturalHeight - ch) / 2);
                const mc = document.createElement('canvas');
                mc.width = cw;
                mc.height = ch;
                mc.getContext('2d')!.drawImage(probe.image, cx, cy, cw, ch, 0, 0, cw, ch);
                URL.revokeObjectURL(probe.objectUrl);
                rawBlob = await new Promise<Blob | null>((r) => mc.toBlob((b) => r(b), 'image/jpeg', 0.99));
              } else {
                URL.revokeObjectURL(probe.objectUrl);
                rawBlob = rawShot;
              }
            } else {
              rawBlob = rawShot;
            }
            if (video?.paused) video.play().catch(() => {});
          } catch {
            rawBlob = null;
          }
        }

        if (!rawBlob && video && video.videoWidth > 0) {
          let snapCanvas = snapCanvasRef.current;
          if (!snapCanvas) {
            snapCanvas = document.createElement('canvas');
            snapCanvasRef.current = snapCanvas;
          }
          snapCanvas.width = video.videoWidth;
          snapCanvas.height = video.videoHeight;
          const sctx = snapCanvas.getContext('2d')!;
          sctx.save();
          if (facingMode === 'user') {
            sctx.translate(snapCanvas.width, 0);
            sctx.scale(-1, 1);
          }
          sctx.drawImage(video, 0, 0);
          sctx.restore();
          rawBlob = await new Promise<Blob | null>((r) => snapCanvas!.toBlob((b) => r(b), 'image/jpeg', 0.99));
        }

        if (!rawBlob) {
          showToast('镜头尚未就绪，请稍候重试', false);
          return;
        }
      } else {
        if (!sourcePhoto) {
          showToast('请先载入照片', false);
          return;
        }
        existingPhoto = sourcePhoto;
        sourceName = sourcePhoto.name;
        if (sourcePhoto.rawBlob) {
          rawBlob = sourcePhoto.rawBlob;
        } else {
          const res = await fetch(sourcePhoto.objectUrl);
          rawBlob = await res.blob();
        }
      }

      jobQueueRef.current.push({
        id: jobId,
        rawBlob,
        sourcePhoto: existingPhoto,
        sourceName,
        recipe: recipeSnap,
        lutData: lutDataSnap,
        lutLabel: lutLabelSnap,
        lutCode: lutCodeSnap,
        format: formatSnap,
      });
      setPendingCount((c) => c + 1);
      processDevelopQueue();
    } catch (err) {
      console.error(err);
      showToast(err instanceof Error ? err.message : '拍摄失败', false);
    } finally {
      if (useScreenFlash) {
        window.setTimeout(() => setFillFlashActive(false), 120);
      }
    }
  }, [
    mode,
    cameraState,
    facingMode,
    fillLight,
    sourcePhoto,
    recipe,
    activeLutData,
    activeLutEntry,
    exportFormat,
    muted,
    showToast,
    processDevelopQueue,
  ]);

  const cancelCountdown = useCallback(() => {
    if (countdownIntervalRef.current) {
      window.clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    setCountdownLeft(null);
  }, []);

  useEffect(() => () => cancelCountdown(), [cancelCountdown]);

  // Shutter Press Handler (supports 3s / 10s Self-Timer countdown + cancel-on-tap)
  const handleShutterPress = useCallback(() => {
    if (countdownLeft !== null) {
      cancelCountdown();
      showToast('已取消倒计时');
      return;
    }

    if (mode === 'camera' && cameraState === 'active' && timerSec > 0) {
      let remaining: number = timerSec;
      setCountdownLeft(remaining);
      playTimerBeep(muted, remaining === 1);
      countdownIntervalRef.current = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          cancelCountdown();
          executeCaptureNow();
        } else {
          setCountdownLeft(remaining);
          playTimerBeep(muted, remaining === 1);
        }
      }, 1000);
      return;
    }

    executeCaptureNow();
  }, [countdownLeft, cancelCountdown, mode, cameraState, timerSec, muted, showToast, executeCaptureNow]);

  // Desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setHoldingOriginal(true);
      } else if (e.key === 'ArrowRight') {
        stepFilter(1);
      } else if (e.key === 'ArrowLeft') {
        stepFilter(-1);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setHoldingOriginal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [stepFilter]);

  const pixelTelemetry = useMemo(() => {
    if (mode === 'camera') {
      if (cameraState === 'active' && cameraRes) {
        const d = computeOutputDimensions(cameraRes.w, cameraRes.h, recipe.aspectRatio, recipe.aspectFraming);
        return { label: `实时 · ${d.outW}×${d.outH}`, isLive: true };
      }
      return { label: '实时取景', isLive: false };
    }
    if (!sourcePhoto) return { label: '原画质', isLive: false };
    const d = computeOutputDimensions(
      sourcePhoto.naturalWidth,
      sourcePhoto.naturalHeight,
      recipe.aspectRatio,
      recipe.aspectFraming
    );
    return { label: `1:1 原像素 · ${d.outW}×${d.outH}`, isLive: false };
  }, [mode, cameraState, cameraRes, sourcePhoto, recipe.aspectRatio, recipe.aspectFraming]);

  const stampDateObj = useMemo(
    () => (mode === 'photo' && sourcePhoto?.exif.dateTimeOriginal ? sourcePhoto.exif.dateTimeOriginal : new Date()),
    [mode, sourcePhoto]
  );

  const dateStampPreview = useMemo(() => {
    if (recipe.dateFormat === 'off' || !canvasBox) return null;
    const text = formatDateStampText(recipe.dateFormat, stampDateObj);
    const dims = computeOutputDimensions(canvasBox.width, canvasBox.height, recipe.aspectRatio, recipe.aspectFraming);
    const ar = dims.activeRect;
    const shortSide = Math.min(ar.w, ar.h);
    const fontSize = Math.max(10, Math.round(shortSide * 0.036));
    const rightOffset = canvasBox.width - (ar.x + ar.w) + ar.w * 0.045;
    const bottomOffset = canvasBox.height - (ar.y + ar.h) + ar.h * 0.048;
    return {
      text,
      fontSize,
      right: Math.max(8, rightOffset),
      bottom: Math.max(8, bottomOffset),
    };
  }, [recipe.dateFormat, recipe.aspectRatio, recipe.aspectFraming, canvasBox, stampDateObj]);

  const borderDateStr = useMemo(() => {
    const d = stampDateObj;
    return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  }, [stampDateObj]);

  const hasToneActive = recipe.exposureEV !== 0 || recipe.wbAB !== 0 || recipe.wbGM !== 0 || recipe.lutStrength < 0.99;
  const hasTextureActive =
    recipe.softFocus !== 'off' ||
    recipe.halation !== 'off' ||
    recipe.grain !== 'off' ||
    recipe.vignette !== 'off' ||
    recipe.skinSoften !== 'off';
  const hasFrameActive =
    recipe.aspectRatio !== 'original' || recipe.filmBorder !== 'none' || recipe.dateFormat !== 'off';

  const cycleAspect = () => {
    const idx = ASPECT_CYCLE.indexOf(recipe.aspectRatio);
    const next = ASPECT_CYCLE[(idx + 1) % ASPECT_CYCLE.length];
    patchRecipe({ aspectRatio: next });
    showSwipeHud(`画幅 · ${ASPECT_LABELS[next]}`);
  };

  const cycleTimer = () => {
    const idx = TIMER_CYCLE.indexOf(timerSec);
    const next = TIMER_CYCLE[(idx + 1) % TIMER_CYCLE.length];
    setTimerSec(next);
    showSwipeHud(next === 0 ? '定时自拍 · 关闭' : `定时自拍 · ${next} 秒`);
  };

  const cycleFillLight = () => {
    const idx = FILL_CYCLE.indexOf(fillLight);
    const next = FILL_CYCLE[(idx + 1) % FILL_CYCLE.length];
    setFillLight(next);
    const label =
      next === 'off'
        ? '补光灯 · 关闭'
        : next === 'cool-white'
          ? facingMode === 'user'
            ? '自拍补光 · 冷白柔光'
            : torchSupported
              ? '后置补光灯 · 开启'
              : '补光模式 · 冷白（切前置自拍生效）'
          : facingMode === 'user'
            ? '自拍补光 · 暖粉柔光'
            : torchSupported
              ? '后置补光灯 · 开启'
              : '补光模式 · 暖粉（切前置自拍生效）';
    showSwipeHud(label);
  };

  // Vertical EV position inside Sun Track (0% top = +2.0 EV, 100% bottom = -2.0 EV)
  const sunTopPct = ((2.0 - recipe.exposureEV) / 4.0) * 100;

  return (
    <div
      className={`app-stage ${studioWide ? 'studio-wide' : ''}`}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const files = e.dataTransfer.files;
        if (!files || files.length === 0) return;
        const first = files[0];
        if (files.length === 1 && /\.(cube|yf4)$/i.test(first.name)) {
          handleCustomLutFile(first);
        } else {
          handleSelectedPhotos(files);
        }
      }}
    >
      {/* Full-Screen Bright Fill Light Panel during Front Selfie Capture */}
      {fillFlashActive && fillLight !== 'off' && (
        <div className={`fill-flash-screen ${fillLight}`} />
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleSelectedPhotos(e.target.files);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={nativeCamInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handlePhotoFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={cubeInputRef}
        type="file"
        accept=".cube,.CUBE,.yf4,.YF4"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleCustomLutFile(f);
          e.target.value = '';
        }}
      />
      <video ref={videoRef} playsInline muted style={{ display: 'none' }} />

      <div className="camera-chassis">
        {/* ===== Minimal Top Camera Header ===== */}
        <header className="top-bar">
          <div className="top-left">
            {mode === 'photo' ? (
              <button type="button" className="back-cam-pill" onClick={() => setMode('camera')}>
                <ArrowLeft size={13} />
                <span>返回拍照</span>
              </button>
            ) : (
              <span className="brand-wordmark">junesong685</span>
            )}
          </div>

          <div className="top-actions">
            {mode === 'camera' && (
              <>
                <button
                  type="button"
                  className={`icon-btn ${
                    fillLight === 'cool-white' ? 'fill-cool' : fillLight === 'warm-pink' ? 'fill-warm' : ''
                  }`}
                  title="补光灯：关闭 / 冷白柔光 / 暖粉柔光"
                  onClick={cycleFillLight}
                >
                  <Zap size={14} fill={fillLight !== 'off' ? 'currentColor' : 'none'} />
                </button>

                <button
                  type="button"
                  className={`icon-btn ${timerSec > 0 ? 'active' : ''}`}
                  title="定时自拍：关闭 / 3秒 / 10秒"
                  onClick={cycleTimer}
                >
                  <Timer size={14} />
                  {timerSec > 0 && <span className="icon-mini-tag">{timerSec}s</span>}
                </button>
              </>
            )}

            <button
              type="button"
              className={`ratio-quick-btn ${recipe.aspectRatio !== 'original' ? 'active' : ''}`}
              title="点击切换画幅比例"
              onClick={cycleAspect}
            >
              {ASPECT_LABELS[recipe.aspectRatio]}
            </button>

            <button
              type="button"
              className={`icon-btn ${splitEnabled ? 'active' : ''}`}
              title="A/B 分屏实时对比原图"
              onClick={() => setSplitEnabled((v) => !v)}
            >
              <Columns2 size={14} />
            </button>

            <button
              type="button"
              className="icon-btn"
              title="全部 35 款滤镜库"
              onClick={() => setLibOpen(true)}
            >
              <LayoutGrid size={14} />
            </button>

            <button
              type="button"
              className={`icon-btn ${settingsOpen ? 'active' : ''}`}
              title="画质与取景设置"
              onClick={() => setSettingsOpen((v) => !v)}
            >
              <Settings2 size={14} />
            </button>
          </div>

          {settingsOpen && (
            <div className="settings-popover" role="menu">
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', padding: '0 4px' }}>
                画质与取景设置
              </div>
              <button
                type="button"
                className="setting-row"
                onClick={() => setExportFormat((f) => (f === 'jpeg98' ? 'png-lossless' : 'jpeg98'))}
              >
                <span>保存格式</span>
                <span className="setting-state on">
                  {exportFormat === 'png-lossless' ? 'PNG 无损' : 'JPG 98% + EXIF'}
                </span>
              </button>
              <button
                type="button"
                className="setting-row"
                onClick={() => patchRecipe({ showGrid: !recipe.showGrid })}
              >
                <span>构图九宫格</span>
                <span className={`setting-state ${recipe.showGrid ? 'on' : ''}`}>
                  {recipe.showGrid ? 'ON' : 'OFF'}
                </span>
              </button>
              <button
                type="button"
                className="setting-row"
                onClick={() => patchRecipe({ showHistogram: !recipe.showHistogram })}
              >
                <span>RGB 直方图</span>
                <span className={`setting-state ${recipe.showHistogram ? 'on' : ''}`}>
                  {recipe.showHistogram ? 'ON' : 'OFF'}
                </span>
              </button>
              <button
                type="button"
                className="setting-row"
                onClick={() => patchRecipe({ zebra: !recipe.zebra })}
              >
                <span>过曝斑马纹</span>
                <span className={`setting-state ${recipe.zebra ? 'on' : ''}`}>
                  {recipe.zebra ? 'ON' : 'OFF'}
                </span>
              </button>
              <button type="button" className="setting-row" onClick={() => setMuted((m) => !m)}>
                <span>快门与提示音效</span>
                <span className={`setting-state ${!muted ? 'on' : ''}`}>
                  {muted ? '静音' : '开启'}
                </span>
              </button>
              <button
                type="button"
                className="setting-row"
                onClick={() => {
                  setSettingsOpen(false);
                  fileInputRef.current?.click();
                }}
              >
                <span>相册多图批量套色</span>
                <span className="setting-state">支持多选 1:1</span>
              </button>
              <button
                type="button"
                className="setting-row"
                onClick={() => {
                  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
                    navigator.serviceWorker.controller.postMessage({ type: 'PRECACHE_ALL' });
                    setOfflineCached(true);
                    showToast('已离线缓存 35 款滤镜，断网也可拍照');
                  } else {
                    showToast('线上 HTTPS 版本已自动开启离线拍照缓存');
                  }
                }}
              >
                <span>PWA 离线拍照</span>
                <span className={`setting-state ${offlineCached ? 'on' : ''}`}>
                  {offlineCached ? '35 款已就绪' : '线上自动开启'}
                </span>
              </button>
              <button
                type="button"
                className="setting-row"
                onClick={() => {
                  setSettingsOpen(false);
                  loadSamplePhoto(activeSampleId);
                }}
              >
                <span>用内置样张试色</span>
                <span className="setting-state">人像/街景/夜景</span>
              </button>
              <button
                type="button"
                className="setting-row desktop-only"
                onClick={() => setStudioWide((w) => !w)}
              >
                <span>桌面宽屏视图</span>
                <span className={`setting-state ${studioWide ? 'on' : ''}`}>
                  {studioWide ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>
          )}
        </header>

        {/* ===== Expansive WYSIWYG Viewfinder ===== */}
        <main
          ref={stageRef}
          className="viewfinder-stage"
          onPointerDown={(e) => {
            if (settingsOpen) setSettingsOpen(false);
            if (splitDragRef.current || evTrackDragRef.current) return;
            const target = e.target as HTMLElement;
            if (
              target.closest('button') ||
              target.closest('input') ||
              target.closest('.split-line') ||
              target.closest('.af-ev-track') ||
              target.closest('.camera-fallback') ||
              target.closest('.countdown-overlay')
            ) {
              return;
            }
            pointerStartRef.current = {
              x: e.clientX,
              y: e.clientY,
              startEV: recipe.exposureEV,
              moved: false,
              draggingEV: false,
            };
            if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = window.setTimeout(() => {
              if (pointerStartRef.current && !pointerStartRef.current.moved) {
                setHoldingOriginal(true);
              }
            }, 240);
          }}
          onPointerMove={(e) => {
            if (splitDragRef.current && canvasBox && stageRef.current) {
              const sr = stageRef.current.getBoundingClientRect();
              const relX = (e.clientX - sr.left - canvasBox.left) / Math.max(1, canvasBox.width);
              setSplitPos(Math.max(0.05, Math.min(0.95, relX)));
              return;
            }
            const start = pointerStartRef.current;
            if (!start) return;
            const dx = e.clientX - start.x;
            const dy = e.clientY - start.y;
            if (Math.hypot(dx, dy) > 10) {
              start.moved = true;
              if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
            }
            // iPhone Camera ergonomics: vertical drag while AF focus box is visible smoothly adjusts EV!
            if (afFocus.visible && (start.draggingEV || (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx) * 1.35))) {
              start.draggingEV = true;
              const deltaEV = (-dy / 130) * 2.0;
              const nextEV = Math.max(-2.0, Math.min(2.0, Math.round((start.startEV + deltaEV) * 10) / 10));
              patchRecipe({ exposureEV: nextEV });
              scheduleAfHide(3400);
            }
          }}
          onPointerUp={(e) => {
            if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
            if (splitDragRef.current) {
              splitDragRef.current = false;
              return;
            }
            if (holdingOriginal) {
              setHoldingOriginal(false);
              pointerStartRef.current = null;
              return;
            }
            const start = pointerStartRef.current;
            pointerStartRef.current = null;
            if (!start || start.draggingEV) return;

            const dx = e.clientX - start.x;
            const dy = e.clientY - start.y;
            if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
              stepFilter(dx < 0 ? 1 : -1);
            } else if (!start.moved && stageRef.current) {
              const rect = stageRef.current.getBoundingClientRect();
              const xPct = ((e.clientX - rect.left) / rect.width) * 100;
              const yPct = ((e.clientY - rect.top) / rect.height) * 100;
              triggerAfFocus(xPct, yPct, 3600);
              ensureCameraAlive();
            }
          }}
          onPointerCancel={() => {
            if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
            splitDragRef.current = false;
            pointerStartRef.current = null;
            setHoldingOriginal(false);
          }}
        >
          {/* Front Screen Fill Light Preview Ring */}
          {mode === 'camera' && facingMode === 'user' && fillLight !== 'off' && (
            <div className={`fill-light-ring ${fillLight}`} />
          )}

          <div className="vf-top-hud">
            <div className="pixel-pill glass-pill mono">
              <span className={`pixel-dot ${pixelTelemetry.isLive ? 'live' : ''}`} />
              <span>{pixelTelemetry.label}</span>
            </div>

            {mode === 'photo' && sourcePhoto?.isSample && (
              <div className="sample-switcher glass-pill">
                {SAMPLES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`sample-chip ${activeSampleId === s.id ? 'active' : ''}`}
                    onClick={() => loadSamplePhoto(s.id)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {recipe.showHistogram && <HistogramOverlay data={histData} />}

          {/* Live WebGL2 Canvas wrapped in WYSIWYG Film Border Frame */}
          <div className="viewfinder-canvas-wrap">
            <div className={`live-border-frame ${recipe.filmBorder}`}>
              <div className="live-border-canvas-slot">
                <canvas ref={canvasRef} className="viewfinder-canvas" />
              </div>

              {recipe.filmBorder === 'white-classic' && (
                <div className="live-border-caption white-classic">
                  <span style={{ fontWeight: 600 }}>{activeLutEntry ? activeLutEntry.zh : '原图直出'}</span>
                  <span className="mono" style={{ color: '#858994', fontSize: 9 }}>
                    junesong685 · {borderDateStr}
                  </span>
                </div>
              )}

              {recipe.filmBorder === 'film-black' && (
                <div className="live-border-caption film-black">
                  <span>JUNECAM 35MM · {activeLutEntry ? activeLutEntry.code : 'ORIG'}</span>
                  <span style={{ opacity: 0.72 }}>{borderDateStr}</span>
                </div>
              )}

              {recipe.filmBorder === 'polaroid' && (
                <div className="live-border-caption polaroid">
                  <span style={{ fontSize: 11.5, fontWeight: 600 }}>
                    {activeLutEntry ? activeLutEntry.zh : '原图直出'}
                  </span>
                  <span className="mono" style={{ fontSize: 9, color: '#7d8088' }}>
                    junesong685 · {borderDateStr}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Canvas-Aligned Grid, Live Date Stamp & A/B Split Divider */}
          {canvasBox && (mode === 'photo' || cameraState === 'active') && (
            <div
              style={{
                position: 'absolute',
                left: canvasBox.left,
                top: canvasBox.top,
                width: canvasBox.width,
                height: canvasBox.height,
                pointerEvents: 'none',
              }}
            >
              {recipe.showGrid && <div className="vf-grid" />}

              {dateStampPreview && !holdingOriginal && (
                <div
                  className={`date-stamp-preview ${recipe.dateStyle}`}
                  style={{
                    fontSize: dateStampPreview.fontSize,
                    right: dateStampPreview.right,
                    bottom: dateStampPreview.bottom,
                  }}
                >
                  {dateStampPreview.text}
                </div>
              )}

              {splitEnabled && (
                <>
                  <span className="split-tag" style={{ left: 10 }}>
                    原图
                  </span>
                  <span className="split-tag" style={{ right: 10 }}>
                    {activeLutEntry ? activeLutEntry.zh : '原图'}
                  </span>
                  <div
                    className="split-line"
                    style={{ left: `${splitPos * 100}%`, pointerEvents: 'auto' }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      splitDragRef.current = true;
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    }}
                  >
                    <div className="split-knob glass-pill">
                      <Columns2 size={14} />
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Tap-to-Focus Reticle + Attached iPhone-Style Vertical Sun EV Slider */}
          <div
            className={`af-box ${afFocus.visible ? 'locked' : ''}`}
            style={{ left: `${afFocus.x}%`, top: `${afFocus.y}%` }}
          >
            {afFocus.visible && (
              <>
                <button
                  type="button"
                  className="af-ev-readout"
                  style={{ pointerEvents: 'auto', cursor: 'pointer' }}
                  title="轻点归零曝光"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (recipe.exposureEV !== 0) {
                      patchRecipe({ exposureEV: 0 });
                      showSwipeHud('曝光已归零 0.0 EV');
                      scheduleAfHide(2200);
                    }
                  }}
                >
                  {recipe.exposureEV > 0
                    ? `+${recipe.exposureEV.toFixed(1)} EV`
                    : `${recipe.exposureEV.toFixed(1)} EV`}
                </button>
                <div
                  className={`af-ev-track ${afFocus.x > 74 ? 'side-left' : 'side-right'}`}
                  aria-label="上下拖动调节曝光补偿"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    evTrackDragRef.current = { startY: e.clientY, startEV: recipe.exposureEV };
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    scheduleAfHide(5000);
                  }}
                  onPointerMove={(e) => {
                    if (!evTrackDragRef.current) return;
                    e.stopPropagation();
                    const dy = e.clientY - evTrackDragRef.current.startY;
                    const delta = (-dy / 100) * 2.0;
                    const nextEV = Math.max(
                      -2.0,
                      Math.min(2.0, Math.round((evTrackDragRef.current.startEV + delta) * 10) / 10)
                    );
                    patchRecipe({ exposureEV: nextEV });
                    scheduleAfHide(4000);
                  }}
                  onPointerUp={(e) => {
                    e.stopPropagation();
                    evTrackDragRef.current = null;
                    scheduleAfHide(3200);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    patchRecipe({ exposureEV: 0 });
                    showSwipeHud('曝光归零 0.0 EV');
                  }}
                >
                  <div className="af-ev-rail">
                    <div className="af-ev-sun" style={{ top: `${sunTopPct}%` }}>
                      <Sun size={13} />
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Self-Timer Countdown Overlay */}
          {countdownLeft !== null && (
            <div className="countdown-overlay" onClick={cancelCountdown}>
              <div key={countdownLeft} className="countdown-num glass-pill">
                {countdownLeft}
              </div>
              <button type="button" className="mini-pill-btn glass-pill" style={{ color: '#fff' }}>
                轻点取消倒计时
              </button>
            </div>
          )}

          {holdingOriginal && <div className="swipe-hud glass-pill">原图（松手恢复滤镜）</div>}
          {!holdingOriginal && swipeHud && <div className="swipe-hud glass-pill">{swipeHud}</div>}

          {batchProgress && (
            <div className="batch-progress-pill glass-pill" role="status">
              <Loader2 size={14} color="var(--accent-amber)" style={{ animation: 'spin 0.9s linear infinite' }} />
              <span>
                批量 1:1 套色中 {batchProgress.done}/{batchProgress.total} · {batchProgress.lutLabel}
              </span>
            </div>
          )}

          {mode === 'camera' && cameraState !== 'active' && (
            <div className="camera-fallback">
              <div className="fallback-card glass-pill">
                {cameraState === 'starting' ? (
                  <>
                    <Loader2 size={28} color="var(--accent-amber)" style={{ animation: 'spin 0.9s linear infinite' }} />
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#fff' }}>正在开启实时取景镜头…</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      请在系统弹窗中允许使用摄像头
                    </div>
                  </>
                ) : (
                  <>
                    <Camera size={28} color="var(--accent-amber)" />
                    <div style={{ fontSize: 14, fontWeight: 700, color: '#fff' }}>实时镜头未就绪</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                      {cameraError || '点击下方重新授权镜头，或直接载入样张 / 手机原图体验 35 款 3D LUT 效果。'}
                    </div>
                    <button type="button" className="primary-cta" onClick={() => loadSamplePhoto(activeSampleId)}>
                      <Sparkles size={15} />
                      <span>先用样张体验 35 款滤镜</span>
                    </button>
                    <div className="secondary-cta-row">
                      <button type="button" className="secondary-cta" onClick={() => startCamera(facingMode)}>
                        <RefreshCw size={13} />
                        <span>重试镜头</span>
                      </button>
                      <button type="button" className="secondary-cta" onClick={() => nativeCamInputRef.current?.click()}>
                        <Camera size={13} />
                        <span>原相机直拍</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          <div className={`shutter-flash ${shutterFlash ? 'firing' : ''}`} />

          {(mode === 'photo' || cameraState === 'active') && recipe.filmBorder === 'none' && (
            <div className="vf-bottom-hud">
              <button
                type="button"
                className="active-filter-pill glass-pill"
                onClick={() => setLibOpen(true)}
                title="点击打开 35 款滤镜库"
              >
                <span className="mono" style={{ color: 'var(--accent-amber)', fontSize: 11 }}>
                  {activeLutIndex >= 0 ? String(activeLutIndex + 1).padStart(2, '0') : '00'}
                </span>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {activeLutEntry ? activeLutEntry.zh : '原图无滤镜'}
                </span>
                {activeLutEntry && recipe.lutStrength < 0.99 && (
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                    {Math.round(recipe.lutStrength * 100)}%
                  </span>
                )}
              </button>

              {mode === 'camera' && zoomSupport && (
                <div className="zoom-seg glass-pill">
                  {[0.5, 1, 2]
                    .filter((z) => z >= zoomSupport.min - 0.05 && z <= zoomSupport.max + 0.05)
                    .map((z) => (
                      <button
                        key={z}
                        type="button"
                        className={`zoom-btn ${Math.abs(zoomSupport.cur - z) < 0.2 ? 'active' : ''}`}
                        onClick={() => applyCameraZoom(z)}
                      >
                        {z}×
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}
        </main>

        {/* ===== Clean 2-Layer Camera Control Deck ===== */}
        <section className="control-deck">
          <div className="deck-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={deckTab === 'filter'}
              className={`deck-tab ${deckTab === 'filter' ? 'active' : ''}`}
              onClick={() => setDeckTab('filter')}
            >
              <span>滤镜</span>
              {recipe.lutId && <span className="tab-dot" />}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={deckTab === 'tone'}
              className={`deck-tab ${deckTab === 'tone' ? 'active' : ''}`}
              onClick={() => setDeckTab('tone')}
            >
              <span>调色</span>
              {hasToneActive && <span className="tab-dot" />}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={deckTab === 'texture'}
              className={`deck-tab ${deckTab === 'texture' ? 'active' : ''}`}
              onClick={() => setDeckTab('texture')}
            >
              <span>质感</span>
              {hasTextureActive && <span className="tab-dot" />}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={deckTab === 'frame'}
              className={`deck-tab ${deckTab === 'frame' ? 'active' : ''}`}
              onClick={() => setDeckTab('frame')}
            >
              <span>画幅·框</span>
              {hasFrameActive && <span className="tab-dot" />}
            </button>
          </div>

          <div className="deck-panel">
            {deckTab === 'filter' && (
              <>
                <div className="h-scroll-row">
                  {CATEGORIES.filter((c) => c.key !== 'fav' || favorites.length > 0).map((c) => (
                    <button
                      key={c.key}
                      type="button"
                      className={`cat-pill ${filterCat === c.key ? 'active' : ''}`}
                      onClick={() => setFilterCat(c.key)}
                    >
                      {c.key === 'all'
                        ? `全部 ${luts.length}`
                        : c.key === 'fav'
                          ? `常用 ${favorites.length}`
                          : c.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="cat-pill"
                    style={{ color: 'var(--accent-amber)' }}
                    onClick={() => cubeInputRef.current?.click()}
                  >
                    + 导入 .cube
                  </button>
                </div>

                <div className="film-strip" role="listbox" aria-label="35款胶片滤镜">
                  {filterCat === 'all' && (
                    <button
                      type="button"
                      role="option"
                      aria-selected={recipe.lutId === null}
                      className={`film-card ${recipe.lutId === null ? 'active' : ''}`}
                      onClick={() => selectLut(null)}
                    >
                      <div className="film-card-top">
                        <span>00</span>
                        <span>ORIG</span>
                      </div>
                      <div className="film-swatches">
                        <span style={{ background: '#262930' }} />
                        <span style={{ background: '#d6ae95' }} />
                        <span style={{ background: '#df8548' }} />
                        <span style={{ background: '#4a965a' }} />
                        <span style={{ background: '#4c94d8' }} />
                      </div>
                      <div className="film-code">原图</div>
                      <div className="film-zh">关闭滤镜</div>
                    </button>
                  )}

                  {visibleStripLuts.map(({ lut, num, isFav }) => {
                    const isSelected = recipe.lutId === lut.id;
                    return (
                      <button
                        key={lut.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        title={`${lut.zh}（长按或右键可收藏置顶）`}
                        className={`film-card ${isSelected ? 'active' : ''} ${isFav ? 'pinned-fav' : ''}`}
                        onPointerDown={() => {
                          cardLongPressRef.current.triggered = false;
                          if (cardLongPressRef.current.timer) {
                            window.clearTimeout(cardLongPressRef.current.timer);
                          }
                          cardLongPressRef.current.timer = window.setTimeout(() => {
                            cardLongPressRef.current.triggered = true;
                            toggleFavorite(lut.id);
                          }, 460);
                        }}
                        onPointerUp={() => {
                          if (cardLongPressRef.current.timer) {
                            window.clearTimeout(cardLongPressRef.current.timer);
                            cardLongPressRef.current.timer = null;
                          }
                        }}
                        onPointerMove={() => {
                          if (cardLongPressRef.current.timer) {
                            window.clearTimeout(cardLongPressRef.current.timer);
                            cardLongPressRef.current.timer = null;
                          }
                        }}
                        onPointerCancel={() => {
                          if (cardLongPressRef.current.timer) {
                            window.clearTimeout(cardLongPressRef.current.timer);
                            cardLongPressRef.current.timer = null;
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          toggleFavorite(lut.id);
                        }}
                        onClick={() => {
                          if (cardLongPressRef.current.triggered) {
                            cardLongPressRef.current.triggered = false;
                            return;
                          }
                          selectLut(lut.id);
                        }}
                      >
                        <div className="film-card-top">
                          <span>{String(num).padStart(2, '0')}</span>
                          {isFav ? (
                            <Star size={10} color="var(--accent-amber)" fill="var(--accent-amber)" />
                          ) : (
                            <span>{lut.size}³</span>
                          )}
                        </div>
                        <div className="film-swatches">
                          {lut.swatches.map((hex, i) => (
                            <span key={i} style={{ background: hex }} />
                          ))}
                        </div>
                        <div className="film-code">{lut.code}</div>
                        <div className="film-zh">{lut.zh}</div>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {deckTab === 'tone' && (
              <div className="panel-inner">
                <div className="inline-param-row">
                  <span className="param-label">滤镜浓度</span>
                  <input
                    type="range"
                    className="dial-range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={recipe.lutStrength}
                    onChange={(e) => patchRecipe({ lutStrength: parseFloat(e.target.value) })}
                  />
                  <span className="param-val">{Math.round(recipe.lutStrength * 100)}%</span>
                </div>
                <div className="inline-param-row">
                  <span className="param-label">曝光 EV</span>
                  <input
                    type="range"
                    className="dial-range"
                    min={-2}
                    max={2}
                    step={0.1}
                    value={recipe.exposureEV}
                    onChange={(e) => patchRecipe({ exposureEV: parseFloat(e.target.value) })}
                  />
                  <span className="param-val">
                    {recipe.exposureEV > 0 ? `+${recipe.exposureEV.toFixed(1)}` : recipe.exposureEV.toFixed(1)}
                  </span>
                </div>
                <WbShiftPad
                  wbAB={recipe.wbAB}
                  wbGM={recipe.wbGM}
                  onChange={(wbAB, wbGM) => patchRecipe({ wbAB, wbGM })}
                />
              </div>
            )}

            {deckTab === 'texture' && (
              <div className="panel-inner" style={{ gap: 6 }}>
                <div className="inline-param-row">
                  <span className="param-label">红晕</span>
                  <div className="chip-scroll">
                    {HALATION_OPTS.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        className={`opt-chip ${recipe.halation === o.value ? 'active' : ''}`}
                        onClick={() => patchRecipe({ halation: o.value })}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="inline-param-row">
                  <span className="param-label">暗角</span>
                  <div className="chip-scroll">
                    {VIGNETTE_OPTS.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        className={`opt-chip ${recipe.vignette === o.value ? 'active' : ''}`}
                        onClick={() => patchRecipe({ vignette: o.value })}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="inline-param-row">
                  <span className="param-label">柔焦</span>
                  <div className="chip-scroll">
                    {SOFT_OPTS.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        className={`opt-chip ${recipe.softFocus === o.value ? 'active' : ''}`}
                        onClick={() => patchRecipe({ softFocus: o.value })}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="inline-param-row">
                  <span className="param-label">颗粒</span>
                  <div className="chip-scroll">
                    {GRAIN_OPTS.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        className={`opt-chip ${recipe.grain === o.value ? 'active' : ''}`}
                        onClick={() => patchRecipe({ grain: o.value })}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="inline-param-row">
                  <span className="param-label">柔肤</span>
                  <div className="chip-scroll">
                    {SKIN_OPTS.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        className={`opt-chip ${recipe.skinSoften === o.value ? 'active' : ''}`}
                        onClick={() => patchRecipe({ skinSoften: o.value })}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {deckTab === 'frame' && (
              <div className="panel-inner" style={{ gap: 6 }}>
                <div className="inline-param-row">
                  <span className="param-label">边框</span>
                  <div className="chip-scroll">
                    {BORDER_OPTS.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        className={`opt-chip ${recipe.filmBorder === o.value ? 'active' : ''}`}
                        onClick={() => patchRecipe({ filmBorder: o.value })}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="inline-param-row">
                  <span className="param-label">画幅</span>
                  <div className="chip-scroll">
                    {ASPECT_CYCLE.map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={`opt-chip ${recipe.aspectRatio === r ? 'active' : ''}`}
                        onClick={() => patchRecipe({ aspectRatio: r })}
                      >
                        {ASPECT_LABELS[r]}
                      </button>
                    ))}
                    {recipe.aspectRatio !== 'original' && (
                      <button
                        type="button"
                        className="opt-chip active"
                        onClick={() =>
                          patchRecipe({
                            aspectFraming: (recipe.aspectFraming === 'crop' ? 'letterbox' : 'crop') as AspectFramingMode,
                          })
                        }
                      >
                        {recipe.aspectFraming === 'crop' ? '模式:裁切' : '模式:黑边'}
                      </button>
                    )}
                  </div>
                </div>
                <div className="inline-param-row">
                  <span className="param-label">日期印</span>
                  <div className="chip-scroll">
                    {DATE_FMT_OPTS.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        className={`opt-chip ${recipe.dateFormat === o.value ? 'active' : ''}`}
                        onClick={() => patchRecipe({ dateFormat: o.value })}
                      >
                        {o.label}
                      </button>
                    ))}
                    {recipe.dateFormat !== 'off' &&
                      DATE_STYLE_OPTS.map((o) => (
                        <button
                          key={o.value}
                          type="button"
                          className={`opt-chip ${recipe.dateStyle === o.value ? 'active' : ''}`}
                          onClick={() => patchRecipe({ dateStyle: o.value })}
                        >
                          {o.label}
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Universal 3-Spot Mobile Camera Shutter Bar */}
          <div className="shutter-bar">
            <div className="bar-left">
              <button
                type="button"
                className="roll-btn"
                title="已拍图库（持久化缓存，点进可回看、存相册、换滤镜）"
                onClick={() => setRollOpen(true)}
              >
                {filmRoll[0] ? <img src={filmRoll[0].thumbUrl} alt="最近成片" /> : <Film size={20} />}
                {pendingCount > 0 && <span className="roll-pending-ring" />}
                {filmRoll.length > 0 && <span className="roll-badge">{filmRoll.length}</span>}
              </button>
            </div>

            <button
              type="button"
              className={`shutter-btn ${mode === 'photo' ? 'edit-mode' : ''}`}
              aria-label={mode === 'camera' ? '按下快门连续拍摄存入左下角图库' : '1:1 存入左下角图库'}
              onClick={handleShutterPress}
            >
              <div className="shutter-core">
                {countdownLeft !== null ? (
                  <span className="mono" style={{ fontSize: 18, fontWeight: 700 }}>
                    {countdownLeft}
                  </span>
                ) : mode === 'photo' ? (
                  <Check size={24} strokeWidth={2.6} />
                ) : null}
              </div>
            </button>

            <div className="bar-right">
              <button
                type="button"
                className="circle-action-btn"
                title="从相册选 1 张修图，或多选批量 1:1 套色"
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus size={19} />
              </button>

              {mode === 'camera' ? (
                <button
                  type="button"
                  className="circle-action-btn"
                  title="切换前后镜头"
                  onClick={() => setFacingMode((f) => (f === 'environment' ? 'user' : 'environment'))}
                >
                  <SwitchCamera size={19} />
                </button>
              ) : (
                <button
                  type="button"
                  className="circle-action-btn"
                  title="回到实时相机"
                  onClick={() => setMode('camera')}
                >
                  <Camera size={19} />
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Full 35-Filter Library Sheet */}
        <LutLibrarySheet
          open={libOpen}
          luts={luts}
          favorites={favorites}
          activeLutId={recipe.lutId}
          onSelectLut={(id) => selectLut(id, true)}
          onToggleFavorite={toggleFavorite}
          onImportCustomLut={handleCustomLutFile}
          onClose={() => setLibOpen(false)}
        />

        {/* Persistent Film Roll Gallery + Full-Screen Lightbox */}
        <FilmRollSheet
          open={rollOpen}
          shots={filmRoll}
          pendingCount={pendingCount}
          luts={luts}
          onReDevelop={async (shot) => {
            try {
              const photo =
                shot.sourcePhoto ??
                (await decodePhotoFromBlob(shot.sourceBlob, shot.sourceName, `redev-${shot.id}`, false));
              setSourcePhoto(photo);
              setRecipe({ ...DEFAULT_RECIPE, ...shot.recipe });
              setMode('photo');
              showToast('已载入原始底片，可无损换滤镜重新保存');
            } catch (err) {
              console.error(err);
              showToast('底片读取失败', false);
            }
          }}
          onDownload={(shot) => {
            triggerBlobDownload(shot.outputUrl, shot.name);
            showToast(`正在下载 ${shot.name}`);
          }}
          onShare={handleShareShot}
          onShareAll={handleShareAllShots}
          onDelete={(id) => {
            setFilmRoll((prev) => {
              const target = prev.find((s) => s.id === id);
              if (target) {
                URL.revokeObjectURL(target.thumbUrl);
                URL.revokeObjectURL(target.outputUrl);
              }
              return prev.filter((s) => s.id !== id);
            });
            deleteShotFromDb(id);
          }}
          onClearAll={() => {
            setFilmRoll((prev) => {
              prev.forEach((s) => {
                URL.revokeObjectURL(s.thumbUrl);
                URL.revokeObjectURL(s.outputUrl);
              });
              return [];
            });
            clearAllShotsFromDb();
            showToast('已清空本地缓存图库');
          }}
          onClose={() => {
            setRollOpen(false);
            ensureCameraAlive();
          }}
        />

        {toast && (
          <div className="toast-banner glass-pill" role="status">
            {toast.ok !== false && <Check size={14} color="var(--accent-green)" />}
            <span>{toast.text}</span>
          </div>
        )}
      </div>
    </div>
  );
}
