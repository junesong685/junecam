#!/usr/bin/env python3
"""
Extract all 35 real 3D LUT film presets for junesong685:
- #01 `new-cold-portrait` ("新冷白皮"): 33^3 sampled directly from the v1 64 MiB .YF4 table
- #02 `cold-white-portrait` ("冷白皮人像"): 13^3 decoded directly from the v2 34-LUT set
- Remaining 33 classic film LUTs: 15 at full 33^3 from .YF4 + 18 at exact 13^3 from v2 set

Output:
  public/luts/<id>.lut3d
  public/luts/manifest.json (35 unified filters)
"""

import base64
import json
import os
import struct
import zlib
import numpy as np

YF4_DIR = os.environ.get("LUT_YF4_DIR", "./source_yf4")
WL_TOOL = os.environ.get("LUT_TOOL_BIN", "./source_tool")
OUT_DIR = os.environ.get(
    "LUT_OUT_DIR",
    os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "luts"),
)

# High-precision 33^3 upgrades from 64 MiB YF4 (note: LUT14.YF4 is now dedicated to #01 `new-cold-portrait`!)
YF4_MAP = {
    "fuji-nc": "LUT01.YF4",
    "fuji-cc": "LUT02.YF4",
    "fuji-nn": "LUT03.YF4",
    "fuji-ra": "LUT04.YF4",
    "kodak-portra-400": "LUT05.YF4",
    "kodak-5207e": "LUT06.YF4",
    "kodak-5219t": "LUT07.YF4",
    "kodak-colorplus-200": "LUT08.YF4",
    "kodak-gold-200": "LUT09.YF4",
    "leica-mtone": "LUT10.YF4",
    "ricoh-gr3-p": "LUT11.YF4",
    "ricoh-gr3-n": "LUT12.YF4",
    "fuji-acros-100": "LUT13.YF4",
    "airy-day": "LUT15.YF4",
    "hasselblad-natural": "LUT16.YF4",
}

# Clean curated display order for the unified 35 filters (daily favorites up front!)
CURATED_ORDER = [
    "new-cold-portrait",
    "cold-white-portrait",
    "hasselblad-portrait",
    "fuji-pro400h",
    "kodak-portra-400",
    "airy-day",
    "fuji-nc",
    "fuji-cc",
    "fuji-nn",
    "fuji-ra",
    "fuji-velvia-50",
    "ricoh-gr3-p",
    "ricoh-gr3-n",
    "sony-fl-film",
    "kodak-gold-200",
    "kodak-colorplus-200",
    "kodak-5207e",
    "kodak-5219t",
    "kodak-ektar-100",
    "kodachrome-64",
    "hasselblad-natural",
    "leica-mtone",
    "leica-qclassic",
    "leica-ccd",
    "night-scenery",
    "natural-landscape",
    "cinema-teal",
    "film-look",
    "soft-matte",
    "moonlight",
    "fuji-acros-100",
    "kodak-trix-400",
    "ricoh-gr3-hibw",
    "leica-mono",
    "vintage-portrait",
]

