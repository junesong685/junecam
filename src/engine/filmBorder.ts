import { FilmBorderMode } from '../types/film';

export interface BorderGeometry {
  padTop: number;
  padRight: number;
  padBottom: number;
  padLeft: number;
  totalW: number;
  totalH: number;
}

/**
 * Compute outer border padding around a 1:1 native photo (NEVER shrinks photo pixels!).
 */
export function computeBorderGeometry(
  photoW: number,
  photoH: number,
  border: FilmBorderMode
): BorderGeometry {
  if (border === 'none') {
    return { padTop: 0, padRight: 0, padBottom: 0, padLeft: 0, totalW: photoW, totalH: photoH };
  }
  const shortSide = Math.min(photoW, photoH);
  if (border === 'polaroid') {
    const side = Math.max(16, Math.round(shortSide * 0.058));
    const top = Math.max(16, Math.round(shortSide * 0.062));
    const bottom = Math.max(48, Math.round(shortSide * 0.21));
    return {
      padTop: top,
      padRight: side,
      padBottom: bottom,
      padLeft: side,
      totalW: photoW + side * 2,
      totalH: photoH + top + bottom,
    };
  }
  if (border === 'film-black') {
    const side = Math.max(14, Math.round(shortSide * 0.048));
    const top = Math.max(18, Math.round(shortSide * 0.064));
    const bottom = Math.max(26, Math.round(shortSide * 0.092));
    return {
      padTop: top,
      padRight: side,
      padBottom: bottom,
      padLeft: side,
      totalW: photoW + side * 2,
      totalH: photoH + top + bottom,
    };
  }
  // white-classic
  const side = Math.max(14, Math.round(shortSide * 0.052));
  const top = side;
  const bottom = Math.max(32, Math.round(shortSide * 0.115));
  return {
    padTop: top,
    padRight: side,
    padBottom: bottom,
    padLeft: side,
    totalW: photoW + side * 2,
    totalH: photoH + top + bottom,
  };
}

/**
 * Wrap a 1:1 developed photo canvas in a museum / 35mm / Polaroid film border
 * while preserving 100% of original photo pixels untouched.
 */
export function applyFilmBorderCanvas(options: {
  photoCanvas: HTMLCanvasElement;
  border: FilmBorderMode;
  lutLabel: string;
  lutCode: string;
  date: Date;
}): HTMLCanvasElement {
  const { photoCanvas, border, lutLabel, lutCode, date } = options;
  if (border === 'none') return photoCanvas;

  const pw = photoCanvas.width;
  const ph = photoCanvas.height;
  const g = computeBorderGeometry(pw, ph, border);
  const shortSide = Math.min(pw, ph);

  const framed = document.createElement('canvas');
  framed.width = g.totalW;
  framed.height = g.totalH;
  const ctx = framed.getContext('2d');
  if (!ctx) return photoCanvas;

  const dateText = `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(
    date.getDate()
  ).padStart(2, '0')}`;

  if (border === 'film-black') {
    // 35mm cinema negative frame with warm amber edge markings
    ctx.fillStyle = '#0d0e11';
    ctx.fillRect(0, 0, g.totalW, g.totalH);

    // Subtle film rebate inner hairline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = Math.max(1, Math.round(shortSide * 0.0018));
    ctx.strokeRect(g.padLeft - 1, g.padTop - 1, pw + 2, ph + 2);

    ctx.drawImage(photoCanvas, g.padLeft, g.padTop, pw, ph);

    // Top tiny sprocket tick accents (subtle, geometric)
    const tickCount = 7;
    const tickW = Math.max(6, Math.round(pw * 0.032));
    const tickH = Math.max(3, Math.round(g.padTop * 0.28));
    const tickY = Math.round((g.padTop - tickH) * 0.5);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
    for (let i = 0; i < tickCount; i++) {
      const tx = g.padLeft + ((pw - tickW) * i) / (tickCount - 1);
      ctx.beginPath();
      ctx.roundRect(tx, tickY, tickW, tickH, Math.max(1, tickH * 0.35));
      ctx.fill();
    }

    // Bottom warm amber edge rebate text
    const fontSize = Math.max(11, Math.round(shortSide * 0.025));
    ctx.font = `500 ${fontSize}px "DM Mono", ui-monospace, Menlo, monospace`;
    ctx.fillStyle = 'rgba(245, 168, 72, 0.88)';
    ctx.textBaseline = 'middle';
    const textY = g.padTop + ph + g.padBottom * 0.52;
    ctx.textAlign = 'left';
    ctx.fillText(`JUNECAM 35MM · ${lutCode}`, g.padLeft, textY);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(245, 168, 72, 0.68)';
    ctx.fillText(dateText, g.padLeft + pw, textY);
  } else if (border === 'polaroid') {
    // Warm vintage instant paper
    ctx.fillStyle = '#f6f4ee';
    ctx.fillRect(0, 0, g.totalW, g.totalH);

    // Subtle inset paper shadow around photo well
    ctx.fillStyle = 'rgba(20, 18, 16, 0.09)';
    ctx.fillRect(g.padLeft - 2, g.padTop - 2, pw + 4, ph + 4);
    ctx.drawImage(photoCanvas, g.padLeft, g.padTop, pw, ph);

    // Clean minimal chin stamp
    const titleSize = Math.max(13, Math.round(shortSide * 0.033));
    const subSize = Math.max(10, Math.round(shortSide * 0.022));
    const centerY = g.padTop + ph + g.padBottom * 0.48;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#242528';
    ctx.font = `600 ${titleSize}px "Inter", "Noto Sans SC", -apple-system, sans-serif`;
    ctx.fillText(lutLabel, g.totalW * 0.5, centerY - subSize * 0.65);

    ctx.fillStyle = '#7d8088';
    ctx.font = `400 ${subSize}px "DM Mono", ui-monospace, Menlo, monospace`;
    ctx.fillText(`junesong685 · ${dateText}`, g.totalW * 0.5, centerY + titleSize * 0.72);
  } else {
    // Classic Gallery White Border
    ctx.fillStyle = '#f8f7f4';
    ctx.fillRect(0, 0, g.totalW, g.totalH);

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
    ctx.lineWidth = Math.max(1, Math.round(shortSide * 0.0015));
    ctx.strokeRect(g.padLeft - 1, g.padTop - 1, pw + 2, ph + 2);
    ctx.drawImage(photoCanvas, g.padLeft, g.padTop, pw, ph);

    const fontSize = Math.max(11, Math.round(shortSide * 0.024));
    const textY = g.padTop + ph + g.padBottom * 0.52;
    ctx.textBaseline = 'middle';

    ctx.textAlign = 'left';
    ctx.fillStyle = '#26282e';
    ctx.font = `600 ${fontSize}px "Inter", "Noto Sans SC", -apple-system, sans-serif`;
    ctx.fillText(lutLabel, g.padLeft, textY);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#858994';
    ctx.font = `400 ${Math.round(fontSize * 0.92)}px "DM Mono", ui-monospace, Menlo, monospace`;
    ctx.fillText(`junesong685 · ${dateText}`, g.padLeft + pw, textY);
  }

  return framed;
}
