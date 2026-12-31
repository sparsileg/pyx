// halos.js — take the wide halos of very bright stars out of a linear image, and smooth the speckles they
// leave once the noise and the stars are out: for process/halo-removal.js and process/star-removal.js.
// Plain JavaScript on arrays, so the tests run it without PixInsight (after ha-removal.js and
// sharpen.js, whose haLevel and shMean it uses).
//
// An image here is { w, h, data }, data being one Float32Array a channel (linear values). Lengths are in pixels.
//
// A halo is taken to be smooth and nearly round: at each distance from its centre, a level, and a first and
// second harmonic around the circle. It is measured on what is dark in each part of a ring, so that the
// stars in it don't count, over a plane fitted to the sky just outside it.

var HL_CANDIDATES = 60;       // the brightest stars looked at
var HL_BIN = 4, HL_APART = 80;   // they are looked for in blocks of this size, and this far apart
var HL_NEAR = 125, HL_MIDDLE = 200, HL_FAR = 520;   // a halo is judged by its light at these distances
var HL_SEEN = 2;              // it must be this many times the noise at the first,
var HL_STEEP = 1.8;           // fall by this factor to the second, as nebula doesn't,
var HL_FALL = 1.4;            // (by this at least at a place that was given)
var HL_UNEVEN = 0.5;          // and differ less than this around the circle, as a part of itself
var HL_STEP = 1.09;           // from one ring to the next
var HL_RING0 = 10;            // the first ring's radius
var HL_SIZES = [280, 360, 460, 600];   // how far out a halo may reach
var HL_GONE = 0.2;            // it ends where it is under this many times the noise
var HL_FADE = 0.15;           // and is brought down to nothing over this last part of its reach
var HL_PART = 4;              // the sectors of a ring that must be in the image: a quarter, for a star in a corner
var HL_SKY = 1.28;            // the sky is measured from its end to this many times as far
var HL_BLOCK = 24;            // in blocks of this size
var HL_SECTORS = 16;
var HL_ONE_SIDED = 0.45;      // the middle of the sky measured is this far off, as a part of its reach
var HL_LOW = 0.42;            // the part of a sector's pixels taken to be free of stars
var HL_DARK = 0.35;           // the part of a ring's sectors sure to be free of bright stars
var HL_BEND = 0.02;           // a halo's shape grows less round by at most this from one ring to the next
var HL_CORE = [30, 120];      // the smallest and largest star core
var HL_CORE_LIGHT = 60;       // the core ends where the light is less than this many times the noise,
var HL_CORE_UNEVEN = 12;      // and differs less than this many times it around the circle
var HL_CENTRE = 5;            // a halo this many times the noise has a centre of its own; else the star's
var HL_SHIFT = 20;            // which is at most this far from the star
var HL_EDGE = 12;             // the soft edge of the filled core
var HL_POOR = 0.3;            // what is left may differ this much around the circle, as a part of the halo
var HL_SPECKLE = 0.15;        // the speckles in a halo are at most this, as a part of its level

function hlQuantile(values, part) {
   var a = Float64Array.from(values).sort();
   return a[Math.min(a.length - 1, Math.floor(a.length * part))];
}

// Random numbers with a normal distribution, the same on every run.
function hlGrain(seed) {
   var s = seed || 1;
   function next() { s = (s * 16807) % 2147483647; return s / 2147483647; }
   return function () { return Math.sqrt(-2 * Math.log(next())) * Math.cos(2 * Math.PI * next()); };
}

// Solve the normal equations A (n rows of n + 1), in place.
function hlSolve(A) {
   var n = A.length;
   for (var i = 0; i < n; ++i)
      for (var j = 0; j < n; ++j)
         if (j != i) {
            var f = A[j][i] / A[i][i];
            for (var k = i; k <= n; ++k) A[j][k] -= f * A[i][k];
         }
   return A.map(function (r, i) { return r[n] / r[i]; });
}

// Weighted least squares: values as a combination of the functions in rows.
function hlFit(rows, values, weights, damp) {
   var n = rows[0].length, A = [];
   for (var r = 0; r < n; ++r) A.push(new Float64Array(n + 1));
   rows.forEach(function (b, i) {
      if (!weights[i]) return;
      for (var r = 0; r < n; ++r) {
         for (var c = 0; c < n; ++c) A[r][c] += weights[i] * b[r] * b[c];
         A[r][n] += weights[i] * b[r] * values[i];
      }
   });
   for (r = 0; r < n; ++r) A[r][r] = A[r][r] * (1 + (r ? damp : 0)) + 1e-12;
   return hlSolve(A);
}

function hlDot(a, b) {
   for (var s = 0, i = 0; i < a.length; ++i) s += a[i] * b[i];
   return s;
}

// The level of each sector of a thin ring, those with too few pixels in the image left out.
function hlRing(a, w, h, x, y, radius, least) {
   var out = [];
   for (var k = 0; k < HL_SECTORS; ++k) {
      var v = [];
      for (var i = 0; i < 40; ++i)
         for (var d = -2; d <= 2; d += 2) {
            var t = (k + i / 40) / HL_SECTORS * 2 * Math.PI;
            var X = Math.round(x + (radius + d) * Math.cos(t)), Y = Math.round(y + (radius + d) * Math.sin(t));
            if (X >= 0 && Y >= 0 && X < w && Y < h) v.push(a[Y * w + X]);
         }
      if (v.length > 60) out.push(hlQuantile(v, 0.4));
   }
   if (out.length < (least || HL_SECTORS / 2)) return null;
   return { level: hlQuantile(out, 0.5), spread: hlQuantile(out, 0.75) - hlQuantile(out, 0.25) };
}

