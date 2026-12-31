// ha-removal.js — find how much of the red channel (Ha) to take out of green and blue in a
// dual-band image, for process/gradient-color.js. Plain JavaScript on arrays, so the tests run it without
// PixInsight.
//
// Taking k * (R - median R) out of G turns a patch of nebula darker than its surroundings once k
// is over the patch's own ratio, (G - G around it) / (R - R around it). So that ratio is measured
// in tiles all over the image, as the brightest quarter of the tile in R against the darkest, and
// gradients larger than a tile hardly matter. Tiles whose G has a pattern of its own (OIII) are
// left out; in the others OIII can still follow the Ha, which raises the ratio, so the weight is
// taken a little under the middle of them. Hb, and anything else that looks like Ha, goes too.

var HA_LONG_SIDE = 720;      // the image is reduced to about this many pixels, by block medians
var HA_TILES = [32, 64];     // tile sizes in those pixels, half overlapping
var HA_MAX_ERROR = 0.05;     // the noise a tile's ratio may have
var HA_OWN_PATTERN = 0.2;    // the pattern of its own a tile may have, against its Ha pattern
var HA_MIN_TILES = 10;       // fewer good tiles than this: no answer
var HA_QUANTILE = 0.35;      // of the ratios, each counted by its tile's Ha contrast squared
var HA_WIDE_SPREAD = 0.30;   // weight to upper quartile: more than this is worth a warning

function haQuantile(values, p) {
   var a = Float64Array.from(values).sort();
   return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : NaN;
}

// Mark the stars: blocks well above the median of those around them in green, blue or red at
// a small scale, and their neighbours. Also blocks without data (0, as at uncropped borders).
function haStarMask(channels, w, h) {
   var n = w * h, mask = new Uint8Array(n), r = 4, v = new Float32Array(25);
   function mark(x, y, reach) {
      for (var j = Math.max(0, y - reach); j <= Math.min(h - 1, y + reach); ++j)
         for (var i = Math.max(0, x - reach); i <= Math.min(w - 1, x + reach); ++i)
            mask[j * w + i] = 1;
   }
   channels.forEach(function (C) {
      var above = new Float32Array(n);
      for (var y = 0; y < h; ++y)
         for (var x = 0; x < w; ++x) {
            var c = 0;
            for (var j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j += 2)
               for (var i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i += 2)
                  v[c++] = C[j * w + i];
            above[y * w + x] = C[y * w + x] - v.subarray(0, c).sort()[c >> 1];
         }
      var limit = 5 * 1.4826 * haQuantile(above.map(Math.abs), 0.5);
      for (var k = 0; k < n; ++k)
         if (above[k] > limit || !(C[k] > 0)) mark(k % w, Math.floor(k / w), 2);
   });
   return mask;
}

// The block's noise in a channel, from the differences between neighbours.
function haNoise(C, mask) {
   var d = [];
   for (var k = 1; k < C.length; ++k)
      if (!mask[k] && !mask[k - 1]) d.push(Math.abs(C[k] - C[k - 1]));
   return 1.4826 * haQuantile(d, 0.5) / Math.SQRT2;
}

