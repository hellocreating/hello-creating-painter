/**
 * Compares the Emscripten brush with the native RGBA dump of the same samples.
 * Run after build.sh. The dump is `out/stroke.rgba`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const width = 64;
const height = 64;
const samples = [
  [0, 8, 32, 0.2, 0.15, -0.1, 0],
  [1, 48, 32, 1, 0.15, -0.1, 0.016],
  [2, 48, 32, 1, 0.15, -0.1, 0.016],
];

const native = readFileSync(join(here, "out/stroke.rgba"));
const factory = await import(pathToFileURL(join(root, "apps/app-web/src/brush/hcp-mypaint.js")).href);
const module = await factory.default();
const stroke = module.cwrap("hcp_mp_stroke", "number", [
  "number", "number", "number", "number", "number", "number", "number",
  "number", "number", "number", "number", "number", "number", "number",
  "number", "number", "number",
]);
const pixels = module._malloc(width * height * 4);
module.HEAPU8.fill(0, pixels, pixels + width * height * 4);
const dirty = module._malloc(16);
for (const [phase, x, y, pressure, xtilt, ytilt, dtime] of samples) {
  stroke(pixels, width, height, phase, x, y, pressure, xtilt, ytilt, 0, 0, 0, dtime, dirty, dirty + 4, dirty + 8, dirty + 12);
}
const web = Buffer.from(module.HEAPU8.subarray(pixels, pixels + width * height * 4));
if (!web.equals(native)) {
  let mismatches = 0;
  for (let i = 0; i < web.length; i++) {
    if (web[i] !== native[i]) mismatches += 1;
  }
  console.error(`rgba mismatch: ${mismatches} bytes`);
  process.exit(1);
}
console.log("emscripten rgba matches native dump");

const red = module._malloc(width * height * 4);
module.HEAPU8.fill(0, red, red + width * height * 4);
const colored = [
  [0, 8, 32, 0.2, 0.15, -0.1, 6],
  [1, 48, 32, 1, 0.15, -0.1, 0.016],
  [2, 48, 32, 1, 0.15, -0.1, 0.016],
];
for (const [phase, x, y, pressure, xtilt, ytilt, dtime] of colored) {
  stroke(
    red, width, height, phase, x, y, pressure, xtilt, ytilt,
    220 / 255, 30 / 255, 40 / 255, dtime,
    dirty, dirty + 4, dirty + 8, dirty + 12,
  );
}
const painted = Buffer.from(module.HEAPU8.subarray(red, red + width * height * 4));
let found = false;
for (let i = 0; i < painted.length; i += 4) {
  if (painted[i] > painted[i + 1] + 40 && painted[i] > painted[i + 2] + 40) found = true;
}
if (!found) {
  console.error("picked red did not reach the emscripten layer");
  process.exit(1);
}
console.log("emscripten stroke uses the picked color");
