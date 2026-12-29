import { LoadedLut3D, LutEntry } from '../types/film';

const lutCache = new Map<string, LoadedLut3D>();
const inflight = new Map<string, Promise<LoadedLut3D>>();

/**
 * Load a binary `.lut3d` file (`L3D` magic + 1 byte size + size^3 * 3 uint8 RGB).
 */
export async function loadLut3D(entry: LutEntry): Promise<LoadedLut3D> {
  const existing = lutCache.get(entry.id);
  if (existing) return existing;

  const pending = inflight.get(entry.id);
  if (pending) return pending;

  const promise = (async () => {
    const res = await fetch(`./${entry.file}`);
    if (!res.ok) {
      throw new Error(`Failed to load LUT ${entry.id} (${res.status})`);
    }
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length < 4 || bytes[0] !== 0x4c || bytes[1] !== 0x33 || bytes[2] !== 0x44) {
      throw new Error(`Invalid .lut3d header for ${entry.id}`);
    }
    const size = bytes[3];
    const expected = 4 + size * size * size * 3;
    if (bytes.length !== expected) {
      throw new Error(`Corrupt .lut3d length for ${entry.id}: ${bytes.length} vs ${expected}`);
    }
    const loaded: LoadedLut3D = {
      id: entry.id,
      size,
      data: bytes.subarray(4),
    };
    lutCache.set(entry.id, loaded);
    return loaded;
  })();

  inflight.set(entry.id, promise);
  try {
    return await promise;
  } finally {
    inflight.delete(entry.id);
  }
}

export function registerCustomLut(loaded: LoadedLut3D): void {
  lutCache.set(loaded.id, loaded);
}

/**
 * Parse a standard Adobe/Resolve `.cube` 3D LUT file (16^3, 17^3, 32^3, 33^3, 65^3).
 */
export function parseCubeFile(text: string, filename: string): { entry: LutEntry; lut: LoadedLut3D } {
  const lines = text.split(/\r?\n/);
  let size = 0;
  let title = filename.replace(/\.cube$/i, '').trim() || 'Custom LUT';
  let dMin: [number, number, number] = [0, 0, 0];
  let dMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.toUpperCase().startsWith('TITLE')) {
      const match = line.match(/TITLE\s+"?([^"]+)"?/i);
      if (match?.[1]) title = match[1].trim();
      continue;
    }
    if (line.toUpperCase().startsWith('LUT_3D_SIZE')) {
      size = parseInt(line.split(/\s+/)[1], 10);
      continue;
    }
    if (line.toUpperCase().startsWith('DOMAIN_MIN')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length >= 3) dMin = [parts[0], parts[1], parts[2]];
      continue;
    }
    if (line.toUpperCase().startsWith('DOMAIN_MAX')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length >= 3) dMax = [parts[0], parts[1], parts[2]];
      continue;
    }
    if (/^[+-]?\d/.test(line) || line.startsWith('.')) {
      const parts = line.split(/\s+/);
      if (parts.length >= 3) {
        const r = parseFloat(parts[0]);
        const g = parseFloat(parts[1]);
        const b = parseFloat(parts[2]);
        if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
          values.push(r, g, b);
        }
      }
    }
  }

  if (size < 2 || size > 65) {
    throw new Error('不支持或缺少 LUT_3D_SIZE（支持 16³ / 17³ / 32³ / 33³ / 65³ .cube 文件）');
  }
  const expected = size * size * size * 3;
  if (values.length < expected) {
    throw new Error(`LUT 数据行数不足：期望 ${size * size * size} 行，实际 ${Math.floor(values.length / 3)} 行`);
  }

  const data = new Uint8Array(expected);
  for (let i = 0; i < expected; i += 3) {
    const rn = (values[i] - dMin[0]) / (dMax[0] - dMin[0] || 1);
    const gn = (values[i + 1] - dMin[1]) / (dMax[1] - dMin[1] || 1);
    const bn = (values[i + 2] - dMin[2]) / (dMax[2] - dMin[2] || 1);
    data[i] = Math.max(0, Math.min(255, Math.round(rn * 255)));
    data[i + 1] = Math.max(0, Math.min(255, Math.round(gn * 255)));
    data[i + 2] = Math.max(0, Math.min(255, Math.round(bn * 255)));
  }

  const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const lut: LoadedLut3D = { id, size, data };
  const swatches = sampleSwatches(lut);
  const entry: LutEntry = {
    id,
    title,
    zh: title,
    en: title,
    code: 'CUBE',
    category: 'mood',
    bw: false,
    desc: `自定义导入 ${size}³ 3D LUT`,
    scene: '自定义滤镜',
    size,
    file: '',
    swatches,
    isCustom: true,
  };
  registerCustomLut(lut);
  return { entry, lut };
}