// The ratio of channel C to R in each tile with enough Ha contrast and no pattern of its own:
// [{ ratio, contrast }].
function haRatios(R, C, mask, w, h) {
   var noise = haNoise(C, mask), noiseR = haNoise(R, mask), ratios = [];
   // What a block is sorted by: the mean of R around it, without the block itself, so that the
   // brightest quarter isn't brighter by its own noise, which would make every ratio too low.
   var around = new Float32Array(w * h);
   for (var y = 0; y < h; ++y)
      for (var x = 0; x < w; ++x) {
         var sum = 0, count = 0;
         for (var j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); ++j)
            for (var i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); ++i)
               if ((i != x || j != y) && !mask[j * w + i]) { sum += R[j * w + i]; ++count; }
         around[y * w + x] = count ? sum / count : 0;
      }
   HA_TILES.forEach(function (T) {
      for (var y0 = 0; y0 + T <= h; y0 += T / 2)
         for (var x0 = 0; x0 + T <= w; x0 += T / 2) {
            var at = [];
            for (var y = y0; y < y0 + T; ++y)
               for (var x = x0; x < x0 + T; ++x)
                  if (around[y * w + x] > 0 && !mask[y * w + x]) at.push(y * w + x);
            if (at.length < 0.25 * T * T) continue;
            at.sort(function (a, b) { return around[a] - around[b]; });
            var q = at.length >> 2, dR = 0, dC = 0;
            for (var i = 0; i < q; ++i) {
               dR += R[at[at.length - 1 - i]] - R[at[i]];
               dC += C[at[at.length - 1 - i]] - C[at[i]];
            }
            dR /= q; dC /= q;
            if (dR < 3 * noiseR || noise * Math.sqrt(2 / q) / dR > HA_MAX_ERROR) continue;
            // What the ratio leaves in the tile, over what the noise explains.
            var k = dC / dR, e1 = 0, e2 = 0, r1 = 0, r2 = 0, N = at.length;
            at.forEach(function (p) {
               var e = C[p] - k * R[p];
               e1 += e; e2 += e * e; r1 += R[p]; r2 += R[p] * R[p];
            });
            var own = e2 / N - (e1 / N) * (e1 / N) - noise * noise - k * k * noiseR * noiseR;
            var ha = r2 / N - (r1 / N) * (r1 / N);
            if (own < HA_OWN_PATTERN * HA_OWN_PATTERN * ha) ratios.push({ ratio: k, contrast: dR });
         }
   });
   return ratios;
}

// The quantile p of the ratios, each counted by its contrast squared.
function haWeighted(ratios, p) {
   var a = ratios.slice().sort(function (x, y) { return x.ratio - y.ratio; });
   var total = 0, sum = 0;
   a.forEach(function (t) { total += t.contrast * t.contrast; });
   for (var i = 0; i < a.length; ++i)
      if ((sum += a[i].contrast * a[i].contrast) >= p * total) return a[i].ratio;
   return NaN;
}

// The weights for green and blue, from the image reduced to w x h: { green, blue }, each
// { weight, low, high, tiles, wide }, with the lower and upper quartiles of the ratios. Throws
// when there is no clear answer.
function haWeights(R, G, B, w, h) {
   var mask = haStarMask([R, G, B], w, h), out = {};
   [["green", G], ["blue", B]].forEach(function (c) {
      var ratios = haRatios(R, c[1], mask, w, h);
      if (ratios.length < HA_MIN_TILES)
         throw new Error("not enough clear Ha in the image to find the weight for " + c[0]);
      var k = haWeighted(ratios, HA_QUANTILE), high = haWeighted(ratios, 0.75);
      if (k <= 0) throw new Error("no weight for " + c[0] + ": it has nothing that follows the Ha");
      if (k >= 1) throw new Error("no usable weight for " + c[0] + " (" + k.toFixed(2)
                                  + "): OIII everywhere the Ha is, or not a dual-band image");
      out[c[0]] = { weight: Math.round(k * 1000) / 1000, low: haWeighted(ratios, 0.25), high: high,
                    tiles: ratios.length, wide: high - k > HA_WIDE_SPREAD };
   });
   return out;
}

// How much of a weight to apply. Where a bright part of the nebula has a lower ratio than the
// rest, all of the weight takes too much out of it and leaves a dark hole; less of the weight
// leaves some Ha everywhere. So it is the most, in steps, that leaves no hole in bright nebula.
// Holes elsewhere are left, and counted: in faint nebula a step changes less than the noise, and
// a bright red star goes dark whatever the weight, so haRedStars sees to those.
var HA_STEP = 5, HA_LEAST = 60;   // percent
var HA_CELL = 4;             // the size of a cell, in the reduced image's pixels
var HA_HOLE = 3;             // a hole: cells this many times the noise under the sky...
var HA_HOLE_CELLS = 3;       // ...and this many of them side by side
var HA_BRIGHT = 0.25;        // bright: at least this part of the image's brightest nebula
var HA_STAR = 3;             // a star: this many times as bright as what is around the hole...
var HA_STAR_CELLS = 9;       // ...in a hole of at most this many cells

