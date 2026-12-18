#!/usr/bin/env python3
"""
braun-shaver 抽出の回帰テスト。

実行: python3 scripts/extract/braun_shaver_test.py
"""

from __future__ import annotations

import csv
import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = Path(__file__).resolve().parent / "braun-shaver.py"
PDF = ROOT / "data/sources/shaver-blade-list-BRAUN.pdf"
PAGE1_CSV = ROOT / "data/seed/drafts/braun-shaver/page1-manual.csv"


def load_extract_module():
    spec = importlib.util.spec_from_file_location("braun_shaver_extract", SCRIPT)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


bs = load_extract_module()


def models(text: str) -> list[str]:
    return [p.model for p in bs.parse_device_entry(text)]


class NormalizePartTests(unittest.TestCase):
    def test_catalog_form(self):
        self.assertEqual(bs.normalize_part("F/C 94M"), "F/C94M")
        self.assertEqual(bs.normalize_part("F/ C 55B"), "F/C55B")
        self.assertEqual(bs.normalize_part("F/C 32B-6"), "F/C32B-6")
        self.assertEqual(bs.normalize_part("F/C 70S-3Z"), "F/C70S-3Z")
        self.assertEqual(bs.normalize_part("XT20"), "XT20")
        self.assertEqual(bs.normalize_part("NEVO-B"), "NEVO-B")

    def test_color_stripped_into_hint(self):
        self.assertEqual(bs.split_part_color("F/C 31S（シルバー）"), ("F/C31S", "シルバー"))
        self.assertEqual(bs.split_part_color("F/C 31B（黒）"), ("F/C31B", "黒"))

    def test_rejects_non_part(self):
        self.assertIsNone(bs.normalize_part("JANコード"))
        self.assertIsNone(bs.normalize_part("9465cc"))


class DeviceParseTests(unittest.TestCase):
    def test_hyphen_suffix_becomes_variant_alias(self):
        parsed = bs.parse_device_entry("9465cc（-V）")
        self.assertEqual([p.model for p in parsed], ["9465cc"])
        self.assertEqual(parsed[0].aliases, [("9465cc-V", "variant")])

        parsed = bs.parse_device_entry("9030s（-C/C1）")
        self.assertEqual([p.model for p in parsed], ["9030s"])
        self.assertEqual(
            parsed[0].aliases,
            [("9030s-C", "variant"), ("9030s-C1", "variant")],
        )

        parsed = bs.parse_device_entry("790cc-7（-SP/P/F/C）")
        self.assertEqual(parsed[0].model, "790cc-7")
        self.assertEqual(
            [a for a, _ in parsed[0].aliases],
            ["790cc-7-SP", "790cc-7-P", "790cc-7-F", "790cc-7-C"],
        )

        parsed = bs.parse_device_entry("5147s（-P/-TO）")
        self.assertEqual(parsed[0].model, "5147s")
        self.assertEqual(
            parsed[0].aliases,
            [("5147s-P", "variant"), ("5147s-TO", "variant")],
        )

    def test_kakushu_sets_has_variants(self):
        parsed = bs.parse_device_entry("3010s（各種）")
        self.assertEqual([p.model for p in parsed], ["3010s"])
        self.assertTrue(parsed[0].has_variants)
        self.assertIn("各種", parsed[0].note or "")

    def test_slash_and_prefix_spacing(self):
        self.assertEqual(models("9299cc/9299s"), ["9299cc", "9299s"])
        self.assertEqual(models("BS 9565"), ["BS9565"])
        self.assertEqual(models("M 1010-c"), ["M1010-c"])
        self.assertEqual(bs.normalize_device_base("M-1010-c"), "M1010-c")
        self.assertEqual(models("51-B1000s"), ["51-B1000s"])
        self.assertEqual(models("70-S7000cc"), ["70-S7000cc"])

    def test_non_hyphen_paren_kept_literal(self):
        self.assertEqual(models("Z-50（B）"), ["Z-50(B)"])

    def test_wf_color_and_edition(self):
        self.assertEqual(models("WF1s red"), ["WF1s"])
        parsed = bs.parse_device_entry("WF2s E2 white")
        self.assertEqual(parsed[0].model, "WF2s")
        self.assertEqual(parsed[0].aliases, [("WF2s E2", "variant")])

        parsed = bs.parse_device_entry("WF2s black（-BK/ CO）")
        self.assertEqual(len(parsed), 1)
        self.assertEqual(parsed[0].model, "WF2s")
        self.assertEqual(
            parsed[0].aliases,
            [("WF2s-BK", "variant"), ("WF2s-CO", "variant")],
        )
        self.assertIsNone(parsed[0].needs_review)


