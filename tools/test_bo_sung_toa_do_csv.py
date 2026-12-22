import unittest
from bo_sung_toa_do_csv import fill_rows, ORIGINAL
from tao_du_lieu_thuc_dia import convert_rows
from test_hieu_chinh_toa_do import FakeMask


class CsvCoordinatesTests(unittest.TestCase):
    def setUp(self):
        self.headers = [f'column_{i}' for i in range(27)]
        self.designs = [{'stt': 1, 'nhom': 'CHN', 'lat': 1, 'lon': 1},
                        {'stt': 2, 'nhom': 'CHN', 'lat': 1, 'lon': 2},
                        {'stt': 3, 'nhom': 'CLN', 'lat': 1, 'lon': 3}]
        self.masks = {'CHN': FakeMask({(1, 1), (1, 2)}), 'CLN': FakeMask({(1, 3)})}
        self.reference = {'name': 'design.xlsx', 'sha256': 'source-hash'}

    def row(self, lat='', lon='', uuid='survey'):
        row = [''] * 27
        row[0], row[7], row[9], row[10] = uuid, 'Thiên', str(lat), str(lon)
        row[11], row[17], row[19], row[20], row[26] = '6', '30', '5', 'Cây hàng năm', 'Chưa chính xác'
        return row

    def fill(self, rows, headers=None):
        return fill_rows(headers or self.headers, rows, self.designs, self.masks,
                         {'thien': {2}}, self.reference)

    def test_valid_gps_original_columns_untouched(self):
        source = self.row(1, 1)
        headers, rows, report = self.fill([source])
        self.assertEqual(rows[0][:27], source)
        self.assertEqual(report[0]['nguon_toa_do'], 'gps_goc')
        self.assertEqual(dict(zip(headers, rows[0]))['gps_goc_lat'], '1')

    def test_missing_gps_is_explicitly_estimated_and_uses_assignment(self):
        headers, rows, report = self.fill([self.row()])
        fields = dict(zip(headers, rows[0]))
        self.assertEqual(fields['toa_do_nguon'], 'uoc_tinh_thiet_ke')
        self.assertEqual(fields['stt_mau_tham_chieu'], '2')
        self.assertEqual(fields['gps_goc_lat'], '')
        self.assertEqual(rows[0][11], '')

    def test_rerun_does_not_turn_estimate_into_gps(self):
        headers, rows, report = self.fill([self.row()])
        second_headers, second_rows, second_report = self.fill(rows, headers)
        self.assertEqual((headers, rows, report), (second_headers, second_rows, second_report))

    def test_rerun_preserves_export_fields_for_an_unchanged_estimate(self):
        headers, rows, _ = self.fill([self.row()])
        rows[0][9:15] = ['1', '2', '3', '1000', '2000', '48P']
        _, second_rows, _ = self.fill(rows, headers)
        self.assertEqual(second_rows, rows)

    def test_other_survey_content_is_not_changed(self):
        source = self.row(1, 20)
        headers, rows, report = self.fill([source])
        for i in range(27):
            if i not in ORIGINAL:
                self.assertEqual(source[i], rows[0][i])
        self.assertEqual(rows[0][headers.index('gps_goc_lon')], '20')

    def test_standing_position_projects_by_bearing_and_distance(self):
        rows_in = [self.row(uuid='a'), self.row(uuid='b')]
        rows_in[0][15], rows_in[0][16] = '90', '100'
        standing = {'a': (10.9, 107.1)}
        run = lambda h, r: fill_rows(h, r, self.designs, self.masks, {'thien': {2}}, self.reference, standing)
        headers, rows, report = run(self.headers, rows_in)
        self.assertAlmostEqual(float(rows[0][9]), 10.9, places=5)
        self.assertAlmostEqual(float(rows[0][10]), 107.100916, places=5)
        self.assertEqual(report[0]['nguon_toa_do'], 'suy_ra')
        self.assertEqual(rows[1], self.fill(rows_in)[1][1])
        self.assertEqual(run(headers, rows), (headers, rows, report))
        record = convert_rows(headers, rows[:1])[0]
        self.assertEqual((record['nguon'], record['phuong_vi']), ('suy_ra', 90))
        self.assertNotIn('hieu_chinh_toa_do', record)

    def test_insufficient_unused_designs_fails(self):
        with self.assertRaises(ValueError):
            self.fill([self.row(uuid='a'), self.row(uuid='b'), self.row(uuid='c')])

    def test_duplicate_uuids_fail(self):
        with self.assertRaises(ValueError):
            self.fill([self.row(), self.row()])

    def test_importer_preserves_estimated_provenance(self):
        headers, rows, report = self.fill([self.row()])
        # Use valid geographic display positions for the conversion boundary check.
        rows[0][9:12] = '10.9', '107.1', '3'
        record = convert_rows(headers, rows)[0]
        self.assertEqual(record['nguon'], 'uoc_tinh_thiet_ke')
        self.assertIsNone(record['sai_so'])
        self.assertIsNone(record['toa_do_goc']['lat'])
        self.assertIsNone(record['hieu_chinh_toa_do']['khoang_cach_dich_m'])
        self.assertTrue(record['hieu_chinh_toa_do']['can_xac_minh'])
        self.assertEqual(record['danh_gia'], 'Chưa chính xác')


if __name__ == '__main__':
    unittest.main()
