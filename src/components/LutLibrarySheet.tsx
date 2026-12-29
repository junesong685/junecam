import React, { useMemo, useState } from 'react';
import { Search, Star, Upload, X } from 'lucide-react';
import { LutCategory, LutEntry } from '../types/film';

interface Props {
  open: boolean;
  luts: LutEntry[];
  favorites: string[];
  activeLutId: string | null;
  onSelectLut: (id: string | null) => void;
  onToggleFavorite: (id: string) => void;
  onImportCustomLut: (file: File) => void;
  onClose: () => void;
}

const CATEGORIES: { key: LutCategory; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'fav', label: '常用' },
  { key: 'portrait', label: '人像' },
  { key: 'fuji', label: '富士' },
  { key: 'kodak', label: '柯达' },
  { key: 'ricoh', label: '理光·索尼' },
  { key: 'leica', label: '徕卡·哈苏' },
  { key: 'mood', label: '氛围·风光' },
  { key: 'bw', label: '黑白' },
];

export const LutLibrarySheet: React.FC<Props> = ({
  open,
  luts,
  favorites,
  activeLutId,
  onSelectLut,
  onToggleFavorite,
  onImportCustomLut,
  onClose,
}) => {
  const [cat, setCat] = useState<LutCategory>('all');
  const [query, setQuery] = useState('');

  const favSet = useMemo(() => new Set(favorites), [favorites]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = luts
      .map((l, idx) => ({ lut: l, num: idx + 1, isFav: favSet.has(l.id) }))
      .filter(({ lut, isFav }) => {
        if (cat === 'fav' && !isFav) return false;
        if (cat !== 'all' && cat !== 'fav' && lut.category !== cat) return false;
        if (!q) return true;
        return (
          lut.title.toLowerCase().includes(q) ||
          lut.zh.toLowerCase().includes(q) ||
          lut.code.toLowerCase().includes(q) ||
          lut.desc.toLowerCase().includes(q) ||
          lut.scene.toLowerCase().includes(q)
        );
      });

    // Float favorited filters to the top inside "全部"
    if (cat === 'all' && !q) {
      list.sort((a, b) => Number(b.isFav) - Number(a.isFav) || a.num - b.num);
    }
    return list;
  }, [luts, favSet, cat, query]);

  if (!open) return null;

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet-panel glass-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <div>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#fff' }}>
              全部滤镜库（{luts.length} 款）
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
              点星标收藏置顶（已收藏 {favorites.length} 款）· 长按底栏卡片也可快速收藏
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <label className="mini-pill-btn" style={{ cursor: 'pointer' }}>
              <Upload size={13} />
              <span>导入 LUT</span>
              <input
                type="file"
                accept=".cube,.CUBE,.yf4,.YF4"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onImportCustomLut(f);
                  e.target.value = '';
                }}
              />
            </label>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭滤镜库">
              <X size={16} />
            </button>
          </div>
        </div>

        <div style={{ padding: '10px 14px 6px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="search-field">
            <Search size={14} color="var(--text-muted)" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索滤镜名或风格，如：新冷白皮、富士、夜景、人像…"
            />
          </div>

          <div className="h-scroll-row" style={{ padding: '2px 0' }}>
            {CATEGORIES.map((c) => (
              <button
                key={c.key}
                type="button"
                className={`opt-chip ${cat === c.key ? 'active' : ''}`}
                onClick={() => setCat(c.key)}
              >
                {c.key === 'all'
                  ? `全部 ${luts.length}`
                  : c.key === 'fav'
                    ? `常用 ${favorites.length}`
                    : c.label}
              </button>
            ))}
          </div>
        </div>

        <div className="sheet-body">
          {cat === 'fav' && filtered.length === 0 ? (
            <div style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: 13 }}>
              还没有收藏常用滤镜。点击任意滤镜右上角星标即可置顶到这里！
            </div>
          ) : (
            <div className="lut-grid">
              {cat === 'all' && !query && (
                <div
                  role="button"
                  tabIndex={0}
                  className={`lut-lib-card ${activeLutId === null ? 'active' : ''}`}
                  onClick={() => {
                    onSelectLut(null);
                    onClose();
                  }}
                >
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    00 · ORIG
                  </span>
                  <div className="film-swatches">
                    <span style={{ background: '#242830' }} />
                    <span style={{ background: '#d8ae96' }} />
                    <span style={{ background: '#e48040' }} />
                    <span style={{ background: '#489858' }} />
                    <span style={{ background: '#4c94da' }} />
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: '#fff' }}>无滤镜原图</div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.35 }}>
                    关闭 3D LUT，保留自然原生色彩
                  </div>
                </div>
              )}

              {filtered.map(({ lut, num, isFav }) => (
                <div
                  key={lut.id}
                  role="button"
                  tabIndex={0}
                  className={`lut-lib-card ${activeLutId === lut.id ? 'active' : ''}`}
                  onClick={() => {
                    onSelectLut(lut.id);
                    onClose();
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                    <span
                      className="mono"
                      style={{
                        fontSize: 10.5,
                        color: activeLutId === lut.id || isFav ? 'var(--accent-amber)' : 'var(--text-muted)',
                      }}
                    >
                      {String(num).padStart(2, '0')} · {lut.code} · {lut.size}³
                    </span>
                    <button
                      type="button"
                      className={`fav-star-btn ${isFav ? 'pinned' : ''}`}
                      aria-label={isFav ? `取消收藏 ${lut.zh}` : `收藏置顶 ${lut.zh}`}
                      title={isFav ? '取消置顶' : '收藏并置顶'}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(lut.id);
                      }}
                    >
                      <Star size={12} fill={isFav ? 'currentColor' : 'none'} />
                    </button>
                  </div>

                  <div className="film-swatches">
                    {lut.swatches.map((hex, i) => (
                      <span key={i} style={{ background: hex }} />
                    ))}
                  </div>

                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: '#fff' }}>{lut.zh}</div>
                    <div className="mono" style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 1 }}>
                      {lut.title}
                    </div>
                  </div>

                  <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', lineHeight: 1.35 }}>
                    {lut.scene}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
