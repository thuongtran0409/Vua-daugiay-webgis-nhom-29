"""Bổ sung vị trí ƯỚC TÍNH để trực quan hóa, không tạo GPS khảo sát giả.

python tools/bo_sung_toa_do_csv.py form.csv chia_mau.xlsx [--apply]
Giữ nguyên GPS trong đúng mặt nạ. Tọa độ bổ sung có cột nguồn, phương pháp,
GPS/UTM gốc và yêu cầu xác minh. File gốc được sao lưu trước khi ghi.
"""
import argparse
from collections import Counter
from contextlib import ExitStack
import csv
import hashlib
import json
import math
from pathlib import Path
import unicodedata

import openpyxl
import rasterio
from shapely.geometry import shape
from shapely.ops import unary_union

from hieu_chinh_toa_do import GROUPS, Mask, read_design, ROOT
from tao_du_lieu_thuc_dia import diem_den, trong_ranh

ORIGINAL = {9: "gps_goc_lat", 10: "gps_goc_lon", 11: "gps_goc_sai_so",
            12: "gps_goc_UTM_Northing", 13: "gps_goc_UTM_Easting", 14: "gps_goc_UTM_Zone"}
EXTRA = list(ORIGINAL.values()) + ["toa_do_nguon", "toa_do_can_xac_minh", "toa_do_phuong_phap",
    "stt_mau_tham_chieu", "toa_do_dich_chuyen_m", "toa_do_tham_chieu_tep",
    "toa_do_tham_chieu_sha256", "toa_do_nam_mat_na"]


def normalize(text):
    return ''.join(c for c in unicodedata.normalize('NFD', str(text).lower().replace('đ', 'd'))
                   if c.isalnum())


def assignments(path):
    book = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        people = {}
        for sheet in book.worksheets[1:]:
            rows = sheet.iter_rows(values_only=True)
            next(rows)
            people[normalize(sheet.title)] = {int(row[0]) for row in rows if row[0] is not None}
        return people
    finally:
        book.close()