// A star near a place: the centre of the bright patch there. L: the channels' mean, if it is at hand.
function hlStar(image, x, y, near, L) {
   L = L || shMean(image);
   var w = image.w, h = image.h, top = -1, some = [];
   for (var j = Math.max(0, Math.round(y - near)); j <= Math.min(h - 1, y + near); ++j)
      for (var i = Math.max(0, Math.round(x - near)); i <= Math.min(w - 1, x + near); ++i)
         if (top < 0 || L[j * w + i] > L[top]) top = j * w + i;
   for (var k = 0; k < L.length; k += 997) some.push(L[k]);
   var x0 = top % w, y0 = Math.floor(top / w), sky = hlQuantile(some, 0.5);
   var limit = sky + (L[top] - sky) / 2, seen = {}, todo = [top], n = 0, sx = 0, sy = 0;
   seen[top] = true;
   while (todo.length) {
      var p = todo.pop(), px = p % w, py = Math.floor(p / w);
      ++n; sx += px; sy += py;
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
         var X = px + d[0], Y = py + d[1], q = Y * w + X;
         if (X < 0 || Y < 0 || X >= w || Y >= h || Math.hypot(X - x0, Y - y0) > 60 || seen[q] || L[q] < limit) return;
         seen[q] = true;
         todo.push(q);
      });
   }
   return { x: sx / n, y: sy / n };
}

// The brightest stars, brightest first.
function hlBright(image, L) {
   var w = Math.floor(image.w / HL_BIN), h = Math.floor(image.h / HL_BIN), g = new Float32Array(w * h), out = [];
   for (var y = 0; y < h * HL_BIN; ++y)
      for (var x = 0; x < w * HL_BIN; ++x)
         g[Math.floor(y / HL_BIN) * w + Math.floor(x / HL_BIN)] += L[y * image.w + x] / (HL_BIN * HL_BIN);
   var sky = haLevel(g, w), order = [];
   for (var p = 0; p < g.length; ++p) if (g[p] > sky.median + 50 * sky.noise) order.push(p);
   order.sort(function (a, b) { return g[b] - g[a]; });
   for (var i = 0; i < order.length && out.length < HL_CANDIDATES; ++i) {
      x = order[i] % w * HL_BIN; y = Math.floor(order[i] / w) * HL_BIN;
      if (!out.some(function (s) { return Math.hypot(s.x - x, s.y - y) < HL_APART; })) out.push({ x: x, y: y });
   }
   return out;
}

// The stars with a halo that stands out from the sky around, the strongest first: [{ x, y, seen }],
// seen being its light in times the noise.
function hlFind(image, noise) {
   var L = shMean(image), out = [];
   hlBright(image, L).forEach(function (b) {
      var s = hlStar(image, b.x, b.y, 2 * HL_BIN, L);
      s.seen = 0;
      image.data.forEach(function (a, c) {
         var r = [HL_NEAR, HL_MIDDLE, HL_FAR].map(function (d) { return hlRing(a, image.w, image.h, s.x, s.y, d); });
         if (!r[0] || !r[1] || !r[2]) return;
         var near = r[0].level - r[2].level, middle = r[1].level - r[2].level;
         if (near > HL_SEEN * noise[c] && near > HL_STEEP * middle && r[0].spread < HL_UNEVEN * near)
            s.seen = Math.max(s.seen, near / noise[c]);
      });
      if (s.seen && !out.some(function (o) { return Math.hypot(o.x - s.x, o.y - s.y) < HL_NEAR; })) out.push(s);
   });
   return out.sort(function (a, b) { return b.seen - a.seen; });
}

// Where a star's halo is and how large: { x, y, cx, cy, core, outer }, the star's place, the halo's
// centre, and the radii of the core and of the halo; or { x, y, why } when it can't be measured.
function hlMeasure(image, star, noise) {
   var w = image.w, h = image.h, best = null, sky = [], m = { x: star.x, y: star.y, cx: star.x, cy: star.y };
   function ring(c, r, x, y) { return hlRing(image.data[c], w, h, x === undefined ? m.x : x, y === undefined ? m.y : y, r, HL_PART); }
   for (var c = 0; c < image.data.length; ++c) {
      var near = ring(c, HL_NEAR), far = ring(c, HL_FAR);
      if (!near || !far) return { x: m.x, y: m.y, why: "it is too close to the edge" };
      var seen = (near.level - far.level) / noise[c];
      sky.push(far.level);
      if (!best || seen > best.seen) best = { c: c, seen: seen, middle: (ring(c, HL_MIDDLE).level - far.level) / noise[c] };
   }
   if (best.seen < 0.5) return { x: m.x, y: m.y, why: "there is no halo to measure" };
   if (best.seen < HL_FALL * best.middle) return { x: m.x, y: m.y, why: "the light around it falls off too slowly to be its halo: nebula" };

   // Its own centre: where opposite sides are as bright as each other.
   if (best.seen >= HL_CENTRE) {
      var a = image.data[best.c], x = m.x, y = m.y, move = Infinity;
      for (var it = 0; it < 50 && move > 0.1; ++it) {
         var gx = 0, gy = 0, n = 0;
         for (var r = 90; r < 200; r += 6)
            for (var k = 0; k < 8; ++k) {
               var v = [];
               for (var i = 0; i < 60; ++i) {
                  var t = (k + i / 60 - 0.5) * Math.PI / 4, X = Math.round(x + r * Math.cos(t)), Y = Math.round(y + r * Math.sin(t));
                  if (X >= 0 && Y >= 0 && X < w && Y < h) v.push(a[Y * w + X]);
               }
               if (v.length < 60) { it = 99; break; }   // over the edge
               var level = hlQuantile(v, 0.4);
               gx += level * Math.cos(k * Math.PI / 4); gy += level * Math.sin(k * Math.PI / 4);
               ++n;
            }
         var inside = ring(best.c, 90, x, y), outside = ring(best.c, 200, x, y);
         if (it > 90 || !inside || !outside || !(inside.level > outside.level)) { x = NaN; break; }
         var f = 0.6 * (gx * 2 / n) * 110 / (inside.level - outside.level), g = 0.6 * (gy * 2 / n) * 110 / (inside.level - outside.level);
         x += f; y += g; move = Math.hypot(f, g);
      }
      if (Math.hypot(x - m.x, y - m.y) <= HL_SHIFT) { m.cx = x; m.cy = y; }   // not when it is NaN
   }

   m.outer = HL_SIZES[HL_SIZES.length - 1];
   for (var s = 0; s < HL_SIZES.length; ++s) {
      var ends = image.data.every(function (_, c) {
         var in_ = ring(c, HL_SIZES[s], m.cx, m.cy), out_ = ring(c, HL_SIZES[s] * HL_SKY, m.cx, m.cy);
         return !in_ || !out_ || in_.level - out_.level < HL_GONE * noise[c];
      });
      if (ends) { m.outer = HL_SIZES[s]; break; }
   }
   for (m.core = HL_CORE[0]; m.core < HL_CORE[1]; m.core += 2)
      if (image.data.every(function (_, c) {
         var in_ = ring(c, m.core);
         return in_.level - sky[c] < HL_CORE_LIGHT * noise[c] && in_.spread < HL_CORE_UNEVEN * noise[c];
      })) break;
   return m;
}

