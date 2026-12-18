#!/usr/bin/env python3
"""
パナソニック公式「シェーバー替刃互換一覧表」PDF から
devices / parts / device_parts の下書き CSV と review.html を生成する。

使い方:
  python3 scripts/extract/panasonic-shaver.py \\
    [--pdf data/sources/panasonic-shaver-blade-list-2026-11.pdf] \\
    [--out data/seed/drafts/panasonic-shaver]

依存: pip install pdfplumber
"""

from __future__ import annotations

import argparse
import csv
import html
import json
import re
import sys
from collections import defaultdict
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Iterable

try:
    import pdfplumber
except ImportError:
    print("pdfplumber が必要です: pip install pdfplumber", file=sys.stderr)
    sys.exit(1)

SOURCE_URL = "https://ec-plus.panasonic.jp/store/page/consumables/shaver/"
BRAND = "Panasonic"
CATEGORY = "shaver"

# メーカーが互換性ありと明記しているグループ
INTERCHANGE_OUTER = {
    "ES9173",
    "ES9175",
    "ES9177",
    "ES9179",
    "ES9181",
}
INTERCHANGE_SET = {
    "ES9032",
    "ES9034",
    "ES9036",
    "ES9038",
    "ES9040",
}
INTERCHANGE_GROUP_OUTER = "outer_blade_es917x"
INTERCHANGE_GROUP_SET = "blade_set_es903x"

# 交換目安（PDF記載）。セット刃(外刃+内刃)は明記なし → 空
INTERVAL = {
    "outer_blade": ("約1年", 12),
    "inner_blade": ("約2年", 24),
    "blade_set_integrated": ("約1.5年", 18),
    "blade_set_combo": (None, None),
}

PART_TYPE_LABEL = {
    "outer_blade": "外刃",
    "inner_blade": "内刃",
    "blade_set": "セット刃",
}

# 赤字（CMYK）判定: PDF 上の新商品表記色
RED_COLOR = (0.0, 0.9, 0.6, 0.1)

DEVICE_TOKEN_RE = re.compile(
    r"\b((?:ES|EX|ER)-?[A-Z0-9]+)\b",
    re.IGNORECASE,
)
PART_TOKEN_RE = re.compile(
    r"\b(ES-9S\d{2}[A-Z]*|ES9\d{3}[A-Z]*)\b",
    re.IGNORECASE,
)
DEVICE_OK_RE = re.compile(
    r"^(?:ES-[A-Z0-9]+|ES\d{3,4}[A-Z]*|EX\d{3,4}[A-Z]*|ER-[A-Z0-9]+)$",
    re.IGNORECASE,
)
PART_OK_RE = re.compile(
    r"^(?:ES9\d{3}[A-Z]*|ES-9S\d{2}[A-Z]*)$",
    re.IGNORECASE,
)
# カタログ上「一体型セット刃」の品番（ES9392 は通常のセット刃）
INTEGRATED_SET_PARTS = {
    "ES9510",
    "ES9600",
    "ES9610",
    "ES-9S51",
    "ES-9S62",
}
PRICE_RE = re.compile(r"([\d,]+)\s*円")
DASH_RE = re.compile(r"^[—－–−-]+$")


@dataclass
class PartInfo:
    part_number: str
    catalog_no: int | None = None
    list_price: int | None = None
    is_discontinued: bool = False
    part_type: str | None = None  # outer_blade / inner_blade / blade_set
    is_integrated_set: bool = False
    name_hint: str | None = None


@dataclass
class ReviewRow:
    row_id: str
    page: int
    series: str
    devices: list[str]
    outer: list[str]
    inner: list[str]
    blade_set: list[str]
    is_integrated_set: bool
    bbox: tuple[float, float, float, float]
    image_rel: str
    notes: list[str] = field(default_factory=list)


@dataclass
class ExtractState:
    parts: dict[str, PartInfo] = field(default_factory=dict)
    # device_model -> meta
    devices: dict[str, dict[str, Any]] = field(default_factory=dict)
    # (device, part, role) -> link meta
    links: dict[tuple[str, str, str], dict[str, Any]] = field(default_factory=dict)
    review_rows: list[ReviewRow] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    needs_review: list[str] = field(default_factory=list)
    page_stats: dict[int, dict[str, int]] = field(default_factory=dict)


def normalize_model(token: str) -> str:
    t = token.strip().rstrip("、,").upper().replace(" ", "")
    # ES-L670U 形式を優先。ES9006 のような数字のみはそのまま
    if re.fullmatch(r"ES\d{4}[A-Z]*", t) or re.fullmatch(r"ES-9S\d+", t):
        return t
    if t.startswith("ES") and not t.startswith("ES-") and re.match(r"ES[A-Z]", t):
        # ESL650D → ES-L650D（字母が続く場合）
        return "ES-" + t[2:]
    if t.startswith("ER") and not t.startswith("ER-") and re.match(r"ER[A-Z]", t):
        return "ER-" + t[2:]
    return t


def is_red(color: Any) -> bool:
    if color is None:
        return False
    if color == RED_COLOR:
        return True
    if isinstance(color, (list, tuple)) and len(color) == 4:
        c, m, y, k = color
        # マゼンタ優勢の赤系
        return m >= 0.7 and y >= 0.4 and c <= 0.2
    return False