/**
 * Parse a 64 MiB `.YF4` (ZYF4 256^3 YCbCr) LUT file directly in the browser into a 33^3 RGB LUT.
 */
export function parseYf4File(buffer: ArrayBuffer, filename: string): { entry: LutEntry; lut: LoadedLut3D } {
  const bytes = new Uint8Array(buffer);
  if (
    bytes.length < 512 + 256 * 256 * 256 * 4 ||
    bytes[0] !== 0x5a ||
    bytes[1] !== 0x59 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x34
  ) {
    throw new Error('不是有效的 64 MiB ZYF4 (.YF4) LUT 文件');
  }
  const titleBytes = bytes.subarray(0x30, 0x60);
  const zeroIdx = titleBytes.indexOf(0);
  const decodedTitle = new TextDecoder()
    .decode(zeroIdx >= 0 ? titleBytes.subarray(0, zeroIdx) : titleBytes)
    .trim();
  const title = decodedTitle || filename.replace(/\.yf4$/i, '');

  const table = bytes.subarray(512);
  const size = 33;
  const data = new Uint8Array(size * size * size * 3);

  let ptr = 0;
  for (let bi = 0; bi < size; bi++) {
    const b = (bi * 255) / (size - 1);
    for (let gi = 0; gi < size; gi++) {
      const g = (gi * 255) / (size - 1);
      for (let ri = 0; ri < size; ri++) {
        const r = (ri * 255) / (size - 1);
        const y = Math.max(0, Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
        const cb = Math.max(0, Math.min(255, Math.round(128 - 0.168736 * r - 0.331264 * g + 0.5 * b)));
        const cr = Math.max(0, Math.min(255, Math.round(128 + 0.5 * r - 0.418688 * g - 0.081312 * b)));
        const off = (((cr << 8) | cb) << 8 | y) * 4;
        const yo = table[off];
        const cbo = table[off + 1] - 128;
        const cro = table[off + 2] - 128;
        data[ptr++] = Math.max(0, Math.min(255, Math.round(yo + 1.402 * cro)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(yo - 0.344136 * cbo - 0.714136 * cro)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(yo + 1.772 * cbo)));
      }
    }
  }

  const id = `custom-yf4-${Date.now()}`;
  const lut: LoadedLut3D = { id, size, data };
  const entry: LutEntry = {
    id,
    title,
    zh: title,
    en: title,
    code: 'YF4',
    category: 'mood',
    bw: false,
    desc: '自定义导入 .YF4 33³ 3D LUT',
    scene: '自定义滤镜',
    size,
    file: '',
    swatches: sampleSwatches(lut),
    isCustom: true,
  };
  registerCustomLut(lut);
  return { entry, lut };
}

function sampleSwatches(lut: LoadedLut3D): string[] {
  const probes: [number, number, number][] = [
    [36, 40, 48],
    [216, 174, 150],
    [228, 128, 64],
    [72, 152, 88],
    [76, 148, 218],
  ];
  const N = lut.size;
  return probes.map(([r, g, b]) => {
    const ri = Math.round((r / 255) * (N - 1));
    const gi = Math.round((g / 255) * (N - 1));
    const bi = Math.round((b / 255) * (N - 1));
    const off = ((bi * N + gi) * N + ri) * 3;
    const hr = lut.data[off].toString(16).padStart(2, '0');
    const hg = lut.data[off + 1].toString(16).padStart(2, '0');
    const hb = lut.data[off + 2].toString(16).padStart(2, '0');
    return `#${hr}${hg}${hb}`;
  });
}
