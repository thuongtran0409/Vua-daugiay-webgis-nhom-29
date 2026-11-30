"""Gộp hai lớp phân cấp hạn ổn định, giữ nguyên pixel và tính số liệu vùng gộp.

Chạy: python tools/gop_mat_na_cay.py
"""
import json
from pathlib import Path

import numpy as np
import rasterio

ROOT = Path(__file__).resolve().parents[1]


def build():
    data = ROOT / "data"
    stats_path = data / "thong_ke.json"
    stats = json.loads(stats_path.read_text())
    combined_stats = {}
    (data / "CLASS_CROPS").mkdir(exist_ok=True)
    for year in range(2016, 2026):
        with (rasterio.open(data / "CLASS_CHN" / f"{year}.tif") as annual,
              rasterio.open(data / "CLASS_CLN" / f"{year}.tif") as perennial,
              rasterio.open(data / "TVDI" / f"{year}.tif") as tvdi):
            for source in (perennial, tvdi):
                if (source.shape, source.transform, source.crs) != (
                        annual.shape, annual.transform, annual.crs):
                    raise ValueError(f"Lưới raster không khớp: {year}")
            a, b = annual.read(1), perennial.read(1)
            ma, mb = np.isin(a, [1, 2, 3, 4, 5]), np.isin(b, [1, 2, 3, 4, 5])
            if np.any(ma & mb):
                raise ValueError(f"Hai nhóm cây chồng lấn: {year}")
            mask = ma | mb
            merged = np.where(ma, a, np.where(mb, b, -9999)).astype("float32")
            profile = annual.profile.copy()
            profile.update(nodata=-9999)
            with rasterio.open(data / "CLASS_CROPS" / f"{year}.tif", "w", **profile) as out:
                out.write(merged, 1)
            values = tvdi.read(1, masked=True)
            valid_tvdi = values[mask].compressed()
            if not len(valid_tvdi) or not np.isfinite(valid_tvdi).all():
                raise ValueError(f"Thiếu TVDI trong vùng gộp: {year}")
            mean = float(valid_tvdi.mean(dtype="float64"))
            counts = {c: int(np.count_nonzero(merged == c)) for c in range(1, 6)}
            n = int(mask.sum())
            area = abs(annual.transform.a * annual.transform.e)
            combined_stats[str(year)] = {
                **{f"pct_c{c}": 100 * count / n for c, count in counts.items()},
                "ha_nhom": n * area / 10000,
                "tvdi_mean": mean,
                "tvdi_chenh_xa": mean - stats["nam"][year - 2016]["tvdi_mean"],
                "pct_han_tb_nang": 100 * (counts[4] + counts[5]) / n,
            }
    stats["nhom"]["CROPS"] = combined_stats
    stats_path.write_text(json.dumps(stats, ensure_ascii=False))


if __name__ == "__main__":
    build()
