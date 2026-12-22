"""Đối chiếu vị trí hiển thị với mẫu thiết kế, giữ nguyên tọa độ khảo sát.

Chạy thử (không ghi dữ liệu):
    python tools/hieu_chinh_toa_do.py chia_mau_DAGIS.xlsx
Áp dụng và xuất báo cáo:
    python tools/hieu_chinh_toa_do.py chia_mau_DAGIS.xlsx --apply

Phụ thuộc: rasterio, openpyxl, shapely.
Đây là vị trí tham chiếu để hiển thị, không phải phép khôi phục GPS đo thực tế.
Không suy ra quan hệ một-một giữa bản ghi khảo sát và mẫu thiết kế.
"""
import argparse
from contextlib import ExitStack
import copy
import csv
import hashlib
import json
import math
from pathlib import Path

import openpyxl
import rasterio
from rasterio.warp import transform
from shapely.geometry import Point, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
GROUPS = {"Cây hàng năm": "CHN", "Cây lâu năm": "CLN"}


def read_design(path):
    workbook = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        rows = workbook.worksheets[0].iter_rows(values_only=True)
        headers = next(rows)
        points = []
        for cells in rows:
            row = dict(zip(headers, cells))
            if row.get("stt") is None:
                continue
            points.append({"stt": int(row["stt"]), "nhom": row["nhom"],
                           "lat": float(row["lat"]), "lon": float(row["lon"])})
        if len({p["stt"] for p in points}) != len(points):
            raise ValueError("STT mẫu thiết kế bị trùng")
        if not points:
            raise ValueError("Không tìm thấy điểm thiết kế trong sheet đầu tiên")
        return points
    finally:
        workbook.close()


class Mask:
    def __init__(self, dataset, boundary):
        self.dataset = dataset
        self.boundary = boundary

    def xy(self, lat, lon):
        x, y = transform("EPSG:4326", self.dataset.crs, [lon], [lat])
        return x[0], y[0]

    def contains(self, lat, lon):
        if not self.boundary.covers(Point(lon, lat)):
            return False
        value = float(next(self.dataset.sample([self.xy(lat, lon)]))[0])
        return math.isfinite(value) and 1 <= value <= 5


def correct_records(records, designs, masks, reference):
    """Chỉ sửa điểm đã có vị trí và đang ngoài mặt nạ cùng nhóm.

    Chọn mẫu gần nhất theo khoảng cách phẳng UTM, không đổi nhóm, cấp hạn,
    đánh giá hay ảnh khảo sát để làm khớp bản đồ.
    """
    candidates = {group: [] for group in GROUPS.values()}
    for point in designs:
        group = point["nhom"]
        if group not in masks or not masks[group].contains(point["lat"], point["lon"]):
            raise ValueError(f"Mẫu thiết kế #{point['stt']} không nằm đúng mặt nạ {group}")
        candidates[group].append(point)
    if any(not points for points in candidates.values()):
        raise ValueError("Thiếu mẫu tham chiếu cho một nhóm cây")

    result = copy.deepcopy(records)
    report = []
    for record in result:
        if record.get("nguon") in ("uoc_tinh_thiet_ke", "suy_ra"):
            continue
        # Recompute from the saved survey position so reruns never accumulate shifts.
        original = record.get("toa_do_goc") or {
            "lat": record.get("lat"), "lon": record.get("lon"),
            "nguon": record.get("nguon"), "ly_do": record.get("ly_do"),
        }
        lat, lon = original["lat"], original["lon"]
        group = GROUPS.get(record["lop_phu"])
        if lat is None or lon is None or group is None:
            continue
        mask = masks[group]
        if mask.contains(lat, lon):
            continue
        x, y = mask.xy(lat, lon)
        def distance(point):
            px, py = mask.xy(point["lat"], point["lon"])
            return math.hypot(x - px, y - py)
        nearest = min(candidates[group], key=lambda p: (distance(p), p["stt"]))
        moved = round(distance(nearest), 1)
        record["toa_do_goc"] = original
        record["lat"], record["lon"] = nearest["lat"], nearest["lon"]
        record["nguon"] = "tham_chieu_thiet_ke"
        record["hieu_chinh_toa_do"] = {
            "phuong_phap": "diem_thiet_ke_gan_nhat_cung_nhom",
            "tep_tham_chieu": reference["name"], "sha256_tham_chieu": reference["sha256"],
            "stt_diem_thiet_ke": nearest["stt"], "nhom": group, "nam_mat_na": 2025,
            "khoang_cach_dich_m": moved,
            "can_xac_minh": True, "lech_xa": moved > 500,
            "ghi_chu": "Vị trí hiển thị tham chiếu; chưa xác nhận đây là tâm mẫu khảo sát.",
        }
        report.append({
            "id_thuc_dia": record["id"], "uuid": record["uuid"], "nhom": group,
            "lat_goc": lat, "lon_goc": lon, "stt_mau_tham_chieu": nearest["stt"],
            "lat_hien_thi": nearest["lat"], "lon_hien_thi": nearest["lon"],
            "dich_chuyen_m": moved, "can_xac_minh": "Có",
            "lech_tren_500m": "Có" if moved > 500 else "Không",
            "phuong_phap": "Mẫu thiết kế gần nhất cùng nhóm, không xác nhận ghép mẫu thực tế",
        })
    return result, report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("xlsx", type=Path)
    parser.add_argument("--apply", action="store_true", help="Ghi vị trí hiển thị và báo cáo")
    args = parser.parse_args()
    input_path = ROOT / "data/thuc_dia.json"
    records = json.loads(input_path.read_text(encoding="utf-8"))
    designs = read_design(args.xlsx)
    features = json.loads((ROOT / "data/ranh.geojson").read_text())["features"]
    boundary = unary_union([shape(f["geometry"]) for f in features])
    reference = {"name": args.xlsx.name, "sha256": hashlib.sha256(args.xlsx.read_bytes()).hexdigest()}
    with ExitStack() as stack:
        masks = {g: Mask(stack.enter_context(rasterio.open(ROOT / f"data/CLASS_{g}/2025.tif")), boundary)
                 for g in GROUPS.values()}
        result, report = correct_records(records, designs, masks, reference)
        assert all(masks[GROUPS[r["lop_phu"]]].contains(r["lat"], r["lon"])
                   for r in result if r.get("hieu_chinh_toa_do"))
    print(f"{len(records)} bản ghi | {len(designs)} mẫu thiết kế | {len(report)} vị trí tham chiếu")
    print(f"{sum(r['lech_tren_500m'] == 'Có' for r in report)} điểm dịch trên 500 m, cần xác minh")
    print(f"{sum(r['lat'] is None for r in result)} mẫu chưa có vị trí, giữ nguyên")
    if not args.apply:
        print("Chạy thử: chưa ghi dữ liệu. Thêm --apply để áp dụng.")
        return
    backup = ROOT / "data/thuc_dia_truoc_hieu_chinh.json"
    if not backup.exists():
        backup.write_bytes(input_path.read_bytes())
    input_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    report_path = ROOT / "data/bao_cao_hieu_chinh_toa_do.csv"
    with report_path.open("w", encoding="utf-8-sig", newline="") as handle:
        fields = ["id_thuc_dia", "uuid", "nhom", "lat_goc", "lon_goc", "stt_mau_tham_chieu",
                  "lat_hien_thi", "lon_hien_thi", "dich_chuyen_m", "can_xac_minh", "lech_tren_500m", "phuong_phap"]
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(report)
    print("Đã ghi:", input_path, "| Báo cáo:", report_path)


if __name__ == "__main__":
    main()
