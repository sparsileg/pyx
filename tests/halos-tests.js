// halos-tests.js — pjsr/halos.js on images made here, whose halos and sky are known:
//   node tests/halos-tests.js
const fs = require("fs"), path = require("path");
const load = f => fs.readFileSync(path.join(__dirname, "../pjsr", f), "utf8");
const H = new Function(["ha-removal.js", "sharpen.js", "halos.js"].map(load).join("\n") +
  "; return { haLevel, hlFind, hlStar, hlRemove, hlRecord, hlIsOut, hlShare, hlSmooth, hlLevel, hlGrain, hlGrainOf, hlGrainLike };")();

const W = 1700, HT = 1300, SKY = 1e-3, NOISE = 1e-5, GRADIENT = 6e-5;
const HALO = { x: 700, y: 640, cx: 704, cy: 637 };
const sky = x => SKY + GRADIENT * x / W;
let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  " + JSON.stringify(detail)));
  if (!ok) failed = 1;
}

// A sky with a gradient, noise and small stars; a bright star with a halo; one without; and a bright star in a
// wide cloud of nebula. speckle: how much the halo varies from place to place, as a part of it.
function image({ halo = 1, speckle = 0, channels = 1 } = {}) {
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const stars = Array.from({ length: 500 }, () => [rnd() * W, rnd() * HT, 2e-4 / (rnd() + 0.01), 1.5]);
  if (halo) stars.push([HALO.x, HALO.y, 0.9, 6]);
  stars.push([1400, 620, 0.9, 5], [300, 1000, 0.6, 4]);
  const data = [];
  for (let c = 0; c < channels; ++c) {
    const a = new Float32Array(W * HT), lumps = Array.from({ length: Math.ceil(W / 6) * Math.ceil(HT / 6) }, gauss);
    for (let y = 0; y < HT; ++y)
      for (let x = 0; x < W; ++x) {
        const d = Math.hypot(x - HALO.cx, y - HALO.cy), n = Math.hypot(x - 300, y - 1000);
        const h = halo * (c + 1) * 1e-3 * Math.exp(-d / 60);
        a[y * W + x] = sky(x) + h * (1 + speckle * lumps[Math.floor(y / 6) * Math.ceil(W / 6) + Math.floor(x / 6)])
          + 2e-4 * Math.exp(-n * n / 2 / 220 ** 2) + NOISE * gauss();
      }
    for (const [x0, y0, v, r] of stars)
      for (let y = Math.max(0, Math.ceil(y0 - 6 * r)); y <= Math.min(HT - 1, y0 + 6 * r); ++y)
        for (let x = Math.max(0, Math.ceil(x0 - 6 * r)); x <= Math.min(W - 1, x0 + 6 * r); ++x)
          a[y * W + x] = Math.min(1, a[y * W + x] + v * Math.exp(-((x - x0) ** 2 + (y - y0) ** 2) / (2 * r * r)));
    data.push(a);
  }
  return { w: W, h: HT, data };
}
const noise = im => im.data.map(a => H.haLevel(a, W).noise);
// The mean and the spread of what a channel has over the sky, in blocks of 10 in a ring around the halo; of the
// lower part, so that stars don't count.
function over(a, from, to) {
  const v = [];
  for (let y = HALO.y - to; y < HALO.y + to; y += 10)
    for (let x = HALO.x - to; x < HALO.x + to; x += 10) {
      const d = Math.hypot(x + 5 - HALO.x, y + 5 - HALO.y);
      if (d < from || d > to) continue;
      let t = 0;
      for (let j = 0; j < 10; ++j) for (let i = 0; i < 10; ++i) t += a[(y + j) * W + x + i] - sky(x + i);
      v.push(t / 100);
    }
  v.sort((p, q) => p - q);
  const at = p => v[Math.floor(v.length * p)];
  return { level: at(0.4), spread: at(0.6) - at(0.1) };
}
const near = (s, x, y) => Math.hypot(s.x - x, s.y - y) < 2;

