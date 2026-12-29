import unittest

from paired import percentages, verdict


class PairedTests(unittest.TestCase):
    def test_same_round_reference_and_overshoot(self):
        data = []
        for i, ref in enumerate([100, 200, 400], start=1):
            for mode, value in [("docker1", ref), ("wifi1", ref * 1.1), ("ls1", ref * 0.95)]:
                data.append({"pair": str(i), "mode": mode, "upload": value})
        rows = list(percentages(reversed(data)))
        self.assertEqual(verdict(rows), "LibreSpeed closer")
        for row in rows:
            self.assertAlmostEqual(row["gap_pp"], 5)
            self.assertAlmostEqual(row["wifi_signed"], 10)
            self.assertAlmostEqual(row["libre_signed"], -5)
            self.assertAlmostEqual(row["relative"], 100 * 15 / 95)

    def test_touching_ranges_require_more_runs(self):
        rows = [{"wifi_abs": x, "libre_abs": y} for x, y in [(4, 5), (5, 6), (4, 6)]]
        self.assertEqual(verdict(rows), "Repeat to five pairs")
        self.assertEqual(verdict(rows + rows[:2]), "No stable separation")

    def test_incomplete_or_duplicate(self):
        r = {"pair": "1", "mode": "docker1", "upload": "100"}
        with self.assertRaises(ValueError):
            list(percentages([r, r]))
        with self.assertRaises(KeyError):
            list(percentages([r]))


if __name__ == "__main__":
    unittest.main()
