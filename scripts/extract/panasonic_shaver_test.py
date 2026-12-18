#!/usr/bin/env python3
"""
panasonic-shaver 抽出の回帰テスト。

実行: python3 scripts/extract/panasonic_shaver_test.py
"""

from __future__ import annotations

import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = Path(__file__).resolve().parent / "panasonic-shaver.py"
PDF = ROOT / "data/sources/panasonic-shaver-blade-list-2026-11.pdf"


def load_extract_module():
    spec = importlib.util.spec_from_file_location("panasonic_shaver_extract", SCRIPT)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


ps = load_extract_module()


# 今回の不具合3件を含む期待本体品番（順序は問わない）
EXPECTED_ROW_DEVICES: dict[str, set[str]] = {
    # ES9610 一体型セット刃行
    "p1-coord-r0": {"ES-L650D", "ES-L650U", "ES-L670U", "ES-L690U"},
    # ES9510 一体型セット刃行
    "p1-coord-r4": {
        "ES-L550D",
        "ES-L570D",
        "ES-L580U",
        "ES-L550U",
        "ES-L570W",
        "ES-L551D",
        "ES-L571D",
        "ES-L551U",
        "ES-L571U",
    },
    # ES-CLV5E 行（膠着 ES-CLV5EES が出ないこと）
    "p1-coord-r7": {
        "ES-CLV5E",
        "ES-CLV7T",
        "ES-CLV9FX",
        "ES-LV5F",
        "ES-LV9E",
        "ES-CLV5F",
        "ES-CLV8E",
        "ES-CSV6S",
        "ES-LV5T",
        "ES-LV9EX",
        "ES-CLV5T",
        "ES-CLV9E",
        "ES-ELV7E",
        "ES-LV7E",
        "ES-LV9F",
        "ES-CLV7E",
        "ES-CLV9EX",
        "ES-ELV7T",
        "ES-LV7F",
        "ES-LV9FX",
        "ES-CLV7F",
        "ES-CLV9F",
        "ES-LV5E",
        "ES-LV7T",
        "ES-TLVFE",
    },
}

FORBIDDEN_DEVICES = {
    "ES-L650DES",
    "ES-L670UES",
    "ES-L550DES",
    "ES-CLV5EES",
}


class JoinLogicTests(unittest.TestCase):
    def test_glued_prefix_split(self):
        self.assertEqual(
            ps.extract_device_tokens("ES-CLV5EES-CLV7T"),
            ["ES-CLV5E", "ES-CLV7T"],
        )
        self.assertEqual(
            ps.extract_device_tokens("ES-L650DES-L650U"),
            ["ES-L650D", "ES-L650U"],
        )
        self.assertEqual(
            ps.extract_device_tokens("ES-L670UES-L690U"),
            ["ES-L670U", "ES-L690U"],
        )

    def test_prefix_never_appended_to_previous(self):
        # 無区切り連結の残骸があっても前トークン末尾に ES を残さない
        got = ps.extract_device_tokens("ES-L650DES-L670U")
        self.assertNotIn("ES-L650DES", got)
        self.assertIn("ES-L650D", got)
        self.assertIn("ES-L670U", got)

    def test_join_device_words_adjacent_prefix_only(self):
        words = [
            {"text": "ES-L650D", "x0": 100, "x1": 140, "top": 10},
            {"text": "ES", "x0": 100, "x1": 112, "top": 22},
            {"text": "-", "x0": 112, "x1": 116, "top": 22},
            {"text": "L670U", "x0": 116, "x1": 150, "top": 22},
            {"text": "ES-L690U", "x0": 100, "x1": 145, "top": 34},
        ]
        got = ps.join_device_words(words)
        self.assertEqual(set(got), {"ES-L650D", "ES-L670U", "ES-L690U"})

    def test_join_does_not_glue_complete_models(self):
        words = [
            {"text": "ES-CLV5E", "x0": 100, "x1": 140, "top": 10},
            {"text": "ES-CLV7T", "x0": 148, "x1": 188, "top": 10},
            {"text": "ES-LV9E", "x0": 196, "x1": 230, "top": 10},
        ]
        got = ps.join_device_words(words)
        self.assertEqual(got, ["ES-CLV5E", "ES-CLV7T", "ES-LV9E"])
        self.assertNotIn("ES-CLV5EES", got)

    def test_orphan_prefix_not_appended_backward(self):
        words = [
            {"text": "ES-CLV5E", "x0": 100, "x1": 140, "top": 10},
            {"text": "ES", "x0": 200, "x1": 212, "top": 10},  # 非隣接の孤立接頭辞
        ]
        got = ps.join_device_words(words)
        self.assertEqual(got, ["ES-CLV5E"])


class ValidationTests(unittest.TestCase):
    def test_suffix_and_double_es_detectors(self):
        self.assertTrue(ps.device_looks_suffix_glued("ES-CLV5EES"))
        self.assertTrue(ps.device_has_double_es("ES-CLV5EES"))
        # 実在する EX 末尾品番は許可リストで膠着扱いしない
        self.assertFalse(ps.device_looks_suffix_glued("ES-LV9EX"))
        self.assertFalse(ps.device_looks_suffix_glued("ES-CLV9EX"))
        self.assertFalse(ps.device_has_double_es("ES-LV9EX"))
        self.assertFalse(ps.device_looks_suffix_glued("ES-L650D"))


@unittest.skipUnless(PDF.exists(), "PDF がありません")
class PdfRegressionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import pdfplumber

        cls.rows_by_id: dict[str, list[str]] = {}
        with pdfplumber.open(PDF) as pdf:
            page = pdf.pages[0]
            # extract_page1_right_coordinate と同じバンド分割で対象行を検証
            state = ps.ExtractState()
            out = Path("/tmp/panasonic-shaver-test-images")
            out.mkdir(parents=True, exist_ok=True)
            ps.extract_page1_right_coordinate(state, page, out)
            for r in state.review_rows:
                cls.rows_by_id[r.row_id] = list(r.devices)

    def test_expected_devices_for_bug_rows(self):
        for row_id, expected in EXPECTED_ROW_DEVICES.items():
            with self.subTest(row_id=row_id):
                self.assertIn(row_id, self.rows_by_id)
                got = set(self.rows_by_id[row_id])
                self.assertEqual(got, expected)

    def test_forbidden_glued_devices_absent(self):
        all_devices = {d for ds in self.rows_by_id.values() for d in ds}
        for bad in FORBIDDEN_DEVICES:
            self.assertNotIn(bad, all_devices)


if __name__ == "__main__":
    unittest.main()
