"""
メーカー横断の抽出共通処理。

- CSV / review.html / extract-report.md 出力
- 差分検出・チェック引き継ぎ用 review-rows.json
- JAN チェックディジット検証
"""

from __future__ import annotations

import csv
import html
import json
import re
from collections import defaultdict
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable


@dataclass
class PartInfo:
    part_number: str
    catalog_no: int | None = None
    list_price: int | None = None
    is_discontinued: bool = False
    part_type: str | None = None  # outer_blade / inner_blade / blade_set
    is_integrated_set: bool = False
    name_hint: str | None = None
    jan_code: str | None = None
    interchange_group: str | None = None
    replacement_interval_text: str | None = None
    replacement_interval_months: int | None = None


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
    warnings: list[str] = field(default_factory=list)
    estimated_device_count: int | None = None
    changed: bool = False
    previous_devices: list[str] = field(default_factory=list)
    previous_outer: list[str] = field(default_factory=list)
    previous_inner: list[str] = field(default_factory=list)
    previous_blade_set: list[str] = field(default_factory=list)
    raw_cell_text: str = ""
    manual: bool = False


@dataclass
class ExtractState:
    parts: dict[str, PartInfo] = field(default_factory=dict)
    devices: dict[str, dict[str, Any]] = field(default_factory=dict)
    links: dict[tuple[str, str, str], dict[str, Any]] = field(default_factory=dict)
    review_rows: list[ReviewRow] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    needs_review: list[str] = field(default_factory=list)
    page_stats: dict[int, dict[str, int]] = field(default_factory=dict)


@dataclass
class BrandOutputConfig:
    brand: str
    category: str
    source_url: str
    title: str
    storage_key: str
    part_name_fn: Callable[[PartInfo], str]
    device_name_fn: Callable[[str, dict[str, Any]], str]
    role_sort: dict[str, int] = field(
        default_factory=lambda: {
            "outer_blade": 1,
            "inner_blade": 2,
            "blade_set": 3,
        }
    )
    warn_category_fn: Callable[[str], str] | None = None
    report_extra_lines: Callable[[ExtractState], list[str]] | None = None


def jan_check_digit_ok(code: str) -> bool:
    """JAN/EAN-13 のチェックディジットを検証する。"""
    if not re.fullmatch(r"\d{13}", code):
        return False
    digits = [int(c) for c in code]
    total = sum(digits[i] * (1 if i % 2 == 0 else 3) for i in range(12))
    check = (10 - (total % 10)) % 10
    return check == digits[12]


def write_csv(path: Path, fieldnames: list[str], rows: Iterable[dict[str, Any]]) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    rows = list(rows)
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for row in rows:
            writer.writerow(row)
    return len(rows)


def load_previous_review_rows(out_dir: Path) -> dict[str, dict[str, Any]]:
    path = out_dir / "review-rows.json"
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return {str(r["row_id"]): r for r in data if isinstance(r, dict) and "row_id" in r}


def apply_review_diffs(
    state: ExtractState,
    previous: dict[str, dict[str, Any]],
) -> None:
    for row in state.review_rows:
        prev = previous.get(row.row_id)
        if not prev:
            row.changed = False
            continue
        prev_devices = list(prev.get("devices") or [])
        prev_outer = list(prev.get("outer") or [])
        prev_inner = list(prev.get("inner") or [])
        prev_set = list(prev.get("blade_set") or [])
        row.previous_devices = prev_devices
        row.previous_outer = prev_outer
        row.previous_inner = prev_inner
        row.previous_blade_set = prev_set
        row.changed = (
            prev_devices != row.devices
            or prev_outer != row.outer
            or prev_inner != row.inner
            or prev_set != row.blade_set
        )


def row_content_fingerprint(row: ReviewRow) -> str:
    payload = {
        "devices": row.devices,
        "outer": row.outer,
        "inner": row.inner,
        "blade_set": row.blade_set,
    }
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


def default_warn_category(w: str) -> str:
    if "片方のページのみ" in w:
        return "片方のページのみ"
    if "ES/EX で終わる" in w:
        return "末尾ES/EX"
    if "ES が複数" in w:
        return "ES複数"
    if "ページ単語に存在しない" in w:
        return "ページ未検出"
    if "末尾ゆれ" in w:
        return "末尾ゆれ"
    if "本体品番数の不一致" in w:
        return "品番数不一致"
    if "本体品番形式が想定外" in w or "品番形式" in w:
        return "形式不正"
    if "JAN" in w:
        return "JAN"
    return "その他"


