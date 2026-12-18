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
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

try:
    import pdfplumber
except ImportError:
    print("pdfplumber が必要です: pip install pdfplumber", file=sys.stderr)
    sys.exit(1)

try:
    from PIL import Image
except ImportError:
    Image = None  # type: ignore[misc, assignment]

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (
    BrandOutputConfig,
    ExtractState,
    PartInfo,
    ReviewRow,
    jan_check_digit_ok,
    load_previous_review_rows,
    write_outputs as common_write_outputs,
)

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

# 交換目安（PDF記載）。
# セット刃(外刃+内刃)は PDF に単一の月数がないためテキストのみ（月額コスト非表示）
INTERVAL = {
    "outer_blade": ("約1年", 12),
    "inner_blade": ("約2年", 24),
    "blade_set_integrated": ("約1.5年", 18),
    "blade_set_combo": ("外刃 約1年 / 内刃 約2年", None),
}

# 実在する「EX」末尾の本体品番（膠着誤検知の許可リスト）
KNOWN_EX_SUFFIX_DEVICES = frozenset(
    {
        "ES-LV9EX",
        "ES-CLV9EX",
    }
)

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
DEVICE_PREFIXES = frozenset({"ES", "ER", "EX"})
HYPHEN_CHARS = frozenset({"-", "—", "－", "–", "−"})
# 同一行・隣接判定（PDF ポイント）。接頭辞 ES + "-" + 本体 のみ連結する
WORD_LINE_TOL = 3.0
WORD_X_GAP_MAX = 4.0
# 膠着した「前品番末尾 + 次品番の ES-/ER-」を分割
GLUED_PREFIX_SPLIT_RE = re.compile(
    r"(?<=[0-9A-Z])(?=(?:ES|ER)-[A-Z0-9])",
    re.IGNORECASE,
)
GLUED_EX_NUM_SPLIT_RE = re.compile(
    r"(?<=[0-9A-Z])(?=EX\d)",
    re.IGNORECASE,
)
DOUBLE_ES_RE = re.compile(r"ES-?", re.IGNORECASE)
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


def _split_glued_device_prefixes(text: str) -> str:
    """前の品番末尾に次品番の ES-/ER- が膠着している場合に空白を入れる。

    例: ES-CLV5EES-CLV7T → ES-CLV5E ES-CLV7T
    ES/EX を前トークン末尾へ付け足すことはしない。
    """
    text = GLUED_PREFIX_SPLIT_RE.sub(" ", text)
    text = GLUED_EX_NUM_SPLIT_RE.sub(" ", text)
    return text


def extract_device_tokens(text: str) -> list[str]:
    if not text or DASH_RE.match(text.strip()):
        return []
    # 膠着分割を先に行い、前品番への ES 連結を防ぐ
    text = _split_glued_device_prefixes(text)
    # ハイフンが別トークンに割れているケースを吸収（ES - L670U → ES-L670U）
    # 接頭辞は後ろの本体にのみ付ける
    compact = re.sub(r"(ES|ER|EX)\s*-\s*", r"\1-", text, flags=re.I)
    compact = re.sub(r"\s*-\s*", "-", compact)
    compact = compact.replace("—", " ").replace("－", " ")
    found = []
    for m in DEVICE_TOKEN_RE.finditer(compact):
        tok = normalize_model(m.group(1))
        # 替刃品番は除外
        if PART_OK_RE.match(tok) or re.match(r"^ES9\d{3}", tok) or tok.startswith("ES-9S"):
            continue
        if tok in DEVICE_PREFIXES:
            continue
        found.append(tok)
    seen = set()
    out = []
    for d in found:
        if d not in seen:
            seen.add(d)
            out.append(d)
    return out


def _words_same_line(a: dict[str, Any], b: dict[str, Any], tol: float = WORD_LINE_TOL) -> bool:
    return abs(float(a["top"]) - float(b["top"])) <= tol


def _words_x_adjacent(a: dict[str, Any], b: dict[str, Any], max_gap: float = WORD_X_GAP_MAX) -> bool:
    """b が a の直後（同一行想定）で x 座標が隣接しているか。"""
    gap = float(b["x0"]) - float(a["x1"])
    return -1.5 <= gap <= max_gap


