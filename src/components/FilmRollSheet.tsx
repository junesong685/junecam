import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { FilmRollShot, LutEntry } from '../types/film';

interface Props {
  open: boolean;
  shots: FilmRollShot[];
  pendingCount: number;
  luts: LutEntry[];
  onReDevelop: (shot: FilmRollShot) => void;
  onDownload: (shot: FilmRollShot) => void;
  onShare: (shot: FilmRollShot) => void;
  onShareAll: () => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onClose: () => void;
}

export const FilmRollSheet: React.FC<Props> = ({
  open,
  shots,
  pendingCount,
  luts,
  onReDevelop,
  onDownload,
  onShare,
  onShareAll,
  onDelete,
  onClearAll,
  onClose,
}) => {
  const [viewerIdx, setViewerIdx] = useState<number | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const lutMap = useMemo(() => new Map(luts.map((l) => [l.id, l])), [luts]);
  const totalMb = useMemo(
    () => (shots.reduce((acc, s) => acc + s.outputBytes, 0) / (1024 * 1024)).toFixed(1),
    [shots]
  );

  if (!open) return null;

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const activeShot = viewerIdx !== null ? shots[viewerIdx] ?? null : null;
  const activeLut = activeShot?.recipe.lutId ? lutMap.get(activeShot.recipe.lutId) : null;

  const handleClose = () => {
    setViewerIdx(null);
    setConfirmClear(false);
    onClose();
  };

  return (
    <div className="sheet-backdrop" onClick={handleClose}>
      <div className="sheet-panel glass-sheet" style={{ maxHeight: '90%' }} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <div>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#fff' }}>
              已拍图库（{shots.length}）
              {pendingCount > 0 && (
                <span style={{ fontSize: 11, color: 'var(--accent-amber)', marginLeft: 6 }}>
                  +{pendingCount} 冲洗中…
                </span>
              )}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
              已持久化本地缓存 {totalMb} MB · 刷新/切后台不丢失
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {shots.length > 0 && (
              <>
                <button type="button" className="mini-pill-btn accent" onClick={onShareAll}>
                  {canShare ? <Share2 size={12} /> : <Download size={12} />}
                  <span>{canShare ? '存全部' : '下全部'}</span>
                </button>
                <button
                  type="button"
                  className="mini-pill-btn"
                  style={
                    confirmClear
                      ? { color: '#ff8080', borderColor: 'rgba(255,90,90,0.45)', background: 'rgba(255,60,60,0.16)' }
                      : undefined
                  }
                  onClick={() => {
                    if (!confirmClear) {
                      setConfirmClear(true);
                      return;
                    }
                    setConfirmClear(false);
                    setViewerIdx(null);
                    onClearAll();
                  }}
                >
                  <span>{confirmClear ? '确认清空' : '清空'}</span>
                </button>
              </>
            )}
            <button type="button" className="icon-btn" onClick={handleClose} aria-label="关闭图库">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="sheet-body">
          {shots.length === 0 ? (
            <div
              style={{
                padding: '48px 18px',
                textAlign: 'center',
                color: 'var(--text-secondary)',
                fontSize: 13,
                lineHeight: 1.7,
              }}
            >
              图库还是空的。
              <br />
              回到取景窗直接按快门连拍，成片会自动无损存入这里，随时回来挑片、换滤镜或下载。
            </div>
          ) : (
            <div className="roll-grid">
              {shots.map((shot, idx) => {
                const lut = shot.recipe.lutId ? lutMap.get(shot.recipe.lutId) : null;
                return (
                  <button
                    key={shot.id}
                    type="button"
                    className="roll-tile"
                    onClick={() => setViewerIdx(idx)}
                  >
                    <img src={shot.thumbUrl} alt={shot.name} loading="lazy" />
                    <div className="roll-tile-meta">
                      <span className="roll-tile-lut">{lut ? lut.zh : '原图'}</span>
                      <span className="mono roll-tile-res">
                        {shot.outputWidth}×{shot.outputHeight}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Full-Screen High-Res Photo Lightbox */}
      {activeShot && viewerIdx !== null && (
        <div className="lightbox-overlay" onClick={(e) => e.stopPropagation()}>
          <div className="lightbox-top">
            <button
              type="button"
              className="icon-btn"
              onClick={() => setViewerIdx(null)}
              aria-label="返回图库列表"
            >
              <X size={16} />
            </button>

            <div style={{ textAlign: 'center', minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#fff' }}>
                {activeLut ? `${activeLut.zh} · ${Math.round(activeShot.recipe.lutStrength * 100)}%` : '原图直出'}
              </div>
              <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                {viewerIdx + 1}/{shots.length} · {activeShot.outputWidth}×{activeShot.outputHeight} ·{' '}
                {(activeShot.outputBytes / (1024 * 1024)).toFixed(2)} MB
              </div>
            </div>

            <button
              type="button"
              className="icon-btn"
              aria-label="删除这张照片"
              onClick={() => {
                const delId = activeShot.id;
                const nextLen = shots.length - 1;
                if (nextLen <= 0) setViewerIdx(null);
                else if (viewerIdx >= nextLen) setViewerIdx(nextLen - 1);
                onDelete(delId);
              }}
            >
              <Trash2 size={15} />
            </button>
          </div>

          <div className="lightbox-stage">
            {viewerIdx > 0 && (
              <button
                type="button"
                className="lightbox-nav left glass-pill"
                aria-label="上一张"
                onClick={() => setViewerIdx(viewerIdx - 1)}
              >
                <ChevronLeft size={18} />
              </button>
            )}

            <img src={activeShot.outputUrl} alt={activeShot.name} className="lightbox-img" />

            {viewerIdx < shots.length - 1 && (
              <button
                type="button"
                className="lightbox-nav right glass-pill"
                aria-label="下一张"
                onClick={() => setViewerIdx(viewerIdx + 1)}
              >
                <ChevronRight size={18} />
              </button>
            )}
          </div>

          <div className="lightbox-actions">
            {canShare && (
              <button type="button" className="lb-btn primary" onClick={() => onShare(activeShot)}>
                <Share2 size={15} />
                <span>存入相册</span>
              </button>
            )}
            <button
              type="button"
              className={`lb-btn ${!canShare ? 'primary' : ''}`}
              onClick={() => onDownload(activeShot)}
            >
              <Download size={15} />
              <span>下载原图</span>
            </button>
            <button
              type="button"
              className="lb-btn"
              onClick={() => {
                onReDevelop(activeShot);
                handleClose();
              }}
            >
              <RefreshCw size={15} />
              <span>换滤镜重洗</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
