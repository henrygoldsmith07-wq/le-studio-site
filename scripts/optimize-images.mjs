#!/usr/bin/env node
/**
 * Converts PNG images to WebP alongside the originals for <picture> sources.
 * Requires sharp (devDependency). Skips files whose .webp is already newer.
 * Invalid arguments and unreadable inputs are reported and exit non-zero.
 *
 *   node scripts/optimize-images.mjs [paths...]
 *   default targets: screenshots/*.png
 *
 * Icons are deliberately excluded: only icon-192.png / icon-512.png are
 * referenced (apple-touch-icon, og:image), and those formats require PNG —
 * no WebP icon variants are generated or shipped.
 */
import sharp from "sharp";
import { readdirSync, existsSync, statSync, renameSync, rmSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);

// Validate the invocation before touching any file. A bad argument used to
// fall through the converter as if it were an image: a missing path printed
// "nothing to do" and exited 0, a non-PNG was "skipped (webp up to date)",
// and an unknown flag was silently ignored — all of which let a broken
// manual re-run look green. Fail loudly instead, in serve.mjs's usage style.
for (const a of args) {
  if (/^-/.test(a)) {
    console.error(`optimize-images: unknown option "${a}" — pass PNG file paths: node scripts/optimize-images.mjs [paths...]`);
    process.exit(1);
  }
  if (!/\.png$/i.test(a)) {
    console.error(`optimize-images: not a PNG path: "${a}" — only .png inputs are converted`);
    process.exit(1);
  }
}

function* targets() {
  if (args.length) {
    yield* args;
  } else {
    let entries;
    try {
      entries = readdirSync("screenshots");
    } catch (e) {
      // The default run has nothing to fall back to: without a listing there
      // are no inputs, and "nothing to do" would hide a broken checkout.
      console.error(`optimize-images: cannot read the default screenshots/ directory — ${e.message}`);
      process.exit(1);
    }
    for (const f of entries) {
      if (/\.png$/i.test(f)) yield path.join("screenshots", f);
    }
  }
}

let totalSrc = 0;
let totalOut = 0;
let converted = 0;

for (const src of targets()) {
  if (!existsSync(src)) {
    console.error(`optimize-images: input not found: ${src}`);
    process.exitCode = 1;
    continue;
  }
  const out = src.replace(/\.png$/i, ".webp");

  if (
    existsSync(out) &&
    statSync(out).mtimeMs >= statSync(src).mtimeMs
  ) {
    console.log(`  skip ${src} (webp up to date)`);
    continue;
  }

  const tmp = out + ".tmp";
  try {
    await sharp(src).webp({ quality: 82 }).toFile(tmp);
    renameSync(tmp, out);
  } catch (e) {
    // A failed conversion used to surface as sharp's raw stack trace. Report
    // it in the house style, keep going so one bad file does not hide the
    // others, and fail the run at the end. A half-written .tmp is cleaned up
    // best-effort: a failed cleanup must not mask the real error, so this
    // one catch is deliberately silent.
    try { rmSync(tmp, { force: true }); } catch {}
    console.error(`optimize-images: cannot convert ${src} — ${e.message}`);
    process.exitCode = 1;
    continue;
  }

  const before = statSync(src).size;
  const after = statSync(out).size;
  totalSrc += before;
  totalOut += after;
  converted++;
  console.log(`  webp ${src}: ${(before / 1024).toFixed(1)}kB -> ${(after / 1024).toFixed(1)}kB`);
}

if (converted === 0 && process.exitCode !== 1) console.log("optimize-images: nothing to do");
else if (converted > 0)
  console.log(
    `optimize-images: ${converted} file(s), ${(totalSrc / 1024).toFixed(0)}kB -> ${(totalOut / 1024).toFixed(0)}kB ` +
      `(${Math.max(0, Math.round((1 - totalOut / Math.max(totalSrc, 1)) * 100))}% saved)`
  );