// Image C reduced once more, to the medians of cells.
function haCells(C, w, h) {
   var cw = Math.floor(w / HA_CELL), ch = Math.floor(h / HA_CELL), out = new Float32Array(cw * ch);
   var block = new Float32Array(HA_CELL * HA_CELL);
   for (var k = 0; k < out.length; ++k) {
      for (var i = 0; i < block.length; ++i)
         block[i] = C[(Math.floor(k / cw) * HA_CELL + Math.floor(i / HA_CELL)) * w + (k % cw) * HA_CELL + i % HA_CELL];
      block.sort();
      out[k] = block[block.length >> 1];
   }
   return out;
}

// The groups of neighbouring cells that are set, each an array of their indices.
function haGroups(set, w, h) {
   var seen = new Uint8Array(set.length), groups = [];
   for (var k = 0; k < set.length; ++k) {
      if (!set[k] || seen[k]) continue;
      var group = [k];
      seen[k] = 1;
      for (var n = 0; n < group.length; ++n) {
         var p = group[n], x = p % w, next = [];
         if (x > 0) next.push(p - 1);
         if (x < w - 1) next.push(p + 1);
         if (p >= w) next.push(p - w);
         if (p < w * (h - 1)) next.push(p + w);
         next.forEach(function (q) { if (set[q] && !seen[q]) { seen[q] = 1; group.push(q); } });
      }
      groups.push(group);
   }
   return groups;
}

// The strength for channel C with this weight: { strength, spots, area, stars, holes }: percent,
// the holes left in faint nebula, their part of the image, the bright stars that go dark, and the
// holes left in bright nebula (not 0 only at the least strength).
function haStrength(R, C, weight, w, h) {
   var r = haCells(R, w, h), c = haCells(C, w, h), cw = Math.floor(w / HA_CELL), ch = Math.floor(h / HA_CELL);
   var skyR = haQuantile(r, 0.5), skyC = haQuantile(c, 0.5), noise = haNoise(c, new Uint8Array(c.length));
   var limit = HA_HOLE * noise;
   var bright = Math.max(noise / (weight * HA_STEP / 100), HA_BRIGHT * (haQuantile(r, 0.995) - skyR));

   // the median of R in the ring 3 cells away from a hole
   function around(group) {
      var xs = group.map(function (p) { return p % cw; }), ys = group.map(function (p) { return Math.floor(p / cw); });
      var x0 = Math.min.apply(null, xs) - 3, x1 = Math.max.apply(null, xs) + 3;
      var y0 = Math.min.apply(null, ys) - 3, y1 = Math.max.apply(null, ys) + 3, v = [];
      for (var y = Math.max(0, y0); y <= Math.min(ch - 1, y1); ++y)
         for (var x = Math.max(0, x0); x <= Math.min(cw - 1, x1); ++x)
            if (x == x0 || x == x1 || y == y0 || y == y1) v.push(r[y * cw + x] - skyR);
      return haQuantile(v, 0.5);
   }

   for (var s = 100;; s -= HA_STEP) {
      var left = c.map(function (v, k) { return v - weight * s / 100 * (r[k] - skyR); });
      var sky = haQuantile(left, 0.5);
      var dark = left.map(function (v, k) {
         // dark now, not before, and by more than the noise from the Ha taken out
         return v - sky < -limit && c[k] - skyC >= -limit && c[k] - left[k] > limit ? 1 : 0;
      });
      var found = { strength: s, spots: 0, area: 0, stars: 0, holes: 0 };
      haGroups(dark, cw, ch).forEach(function (group) {
         var red = group.map(function (p) { return r[p] - skyR; });
         var most = Math.max.apply(null, red);
         if (group.length <= HA_STAR_CELLS && most > bright && most > HA_STAR * around(group)) ++found.stars;
         else if (group.length < HA_HOLE_CELLS) return;
         else if (haQuantile(red, 0.5) > bright || red.filter(function (v) { return v > bright; }).length
                                                       >= HA_HOLE_CELLS) ++found.holes;
         else { ++found.spots; found.area += group.length / dark.length; }
      });
      if (!found.holes || s <= HA_LEAST) return found;
   }
}