# Category: portrait | fuji | kodak | ricoh | leica | mood | bw
META_EXTRA = {
    "new-cold-portrait": ("portrait", "NEW", "经典第一版干净冷白皮 · 去黄透亮、通透自然肤色", "人像首选 / 咖啡馆"),
    "cold-white-portrait": ("portrait", "COLD", "清透冷白皮人像 · 柔和亮肤、清冷通透氛围", "清冷人像 / 阴天"),
    "hasselblad-portrait": ("portrait", "H-PT", "哈苏人像调色 · 柔润自然肤质与柔和中调过渡", "质感人像"),
    "airy-day": ("portrait", "AIRY", "日系空气感高调 · 轻盈清透、柔和窗边与阴天利器", "日系清新 / 人像"),
    "fuji-nc": ("fuji", "NC", "富士经典负片 · 绿偏青、红橙复古，日常扫街万年王", "日系街拍 / 约会"),
    "fuji-cc": ("fuji", "CC", "富士经典正片 · 低饱和克制冷灰，建筑纪实高级感", "建筑 / 阴天纪实"),
    "fuji-nn": ("fuji", "NN", "富士怀旧负片 · 琥珀暖高光与柔和暗部，复古温情", "夕阳 / 复古人像"),
    "fuji-ra": ("fuji", "RA", "富士 REALA ACE · 忠实自然色彩、过渡细腻准确", "万能自然直出"),
    "fuji-pro400h": ("fuji", "400H", "日系清新青调负片 · 通透柔白肤色与轻盈高光", "清新人像 / 晴天"),
    "fuji-velvia-50": ("fuji", "V50", "高饱和风光反转片 · 蓝天绿树浓郁立体", "风光 / 蓝天草地"),
    "fuji-acros-100": ("bw", "ACR", "旗舰级细腻黑白 · 阶调丝滑、暗部富有质感", "黑白人像 / 光影"),
    "kodak-portra-400": ("kodak", "P400", "胶片人像之王 · 肤色温柔细腻、高光宽容度极佳", "人像 / 逆光日常"),
    "kodak-5207e": ("kodak", "5207", "250D 日光电影卷 · 扎实电影感中调与青绿暗部", "白天电影感"),
    "kodak-5219t": ("kodak", "800T", "500T 灯光电影卷 · 蓝调霓虹夜景与暖黄路灯神器", "夜景 / 霓虹 + 黑柔"),
    "kodak-colorplus-200": ("kodak", "CP200", "明快复古日常胶片 · 温暖通透、晴天氛围极佳", "晴天日常 / 美食"),
    "kodak-gold-200": ("kodak", "G200", "经典暖金胶片 · 浓郁落日黄与怀旧夏日阳光感", "日落 / 晚霞海边"),
    "kodak-ektar-100": ("kodak", "E100", "超细颗粒高反差彩色负片 · 红蓝艳丽抓眼", "旅行 / 建筑色彩"),
    "kodachrome-64": ("kodak", "K64", "传奇反转片 · 深沉红橙与厚重纪实年代感", "纪实 / 复古旅行"),
    "kodak-trix-400": ("bw", "TX4", "经典硬派街拍黑白 · 反差凌厉、新闻摄影味", "街头抓拍黑白"),
    "leica-mtone": ("leica", "M", "德味浓郁反差 · 暗部扎实厚重、光影雕塑感", "硬朗街头 / 建筑"),
    "leica-qclassic": ("leica", "Q", "徕卡 Q 经典现代直出 · 锐利通透与高级色彩层次", "都市街拍"),
    "leica-ccd": ("leica", "CCD", "老 CCD 质感 · 浓郁红蓝响应与微暖怀旧层次", "复古街景 / 晴天"),
    "leica-mono": ("bw", "MONO", "单色传感器影调 · 高光润泽、黑白极简", "极简黑白"),
    "hasselblad-natural": ("leica", "HNCS", "哈苏中画幅自然色彩 · 真实通透的天空与肤色", "风光 / 自然光"),
    "ricoh-gr3-p": ("ricoh", "GR+", "理光正片 · 高饱和高反差、夜晚直闪抓眼神色", "街头 / 闪光灯直闪"),
    "ricoh-gr3-n": ("ricoh", "GR-", "理光负片 · 松弛低对比淡雅胶片，随手拍高级", "松弛日常 / 扫街"),
    "ricoh-gr3-hibw": ("bw", "HiBW", "高反差街头黑白 · 粗粝戏剧光影冲击", "高反差街头"),
    "sony-fl-film": ("ricoh", "FL", "索尼 FL 胶片外观 · 微微青灰与克制电影感", "日常扫街 / 咖啡馆"),
    "cinema-teal": ("mood", "TEAL", "经典青橙电影调色 · 冷暗部配暖肤色高光", "电影感 / 城市"),
    "film-look": ("mood", "FILM", "通用电影感曲线 · 微抬黑位与胶片高光滚降", "日常电影氛围"),
    "night-scenery": ("mood", "NIGHT", "夜景风光专属 · 压住杂光发黄、提纯冷夜色阶", "城市夜景 / 蓝调"),
    "natural-landscape": ("mood", "LAND", "自然风光通透优化 · 蓝绿清澈、不过度失真", "山海 / 自然风光"),
    "vintage-portrait": ("bw", "VINT", "复古低反差老照片单色调 · 柔和怀旧情绪氛围", "复古情绪人像"),
    "soft-matte": ("mood", "MATTE", "柔和哑光暗部 · 轻雾褪色质感、温柔情绪片", "情绪人像 / 阴天"),
    "moonlight": ("mood", "MOON", "月光清冷蓝调 · 静谧低饱和夜色与海边清冷风", "海边 / 清冷氛围"),
}