function hlRings(outer) { return Math.floor(Math.log(outer / HL_RING0) / Math.log(HL_STEP)) + 2; }

// The circle's level and harmonics in the direction (dx, dy) of length d.
function hlHarmonics(dx, dy, d) {
   var c = d ? dx / d : 1, s = d ? dy / d : 0;
   return [1, c, s, c * c - s * s, 2 * c * s];
}

// Fit the values of a ring's sectors, leaving out those that other light stands on: { fit, e: what is left, use }.
// It starts from the darker sectors, and counts a sector less the brighter it is: bright stars on the ring would
// otherwise pull the fit up for good.
function hlFitRing(rows, values, damp) {
   var fit, e, dark = hlQuantile(values, HL_DARK);
   var s = 1.48 * hlQuantile(values.map(function (v) { return Math.abs(v - dark); }), HL_DARK) + 1e-9;
   var use = values.map(function (v) { v = Math.abs(v - dark) / s; return v > 2.5 ? 0.125 / (v * v) : 1; });
   for (var it = 0; it < 12; ++it) {
      fit = hlFit(rows, values, use, damp);
      e = values.map(function (v, k) { return v - hlDot(fit, rows[k]); });
      s = 1.48 * hlQuantile(e.map(Math.abs), 0.5) + 1e-9;
      use = e.map(function (v) { v = Math.abs(v) / s; return v > 2 ? 0.2 / (v * v) : 1 / (1 + v * v / 4); });
   }
   return { fit: fit, e: e };
}

// A plane through the levels of the sky around a halo, leaving out stars and nebula. rows: [1, x, y], as parts of
// the sky's reach.
function hlPlane(rows, values) {
   // Sky on one side only, as for a star in a corner, says too little of its slope to go by at the star.
   var mx = 0, my = 0;
   rows.forEach(function (b) { mx += b[1] / rows.length; my += b[2] / rows.length; });
   if (Math.hypot(mx, my) > HL_ONE_SIDED) return [hlQuantile(values, 0.5), 0, 0];
   var weights = rows.map(function () { return 1; }), sky;
   for (var it = 0; it < 15; ++it) {
      sky = hlFit(rows, values, weights, 0);
      var e = rows.map(function (b, i) { return values[i] - hlDot(sky, b); });
      var s = 1.48 * hlQuantile(e.map(Math.abs), 0.5) + 1e-12;
      weights = e.map(function (v) { return Math.abs(v / s) > 1.5 ? 0 : 1 / (1 + v * v / s / s); });
   }
   return sky;
}