def parse_price(text: str) -> int | None:
    if "オープン" in text:
        return None
    m = PRICE_RE.search(text.replace(" ", ""))
    if not m:
        return None
    return int(m.group(1).replace(",", ""))


def extract_part_tokens(text: str) -> list[str]:
    if not text or DASH_RE.match(text.strip()):
        return []
    found = []
    for m in PART_TOKEN_RE.finditer(text.replace("★", " ")):
        pn = normalize_model(m.group(1))
        if PART_OK_RE.match(pn):
            found.append(pn)
    seen = set()
    out = []
    for p in found:
        if p not in seen:
            seen.add(p)
            out.append(p)
    return out


def extract_device_tokens(text: str) -> list[str]:
    if not text or DASH_RE.match(text.strip()):
        return []
    # ハイフンが別トークンに割れているケースを吸収（ES - L670U → ES-L670U）
    compact = re.sub(r"(ES|ER|EX)\s*-\s*", r"\1-", text, flags=re.I)
    compact = re.sub(r"\s*-\s*", "-", compact)
    compact = compact.replace("—", " ").replace("－", " ")
    found = []
    for m in DEVICE_TOKEN_RE.finditer(compact):
        tok = normalize_model(m.group(1))
        # 替刃品番は除外
        if PART_OK_RE.match(tok) or re.match(r"^ES9\d{3}", tok) or tok.startswith("ES-9S"):
            continue
        if tok in {"ES", "ER", "EX"}:
            continue
        found.append(tok)
    seen = set()
    out = []
    for d in found:
        if d not in seen:
            seen.add(d)
            out.append(d)
    return out


def series_from_cell(text: str | None) -> str:
    if not text:
        return ""
    # 型番トークンを除去してからシリーズ名を組み立てる
    cleaned = DEVICE_TOKEN_RE.sub(" ", str(text))
    cleaned = PART_TOKEN_RE.sub(" ", cleaned)
    cleaned = re.sub(r"[【】\[\]（）()]", " ", cleaned)
    lines = [ln.strip() for ln in cleaned.splitlines() if ln.strip()]
    keep = []
    for ln in lines:
        ln = re.sub(r"\s+", "", ln)
        if not ln or ln in {"一体型セット刃", "セット刃", "外刃", "内刃"}:
            continue
        if re.fullmatch(r"\d+", ln):
            if keep:
                keep[-1] = f"{keep[-1]}{ln}"
            else:
                keep.append(ln)
            continue
        if ln in {"枚刃", "PRO"} and keep:
            keep[-1] = f"{keep[-1]}{ln}"
            continue
        if re.match(r"^[0-9.]+円", ln) or "オープン" in ln:
            continue
        keep.append(ln)
    name = "".join(keep)
    name = re.sub(r"(ラムダッシュ)(PRO)", r"\1 \2", name)
    name = re.sub(r"(PRO)(\d+枚刃)", r"\1 \2", name)
    name = re.sub(r"([ァ-ヶー]+)(\d+枚刃)", r"\1 \2", name)
    return name.strip()


def ensure_part(
    state: ExtractState,
    part_number: str,
    *,
    part_type: str | None = None,
    list_price: int | None = None,
    is_discontinued: bool = False,
    catalog_no: int | None = None,
    is_integrated_set: bool = False,
    name_hint: str | None = None,
) -> PartInfo:
    pn = normalize_model(part_number)
    info = state.parts.get(pn)
    if info is None:
        info = PartInfo(part_number=pn)
        state.parts[pn] = info
    if part_type and not info.part_type:
        info.part_type = part_type
    if list_price is not None and info.list_price is None:
        info.list_price = list_price
    if is_discontinued:
        info.is_discontinued = True
    if catalog_no is not None and info.catalog_no is None:
        info.catalog_no = catalog_no
    if is_integrated_set:
        info.is_integrated_set = True
    if name_hint and not info.name_hint:
        info.name_hint = name_hint
    if not PART_OK_RE.match(pn):
        state.warnings.append(f"替刃品番形式が想定外: {pn}")
    return info


def device_display_name(series: str, model: str) -> str:
    series = (series or "").strip()
    if series:
        return f"パナソニック {series} {model}".strip()
    return f"パナソニック {model}".strip()


def ensure_device(
    state: ExtractState,
    model: str,
    *,
    series: str,
    is_new_model: bool = False,
) -> None:
    m = normalize_model(model)
    if not DEVICE_OK_RE.match(m):
        state.warnings.append(f"本体品番形式が想定外: {m}")
    meta = state.devices.get(m)
    series = (series or "").strip()
    if meta is None:
        state.devices[m] = {
            "model_number": m,
            "series": series,
            "name": device_display_name(series, m),
            "is_new_model": is_new_model,
        }
    else:
        # より短い・きれいなシリーズ名を優先（マージセル由来の汚染を避ける）
        if series and (
            not meta["series"]
            or (len(series) < len(meta["series"]) and m not in series)
        ):
            meta["series"] = series
            meta["name"] = device_display_name(series, m)
        if is_new_model:
            meta["is_new_model"] = True


