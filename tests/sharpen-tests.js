// sharpen-tests.js — pjsr/sharpen.js on images made here, with a stand-in for BlurXTerminator:
//   node tests/sharpen-tests.js
const fs = require("fs"), path = require("path");
const { shPrepare, shSearch } = new Function(fs.readFileSync(path.join(__dirname, "../pjsr/sharpen.js"), "utf8")
  + "; return { shPrepare, shSearch };")();

const W = 640, SKY = 1e-3;
function random(s) { return () => (s = (s * 16807) % 2147483647) / 2147483647; }
const rnd = random(7), stars = [], noise = [0, 1, 2].map(() => new Float32Array(W * W));
for (let y = 45; y < W - 40; y += 50)
  for (let x = 45; x < W - 40; x += 50)
    stars.push({ x: x + rnd() * 6, y: y + rnd() * 6, a: 0.02 + 0.3 * rnd() ** 3 });
noise.forEach(n => { for (let i = 0; i < n.length; ++i) n[i] = 1e-5 * Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd()); });

// Stars of a width with a halo, ripples of nebula in the lower part, noise; ring: a dark ring in
// one channel around one star.
function image({ fwhm = 3, haze = 1, detail = 0, noisy = 1, ring = 0, list = stars }) {
  const data = noise.map((n, c) => {
    const d = new Float32Array(W * W);
    for (let y = 0; y < W; ++y)
      for (let x = 0; x < W; ++x) {
        const neb = Math.max(0, y / W - 0.6) * 1e-3;
        d[y * W + x] = SKY + neb + neb * detail * 0.05 * Math.sin(x * 1.3) * Math.sin(y * 1.1) + noisy * n[y * W + x];
      }
    list.forEach((s, k) => {
      const sg = fwhm / 2.3548, x0 = Math.round(s.x), y0 = Math.round(s.y);
      for (let j = -24; j <= 24; ++j)
        for (let i = -24; i <= 24; ++i) {
          const r2 = (x0 + i - s.x) ** 2 + (y0 + j - s.y) ** 2;
          let v = s.a * (Math.exp(-r2 / 2 / sg / sg) + 0.004 * haze * Math.exp(-r2 / 100));
          if (ring && k == 5 && c == 0 && r2 > 36 && r2 < 72) v -= ring * SKY;
          d[(y0 + j) * W + x0 + i] += v;
        }
    });
    return d;
  });
  return { w: W, h: W, data };
}

// What the stand-in makes of the settings.
const usual = s => ({ fwhm: 3 - 2.6 * s.stars, haze: 0.4 + 0.5 * Math.max(0, 0.2 + s.halos), detail: Math.min(s.nebula, 0.7) });
const P = shPrepare(image({}));
let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  " + JSON.stringify(detail)));
  if (!ok) failed = 1;
}
function search(want, effect = usual) {
  let runs = 0;
  const r = shSearch(P, s => { ++runs; return image(effect(s)); }, { floor: 1.5, cluster: false, ...want });
  return { got: [r.stars, r.halos, r.nebula].join(" "), runs, warnings: r.warnings, why: r.trials.map(t => [t.stars, t.halos, t.nebula, t.fwhm, t.ring.depth, t.verdict].join(" ")) };
}
check("the original's star size", Math.abs(P.fwhm - 3) < 0.05, P.fwhm);
check("its fewest stars in a tile", P.tileStars > 50, P.tileStars);
const raised = image({});
raised.data.forEach(d => d.forEach((v, i) => { d[i] = v + 0.01; }));
const limits = shPrepare(raised).ringLimit;
check("the limit for rings doesn't change with the sky's level", P.ringLimit.every((v, c) => Math.abs(limits[c] / v - 1) < 0.02), [P.ringLimit, limits]);
let r = search({});
check("found: each setting to where it stops helping", r.got == "0.5 -0.2 0.7" && !r.warnings.length, r);
r = search({ floor: 2 });
check("a larger smallest star", r.got.startsWith("0.3 "), r);
r = search({ cluster: true });
check("a star cluster", r.got.startsWith("0.25 "), r);
r = search({}, s => ({ ...usual(s), ring: s.nebula > 0.45 ? 0.3 : 0 }));
check("a ring in one channel stops the nebula", r.got == "0.5 -0.2 0.4", r);
r = search({}, s => ({ ...usual(s), ring: s.halos < -0.05 ? 0.3 : 0 }));
check("a ring stops the halos", r.got.startsWith("0.5 0 "), r);
r = search({}, s => ({ ...usual(s), ring: s.stars > 0.35 ? 0.3 : 0 }));
check("a ring takes the stars back", r.got.startsWith("0.3 0 "), r);
r = search({}, s => ({ ...usual(s), noisy: s.nebula > 0.55 ? 1.2 : 1 }));
check("more noise in the sky stops the nebula", r.got.endsWith(" 0.5"), r);
let e = {};
try { search({}, s => ({ ...usual(s), ring: 0.3 })); } catch (x) { e = x; }
check("nothing passes", /no settings pass/.test(e.message) && e.trials.length > 1, e.message);
r = search({ stars: 0.6, halos: -0.1 });
check("settings given are kept", r.got == "0.6 -0.1 0.7", r);
e = {};
try { shSearch(shPrepare(image({ list: stars.slice(0, 5) })), () => 0, { floor: 1.5 }); } catch (x) { e = x; }
check("too few stars", /only 5 stars/.test(e.message), e.message);
r = search({ stars: 0.5, halos: 0, nebula: 0.5 });
const quiet = !r.warnings.length;
const ringed = search({ stars: 0.5, halos: 0, nebula: 0.5 }, s => ({ ...usual(s), ring: 0.3 }));
check("settings given that make a ring: used, with a warning", ringed.got == "0.5 0 0.5" && /dark ring/.test(ringed.warnings[0]), ringed);
check("all settings given", r.got == "0.5 0 0.5" && r.runs == 2 && quiet, r);
process.exit(failed);
