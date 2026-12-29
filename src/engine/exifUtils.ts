import { PhotoExifMeta } from '../types/film';

/**
 * Extract raw JPEG APP1 Exif segment + human-readable EXIF fields (date, camera model, aperture, shutter, ISO)
 * so we can:
 *  1) Automatically stamp the real capture date in Date Stamp mode
 *  2) Losslessly copy the original EXIF/GPS/Makernote APP1 block into the exported JPEG (with Orientation normalized to 1)
 */
export function parseJpegExif(buffer: ArrayBuffer): PhotoExifMeta {
  const empty: PhotoExifMeta = { rawExifSegment: null, dateTimeOriginal: null };
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return empty;
  }

  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9) break; // SOS or EOI
    const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (segLen < 2 || offset + 2 + segLen > bytes.length) break;

    // APP1 = 0xE1, header "Exif\0\0"
    if (
      marker === 0xe1 &&
      segLen >= 14 &&
      bytes[offset + 4] === 0x45 &&
      bytes[offset + 5] === 0x78 &&
      bytes[offset + 6] === 0x69 &&
      bytes[offset + 7] === 0x66 &&
      bytes[offset + 8] === 0x00 &&
      bytes[offset + 9] === 0x00
    ) {
      // Copy complete APP1 segment (including FF E1 + length + payload)
      const rawSeg = bytes.slice(offset, offset + 2 + segLen);
      const parsed = parseTiffExif(rawSeg, 10);
      return {
        rawExifSegment: rawSeg,
        ...parsed,
      };
    }

    offset += 2 + segLen;
  }

  return empty;
}

function parseTiffExif(
  seg: Uint8Array,
  tiffStart: number
): Omit<PhotoExifMeta, 'rawExifSegment'> {
  const result: Omit<PhotoExifMeta, 'rawExifSegment'> = {
    dateTimeOriginal: null,
  };
  if (tiffStart + 8 > seg.length) return result;

  const le = seg[tiffStart] === 0x49 && seg[tiffStart + 1] === 0x49; // 'II'
  const view = new DataView(seg.buffer, seg.byteOffset, seg.byteLength);

  const u16 = (pos: number) =>
    pos + 2 <= seg.length ? view.getUint16(pos, le) : 0;
  const u32 = (pos: number) =>
    pos + 4 <= seg.length ? view.getUint32(pos, le) : 0;

  const readAscii = (valOffset: number, count: number): string => {
    const start = tiffStart + valOffset;
    if (start < 0 || start + count > seg.length) return '';
    let s = '';
    for (let i = 0; i < count; i++) {
      const c = seg[start + i];
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s.trim();
  };

  const readRational = (valOffset: number): number | null => {
    const start = tiffStart + valOffset;
    if (start < 0 || start + 8 > seg.length) return null;
    const num = u32(start);
    const den = u32(start + 4);
    if (!den) return null;
    return num / den;
  };

  const ifd0Offset = u32(tiffStart + 4);
  let exifIfdOffset = 0;

  const scanIfd = (ifdPos: number, isExifSub: boolean) => {
    const absPos = tiffStart + ifdPos;
    if (absPos + 2 > seg.length) return;
    const entries = u16(absPos);
    for (let i = 0; i < entries; i++) {
      const entryPos = absPos + 2 + i * 12;
      if (entryPos + 12 > seg.length) break;
      const tag = u16(entryPos);
      const type = u16(entryPos + 2);
      const count = u32(entryPos + 4);
      const valOrOff = u32(entryPos + 8);

      if (!isExifSub) {
        if (tag === 0x0112 && type === 3) {
          // Normalize Orientation tag to 1 in our copy so exported pixels (already upright) display cleanly
          view.setUint16(entryPos + 8, 1, le);
        } else if (tag === 0x0110 && type === 2) {
          result.cameraModel = readAscii(valOrOff, count);
        } else if (tag === 0x0132 && type === 2 && !result.dateTimeOriginal) {
          result.dateTimeOriginal = parseExifDate(readAscii(valOrOff, count));
        } else if (tag === 0x8769) {
          exifIfdOffset = valOrOff;
        }
      } else {
        if (tag === 0x9003 && type === 2) {
          result.dateTimeOriginal = parseExifDate(readAscii(valOrOff, count));
        } else if (tag === 0x829d && type === 5) {
          const f = readRational(valOrOff);
          if (f && f > 0) result.fNumber = `f/${Number(f.toFixed(1))}`;
        } else if (tag === 0x829a && type === 5) {
          const t = readRational(valOrOff);
          if (t && t > 0) {
            result.exposureTime = t >= 1 ? `${t.toFixed(1)}s` : `1/${Math.round(1 / t)}s`;
          }
        } else if (tag === 0x920a && type === 5) {
          const fl = readRational(valOrOff);
          if (fl && fl > 0) result.focalLength = `${Math.round(fl)}mm`;
        } else if (tag === 0x8827 && type === 3) {
          const iso = u16(entryPos + 8);
          if (iso > 0) result.iso = `ISO ${iso}`;
        }
      }
    }
  };

  scanIfd(ifd0Offset, false);
  if (exifIfdOffset > 0) {
    scanIfd(exifIfdOffset, true);
  }
  return result;
}

function parseExifDate(raw: string): Date | null {
  // Format: "YYYY:MM:DD HH:MM:SS"
  const m = raw.match(/(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6])
  );
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Losslessly splice the original JPEG APP1 EXIF segment right after SOI (FF D8) of an exported JPEG Blob.
 */
export async function injectJpegExif(jpegBlob: Blob, rawExifSegment: Uint8Array | null): Promise<Blob> {
  if (!rawExifSegment || rawExifSegment.length < 12) return jpegBlob;
  const buf = await jpegBlob.arrayBuffer();
  const out = new Uint8Array(buf);
  if (out.length < 4 || out[0] !== 0xff || out[1] !== 0xd8) return jpegBlob;

  // Preserve any existing JFIF APP0 segment if present, then insert EXIF APP1
  let insertPos = 2;
  if (out[2] === 0xff && out[3] === 0xe0) {
    const app0Len = (out[4] << 8) | out[5];
    insertPos = 2 + 2 + app0Len;
  }

  const merged = new Uint8Array(out.length + rawExifSegment.length);
  merged.set(out.subarray(0, insertPos), 0);
  merged.set(rawExifSegment, insertPos);
  merged.set(out.subarray(insertPos), insertPos + rawExifSegment.length);
  return new Blob([merged], { type: 'image/jpeg' });
}
