import { test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = /[\\/](node_modules|\.git|test-results|playwright-report)([\\/]|$)/;

function run(dir, args) {
  try {
    return execFileSync(process.execPath, args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    throw new Error(args.join(" ") + " failed:\n" + (e.stdout ?? "") + (e.stderr ?? ""));
  }
}

test("validators skip protocol-relative and javascript: URLs", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "le-studio-validators-"));
  try {
    cpSync(ROOT, dir, { recursive: true, filter: (src) => !SKIP.test(src) });
    const html = readFileSync(path.join(dir, "index.html"), "utf8");
    const probe = '<script src="//cdn.example.com/lib.js"></script><a href="javascript:void(0)">noop</a>';
    writeFileSync(path.join(dir, "index.html"), html.replace("</body>", probe + "</body>"));
    run(dir, ["scripts/validate-meta.mjs"]);
    run(dir, ["scripts/check-links.mjs", "--offline"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
