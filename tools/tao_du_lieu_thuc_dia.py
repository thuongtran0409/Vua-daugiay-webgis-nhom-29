# -*- coding: utf-8 -*-
"""Chuyển CSV Epicollect thành JSON cho web, giữ nguồn tọa độ ước tính.

python tools/tao_du_lieu_thuc_dia.py form.csv [vi_tri_dung.csv] [--output path.json]
CSV bổ sung có toa_do_nguon=uoc_tinh_thiet_ke sẽ KHÔNG được coi là GPS thực đo.
"""
import argparse
import csv
import json
import math
from pathlib import Path

R = 6371008.8
BBOX = (107.05898, 10.848817, 107.19827, 10.997131)


def diem_den(lat, lon, az, d):
    p1, l1, t, dl = map(math.radians, (lat, lon, az, d / R * 180 / math.pi))
    p2 = math.asin(math.sin(p1)*math.cos(dl) + math.cos(p1)*math.sin(dl)*math.cos(t))
    l2 = l1 + math.atan2(math.sin(t)*math.sin(dl)*math.cos(p1), math.cos(dl) - math.sin(p1)*math.sin(p2))
    return math.degrees(p2), (math.degrees(l2) + 540) % 360 - 180


def trong_ranh(lat, lon):
    return BBOX[0] <= lon <= BBOX[2] and BBOX[1] <= lat <= BBOX[3]


def number(value):
    return float(value) if value not in ('', None) else None


def convert_rows(headers, rows, standing=None):
    standing = standing or {}
    out = []
    for i, row in enumerate(rows, 1):
        def g(k):
            return row[k].strip() if k < len(row) else ''
        extra = dict(zip(headers, row))
        source = extra.get('toa_do_nguon', '')
        if source not in ('', 'gps_goc', 'uoc_tinh_thiet_ke', 'suy_ra'):
            raise ValueError(f'Dòng {i}: nguồn tọa độ không nhận diện: {source}')
        estimated = source == 'uoc_tinh_thiet_ke'
        lat, lon = number(g(9)), number(g(10))
        nguon, ly_do = 'gps', None
        az, kc = number(g(15)), number(g(16))
        if estimated:
            if lat is None or lon is None or not trong_ranh(lat, lon):
                raise ValueError(f'Dòng {i}: thiếu vị trí ước tính hợp lệ')
            nguon = 'uoc_tinh_thiet_ke'
        elif source == 'suy_ra':
            if lat is None or lon is None or not trong_ranh(lat, lon):
                raise ValueError(f'Dòng {i}: thiếu vị trí suy ra hợp lệ')
            nguon = 'suy_ra'
        elif lat is None or lon is None:
            position = standing.get(g(0)) or standing.get(str(i))
            if position and az is not None and kc is not None:
                lat, lon = diem_den(position[0], position[1], az, kc)
                nguon = 'suy_ra'
            else:
                lat = lon = None
                ly_do = 'Không tiếp cận tâm mẫu, chưa có tọa độ vị trí đứng'
        elif not trong_ranh(lat, lon):
            ly_do = 'Tọa độ GPS nằm ngoài ranh phường Dầu Giây (%.5f, %.5f)' % (lat, lon)
            lat = lon = None
        record = dict(id=i, uuid=g(0), thoi_tiet=g(4), ngay=g(5), gio=g(6), nguoi=g(7), tiep_can=g(8),
            lat=None if lat is None else round(lat, 6), lon=None if lon is None else round(lon, 6),
            nguon=nguon if lat is not None else None, sai_so=None if estimated else number(g(11)), phuong_vi=az,
            khoang_cach=kc, kich_thuoc=number(g(17)), anh_mau=g(18), cap_han=int(float(g(19))) if g(19) else None,
            lop_phu=g(20), loai_cay=g(21), hien_trang=g(22), anh_duong=g(23), ghi_am=g(24),
            ghi_chu=g(25), danh_gia=g(26), ly_do=ly_do)
        if estimated:
            ref_id = int(extra['stt_mau_tham_chieu'])
            if ref_id < 1:
                raise ValueError(f'Dòng {i}: mã mẫu tham chiếu không hợp lệ')
            old_lat, old_lon = number(extra['gps_goc_lat']), number(extra['gps_goc_lon'])
            delta = number(extra['toa_do_dich_chuyen_m'])
            old_reason = None
            if old_lat is None or old_lon is None:
                old_reason = 'Chưa có GPS tâm mẫu'
            elif not trong_ranh(old_lat, old_lon):
                old_reason = 'GPS gốc nằm ngoài ranh phường Dầu Giây'
            record['toa_do_goc'] = {'lat': old_lat, 'lon': old_lon,
                'sai_so': number(extra.get('gps_goc_sai_so')),
                'nguon': 'gps' if old_lat is not None and old_lon is not None else None, 'ly_do': old_reason}
            record['hieu_chinh_toa_do'] = {
                'phuong_phap': extra['toa_do_phuong_phap'], 'tep_tham_chieu': extra['toa_do_tham_chieu_tep'],
                'sha256_tham_chieu': extra['toa_do_tham_chieu_sha256'], 'stt_diem_thiet_ke': ref_id,
                'nhom': 'CHN' if g(20) == 'Cây hàng năm' else 'CLN',
                'nam_mat_na': int(extra['toa_do_nam_mat_na']), 'khoang_cach_dich_m': delta,
                'can_xac_minh': True, 'lech_xa': delta is not None and delta > 500,
                'ghi_chu': 'Tọa độ ước tính để hiển thị; không phải GPS khảo sát đã xác minh.'}
        out.append(record)
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('csv_path', nargs='?', type=Path, default=Path('form-1__nhom-29.csv'))
    parser.add_argument('standing', nargs='?', type=Path)
    parser.add_argument('--output', type=Path, default=Path(__file__).resolve().parents[1]/'data/thuc_dia.json')
    args = parser.parse_args()
    standing = {}
    if args.standing:
        with args.standing.open(encoding='utf-8-sig', newline='') as handle:
            for row in csv.DictReader(handle):
                standing[(row.get('ec5_uuid') or row.get('stt') or '').strip()] = (float(row['lat']), float(row['lon']))
    with args.csv_path.open(encoding='utf-8-sig', newline='') as handle:
        table = list(csv.reader(handle))
    out = convert_rows(table[0], table[1:], standing)
    args.output.write_text(json.dumps(out, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('Tổng', len(out), '| có vị trí hiển thị', sum(p['lat'] is not None for p in out),
          '| ước tính', sum(p['nguon'] == 'uoc_tinh_thiet_ke' for p in out),
          '| chưa có vị trí', sum(p['lat'] is None for p in out))


if __name__ == '__main__':
    main()
