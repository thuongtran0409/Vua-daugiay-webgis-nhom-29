import copy
import unittest

from hieu_chinh_toa_do import correct_records


class FakeMask:
    def __init__(self, allowed):
        self.allowed = allowed

    def xy(self, lat, lon):
        return lon * 1000, lat * 1000

    def contains(self, lat, lon):
        return (lat, lon) in self.allowed


class CoordinateCorrectionTests(unittest.TestCase):
    def setUp(self):
        self.designs = [
            {"stt": 1, "nhom": "CHN", "lat": 1, "lon": 1},
            {"stt": 2, "nhom": "CLN", "lat": 1, "lon": 2},
            {"stt": 3, "nhom": "CHN", "lat": 1, "lon": 3},
        ]
        self.masks = {"CHN": FakeMask({(1, 1), (1, 3)}), "CLN": FakeMask({(1, 2)})}
        self.reference = {"name": "samples.xlsx", "sha256": "reference-hash"}

    def record(self, lat, lon, group="Cây hàng năm"):
        return {"id": 1, "uuid": "survey-uuid", "lat": lat, "lon": lon, "nguon": "gps",
                "ly_do": None, "lop_phu": group, "cap_han": 5, "danh_gia": "Chưa chính xác"}

    def correct(self, records):
        return correct_records(records, self.designs, self.masks, self.reference)

    def test_valid_survey_is_unchanged(self):
        records = [self.record(1, 1)]
        result, report = self.correct(records)
        self.assertEqual(result, records)
        self.assertEqual(report, [])

    def test_selects_same_group_even_when_other_group_is_closer(self):
        source = self.record(1, 2.1)
        original = copy.deepcopy(source)
        result, report = self.correct([source])
        self.assertEqual((result[0]["lat"], result[0]["lon"]), (1, 3))
        self.assertEqual(result[0]["hieu_chinh_toa_do"]["stt_diem_thiet_ke"], 3)
        self.assertEqual(result[0]["toa_do_goc"]["lon"], 2.1)
        self.assertEqual(result[0]["cap_han"], original["cap_han"])
        self.assertEqual(result[0]["danh_gia"], original["danh_gia"])
        self.assertEqual(source, original)
        self.assertTrue(result[0]["hieu_chinh_toa_do"]["can_xac_minh"])
        self.assertEqual(len(report), 1)

    def test_missing_gps_is_not_invented(self):
        record = self.record(None, None)
        result, report = self.correct([record])
        self.assertEqual(result, [record])
        self.assertEqual(report, [])

    def test_rerun_is_idempotent(self):
        first, report = self.correct([self.record(1, 2.1)])
        second, second_report = self.correct(first)
        self.assertEqual(first, second)
        self.assertEqual(report, second_report)

    def test_preserves_estimate_imported_from_csv(self):
        record = self.record(1, 3)
        record['nguon'] = 'uoc_tinh_thiet_ke'
        record['toa_do_goc'] = {'lat': 1, 'lon': 2.1}
        record['hieu_chinh_toa_do'] = {'stt_diem_thiet_ke': 3}
        result, report = self.correct([record])
        self.assertEqual(result, [record])
        self.assertEqual(report, [])

    def test_reference_outside_mask_fails_before_mutation(self):
        self.designs[0]["lat"] = 99
        source = self.record(1, 2.1)
        with self.assertRaises(ValueError):
            self.correct([source])
        self.assertNotIn("toa_do_goc", source)

    def test_large_shift_is_marked_for_verification(self):
        result, report = self.correct([self.record(1, 20)])
        self.assertTrue(result[0]["hieu_chinh_toa_do"]["lech_xa"])
        self.assertEqual(report[0]["lech_tren_500m"], "Có")


if __name__ == "__main__":
    unittest.main()
