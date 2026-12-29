export type LutCategory = 'all' | 'fav' | 'portrait' | 'fuji' | 'kodak' | 'ricoh' | 'leica' | 'mood' | 'bw';

export interface LutEntry {
  id: string;
  title: string;
  zh: string;
  en: string;
  code: string;
  category: Exclude<LutCategory, 'all' | 'fav'>;
  bw: boolean;
  desc: string;
  scene: string;
  size: number;
  file: string;
  swatches: string[];
  isCustom?: boolean;
}

export interface LutManifest {
  name: string;
  version: number;
  count: number;
  luts: LutEntry[];
}

export interface LoadedLut3D {
  id: string;
  size: number;
  /** RGB uint8 array of length size^3 * 3, R fastest, G middle, B slowest */
  data: Uint8Array;
}

export type GrainMode =
  | 'off'
  | 'fuji-low'
  | 'fuji-mid'
  | 'fuji-high'
  | 'hp5-low'
  | 'hp5-mid'
  | 'hp5-high';

export type SoftFocusMode =
  | 'off'
  | 'white-low'
  | 'white-mid'
  | 'white-strong'
  | 'black-low'
  | 'black-mid'
  | 'black-strong';

export type SkinSoftenMode = 'off' | 'low' | 'mid' | 'high';

export type HalationMode = 'off' | 'low' | 'mid' | 'strong';

export type VignetteMode = 'off' | 'low' | 'mid' | 'strong';

export type FilmBorderMode = 'none' | 'white-classic' | 'film-black' | 'polaroid';

export type TimerSeconds = 0 | 3 | 10;

export type FillLightMode = 'off' | 'cool-white' | 'warm-pink';

export type DateStampFormat =
  | 'off'
  | 'yy-mm-dd'
  | 'dd-mm-yy'
  | 'mm-dd-yy'
  | 'yy-mm-dd-time';

export type DateStampStyle = 'orange-glow' | 'film-red' | 'vintage-white';

export type AspectRatioMode = 'original' | '3:2' | '4:5' | '1:1' | '16:9' | '2.35:1' | '65:24';

export type AspectFramingMode = 'crop' | 'letterbox';

export type ExportFormat = 'jpeg98' | 'png-lossless';

export interface FilmRecipe {
  /** Selected LUT id, or null for OFF (Original) */
  lutId: string | null;
  /** 0.0 to 1.0 */
  lutStrength: number;
  /** -2.0 to +2.0 EV */
  exposureEV: number;
  /** White balance shift: -6 (Cool Blue) to +6 (Warm Amber) */
  wbAB: number;
  /** Tint shift: -6 (Magenta) to +6 (Green) */
  wbGM: number;
  grain: GrainMode;
  softFocus: SoftFocusMode;
  halation: HalationMode;
  vignette: VignetteMode;
  skinSoften: SkinSoftenMode;
  dateFormat: DateStampFormat;
  dateStyle: DateStampStyle;
  aspectRatio: AspectRatioMode;
  aspectFraming: AspectFramingMode;
  filmBorder: FilmBorderMode;
  /** Viewfinder-only aids (never baked into exported photo) */
  zebra: boolean;
  showGrid: boolean;
  showHistogram: boolean;
}

export interface PhotoExifMeta {
  rawExifSegment: Uint8Array | null;
  dateTimeOriginal: Date | null;
  cameraModel?: string;
  focalLength?: string;
  fNumber?: string;
  exposureTime?: string;
  iso?: string;
}

export interface SourcePhoto {
  id: string;
  name: string;
  image: HTMLImageElement;
  objectUrl: string;
  /** Original raw file/capture blob preserved for IndexedDB caching & lossless re-developing */
  rawBlob?: Blob;
  naturalWidth: number;
  naturalHeight: number;
  fileSizeBytes: number | null;
  mimeType: string;
  exif: PhotoExifMeta;
  isSample?: boolean;
  mirrorX?: boolean;
}

export interface FilmRollShot {
  id: string;
  createdAt: number;
  name: string;
  thumbUrl: string;
  /** Lazy-hydrated or live source photo for non-destructive re-developing */
  sourcePhoto?: SourcePhoto;
  /** Stored original raw blob (persisted in IndexedDB) */
  sourceBlob: Blob;
  sourceName: string;
  sourceWidth: number;
  sourceHeight: number;
  sourceMime: string;
  recipe: FilmRecipe;
  outputWidth: number;
  outputHeight: number;
  exportFormat: ExportFormat;
  outputBytes: number;
  outputUrl: string;
  blob: Blob;
}

export const DEFAULT_RECIPE: FilmRecipe = {
  lutId: 'new-cold-portrait',
  lutStrength: 1.0,
  exposureEV: 0,
  wbAB: 0,
  wbGM: 0,
  grain: 'off',
  softFocus: 'off',
  halation: 'off',
  vignette: 'off',
  skinSoften: 'off',
  dateFormat: 'off',
  dateStyle: 'orange-glow',
  aspectRatio: 'original',
  aspectFraming: 'crop',
  filmBorder: 'none',
  zebra: false,
  showGrid: true,
  showHistogram: false,
};
