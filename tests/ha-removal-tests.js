// ha-removal-tests.js — pjsr/ha-removal.js on images made here, whose weights are known:
//   node tests/ha-removal-tests.js
const fs = require("fs"), path = require("path");
const { haWeights, haStrength, haRedStars } = new Function(fs.readFileSync(path.join(__dirname, "../pjsr/ha-removal.js"), "utf8")
  + "; return { haWeights, haStrength, haRedStars };")();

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

// Stars whose own red would leave green dark, and none that wouldn't.
function redStars(name, extra, ok) {
  const [R, G, B, w, h] = image({ oiii: 0 });
  extra(R, G, w);
  const stars = haRedStars(R, [{ data: G, applied: 0.4 }], w, h);
  const sky = Array.from(R).sort((a, b) => a - b)[R.length >> 1], sum = Array.from(G).sort((a, b) => a - b)[G.length >> 1];
  let low = Infinity;   // the darkest green left within 12 pixels of the made star
  for (let y = 168; y <= 192; ++y)
    for (let x = 168; x <= 192; ++x) {
      const p = y * w + x, near = stars.filter(s => Math.hypot(x - s.x, y - s.y) < s.radius).map(s => s.level);
      low = Math.min(low, G[p] - 0.4 * (Math.min(R[p], ...near) - sky));
    }
  check(name, ok(stars, low - sum), JSON.stringify([stars, low - sum]));
}
const at = s => Math.hypot(s.x - 180, s.y - 180) < 2;
redStars("no red stars among white ones", () => {}, s => !s.length);
redStars("a red star keeps its light", cloud(180, 180, 2, 0.05, 0.05), (s, low) => s.length == 1 && at(s[0]) && low > -1e-4);
redStars("a red star in bright nebula", (R, G, w) => { cloud(180, 180, 25, 1e-3, 0.4)(R, G, w); cloud(180, 180, 2, 0.05, 0.05)(R, G, w); },
         (s, low) => s.length == 1 && at(s[0]) && low > -1e-4);
redStars("a very bright red star, dark over 50 pixels", cloud(180, 180, 7, 0.9, 0.05), (s, low) => s.length == 1 && at(s[0]) && s[0].radius > 16 && low > -1e-4);
redStars("a wide dark patch is no star", cloud(180, 180, 25, 3e-3, 0.1), s => !s.length);
process.exit(failed);
