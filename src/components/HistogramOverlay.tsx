import React, { useEffect, useRef } from 'react';

interface Props {
  data: { r: Uint32Array; g: Uint32Array; b: Uint32Array; luma: Uint32Array; max: number } | null;
}

export const HistogramOverlay: React.FC<Props> = ({ data }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const bins = data.luma.length;
    const step = w / (bins - 1);

    const drawCurve = (arr: Uint32Array, fill: string, stroke: string) => {
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < bins; i++) {
        const val = Math.min(1, arr[i] / Math.max(1, data.max));
        ctx.lineTo(i * step, h - val * (h - 3));
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    ctx.globalCompositeOperation = 'screen';
    drawCurve(data.r, 'rgba(255, 86, 86, 0.34)', 'rgba(255, 110, 110, 0.72)');
    drawCurve(data.g, 'rgba(72, 224, 130, 0.34)', 'rgba(98, 240, 152, 0.72)');
    drawCurve(data.b, 'rgba(78, 154, 255, 0.34)', 'rgba(116, 178, 255, 0.72)');
    ctx.globalCompositeOperation = 'source-over';
  }, [data]);

  if (!data) return null;

  return (
    <div className="histogram-box glass-pill" aria-label="实时 RGB 直方图">
      <canvas ref={canvasRef} width={116} height={42} style={{ display: 'block' }} />
    </div>
  );
};
