#!/usr/bin/env node
/**
 * Converts PNG images to WebP alongside the originals for <picture> sources.
 * Requires sharp (devDependency). Skips files whose .webp is already newer.
 *
 *   node scripts/optimize-images.mjs [paths...]
 *   default targets: screenshots/*.png
 *
 * Icons are deliberately excluded: only icon-192.png / icon-512.png are
 * referenced (apple-touch-icon, og:image), and those formats require PNG —
 * no WebP icon variants are generated or shipped.
 */
import sharp from "sharp";
import { readdirSync, existsSync, statSync, renameSync } from "node:fs";
import path from "node:path";

function* targets() {
  const args = process.argv.slice(2);
  if (args.length) yield* args;
  else {
    try {
      for (const f of readdirSync("screenshots")) {
        if (/\.png$/i.test(f)) yield path.join("screenshots", f);
      }
    } catch {}
  }
}

let totalSrc = 0;
let totalOut = 0;
let converted = 0;

for (const src of targets()) {
  if (!existsSync(src)) continue;
  const out = src.replace(/\.png$/i, ".webp");

  if (
    existsSync(out) &&
    statSync(out).mtimeMs >= statSync(src).mtimeMs
  ) {
    console.log(`  skip ${src} (webp up to date)`);
    continue;
  }

  const tmp = out + ".tmp";
  await sharp(src).webp({ quality: 82 }).toFile(tmp);
  renameSync(tmp, out);

  const before = statSync(src).size;
  const after = statSync(out).size;
  totalSrc += before;
  totalOut += after;
  converted++;
  console.log(`  webp ${src}: ${(before / 1024).toFixed(1)}kB -> ${(after / 1024).toFixed(1)}kB`);
}

if (converted === 0) console.log("optimize-images: nothing to do");
else
  console.log(
    `optimize-images: ${converted} file(s), ${(totalSrc / 1024).toFixed(0)}kB -> ${(totalOut / 1024).toFixed(0)}kB ` +
      `(${Math.max(0, Math.round((1 - totalOut / Math.max(totalSrc, 1)) * 100))}% saved)`
  );
