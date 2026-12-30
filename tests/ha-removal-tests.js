// ha-removal-tests.js — pjsr/ha-removal.js on images made here, whose weights are known:
//   node tests/ha-removal-tests.js
const fs = require("fs"), path = require("path");
const { haWeights, haStrength } = new Function(fs.readFileSync(path.join(__dirname, "../pjsr/ha-removal.js"), "utf8")
  + "; return { haWeights, haStrength };")();

// Clouds of Ha, of which 0.4 reaches green and 0.2 blue, fainter OIII clouds elsewhere, stars,
// noise and a gradient. oiiiInHa: OIII that follows the Ha, as a part of it.
function image({ ha = 40, oiii = 8, oiiiInHa = 0, noise = 1e-5, gradient = 0 }) {
  const N = 360, c = [0, 1, 2].map(() => new Float32Array(N * N));
  let s = 1;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const blob = (x0, y0, r, f) => {
    for (let y = Math.max(0, Math.ceil(y0 - 4 * r)); y <= Math.min(N - 1, y0 + 4 * r); ++y)
      for (let x = Math.max(0, Math.ceil(x0 - 4 * r)); x <= Math.min(N - 1, x0 + 4 * r); ++x) {
        const v = Math.exp(-((x - x0) ** 2 + (y - y0) ** 2) / (2 * r * r));
        f.forEach((a, k) => { c[k][y * N + x] += a * v; });
      }
  };
  for (let i = 0; i < ha; ++i) {
    const a = 3e-4 * (0.3 + rnd());
    blob(rnd() * N, rnd() * N, 6 + 20 * rnd(), [a, a * (0.4 + oiiiInHa), a * (0.2 + oiiiInHa)]);
  }
  for (let i = 0; i < oiii; ++i) {
    const a = 1e-4 * (0.3 + rnd());
    blob(rnd() * N, rnd() * N, 8 + 15 * rnd(), [0, a, 0.8 * a]);
  }
  for (let i = 0; i < 300; ++i) {
    const a = 1e-3 / (rnd() + 0.01);
    blob(rnd() * N, rnd() * N, 1, [a, a, a]);
  }
  c.forEach((p, k) => p.forEach((v, i) => {
    p[i] = v + 2e-3 + gradient * (k + 1) * (i % N) / N + noise * gauss();
  }));
  return [...c, N, N];
}

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  " + detail));
  if (!ok) failed = 1;
}
function weights(name, options, green, blue, off) {
  const w = haWeights(...image(options));
  check(name, Math.abs(w.green.weight - green) < off && Math.abs(w.blue.weight - blue) < off, JSON.stringify(w));
}
function refuses(name, options, why) {
  let e = "no error";
  try { e = JSON.stringify(haWeights(...image(options))); } catch (x) { e = x.message; }
  check(name, why.test(e), e);
}
weights("the weights of a plain image", {}, 0.4, 0.2, 0.04);
weights("with a gradient", { gradient: 1e-4 }, 0.4, 0.2, 0.04);
weights("OIII that follows the Ha raises them", { oiii: 0, oiiiInHa: 0.3 }, 0.7, 0.5, 0.04);
refuses("no nebula", { ha: 0, oiii: 0 }, /not enough clear Ha/);
refuses("only OIII", { ha: 0 }, /not enough clear Ha/);
refuses("a weight of 1 or more", { oiiiInHa: 0.7 }, /no usable weight for green/);

// A bright cloud whose Ha reaches green less than the rest's 0.4, and a star only red sees.
function strength(name, extra, ok) {
  const [R, G, B, w, h] = image({ oiii: 0 });
  extra(R, G, w);
  const s = haStrength(R, G, 0.4, w, h);
  check(name, ok(s), JSON.stringify(s));
}
const cloud = (x0, y0, r, a, ratio) => (R, G, w) => R.forEach((_, i) => {
  const v = a * Math.exp(-((i % w - x0) ** 2 + (Math.floor(i / w) - y0) ** 2) / (2 * r * r));
  R[i] += v; G[i] += v * ratio;
});
strength("all of a weight that fits", () => {}, s => s.strength == 100 && !s.holes);
strength("less where it makes a hole", cloud(180, 180, 15, 3e-3, 0.34), s => s.strength >= 75 && s.strength <= 90 && !s.holes);
strength("never under the least", cloud(180, 180, 15, 3e-3, 0.1), s => s.strength == 60 && s.holes > 0);
strength("a red star is ignored", cloud(180, 180, 1.5, 0.02, 0), s => s.strength == 100 && s.stars == 1);
process.exit(failed);
