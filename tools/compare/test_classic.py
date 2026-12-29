"""Checks for the loopback comparison and server-side accounting."""

import itertools
import json
import unittest

import classic


class ClassicTest(unittest.TestCase):
    def test_rotation(self):
        self.assertCountEqual(classic.ORDER, itertools.permutations((classic.W, classic.P, classic.G)))
        self.assertEqual(len(set(classic.KEYS)), 18)

    def setUp(self):
        self.events = []
        for name, size, count in [("upload", 20, 3), ("download", 100, 5)]:
            for i in range(count):
                self.events.append(dict(event=name, startedMs=i * 300, endedMs=2000,
                                        outcome="complete", status=200,
                                        contentLength=size << 20, bytes=size << 20))

    def summary(self):
        return classic.transfers("\n".join(map(json.dumps, self.events)))

    def test_partial_tail_and_ramp(self):
        self.events[0].update(outcome="cancelled", status=400, bytes=17)
        row = self.summary()
        self.assertEqual(row["read_bytes"], (40 << 20) + 17)
        self.assertEqual(row["cancelled"], 1)
        self.assertEqual(row["idle_ms"], 0)
        self.assertEqual(row["full_ms"], 1400)
        self.assertEqual(row["upload_ramp_ms"], 600)
        self.assertEqual(row["download_ramp_ms"], 1200)

    def test_unexpected_transfers(self):
        for change in [dict(outcome="cancelled", endedMs=1600), dict(status=429),
                       dict(bytes=30), dict(contentLength=8 << 20), dict(outcome="error")]:
            with self.subTest(change=change):
                event = self.events[0]
                self.events[0] = dict(event, **change)
                with self.assertRaises(ValueError):
                    self.summary()
                self.events[0] = event

    def test_missing_overlap(self):
        self.events[0]["endedMs"] = 600
        with self.assertRaises(ValueError):
            self.summary()