// Fit a halo's light in one channel: { rings, sky, left }: for each ring its level and harmonics; the plane
// of the sky; and how uneven it leaves the rings, as a part of the halo.
function hlFitChannel(a, w, h, m, noise) {
   var R = m.outer, far = R * HL_SKY, B = HL_BLOCK, rows = [], values = [];
   for (var y = Math.max(0, Math.round(m.cy - far)); y < Math.min(h, m.cy + far) - B; y += B)
      for (var x = Math.max(0, Math.round(m.cx - far)); x < Math.min(w, m.cx + far) - B; x += B) {
         var d = Math.hypot(x + B / 2 - m.cx, y + B / 2 - m.cy);
         if (d < R || d > far) continue;
         var v = new Float64Array(B * B);
         for (var j = 0; j < B; ++j) for (var i = 0; i < B; ++i) v[j * B + i] = a[(y + j) * w + x + i];
         rows.push([1, (x + B / 2 - m.cx) / far, (y + B / 2 - m.cy) / far]);
         values.push(hlQuantile(v, 0.4));
      }
   if (rows.length < 30) return null;
   var sky = hlPlane(rows, values);

   var count = hlRings(R), step = Math.log(HL_STEP), bins = [];
   for (i = 0; i < count * HL_SECTORS; ++i) bins.push([]);
   var reach = R * HL_STEP;
   for (y = Math.max(0, Math.round(m.cy - reach)); y <= Math.min(h - 1, m.cy + reach); ++y)
      for (x = Math.max(0, Math.round(m.cx - reach)); x <= Math.min(w - 1, m.cx + reach); ++x) {
         var dx = x - m.cx, dy = y - m.cy;
         i = Math.round(Math.log(Math.hypot(dx, dy) / HL_RING0) / step);
         if (i < 0 || i >= count) continue;
         var k = Math.floor((Math.atan2(dy, dx) / (2 * Math.PI) + 1) * HL_SECTORS + 0.5) % HL_SECTORS;
         bins[i * HL_SECTORS + k].push(a[y * w + x] - sky[0] - sky[1] * dx / far - sky[2] * dy / far);
      }
   var circle = [];
   for (k = 0; k < HL_SECTORS; ++k) circle.push(hlHarmonics(Math.cos(2 * Math.PI * k / HL_SECTORS), Math.sin(2 * Math.PI * k / HL_SECTORS), 1));
   var raw = [], left = [], shape = null;
   for (i = 0; i < count; ++i) {
      var sectors = [], from = [];
      for (k = 0; k < HL_SECTORS; ++k) {
         var bin = bins[i * HL_SECTORS + k];
         if (!bin.length) continue;
         sectors.push(hlQuantile(bin, HL_LOW)); from.push(circle[k]);
      }
      if (sectors.length < HL_PART) { raw.push(null); continue; }
      // With less than half of the ring in the image, it is taken to be round.
      var half = sectors.length >= HL_SECTORS / 2;
      var free = hlFitRing(half ? from : from.map(function () { return [1]; }), sectors, 0.15);
      var fit = half ? free.fit : [free.fit[0], 0, 0, 0, 0];
      // The shape of the ring, as parts of its level, follows that of the one inside it: where the halo is faint,
      // stars beside it would bend it towards them. Then its level again, with that shape.
      var bent = fit.map(function (v, k) {
         v = k ? v / Math.max(1e-7, Math.abs(fit[0])) : 1;
         var most = k && shape ? Math.abs(shape[k]) + HL_BEND : 0.5;
         return k ? Math.max(-most, Math.min(most, v)) : 1;
      });
      if (shape && bent.some(function (v, k) { return k && Math.abs(v - fit[k] / Math.max(1e-7, Math.abs(fit[0]))) > 1e-9; })) {
         var level = hlFitRing(from.map(function (b) { return [hlDot(bent, b)]; }), sectors, 0).fit[0];
         fit = bent.map(function (v) { return v * level; });
      }
      shape = bent;
      raw.push(fit);
      var radius = HL_RING0 * Math.pow(HL_STEP, i);
      if (radius > m.core + HL_EDGE && radius < R / 2)
         left.push((hlQuantile(free.e, 0.75) - hlQuantile(free.e, 0.25)) / Math.max(free.fit[0], 2 * noise));
   }

   // Smooth from ring to ring, never brighter farther out, and down to nothing at the end.
   var rings = [];
   for (i = 0; i < count; ++i) {
      var sum = [0, 0, 0, 0, 0], n = 0;
      for (j = -3; j <= 3; ++j) {
         var q = raw[i + j];
         if (!q) continue;
         var g = Math.exp(-j * j / 3);
         n += g;
         sum[0] += g * Math.log(Math.max(5e-8, q[0]));
         for (k = 1; k < 5; ++k) sum[k] += g * q[k] / Math.max(1e-7, Math.abs(q[0]));
      }
      if (!n) { rings.push(null); continue; }
      var t = Math.max(0, Math.min(1, (R - HL_RING0 * Math.pow(HL_STEP, i)) / (HL_FADE * R)));
      var level = Math.exp(sum[0] / n) * t * t * (3 - 2 * t);
      rings.push([level].concat(sum.slice(1).map(function (v) { return Math.max(-0.5, Math.min(0.5, v / n)) * level; })));
   }
   for (i = count - 1; i >= 0; --i)   // a ring outside the image is as the next one
      if (!rings[i]) rings[i] = (rings[i + 1] || [0, 0, 0, 0, 0]).slice();
   // From the inside out: a ring brighter than the one inside it has other light in it, and is lowered.
   for (i = 1; i < count; ++i) {
      var part = rings[i][0] > rings[i - 1][0] ? rings[i - 1][0] / rings[i][0] : 1;
      if (part < 1) rings[i] = rings[i].map(function (v) { return v * part; });
   }
   return { rings: rings, sky: sky[0], left: left.length ? hlQuantile(left, 0.5) : Infinity };
}

// A halo's light at (dx, dy) from its centre.
function hlLight(rings, outer, dx, dy) {
   var d = Math.hypot(dx, dy);
   if (d >= outer) return 0;
   var u = Math.log(Math.max(d, HL_RING0) / HL_RING0) / Math.log(HL_STEP);
   var i = Math.min(rings.length - 2, Math.floor(u)), f = Math.min(1, u - i), H = hlHarmonics(dx, dy, d);
   return Math.max(0, hlDot(H, rings[i]) * (1 - f) + hlDot(H, rings[i + 1]) * f);
}

// Add a halo's light to a channel, sign times.
function hlAdd(a, w, h, m, rings, sign) {
   for (var y = Math.max(0, Math.round(m.cy - m.outer)); y < Math.min(h, m.cy + m.outer); ++y)
      for (var x = Math.max(0, Math.round(m.cx - m.outer)); x < Math.min(w, m.cx + m.outer); ++x)
         a[y * w + x] += sign * hlLight(rings, m.outer, x - m.cx, y - m.cy);
}