// The bright red stars, from the whole image. A star's light is not the nebula's Ha: where a star is
// so red that taking out its red would leave green or blue darker than the sky, only the Ha of the
// nebula around it is taken out there. channels: [{ data, applied }] for green and blue. Returns
// [{ x, y, radius, level }]: inside the radius, red counts up to the level, its brightness around.
var HA_RED_DARK = 5;         // too red: this many times the noise under the sky...
var HA_RED_PIXELS = 3;       // ...in this many pixels side by side
var HA_RED_PEAK = 3;         // and a peak this many times as bright as what is around the patch
var HA_RED_SPREAD = 64;      // a dark patch wider than this is no star
var HA_RED_RADIUS = 64;      // the largest radius

// The median and the noise of a whole image, from a part of its pixels; the noise from the
// differences between pixels three apart, which leave out the nebula.
function haLevel(C, w) {
   var step = Math.max(1, Math.floor(C.length / 500000)), v = [], d = [];
   for (var p = 0; p + 3 < C.length; p += step) {
      v.push(C[p]);
      if (p % w < w - 3) d.push(Math.abs(C[p + 3] - C[p]));
   }
   return { median: haQuantile(v, 0.5), noise: 1.4826 * haQuantile(d, 0.5) / Math.SQRT2 };
}

function haRedStars(R, channels, w, h) {
   var skyR = haLevel(R, w).median, dark = new Uint8Array(w * h);
   channels.forEach(function (c) {
      var sky = haLevel(c.data, w), limit = HA_RED_DARK * sky.noise, C = c.data;
      c.noise = sky.noise;
      for (var p = 0; p < dark.length; ++p) {
         var out = c.applied * (R[p] - skyR);
         // dark now, not before, and by more than the noise from what is taken out
         if (out > limit && C[p] - out < sky.median - limit && C[p] >= sky.median - limit) dark[p] = 1;
      }
   });

   // R in the ring from r to r + 2 pixels around a star
   function ring(s, r) {
      var v = [];
      for (var y = Math.max(0, s.y - r - 2); y <= Math.min(h - 1, s.y + r + 2); ++y)
         for (var x = Math.max(0, s.x - r - 2); x <= Math.min(w - 1, s.x + r + 2); ++x) {
            var d = Math.sqrt((x - s.x) * (x - s.x) + (y - s.y) * (y - s.y));
            if (d >= r && d < r + 2) v.push(R[y * w + x]);
         }
      return v;
   }

   var stars = [];
   haGroups(dark, w, h).sort(function (a, b) { return b.length - a.length; }).forEach(function (group) {
      if (group.length < HA_RED_PIXELS) return;
      // The star's brightest pixel: a saturated core may not be dark itself, so look in the whole box.
      var x0 = w, x1 = 0, y0 = h, y1 = 0;
      group.forEach(function (p) {
         var x = p % w, y = Math.floor(p / w);
         x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      });
      if (x1 - x0 >= HA_RED_SPREAD || y1 - y0 >= HA_RED_SPREAD) return;
      var s = { x: x0, y: y0 };
      for (var y = y0; y <= y1; ++y)
         for (var x = x0; x <= x1; ++x)
            if (R[y * w + x] > R[s.y * w + s.x]) s = { x: x, y: y };
      if (stars.some(function (t) { return Math.hypot(t.x - s.x, t.y - s.y) < t.radius; })) return;
      var around = haQuantile(ring(s, Math.max(x1 - s.x, s.x - x0, y1 - s.y, s.y - y0) + 2), 0.5);
      if (R[s.y * w + s.x] - skyR < HA_RED_PEAK * Math.max(0, around - skyR)) return;
      // Out to where the star's own red no longer falls off by what would show in green or blue.
      for (s.radius = 3; s.radius < HA_RED_RADIUS; ++s.radius) {
         var more = haQuantile(ring(s, s.radius), 0.5) - haQuantile(ring(s, s.radius + 4), 0.5);
         if (channels.every(function (c) { return c.applied * more < c.noise; })) break;
      }
      s.level = haQuantile(ring(s, s.radius), 0.9);   // not the median: half the ring is brighter than that
      stars.push(s);
   });
   return stars;
}