const im = image({ channels: 3 }), N = noise(im), original = im.data.map(a => a.slice());
const found = H.hlFind(im, N);
check("finds the star with a halo, not the others", found.length == 1 && near(found[0], HALO.x, HALO.y), found);
check("finds nothing without a halo", !H.hlFind(image({ halo: 0 }), [NOISE]).length);
const r = H.hlRemove(im, found, N), m = r.done[0];
// (the cloud beside it pulls it a little)
check("the halo's own centre", m && Math.hypot(m.cx - HALO.cx, m.cy - HALO.cy) < 3, m && [m.cx, m.cy]);
im.data.forEach((a, c) => {
  const before = over(original[c], 90, 150).level, after = over(a, 90, 150).level;
  check(`channel ${c + 1}: the halo is gone`, before > 1e-4 && Math.abs(after) < 0.06 * before, [before, after]);
  check(`channel ${c + 1}: the core is as the sky`, Math.abs(over(a, 0, 40).level) < 1.5e-5, over(a, 0, 40));
});
check("the rest of the image is untouched", [[1400, 620], [20, 20], [300, 1000]].every(([x, y]) =>
  im.data.every((a, c) => a[y * W + x] == original[c][y * W + x])));
check("nothing out of range", im.data.every(a => a.every(v => v >= 0 && v <= 1)));
check("nothing left to find", !H.hlFind(im, N).length, H.hlFind(im, N));

const places = [[1400, 620, "no halo"], [300, 1000, "nebula"], [1690, 1290, "nebula"]];
const im2 = image(), copy = im2.data[0].slice();
const none = H.hlRemove(im2, places.map(([x, y]) => x > 1600 ? { x, y } : H.hlStar(im2, x + 9, y - 9, 30)), noise(im2));
check("a place without a halo that can be measured is left", !none.done.length && none.left.length == 3
  && none.left[0].why.includes("no halo") && none.left[1].why.includes("nebula") && none.left[2].why.includes("nebula")
  && im2.data[0].every((v, p) => v == copy[p]), none.left);

const rough = image({ speckle: 0.2 }), RN = noise(rough), before = { ...rough, data: rough.data.map(a => a.slice()) };
const done = H.hlRemove(rough, H.hlFind(rough, RN), RN).done;
const record = JSON.parse(JSON.stringify(H.hlRecord(rough, done)));
check("the record: one halo, taken out", record.halos.length == 1 && H.hlIsOut(rough, record.halos[0], RN));
check("the record: not when it has been undone", !H.hlIsOut(before, record.halos[0], RN));
const was = over(rough.data[0], 80, 160), corner = rough.data[0].slice(0, 100);
H.hlSmooth(rough, record.halos[0], record.halos, H.hlGrain(1));
const is = over(rough.data[0], 80, 160);
check("the speckles are smoothed, the level kept", is.spread < 0.4 * was.spread && Math.abs(is.level - was.level) < 6e-6, [was, is]);
check("smoothing leaves the rest alone", corner.every((v, p) => v == rough.data[0][p]));

// Two bright stars beside each other on one of the halo's rings are not taken for halo: no dark ring is left.
const beside = image();
for (const t of [0.5, 0.95]) {
  const x0 = Math.round(HALO.cx + 120 * Math.cos(t)), y0 = Math.round(HALO.cy + 120 * Math.sin(t));
  for (let y = y0 - 70; y <= y0 + 70; ++y)
    for (let x = x0 - 70; x <= x0 + 70; ++x) {
      const d = Math.hypot(x - x0, y - y0);
      beside.data[0][y * W + x] = Math.min(1, beside.data[0][y * W + x] + 0.5 * Math.exp(-d * d / 50) + 1.5e-3 * Math.exp(-d / 14));
    }
}
const besideBefore = beside.data[0].slice();
H.hlRemove(beside, [{ x: HALO.x, y: HALO.y }], [NOISE]);
// what was taken out over the halo's own light, in the directions where it is most
const tooMuch = [80, 100, 120, 140, 160].map(r => {
  const v = [];
  for (let t = 0; t < 2 * Math.PI; t += 0.1) {
    const x = Math.round(HALO.cx + r * Math.cos(t)), y = Math.round(HALO.cy + r * Math.sin(t)), i = y * W + x;
    v.push(besideBefore[i] - beside.data[0][i] - 1e-3 * Math.exp(-Math.hypot(x - HALO.cx, y - HALO.cy) / 60));
  }
  return Math.max(...v);
});
check("bright stars on a ring leave no dark ring, nor a dark arc beside them", tooMuch.every(v => v < 4e-5), tooMuch);

