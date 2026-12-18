import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

const ROOT = path.resolve(import.meta.dirname, "..");
const SOURCE = path.join(ROOT, "data/sources/favicon.tiff");

const OUTPUTS = {
  publicDir: path.join(ROOT, "public"),
  appDir: path.join(ROOT, "src/app"),
} as const;

/** 旧スマホケース時代の public ファビコン（App Router 規約へ一本化するため削除） */
const LEGACY_PUBLIC_ICONS = [
  "favicon.ico",
  "favicon-16x16.png",
  "favicon-32x32.png",
  "favicon-source.png",
  "apple-touch-icon.png",
] as const;

const WHITE = { r: 255, g: 255, b: 255, alpha: 1 } as const;
const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 } as const;

type Bg = typeof WHITE | typeof TRANSPARENT;

/**
 * 非正方形なら中央配置＋余白で正方形化（切り抜かない）。
 * 正方形ならそのまま。
 */
async function toSquare(
  source: Buffer,
  background: Bg,
): Promise<{ buffer: Buffer; side: number }> {
  const meta = await sharp(source).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (!width || !height) {
    throw new Error("Source image has no dimensions");
  }

  const side = Math.max(width, height);
  if (width === height) {
    return {
      buffer: await sharp(source).ensureAlpha().png().toBuffer(),
      side,
    };
  }

  const left = Math.floor((side - width) / 2);
  const top = Math.floor((side - height) / 2);

  const buffer = await sharp({
    create: {
      width: side,
      height: side,
      channels: 4,
      background,
    },
  })
    .composite([{ input: await sharp(source).ensureAlpha().png().toBuffer(), left, top }])
    .png()
    .toBuffer();

  return { buffer, side };
}

async function renderPng(
  squareSource: Buffer,
  size: number,
  options: { background: Bg; flatten: boolean; sharpen: boolean },
): Promise<Buffer> {
  let pipeline = sharp(squareSource).resize(size, size, {
    fit: "contain",
    background: options.background,
    kernel: sharp.kernel.lanczos3,
  });

  if (options.flatten) {
    pipeline = pipeline.flatten({ background: options.background });
  }

  if (options.sharpen) {
    pipeline = pipeline.sharpen({ sigma: 0.8, m1: 0.5, m2: 0.25, x1: 2, y2: 10 });
  }

  if (options.flatten) {
    return pipeline.png({ compressionLevel: 9 }).toBuffer();
  }
  return pipeline.ensureAlpha().png({ compressionLevel: 9 }).toBuffer();
}

function createIcoFromPngs(
  images: Array<{ size: number; data: Buffer }>,
): Buffer {
  const count = images.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  const dirSize = dirEntrySize * count;
  let offset = headerSize + dirSize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const entries: Buffer[] = [];
  const payloads: Buffer[] = [];

  for (const { size, data } of images) {
    const entry = Buffer.alloc(dirEntrySize);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.byteLength, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    payloads.push(data);
    offset += data.byteLength;
  }

  return Buffer.concat([header, ...entries, ...payloads]);
}

async function removeIfExists(filePath: string): Promise<void> {
  try {
    await unlink(filePath);
    console.log(`Removed legacy: ${path.relative(ROOT, filePath)}`);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") throw error;
  }
}

async function main() {
  const source = await sharp(SOURCE).ensureAlpha().png().toBuffer();
  const { buffer: squareTransparent } = await toSquare(source, TRANSPARENT);
  const { buffer: squareWhite } = await toSquare(source, WHITE);

  await mkdir(OUTPUTS.publicDir, { recursive: true });
  await mkdir(OUTPUTS.appDir, { recursive: true });

  for (const name of LEGACY_PUBLIC_ICONS) {
    await removeIfExists(path.join(OUTPUTS.publicDir, name));
  }

  // App Router 規約
  const icon512 = await renderPng(squareTransparent, 512, {
    background: TRANSPARENT,
    flatten: false,
    sharpen: false,
  });
  const apple180 = await renderPng(squareWhite, 180, {
    background: WHITE,
    flatten: true,
    sharpen: false,
  });

  const icoSizes = [16, 32, 48] as const;
  const icoImages = await Promise.all(
    icoSizes.map(async (size) => ({
      size,
      data: await renderPng(squareTransparent, size, {
        background: TRANSPARENT,
        flatten: false,
        sharpen: size <= 32,
      }),
    })),
  );
  const ico = createIcoFromPngs(icoImages);

  await writeFile(path.join(OUTPUTS.appDir, "favicon.ico"), ico);
  await writeFile(path.join(OUTPUTS.appDir, "icon.png"), icon512);
  await writeFile(path.join(OUTPUTS.appDir, "apple-icon.png"), apple180);

  // PWA（manifest.ts から参照）
  const pwa192 = await renderPng(squareTransparent, 192, {
    background: TRANSPARENT,
    flatten: false,
    sharpen: false,
  });
  const pwa512 = await renderPng(squareTransparent, 512, {
    background: TRANSPARENT,
    flatten: false,
    sharpen: false,
  });
  await writeFile(path.join(OUTPUTS.publicDir, "icon-192.png"), pwa192);
  await writeFile(path.join(OUTPUTS.publicDir, "icon-512.png"), pwa512);

  // 可読性確認用プレビュー（gitignore 対象外の一時出力は /tmp）
  await writeFile("/tmp/favicon-check-16.png", icoImages[0].data);
  await writeFile("/tmp/favicon-check-32.png", icoImages[1].data);

  console.log("Generated favicon assets:");
  console.log("  src/app/favicon.ico (16/32/48)");
  console.log("  src/app/icon.png (512x512)");
  console.log("  src/app/apple-icon.png (180x180, white bg)");
  console.log("  public/icon-192.png");
  console.log("  public/icon-512.png");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