// Fill a star's core from the ring just outside it, with grain like the sky's.
function hlFill(a, w, h, m, noise, grain) {
   var C = m.core, N = 24, places = [];
   for (var k = 0; k < N; ++k) {
      var v = [], t = 2 * Math.PI * k / N;
      for (var r = C + 4; r < C + 45; ++r)
         for (var i = 0; i < 10; ++i) {
            var s = t + (i / 10 - 0.5) * 4 * Math.PI / N, X = Math.round(m.x + r * Math.cos(s)), Y = Math.round(m.y + r * Math.sin(s));
            if (X >= 0 && Y >= 0 && X < w && Y < h) v.push(a[Y * w + X]);
         }
      if (v.length > 100) places.push({ x: (C + 20) * Math.cos(t), y: (C + 20) * Math.sin(t), level: hlQuantile(v, 0.45) });
   }
   var end = C + HL_EDGE;
   for (var y = Math.max(0, Math.round(m.y - end)); y <= Math.min(h - 1, m.y + end); ++y)
      for (var x = Math.max(0, Math.round(m.x - end)); x <= Math.min(w - 1, m.x + end); ++x) {
         var dx = x - m.x, dy = y - m.y, d = Math.hypot(dx, dy), sum = 0, n = 0;
         if (d > end) continue;
         places.forEach(function (p) {
            var e = 1 / ((dx - p.x) * (dx - p.x) + (dy - p.y) * (dy - p.y));
            sum += e * p.level; n += e;
         });
         var part = Math.min(1, (end - d) / HL_EDGE), p = y * w + x;
         a[p] = Math.max(0, a[p] * (1 - part) + (sum / n + noise * grain()) * part);
      }
}

// Take the halos of the stars out of the image, changing its data. stars: [{ x, y }], their places as hlFind
// gives them. Returns { done, left }: done has what hlMeasure gives for each with the rings of each channel, and
// before, after and sky, the levels in each channel at the distance `at`; left has { x, y, why }.
function hlRemove(image, stars, noise) {
   var w = image.w, h = image.h, left = [], halos = [];
   stars.forEach(function (s) {
      var m = hlMeasure(image, s, noise);
      if (m.why) left.push(m); else halos.push(m);
   });
   // Each is fitted three times with the others taken out, so that neighbours don't disturb each other.
   // One that doesn't fit is given up, and the others are fitted again without it.
   var fits, poor;
   do {
      poor = null;
      fits = image.data.map(function (original, c) {
         var a = original.slice(), found = halos.map(function () { return null; });
         for (var pass = 0; pass < 3; ++pass)
            halos.forEach(function (m, k) {
               if (found[k]) hlAdd(a, w, h, m, found[k].rings, 1);
               found[k] = hlFitChannel(a, w, h, m, noise[c]);
               if (found[k]) hlAdd(a, w, h, m, found[k].rings, -1);
            });
         return { data: a, found: found };
      });
      halos.forEach(function (m, k) {
         var worst = Math.max.apply(null, fits.map(function (f) { return f.found[k] ? f.found[k].left : Infinity; }));
         if (worst > HL_POOR && (!poor || worst > poor.worst)) poor = { k: k, worst: worst };
      });
      if (poor) {
         var m = halos.splice(poor.k, 1)[0];
         left.push({ x: m.x, y: m.y, why: "its light is too uneven to tell from what is around it" });
      }
   } while (poor);

   var grain = hlGrain(1);
   halos.forEach(function (m, k) {
      m.at = Math.max(100, m.core + 20);
      m.rings = fits.map(function (f) { return f.found[k].rings; });
      m.sky = fits.map(function (f) { return f.found[k].sky; });
      m.left = fits.map(function (f) { return f.found[k].left; });
      m.before = image.data.map(function (a) { return hlRing(a, w, h, m.cx, m.cy, m.at, HL_PART).level; });
   });
   image.data = fits.map(function (f, c) {
      halos.forEach(function (m) { hlFill(f.data, w, h, m, noise[c], grain); });
      return f.data;
   });
   halos.forEach(function (m) { m.after = image.data.map(function (a) { return hlRing(a, w, h, m.cx, m.cy, m.at, HL_PART).level; }); });
   return { done: halos, left: left };
}