def add_link(
    state: ExtractState,
    device: str,
    part: str,
    role: str,
    *,
    note: str | None = None,
    row_id: str | None = None,
) -> None:
    d = normalize_model(device)
    p = normalize_model(part)
    key = (d, p, role)
    if key not in state.links:
        state.links[key] = {
            "device": d,
            "part": p,
            "role": role,
            "note": note,
            "row_id": row_id,
            "source_url": SOURCE_URL,
            "verified": False,
        }


def parse_blade_cell(text: str | None) -> tuple[list[str], bool, int | None, int | None]:
    """Return (part_numbers, discontinued, catalog_no, list_price)."""
    if not text or DASH_RE.match(str(text).strip()):
        return [], False, None, None
    raw = str(text)
    discontinued = "★" in raw
    parts = extract_part_tokens(raw)
    # catalog number: standalone 1-50
    cat = None
    for ln in raw.splitlines():
        ln = ln.strip().replace("★", "").strip()
        if re.fullmatch(r"\d{1,2}", ln):
            n = int(ln)
            if 1 <= n <= 50:
                cat = n
                break
    price = parse_price(raw)
    return parts, discontinued, cat, price


# ---------------------------------------------------------------------------
# Blade catalog (page 1 left)
# ---------------------------------------------------------------------------

def extract_blade_catalog(state: ExtractState, page) -> None:
    tables = page.find_tables()
    # 左半分の大きなグリッド
    target = None
    for t in tables:
        x0, _, x1, _ = t.bbox
        if x1 < 620 and (x1 - x0) > 400:
            target = t
            break
    if target is None:
        state.warnings.append("page1: 替刃一覧テーブルが見つかりません")
        return

    data = target.extract()
    cells_parsed = 0
    for row_i, row in enumerate(data):
        # ヘッダ行（タイプ名）とデータ行が交互
        type_hints = []
        for cell in row:
            if not cell:
                type_hints.append(None)
                continue
            t = str(cell).replace("\n", "")
            if "一体型" in t:
                type_hints.append("blade_set_integrated")
            elif "セット刃" in t:
                type_hints.append("blade_set")
            elif "外刃" in t:
                type_hints.append("outer_blade")
            elif "内刃" in t:
                type_hints.append("inner_blade")
            else:
                type_hints.append(None)

        # データ行: ES... を含む
        for col_i, cell in enumerate(row):
            if not cell or "ES" not in str(cell):
                continue
            parts, disc, cat, price = parse_blade_cell(cell)
            if not parts:
                continue
            hint = type_hints[col_i] if col_i < len(type_hints) else None
            # 1つ前の行がヘッダの場合もある
            if hint is None and row_i > 0:
                prev = data[row_i - 1][col_i] if col_i < len(data[row_i - 1]) else None
                if prev:
                    pt = str(prev).replace("\n", "")
                    if "一体型" in pt:
                        hint = "blade_set_integrated"
                    elif "セット刃" in pt:
                        hint = "blade_set"
                    elif "外刃" in pt:
                        hint = "outer_blade"
                    elif "内刃" in pt:
                        hint = "inner_blade"

            part_type = None
            integrated = False
            if hint == "blade_set_integrated":
                part_type = "blade_set"
                integrated = True
            elif hint in {"blade_set", "outer_blade", "inner_blade"}:
                part_type = hint if hint != "blade_set" else "blade_set"

            for pn in parts:
                ensure_part(
                    state,
                    pn,
                    part_type=part_type,
                    list_price=price,
                    is_discontinued=disc,
                    catalog_no=cat,
                    is_integrated_set=integrated or pn in INTEGRATED_SET_PARTS,
                    name_hint=(
                        "一体型セット刃"
                        if (integrated or pn in INTEGRATED_SET_PARTS)
                        else PART_TYPE_LABEL.get(part_type or "", "替刃")
                    ),
                )
                cells_parsed += 1

    # ★ がセル外にある場合の補正: 近傍文字
    words = page.extract_words()
    for w in words:
        if w["x0"] >= 620:
            continue
        if "★" in w["text"]:
            # 近くの ES 品番を discontinued に
            for pn, info in state.parts.items():
                # approximate: already handled via cell text mostly
                pass

    state.page_stats.setdefault(1, {})["blade_cells"] = cells_parsed


# ---------------------------------------------------------------------------
# Device tables via find_tables (pages 1-3)
# ---------------------------------------------------------------------------

def is_header_row(row: list[Any]) -> bool:
    joined = " ".join(str(c) for c in row if c)
    return "本体品番" in joined or ("外" in joined and "刃" in joined and "内" in joined)


