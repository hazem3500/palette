// Compares two folders of smoke-check shots (main's and this branch's) pixel by
// pixel, writes a diff PNG for every shot that changed, and prints a Markdown
// summary of changed, added and removed stories (appended to the GitHub job
// summary when $GITHUB_STEP_SUMMARY is set). It reports; it never fails the job,
// because a changed pixel is often the point of the pull request.
//
//   node scripts/storybook-diff.mjs <base-dir> <head-dir> [out-dir]
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

const [baseDir, headDir, outDir = "diffs"] = process.argv.slice(2);
if (!baseDir || !headDir) {
  console.error("usage: storybook-diff.mjs <base-dir> <head-dir> [out-dir]");
  process.exit(2);
}
// A pixel counts as changed past this colour distance (0..1); a shot counts as
// changed past this share of its pixels. Both absorb antialiasing noise.
const THRESHOLD = 0.1;
const MIN_SHARE = 0.0005;

const pngs = (dir) => (existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".png")).sort() : []);
const base = new Set(pngs(baseDir));
const head = pngs(headDir);
mkdirSync(outDir, { recursive: true });

const changed = [];
const added = [];
for (const name of head) {
  if (!base.has(name)) {
    added.push(name);
    continue;
  }
  base.delete(name);
  const before = PNG.sync.read(readFileSync(join(baseDir, name)));
  const after = PNG.sync.read(readFileSync(join(headDir, name)));
  if (before.width !== after.width || before.height !== after.height) {
    changed.push({ name, share: 1, note: `size ${before.width}×${before.height} → ${after.width}×${after.height}` });
    continue;
  }
  const { width, height } = after;
  const diff = new PNG({ width, height });
  const pixels = pixelmatch(before.data, after.data, diff.data, width, height, { threshold: THRESHOLD });
  const share = pixels / (width * height);
  if (share > MIN_SHARE) {
    changed.push({ name, share });
    writeFileSync(join(outDir, name), PNG.sync.write(diff));
  }
}
const removed = [...base];

const label = (name) => name.replace(/\.png$/, "").replace(/\.(desktop|phone)\.(light|dark)$/, " ($1, $2)");
const lines = ["## Storybook visual changes", ""];
if (!changed.length && !added.length && !removed.length) {
  lines.push(`No visual changes across ${head.length} shots.`);
} else {
  lines.push(`${changed.length} changed, ${added.length} new, ${removed.length} gone, out of ${head.length} shots.`, "");
  if (changed.length) {
    lines.push("| Changed | Pixels |", "| --- | --- |");
    for (const { name, share, note } of changed) lines.push(`| ${label(name)} | ${note ?? `${(share * 100).toFixed(2)}%`} |`);
    lines.push("", "Diff images (changed pixels in red) are in the `storybook-diffs` artifact.", "");
  }
  if (added.length) lines.push(`**New:** ${added.map(label).join(", ")}`, "");
  if (removed.length) lines.push(`**Gone:** ${removed.map(label).join(", ")}`, "");
}
const summary = `${lines.join("\n")}\n`;
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
