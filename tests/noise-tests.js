// noise-tests.js — pjsr/noise.js on images made here, with a stand-in for NoiseXTerminator:
//   node tests/noise-tests.js
const fs = require("fs"), path = require("path");
const { nrPrepare, nrSearch, NR_KEEP } = new Function(["sharpen.js", "noise.js"].map(f =>
  fs.readFileSync(path.join(__dirname, "../pjsr", f), "utf8")).join("\n") + "; return { nrPrepare, nrSearch, NR_KEEP };")();

const W = 1100;
function random(s) { return () => (s = (s * 16807) % 2147483647) / 2147483647; }
const rnd = random(11), stars = [];
for (let n = 0; n < 60; ++n) stars.push({ x: 60 + rnd() * (W - 120), y: 60 + rnd() * (W - 120), a: 0.01 + 0.2 * rnd() ** 3 });
function image(channels) {
  const data = [];
  for (let c = 0; c < channels; ++c) {
    const d = new Float32Array(W * W);
    for (let i = 0; i < d.length; ++i) d[i] = 1e-3 + 1e-5 * Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
    stars.forEach(s => {
      for (let j = -8; j <= 8; ++j) for (let i = -8; i <= 8; ++i) {
        const x = Math.round(s.x) + i, y = Math.round(s.y) + j;
        d[y * W + x] += s.a * Math.exp(-((x - s.x) ** 2 + (y - s.y) ** 2) / 2 / 1.3 ** 2);
      }
    });
    data.push(d);
  }
  return { w: W, h: W, data };
}

// What the stand-in makes of the settings: brightness goes towards a blurred copy with intensity (which
// takes light from faint stars), color differences towards none with color.
let runs = 0;
function blur(d) {
  const o = new Float32Array(d);
  for (let y = 2; y < W - 2; ++y) for (let x = 2; x < W - 2; ++x) {
    let s = 0;
    for (let j = -2; j <= 2; ++j) for (let i = -2; i <= 2; ++i) s += d[(y + j) * W + x + i];
    o[y * W + x] = s / 25;
  }
  return o;
}
function run(im, s) {
  ++runs;
  const n = im.data.length, L = new Float32Array(W * W);
  im.data.forEach(d => { for (let i = 0; i < L.length; ++i) L[i] += d[i] / n; });
  const B = blur(L);
  return { w: W, h: W, data: im.data.map(d => d.map((v, i) =>
    L[i] + 0.95 * s.intensity * (B[i] - L[i]) + (1 - 0.8 * s.color) * (v - L[i]))) };
}

let bad = 0;
function check(what, ok, detail) {
  if (!ok) { ++bad; console.log("FAIL  " + what, detail === undefined ? "" : JSON.stringify(detail)); }
}
const brief = r => ({ i: r.intensity, c: r.color, star: r.chosen.star, gray: r.chosen.gray, red: r.chosen.red, warnings: r.warnings });

const N = nrPrepare(image(3)), found = {};
for (const strength of ["gentle", "normal", "strong"]) {
  const r = found[strength] = nrSearch(N, run, { strength }), k = NR_KEEP[strength];
  check(strength + ": leaves the light it should", Math.min(r.chosen.star, r.chosen.gray) >= k.faint && r.chosen.red >= k.red && !r.warnings.length, brief(r));
  check(strength + ": a step more would not", r.trials.some(t => t.intensity > r.intensity && !t.faintOk)
    && r.trials.some(t => t.color > r.color && !t.redOk), brief(r));
}
check("stronger takes more", found.gentle.intensity < found.normal.intensity && found.normal.intensity < found.strong.intensity
  && found.gentle.color < found.normal.color && found.normal.color < found.strong.color, Object.values(found).map(brief));
check("less noise is left", found.normal.chosen.noise < 0.9, found.normal.chosen);

let r = nrSearch(N, run, { strength: "normal", intensity: 0.85 });
check("a setting given is kept, the other found", r.intensity === 0.85 && r.color === found.normal.color, brief(r));
runs = 0;
r = nrSearch(N, run, { strength: "normal", intensity: 0.5, color: 0.9 });
check("both given: one trial", runs === 2 && r.intensity === 0.5 && r.color === 0.9, [runs, brief(r)]);
r = nrSearch(N, (im, s) => ({ ...im, data: im.data.map(d => d.map(() => 1e-3)) }), { strength: "gentle" });
check("nothing good enough: the least, with a warning", r.intensity === 0.1 && r.color === 0.1 && r.warnings.length === 2, brief(r));

r = nrSearch(nrPrepare(image(1)), run, { strength: "normal" });
check("a gray image has no color setting", r.color === 0 && r.intensity > 0 && r.chosen.red === undefined, brief(r));

if (bad) process.exit(1);
console.log("all settings chosen");
