#!/usr/bin/env python3
"""
ブラウン公式「替刃互換表」PDF から
devices / parts / device_parts の下書き CSV と review.html を生成する。

使い方:
  python3 scripts/extract/braun-shaver.py \\
    [--pdf data/sources/shaver-blade-list-BRAUN.pdf] \\
    [--out data/seed/drafts/braun-shaver]

依存: pip install pdfplumber

PDF 構成:
  page 1: 現行 SKU の早見表（JAN / NEVO 本体はここにのみ記載）
  page 2: 罫線グリッドの詳細互換表。灰色のラベルセルに替刃品番+JAN、
          その右側の列セル群に本体型番が並ぶ。
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

try:
    import pdfplumber
except ImportError:
    print("pdfplumber が必要です: pip install pdfplumber", file=sys.stderr)
    sys.exit(1)

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (
    BrandOutputConfig,
    ExtractState,
    PartInfo,
    ReviewRow,
    jan_check_digit_ok,
    load_previous_review_rows,
    write_csv,
    write_outputs as common_write_outputs,
)

# PDF 自体の URL は不明。PDF に印字されている検索ページを出典とする
SOURCE_URL = (
    "https://braun-service.jp/wp/wp-content/uploads/2026/08/"
    "2aa4ff929e890cd6fb7281687b089e44.pdf"
)
BRAND = "Braun"
CATEGORY = "shaver"
DEFAULT_PDF = "data/sources/shaver-blade-list-BRAUN.pdf"
DEFAULT_OUT = "data/seed/drafts/braun-shaver"

# 同形状・PDF の後継注記に基づくグループ
INTERCHANGE_GROUPS: dict[str, str] = {
    "F/C94M": "cassette_s9",
    "F/C96M": "cassette_s9",
    "F/C70S-3Z": "cassette_s7",
    "F/C75S": "cassette_s7",
    "F/C64B": "cassette_s6",
    "F/C52B": "cassette_s5_color",
    "F/C52S": "cassette_s5_color",
    "F/C55B": "cassette_s5_successor",
    "F/C32B-6": "cassette_s3_32",
    "F/C32S-6": "cassette_s3_32",
    "F/C31B": "combo_31",
    "F/C31S": "combo_31",
    "NEVO-B": "nevo",
    "NEVO-S": "nevo",
}

# PDF 注記の後継関係（old → successor）。同一 old が複数 successor を持ち得る
PART_SUCCESSORS: list[tuple[str, str, str]] = [
    ("F/C92S", "F/C96M", "シリーズ9注記"),
    ("F/C92B", "F/C96M", "シリーズ9注記"),
    ("F/C92M", "F/C96M", "シリーズ9注記"),
    ("F/C94M", "F/C96M", "シリーズ9注記"),
    ("F/C73", "F/C75S", "シリーズ7注記"),
    ("F/C74", "F/C75S", "シリーズ7注記"),
    ("F/C53B", "F/C55B", "シリーズ5注記"),
    ("F/C54B", "F/C55B", "シリーズ5注記"),
    ("F/C53B", "F/C64B", "シリーズ6注記（F/C53B 後継としても記載）"),
]

DEFAULT_PAGE1_MANUAL = "data/seed/drafts/braun-shaver/page1-manual.csv"

PART_OK_RE = re.compile(r"^(?:F/C\d{2}[A-Z](?:-\d[A-Z]?)?|XT\d{2}|NEVO-[BS])$")
PART_SUFFIX_RE = re.compile(r"^\d{2}[A-Z](?:-\d[A-Z]?)?$")
JAN_RE = re.compile(r"^\d{13}$")
COLOR_PAREN_RE = re.compile(r"\(([^()]+)\)\s*$")

DEVICE_OK_RE = re.compile(
    r"""^(?:
        \d{3,4}[A-Za-z]{0,4}\d?(?:-[A-Za-z0-9]+)*(?:\ BOSS)?   # 9030s / 765cc-3E6 / 790cc BOSS
      | \d{2}-[A-Z]\d{4,5}(?:s|cc|cs)(?:-[A-Z]{1,3})?          # 51-B1000s / 70-N1200s-MX
      | BS\d{4}(?:E\d)?                                        # BS9565 / BS9591E3
      | M\d{4}(?:-c)?                                          # M1010-c
      | NEVO\d{5}[A-Z]                                         # NEVO15010C
      | XT\d{4}(?:-[a-z])?                                     # XT3000-b
      | CT\d(?:s|cc)(?:E\d)?                                   # CT4s / CT3ccE9
      | WF\ds                                                  # WF2s（色名は parse 側で除去）
      | Z-\d{2}\([A-Z]\)                                       # Z-50(B)
      | SC\d\ [A-Z][a-z]+                                      # SC1 Classic
      | cruZer\d\ face
      | MG\d{4}
    )$""",
    re.X,
)
# 推定件数用: 本体型番の先頭になり得る単語
MODEL_HEAD_RE = re.compile(
    r"^(?:\d{3,4}|\d{2}-[A-Z]|BS$|M$|M-\d|XT\d|CT\d|WF\d|Z-\d|SC\d|cruZer|MG\d|NEVO\d)"
)

_ASCII_TABLE = str.maketrans(
    {
        "（": "(",
        "）": ")",
        "－": "-",
        "−": "-",
        "–": "-",
        "—": "-",
        "／": "/",
        "＋": "+",
        "\u3000": " ",
        "\t": " ",
    }
)

# 罫線セルの判定（PDF ポイント）
LABEL_CELL_W = (30.0, 60.0)
LABEL_CELL_MIN_H = 17.0
HEADER_CELL_H = (8.0, 10.0)
COLUMN_CELL_MIN_W = 20.0
TABLE_RIGHT_DEFAULT = 570.0
LINE_TOL = 3.0
ENTRY_GAP = 2.0
SPACE_GAP = 0.8
CONT_X_TOL = 4.0
MIN_OVERLAP = 1.0

SECTION_SLUG = {
    "Series 9": "s9",
    "Series 8": "s8",
    "Series 7": "s7",
    "Series 6": "s6",
    "Series 5": "s5",
    "Series 3": "s3",
    "シリーズ9": "s9",
    "シリーズ8": "s8",
    "シリーズ7": "s7",
    "シリーズ6": "s6",
    "シリーズ5": "s5",
    "シリーズ3": "s3",
    "その他シリーズ": "other",
    "コンビパック": "combo",
    "BS型番の旧モデル": "bs-legacy",
    "NEVO": "nevo",
    "BRAUN mini": "braun-mini",
    "Body & Face Groomer PRO X": "body-face-groomer-pro-x",
}

# PDF セクション名 → devices.series（空文字は null）
SERIES_CANONICAL = {
    "Series 9": "シリーズ9",
    "Series 8": "シリーズ8",
    "Series 7": "シリーズ7",
    "Series 6": "シリーズ6",
    "Series 5": "シリーズ5",
    "Series 3": "シリーズ3",
    "NEVO": "NEVO",
}


def resolve_device_series(section: str, model: str) -> str:
    """PDF セクションと型番から devices.series を決める。見出しなしは空文字。"""
    section = (section or "").strip()
    model_u = to_ascii(model).upper().replace(" ", "")

    if section in SERIES_CANONICAL:
        return SERIES_CANONICAL[section]

    # コンビパック表の BS 旧モデルのみ。同セクションに紛れた非 BS は見出しなし扱い
    if section == "コンビパック":
        if model_u.startswith("BS"):
            return "BS型番の旧モデル"
        section = "その他シリーズ"

    if section == "その他シリーズ" or section == "page1早見表" or not section:
        if re.match(r"^M-?\d", model_u):
            return "BRAUN mini"
        if model_u.startswith("XT"):
            return "Body & Face Groomer PRO X"
        if model_u.startswith("BS"):
            return "BS型番の旧モデル"
        # CT / Z / cruZer / SC / WF / MG など見出しなし
        return ""

    # 既に正規化済みの日本語名など
    if section.startswith("シリーズ") or section in {
        "NEVO",
        "BRAUN mini",
        "Body & Face Groomer PRO X",
        "BS型番の旧モデル",
    }:
        return section

    return ""


# ---------------------------------------------------------------------------
# Normalization
# ---------------------------------------------------------------------------

def to_ascii(text: str) -> str:
    return re.sub(r"\s+", " ", text.translate(_ASCII_TABLE)).strip()


def split_part_color(raw: str) -> tuple[str | None, str | None]:
    """'F/C 31S（シルバー）' → ('F/C31S', 'シルバー')。品番として不正なら (None, color)。"""
    t = to_ascii(raw)
    color = None
    m = COLOR_PAREN_RE.search(t)
    if m:
        color = m.group(1).strip()
        t = t[: m.start()]
    pn = re.sub(r"\s+", "", t).upper()
    return (pn if PART_OK_RE.match(pn) else None), color


def normalize_part(raw: str) -> str | None:
    return split_part_color(raw)[0]


def normalize_device_base(text: str) -> str:
    t = to_ascii(text)
    # BS 9565 → BS9565 / M 1010-c, M-1010-c → M1010-c
    t = re.sub(r"^(BS|M)[\s-]+(?=\d)", r"\1", t)
    return t


COLOR_WORDS = frozenset(
    {
        "red",
        "white",
        "blue",
        "black",
        "silver",
        "gold",
        "grey",
        "gray",
    }
)
EDITION_TOKEN_RE = re.compile(r"^E\d$", re.I)

_STEM_RE = re.compile(
    r"^(?:"
    r"\d{3,4}[A-Za-z]{0,4}\d?(?:-[A-Za-z0-9]+)*|"
    r"\d{2}-[A-Z]\d{4,5}(?:s|cc|cs)|"
    r"BS\d{4}(?:E\d)?|"
    r"M\d{4}(?:-c)?|"
    r"NEVO\d{5}[A-Z]|"
    r"XT\d{4}|"
    r"CT\d(?:s|cc)(?:E\d)?|"
    r"WF\ds|"
    r"Z-\d{2}|"
    r"MG\d{4}"
    r")$",
    re.I,
)


@dataclass
class ParsedDevice:
    model: str
    note: str | None = None
    # (alias, alias_type) — 括弧サフィックスは variant
    aliases: list[tuple[str, str]] = field(default_factory=list)
    needs_review: str | None = None
    has_variants: bool = False


def _hyphen_suffix_tokens(inner_c: str) -> list[str] | None:
    """'-BK/CO' / '-SP/P/F/C' → ['-BK','-CO'] 等。先頭が '-' のサフィックス列のみ。

    括弧内の F/C は替刃品番ではなく F と C の2サフィックスとして扱う。
    """
    tokens = [x for x in inner_c.split("/") if x]
    if not tokens or not tokens[0].startswith("-"):
        return None
    out: list[str] = []
    for tok in tokens:
        out.append(tok if tok.startswith("-") else f"-{tok}")
    return out


def _strip_color_and_edition(base: str) -> tuple[str, list[tuple[str, str]], str | None]:
    """'WF2s E2 white' → ('WF2s', [('WF2s E2','variant')], None)。迷うものは要確認。"""
    parts = base.split()
    if len(parts) == 1:
        return base, [], None
    stem = parts[0]
    # WF 系は色名を捨て、E1/E2 は alias（DEVICE_OK より先に処理）
    if re.fullmatch(r"WF\ds", stem, re.I):
        aliases: list[tuple[str, str]] = []
        unknown: list[str] = []
        for tok in parts[1:]:
            low = tok.lower()
            if low in COLOR_WORDS:
                continue
            if EDITION_TOKEN_RE.match(tok):
                aliases.append((f"{stem} {tok.upper()}", "variant"))
                continue
            unknown.append(tok)
        review = (
            f"空白入り型番の残りトークン要確認: {base} → {unknown}"
            if unknown
            else None
        )
        return stem, aliases, review
    # SC1 Classic / cruZer5 face / 790cc BOSS など空白込み正規品番はそのまま
    if DEVICE_OK_RE.match(base):
        return base, [], None
    if not _STEM_RE.match(stem):
        return base, [], f"空白入り型番のステムが判断できない: {base}"
    aliases = []
    unknown = []
    for tok in parts[1:]:
        low = tok.lower()
        if low in COLOR_WORDS:
            continue
        if EDITION_TOKEN_RE.match(tok):
            aliases.append((f"{stem} {tok.upper()}", "variant"))
            continue
        unknown.append(tok)
    review = None
    if unknown:
        review = f"空白入り型番の残りトークン要確認: {base} → {unknown}"
    return stem, aliases, review


def parse_device_entry(text: str) -> list[ParsedDevice]:
    """1セル分の本体表記を展開する。

    - 9030s（-C/C1） → 本体 9030s、alias 9030s-C / 9030s-C1（variant）
    - 790cc-7（-SP/P/F/C） → 本体 790cc-7、alias -SP/-P/-F/-C
    - WF2s black（-BK/ CO） → 本体 WF2s、alias WF2s-BK / WF2s-CO
    - WF1s red / WF2s E2 white → 本体 WF1s / WF2s（色は捨て、E2 は alias）
    - 3010s（各種） → 3010s（has_variants=true）
    - 9299cc/9299s → 2機種
    - Z-50（B） → Z-50(B)（ハイフン無し括弧は展開せずそのまま）
    """
    t = to_ascii(text)
    if not t:
        return []
    m = re.fullmatch(r"(?P<base>[^()]+?)\s*\((?P<inner>[^()]*)\)", t)
    base, inner = (m.group("base"), m.group("inner")) if m else (t, None)
    bases = [b for b in (normalize_device_base(x) for x in base.split("/")) if b]
    out: list[ParsedDevice] = []
    for b in bases:
        stem, color_aliases, color_review = _strip_color_and_edition(b)
        if inner is None:
            out.append(
                ParsedDevice(
                    stem,
                    note=(
                        f"PDF表記 {b} → 本体 {stem}"
                        if stem != b
                        else None
                    ),
                    aliases=color_aliases,
                    needs_review=color_review,
                )
            )
            continue
        inner_c = re.sub(r"\s+", "", inner)
        if inner_c == "各種":
            out.append(
                ParsedDevice(
                    stem,
                    note=f"PDF表記 {b}（各種）: 各種派生型番を含む",
                    aliases=color_aliases,
                    needs_review=color_review,
                    has_variants=True,
                )
            )
            continue
        suffixes = _hyphen_suffix_tokens(inner_c)
        if suffixes is not None:
            note = f"PDF表記 {b}({inner_c}) → 本体 {stem}、alias にサフィックス"
            aliases = list(color_aliases)
            aliases.extend((f"{stem}{suf}", "variant") for suf in suffixes)
            out.append(
                ParsedDevice(
                    stem,
                    note=note,
                    aliases=aliases,
                    needs_review=color_review,
                )
            )
        else:
            # ハイフン無し括弧（Z-50（B）等）は PDF 表記のまま残す
            out.append(
                ParsedDevice(
                    f"{stem}({inner_c})",
                    aliases=color_aliases,
                    needs_review=color_review,
                )
            )
    return out


def entry_base_models(text: str) -> list[str]:
    """括弧サフィックスを除いた基底型番（'/' 区切りは分割）。ページ照合・件数比較用。"""
    t = re.sub(r"\s*\([^()]*\)$", "", to_ascii(text))
    out: list[str] = []
    for x in t.split("/"):
        if not x.strip():
            continue
        stem, _, _ = _strip_color_and_edition(normalize_device_base(x))
        out.append(stem)
    return out


def part_slug(pn: str) -> str:
    return re.sub(r"[^a-z0-9-]+", "", pn.lower())


def nospace(text: str) -> str:
    return re.sub(r"\s+", "", to_ascii(text))


# ---------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------

def v_overlap(a_top: float, a_bot: float, b_top: float, b_bot: float) -> float:
    return min(a_bot, b_bot) - max(a_top, b_top)


def center_in(w: dict[str, Any], box: tuple[float, float, float, float]) -> bool:
    cx = (w["x0"] + w["x1"]) / 2
    cy = (w["top"] + w["bottom"]) / 2
    return box[0] <= cx <= box[2] and box[1] <= cy <= box[3]


def cluster_lines(words: list[dict[str, Any]], tol: float = LINE_TOL) -> list[list[dict[str, Any]]]:
    lines: list[list[dict[str, Any]]] = []
    for w in sorted(words, key=lambda w: (w["top"], w["x0"])):
        if lines and w["top"] - lines[-1][0]["top"] <= tol:
            lines[-1].append(w)
        else:
            lines.append([w])
    return [sorted(line, key=lambda w: w["x0"]) for line in lines]


def join_words(words: list[dict[str, Any]]) -> str:
    text = ""
    prev_x1: float | None = None
    for w in words:
        if prev_x1 is not None and w["x0"] - prev_x1 > SPACE_GAP:
            text += " "
        text += w["text"]
        prev_x1 = w["x1"] if prev_x1 is None else max(prev_x1, w["x1"])
    return text


@dataclass
class Entry:
    text: str
    x0: float
    x1: float
    top: float
    bottom: float


def split_line_entries(line: list[dict[str, Any]], edges: list[float]) -> list[Entry]:
    """同一行の単語を、隙間または列罫線でセル単位に分割する。"""
    groups: list[list[dict[str, Any]]] = []
    cur: list[dict[str, Any]] = []
    cur_x0 = cur_x1 = 0.0
    for w in line:
        if cur:
            gap = w["x0"] - cur_x1
            # 括弧グリフは列罫線をはみ出すことがあるため、開始位置同士で列をまたぐか判定する
            crosses = any(cur_x0 + 1.0 < e <= w["x0"] + 0.5 for e in edges)
            if gap > ENTRY_GAP or crosses:
                groups.append(cur)
                cur = []
        if not cur:
            cur_x0, cur_x1 = w["x0"], w["x1"]
        cur.append(w)
        cur_x1 = max(cur_x1, w["x1"])
    if cur:
        groups.append(cur)
    return [
        Entry(
            text=join_words(g),
            x0=min(w["x0"] for w in g),
            x1=max(w["x1"] for w in g),
            top=min(w["top"] for w in g),
            bottom=max(w["bottom"] for w in g),
        )
        for g in groups
    ]


def merge_continuations(
    lines: list[list[Entry]],
) -> tuple[list[Entry], list[str]]:
    """'（-C/SP/SP1）' だけの継続セルを直上の同列セルへ連結する。"""
    merged: list[Entry] = []
    warns: list[str] = []
    for line in lines:
        for e in line:
            if e.text.startswith(("(", "（")):
                above = [
                    p
                    for p in merged
                    if abs(p.x0 - e.x0) <= CONT_X_TOL and 0 < e.top - p.top < 14
                ]
                if above:
                    target = max(above, key=lambda p: p.top)
                    target.text = f"{target.text}{e.text}"
                    target.bottom = max(target.bottom, e.bottom)
                    continue
                warns.append(f"継続セルの親が見つからない: {to_ascii(e.text)}")
            merged.append(e)
    return merged, warns


def column_major(entries: list[Entry]) -> list[Entry]:
    xs = sorted({round(e.x0, 1) for e in entries})
    col_of: dict[float, int] = {}
    col = -1
    prev: float | None = None
    for x in xs:
        if prev is None or x - prev > 5.0:
            col += 1
        col_of[x] = col
        prev = x
    return sorted(entries, key=lambda e: (col_of[round(e.x0, 1)], e.top))


def estimate_model_count(words: list[dict[str, Any]]) -> int:
    """単語塊から本体型番数を独立に推定（BS/M 接頭辞+数字は1件）。"""
    count = 0
    for line in cluster_lines(words):
        prev: dict[str, Any] | None = None
        for w in line:
            t = to_ascii(w["text"])
            glued_to_prefix = (
                prev is not None
                and to_ascii(prev["text"]) in ("BS", "M")
                and w["x0"] - prev["x1"] < ENTRY_GAP
            )
            if MODEL_HEAD_RE.match(t) and not glued_to_prefix:
                count += 1 + (t.count("/") if not t.startswith("-") else 0)
            prev = w
    return count


# ---------------------------------------------------------------------------
# Extraction context
# ---------------------------------------------------------------------------

@dataclass
class BlockPart:
    part_number: str
    color: str | None
    jan: str | None
    label_top: float


@dataclass
class BraunContext:
    page_vocabs: dict[int, str] = field(default_factory=dict)
    device_bases: dict[str, set[str]] = field(default_factory=dict)
    row_bases: dict[str, list[str]] = field(default_factory=dict)
    page1_parts: set[str] = field(default_factory=set)
    page2_parts: set[str] = field(default_factory=set)
    page1_devices: set[str] = field(default_factory=set)
    page2_devices: set[str] = field(default_factory=set)
    # device_model -> list of (alias, alias_type)
    aliases: dict[str, list[tuple[str, str]]] = field(default_factory=dict)
    # (device, part) -> frozenset({"p1","p2"})
    link_sources: dict[tuple[str, str], set[str]] = field(default_factory=dict)
    # type_number -> set of device models
    type_numbers: dict[str, set[str]] = field(default_factory=dict)
    page1_only_devices: set[str] = field(default_factory=set)
    page2_only_devices: set[str] = field(default_factory=set)
    # page1 手入力カードごとの生テキスト（review 用）
    page1_raw: dict[str, str] = field(default_factory=dict)
    # p1→p2 variant 統合ログ
    merged_p1_into_p2: list[str] = field(default_factory=list)


def build_page_vocab(page) -> str:
    """行ごとに単語を空白なしで連結した文字列（本体型番の部分一致照合用）。"""
    words = page.extract_words()
    return "\n".join(
        "".join(nospace(w["text"]) for w in line) for line in cluster_lines(words)
    )


def ensure_part(
    state: ExtractState,
    pn: str,
    *,
    is_integrated_set: bool = False,
    name_hint: str | None = None,
) -> PartInfo:
    info = state.parts.get(pn)
    if info is None:
        info = PartInfo(part_number=pn, part_type="blade_set")
        state.parts[pn] = info
    if is_integrated_set:
        info.is_integrated_set = True
    if name_hint and not info.name_hint:
        info.name_hint = name_hint
    if not PART_OK_RE.match(pn):
        state.warnings.append(f"替刃品番形式が想定外: {pn}")
    return info


def set_part_jan(state: ExtractState, pn: str, jan: str | None, where: str) -> None:
    if not jan:
        return
    if not jan_check_digit_ok(jan):
        state.warnings.append(f"{where}: {pn} の JAN チェックディジット不正: {jan}")
        return
    info = state.parts[pn]
    if info.jan_code and info.jan_code != jan:
        state.warnings.append(
            f"{where}: {pn} の JAN 不一致: 既存={info.jan_code} / 新={jan}"
        )
        return
    info.jan_code = jan


def device_display_name(series: str, model: str) -> str:
    series = (series or "").strip()
    if series:
        return f"ブラウン {series} {model}"
    return f"ブラウン {model}"


def _series_rank(series: str) -> int:
    """大きいほど優先（シリーズN > 固有名 > BS旧モデル > 空）。"""
    if re.match(r"^シリーズ\d+$", series or ""):
        return 40
    if series in {"NEVO", "BRAUN mini", "Body & Face Groomer PRO X"}:
        return 30
    if series == "BS型番の旧モデル":
        return 10
    if series:
        return 20
    return 0


def add_device(
    state: ExtractState,
    ctx: BraunContext,
    model: str,
    base: str,
    series: str,
    *,
    has_variants: bool = False,
) -> None:
    series = resolve_device_series(series, model)
    if model not in state.devices:
        state.devices[model] = {
            "name": device_display_name(series, model),
            "series": series,
            "is_new_model": False,
            "has_variants": bool(has_variants),
        }
    else:
        if has_variants:
            state.devices[model]["has_variants"] = True
        prev = (state.devices[model].get("series") or "").strip()
        if _series_rank(series) > _series_rank(prev):
            state.devices[model]["series"] = series
            state.devices[model]["name"] = device_display_name(series, model)
    ctx.device_bases.setdefault(model, set()).add(base)


def add_aliases(
    state: ExtractState,
    ctx: BraunContext,
    model: str,
    aliases: list[tuple[str, str]],
) -> None:
    if not aliases:
        return
    bucket = ctx.aliases.setdefault(model, [])
    seen = {(a, t) for a, t in bucket}
    for alias, alias_type in aliases:
        key = (alias, alias_type)
        if key in seen:
            continue
        if alias == model:
            continue
        bucket.append((alias, alias_type))
        seen.add(key)


def add_link(
    state: ExtractState,
    ctx: BraunContext,
    device: str,
    part: str,
    *,
    note: str | None,
    row_id: str,
    source: str,
) -> None:
    key = (device, part, "blade_set")
    src_key = (device, part)
    ctx.link_sources.setdefault(src_key, set()).add(source)
    if key not in state.links:
        state.links[key] = {
            "device": device,
            "part": part,
            "role": "blade_set",
            "note": note,
            "row_id": row_id,
            "source_url": SOURCE_URL,
            "verified": False,
            "fit_source": source,
        }
    else:
        existing = state.links[key]
        sources = ctx.link_sources[src_key]
        if sources == {"p1", "p2"}:
            existing["fit_source"] = "両方"
        elif "p1" in sources:
            existing["fit_source"] = "p1"
        else:
            existing["fit_source"] = "p2"
        # 代表 row_id は page2 を優先（review の主対象）
        if source == "p2" and not str(existing.get("row_id", "")).startswith("p2-"):
            existing["row_id"] = row_id
        if note and note not in (existing.get("note") or ""):
            prev = existing.get("note") or ""
            existing["note"] = f"{prev}; {note}" if prev else note
    # 同一 (device, part, role) が別箇所に再掲されても適合は1行。
    # レビュー行（row_id）は箇所ごとに別途残る。


def save_crop(page, bbox: tuple[float, float, float, float], img_path: Path) -> bool:
    x0, top, x1, bottom = bbox
    pad = 3.0
    clip = page.crop(
        (
            max(0.0, x0 - pad),
            max(0.0, top - pad),
            min(float(page.width), x1 + pad),
            min(float(page.height), bottom + pad),
        )
    )
    img_path.parent.mkdir(parents=True, exist_ok=True)
    clip.to_image(resolution=150).save(img_path)
    return True


# ---------------------------------------------------------------------------
# Page 2: detailed compatibility grid
# ---------------------------------------------------------------------------

def detect_sections(words: list[dict[str, Any]]) -> list[tuple[float, str]]:
    """(top, セクション名) を top 昇順で返す。"""
    secs: list[tuple[float, str]] = []
    by_line = cluster_lines(words)
    for line in by_line:
        for i, w in enumerate(line):
            t = w["text"]
            size = float(w.get("size") or 0)
            if t == "Series" and size >= 10 and i + 1 < len(line):
                nxt = line[i + 1]
                if re.fullmatch(r"\d", nxt["text"]) and nxt["x0"] - w["x1"] < 5:
                    secs.append((w["top"], f"Series {nxt['text']}"))
            elif t.startswith("その他シリーズ"):
                secs.append((w["top"], "その他シリーズ"))
            elif t.startswith("網刃・内刃単体タイプ"):
                secs.append((w["top"], "コンビパック"))
    return sorted(secs)


def section_notes(page, top: float) -> list[str]:
    band = page.crop((180.0, max(0.0, top - 4), float(page.width) - 15, top + 12))
    text = re.sub(r"\s+", "", to_ascii(band.extract_text() or ""))
    if "※" not in text:
        return []
    return [s if s.startswith("※") else f"※{s}" for s in re.split(r"(?=※)", text) if s.strip("※")]


def detect_label_cells(page, words: list[dict[str, Any]]) -> list[dict[str, Any]]:
    cells = []
    for r in page.rects:
        w, h = r["width"], r["height"]
        if not (LABEL_CELL_W[0] <= w <= LABEL_CELL_W[1] and h >= LABEL_CELL_MIN_H):
            continue
        box = (r["x0"], r["top"], r["x1"], r["bottom"])
        inner = [wd for wd in words if center_in(wd, box)]
        if any(wd["text"] == "F/C" or re.fullmatch(r"XT\d{2}", wd["text"]) for wd in inner):
            cells.append({"box": box, "words": inner})
    cells.sort(key=lambda c: (c["box"][1], c["box"][0]))
    return cells


def header_cells(page, words: list[dict[str, Any]]) -> list[tuple[float, float, float, float]]:
    """「交換用替刃型番」見出しセル。同寸の本体列セルと区別するため文字で判定する。"""
    heads = [w for w in words if w["text"] == "交換用替刃型番"]
    out = []
    for r in page.rects:
        if not (
            LABEL_CELL_W[0] <= r["width"] <= LABEL_CELL_W[1]
            and HEADER_CELL_H[0] <= r["height"] <= HEADER_CELL_H[1]
        ):
            continue
        box = (r["x0"], r["top"], r["x1"], r["bottom"])
        if any(center_in(h, box) for h in heads):
            out.append(box)
    return out


def parse_label_cell(cell_words: list[dict[str, Any]]) -> list[BlockPart]:
    parts: list[BlockPart] = []
    jans = sorted(
        (w for w in cell_words if JAN_RE.match(w["text"])), key=lambda w: w["top"]
    )
    for line in cluster_lines(cell_words):
        for i, w in enumerate(line):
            raw: str | None = None
            if w["text"] == "F/C" and i + 1 < len(line):
                nxt = line[i + 1]
                if nxt["x0"] - w["x1"] < 3 and PART_SUFFIX_RE.match(nxt["text"].split("（")[0]):
                    raw = "F/C" + nxt["text"]
                    rest = line[i + 2 :]
                    if rest and rest[0]["text"].startswith("（"):
                        raw += rest[0]["text"]
            elif re.fullmatch(r"XT\d{2}", w["text"]):
                raw = w["text"]
            if raw:
                pn, color = split_part_color(raw)
                if pn:
                    parts.append(BlockPart(pn, color, None, w["top"]))
    used: set[int] = set()
    for p in sorted(parts, key=lambda p: p.label_top):
        for j, jw in enumerate(jans):
            if j not in used and jw["top"] > p.label_top:
                p.jan = jw["text"]
                used.add(j)
                break
    return parts


def extract_page2(state: ExtractState, ctx: BraunContext, page, image_dir: Path | None) -> None:
    words = page.extract_words(extra_attrs=["size"])
    sections = detect_sections(words)
    notes_by_section = {name: section_notes(page, top) for top, name in sections}
    cells = detect_label_cells(page, words)
    headers = header_cells(page, words)
    v_lines = [
        (l["x0"], l["top"], l["bottom"]) for l in page.lines if abs(l["x1"] - l["x0"]) < 1
    ]

    blocks = []
    for cell in cells:
        x0, top, x1, bottom = cell["box"]
        right = TABLE_RIGHT_DEFAULT
        for other in [c["box"] for c in cells] + headers:
            if other == cell["box"] or other[0] < x1 - 0.5:
                continue
            if v_overlap(top, bottom, other[1], other[3]) > MIN_OVERLAP:
                right = min(right, other[0])
        section = ""
        for s_top, s_name in sections:
            if s_top < top:
                section = s_name
        parts = parse_label_cell(cell["words"])
        if not parts:
            state.warnings.append(f"page2: ラベルセルから替刃品番を読めない: {cell['box']}")
            continue
        blocks.append(
            {
                "cell": cell["box"],
                "region": (x1, top, right, bottom),
                "section": section,
                "parts": parts,
            }
        )

    covered = [b["region"] for b in blocks] + [b["cell"] for b in blocks]
    table_top = min((b["cell"][1] for b in blocks), default=0.0)
    table_bottom = max((b["cell"][3] for b in blocks), default=0.0)
    for w in words:
        if not (table_top <= w["top"] <= table_bottom):
            continue
        if MODEL_HEAD_RE.match(to_ascii(w["text"])) and not any(center_in(w, box) for box in covered):
            state.warnings.append(
                f"page2: どのブロックにも属さない型番らしき単語（列ずれ疑い）: {w['text']} @({w['x0']:.0f},{w['top']:.0f})"
            )

    part_block_count: dict[str, int] = {}
    for b in blocks:
        for p in b["parts"]:
            part_block_count[p.part_number] = part_block_count.get(p.part_number, 0) + 1

    total_entries = 0
    for b in blocks:
        rx0, rtop, rx1, rbot = b["region"]
        region_words = [w for w in words if center_in(w, b["region"])]
        edges = sorted(
            {
                e
                for r in page.rects
                if v_overlap(rtop, rbot, r["top"], r["bottom"]) > MIN_OVERLAP
                and COLUMN_CELL_MIN_W <= r["width"] < (rx1 - rx0)
                and r["height"] >= HEADER_CELL_H[0]
                for e in (r["x0"], r["x1"])
                if rx0 - 0.5 <= e <= rx1 + 0.5
            }
            | {
                x
                for x, l_top, l_bot in v_lines
                if rx0 - 0.5 <= x <= rx1 + 0.5
                and v_overlap(rtop, rbot, l_top, l_bot) > MIN_OVERLAP
            }
        )
        lines = [split_line_entries(line, edges) for line in cluster_lines(region_words)]
        entries, cont_warns = merge_continuations(lines)
        entries = column_major(entries)
        estimated = estimate_model_count(region_words)

        section = b["section"]
        is_combo = section == "コンビパック"
        bases: list[str] = []
        models: list[
            tuple[str, str, str | None, list[tuple[str, str]], bool]
        ] = []
        raw_entries = [e.text for e in entries]
        for e in entries:
            entry_bases = entry_base_models(e.text)
            bases.extend(entry_bases)
            for parsed in parse_device_entry(e.text):
                if parsed.needs_review:
                    state.needs_review.append(parsed.needs_review)
                stem = entry_bases[0] if entry_bases else parsed.model
                base = stem if (
                    parsed.model == stem
                    or parsed.model.startswith(stem)
                    or stem.startswith(parsed.model)
                ) else parsed.model
                models.append(
                    (
                        parsed.model,
                        base,
                        parsed.note,
                        parsed.aliases,
                        parsed.has_variants,
                    )
                )
        total_entries += len(bases)

        seen: set[str] = set()
        devices: list[str] = []
        for model, _, _, _, _ in models:
            if model not in seen:
                seen.add(model)
                devices.append(model)

        shared = [p.part_number for p in b["parts"]]
        sec_notes = notes_by_section.get(section, [])
        for p in b["parts"]:
            pn = p.part_number
            ctx.page2_parts.add(pn)
            if is_combo:
                hint = "コンビパック"
            else:
                hint = "カセット刃"
            if p.color:
                hint = f"{hint}（{p.color}）"
            ensure_part(state, pn, is_integrated_set=not is_combo, name_hint=hint)
            set_part_jan(state, pn, p.jan, "page2")

            slug = part_slug(pn)
            if part_block_count[pn] > 1:
                row_id = f"p2-{slug}-{SECTION_SLUG.get(section, 'x')}"
            else:
                row_id = f"p2-{slug}"

            row_notes = [
                f"{section or '（セクション不明）'} / "
                f"{'網刃・内刃コンビパック' if is_combo else '一体型カセット'}"
            ]
            if len(shared) > 1:
                row_notes.append(f"同一ラベルセル: {' / '.join(shared)}（本体リスト共通）")
            row_notes.extend(sec_notes)
            row_warns = list(cont_warns)
            if p.jan and not jan_check_digit_ok(p.jan):
                row_warns.append(f"JAN チェックディジット不正（未保存）: {p.jan}")
            if not p.jan:
                row_warns.append("JAN 未検出")

            for model, base, note, aliases, has_variants in models:
                add_device(
                    state, ctx, model, base, section, has_variants=has_variants
                )
                add_aliases(state, ctx, model, aliases)
                ctx.page2_devices.add(model)
                link_note = note
                if len(shared) > 1:
                    extra = f"{' / '.join(shared)} 共通セル"
                    link_note = f"{note}; {extra}" if note else extra
                add_link(
                    state,
                    ctx,
                    model,
                    pn,
                    note=link_note,
                    row_id=row_id,
                    source="p2",
                )
            ctx.row_bases[row_id] = bases

            bbox = (b["cell"][0], b["cell"][1], b["region"][2], b["cell"][3])
            image_rel = ""
            if image_dir is not None:
                try:
                    save_crop(page, bbox, image_dir / f"{row_id}.png")
                    image_rel = f"row-images/{row_id}.png"
                except Exception as exc:  # noqa: BLE001
                    state.warnings.append(f"{row_id}: 画像切り出し失敗: {exc}")

            state.review_rows.append(
                ReviewRow(
                    row_id=row_id,
                    page=2,
                    series=section,
                    devices=devices,
                    outer=[],
                    inner=[],
                    blade_set=[pn],
                    is_integrated_set=not is_combo,
                    bbox=bbox,
                    image_rel=image_rel,
                    notes=row_notes,
                    warnings=row_warns,
                    estimated_device_count=estimated,
                    raw_cell_text=" | ".join(raw_entries),
                )
            )

    state.page_stats[2] = {
        "label_cells": len(blocks),
        "parts": len(ctx.page2_parts),
        "device_entries": total_entries,
    }


# ---------------------------------------------------------------------------
# Page 1: manual quick-reference CSV (no coordinate extraction)
# ---------------------------------------------------------------------------

def load_page1_manual(csv_path: Path) -> list[dict[str, str]]:
    import csv as _csv

    rows: list[dict[str, str]] = []
    with csv_path.open(encoding="utf-8", newline="") as f:
        reader = _csv.DictReader(f)
        for row in reader:
            rows.append({k: (v or "").strip() for k, v in row.items()})
    return rows


def split_csv_list(text: str) -> list[str]:
    """カンマ区切り。括弧内のカンマは分割しない。"""
    out: list[str] = []
    buf: list[str] = []
    depth = 0
    for ch in text:
        if ch in "（(":
            depth += 1
            buf.append(ch)
        elif ch in "）)":
            depth = max(0, depth - 1)
            buf.append(ch)
        elif ch == "," and depth == 0:
            item = "".join(buf).strip()
            if item:
                out.append(item)
            buf = []
        else:
            buf.append(ch)
    item = "".join(buf).strip()
    if item:
        out.append(item)
    return out


def series_for_page1_part(pn: str) -> str:
    """page1 早見表カード → devices.series（正規化後の表示名）。"""
    if pn.startswith("NEVO"):
        return "NEVO"
    if pn.startswith("XT"):
        return "Body & Face Groomer PRO X"
    mapping = {
        "F/C96M": "シリーズ9",
        "F/C83M": "シリーズ8",
        "F/C75S": "シリーズ7",
        "F/C64B": "シリーズ6",
        "F/C55B": "シリーズ5",
        "F/C32B-6": "シリーズ3",
        "F/C21B": "シリーズ3",
        "F/C26B": "BRAUN mini",
    }
    return mapping.get(pn, "")


def extract_page1_manual(
    state: ExtractState,
    ctx: BraunContext,
    csv_path: Path,
) -> None:
    """1ページ目は座標抽出せず、手入力 CSV をデータ源にする。"""
    if not csv_path.exists():
        state.warnings.append(f"page1 手入力 CSV がありません: {csv_path}")
        state.page_stats[1] = {"cards": 0}
        return

    cards = load_page1_manual(csv_path)
    device_count = 0
    for card in cards:
        raw_blade = card.get("blade") or ""
        pn = normalize_part(raw_blade) or re.sub(r"\s+", "", to_ascii(raw_blade)).upper()
        jan = (card.get("jan") or "").strip()
        type_nums = [
            t.strip()
            for t in split_csv_list(card.get("type_numbers") or "")
            if t.strip()
        ]
        raw_devices = split_csv_list(card.get("devices") or "")
        ctx.page1_raw[pn] = (
            f"blade={raw_blade} | jan={jan} | types={','.join(type_nums)} | "
            f"devices={', '.join(raw_devices)}"
        )
        ctx.page1_parts.add(pn)

        is_nevo = pn.startswith("NEVO")
        # NEVO は PDF にカセット/コンビ明記なし。他は早見表のカセット刃
        if is_nevo:
            hint = "替刃"
            integrated = False
        else:
            hint = "カセット刃"
            integrated = True
        ensure_part(state, pn, is_integrated_set=integrated, name_hint=hint)
        set_part_jan(state, pn, jan or None, "page1")

        series = series_for_page1_part(pn)
        row_id = f"p1-{part_slug(pn)}"
        devices: list[str] = []
        bases: list[str] = []
        for raw in raw_devices:
            bases.extend(entry_base_models(raw))
            for parsed in parse_device_entry(raw):
                if parsed.needs_review:
                    state.needs_review.append(parsed.needs_review)
                add_device(
                    state,
                    ctx,
                    parsed.model,
                    parsed.model,
                    series,
                    has_variants=parsed.has_variants,
                )
                add_aliases(state, ctx, parsed.model, parsed.aliases)
                ctx.page1_devices.add(parsed.model)
                add_link(
                    state,
                    ctx,
                    parsed.model,
                    pn,
                    note="p1早見表",
                    row_id=row_id,
                    source="p1",
                )
                for tn in type_nums:
                    ctx.type_numbers.setdefault(tn, set()).add(parsed.model)
                if parsed.model not in devices:
                    devices.append(parsed.model)
                device_count += 1

        ctx.row_bases[row_id] = bases
        warns: list[str] = []
        # page2 に無い替刃は後で reconcile が警告を付ける
        state.review_rows.append(
            ReviewRow(
                row_id=row_id,
                page=1,
                series=series,
                devices=devices,
                outer=[],
                inner=[],
                blade_set=[pn],
                is_integrated_set=integrated,
                bbox=(0, 0, 0, 0),
                image_rel="",
                notes=[
                    "p1早見表（手入力 CSV）",
                    f"タイプ番号: {', '.join(type_nums)}" if type_nums else "タイプ番号なし",
                ],
                warnings=warns,
                estimated_device_count=len(bases),
                raw_cell_text=ctx.page1_raw[pn],
                manual=True,
            )
        )

    state.page_stats[1] = {
        "cards": len(cards),
        "devices": device_count,
        "parts": len(ctx.page1_parts),
    }


# ---------------------------------------------------------------------------
# Validation / output
# ---------------------------------------------------------------------------

def validate_extracted_devices(state: ExtractState, ctx: BraunContext) -> None:
    """ページ単語照合・件数推定は2ページ目（抽出行）に適用。手入力の1ページ目はスキップ。"""
    for row in state.review_rows:
        row_warns = list(row.warnings)
        if row.manual or row.page != 2:
            # 形式チェックのみ
            for d in row.devices:
                if not DEVICE_OK_RE.match(d):
                    row_warns.append(f"本体品番形式が想定外: {d}")
            seen: set[str] = set()
            uniq = [w for w in row_warns if not (w in seen or seen.add(w))]
            row.warnings = uniq
            for w in uniq:
                state.warnings.append(f"{row.row_id}: {w}")
            continue

        vocab = ctx.page_vocabs.get(row.page, "")
        for d in row.devices:
            if not DEVICE_OK_RE.match(d):
                row_warns.append(f"本体品番形式が想定外: {d}")
            bases = ctx.device_bases.get(d) or {d}
            if vocab and not any(nospace(b) in vocab for b in bases):
                row_warns.append(f"ページ単語に存在しない本体品番: {d}")
        est = row.estimated_device_count
        got = len(ctx.row_bases.get(row.row_id, row.devices))
        if est is not None and got != est:
            row_warns.append(f"本体品番数の不一致: 抽出={got} / 単語塊推定={est}")
        seen = set()
        uniq = [w for w in row_warns if not (w in seen or seen.add(w))]
        row.warnings = uniq
        for w in uniq:
            state.warnings.append(f"{row.row_id}: {w}")


def finalize_part_meta(state: ExtractState) -> None:
    for pn, info in state.parts.items():
        info.interchange_group = INTERCHANGE_GROUPS.get(pn)
        # 全替刃オープン価格
        info.list_price = None
        # カセット刃は約18か月。コンビパックは記載なし
        hint = info.name_hint or ""
        if "コンビパック" in hint:
            info.replacement_interval_text = None
            info.replacement_interval_months = None
        elif "カセット" in hint:
            info.replacement_interval_text = "約18か月"
            info.replacement_interval_months = 18
        else:
            # NEVO 等・区分不明は空欄
            info.replacement_interval_text = None
            info.replacement_interval_months = None


def norm_alias_key(text: str) -> str:
    """検索と同じく NFKC・小文字・空白/ハイフン除去。"""
    t = to_ascii(text).lower()
    return re.sub(r"[\s\-_/・･·]+", "", t)


# p1 と p2 で別モデルのまま残す（表記ゆれ疑いでも統合しない）
KEEP_SEPARATE_P1_DEVICES = frozenset({"62-S7650cc"})


def _p2_alias_index(state: ExtractState, ctx: BraunContext) -> dict[str, str]:
    """正規化キー → page2 本体型番。本体自身と既存 alias を含む。"""
    index: dict[str, str] = {}
    for model in ctx.page2_devices:
        if model not in state.devices:
            continue
        index[norm_alias_key(model)] = model
        for alias, _atype in ctx.aliases.get(model, []):
            index[norm_alias_key(alias)] = model
    return index


def _find_p2_merge_target(
    model: str,
    state: ExtractState,
    ctx: BraunContext,
    p2_index: dict[str, str],
) -> str | None:
    """p1 本体を吸収すべき p2 基本型番。なければ None。"""
    if model in KEEP_SEPARATE_P1_DEVICES:
        return None
    if model in ctx.page2_devices:
        return None
    hit = p2_index.get(norm_alias_key(model))
    if hit and hit != model:
        return hit
    # has_variants 基本型番へハイフン区切りを順に削る
    parts = model.split("-")
    if len(parts) <= 1:
        return None
    for i in range(len(parts) - 1, 0, -1):
        base = "-".join(parts[:i])
        if base not in ctx.page2_devices:
            continue
        if not state.devices.get(base, {}).get("has_variants"):
            continue
        return base
    return None


def merge_p1_device_into_p2(
    state: ExtractState,
    ctx: BraunContext,
    p1_model: str,
    p2_base: str,
) -> None:
    """p1 専用本体を p2 本体へ吸収。p1_model 自体と既存 alias を variant に移す。"""
    extras: list[tuple[str, str]] = [(p1_model, "variant")]
    extras.extend(ctx.aliases.get(p1_model, []))
    add_aliases(state, ctx, p2_base, extras)

    # 適合を p2_base へ移す（出どころは p1 を付与 → 後で両方になる）
    for key in [k for k in list(state.links) if k[0] == p1_model]:
        _device, part, _role = key
        link = state.links.pop(key)
        old_sources = ctx.link_sources.pop((p1_model, part), set())
        add_link(
            state,
            ctx,
            p2_base,
            part,
            note=link.get("note"),
            row_id=str(link.get("row_id") or ""),
            source="p1",
        )
        for src in old_sources:
            ctx.link_sources.setdefault((p2_base, part), set()).add(src)

    # タイプ番号の付け替え
    for _tn, models in ctx.type_numbers.items():
        if p1_model in models:
            models.discard(p1_model)
            models.add(p2_base)

    # レビュー行の本体リストを書き換え
    for row in state.review_rows:
        if p1_model not in row.devices:
            continue
        rewritten: list[str] = []
        seen: set[str] = set()
        for d in row.devices:
            nd = p2_base if d == p1_model else d
            if nd in seen:
                continue
            seen.add(nd)
            rewritten.append(nd)
        row.devices = rewritten
        note = f"p1 {p1_model} → {p2_base} の variant に統合"
        if note not in row.notes:
            row.notes.append(note)

    # 本体・別名・集合から削除
    state.devices.pop(p1_model, None)
    ctx.aliases.pop(p1_model, None)
    ctx.device_bases.pop(p1_model, None)
    ctx.page1_devices.discard(p1_model)
    # 吸収先は page1 にも載った扱い
    ctx.page1_devices.add(p2_base)


def absorb_p1_into_p2_variants(state: ExtractState, ctx: BraunContext) -> list[str]:
    """p1 のみ本体を p2 の variant / has_variants 基本型番へ統合。ログ用メッセージを返す。"""
    p2_index = _p2_alias_index(state, ctx)
    # p1 時点の候補を固定（統合中に集合が変わるため）
    candidates = sorted(ctx.page1_devices - ctx.page2_devices)
    messages: list[str] = []
    for model in candidates:
        target = _find_p2_merge_target(model, state, ctx, p2_index)
        if not target:
            continue
        merge_p1_device_into_p2(state, ctx, model, target)
        messages.append(f"{model} → {target}（variant 統合）")
        # 統合後に alias 索引を更新（同一 base への連鎖用）
        p2_index[norm_alias_key(model)] = target
        for alias, _ in ctx.aliases.get(target, []):
            p2_index[norm_alias_key(alias)] = target
    return messages


def check_normalized_alias_collisions(
    state: ExtractState,
    ctx: BraunContext,
) -> list[str]:
    """正規化後の別名が別本体同士で衝突していないか全件チェック。"""
    owner: dict[str, tuple[str, str]] = {}
    collisions: list[str] = []
    for model in sorted(state.devices):
        entries = [(model, "model_number")] + list(ctx.aliases.get(model, []))
        for alias, atype in entries:
            key = norm_alias_key(alias)
            if not key:
                continue
            prev = owner.get(key)
            if prev and prev[0] != model:
                collisions.append(
                    f"正規化別名の衝突: {key} ← {prev[0]} ({prev[1]}) と "
                    f"{model} ({alias}/{atype})"
                )
            else:
                owner[key] = (model, f"{alias}/{atype}")
    return collisions


def apply_page_reconciliation(state: ExtractState, ctx: BraunContext) -> None:
    """p1/p2 統合・適合の和集合・片方のみ警告・別名衝突チェック。"""
    merged = absorb_p1_into_p2_variants(state, ctx)
    ctx.merged_p1_into_p2 = merged

    collisions = check_normalized_alias_collisions(state, ctx)
    for c in collisions:
        state.needs_review.append(c)
        state.warnings.append(c)

    ctx.page1_only_devices = ctx.page1_devices - ctx.page2_devices
    ctx.page2_only_devices = ctx.page2_devices - ctx.page1_devices

    # 適合ごとの出どころを note / 警告へ反映
    for (device, part), sources in sorted(ctx.link_sources.items()):
        key = (device, part, "blade_set")
        link = state.links.get(key)
        if not link:
            continue
        if sources == {"p1", "p2"}:
            tag = "両方"
        elif sources == {"p1"}:
            tag = "p1"
        else:
            tag = "p2"
        link["fit_source"] = tag
        src_note = f"出どころ:{tag}"
        prev = link.get("note") or ""
        if "出どころ:" not in prev:
            link["note"] = f"{prev}; {src_note}" if prev else src_note

    # 行警告: 片方のみの適合・替刃
    for row in state.review_rows:
        if row.page == 1 and row.manual:
            for pn in row.blade_set:
                if pn not in ctx.page2_parts:
                    w = "片方のページのみ（page1：page2互換表に未掲載の替刃）"
                    if w not in row.warnings:
                        row.warnings.append(w)
            only_p1_devs = [d for d in row.devices if d in ctx.page1_only_devices]
            if only_p1_devs:
                w = f"片方のページのみ（page1）: {', '.join(only_p1_devs[:12])}"
                if w not in row.warnings:
                    row.warnings.append(w)
        if row.page == 2:
            for pn in row.blade_set:
                if pn not in ctx.page1_parts:
                    w = "片方のページのみ（page2：page1早見表に未掲載の替刃）"
                    if w not in row.warnings:
                        row.warnings.append(w)

    # 62-S7650cc (p1) と 62-S7650s (p2) の表記ゆれ疑い（別本体のまま）
    if "62-S7650cc" in state.devices and "62-S7650s" in state.devices:
        msg = (
            "表記ゆれの可能性: 62-S7650cc（p1）と 62-S7650s（p2）。"
            "両方登録済み。同一機種か要確認"
        )
        if msg not in state.needs_review:
            state.needs_review.append(msg)
        for row in state.review_rows:
            if "62-S7650cc" in row.devices or "62-S7650s" in row.devices:
                if msg not in row.warnings:
                    row.warnings.append(msg)


def extract_all(
    pdf_path: Path,
    image_dir: Path | None,
    page1_manual: Path | None = None,
) -> tuple[ExtractState, BraunContext]:
    state = ExtractState()
    ctx = BraunContext()
    manual_path = page1_manual or (Path(DEFAULT_PAGE1_MANUAL))
    with pdfplumber.open(pdf_path) as pdf:
        if len(pdf.pages) < 2:
            state.warnings.append(f"ページ数が想定より少ない: {len(pdf.pages)}")
        if len(pdf.pages) >= 2:
            p2 = pdf.pages[1]
            ctx.page_vocabs[2] = build_page_vocab(p2)
            extract_page2(state, ctx, p2, image_dir)
        if len(pdf.pages) >= 1:
            ctx.page_vocabs[1] = build_page_vocab(pdf.pages[0])
        extract_page1_manual(state, ctx, manual_path)
    apply_page_reconciliation(state, ctx)
    finalize_part_meta(state)
    return state, ctx


def write_outputs(
    state: ExtractState,
    ctx: BraunContext,
    out_dir: Path,
    *,
    previous_rows: dict[str, dict[str, Any]] | None = None,
) -> dict[str, int]:
    def _validate(s: ExtractState) -> None:
        validate_extracted_devices(s, ctx)

    def _part_name(info: PartInfo) -> str:
        return f"ブラウン {info.name_hint or '替刃'} {info.part_number}"

    def _device_name(model: str, meta: dict[str, Any]) -> str:
        return str(meta.get("name") or f"ブラウン {model}")

    def _extra(s: ExtractState) -> list[str]:
        groups: dict[str, list[str]] = {}
        for pn, g in INTERCHANGE_GROUPS.items():
            groups.setdefault(g, []).append(pn)
        lines = ["## 互換グループ（同形状・PDF後継注記）", ""]
        for g, pns in groups.items():
            lines.append(f"- `{g}`: {', '.join(pns)}")
        only_p2_parts = sorted(ctx.page2_parts - ctx.page1_parts)
        only_p1_parts = sorted(ctx.page1_parts - ctx.page2_parts)
        only_p1_devs = sorted(ctx.page1_only_devices)
        fit_counts = {"p1": 0, "p2": 0, "両方": 0}
        for link in s.links.values():
            tag = link.get("fit_source") or ""
            if tag in fit_counts:
                fit_counts[tag] += 1
        lines += [
            "",
            "## 適合の出どころ",
            "",
            f"- p1のみ: **{fit_counts['p1']}** / p2のみ: **{fit_counts['p2']}** / 両方: **{fit_counts['両方']}**",
            "",
            "## p1→p2 variant 統合",
            "",
        ]
        if ctx.merged_p1_into_p2:
            lines.extend(f"- {m}" for m in ctx.merged_p1_into_p2)
        else:
            lines.append("- （なし）")
        lines += [
            "",
            "## 片方のページのみ",
            "",
            f"- page1のみ替刃: {', '.join(only_p1_parts) if only_p1_parts else '（なし）'}",
            f"- page1のみ本体: **{len(ctx.page1_only_devices)}**"
            + (
                f"（{', '.join(only_p1_devs)}）"
                if only_p1_devs
                else ""
            ),
            f"- page2のみ本体: **{len(ctx.page2_only_devices)}**（page1 早見表は現行SKUのみのため多数）",
            f"- page2のみ替刃: {', '.join(only_p2_parts) if only_p2_parts else '（なし）'}",
            "",
            "page1 は「2026年5月時点で出荷している SKU に限る」と注記。"
            "未掲載品は廃番・企画品の可能性があるが PDF に明記はないため is_discontinued は false のまま。"
            "カセット刃の交換目安は約18か月。コンビパックは空欄。list_price は全件 null（オープン価格）。",
            "",
        ]
        if ctx.type_numbers:
            lines += ["## タイプ番号", ""]
            for tn, models in sorted(ctx.type_numbers.items()):
                lines.append(f"- `{tn}`: {len(models)} 本体")
            lines.append("")
        if ctx.aliases:
            lines += ["## device_aliases（variant 等）", ""]
            for model, aliases in sorted(ctx.aliases.items()):
                joined = ", ".join(f"{a} ({t})" for a, t in aliases)
                lines.append(f"- {model}: {joined}")
            lines.append("")
        lines += ["## 後継品（part_successors）", ""]
        for old, new, note in PART_SUCCESSORS:
            lines.append(f"- {old} → {new}（{note}）")
        lines.append("")
        return lines

    config = BrandOutputConfig(
        brand=BRAND,
        category=CATEGORY,
        source_url=SOURCE_URL,
        title="Braun シェーバー替刃 抽出レビュー",
        storage_key="braun-shaver-review-checks-v2",
        part_name_fn=_part_name,
        device_name_fn=_device_name,
        report_extra_lines=_extra,
    )
    counts = common_write_outputs(
        state,
        out_dir,
        config,
        previous_rows=previous_rows,
        validate_fn=_validate,
    )

    alias_rows = []
    for model, aliases in sorted(ctx.aliases.items()):
        for alias, alias_type in aliases:
            alias_rows.append(
                {
                    "device_brand": BRAND,
                    "device_model_number": model,
                    "alias": alias,
                    "alias_type": alias_type,
                }
            )
    write_csv(
        out_dir / "device_aliases.csv",
        ["device_brand", "device_model_number", "alias", "alias_type"],
        alias_rows,
    )
    counts["device_aliases"] = len(alias_rows)

    type_rows = []
    for tn, models in sorted(ctx.type_numbers.items()):
        for model in sorted(models):
            type_rows.append(
                {
                    "brand": BRAND,
                    "type_number": tn,
                    "device_brand": BRAND,
                    "device_model_number": model,
                    "source_url": SOURCE_URL,
                }
            )
    write_csv(
        out_dir / "device_type_numbers.csv",
        [
            "brand",
            "type_number",
            "device_brand",
            "device_model_number",
            "source_url",
        ],
        type_rows,
    )
    counts["device_type_numbers"] = len(type_rows)

    succ_rows = []
    for old, new, note in PART_SUCCESSORS:
        if new not in state.parts:
            state.warnings.append(f"後継先パーツ未登録のためスキップ: {old} → {new}")
            continue
        succ_rows.append(
            {
                "old_part_number": old,
                "old_brand": BRAND,
                "successor_part_number": new,
                "successor_brand": BRAND,
                "source_url": SOURCE_URL,
                "note": note,
            }
        )
    write_csv(
        out_dir / "part_successors.csv",
        [
            "old_part_number",
            "old_brand",
            "successor_part_number",
            "successor_brand",
            "source_url",
            "note",
        ],
        succ_rows,
    )
    counts["part_successors"] = len(succ_rows)
    return counts


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pdf", default=DEFAULT_PDF)
    parser.add_argument("--out", default=DEFAULT_OUT)
    parser.add_argument("--page1-manual", default=DEFAULT_PAGE1_MANUAL)
    args = parser.parse_args()
    pdf_path = Path(args.pdf)
    out_dir = Path(args.out)
    manual_path = Path(args.page1_manual)
    if not pdf_path.exists():
        print(f"PDF が見つかりません: {pdf_path}", file=sys.stderr)
        return 1

    out_dir.mkdir(parents=True, exist_ok=True)
    image_dir = out_dir / "row-images"
    image_dir.mkdir(parents=True, exist_ok=True)

    previous_rows = load_previous_review_rows(out_dir)
    state, ctx = extract_all(pdf_path, image_dir, page1_manual=manual_path)
    counts = write_outputs(state, ctx, out_dir, previous_rows=previous_rows)
    print(
        f"done: devices={counts['devices']} parts={counts['parts']} "
        f"device_parts={counts['device_parts']} "
        f"aliases={counts.get('device_aliases', 0)} "
        f"type_numbers={counts.get('device_type_numbers', 0)} "
        f"successors={counts.get('part_successors', 0)} "
        f"warnings={len(state.warnings)} needs_review={len(state.needs_review)}"
    )
    print(f"review: {out_dir / 'review.html'}")
    print(f"report: {out_dir / 'extract-report.md'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
