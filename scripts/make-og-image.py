#!/usr/bin/env python3
"""ヒーローTIFFをベースに 1200x630 の OG 画像を生成する。"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "data/sources/hero_new.tiff"
OUT_JPG = ROOT / "public/images/og-image.jpg"

SITE_NAME = "交換部品ドットコム"
SITE_CATCH = "替刃・替えブラシを型番で検索"

OG_W, OG_H = 1200, 630

FONT_CANDIDATES = [
    ("/System/Library/Fonts/ヒラギノ角ゴシック W8.ttc", 0),
    ("/System/Library/Fonts/ヒラギノ角ゴシック W7.ttc", 0),
    ("/System/Library/Fonts/Hiragino Sans GB.ttc", 0),
]


def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path, index in FONT_CANDIDATES:
        p = Path(path)
        if p.exists():
            try:
                return ImageFont.truetype(str(p), size=size, index=index)
            except OSError:
                continue
    return ImageFont.load_default()


def cover_resize(im: Image.Image, tw: int, th: int) -> Image.Image:
    sw, sh = im.size
    scale = max(tw / sw, th / sh)
    nw, nh = int(sw * scale), int(sh * scale)
    resized = im.resize((nw, nh), Image.Resampling.LANCZOS)
    left = (nw - tw) // 2
    top = (nh - th) // 2
    return resized.crop((left, top, left + tw, top + th))


def main() -> None:
    if not SRC.exists():
        raise SystemExit(f"missing source: {SRC}")

    base = Image.open(SRC).convert("RGB")
    canvas = cover_resize(base, OG_W, OG_H)

    # 下部スクリム
    overlay = Image.new("RGBA", (OG_W, OG_H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    for y in range(OG_H):
        t = y / (OG_H - 1)
        # 下部ほど濃く
        alpha = int(max(0, (t - 0.35) / 0.65) ** 1.2 * 180)
        draw.line([(0, y), (OG_W, y)], fill=(0, 0, 0, alpha))

    canvas = Image.alpha_composite(canvas.convert("RGBA"), overlay)
    draw = ImageDraw.Draw(canvas)

    title_font = load_font(64)
    catch_font = load_font(34)

    # 影付きテキスト
    def text_with_shadow(xy: tuple[int, int], text: str, font, fill, shadow=(0, 0, 0, 160)):
        x, y = xy
        for dx, dy in ((2, 2), (1, 1)):
            draw.text((x + dx, y + dy), text, font=font, fill=shadow)
        draw.text((x, y), text, font=font, fill=fill)

    text_with_shadow((56, 420), SITE_NAME, title_font, fill=(255, 255, 255, 255))
    text_with_shadow((56, 510), SITE_CATCH, catch_font, fill=(254, 215, 170, 255))

    OUT_JPG.parent.mkdir(parents=True, exist_ok=True)
    rgb = canvas.convert("RGB")
    rgb.save(OUT_JPG, format="JPEG", quality=85, optimize=True)
    print(f"wrote {OUT_JPG} ({OUT_JPG.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