// Where halos were: strong near the star, nothing beyond their reach, and in any one channel is enough.
const share = H.hlShare(W, HT, record.halos, RN), at = (x, y) => share[Math.round(y) * W + Math.round(x)], h0 = record.halos[0];
check("the share of a halo's light", at(h0.cx + 60, h0.cy) > 0.95 && at(h0.cx + h0.outer * 0.9, h0.cy) < 0.5 && at(20, 20) === 0,
  [at(h0.cx + 60, h0.cy), at(h0.cx + h0.outer * 0.9, h0.cy)]);

// Soft nebula shapes around a halo are not copied into it as mottling: with them counted as grain, this is 3e-5.
const wavy = image({ speckle: 0.2 }), wavyNoise = noise(wavy);
for (let y = 0; y < HT; ++y) for (let x = 0; x < W; ++x)
  if (Math.hypot(x - HALO.cx, y - HALO.cy) > 250) wavy.data[0][y * W + x] += 4e-5 * Math.sin(x / 7) * Math.sin(y / 7);
const wd = H.hlRemove(wavy, [{ x: HALO.x, y: HALO.y }], wavyNoise).done;
H.hlSmooth(wavy, wd[0], wd, H.hlGrain(1));
const lumps = over(wavy.data[0], 80, 160).spread;
check("no mottling made up from nebula", lumps < 2e-5, lumps);

// A halo that fades slowly is taken out to its end, not stopped where a ring of it is left.
const wide = image({ halo: 0 }), wideNoise = noise(wide);
for (let y = 0; y < HT; ++y) for (let x = 0; x < W; ++x) {
  const d = Math.hypot(x - HALO.x, y - HALO.y);
  wide.data[0][y * W + x] += 3e-4 * Math.exp(-d / 90) + 0.9 * Math.exp(-d * d / 72);
}
H.hlRemove(wide, [{ x: HALO.x, y: HALO.y }], wideNoise);
const rings = [[80, 140], [140, 200], [200, 260], [260, 320], [320, 380]].map(([r, q]) => over(wide.data[0], r, q).level);
check("no ring left of a wide halo", Math.max(...rings) - Math.min(...rings) < 5e-6, rings);

// A star in a corner, with a quarter of its halo in the image.
const corner4 = image({ halo: 0 }), cx = W - 60, cy = HT - 50, cornerNoise = noise(corner4), clean = corner4.data[0].slice();
for (let y = 0; y < HT; ++y) for (let x = 0; x < W; ++x) {
  const d = Math.hypot(x - cx, y - cy);
  corner4.data[0][y * W + x] += 1e-3 * Math.exp(-d / 50) + 0.9 * Math.exp(-d * d / 50);
}
const c4 = H.hlRemove(corner4, [{ x: cx, y: cy }], cornerNoise);
const rest = [[70, 100], [100, 150], [150, 220]].map(([r, q]) => {
  const v = [];
  for (let y = cy - q; y < HT; y += 2) for (let x = cx - q; x < W; x += 2) {
    const d = Math.hypot(x - cx, y - cy);
    if (d >= r && d < q) v.push(corner4.data[0][y * W + x] - clean[y * W + x]);
  }
  return v.sort((p, q) => p - q)[v.length >> 1];
});
check("a star in a corner", c4.done.length == 1 && rest.every(v => Math.abs(v) < 1e-5), [c4.left, rest]);
check("the record: the corner's halo is out", H.hlIsOut(corner4, c4.done[0], cornerNoise));

