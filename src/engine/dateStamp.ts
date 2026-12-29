import { DateStampFormat, DateStampStyle } from '../types/film';

/**
 * Format capture date in classic 7-segment retro quartz date-back style.
 */
export function formatDateStampText(format: DateStampFormat, date: Date): string {
  if (format === 'off') return '';
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');

  switch (format) {
    case 'yy-mm-dd':
      return `'${yy}  ${mm}  ${dd}`;
    case 'dd-mm-yy':
      return `${dd}  ${mm}  '${yy}`;
    case 'mm-dd-yy':
      return `${mm}  ${dd}  '${yy}`;
    case 'yy-mm-dd-time':
      return `'${yy} ${mm} ${dd}  ${hh}:${min}`;
    default:
      return '';
  }
}

/**
 * Draw authentic quartz LED retro date stamp directly onto a 2D canvas (preview or full-res export).
 * Uses proportional sizing against the visible photo frame so preview & 48MP export match identically.
 */
export function drawDateStampOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  format: DateStampFormat,
  style: DateStampStyle,
  date: Date,
  activeRect?: { x: number; y: number; w: number; h: number }
): void {
  const text = formatDateStampText(format, date);
  if (!text) return;

  const rect = activeRect ?? { x: 0, y: 0, w: width, h: height };
  const shortSide = Math.min(rect.w, rect.h);
  const fontSize = Math.max(12, Math.round(shortSide * 0.036));
  const padX = Math.round(rect.w * 0.045);
  const padY = Math.round(rect.h * 0.048);

  ctx.save();
  ctx.font = `600 ${fontSize}px "DM Mono", "SF Mono", ui-monospace, Menlo, monospace`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';

  const x = rect.x + rect.w - padX;
  const y = rect.y + rect.h - padY;

  if (style === 'orange-glow') {
    // Multi-layered quartz LED halation (authentic film exposure bleed)
    ctx.shadowColor = 'rgba(255, 92, 18, 0.92)';
    ctx.shadowBlur = fontSize * 0.65;
    ctx.fillStyle = 'rgba(255, 118, 34, 0.55)';
    ctx.fillText(text, x, y);

    ctx.shadowColor = 'rgba(255, 138, 42, 0.95)';
    ctx.shadowBlur = fontSize * 0.28;
    ctx.fillStyle = 'rgba(255, 178, 72, 0.92)';
    ctx.fillText(text, x, y);

    ctx.shadowBlur = fontSize * 0.08;
    ctx.fillStyle = 'rgba(255, 224, 154, 0.94)';
    ctx.fillText(text, x, y);
  } else if (style === 'film-red') {
    ctx.shadowColor = 'rgba(230, 32, 24, 0.85)';
    ctx.shadowBlur = fontSize * 0.45;
    ctx.fillStyle = 'rgba(255, 76, 56, 0.88)';
    ctx.fillText(text, x, y);

    ctx.shadowBlur = fontSize * 0.12;
    ctx.fillStyle = 'rgba(255, 150, 128, 0.92)';
    ctx.fillText(text, x, y);
  } else {
    // vintage-white
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = fontSize * 0.22;
    ctx.fillStyle = 'rgba(248, 244, 236, 0.92)';
    ctx.fillText(text, x, y);
  }

  ctx.restore();
}