def sample_yf4_to_rgb33(yf4_path: str, size: int = 33) -> np.ndarray:
    with open(yf4_path, "rb") as f:
        hdr = f.read(512)
        assert hdr[:4] == b"ZYF4", f"Bad magic in {yf4_path}"
        table = np.frombuffer(f.read(), dtype=np.uint8).reshape(256, 256, 256, 4)

    grid = np.linspace(0.0, 255.0, size, dtype=np.float64)
    bb, gg, rr = np.meshgrid(grid, grid, grid, indexing="ij")

    y = np.clip(0.299 * rr + 0.587 * gg + 0.114 * bb, 0.0, 255.0)
    cb = np.clip(128.0 - 0.168736 * rr - 0.331264 * gg + 0.5 * bb, 0.0, 255.0)
    cr = np.clip(128.0 + 0.5 * rr - 0.418688 * gg - 0.081312 * bb, 0.0, 255.0)

    y0 = np.floor(y).astype(np.int32)
    cb0 = np.floor(cb).astype(np.int32)
    cr0 = np.floor(cr).astype(np.int32)
    y1 = np.minimum(y0 + 1, 255)
    cb1 = np.minimum(cb0 + 1, 255)
    cr1 = np.minimum(cr0 + 1, 255)

    wy = (y - y0)[..., None]
    wcb = (cb - cb0)[..., None]
    wcr = (cr - cr0)[..., None]

    c000 = table[cr0, cb0, y0, :3].astype(np.float64)
    c001 = table[cr0, cb0, y1, :3].astype(np.float64)
    c010 = table[cr0, cb1, y0, :3].astype(np.float64)
    c011 = table[cr0, cb1, y1, :3].astype(np.float64)
    c100 = table[cr1, cb0, y0, :3].astype(np.float64)
    c101 = table[cr1, cb0, y1, :3].astype(np.float64)
    c110 = table[cr1, cb1, y0, :3].astype(np.float64)
    c111 = table[cr1, cb1, y1, :3].astype(np.float64)

    c00 = c000 * (1 - wy) + c001 * wy
    c01 = c010 * (1 - wy) + c011 * wy
    c10 = c100 * (1 - wy) + c101 * wy
    c11 = c110 * (1 - wy) + c111 * wy

    c0 = c00 * (1 - wcb) + c01 * wcb
    c1 = c10 * (1 - wcb) + c11 * wcb

    ycbcr_out = c0 * (1 - wcr) + c1 * wcr
    yo = ycbcr_out[..., 0]
    cbo = ycbcr_out[..., 1] - 128.0
    cro = ycbcr_out[..., 2] - 128.0

    ro = np.clip(yo + 1.402 * cro, 0.0, 255.0)
    go = np.clip(yo - 0.344136 * cbo - 0.714136 * cro, 0.0, 255.0)
    bo = np.clip(yo + 1.772 * cbo, 0.0, 255.0)

    return np.rint(np.stack([ro, go, bo], axis=-1)).astype(np.uint8)


def decode_wl_lut13(item: dict) -> np.ndarray:
    raw = zlib.decompress(base64.b64decode(item["lut"]), -15)
    N = 13
    plane_sz = N * N * N
    assert len(raw) == 3 * plane_sz
    id_vals = [0, 21, 42, 64, 85, 106, 128, 149, 170, 191, 212, 234, 255]
    lut = np.zeros((N, N, N, 3), dtype=np.uint8)
    for ch in range(3):
        p_off = ch * plane_sz
        for bi in range(N):
            for gi in range(N):
                acc = 0
                row_base = (bi * N + gi) * N
                for ri in range(N):
                    d = raw[p_off + row_base + ri]
                    if d >= 128:
                        d -= 256
                    acc += d
                    idv = id_vals[ri] if ch == 0 else (id_vals[gi] if ch == 1 else id_vals[bi])
                    lut[bi, gi, ri, ch] = (idv + acc) & 255
    return lut