def parse_device_table_row(
    state: ExtractState,
    page_num: int,
    table_bbox: tuple[float, float, float, float],
    row: list[Any],
    row_index: int,
    image_dir: Path,
    page,
    red_models: set[str],
) -> None:
    if not row or is_header_row(row):
        return

    # 列数を正規化（4 or 5）
    cells = list(row) + [None] * 5
    cells = cells[:5]

    # 5列: series | devices | outer | inner | set
    # 4列: series+devices mixed | outer | inner | set  または devices | outer | inner | set
    series = ""
    device_text = ""
    outer_text = ""
    inner_text = ""
    set_text = ""

    non_null = [c for c in row if c]
    if len(row) >= 5:
        series = series_from_cell(cells[0])
        device_text = str(cells[1] or "")
        # series セルに型番が混ざる場合
        if not device_text.strip():
            device_text = str(cells[0] or "")
        else:
            # series セル内の型番も拾う
            device_text = f"{cells[0] or ''}\n{device_text}"
        outer_text = str(cells[2] or "")
        inner_text = str(cells[3] or "")
        set_text = str(cells[4] or "")
    elif len(row) == 4:
        series = series_from_cell(cells[0])
        device_text = str(cells[0] or "")
        outer_text = str(cells[1] or "")
        inner_text = str(cells[2] or "")
        set_text = str(cells[3] or "")
    else:
        state.warnings.append(f"page{page_num} row{row_index}: 想定外の列数 {len(row)}")
        return

    devices = extract_device_tokens(device_text)
    # series だけの行で devices が空、かつ次行継承はしない（明示行のみ）
    outers, outer_disc, _, _ = parse_blade_cell(outer_text)
    inners, inner_disc, _, _ = parse_blade_cell(inner_text)
    sets, set_disc, _, _ = parse_blade_cell(set_text)

    is_integrated = "一体型" in set_text

    # 空行スキップ
    if not devices and not outers and not inners and not sets:
        return

    if not devices:
        state.needs_review.append(
            f"page{page_num} row{row_index}: 替刃はあるが本体品番が空（series={series!r}）"
        )
        return

    # x0 も含め、同一ページの左右テーブルで ID が衝突しないようにする
    row_id = (
        f"p{page_num}-x{int(table_bbox[0])}-y{int(table_bbox[1])}-r{row_index}"
    )
    notes: list[str] = []
    if is_integrated:
        notes.append("一体型セット刃")
    if not sets and not outers and not inners:
        notes.append("替刃列が空")
        state.needs_review.append(f"{row_id}: 替刃が抽出できませんでした")

    # 品番登録 + 適合
    for d in devices:
        ensure_device(
            state,
            d,
            series=series,
            is_new_model=normalize_model(d) in red_models,
        )
        for pn in outers:
            ensure_part(
                state,
                pn,
                part_type="outer_blade",
                is_discontinued=outer_disc,
                name_hint="外刃",
            )
            add_link(state, d, pn, "outer_blade", row_id=row_id)
        for pn in inners:
            ensure_part(
                state,
                pn,
                part_type="inner_blade",
                is_discontinued=inner_disc,
                name_hint="内刃",
            )
            add_link(state, d, pn, "inner_blade", row_id=row_id)
        for pn in sets:
            integrated = is_integrated or pn in INTEGRATED_SET_PARTS
            ensure_part(
                state,
                pn,
                part_type="blade_set",
                is_discontinued=set_disc,
                is_integrated_set=integrated,
                name_hint="一体型セット刃" if integrated else "セット刃",
            )
            add_link(
                state,
                d,
                pn,
                "blade_set",
                note="一体型セット刃" if integrated else None,
                row_id=row_id,
            )

    # 行画像
    image_rel = f"row-images/{row_id}.png"
    img_path = image_dir / f"{row_id}.png"
    try:
        # テーブル全体ではなく、行の垂直範囲を推定
        # find_tables は行 bbox を直接くれないので、テーブル bbox を行数で割る近似
        # → 後段の crop_row_images で精度向上。ここではテーブル断片を保存。
        x0, top, x1, bottom = table_bbox
        # 粗い行高さ
        n_rows = max(row_index + 1, 2)
        # 実際の行境界は後で redraw; とりあえずテーブル全体を後で差し替え可能なプレースホルダ
        crop_and_save_row(page, table_bbox, row_index, img_path)
    except Exception as exc:  # noqa: BLE001
        state.warnings.append(f"{row_id}: 行画像の切り出し失敗: {exc}")
        image_rel = ""

    # page1 は座標抽出レビューを優先するため、find_tables 由来は page>=2 のみレビュー掲載
    if page_num >= 2:
        state.review_rows.append(
            ReviewRow(
                row_id=row_id,
                page=page_num,
                series=series,
                devices=devices,
                outer=outers,
                inner=inners,
                blade_set=sets,
                is_integrated_set=is_integrated,
                bbox=table_bbox,
                image_rel=image_rel,
                notes=notes,
            )
        )
    stats = state.page_stats.setdefault(page_num, {})
    stats["rows"] = stats.get("rows", 0) + 1
    stats["devices"] = stats.get("devices", 0) + len(devices)
    stats["links"] = stats.get("links", 0) + len(devices) * (
        len(outers) + len(inners) + len(sets)
    )