class Page1ManualCsvTests(unittest.TestCase):
    def test_csv_matches_spec(self):
        self.assertTrue(PAGE1_CSV.exists())
        with PAGE1_CSV.open(encoding="utf-8", newline="") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(len(rows), 11)
        by_blade = {
            (bs.normalize_part(r["blade"]) or r["blade"].replace(" ", "")): r
            for r in rows
        }

        def devices_of(pn: str) -> list[str]:
            raw = by_blade[pn]["devices"]
            out: list[str] = []
            for item in bs.split_csv_list(raw):
                out.extend(models(item))
            # unique preserve order
            seen = set()
            uniq = []
            for m in out:
                if m not in seen:
                    seen.add(m)
                    uniq.append(m)
            return uniq

        self.assertEqual(
            devices_of("F/C21B"),
            ["300s-B", "300s-R", "310s", "301s"],
        )
        self.assertEqual(len(devices_of("F/C55B")), 10)
        self.assertIn("62-S7650cc", devices_of("F/C64B"))
        self.assertEqual(len(devices_of("F/C64B")), 4)


class SplitAndMergeTests(unittest.TestCase):
    def w(self, text, x0, x1, top):
        return {"text": text, "x0": x0, "x1": x1, "top": top, "bottom": top + 6}

    def test_paren_overflow_split_at_column_edge(self):
        line = [
            self.w("320s-5", 169.2, 190.7, 495.2),
            self.w("（各種）", 187.7, 211.7, 496.4),
            self.w("330s-5", 213.5, 235.1, 495.2),
        ]
        got = [e.text for e in bs.split_line_entries(line, [166.2, 210.5, 255.0])]
        self.assertEqual(got, ["320s-5（各種）", "330s-5"])

    def test_prefix_and_model_joined(self):
        line = [self.w("BS", 80.1, 88.3, 540.9), self.w("9565", 89.6, 105.3, 540.9)]
        got = [e.text for e in bs.split_line_entries(line, [77.1, 126.1])]
        self.assertEqual(got, ["BS 9565"])

    def test_continuation_cell_attached_above(self):
        lines = [
            [bs.Entry("750cc-7", 123.8, 149.0, 270.0, 276.6)],
            [bs.Entry("（-C/SP/SP1）", 121.0, 160.0, 279.0, 285.6)],
        ]
        merged, warns = bs.merge_continuations(lines)
        self.assertEqual([e.text for e in merged], ["750cc-7（-C/SP/SP1）"])
        self.assertEqual(warns, [])


class JanTests(unittest.TestCase):
    def test_known_jans(self):
        for code in ("4210201394853", "4987176269720", "4987176325716", "4210201632078"):
            with self.subTest(code=code):
                self.assertTrue(bs.jan_check_digit_ok(code))

    def test_bad_jan(self):
        self.assertFalse(bs.jan_check_digit_ok("4210201394854"))
        self.assertFalse(bs.jan_check_digit_ok("421020139485"))


class DeviceRegexTests(unittest.TestCase):
    def test_samples_match(self):
        for s in (
            "9465cc",
            "9419s",
            "51-B1000s",
            "NEVO15010C",
            "BS9565",
            "M1010-c",
            "XT3000-b",
            "765cc-3E6",
            "790cc-4LDE-SP",
            "70-N1200s-MX",
            "CT3ccE9",
            "Z-50(B)",
            "790cc BOSS",
            "WF2s",
            "300s-B",
            "62-S7650cc",
        ):
            with self.subTest(s=s):
                self.assertRegex(s, bs.DEVICE_OK_RE)

    def test_garbage_rejected(self):
        for s in ("BS", "-V)", "9450cc(", "C1) 9293s", "F/C94M"):
            with self.subTest(s=s):
                self.assertIsNone(bs.DEVICE_OK_RE.match(s))