// Level what is left of a halo's circle in the image without its stars, changing its data: the subtraction is right
// to a few percent of the sky, and sharpening and noise reduction make what is left stand out more. Each ring's
// sectors are compared with a plane fitted to the sky outside the halo, and only what most of them share, all
// brighter or all darker, is taken out, the same all around: nebula on one side stays as it is.
var HL_LEVEL_RING = 20;       // the rings' width
var HL_LEVEL_SHARE = 0.3;     // this part of the sectors may differ less from the sky than what is taken out, or not at all
var HL_LEVEL_MOST = 0.1;      // no more than this is changed, as a part of the sky
var HL_LEVEL_END = 1.15;      // it goes this far, in the halo's reach
function hlLevel(image, m) {
   var w = image.w, h = image.h, R = m.outer * HL_LEVEL_END, far = R * HL_SKY, count = Math.ceil(R / HL_LEVEL_RING), B = HL_LEVEL_RING;
   return image.data.map(function (a) {
      // The medians of small blocks: rings are made of them.
      var rows = [], values = [], bins = [];
      for (var i = 0; i < count * HL_SECTORS; ++i) bins.push([]);
      var blocks = [], b = 10;
      for (var y = Math.max(0, Math.round(m.cy - far)); y <= Math.min(h, m.cy + far) - b; y += b)
         for (var x = Math.max(0, Math.round(m.cx - far)); x <= Math.min(w, m.cx + far) - b; x += b) {
            var dx = x + b / 2 - m.cx, dy = y + b / 2 - m.cy, d = Math.hypot(dx, dy);
            if (d > far) continue;
            var v = new Float64Array(b * b);
            for (var j = 0; j < b; ++j) for (i = 0; i < b; ++i) v[j * b + i] = a[(y + j) * w + x + i];
            var q = { dx: dx, dy: dy, d: d, level: hlQuantile(v, 0.5) };
            if (d < R) blocks.push(q);
            else { rows.push([1, dx / far, dy / far]); values.push(q.level); }
         }
      if (rows.length < 100) return 0;
      var sky = hlPlane(rows, values);
      blocks.forEach(function (q) {
         var k = Math.floor((Math.atan2(q.dy, q.dx) / (2 * Math.PI) + 1) * HL_SECTORS + 0.5) % HL_SECTORS;
         bins[Math.min(count - 1, Math.floor(q.d / B)) * HL_SECTORS + k].push(q.level - sky[0] - sky[1] * q.dx / far - sky[2] * q.dy / far);
      });
      var off = [];
      for (i = 0; i < count; ++i) {
         // the ring and its neighbours, for the innermost have few blocks
         var sectors = [];
         for (var k = 0; k < HL_SECTORS; ++k) {
            var all = [];
            for (j = Math.max(0, i - 1); j <= Math.min(count - 1, i + 1); ++j) all = all.concat(bins[j * HL_SECTORS + k]);
            if (all.length) sectors.push(hlQuantile(all, 0.5));
         }
         if (sectors.length < HL_PART) { off.push(0); continue; }
         var low = hlQuantile(sectors, HL_LEVEL_SHARE), high = hlQuantile(sectors, 1 - HL_LEVEL_SHARE), most = HL_LEVEL_MOST * Math.abs(sky[0]);
         off.push(low > 0 ? Math.min(low, most) : high < 0 ? Math.max(high, -most) : 0);
      }
      off = off.map(function (v, i) {
         return (off[Math.max(0, i - 1)] + 2 * v + (i + 1 < count ? off[i + 1] : 0)) / 4;
      });
      var end = m.outer;
      for (y = Math.max(0, Math.round(m.cy - R)); y < Math.min(h, m.cy + R); ++y)
         for (x = Math.max(0, Math.round(m.cx - R)); x < Math.min(w, m.cx + R); ++x) {
            d = Math.hypot(x - m.cx, y - m.cy);
            if (d >= R) continue;
            var u = Math.max(0, Math.min(count - 1.001, d / B - 0.5)), n = Math.floor(u), f = u - n;
            var fade = d < end ? 1 : (R - d) / (R - end);
            a[y * w + x] = Math.max(0, a[y * w + x] - fade * (off[n] * (1 - f) + off[n + 1] * f));
         }
      return off.reduce(function (t, v) { return Math.abs(v) > Math.abs(t) ? v : t; }, 0);
   });
}

// What hlSmooth needs of the halos taken out, to be kept with the image.
function hlRecord(image, done) {
   function short(v) { return Number(v.toPrecision(4)); }
   return { w: image.w, h: image.h, halos: done.map(function (m) {
      return { x: short(m.x), y: short(m.y), cx: short(m.cx), cy: short(m.cy), core: m.core, outer: m.outer,
               rings: m.rings.map(function (c) { return c.map(function (r) { return r.map(short); }); }) };
   }) };
}

// Whether a halo's star is still out of the image: not when its removal has been undone.
function hlIsOut(image, m, noise) {
   return image.data.every(function (a, c) {
      var v = [], ring = hlRing(a, image.w, image.h, m.x, m.y, m.core + 20, HL_PART);
      for (var y = Math.round(m.y) - 4; y <= m.y + 4; ++y)
         for (var x = Math.round(m.x) - 4; x <= m.x + 4; ++x)
            if (x >= 0 && y >= 0 && x < image.w && y < image.h) v.push(a[y * image.w + x]);
      return !ring || !v.length || Math.abs(hlQuantile(v, 0.5) - ring.level) < 20 * noise[c] + 0.2 * ring.level;
   });
}

// Where the light of the halos taken out was, and how strongly: for each pixel, from 0 to 1, near 1 where that
// light was well above the noise in any channel. There the image has speckles, and no fine detail to be had.
function hlShare(w, h, halos, noise) {
   var out = new Float32Array(w * h);
   halos.forEach(function (m) {
      for (var y = Math.max(0, Math.round(m.cy - m.outer)); y < Math.min(h, m.cy + m.outer); ++y)
         for (var x = Math.max(0, Math.round(m.cx - m.outer)); x < Math.min(w, m.cx + m.outer); ++x) {
            for (var q = 0, c = 0; c < noise.length; ++c)
               q = Math.max(q, hlLight(m.rings[c], m.outer, x - m.cx, y - m.cy) / noise[c]);
            var p = y * w + x;
            out[p] = Math.max(out[p], q * q / (q * q + 1));
         }
   });
   return out;
}

// Split an image into what it has at sizes of about 1, 2, 4, 8 and 16 pixels (starlet wavelets), calling
// each(size's number, values) for each. The values are used again for the next one.
var HL_LAYERS = 5;
function hlLayers(a, w, h, each) {
   var c = Float32Array.from(a), t = new Float32Array(w * h), next = new Float32Array(w * h), diff = new Float32Array(w * h);
   function pass(from, to, n, lines, step, line, s) {   // along n values, step apart, of each line
      function at(i) { i = Math.abs(i) % (2 * n - 2); return i < n ? i : 2 * n - 2 - i; }
      for (var i = 0; i < n; ++i) {
         var l2 = at(i - 2 * s) * step, l1 = at(i - s) * step, m = i * step, r1 = at(i + s) * step, r2 = at(i + 2 * s) * step;
         for (var k = 0, o = 0; k < lines; ++k, o += line)
            to[m + o] = 0.375 * from[m + o] + 0.25 * (from[l1 + o] + from[r1 + o]) + 0.0625 * (from[l2 + o] + from[r2 + o]);
      }
   }
   for (var j = 0; j < HL_LAYERS; ++j) {
      pass(c, t, h, w, w, 1, 1 << j);
      pass(t, next, w, h, 1, w, 1 << j);
      for (var i = 0; i < c.length; ++i) diff[i] = c[i] - next[i];
      each(j, diff);
      var free = c; c = next; next = free;
   }
}