// Faint circles: a dark disc with a bright ring is evened out, nebula on one side is kept, and so is the rest.
const quiet = H.hlGrain(9), flat = { w: W, h: HT, data: [Float32Array.from({ length: W * HT }, (q, p) => sky(p % W) + NOISE * quiet())] };
const faint = flat.data[0], base = faint.slice(), spot = { x: HALO.x, y: HALO.y, cx: HALO.cx, cy: HALO.cy, core: 40, outer: 280 };
const cloud = (x, y) => 4e-5 * Math.exp(-((x - HALO.cx - 150) ** 2 + (y - HALO.cy) ** 2) / 2 / 45 ** 2);
for (let y = 0; y < HT; ++y) for (let x = 0; x < W; ++x) {
  const d = Math.hypot(x - HALO.cx, y - HALO.cy);
  faint[y * W + x] += cloud(x, y) + (d < 180 ? -2e-5 : d < 280 ? 2e-5 : 0);
}
H.hlLevel(flat, spot);
const change = (x0, y0) => {   // from the sky without circles, in a block of 30 there
  let t = 0;
  for (let y = y0 - 15; y < y0 + 15; ++y) for (let x = x0 - 15; x < x0 + 15; ++x) t += faint[y * W + x] - base[y * W + x];
  return t / 900;
};
const ringsLeft = [[-100, 0], [0, 100], [0, -100], [-230, 0], [0, 230], [0, -230]].map(([x, y]) => change(HALO.cx + x, HALO.cy + y));
check("a faint circle is evened out", ringsLeft.every(v => Math.abs(v) < 8e-6), ringsLeft);
const kept = change(HALO.cx + 120, HALO.cy);
check("nebula on one side of it is kept", kept > 2e-5, kept);
check("evening out leaves the rest alone", [[100, 100], [1400, 1200], [HALO.cx + 330, HALO.cy]].every(([x, y]) =>
  Math.abs(faint[y * W + x] - base[y * W + x] - cloud(x, y)) < 1e-9));

// Grain in clumps, much of it shared by the first two channels: what is made to be like it measures the same.
const S = 400, all = Array.from({ length: S * S }, (q, i) => i), white = H.hlGrain(5);
const field = () => Float32Array.from({ length: S * S }, white);
const soft = a => a.map((v, p) => [0, 1, S, S + 1, 2, 2 * S].reduce((t, q) => t + a[(p + q) % (S * S)], 0) / 6);
const shared = soft(field()), own = [0, 1, 2].map(() => soft(field()));
const like = H.hlGrainOf(own.map((a, c) => a.map((v, p) => 1e-5 * (c + 1) * (v + (c < 2 ? shared[p] : 0)))), S, S, all);
const made = H.hlGrainOf(H.hlGrainLike(like, S, S, H.hlGrain(3)), S, S, all);
check("made grain is as strong at each size", made.every((m, j) => m.sigma.every((q, c) => Math.abs(q / like[j].sigma[c] - 1) < 0.15)),
  made.map((m, j) => m.sigma.map((q, c) => (q / like[j].sigma[c]).toFixed(2))));
check("the channels share as much of it", like[1].shared[1][0] > 0.35 && made.slice(0, 4).every((m, j) =>
  [[1, 0], [2, 0], [2, 1]].every(([c, e]) => Math.abs(m.shared[c][e] - like[j].shared[c][e]) < 0.1)), [like, made].map(g => g.map(m => m.shared)));
const one = H.hlGrainOf(H.hlGrainLike(H.hlGrainOf([shared], S, S, all), 200, 100, H.hlGrain(3)), 200, 100, all.slice(0, 20000));
check("one channel", Math.abs(one[0].sigma[0] / H.hlGrainOf([shared], S, S, all)[0].sigma[0] - 1) < 0.1);
process.exit(failed);
