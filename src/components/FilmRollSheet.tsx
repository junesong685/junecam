import React from 'react';
import { Download, RefreshCw, Share2, Trash2, X } from 'lucide-react';
import { FilmRollShot, LutEntry } from '../types/film';

interface Props {
  open: boolean;
  shots: FilmRollShot[];
  luts: LutEntry[];
  onReDevelop: (shot: FilmRollShot) => void;
  onDownload: (shot: FilmRollShot) => void;
  onShare: (shot: FilmRollShot) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

export const FilmRollSheet: React.FC<Props> = ({
  open,
  shots,
  luts,
  onReDevelop,
  onDownload,
  onShare,
  onDelete,
  onClose,
}) => {
  if (!open) return null;

  const lutMap = new Map(luts.map((l) => [l.id, l]));
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet-panel glass-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <div>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#fff' }}>
              已拍成片（{shots.length}）
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
              保留原始底片引用 · 随时可无损换滤镜重新保存
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭相册">
            <X size={16} />
          </button>
        </div>

        <div className="sheet-body">
          {shots.length === 0 ? (
            <div
              style={{
                padding: '44px 16px',
                textAlign: 'center',
                color: 'var(--text-secondary)',
                fontSize: 13,
                lineHeight: 1.65,
              }}
            >
              还没有拍摄成片。
              <br />
              点击下方快门即可实时拍摄并 1:1 原画质保存。
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {shots.map((shot) => {
                const lut = shot.recipe.lutId ? lutMap.get(shot.recipe.lutId) : null;
                const sizeMb = (shot.outputBytes / (1024 * 1024)).toFixed(2);
                const preserved =
                  shot.outputWidth === shot.sourcePhoto.naturalWidth &&
                  shot.outputHeight === shot.sourcePhoto.naturalHeight;
                return (
                  <div key={shot.id} className="roll-item-card">
                    <img
                      src={shot.thumbUrl}
                      alt={shot.name}
                      style={{
                        width: 70,
                        height: 70,
                        borderRadius: 10,
                        objectFit: 'cover',
                        flexShrink: 0,
                        border: '1px solid rgba(255,255,255,0.14)',
                      }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {lut ? `${lut.zh} · ${Math.round(shot.recipe.lutStrength * 100)}%` : '原图直出'}
                      </div>
                      <div className="mono" style={{ fontSize: 11, color: preserved ? '#7df0ae' : 'var(--accent-amber)', marginTop: 3 }}>
                        {shot.outputWidth}×{shot.outputHeight} · {sizeMb} MB ·{' '}
                        {shot.exportFormat === 'png-lossless' ? 'PNG 无损' : 'JPG 98%'}
                      </div>
                      <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                        {canShare && (
                          <button
                            type="button"
                            className="mini-pill-btn accent"
                            onClick={() => onShare(shot)}
                          >
                            <Share2 size={12} />
                            存入相册
                          </button>
                        )}
                        <button
                          type="button"
                          className={`mini-pill-btn ${!canShare ? 'accent' : ''}`}
                          onClick={() => onDownload(shot)}
                        >
                          <Download size={12} />
                          下载原图
                        </button>
                        <button
                          type="button"
                          className="mini-pill-btn"
                          onClick={() => {
                            onReDevelop(shot);
                            onClose();
                          }}
                        >
                          <RefreshCw size={12} />
                          换滤镜
                        </button>
                        <button
                          type="button"
                          className="mini-pill-btn"
                          onClick={() => onDelete(shot.id)}
                          aria-label="删除"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
