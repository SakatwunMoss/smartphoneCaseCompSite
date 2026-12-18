/**
 * data/sources/hero_new.tiff → public/images のヒーロー画像（WebP / AVIF）を生成する。
 * OG は scripts/make-og-image.py で生成する。
 *
 * 出力:
 *   public/images/hero-desktop.webp|.avif  (最大幅 1920)
 *   public/images/hero-mobile.webp|.avif   (幅 768)
 *
 * 使い方: node scripts/convert-hero-assets.mjs
 */

import { existsSync, mkdirSync, writeFileSync, statSync } from "fs";
import { resolve } from "path";
import sharp from "sharp";

const ROOT = process.cwd();
const SRC = resolve(ROOT, "data/sources/hero_new.tiff");
const OUT_DIR = resolve(ROOT, "public/images");

const DESKTOP_MAX_W = 1920;
const MOBILE_W = 768;

function kb(path) {
  return `${(statSync(path).size / 1024).toFixed(1)} KB`;
}

async function main() {
  if (!existsSync(SRC)) {
    throw new Error(`ソースが見つかりません: ${SRC}`);
  }
  mkdirSync(OUT_DIR, { recursive: true });

  const meta = await sharp(SRC).metadata();
  const srcW = meta.width ?? DESKTOP_MAX_W;
  const srcH = meta.height ?? Math.round(DESKTOP_MAX_W * 0.4);
  const desktopW = Math.min(DESKTOP_MAX_W, srcW);
  const desktopH = Math.round((srcH / srcW) * desktopW);
  const mobileH = Math.round((srcH / srcW) * MOBILE_W);

  console.log(`source: ${srcW}x${srcH}`);
  console.log(`desktop: ${desktopW}x${desktopH}`);
  console.log(`mobile: ${MOBILE_W}x${mobileH}`);

  const base = sharp(SRC).rotate();

  const desktopPipeline = () =>
    base.clone().resize({
      width: desktopW,
      height: desktopH,
      fit: "inside",
      withoutEnlargement: true,
    });

  const desktopWebp = resolve(OUT_DIR, "hero-desktop.webp");
  const desktopAvif = resolve(OUT_DIR, "hero-desktop.avif");
  await desktopPipeline().webp({ quality: 82, effort: 5 }).toFile(desktopWebp);
  await desktopPipeline().avif({ quality: 55, effort: 4 }).toFile(desktopAvif);

  const mobilePipeline = () =>
    base.clone().resize({
      width: MOBILE_W,
      height: mobileH,
      fit: "inside",
      withoutEnlargement: true,
    });

  const mobileWebp = resolve(OUT_DIR, "hero-mobile.webp");
  const mobileAvif = resolve(OUT_DIR, "hero-mobile.avif");
  await mobilePipeline().webp({ quality: 80, effort: 5 }).toFile(mobileWebp);
  await mobilePipeline().avif({ quality: 50, effort: 4 }).toFile(mobileAvif);

  const dims = {
    desktop: { width: desktopW, height: desktopH },
    mobile: { width: MOBILE_W, height: mobileH },
  };
  writeFileSync(
    resolve(OUT_DIR, "hero-dims.json"),
    `${JSON.stringify(dims, null, 2)}\n`,
  );

  console.log(`hero-desktop.webp  ${kb(desktopWebp)}`);
  console.log(`hero-desktop.avif  ${kb(desktopAvif)}`);
  console.log(`hero-mobile.webp   ${kb(mobileWebp)}`);
  console.log(`hero-mobile.avif   ${kb(mobileAvif)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