def crop_and_save_row(
    page,
    table_bbox: tuple[float, float, float, float],
    row_index: int,
    img_path: Path,
) -> None:
    """テーブル内の行を水平罫線から推定して切り出す。"""
    x0, top, x1, bottom = table_bbox
    ys = sorted(
        {
            round(e["top"], 1)
            for e in page.edges
            if e["x0"] >= x0 - 2
            and e["x1"] <= x1 + 2
            and abs(e["x1"] - e["x0"]) > (x1 - x0) * 0.5
            and top - 2 <= e["top"] <= bottom + 2
        }
    )
    if len(ys) < 2:
        ys = [round(top, 1), round(bottom, 1)]
    bands = [(ys[i], ys[i + 1]) for i in range(len(ys) - 1) if ys[i + 1] - ys[i] > 8]
    data_bands = bands[1:] if len(bands) > 1 else bands
    if not data_bands:
        data_bands = [(top, bottom)]
    if row_index >= len(data_bands):
        h = (bottom - top) / max(len(data_bands), row_index + 1)
        y0 = top + row_index * h
        y1 = y0 + h
    else:
        y0, y1 = data_bands[row_index]

    pad = 1.0
    clip = page.crop((x0, max(0, y0 - pad), x1, min(page.height, y1 + pad)))
    img_path.parent.mkdir(parents=True, exist_ok=True)
    clip.to_image(resolution=120).save(img_path)


def collect_red_models(page) -> set[str]:
    words = page.extract_words(extra_attrs=["non_stroking_color"])
    reds = set()
    # ハイフン分割対策: 赤文字を x 近傍で結合
    red_words = [w for w in words if is_red(w.get("non_stroking_color"))]
    # 単純トークン
    for w in red_words:
        for d in extract_device_tokens(w["text"]):
            reds.add(d)
    # 近傍結合: "ES" + "-" + "L670U" など
    by_line: dict[int, list] = defaultdict(list)
    for w in red_words:
        by_line[round(w["top"])].append(w)
    for group in by_line.values():
        group = sorted(group, key=lambda w: w["x0"])
        text = "".join(w["text"] for w in group)
        for d in extract_device_tokens(text):
            reds.add(d)
    return reds


def extract_device_tables(state: ExtractState, page, page_num: int, image_dir: Path) -> None:
    red_models = collect_red_models(page)
    for t in page.find_tables():
        x0, top, x1, bottom = t.bbox
        # 替刃カタログ（page1左）はスキップ
        if page_num == 1 and x1 < 620:
            continue
        data = t.extract()
        if not data:
            continue
        flat = " ".join(str(c) for r in data for c in r if c)
        if "ES" not in flat:
            continue
        # ヘッダのみの表はスキップ
        if len(data) <= 1 and is_header_row(data[0]):
            continue
        data_row_i = 0
        for row in data:
            if is_header_row(row):
                continue
            # 空行
            if not any(c for c in row):
                continue
            parse_device_table_row(
                state,
                page_num,
                (x0, top, x1, bottom),
                row,
                data_row_i,
                image_dir,
                page,
                red_models,
            )
            data_row_i += 1


# ---------------------------------------------------------------------------
# Page1 right: coordinate fallback to catch merged-cell issues
# ---------------------------------------------------------------------------