def join_device_words(words: list[dict[str, Any]]) -> list[str]:
    """PDF 単語列から本体品番を組み立てる。

    - ES / EX / ER は「後ろに続く品番の接頭辞」としてのみ連結する
    - 前のトークン末尾には絶対に付けない
    - 連結は同一行かつ x 座標が隣接している場合のみ
    """
    if not words:
        return []

    ordered = sorted(words, key=lambda w: (round(float(w["top"]), 1), float(w["x0"])))
    lines: list[list[dict[str, Any]]] = []
    for w in ordered:
        if not lines or not _words_same_line(lines[-1][0], w):
            lines.append([w])
        else:
            lines[-1].append(w)

    raw_models: list[str] = []
    for line in lines:
        line = sorted(line, key=lambda w: float(w["x0"]))
        i = 0
        while i < len(line):
            w = line[i]
            text = str(w["text"]).strip()
            upper = text.upper()

            if upper in DEVICE_PREFIXES:
                # 接頭辞は前方連結のみ（後方＝前トークンへの付与はしない）
                parts = [upper]
                j = i + 1
                prev = w
                if (
                    j < len(line)
                    and str(line[j]["text"]).strip() in HYPHEN_CHARS
                    and _words_same_line(prev, line[j])
                    and _words_x_adjacent(prev, line[j])
                ):
                    parts.append("-")
                    prev = line[j]
                    j += 1
                if (
                    j < len(line)
                    and re.fullmatch(r"[A-Z0-9]+", str(line[j]["text"]).strip(), re.I)
                    and _words_same_line(prev, line[j])
                    and _words_x_adjacent(prev, line[j])
                ):
                    parts.append(str(line[j]["text"]).strip().upper())
                    raw_models.append("".join(parts))
                    i = j + 1
                    continue
                # 孤立接頭辞は捨てる（前への膠着をしない）
                i += 1
                continue

            if text in HYPHEN_CHARS:
                i += 1
                continue

            # 既に結合済みの単語（例: ES-L650D）はそのまま
            raw_models.append(text)
            i += 1

    out: list[str] = []
    seen: set[str] = set()
    for raw in raw_models:
        for d in extract_device_tokens(raw):
            if d not in seen:
                seen.add(d)
                out.append(d)
    return out


def estimate_device_count_from_words(words: list[dict[str, Any]]) -> int:
    """セル内の文字の塊から本体品番数を推定する。"""
    if not words:
        return 0
    complete = 0
    prefixes = 0
    for w in words:
        t = str(w["text"]).strip()
        tu = t.upper()
        if tu in DEVICE_PREFIXES:
            prefixes += 1
            continue
        if t in HYPHEN_CHARS:
            continue
        if extract_device_tokens(t):
            complete += 1
            continue
        # ハイフン無し本体（L670U 等）は接頭辞と対になるので単独では数えない
    return complete + prefixes


def estimate_device_count_from_text(text: str) -> int:
    if not text or DASH_RE.match(text.strip()):
        return 0
    # 改行・空白で分かれた塊を数え、膠着は分割してから
    chunks = re.split(r"[\s、,]+", _split_glued_device_prefixes(text))
    n = 0
    for ch in chunks:
        ch = ch.strip()
        if not ch or ch in HYPHEN_CHARS or DASH_RE.match(ch):
            continue
        if ch.upper() in DEVICE_PREFIXES:
            n += 1
            continue
        if extract_device_tokens(ch):
            n += 1
    return n


_SERIES_SKIP = {
    "一体型セット刃",
    "セット刃",
    "外刃",
    "内刃",
    "本体品番",
    "スピンネット替刃",
}
_SERIES_MODIFIERS = {"PRO", "LITE", "枚刃"}
# 直前のシリーズ名へ空白接続する語（新しいシリーズ開始ではない）
_SERIES_CONTINUATION = {
    "パームイン",
    "マイルドツイン",
    "コンパクト",
    "トラベル",
    "ライト",
}
_SERIES_FAMILY_START = re.compile(
    r"^(ラムダッシュ|ツイン|メンズ|システム|スーパー|カード|スピン|リニア)"
)


