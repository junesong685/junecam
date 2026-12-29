import React, { useRef } from 'react';

interface Props {
  wbAB: number;
  wbGM: number;
  onChange: (ab: number, gm: number) => void;
}

export const WbShiftPad: React.FC<Props> = ({ wbAB, wbGM, onChange }) => {
  const padRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const updateFromClient = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = Math.max(-1, Math.min(1, ((clientX - rect.left) / rect.width) * 2 - 1));
    const ny = Math.max(-1, Math.min(1, 1 - ((clientY - rect.top) / rect.height) * 2));
    const ab = Math.round(nx * 6 * 2) / 2;
    const gm = Math.round(ny * 6 * 2) / 2;
    onChange(ab, gm);
  };

  const dotX = ((wbAB / 6) * 0.5 + 0.5) * 100;
  const dotY = (0.5 - (wbGM / 6) * 0.5) * 100;

  const formatCoord = () => {
    const abStr = wbAB === 0 ? '0' : wbAB > 0 ? `暖+${wbAB}` : `冷${Math.abs(wbAB)}`;
    const gmStr = wbGM === 0 ? '0' : wbGM > 0 ? `绿+${wbGM}` : `粉${Math.abs(wbGM)}`;
    return `${abStr} · ${gmStr}`;
  };

  return (
    <div className="wb-inline-row">
      <div
        ref={padRef}
        className="wb-pad-sm"
        onPointerDown={(e) => {
          dragging.current = true;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          updateFromClient(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!dragging.current) return;
          updateFromClient(e.clientX, e.clientY);
        }}
        onPointerUp={() => {
          dragging.current = false;
        }}
      >
        <div className="wb-pad-axis-h" />
        <div className="wb-pad-axis-v" />
        <span className="wb-pad-label" style={{ left: 3, top: '50%', transform: 'translateY(-50%)' }}>B</span>
        <span className="wb-pad-label" style={{ right: 3, top: '50%', transform: 'translateY(-50%)' }}>A</span>
        <span className="wb-pad-label" style={{ top: 2, left: '50%', transform: 'translateX(-50%)' }}>G</span>
        <span className="wb-pad-label" style={{ bottom: 2, left: '50%', transform: 'translateX(-50%)' }}>M</span>
        <div className="wb-pad-dot" style={{ left: `${dotX}%`, top: `${dotY}%` }} />
      </div>

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>白平衡色偏</span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--accent-amber)' }}>
            {formatCoord()}
          </span>
        </div>
        <div className="chip-row-wrap">
          <button
            type="button"
            className={`opt-chip ${wbAB === -1 && wbGM === -1 ? 'active' : ''}`}
            onClick={() => onChange(-1, -1)}
          >
            冷白去黄
          </button>
          <button
            type="button"
            className={`opt-chip ${wbAB === 1.5 && wbGM === -0.5 ? 'active' : ''}`}
            onClick={() => onChange(1.5, -0.5)}
          >
            暖粉日落
          </button>
          <button
            type="button"
            className={`opt-chip ${wbAB === 0 && wbGM === 0 ? 'active' : ''}`}
            onClick={() => onChange(0, 0)}
          >
            归零
          </button>
        </div>
      </div>
    </div>
  );
};