// The grain in the places where, of an image's channels: for each size, how strong it is in each channel and how
// much of it each two channels share. By medians, and without the strongest places, so that what is left of
// stars and the edges of nebula hardly count.
function hlGrainOf(channels, w, h, where) {
   var N = channels.length, sizes = [];
   for (var j = 0; j < HL_LAYERS; ++j) sizes.push({ values: [], sigma: [], shared: [] });
   channels.forEach(function (a) {
      hlLayers(a, w, h, function (j, d) {
         var v = new Float32Array(where.length);
         for (var i = 0; i < v.length; ++i) v[i] = d[where[i]];
         sizes[j].values.push(v);
         sizes[j].sigma.push(1.4826 * hlQuantile(v.map(Math.abs), 0.5));
      });
   });
   sizes.forEach(function (s) {
      for (var c = 0; c < N; ++c) s.shared.push(new Array(N).fill(0));
      for (var i = 0; i < where.length; ++i) {
         var ok = true;
         for (c = 0; c < N; ++c) if (Math.abs(s.values[c][i]) > 3 * s.sigma[c]) ok = false;
         if (ok) for (c = 0; c < N; ++c) for (var e = 0; e <= c; ++e) s.shared[c][e] += s.values[c][i] * s.values[e][i];
      }
      var own = s.shared.map(function (r, c) { return Math.sqrt(r[c]) || 1; });
      for (c = 0; c < N; ++c) for (e = 0; e <= c; ++e) s.shared[c][e] /= own[c] * own[e];
      delete s.values;
   });
   return sizes;
}

// Made-up grain, w x h, one array a channel, that measures the same as like (from hlGrainOf). It is
// noise split by size, each size made as strong as it should be, and mixed between the channels.
function hlGrainLike(like, w, h, grain) {
   var N = like[0].sigma.length;
   // For each size, how much of each noise goes into each channel, so that they share what they should.
   var mix = like.map(function (s) {
      var M = [];
      for (var c = 0; c < N; ++c) {
         M.push(new Array(N).fill(0));
         for (var e = 0; e <= c; ++e) {
            var sum = c == e ? 1 : s.shared[c][e];
            for (var k = 0; k < e; ++k) sum -= M[c][k] * M[e][k];
            M[c][e] = c == e ? Math.sqrt(Math.max(1e-4, sum)) : sum / M[e][e];
         }
      }
      return M;
   });
   function make(w, h, gains) {
      var out = like[0].sigma.map(function () { return new Float32Array(w * h); });
      for (var e = 0; e < N; ++e)
         hlLayers(Float32Array.from({ length: w * h }, grain), w, h, function (j, d) {
            for (var c = e; c < N; ++c) {
               var g = gains[j][c] * mix[j][c][e], a = out[c];
               for (var i = 0; i < a.length; ++i) a[i] += g * d[i];
            }
         });
      return out;
   }
   // Neighbouring sizes overlap, so the strengths that give the right measure are found by trying.
   var T = 300, all = Array.from({ length: T * T }, function (q, i) { return i; }), gains = like.map(function (s) { return s.sigma.slice(); });
   for (var turn = 0; turn < 8; ++turn)
      hlGrainOf(make(T, T, gains), T, T, all).forEach(function (s, j) {
         s.sigma.forEach(function (q, c) { gains[j][c] *= q > 0 ? Math.max(0.3, Math.min(3, like[j].sigma[c] / q)) : 0; });
      });
   return make(w, h, gains);
}

// The grain of the image around the halo m, but not where another of the halos was. Grain gets weaker from size to
// size; what doesn't, at the large ones, is the nebula's own shapes, and made-up ones would show as mottling.
var HL_GRAIN_FALL = 0.6;      // each size is at most this part of the one before it,
var HL_GRAIN_LARGE = 3;       // from this one on: about 8 pixels
function hlGrainAround(image, m, halos) {
   var w = image.w, h = image.h, R = Math.round(HL_AROUND * m.outer);
   var x0 = Math.max(0, Math.round(m.cx) - R), y0 = Math.max(0, Math.round(m.cy) - R);
   var bw = Math.min(w, Math.round(m.cx) + R) - x0, bh = Math.min(h, Math.round(m.cy) + R) - y0, where = [], any = [];
   for (var y = 0; y < bh; ++y)
      for (var x = 0; x < bw; ++x) {
         var d = Math.hypot(x0 + x - m.cx, y0 + y - m.cy);
         if (d < m.outer || d > R || (x + y) % 3) continue;   // a third is enough
         any.push(y * bw + x);
         if (halos.every(function (o) { return o === m || Math.hypot(x0 + x - o.cx, y0 + y - o.cy) > o.outer; })) where.push(y * bw + x);
      }
   var like = hlGrainOf(image.data.map(function (a) {
      var box = new Float32Array(bw * bh);
      for (var y = 0; y < bh; ++y) box.set(a.subarray((y0 + y) * w + x0, (y0 + y) * w + x0 + bw), y * bw);
      return box;
   }), bw, bh, where.length > 3000 ? where : any);
   for (var j = HL_GRAIN_LARGE; j < like.length; ++j)
      like[j].sigma = like[j].sigma.map(function (s, c) { return Math.min(s, HL_GRAIN_FALL * like[j - 1].sigma[c]); });
   return like;
}