@unittest.skipUnless(PDF.exists() and PAGE1_CSV.exists(), "PDF/CSV がありません")
class PdfSmokeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.state, cls.ctx = bs.extract_all(PDF, None, page1_manual=PAGE1_CSV)
        cls.rows = {r.row_id: r for r in cls.state.review_rows}

    def devices_of(self, part: str) -> set[str]:
        return {l["device"] for l in self.state.links.values() if l["part"] == part}

    def aliases_of(self, model: str) -> dict[str, str]:
        return dict(self.ctx.aliases.get(model, []))

    def test_counts(self):
        self.assertGreaterEqual(len(self.state.parts), 15)
        self.assertGreaterEqual(len(self.state.devices), 80)

    def test_all_jans_valid(self):
        for pn, info in self.state.parts.items():
            with self.subTest(pn=pn):
                self.assertIsNotNone(info.jan_code)
                self.assertTrue(bs.jan_check_digit_ok(info.jan_code or ""))

    def test_cassette_interval_and_open_price(self):
        p = self.state.parts
        self.assertEqual(p["F/C96M"].replacement_interval_months, 18)
        self.assertEqual(p["F/C96M"].replacement_interval_text, "約18か月")
        self.assertIsNone(p["F/C31B"].replacement_interval_months)
        for info in p.values():
            self.assertIsNone(info.list_price)

    def test_series9_shared_between_94m_96m(self):
        d94, d96 = self.devices_of("F/C94M"), self.devices_of("F/C96M")
        # page2 の共通リストは 94M⊆96M。page1 早見表の現行SKUは 96M にのみ追加され得る
        self.assertTrue(d94 <= d96)
        self.assertIn("9465cc", d94)
        self.assertIn("9687cc", d94)
        self.assertIn("9577cc", d96)
        self.assertEqual(self.aliases_of("9577cc").get("9577cc-KG"), "variant")
        self.assertEqual(self.aliases_of("9465cc").get("9465cc-V"), "variant")

    def test_page2_validation_runs(self):
        bs.validate_extracted_devices(self.state, self.ctx)
        # 手入力行以外で、致命的な「ページ単語」「不一致」が大量に出ていないこと
        bad = [
            w
            for r in self.state.review_rows
            if r.page == 2
            for w in r.warnings
            if "ページ単語" in w or "不一致" in w
        ]
        self.assertLessEqual(len(bad), 5, bad[:10])

    def test_page1_manual_cards(self):
        # 300s-B/R は 300s（各種）の variant に統合。適合は F/C21B に残る
        self.assertTrue({"300s", "310s", "301s"} <= self.devices_of("F/C21B"))
        self.assertNotIn("300s-B", self.state.devices)
        self.assertNotIn("300s-R", self.state.devices)
        self.assertEqual(self.aliases_of("300s").get("300s-B"), "variant")
        self.assertEqual(self.aliases_of("300s").get("300s-R"), "variant")

        p1_55 = {
            "53-A72000cc",
            "53-B70000cc",
            "53-N72000cc",
            "53-A12000s",
            "53-B52000s",
            "53-B12000s",
            "53-N52000s",
            "52-A1200s",
            "52-M1200s",
            "52-R1200s",
        }
        self.assertTrue(p1_55 <= self.devices_of("F/C55B"))
        self.assertIn("62-S7650cc", self.devices_of("F/C64B"))
        self.assertIn("62-S7650s", self.devices_of("F/C64B"))

    def test_p1_merged_into_p2_variants(self):
        # 9577cc-KG / XT3000-b/c は別本体にせず p2 本体の alias
        self.assertNotIn("9577cc-KG", self.state.devices)
        self.assertEqual(self.aliases_of("9577cc").get("9577cc-KG"), "variant")
        self.assertNotIn("XT3000-b", self.state.devices)
        self.assertNotIn("XT3000-c", self.state.devices)
        self.assertEqual(self.aliases_of("XT3000").get("XT3000-b"), "variant")
        self.assertEqual(self.aliases_of("XT3000").get("XT3000-c"), "variant")
        # 3010s-BT/SP・3020s-B → has_variants 基本型番へ
        self.assertNotIn("3010s-BT", self.state.devices)
        self.assertNotIn("3010s-SP", self.state.devices)
        self.assertNotIn("3020s-B", self.state.devices)
        self.assertEqual(self.aliases_of("3010s").get("3010s-BT"), "variant")
        self.assertEqual(self.aliases_of("3020s").get("3020s-B"), "variant")
        # 適合は基本型番側（出どころ両方になり得る）
        self.assertIn("3010s", self.devices_of("F/C32B-6"))
        self.assertIn("3020s", self.devices_of("F/C32B-6"))
        # 62-S7650cc は別本体のまま
        self.assertIn("62-S7650cc", self.state.devices)
        remaining = sorted(self.ctx.page1_only_devices)
        self.assertIn("62-S7650cc", remaining)
        self.assertIn("XT5000", remaining)
        for nevo in (
            "NEVO11000C",
            "NEVO11010C",
            "NEVO15000C",
            "NEVO15010C",
            "NEVO15105C",
            "NEVO15115C",
        ):
            self.assertIn(nevo, remaining)
        self.assertEqual(len(remaining), 8)

    def test_no_normalized_alias_collisions(self):
        collisions = bs.check_normalized_alias_collisions(self.state, self.ctx)
        self.assertEqual(collisions, [])

    def test_series8_fc83m(self):
        d = self.devices_of("F/C83M")
        for m in (
            "8667cc",
            "8663cc",
            "8617s",
            "8613s",
            "8603se",
            "8320s",
            "8467cc",
            "8359s-SP",
        ):
            with self.subTest(m=m):
                self.assertIn(m, d)

    def test_series3_blocks(self):
        d21 = self.devices_of("F/C21B")
        self.assertTrue({"300s", "301s", "310s"} <= d21)
        # 300s-B/R は 300s の variant（本体一覧には出ない）
        self.assertEqual(self.aliases_of("300s").get("300s-B"), "variant")
        self.assertEqual(self.aliases_of("300s").get("300s-R"), "variant")

        d32b = self.devices_of("F/C32B-6")
        self.assertIn("3000s", d32b)
        self.assertIn("3010s", d32b)
        self.assertTrue(self.state.devices["3010s"].get("has_variants"))

        d32s = self.devices_of("F/C32S-6")
        self.assertIn("360s-5", d32s)
        self.assertIn("390cc-5", d32s)

    def test_part_meta(self):
        p = self.state.parts
        self.assertTrue(p["F/C94M"].is_integrated_set)
        self.assertFalse(p["F/C31B"].is_integrated_set)
        self.assertEqual(p["F/C31S"].name_hint, "コンビパック（シルバー）")
        self.assertEqual(p["F/C52B"].interchange_group, "cassette_s5_color")
        self.assertEqual(p["NEVO-S"].interchange_group, "nevo")

    def test_nevo_cards(self):
        self.assertEqual(
            self.devices_of("NEVO-B"), {"NEVO15010C", "NEVO15115C", "NEVO11010C"}
        )
        self.assertEqual(
            self.devices_of("NEVO-S"), {"NEVO15000C", "NEVO15105C", "NEVO11000C"}
        )
        self.assertTrue(
            self.devices_of("NEVO-B").isdisjoint(self.devices_of("NEVO-S"))
        )

    def test_fc70s_single_part_multi_rows(self):
        self.assertEqual(sum(1 for pn in self.state.parts if pn == "F/C70S-3Z"), 1)
        rows = [r for r in self.state.review_rows if "F/C70S-3Z" in r.blade_set]
        self.assertGreaterEqual(len(rows), 2)

    def test_wf2s_alias_variant(self):
        self.assertIn("WF2s", self.state.devices)
        self.assertNotIn("WF2s black(-BK/CO)", self.state.devices)
        aliases = self.aliases_of("WF2s")
        self.assertEqual(aliases.get("WF2s-BK"), "variant")
        self.assertEqual(aliases.get("WF2s-CO"), "variant")

    def test_type_numbers(self):
        self.assertIn("5762", self.ctx.type_numbers)
        # 5762 は F/C64B と F/C55B の両方
        models_5762 = self.ctx.type_numbers["5762"]
        self.assertIn("62-S7650cc", models_5762)
        self.assertIn("53-A72000cc", models_5762)
        self.assertIn("5766", self.ctx.type_numbers)

    def test_successors_defined(self):
        pairs = {(a, b) for a, b, _ in bs.PART_SUCCESSORS}
        self.assertIn(("F/C94M", "F/C96M"), pairs)
        self.assertIn(("F/C53B", "F/C55B"), pairs)
        self.assertIn(("F/C53B", "F/C64B"), pairs)

    def test_notation_diff_needs_review(self):
        self.assertTrue(
            any("62-S7650cc" in x and "62-S7650s" in x for x in self.state.needs_review)
        )

    def test_source_url_is_pdf(self):
        urls = {l["source_url"] for l in self.state.links.values()}
        self.assertEqual(urls, {bs.SOURCE_URL})
        self.assertTrue(bs.SOURCE_URL.endswith(".pdf"))

    def test_no_unassigned_words(self):
        self.assertFalse([w for w in self.state.warnings if "列ずれ疑い" in w])

    def test_manual_review_rows(self):
        manuals = [r for r in self.state.review_rows if r.manual]
        self.assertEqual(len(manuals), 11)
        self.assertTrue(all(r.page == 1 for r in manuals))


if __name__ == "__main__":
    unittest.main()