def _split_glued_series_token(tok: str) -> list[str]:
    """『ラムダッシュパームイン』のような膠着を分割する。"""
    tok = tok.strip()
    if not tok:
        return []
    out = [tok]
    for glue, parts in (
        ("ラムダッシュパームイン", ["ラムダッシュ", "パームイン"]),
        ("システムスムーサーライト", ["システム", "スムーサーライト"]),
        ("システムスムーサー", ["システムスムーサー"]),
    ):
        next_out: list[str] = []
        for t in out:
            if t == glue:
                next_out.extend(parts)
            elif "ラムダッシュ" in t and t != "ラムダッシュ" and t.startswith("ラムダッシュ"):
                rest = t[len("ラムダッシュ") :]
                next_out.append("ラムダッシュ")
                if rest:
                    next_out.extend(_split_glued_series_token(rest))
            else:
                next_out.append(t)
        out = next_out
    return out


def _normalize_series_phrase(parts: list[str]) -> str:
    """1シリーズ分の語を空白区切りに整える（例: ラムダッシュ PRO 6枚刃）。"""
    if not parts:
        return ""
    flat: list[str] = []
    for tok in parts:
        flat.extend(_split_glued_series_token(tok))
    out: list[str] = []
    for tok in flat:
        if re.fullmatch(r"\d+", tok):
            # 枚刃の数字は次の「枚刃」と結合するため一旦別トークンで保持
            out.append(tok)
            continue
        if tok == "枚刃":
            if out and re.fullmatch(r"\d+", out[-1]):
                out[-1] = f"{out[-1]}枚刃"
            elif out and re.search(r"\d+$", out[-1]) and not out[-1].endswith("枚刃"):
                out[-1] = f"{out[-1]}枚刃"
            else:
                out.append("枚刃")
            continue
        if tok == "スムーサーライト" and out and out[-1] == "システム":
            out[-1] = "システムスムーサーライト"
            continue
        out.append(tok)
    name = " ".join(out)
    name = re.sub(r"\s+", " ", name).strip()
    name = re.sub(r"(ラムダッシュ)(PRO|パームイン|LITE)", r"\1 \2", name)
    name = re.sub(r"(パームイン)(PRO|LITE)", r"\1 \2", name)
    # PDF 語順が PRO→パームイン でも製品名は「パームイン PRO」
    name = re.sub(
        r"(ラムダッシュ)\s+PRO\s+(パームイン)",
        r"\1 \2 PRO",
        name,
    )
    # 「メンズシェーバー 3枚刃」「パームイン 6枚刃」
    name = re.sub(r"([^\s\d])\s*(\d+枚刃)", r"\1 \2", name)
    name = re.sub(r"\b(PRO|LITE)\s+(\d+枚刃)\b", r"\1 \2", name)
    return name.strip()


def _is_modifier_token(tok: str) -> bool:
    return tok in _SERIES_MODIFIERS or bool(re.fullmatch(r"\d+", tok))


def _is_new_series_start(tok: str, current: list[str]) -> bool:
    if not current:
        return False
    if _is_modifier_token(tok) or tok in _SERIES_CONTINUATION:
        return False
    if _SERIES_FAMILY_START.match(tok):
        return True
    return False