def extract_page1_right_coordinate(state: ExtractState, page, image_dir: Path) -> None:
    """page1 右半分を水平罫線ベースで再走査し、find_tables の取りこぼしを補完。"""
    red_models = collect_red_models(page)
    x_min, x_max = 630.0, 1150.0
    ys = sorted(
        {
            round(e["top"], 1)
            for e in page.edges
            if e["x0"] >= 620
            and abs(e["x1"] - e["x0"]) > 300
            and 290 <= e["top"] <= 790
        }
    )
    if len(ys) < 2:
        state.warnings.append("page1 right: 水平罫線が不足（座標抽出をスキップ）")
        return

    words = page.extract_words(extra_attrs=["non_stroking_color", "size"])
    # ハイフン再結合用に chars からもモデル抽出
    def words_in_band(y0: float, y1: float, x0: float, x1: float) -> list:
        return [
            w
            for w in words
            if y0 - 1 <= w["top"] <= y1 + 1 and x0 <= w["x0"] < x1
        ]

    bands = [(ys[i], ys[i + 1]) for i in range(len(ys) - 1) if ys[i + 1] - ys[i] > 20]
    for bi, (y0, y1) in enumerate(bands):
        series_words = words_in_band(y0, y1, 630, 710)
        device_words = words_in_band(y0, y1, 710, 945)
        outer_words = words_in_band(y0, y1, 945, 1015)
        inner_words = words_in_band(y0, y1, 1015, 1078)
        set_words = words_in_band(y0, y1, 1078, 1150)

        series = series_from_cell("\n".join(w["text"] for w in series_words))
        # device: 隣接する ES / - / 型番 を結合してからトークン化
        device_text = "".join(
            w["text"] for w in sorted(device_words, key=lambda w: (w["top"], w["x0"]))
        )
        # 読み順が崩れる場合に備えスペース区切りも併用
        device_text_spaced = " ".join(
            w["text"] for w in sorted(device_words, key=lambda w: (w["top"], w["x0"]))
        )
        devices = extract_device_tokens(device_text)
        for d in extract_device_tokens(device_text_spaced):
            if d not in devices:
                devices.append(d)
        # 赤字判定: 単語単位
        for w in device_words:
            if is_red(w.get("non_stroking_color")):
                for d in extract_device_tokens(w["text"]):
                    red_models.add(d)

        outer_text = " ".join(w["text"] for w in outer_words)
        inner_text = " ".join(w["text"] for w in inner_words)
        set_text = " ".join(w["text"] for w in set_words)
        outers = extract_part_tokens(outer_text)
        inners = extract_part_tokens(inner_text)
        sets = extract_part_tokens(set_text)
        is_integrated = any("一体型" in w["text"] for w in set_words) or (
            len(sets) == 1 and not outers and not inners and sets
        )

        if not devices:
            continue

        row_id = f"p1-coord-r{bi}"
        # 既に find_tables でほぼ同じデバイスが登録済みでもリンク補完する
        for d in devices:
            ensure_device(
                state,
                d,
                series=series,
                is_new_model=normalize_model(d) in red_models,
            )
            for pn in outers:
                ensure_part(state, pn, part_type="outer_blade", name_hint="外刃")
                add_link(state, d, pn, "outer_blade", row_id=row_id)
            for pn in inners:
                ensure_part(state, pn, part_type="inner_blade", name_hint="内刃")
                add_link(state, d, pn, "inner_blade", row_id=row_id)
            for pn in sets:
                integrated = bool(is_integrated) or pn in INTEGRATED_SET_PARTS
                ensure_part(
                    state,
                    pn,
                    part_type="blade_set",
                    is_integrated_set=integrated,
                    name_hint="一体型セット刃" if integrated else "セット刃",
                )
                add_link(
                    state,
                    d,
                    pn,
                    "blade_set",
                    note="一体型セット刃" if integrated else None,
                    row_id=row_id,
                )

        img_path = image_dir / f"{row_id}.png"
        try:
            clip = page.crop((x_min, y0, x_max, y1))
            img_path.parent.mkdir(parents=True, exist_ok=True)
            clip.to_image(resolution=120).save(img_path)
            image_rel = f"row-images/{row_id}.png"
        except Exception as exc:  # noqa: BLE001
            state.warnings.append(f"{row_id}: 画像切り出し失敗: {exc}")
            image_rel = ""

        # review は座標行を優先表示（page1）
        state.review_rows.append(
            ReviewRow(
                row_id=row_id,
                page=1,
                series=series,
                devices=devices,
                outer=outers,
                inner=inners,
                blade_set=sets,
                is_integrated_set=bool(is_integrated),
                bbox=(x_min, y0, x_max, y1),
                image_rel=image_rel,
                notes=["座標抽出（page1右）"],
            )
        )


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------

def finalize_part_meta(state: ExtractState) -> None:
    for pn, info in state.parts.items():
        if pn in INTEGRATED_SET_PARTS:
            info.part_type = "blade_set"
            info.is_integrated_set = True
            info.name_hint = info.name_hint or "一体型セット刃"
        if info.part_type is None:
            if pn.startswith("ES90") and len(pn) >= 5 and pn[4] in "012345":
                info.part_type = "blade_set"
            state.needs_review.append(f"{pn}: part_type を推定しました（要確認）")


def part_intervals(info: PartInfo) -> tuple[str | None, int | None]:
    if info.part_type == "outer_blade":
        return INTERVAL["outer_blade"]
    if info.part_type == "inner_blade":
        return INTERVAL["inner_blade"]
    if info.part_type == "blade_set":
        if info.is_integrated_set:
            return INTERVAL["blade_set_integrated"]
        return INTERVAL["blade_set_combo"]
    return None, None


def interchange_group_for(pn: str) -> str | None:
    if pn in INTERCHANGE_OUTER:
        return INTERCHANGE_GROUP_OUTER
    if pn in INTERCHANGE_SET:
        return INTERCHANGE_GROUP_SET
    return None


def write_csv(path: Path, fieldnames: list[str], rows: Iterable[dict[str, Any]]) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    rows = list(rows)
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for row in rows:
            writer.writerow(row)
    return len(rows)