// Smooth the speckles left where the halo m, one of halos, was, in the image without its stars, changing its data. A halo's light
// brings noise that grows with it, in streaks and lumps that noise reduction leaves. Each place is replaced by the
// mean of what is around it, in which the cleaner places count more, as far as speckles outweigh the image's own
// unevenness there; and it gets
// grain that measures the same as that around the halo. How strong the speckles are is measured near the core.
var HL_COARSE = 4;            // the means are made in blocks of this size
var HL_SIGMAS = [0.045, 0.11];   // their reach, as a part of the halo's
var HL_AROUND = 1.5;          // grain is measured from the halo's end to this many times as far
function hlSmooth(image, m, halos, grain) {
   var w = image.w, h = image.h, Q = HL_COARSE, F = Math.round(m.outer * 0.87), pad = Math.round(m.outer * 0.35);
   var x0 = Math.max(0, Math.round(m.cx) - F - pad), y0 = Math.max(0, Math.round(m.cy) - F - pad);
   var mw = Math.floor((Math.min(w, Math.round(m.cx) + F + pad) - x0) / Q), mh = Math.floor((Math.min(h, Math.round(m.cy) + F + pad) - y0) / Q);
   var left = Math.max(0, Math.round(m.cx) - F), top = Math.max(0, Math.round(m.cy) - F);
   var gw = Math.min(w, Math.round(m.cx) + F) - left, gh = Math.min(h, Math.round(m.cy) + F) - top;
   var texture = hlGrainLike(hlGrainAround(image, m, halos), gw, gh, grain);
   image.data.forEach(function (a, c) {
      function light(x, y) { return speckle * hlLight(m.rings[c], m.outer, x - m.cx, y - m.cy); }
      function inCore(x, y) { return Math.hypot(x - m.x, y - m.y) < m.core + HL_EDGE + 2; }
      var v = new Float64Array(mw * mh), z = new Float64Array(mw * mh), far = [], near = [], lit = [], speckle = 1;
      for (var y = 0; y < mh; ++y)
         for (var x = 0; x < mw; ++x) {
            var s = 0, X = x0 + x * Q, Y = y0 + y * Q;
            for (var j = 0; j < Q; ++j) for (var i = 0; i < Q; ++i) s += a[(Y + j) * w + X + i];
            v[y * mw + x] = s / (Q * Q);
            z[y * mw + x] = inCore(X + 1.5, Y + 1.5) ? -1 : light(X + 1.5, Y + 1.5);
         }
      // The image's own unevenness, just outside the halo's light.
      for (y = 0; y < mh; ++y)
         for (x = 4; x < mw; ++x)
            if (z[y * mw + x] >= 0 && z[y * mw + x - 4] >= 0) {
               var d = Math.hypot(x0 + x * Q - m.cx, y0 + y * Q - m.cy), step = Math.abs(v[y * mw + x] - v[y * mw + x - 4]);
               if (d > F) far.push(step);
               else if (d < m.core + 0.15 * m.outer) { near.push(step); lit.push(z[y * mw + x]); }
            }
      var own = 1.05 * hlQuantile(far, 0.5) + 1e-9, rough = 1.05 * hlQuantile(near, 0.5);
      speckle = Math.min(HL_SPECKLE, Math.sqrt(Math.max(0, rough * rough - own * own)) / (hlQuantile(lit, 0.5) + 1e-9));
      z = z.map(function (q) { return q < 0 ? q : q * speckle; });
      var weight = Float64Array.from(z, function (q) { return q < 0 ? 0 : 1 / (own * own + q * q); });

      function mean(sigma) {
         var reach = Math.ceil(sigma * 4.5), kernel = [];
         for (var i = -reach; i <= reach; ++i) kernel.push(Math.exp(-i * i / 2 / sigma / sigma));
         function pass(from, across) {
            var to = new Float64Array(mw * mh);
            for (var y = 0; y < mh; ++y)
               for (var x = 0; x < mw; ++x) {
                  var s = 0, at = across ? x : y, end = across ? mw : mh, stride = across ? 1 : mw, p = y * mw + x;
                  for (var i = Math.max(-reach, -at); i <= Math.min(reach, end - 1 - at); ++i) s += kernel[i + reach] * from[p + i * stride];
                  to[p] = s;
               }
            return to;
         }
         var top = pass(pass(v.map(function (q, i) { return q * weight[i]; }), true), false), n = pass(pass(weight, true), false);
         return top.map(function (q, i) { return n[i] > 0 ? q / n[i] : v[i]; });
      }
      function between(g, x, y) {
         var u = Math.max(0, Math.min(mw - 1.001, (x - x0 - 1.5) / Q)), t = Math.max(0, Math.min(mh - 1.001, (y - y0 - 1.5) / Q));
         var i = Math.floor(u), j = Math.floor(t), f = u - i, e = t - j, p = j * mw + i;
         return (g[p] * (1 - f) + g[p + 1] * f) * (1 - e) + (g[p + mw] * (1 - f) + g[p + mw + 1] * f) * e;
      }
      var small = mean(HL_SIGMAS[0] * m.outer / Q), large = mean(HL_SIGMAS[1] * m.outer / Q);
      for (y = top; y < top + gh; ++y)
         for (x = left; x < left + gw; ++x) {
            var core = inCore(x, y), q = core ? 0 : light(x, y);
            var part = core ? 1 : q * q / (q * q + 0.16 * own * own), wide = core ? 1 : q * q / (q * q + 2.5 * own * own);
            if (part < 0.001) continue;
            var p = y * w + x, smooth = between(small, x, y) * (1 - wide) + between(large, x, y) * wide;
            // Of the image's own grain, 1 - part is left; what is added makes up for the rest.
            a[p] = Math.max(0, a[p] * (1 - part) + smooth * part + texture[c][(y - top) * gw + x - left] * Math.sqrt(part * (2 - part)));
         }
   });
}