def series_from_cell(text: str | None) -> str:
    """セル内のシリーズ見出しを返す。複数見出しが縦並びなら「・」で区切る。"""
    if not text:
        return ""
    cleaned = DEVICE_TOKEN_RE.sub("\n", str(text))
    cleaned = PART_TOKEN_RE.sub("\n", cleaned)
    cleaned = re.sub(r"[【】\[\]（）()]", " ", cleaned)
    raw_lines = [ln.strip() for ln in re.split(r"[\n\r]+", cleaned) if ln.strip()]

    tokens: list[str] = []
    for ln in raw_lines:
        for tok in re.split(r"\s+", ln):
            tok = tok.strip()
            if not tok or tok in _SERIES_SKIP:
                continue
            if re.match(r"^[0-9.]+円", tok) or "オープン" in tok:
                continue
            if tok in {"〜", "番台", "（アルファベット）", "アルファベット"}:
                continue
            tokens.extend(_split_glued_series_token(tok))

    if not tokens:
        return ""

    phrases: list[list[str]] = []
    current: list[str] = []
    pending_mods: list[str] = []
    for tok in tokens:
        if _is_modifier_token(tok):
            if current:
                current.append(tok)
            else:
                # PRO がシリーズ名より上に来ることがある → 次の語へ先送り
                pending_mods.append(tok)
            continue
        if tok in _SERIES_CONTINUATION:
            if current:
                current.extend(pending_mods)
                pending_mods = []
                current.append(tok)
            elif phrases:
                phrases[-1].extend(pending_mods)
                pending_mods = []
                phrases[-1].append(tok)
            else:
                current.extend(pending_mods)
                pending_mods = []
                current.append(tok)
            continue
        if _is_new_series_start(tok, current):
            phrases.append(current)
            # PRO 等が見出しより上にある場合はファミリー名の直後へ
            current = [tok, *pending_mods]
            pending_mods = []
        else:
            current.append(tok)
            if pending_mods:
                current.extend(pending_mods)
                pending_mods = []
    if current:
        if pending_mods:
            current.extend(pending_mods)
        phrases.append(current)
    elif pending_mods and phrases:
        phrases[-1].extend(pending_mods)

    names = [_normalize_series_phrase(p) for p in phrases]
    names = [n for n in names if n and n not in _SERIES_SKIP]
    if not names:
        return ""
    return "・".join(names)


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
        prev = (meta.get("series") or "").strip()
        # 空→有値を優先。両方ある場合は「・」区切りやより短い（汚染の少ない）方
        if series and (
            not prev
            or ("・" in series and "・" not in prev)
            or (m not in series and m in prev)
            or (len(series) < len(prev) and "・" not in prev)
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
# JAN / barcode (page 1 left catalog)
# ---------------------------------------------------------------------------

# EAN-13 左6桁の L/G パターンと右6桁の R パターン
_EAN_L = {
    "0001101": "0",
    "0011001": "1",
    "0010011": "2",
    "0111101": "3",
    "0100011": "4",
    "0110001": "5",
    "0101111": "6",
    "0111011": "7",
    "0110111": "8",
    "0001011": "9",
}
_EAN_G = {
    "0100111": "0",
    "0110011": "1",
    "0011011": "2",
    "0100001": "3",
    "0011101": "4",
    "0111001": "5",
    "0000101": "6",
    "0010001": "7",
    "0001001": "8",
    "0010111": "9",
}
_EAN_R = {
    "1110010": "0",
    "1100110": "1",
    "1101100": "2",
    "1000010": "3",
    "1011100": "4",
    "1001110": "5",
    "1010000": "6",
    "1000100": "7",
    "1001000": "8",
    "1110100": "9",
}
_EAN_FIRST = {
    "LLLLLL": "0",
    "LLGLGG": "1",
    "LLGGLG": "2",
    "LLGGGL": "3",
    "LGLLGG": "4",
    "LGGLLG": "5",
    "LGGGLL": "6",
    "LGLGLG": "7",
    "LGLGGL": "8",
    "LGGLGL": "9",
}
_PART_IN_CELL_RE = re.compile(r"(ES-9S\d{2}|ES9\d{3})[A-Z]*", re.IGNORECASE)


def decode_ean13_from_image(im: Any) -> str | None:
    """レンダリングしたバーコード画像から EAN-13 を読む。"""
    if Image is None:
        return None
    import statistics

    gray = im.convert("L")
    width, height = gray.size
    if width < 50 or height < 10:
        return None
    ys = range(max(1, height // 4), max(2, 3 * height // 4))
    cols = [
        statistics.median(gray.getpixel((x, y)) for y in ys) for x in range(width)
    ]
    thr = (min(cols) + max(cols)) / 2
    binary = [1 if v < thr else 0 for v in cols]
    try:
        start = next(i for i, bit in enumerate(binary) if bit == 1)
        end = len(binary) - next(
            i for i, bit in enumerate(reversed(binary)) if bit == 1
        )
    except StopIteration:
        return None
    binary = binary[start:end]
    runs: list[tuple[int, int]] = []
    cur = binary[0]
    n = 1
    for bit in binary[1:]:
        if bit == cur:
            n += 1
        else:
            runs.append((cur, n))
            cur = bit
            n = 1
    runs.append((cur, n))
    total_px = sum(length for _, length in runs)
    module = total_px / 95.0
    if module < 1:
        return None

    for adj in range(-40, 41):
        m = module * (1 + adj * 0.003)
        bits: list[int] = []
        for color, length in runs:
            bits.extend([color] * max(1, int(round(length / m))))
        if len(bits) < 95:
            continue
        for off in range(0, len(bits) - 94):
            s = "".join(str(b) for b in bits[off : off + 95])
            if not (
                s.startswith("101") and s.endswith("101") and s[45:50] == "01010"
            ):
                continue
            left, right = s[3:45], s[50:92]
            digits: list[str] = []
            parity: list[str] = []
            ok = True
            for i in range(6):
                chunk = left[i * 7 : (i + 1) * 7]
                if chunk in _EAN_L:
                    digits.append(_EAN_L[chunk])
                    parity.append("L")
                elif chunk in _EAN_G:
                    digits.append(_EAN_G[chunk])
                    parity.append("G")
                else:
                    ok = False
                    break
            if not ok:
                continue
            for i in range(6):
                chunk = right[i * 7 : (i + 1) * 7]
                if chunk in _EAN_R:
                    digits.append(_EAN_R[chunk])
                else:
                    ok = False
                    break
            if not ok:
                continue
            first = _EAN_FIRST.get("".join(parity))
            if first is None:
                continue
            code = first + "".join(digits)
            if jan_check_digit_ok(code):
                return code
    return None


def _text_layer_jan(page, box: tuple[float, float, float, float]) -> str | None:
    """セル近傍の OCR-B 数字テキストから 13 桁 JAN を拾う。"""
    x0, top, x1, bottom = box
    chars = [
        c
        for c in page.chars
        if x0 - 5 <= c["x0"] <= x1 + 5
        and top - 5 <= c["top"] <= bottom + 10
        and c["text"].isdigit()
    ]
    if not chars:
        return None
    digits = "".join(c["text"] for c in sorted(chars, key=lambda c: c["x0"]))
    m = re.search(r"\d{13}", digits)
    if m and jan_check_digit_ok(m.group()):
        return m.group()
    # 先頭 4 が分離されているケース
    if re.fullmatch(r"\d{12}", digits) and jan_check_digit_ok("4" + digits):
        return "4" + digits
    return None


def extract_jan_codes(state: ExtractState, page) -> None:
    """page1 左側の替刃一覧セルからバーコードを読み、parts.jan_code を埋める。"""
    if Image is None:
        state.warnings.append("Pillow が無いため JAN バーコード復号をスキップしました")
        return

    tables = page.find_tables()
    target = None
    for t in tables:
        x0, _, x1, _ = t.bbox
        if x1 < 620 and (x1 - x0) > 400:
            target = t
            break
    if target is None:
        state.warnings.append("page1: JAN抽出用の替刃一覧テーブルが見つかりません")
        return

    part_cells: list[tuple[str, tuple[float, float, float, float]]] = []
    barcode_cells: list[tuple[float, float, float, float]] = []
    for cell in target.cells:
        x0, top, x1, bottom = cell
        h = bottom - top
        w = x1 - x0
        txt = page.crop(cell).extract_text() or ""
        m = _PART_IN_CELL_RE.search(txt.replace("★", ""))
        if m:
            part_cells.append((normalize_model(m.group(0)), cell))
        elif 35 <= h <= 50 and w > 50:
            barcode_cells.append(cell)

    decoded = 0
    for pn, cell in part_cells:
        x0, top, x1, bottom = cell
        cx = (x0 + x1) / 2
        cands = [
            bc
            for bc in barcode_cells
            if bottom - 5 <= bc[1] <= bottom + 55
            and abs((bc[0] + bc[2]) / 2 - cx) <= 30
        ]
        if cands:
            crop_box = min(cands, key=lambda c: c[1])
        else:
            crop_box = (x0, bottom, x1, min(bottom + 45, float(page.height)))

        try:
            im = page.crop(crop_box).to_image(resolution=400).original
            code = decode_ean13_from_image(im)
        except Exception as exc:  # noqa: BLE001 — 1セル失敗で全体を止めない
            state.warnings.append(f"{pn}: バーコード画像の復号に失敗: {exc}")
            code = None

        if not code:
            code = _text_layer_jan(page, crop_box)

        if not code:
            state.warnings.append(f"{pn}: JANコードを取得できませんでした")
            continue
        if not jan_check_digit_ok(code):
            state.warnings.append(f"{pn}: JANチェックディジット不正: {code}")
            continue

        info = state.parts.get(pn)
        if info is None:
            info = ensure_part(state, pn)
        if info.jan_code and info.jan_code != code:
            state.warnings.append(
                f"{pn}: JANが複数候補（既存 {info.jan_code} / 新規 {code}）"
            )
        else:
            info.jan_code = code
            decoded += 1

    state.page_stats.setdefault(1, {})["jan_decoded"] = decoded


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
    *,
    carried_series: str = "",
) -> str:
    """行を処理し、次行へ引き継ぐシリーズ名を返す。"""
    if not row or is_header_row(row):
        return ""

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
        return carried_series

    # マージセルでシリーズ列が空の行は、直前の見出しを引き継ぐ
    if series:
        carried_series = series
    else:
        series = carried_series

    devices = extract_device_tokens(device_text)
    estimated_device_count = estimate_device_count_from_text(device_text)
    # series だけの行で devices が空、かつ次行継承はしない（明示行のみ）
    outers, outer_disc, _, _ = parse_blade_cell(outer_text)
    inners, inner_disc, _, _ = parse_blade_cell(inner_text)
    sets, set_disc, _, _ = parse_blade_cell(set_text)

    is_integrated = "一体型" in set_text

    # 空行スキップ
    if not devices and not outers and not inners and not sets:
        return carried_series

    if not devices:
        state.needs_review.append(
            f"page{page_num} row{row_index}: 替刃はあるが本体品番が空（series={series!r}）"
        )
        return carried_series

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
                estimated_device_count=estimated_device_count,
            )
        )
    stats = state.page_stats.setdefault(page_num, {})
    stats["rows"] = stats.get("rows", 0) + 1
    stats["devices"] = stats.get("devices", 0) + len(devices)
    stats["links"] = stats.get("links", 0) + len(devices) * (
        len(outers) + len(inners) + len(sets)
    )
    return carried_series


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
    # ハイフン分割対策: 赤文字を同一行・x隣接でのみ結合（ES は接頭辞のみ）
    red_words = [w for w in words if is_red(w.get("non_stroking_color"))]
    for w in red_words:
        for d in extract_device_tokens(w["text"]):
            reds.add(d)
    for d in join_device_words(red_words):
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
        carried_series = ""
        for row in data:
            if is_header_row(row):
                carried_series = ""
                continue
            # 空行
            if not any(c for c in row):
                continue
            carried_series = parse_device_table_row(
                state,
                page_num,
                (x0, top, x1, bottom),
                row,
                data_row_i,
                image_dir,
                page,
                red_models,
                carried_series=carried_series,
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
    carried_series = ""
    for bi, (y0, y1) in enumerate(bands):
        series_words = words_in_band(y0, y1, 630, 710)
        device_words = words_in_band(y0, y1, 710, 945)
        outer_words = words_in_band(y0, y1, 945, 1015)
        inner_words = words_in_band(y0, y1, 1015, 1078)
        set_words = words_in_band(y0, y1, 1078, 1150)

        series_words_sorted = sorted(series_words, key=lambda w: (w["top"], w["x0"]))
        series = series_from_cell(
            "\n".join(w["text"] for w in series_words_sorted)
        )
        # ヘッダ帯ではキャリーをリセット
        header_text = "".join(w["text"] for w in series_words_sorted)
        if "本体品番" in header_text:
            carried_series = ""
            series = ""
        elif series:
            carried_series = series
        else:
            series = carried_series
        # device: ES/EX は後ろの品番接頭辞として、同一行・x隣接のときだけ連結
        devices = join_device_words(device_words)
        estimated_device_count = estimate_device_count_from_words(device_words)
        # 赤字判定: 単語単位 + 隣接結合
        for w in device_words:
            if is_red(w.get("non_stroking_color")):
                for d in extract_device_tokens(w["text"]):
                    red_models.add(d)
        red_device_words = [
            w for w in device_words if is_red(w.get("non_stroking_color"))
        ]
        for d in join_device_words(red_device_words):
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
                estimated_device_count=estimated_device_count,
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
        text, months = part_intervals(info)
        info.replacement_interval_text = text
        info.replacement_interval_months = months
        info.interchange_group = interchange_group_for(pn)


def cluster_glyph_words(words: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """1文字ずつ分割された PDF 単語を、同一行・x隣接で塊に戻す。"""
    if not words:
        return []
    ordered = sorted(words, key=lambda w: (round(float(w["top"]), 1), float(w["x0"])))
    clusters: list[dict[str, Any]] = []
    for w in ordered:
        text = str(w["text"])
        if not clusters:
            clusters.append(dict(w))
            continue
        prev = clusters[-1]
        if _words_same_line(prev, w) and _words_x_adjacent(prev, w, max_gap=WORD_X_GAP_MAX):
            prev["text"] = str(prev["text"]) + text
            prev["x1"] = max(float(prev["x1"]), float(w["x1"]))
            prev["top"] = min(float(prev["top"]), float(w["top"]))
        else:
            clusters.append(dict(w))
    return clusters


def build_page_device_vocab(page) -> set[str]:
    """ページ上の単語（および隣接結合）から本体品番の語彙を作る。"""
    # 座標抽出と同じ属性付き抽出を使い、文字分割の差を抑える
    words = page.extract_words(extra_attrs=["non_stroking_color", "size"])
    clustered = cluster_glyph_words(words)
    vocab: set[str] = set()
    for group in (words, clustered):
        for w in group:
            for d in extract_device_tokens(w["text"]):
                vocab.add(d)
        spaced = " ".join(w["text"] for w in group)
        for d in extract_device_tokens(spaced):
            vocab.add(d)
        for d in join_device_words(group):
            vocab.add(d)
    return vocab


def device_looks_suffix_glued(model: str) -> bool:
    """末尾が ES/EX で、膠着の疑いがあるか。許可リストの正規品番は除外。"""
    m = model.upper()
    if m in KNOWN_EX_SUFFIX_DEVICES:
        return False
    return bool(re.search(r"(?:ES|EX)$", m))


def device_has_double_es(model: str) -> bool:
    """品番中に ES- / ES が2回以上出るか。"""
    return len(DOUBLE_ES_RE.findall(model.upper())) >= 2


def validate_extracted_devices(
    state: ExtractState,
    page_vocabs: dict[int, set[str]],
) -> None:
    """本体品番の抽出品質チェック。引っかかったものは行 warnings と state.warnings へ。"""
    for row in state.review_rows:
        row_warns: list[str] = []
        devices = list(row.devices)
        device_set = set(devices)

        for d in devices:
            if device_looks_suffix_glued(d):
                row_warns.append(f"本体品番が ES/EX で終わる: {d}")
            if device_has_double_es(d):
                row_warns.append(f"本体品番内に ES が複数: {d}")

            vocab = page_vocabs.get(row.page, set())
            if vocab and d not in vocab:
                row_warns.append(f"ページ単語に存在しない本体品番: {d}")

        # 末尾ゆれ: XXXES / XXXEX と XXX の片方だけ / 共存
        # ただし正規の型番末尾（例: ES-LV9EX）は、stem が短すぎる／母体が別系列のときは
        # 「ES/EXで終わる」警告のみとし、ゆれ警告は膠着っぽい場合に限定する
        for d in devices:
            for suffix in ("ES", "EX"):
                if not d.upper().endswith(suffix) or len(d) <= len(suffix):
                    continue
                stem = d[: -len(suffix)]
                if not DEVICE_OK_RE.match(stem):
                    continue
                has_stem = stem in device_set
                # 膠着疑い: 末尾の直前が英字1文字で stem も十分長い（ES-CLV5EES → ES-CLV5E）
                glued_like = bool(re.search(r"[A-Z]$", stem, re.I)) and device_has_double_es(d)
                if has_stem:
                    row_warns.append(f"末尾ゆれ（共存）: {stem} と {d}")
                elif glued_like:
                    row_warns.append(f"末尾ゆれ疑い（対応品番なし）: {d} ↔ {stem}")

        if row.estimated_device_count is not None:
            got = len(devices)
            est = row.estimated_device_count
            if got != est:
                row_warns.append(
                    f"本体品番数の不一致: 抽出={got} / 単語塊推定={est}"
                )

        # 行内重複除去しつつ順序維持
        seen: set[str] = set()
        uniq: list[str] = []
        for w in row_warns:
            if w not in seen:
                seen.add(w)
                uniq.append(w)
        row.warnings = uniq
        for w in uniq:
            state.warnings.append(f"{row.row_id}: {w}")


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


def write_outputs(
    state: ExtractState,
    out_dir: Path,
    *,
    page_vocabs: dict[int, set[str]] | None = None,
    previous_rows: dict[str, dict[str, Any]] | None = None,
) -> dict[str, int]:
    finalize_part_meta(state)

    def _validate(s: ExtractState) -> None:
        validate_extracted_devices(s, page_vocabs or {})

    def _part_name(info: PartInfo) -> str:
        label = info.name_hint or PART_TYPE_LABEL.get(info.part_type or "", "替刃")
        return f"パナソニック {label} {info.part_number}"

    def _device_name(model: str, meta: dict[str, Any]) -> str:
        return str(meta.get("name") or f"パナソニック {model}")

    def _extra(_state: ExtractState) -> list[str]:
        return [
            "## 互換グループ（メーカー明記）",
            "",
            f"- 外刃: {', '.join(sorted(INTERCHANGE_OUTER))} → `{INTERCHANGE_GROUP_OUTER}`",
            f"- セット刃: {', '.join(sorted(INTERCHANGE_SET))} → `{INTERCHANGE_GROUP_SET}`",
            "",
        ]

    config = BrandOutputConfig(
        brand=BRAND,
        category=CATEGORY,
        source_url=SOURCE_URL,
        title="Panasonic シェーバー替刃 抽出レビュー",
        storage_key="panasonic-shaver-review-checks-v1",
        part_name_fn=_part_name,
        device_name_fn=_device_name,
        report_extra_lines=_extra,
    )
    return common_write_outputs(
        state,
        out_dir,
        config,
        previous_rows=previous_rows,
        validate_fn=_validate,
    )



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

    previous_rows = load_previous_review_rows(out_dir)
    state = ExtractState()
    page_vocabs: dict[int, set[str]] = {}
    with pdfplumber.open(pdf_path) as pdf:
        if len(pdf.pages) < 3:
            state.warnings.append(f"ページ数が想定より少ない: {len(pdf.pages)}")

        # page 1: blade catalog + devices
        p1 = pdf.pages[0]
        page_vocabs[1] = build_page_device_vocab(p1)
        extract_blade_catalog(state, p1)
        extract_jan_codes(state, p1)
        extract_page1_right_coordinate(state, p1, image_dir)
        # find_tables も併用（page1 右）— レビュー重複は許容
        extract_device_tables(state, p1, 1, image_dir)

        # pages 2-3: men's shavers only (page 4 is grooming — skip)
        for page_num in (2, 3):
            if page_num > len(pdf.pages):
                break
            page = pdf.pages[page_num - 1]
            page_vocabs[page_num] = build_page_device_vocab(page)
            extract_device_tables(state, page, page_num, image_dir)

    counts = write_outputs(
        state,
        out_dir,
        page_vocabs=page_vocabs,
        previous_rows=previous_rows,
    )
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