def sample_cube_rgb(lut: np.ndarray, rgb_in: tuple) -> str:
    N = lut.shape[0]
    r, g, b = [v / 255.0 * (N - 1) for v in rgb_in]
    r0, g0, b0 = int(np.floor(r)), int(np.floor(g)), int(np.floor(b))
    r1, g1, b1 = min(r0 + 1, N - 1), min(g0 + 1, N - 1), min(b0 + 1, N - 1)
    wr, wg, wb = r - r0, g - g0, b - b0
    c00 = lut[b0, g0, r0] * (1 - wr) + lut[b0, g0, r1] * wr
    c01 = lut[b0, g1, r0] * (1 - wr) + lut[b0, g1, r1] * wr
    c10 = lut[b1, g0, r0] * (1 - wr) + lut[b1, g0, r1] * wr
    c11 = lut[b1, g1, r0] * (1 - wr) + lut[b1, g1, r1] * wr
    c0 = c00 * (1 - wg) + c01 * wg
    c1 = c10 * (1 - wg) + c11 * wg
    out = np.clip(np.rint(c0 * (1 - wb) + c1 * wb), 0, 255).astype(int)
    return f"#{out[0]:02x}{out[1]:02x}{out[2]:02x}"


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    # Clean old files in OUT_DIR
    for fname in os.listdir(OUT_DIR):
        if fname.endswith(".lut3d") or fname == "manifest.json":
            os.remove(os.path.join(OUT_DIR, fname))

    with open(WL_TOOL, "rb") as f:
        blob = f.read()
    idx = blob.find(b'"id":"cold-white-portrait"')
    start = blob.rfind(b'[{"id":', 0, idx)
    text = blob[start : start + 400000].decode("utf-8", errors="ignore")
    wl_luts, _ = json.JSONDecoder().raw_decode(text)
    wl_by_id = {item["id"]: item for item in wl_luts}

    probes = [
        (36, 40, 48),
        (216, 174, 150),
        (228, 128, 64),
        (72, 152, 88),
        (76, 148, 218),
    ]

    entries = {}

    # 1. Dedicated #01: 新冷白皮 (exact first-edition v1 LUT14.YF4 at full 33^3)
    new_cold_lut = sample_yf4_to_rgb33(os.path.join(YF4_DIR, "LUT14.YF4"), size=33)
    with open(os.path.join(OUT_DIR, "new-cold-portrait.lut3d"), "wb") as out:
        out.write(struct.pack("<4B", ord("L"), ord("3"), ord("D"), 33))
        out.write(new_cold_lut.tobytes())
    cat, code, desc, scene = META_EXTRA["new-cold-portrait"]
    entries["new-cold-portrait"] = {
        "id": "new-cold-portrait",
        "title": "New Cold Portrait",
        "zh": "新冷白皮",
        "en": "New Cold Portrait",
        "code": code,
        "category": cat,
        "bw": False,
        "desc": desc,
        "scene": scene,
        "size": 33,
        "file": "luts/new-cold-portrait.lut3d",
        "swatches": [sample_cube_rgb(new_cold_lut, p) for p in probes],
    }

    # 2. All 34 presets (with cold-white-portrait explicitly decoded from v2 so BOTH cold portraits coexist!)
    for lid, item in wl_by_id.items():
        if lid in YF4_MAP:
            lut = sample_yf4_to_rgb33(os.path.join(YF4_DIR, YF4_MAP[lid]), size=33)
        else:
            lut = decode_wl_lut13(item)

        N = lut.shape[0]
        with open(os.path.join(OUT_DIR, f"{lid}.lut3d"), "wb") as out:
            out.write(struct.pack("<4B", ord("L"), ord("3"), ord("D"), N))
            out.write(lut.tobytes())

        cat, code, desc, scene = META_EXTRA.get(lid, ("mood", lid[:4].upper(), item["zh"], "全场景"))
        zh_name = "冷白皮人像" if lid == "cold-white-portrait" else item["zh"]
        entries[lid] = {
            "id": lid,
            "title": item["title"],
            "zh": zh_name,
            "en": item["en"],
            "code": code,
            "category": cat,
            "bw": bool(item["bw"]),
            "desc": desc,
            "scene": scene,
            "size": N,
            "file": f"luts/{lid}.lut3d",
            "swatches": [sample_cube_rgb(lut, p) for p in probes],
        }

    # Sort strictly by CURATED_ORDER
    ordered = [entries[k] for k in CURATED_ORDER if k in entries]
    for k, v in entries.items():
        if k not in CURATED_ORDER:
            ordered.append(v)

    assert len(ordered) == 35, f"Expected 35 LUTs, got {len(ordered)}"

    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as mf:
        json.dump(
            {
                "name": "junesong685",
                "version": 2,
                "count": len(ordered),
                "luts": ordered,
            },
            mf,
            ensure_ascii=False,
            indent=2,
        )

    total_kb = sum(
        os.path.getsize(os.path.join(OUT_DIR, f))
        for f in os.listdir(OUT_DIR)
        if f.endswith(".lut3d")
    ) / 1024
    print(f"Done! Extracted {len(ordered)} LUTs ({total_kb:.1f} KiB total)")
    for i, e in enumerate(ordered, 1):
        print(f"  {i:02d}. {e['id']:22s} | {e['zh']:14s} | {e['size']:2d}^3 | {e['category']}")


if __name__ == "__main__":
    main()