def write_outputs(
    state: ExtractState,
    out_dir: Path,
    config: BrandOutputConfig,
    *,
    previous_rows: dict[str, dict[str, Any]] | None = None,
    validate_fn: Callable[[ExtractState], None] | None = None,
) -> dict[str, int]:
    if validate_fn:
        validate_fn(state)
    apply_review_diffs(state, previous_rows or {})

    linked_devices = {link["device"] for link in state.links.values()}
    orphan_devices = sorted(set(state.devices) - linked_devices)
    if orphan_devices:
        state.warnings.append(
            f"適合のない本体を除外: {', '.join(orphan_devices[:30])}"
            + ("…" if len(orphan_devices) > 30 else "")
        )
        for m in orphan_devices:
            del state.devices[m]

    device_row_ids: dict[str, set[str]] = defaultdict(set)
    for link in state.links.values():
        if link.get("row_id"):
            device_row_ids[link["device"]].add(link["row_id"])

    device_rows = []
    for m, meta in sorted(state.devices.items()):
        ids = sorted(device_row_ids.get(m, []))
        series = (meta.get("series") or "").strip()
        device_rows.append(
            {
                "category_slug": config.category,
                "brand": config.brand,
                "model_number": m,
                "name": config.device_name_fn(m, meta),
                "series": series,
                "release_year": "",
                "image_url": "",
                "official_url": "",
                "description": "",
                "is_new_model": "true" if meta.get("is_new_model") else "false",
                "has_variants": "true" if meta.get("has_variants") else "false",
                "draft_row_ids": "|".join(ids),
            }
        )

    part_rows = []
    for pn, info in sorted(state.parts.items()):
        part_rows.append(
            {
                "category_slug": config.category,
                "brand": config.brand,
                "part_number": pn,
                "name": config.part_name_fn(info),
                "part_type": info.part_type or "other",
                "authenticity": "genuine",
                "replacement_interval_text": info.replacement_interval_text or "",
                "replacement_interval_months": (
                    info.replacement_interval_months
                    if info.replacement_interval_months is not None
                    else ""
                ),
                "list_price": info.list_price if info.list_price is not None else "",
                "is_discontinued": "true" if info.is_discontinued else "false",
                "interchange_group": info.interchange_group or "",
                "jan_code": info.jan_code or "",
                "official_url": "",
                "image_url": "",
            }
        )

    link_rows = []
    for i, link in enumerate(
        sorted(state.links.values(), key=lambda x: (x["device"], x["role"], x["part"]))
    ):
        link_rows.append(
            {
                "draft_row_id": link.get("row_id") or f"link-{i}",
                "device_brand": config.brand,
                "device_model_number": link["device"],
                "part_brand": config.brand,
                "part_number": link["part"],
                "role": link["role"],
                "source_url": link.get("source_url") or config.source_url,
                "verified": "false",
                "verified_at": "",
                "note": link.get("note") or "",
                "fit_source": link.get("fit_source") or "",
                "sort_order": config.role_sort.get(link["role"], 9),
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
                "series",
                "release_year",
                "image_url",
                "official_url",
                "description",
                "is_new_model",
                "has_variants",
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
                "jan_code",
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
                "fit_source",
                "sort_order",
            ],
            link_rows,
        ),
    }

    state.needs_review = sorted(set(state.needs_review))
    state.warnings = sorted(set(state.warnings))

    cat_fn = config.warn_category_fn or default_warn_category
    warn_categories: dict[str, int] = defaultdict(int)
    for w in state.warnings:
        warn_categories[cat_fn(w)] += 1

    changed_rows = sum(1 for r in state.review_rows if r.changed)
    warn_rows = sum(1 for r in state.review_rows if r.warnings)

    lines = [
        f"# {config.brand} shaver PDF 抽出レポート",
        "",
        f"- 出典: `{config.source_url}`",
        f"- 本体: **{counts['devices']}**",
        f"- 替刃: **{counts['parts']}**",
        f"- 適合: **{counts['device_parts']}**",
        f"- 警告: **{len(state.warnings)}**（警告行 {warn_rows} / 変更行 {changed_rows}）",
        f"- 要確認: **{len(state.needs_review)}**",
        "",
        "## 警告内訳",
        "",
    ]
    if warn_categories:
        for k, v in sorted(warn_categories.items(), key=lambda x: (-x[1], x[0])):
            lines.append(f"- {k}: {v}")
    else:
        lines.append("- （なし）")
    lines += ["", "## ページ別", ""]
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
    jan_ok_count = sum(1 for info in state.parts.values() if info.jan_code)
    lines += [
        "",
        "## JANコード",
        "",
        f"- 取得: **{jan_ok_count}** / {len(state.parts)}",
        "",
    ]
    if config.report_extra_lines:
        lines.extend(config.report_extra_lines(state))

    (out_dir / "extract-report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    write_review_html(state, out_dir, config)
    (out_dir / "review-rows.json").write_text(
        json.dumps([asdict(r) for r in state.review_rows], ensure_ascii=False, indent=2)
        + "\n",
        encoding="utf-8",
    )
    return counts


def _fmt_list(items: list[str]) -> str:
    return ", ".join(html.escape(d) for d in items) if items else "—"


def _diff_block(r: ReviewRow) -> str:
    if not r.changed:
        return ""
    return f"""
    <div class="diff">
      <p><span class="badge changed">変更あり</span></p>
      <p><strong>変更前・本体</strong>: {_fmt_list(r.previous_devices)}</p>
      <p><strong>変更後・本体</strong>: {_fmt_list(r.devices)}</p>
      <p><strong>変更前・外/内/セット</strong>: {_fmt_list(r.previous_outer)} / {_fmt_list(r.previous_inner)} / {_fmt_list(r.previous_blade_set)}</p>
      <p><strong>変更後・外/内/セット</strong>: {_fmt_list(r.outer)} / {_fmt_list(r.inner)} / {_fmt_list(r.blade_set)}</p>
    </div>
"""


def _render_review_row(r: ReviewRow) -> str:
    notes = ", ".join(html.escape(n) for n in r.notes) if r.notes else ""
    warn_html = ""
    if r.warnings:
        items = "".join(f"<li>{html.escape(w)}</li>" for w in r.warnings)
        warn_html = f'<ul class="warn-list">{items}</ul>'
    img = (
        f'<img src="{html.escape(r.image_rel)}" alt="{html.escape(r.row_id)}" />'
        if r.image_rel
        else "<em>画像なし</em>"
    )
    badges = []
    if r.manual:
        badges.append('<span class="badge manual">手入力</span>')
    if r.warnings:
        badges.append('<span class="badge warn">警告</span>')
    if r.changed:
        badges.append('<span class="badge changed">変更あり</span>')
    badge_html = " ".join(badges)
    fp = html.escape(row_content_fingerprint(r))
    row_class = "row"
    if r.warnings:
        row_class += " has-warn"
    if r.changed:
        row_class += " has-changed"
    if r.manual:
        row_class += " is-manual"
    raw_html = ""
    if r.raw_cell_text:
        raw_html = (
            f'<p><strong>PDFセル生テキスト</strong>: '
            f'<code class="raw">{html.escape(r.raw_cell_text)}</code></p>'
            f'<p><strong>抽出結果・本体</strong>: {_fmt_list(r.devices)}</p>'
        )
    else:
        raw_html = f"<p><strong>本体</strong>: {_fmt_list(r.devices)}</p>"
    return f"""
<section class="{row_class}" id="{html.escape(r.row_id)}">
  <div class="img">{img}</div>
  <div class="meta">
    <h2>{html.escape(r.row_id)} <small>page {r.page}</small> {badge_html}</h2>
    <p><strong>シリーズ</strong>: {html.escape(r.series) or "—"}</p>
    {raw_html}
    <p><strong>外刃</strong>: {_fmt_list(r.outer)}</p>
    <p><strong>内刃</strong>: {_fmt_list(r.inner)}</p>
    <p><strong>セット刃</strong>: {_fmt_list(r.blade_set)}{"（一体型）" if r.is_integrated_set else ""}</p>
    <p class="notes">{notes}</p>
    {warn_html}
    {_diff_block(r)}
    <label><input type="checkbox" data-row-id="{html.escape(r.row_id)}" data-fingerprint="{fp}" /> 確認OK</label>
  </div>
</section>
"""


def write_review_html(
    state: ExtractState,
    out_dir: Path,
    config: BrandOutputConfig,
) -> None:
    def _page_only_rank(row: ReviewRow) -> int:
        # 警告行を先頭に: page1のみ → page2のみ → その他警告 → 警告なし
        # 手入力行は後ろのセクションへ回すため、ソート対象外で後処理
        if any("片方のページのみ（page1）" in w for w in row.warnings):
            return 0
        if any("片方のページのみ" in w for w in row.warnings):
            return 1
        if row.warnings:
            return 2
        return 3

    warn_count = sum(1 for r in state.review_rows if r.warnings)
    changed_count = sum(1 for r in state.review_rows if r.changed)
    manual_rows = [r for r in state.review_rows if r.manual]
    extract_rows = [r for r in state.review_rows if not r.manual]

    indexed = list(enumerate(extract_rows))
    indexed.sort(
        key=lambda pair: (
            _page_only_rank(pair[1]),
            0 if pair[1].changed else 1,
            pair[0],
        )
    )
    rows = [r for _, r in indexed]

    part_table_rows = []
    for pn, info in sorted(
        state.parts.items(),
        key=lambda kv: (kv[1].catalog_no is None, kv[1].catalog_no or 0, kv[0]),
    ):
        cat = info.catalog_no if info.catalog_no is not None else "—"
        jan = (
            html.escape(info.jan_code)
            if info.jan_code
            else '<span class="miss">未取得</span>'
        )
        if info.list_price is not None:
            price = f"{info.list_price:,}"
        else:
            price = "—"
        interval = info.replacement_interval_text or "—"
        part_table_rows.append(
            f"<tr><td>{cat}</td><td>{html.escape(pn)}</td>"
            f"<td>{html.escape(info.part_type or '')}</td>"
            f"<td>{jan}</td><td>{price}</td>"
            f"<td>{html.escape(interval)}</td></tr>"
        )
    parts_section = f"""
<section class="parts-jan">
  <h2>替刃一覧と JANコード</h2>
  <p class="notes">PDF 記載の JAN のみ。チェックディジット不正は警告に出ます。</p>
  <table>
    <thead><tr><th>#</th><th>品番</th><th>種別</th><th>JAN</th><th>希望小売</th><th>交換目安</th></tr></thead>
    <tbody>
      {''.join(part_table_rows)}
    </tbody>
  </table>
</section>
"""

    warn_banner_items = []
    for r in rows:
        for w in r.warnings:
            warn_banner_items.append(f"{r.row_id}: {w}")
    for w in state.warnings:
        if w not in warn_banner_items and not any(
            w.endswith(x) or w.startswith(x.split(": ", 1)[-1])
            for x in warn_banner_items[:1]
        ):
            # state.warnings は row_id 付きが多い。重複はざっくり避ける
            if not any(w == f"{r.row_id}: {rw}" for r in rows for rw in r.warnings):
                warn_banner_items.append(w)
    # 重複除去
    seen_w: set[str] = set()
    uniq_banner: list[str] = []
    for w in warn_banner_items:
        if w not in seen_w:
            seen_w.add(w)
            uniq_banner.append(w)
    warn_banner = ""
    if uniq_banner:
        items = "".join(f"<li>{html.escape(w)}</li>" for w in uniq_banner)
        warn_banner = f"""
<section class="warn-banner">
  <h2>警告まとめ（{len(uniq_banner)}）</h2>
  <ul class="warn-list">{items}</ul>
</section>
"""

    blocks = [_render_review_row(r) for r in rows]
    manual_section = ""
    if manual_rows:
        manual_blocks = [_render_review_row(r) for r in manual_rows]
        manual_section = f"""
<section class="manual-section">
  <h2>1ページ目・手入力データ（{len(manual_rows)}）</h2>
  <p class="notes">座標抽出は使わず page1-manual.csv をデータ源にしています。</p>
  {''.join(manual_blocks)}
</section>
"""

    storage_key = config.storage_key
    title = html.escape(config.title)
    doc = f"""<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8" />
<title>{title}</title>
<style>
  body {{ font-family: system-ui, sans-serif; margin: 0; background: #f6f6f4; color: #222; }}
  header {{ padding: 16px 24px; background: #fff; border-bottom: 1px solid #ddd; position: sticky; top: 0; z-index: 2; }}
  main {{ padding: 16px 24px; }}
  .row {{ display: grid; grid-template-columns: 1.2fr 1fr; gap: 16px; background: #fff;
         border: 1px solid #ddd; margin-bottom: 16px; padding: 12px; }}
  .row.has-warn {{ border-color: #c45c26; background: #fff6f0; }}
  .row.has-changed {{ box-shadow: inset 3px 0 0 #2a6f97; }}
  .row.is-manual {{ border-style: dashed; }}
  .img img {{ max-width: 100%; height: auto; border: 1px solid #ccc; }}
  .meta h2 {{ margin: 0 0 8px; font-size: 16px; }}
  .meta p {{ margin: 4px 0; font-size: 14px; }}
  .notes {{ color: #666; font-size: 12px; }}
  .raw {{ display: block; white-space: pre-wrap; word-break: break-all; background: #f3f3f0;
          padding: 6px 8px; border: 1px solid #e0e0da; font-size: 12px; margin-top: 4px; }}
  .warn-list {{ margin: 8px 0; padding-left: 1.2em; color: #8a2b0a; font-size: 13px; }}
  .warn-banner {{ background: #fff6f0; border: 1px solid #c45c26; padding: 12px 16px; margin-bottom: 20px; }}
  .warn-banner h2 {{ margin: 0 0 8px; font-size: 16px; color: #6b2410; }}
  .manual-section {{ margin-top: 32px; padding-top: 16px; border-top: 2px solid #ccc; }}
  .manual-section > h2 {{ margin: 0 0 8px; font-size: 18px; }}
  .section-title {{ margin: 0 0 12px; font-size: 18px; }}
  .diff {{ margin-top: 8px; padding: 8px; background: #eef6fb; border: 1px solid #b5d3e7; font-size: 13px; }}
  .badge {{ display: inline-block; font-size: 11px; font-weight: 600; padding: 2px 6px;
            border-radius: 3px; vertical-align: middle; }}
  .badge.warn {{ background: #f3d2c2; color: #6b2410; }}
  .badge.changed {{ background: #cfe3f2; color: #184862; }}
  .badge.manual {{ background: #e8e4d9; color: #4a4538; }}
  button {{ margin-right: 8px; }}
  .summary {{ color: #444; font-size: 13px; margin-top: 6px; }}
  .parts-jan {{ background: #fff; border: 1px solid #ddd; padding: 12px 16px; margin-bottom: 20px; }}
  .parts-jan table {{ width: 100%; border-collapse: collapse; font-size: 13px; }}
  .parts-jan th, .parts-jan td {{ border-bottom: 1px solid #eee; padding: 4px 8px; text-align: left; }}
  .parts-jan .miss {{ color: #a33; font-weight: 600; }}
  @media (max-width: 900px) {{ .row {{ grid-template-columns: 1fr; }} }}
</style>
</head>
<body>
<header>
  <strong>{title}</strong>
  <div class="summary">警告行: {warn_count} / 変更行: {changed_count} / 全行: {len(state.review_rows)}（手入力 {len(manual_rows)}）</div>
  <div style="margin-top:8px">
    <button type="button" id="export">確認OKの行IDを JSON 出力</button>
    <button type="button" id="check-all">すべてチェック</button>
    <button type="button" id="check-clear">チェック解除</button>
    <span id="status"></span>
  </div>
</header>
<main>
{parts_section}
{warn_banner}
<h2 class="section-title">2ページ目・抽出行</h2>
{''.join(blocks)}
{manual_section}
</main>
<script>
const STORAGE_KEY = {json.dumps(storage_key)};
const status = document.getElementById('status');

function loadStore() {{
  try {{ return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{{}}'); }}
  catch {{ return {{}}; }}
}}
function saveStore(store) {{
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}}
function persistChecks() {{
  const store = loadStore();
  document.querySelectorAll('input[type=checkbox][data-row-id]').forEach(cb => {{
    const id = cb.dataset.rowId;
    const fp = cb.dataset.fingerprint;
    if (cb.checked) store[id] = {{ checked: true, fingerprint: fp }};
    else if (store[id]) delete store[id];
  }});
  saveStore(store);
  status.textContent = `保存済みチェック: ${{Object.keys(store).length}} 件`;
}}

(function restoreChecks() {{
  const store = loadStore();
  let kept = 0, dropped = 0;
  document.querySelectorAll('input[type=checkbox][data-row-id]').forEach(cb => {{
    const prev = store[cb.dataset.rowId];
    if (!prev || !prev.checked) return;
    if (prev.fingerprint === cb.dataset.fingerprint) {{
      cb.checked = true;
      kept += 1;
    }} else {{
      cb.checked = false;
      dropped += 1;
      delete store[cb.dataset.rowId];
    }}
  }});
  saveStore(store);
  status.textContent = `チェック引き継ぎ: ${{kept}} / 変更で解除: ${{dropped}}`;
}})();

document.querySelectorAll('input[type=checkbox][data-row-id]').forEach(cb => {{
  cb.addEventListener('change', persistChecks);
}});
document.getElementById('check-all').onclick = () => {{
  document.querySelectorAll('input[type=checkbox][data-row-id]').forEach(cb => cb.checked = true);
  persistChecks();
}};
document.getElementById('check-clear').onclick = () => {{
  document.querySelectorAll('input[type=checkbox][data-row-id]').forEach(cb => cb.checked = false);
  persistChecks();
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