def write_outputs(state: ExtractState, out_dir: Path) -> dict[str, int]:
    finalize_part_meta(state)

    # セット刃(外+内)の interval 空を一度だけ要確認に
    combo_parts = [
        pn
        for pn, info in state.parts.items()
        if info.part_type == "blade_set" and not info.is_integrated_set
    ]
    if combo_parts:
        state.needs_review.append(
            "セット刃(外刃+内刃)の交換目安はPDFに明記がないため空欄: "
            + ", ".join(sorted(combo_parts))
        )

    linked_devices = {link["device"] for link in state.links.values()}
    orphan_devices = sorted(set(state.devices) - linked_devices)
    if orphan_devices:
        state.warnings.append(
            f"適合のない本体を除外: {', '.join(orphan_devices[:30])}"
            + ("…" if len(orphan_devices) > 30 else "")
        )
        for m in orphan_devices:
            del state.devices[m]

    device_rows = []
    for m, meta in sorted(state.devices.items()):
        device_rows.append(
            {
                "category_slug": CATEGORY,
                "brand": BRAND,
                "model_number": m,
                "name": meta["name"],
                "release_year": "",
                "image_url": "",
                "official_url": "",
                "description": "",
                "is_new_model": "true" if meta["is_new_model"] else "false",
                "draft_row_ids": "",  # filled below
            }
        )

    # draft_row_ids per device from links
    device_row_ids: dict[str, set[str]] = defaultdict(set)
    for link in state.links.values():
        if link.get("row_id"):
            device_row_ids[link["device"]].add(link["row_id"])
    for row in device_rows:
        ids = sorted(device_row_ids.get(row["model_number"], []))
        row["draft_row_ids"] = "|".join(ids)

    part_rows = []
    for pn, info in sorted(state.parts.items()):
        text, months = part_intervals(info)
        label = info.name_hint or PART_TYPE_LABEL.get(info.part_type or "", "替刃")
        part_rows.append(
            {
                "category_slug": CATEGORY,
                "brand": BRAND,
                "part_number": pn,
                "name": f"パナソニック {label} {pn}",
                "part_type": info.part_type or "other",
                "authenticity": "genuine",
                "replacement_interval_text": text or "",
                "replacement_interval_months": months if months is not None else "",
                "list_price": info.list_price if info.list_price is not None else "",
                "is_discontinued": "true" if info.is_discontinued else "false",
                "interchange_group": interchange_group_for(pn) or "",
                "official_url": "",
                "image_url": "",
            }
        )

    link_rows = []
    for i, link in enumerate(sorted(state.links.values(), key=lambda x: (x["device"], x["role"], x["part"]))):
        link_rows.append(
            {
                "draft_row_id": link.get("row_id") or f"link-{i}",
                "device_brand": BRAND,
                "device_model_number": link["device"],
                "part_brand": BRAND,
                "part_number": link["part"],
                "role": link["role"],
                "source_url": link["source_url"],
                "verified": "false",
                "verified_at": "",
                "note": link.get("note") or "",
                "sort_order": {"outer_blade": 1, "inner_blade": 2, "blade_set": 3}.get(
                    link["role"], 9
                ),
            }
        )

    counts = {
        "devices": write_csv(
            out_dir / "devices.csv",
            [
                "category_slug",
                "brand",
                "model_number",
                "name",
                "release_year",
                "image_url",
                "official_url",
                "description",
                "is_new_model",
                "draft_row_ids",
            ],
            device_rows,
        ),
        "parts": write_csv(
            out_dir / "parts.csv",
            [
                "category_slug",
                "brand",
                "part_number",
                "name",
                "part_type",
                "authenticity",
                "replacement_interval_text",
                "replacement_interval_months",
                "list_price",
                "is_discontinued",
                "interchange_group",
                "official_url",
                "image_url",
            ],
            part_rows,
        ),
        "device_parts": write_csv(
            out_dir / "device_parts.csv",
            [
                "draft_row_id",
                "device_brand",
                "device_model_number",
                "part_brand",
                "part_number",
                "role",
                "source_url",
                "verified",
                "verified_at",
                "note",
                "sort_order",
            ],
            link_rows,
        ),
    }

    # dedupe needs_review
    state.needs_review = sorted(set(state.needs_review))
    state.warnings = sorted(set(state.warnings))

    report = out_dir / "extract-report.md"
    lines = [
        "# Panasonic shaver PDF 抽出レポート",
        "",
        f"- 出典: `{SOURCE_URL}`",
        f"- 本体: **{counts['devices']}**",
        f"- 替刃: **{counts['parts']}**",
        f"- 適合: **{counts['device_parts']}**",
        f"- 警告: **{len(state.warnings)}**",
        f"- 要確認: **{len(state.needs_review)}**",
        "",
        "## ページ別",
        "",
    ]
    for page, stats in sorted(state.page_stats.items()):
        lines.append(f"- page {page}: {stats}")
    lines += ["", "## 警告", ""]
    if state.warnings:
        lines.extend(f"- {w}" for w in state.warnings)
    else:
        lines.append("- （なし）")
    lines += ["", "## 要確認", ""]
    if state.needs_review:
        lines.extend(f"- {w}" for w in state.needs_review)
    else:
        lines.append("- （なし）")
    lines += [
        "",
        "## 互換グループ（メーカー明記）",
        "",
        f"- 外刃: {', '.join(sorted(INTERCHANGE_OUTER))} → `{INTERCHANGE_GROUP_OUTER}`",
        f"- セット刃: {', '.join(sorted(INTERCHANGE_SET))} → `{INTERCHANGE_GROUP_SET}`",
        "",
    ]
    report.write_text("\n".join(lines) + "\n", encoding="utf-8")

    write_review_html(state, out_dir)
    (out_dir / "review-rows.json").write_text(
        json.dumps([asdict(r) for r in state.review_rows], ensure_ascii=False, indent=2)
        + "\n",
        encoding="utf-8",
    )
    return counts