def fill_rows(headers, rows, designs, masks, people, reference, standing=None):
    standing = standing or {}
    if len({r[0] for r in rows}) != len(rows):
        raise ValueError('UUID khảo sát trùng; chưa ghi dữ liệu')
    out_headers = list(headers) + [key for key in EXTRA if key not in headers]
    out_rows, statuses, report = [], [], []
    valid_designs = {group: [] for group in masks}
    for point in designs:
        group = point['nhom']
        if group not in masks or not masks[group].contains(point['lat'], point['lon']):
            raise ValueError(f"Mẫu #{point['stt']} ngoài mặt nạ đúng nhóm")
        valid_designs[group].append(point)
    if any(not points for points in valid_designs.values()):
        raise ValueError('Thiếu mẫu tham chiếu cho nhóm cây')

    used = set()
    for row in rows:
        original = list(row) + [''] * (len(out_headers) - len(row))
        values = dict(zip(headers, row))
        # A rerun uses the saved original measurements, never an imputed position as GPS.
        for column, name in ORIGINAL.items():
            raw = values.get(name, row[column])
            original[column] = raw
            original[out_headers.index(name)] = raw
        lat = float(original[9]) if original[9] else None
        lon = float(original[10]) if original[10] else None
        group = GROUPS[original[20].strip()]
        mask = masks[group]
        points = valid_designs[group]
        if lat is not None and lon is not None:
            xy = mask.xy(lat, lon)
            def distance(point):
                x, y = mask.xy(point['lat'], point['lon'])
                return math.hypot(xy[0] - x, xy[1] - y)
            nearest = min(points, key=lambda p: (distance(p), p['stt']))
            used.add(nearest['stt'])
            if mask.contains(lat, lon):
                status = {'kind': 'gps_goc', 'method': 'giu_nguyen_gps_trong_mat_na', 'point': None,
                          'distance': None, 'lat_goc': lat, 'lon_goc': lon, 'group': group}
            else:
                status = {'kind': 'uoc_tinh_thiet_ke', 'method': 'mau_thiet_ke_gan_nhat_cung_nhom',
                          'point': nearest, 'distance': round(distance(nearest), 1),
                          'lat_goc': lat, 'lon_goc': lon, 'group': group}
        else:
            status = {'kind': 'uoc_tinh_thiet_ke', 'method': 'phan_bo_uoc_tinh_thieu_gps',
                      'point': None, 'distance': None, 'lat_goc': lat, 'lon_goc': lon, 'group': group}
        out_rows.append(original)
        statuses.append(status)

    # No spatial anchor exists for these rows. Allocate unused design locations only
    # as a deterministic visualization, never claim that the survey took place there.
    for row, status in zip(out_rows, statuses):
        if status['kind'] != 'gps_goc' and status['point'] is None:
            available = [p for p in valid_designs[status['group']] if p['stt'] not in used]
            if not available:
                raise ValueError('Không đủ điểm thiết kế chưa dùng để phân bổ ước tính')
            person = normalize(row[7])
            assigned = people.get(person, set())
            if not assigned and person.startswith('kim'):
                assigned = people.get(person.removeprefix('kim'), set())
            preferred = [p for p in available if p['stt'] in assigned]
            point = min(preferred or available, key=lambda p: p['stt'])
            status['point'] = point
            used.add(point['stt'])

    # Runs after allocation so the remaining forms keep their existing design points.
    for row, status in zip(out_rows, statuses):
        if row[0] in standing and status['method'] == 'phan_bo_uoc_tinh_thieu_gps':
            if not row[15] or not row[16]:
                raise ValueError(f'Phiếu {row[0]}: có chỗ đứng nhưng thiếu góc hoặc khoảng cách')
            lat, lon = diem_den(*standing[row[0]], float(row[15]), float(row[16]))
            if not trong_ranh(lat, lon):
                raise ValueError(f'Phiếu {row[0]}: vị trí suy ra nằm ngoài ranh')
            status.update(kind='suy_ra', method='suy_ra_goc_khoang_cach',
                          point={'stt': '', 'lat': lat, 'lon': lon})

    source_index = headers.index('toa_do_nguon') if 'toa_do_nguon' in headers else None
    for i, (row, status, input_row) in enumerate(zip(out_rows, statuses, rows), 1):
        point = status['point']
        estimated = status['kind'] == 'uoc_tinh_thiet_ke'
        if point:
            lat, lon = f"{point['lat']:.6f}", f"{point['lon']:.6f}"
            # Keep the export's coordinate fields when its labeled estimate is unchanged.
            if (source_index is not None and source_index < len(input_row)
                    and input_row[source_index] == status['kind']
                    and input_row[9] and input_row[10]
                    and (float(input_row[9]), float(input_row[10])) == (float(lat), float(lon))):
                row[9:15] = input_row[9:15]
            else:
                row[9:12] = lat, lon, ''
                x, y = masks[status['group']].xy(point['lat'], point['lon'])
                row[12:15] = f'{y:.3f}', f'{x:.3f}', '48P'
        fields = {
            'toa_do_nguon': status['kind'], 'toa_do_can_xac_minh': 'Có' if point else '',
            'toa_do_phuong_phap': status['method'], 'stt_mau_tham_chieu': str(point['stt']) if point else '',
            'toa_do_dich_chuyen_m': str(status['distance']) if status['distance'] is not None else '',
            'toa_do_tham_chieu_tep': reference['name'] if estimated else '',
            'toa_do_tham_chieu_sha256': reference['sha256'] if estimated else '',
            'toa_do_nam_mat_na': '2025',
        }
        for key, value in fields.items():
            row[out_headers.index(key)] = value
        if status['kind'] != 'suy_ra' and not masks[status['group']].contains(float(row[9]), float(row[10])):
            raise ValueError(f'Vị trí xuất của dòng {i} nằm ngoài mặt nạ')
        report.append({'id_thuc_dia': i, 'uuid': row[0], 'nhom': status['group'],
            'nguon_toa_do': status['kind'], 'lat_goc': status['lat_goc'], 'lon_goc': status['lon_goc'],
            'lat_hien_thi': row[9], 'lon_hien_thi': row[10],
            'stt_mau_tham_chieu': point['stt'] if point else '',
            'dich_chuyen_m': status['distance'], 'phuong_phap': status['method'],
            'can_xac_minh': 'Có' if point else ''})
    return out_headers, out_rows, report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('csv_path', type=Path)
    parser.add_argument('xlsx', type=Path)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    with args.csv_path.open(encoding='utf-8-sig', newline='') as handle:
        table = list(csv.reader(handle))
    headers, rows = table[0], table[1:]
    standing_path = ROOT/'data/vi_tri_dung.csv'
    standing = {}
    if standing_path.exists():
        with standing_path.open(encoding='utf-8-sig', newline='') as handle:
            standing = {r['ec5_uuid']: (float(r['lat']), float(r['lon'])) for r in csv.DictReader(handle)}
    unknown = standing.keys() - {row[0] for row in rows}
    if unknown:
        raise ValueError(f'vi_tri_dung.csv có UUID lạ: {sorted(unknown)}')
    boundary = unary_union([shape(f['geometry']) for f in json.loads((ROOT/'data/ranh.geojson').read_text())['features']])
    reference = {'name': args.xlsx.name, 'sha256': hashlib.sha256(args.xlsx.read_bytes()).hexdigest()}
    with ExitStack() as stack:
        masks = {g: Mask(stack.enter_context(rasterio.open(ROOT/f'data/CLASS_{g}/2025.tif')), boundary) for g in GROUPS.values()}
        out_headers, out_rows, report = fill_rows(headers, rows, read_design(args.xlsx), masks, assignments(args.xlsx), reference, standing)
    print('Nguồn tọa độ:', dict(Counter(r['nguon_toa_do'] for r in report)))
    print('Phương pháp:', dict(Counter(r['phuong_phap'] for r in report)))
    if not args.apply:
        print('Chạy thử: chưa ghi CSV. Thêm --apply để áp dụng.')
        return
    backup = args.csv_path.with_name(args.csv_path.stem + '_gps_goc.csv')
    if not backup.exists():
        backup.write_bytes(args.csv_path.read_bytes())
    # Complete validation happened above; replace the CSV atomically.
    temp = args.csv_path.with_name('.' + args.csv_path.name + '.tmp')
    with temp.open('w', encoding='utf-8-sig', newline='') as handle:
        writer = csv.writer(handle)
        writer.writerow(out_headers)
        writer.writerows(out_rows)
    temp.replace(args.csv_path)
    report_path = ROOT/'data/bao_cao_toa_do_csv.csv'
    with report_path.open('w', encoding='utf-8-sig', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=report[0].keys())
        writer.writeheader()
        writer.writerows(report)
    print('Đã ghi:', args.csv_path, '| Bản gốc:', backup, '| Báo cáo:', report_path)


if __name__ == '__main__':
    main()