def write_review_html(state: ExtractState, out_dir: Path) -> None:
    # page1 の find_tables 由来レビューは座標抽出と重複しやすいので、
    # 同一 page+devices セットは座標側を優先
    rows = state.review_rows
    blocks = []
    for r in rows:
        devices = ", ".join(html.escape(d) for d in r.devices) or "—"
        outer = ", ".join(html.escape(d) for d in r.outer) or "—"
        inner = ", ".join(html.escape(d) for d in r.inner) or "—"
        bset = ", ".join(html.escape(d) for d in r.blade_set) or "—"
        notes = ", ".join(html.escape(n) for n in r.notes) if r.notes else ""
        img = (
            f'<img src="{html.escape(r.image_rel)}" alt="{html.escape(r.row_id)}" />'
            if r.image_rel
            else "<em>画像なし</em>"
        )
        blocks.append(
            f"""
<section class="row" id="{html.escape(r.row_id)}">
  <div class="img">{img}</div>
  <div class="meta">
    <h2>{html.escape(r.row_id)} <small>page {r.page}</small></h2>
    <p><strong>シリーズ</strong>: {html.escape(r.series) or "—"}</p>
    <p><strong>本体</strong>: {devices}</p>
    <p><strong>外刃</strong>: {outer}</p>
    <p><strong>内刃</strong>: {inner}</p>
    <p><strong>セット刃</strong>: {bset}{"（一体型）" if r.is_integrated_set else ""}</p>
    <p class="notes">{notes}</p>
    <label><input type="checkbox" data-row-id="{html.escape(r.row_id)}" /> 確認OK</label>
  </div>
</section>
"""
        )

    doc = f"""<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8" />
<title>Panasonic shaver 抽出レビュー</title>
<style>
  body {{ font-family: system-ui, sans-serif; margin: 0; background: #f6f6f4; color: #222; }}
  header {{ padding: 16px 24px; background: #fff; border-bottom: 1px solid #ddd; position: sticky; top: 0; }}
  main {{ padding: 16px 24px; }}
  .row {{ display: grid; grid-template-columns: 1.2fr 1fr; gap: 16px; background: #fff;
         border: 1px solid #ddd; margin-bottom: 16px; padding: 12px; }}
  .img img {{ max-width: 100%; height: auto; border: 1px solid #ccc; }}
  .meta h2 {{ margin: 0 0 8px; font-size: 16px; }}
  .meta p {{ margin: 4px 0; font-size: 14px; }}
  .notes {{ color: #666; font-size: 12px; }}
  button {{ margin-right: 8px; }}
  @media (max-width: 900px) {{ .row {{ grid-template-columns: 1fr; }} }}
</style>
</head>
<body>
<header>
  <strong>Panasonic シェーバー替刃 抽出レビュー</strong>
  <div style="margin-top:8px">
    <button type="button" id="export">確認OKの行IDを JSON 出力</button>
    <button type="button" id="check-all">すべてチェック</button>
    <span id="status"></span>
  </div>
</header>
<main>
{''.join(blocks)}
</main>
<script>
const status = document.getElementById('status');
document.getElementById('check-all').onclick = () => {{
  document.querySelectorAll('input[type=checkbox][data-row-id]').forEach(cb => cb.checked = true);
}};
document.getElementById('export').onclick = () => {{
  const ids = [...document.querySelectorAll('input[type=checkbox][data-row-id]:checked')]
    .map(cb => cb.dataset.rowId);
  const blob = new Blob([JSON.stringify({{ approved_row_ids: ids }}, null, 2)], {{ type: 'application/json' }});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'approved-rows.json';
  a.click();
  status.textContent = `出力: ${{ids.length}} 件`;
}};
</script>
</body>
</html>
"""
    (out_dir / "review.html").write_text(doc, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--pdf",
        default="data/sources/panasonic-shaver-blade-list-2026-11.pdf",
    )
    parser.add_argument(
        "--out",
        default="data/seed/drafts/panasonic-shaver",
    )
    args = parser.parse_args()
    pdf_path = Path(args.pdf)
    out_dir = Path(args.out)
    if not pdf_path.exists():
        print(f"PDF が見つかりません: {pdf_path}", file=sys.stderr)
        return 1

    out_dir.mkdir(parents=True, exist_ok=True)
    image_dir = out_dir / "row-images"
    image_dir.mkdir(parents=True, exist_ok=True)

    state = ExtractState()
    with pdfplumber.open(pdf_path) as pdf:
        if len(pdf.pages) < 3:
            state.warnings.append(f"ページ数が想定より少ない: {len(pdf.pages)}")

        # page 1: blade catalog + devices
        p1 = pdf.pages[0]
        extract_blade_catalog(state, p1)
        extract_page1_right_coordinate(state, p1, image_dir)
        # find_tables も併用（page1 右）— レビュー重複は許容
        extract_device_tables(state, p1, 1, image_dir)

        # pages 2-3: men's shavers only (page 4 is grooming — skip)
        for page_num in (2, 3):
            if page_num > len(pdf.pages):
                break
            extract_device_tables(state, pdf.pages[page_num - 1], page_num, image_dir)

    counts = write_outputs(state, out_dir)
    print(
        f"done: devices={counts['devices']} parts={counts['parts']} "
        f"device_parts={counts['device_parts']} "
        f"warnings={len(state.warnings)} needs_review={len(state.needs_review)}"
    )
    print(f"review: {out_dir / 'review.html'}")
    print(f"report: {out_dir / 'extract-report.md'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
