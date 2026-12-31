// sharpen.js — find the BlurXTerminator settings that suit an image, for process/sharpen.js: measure its
// stars, halos, nebula and sky, and judge trials of one setting at a time against them. Plain
// JavaScript on arrays, so the tests run it without PixInsight.
//
// An image here is { w, h, data }, data being one Float32Array a channel (linear values).

var SH_MIN_STARS = 20;        // fewer stars to measure than this: no search
var SH_STEP = 0.1;
var SH_STARS_START = 0.5;     // Sharpen Stars while the halos are settled
var SH_STARS_MAX = 0.7;       // the most BlurXTerminator takes
var SH_CLUSTER_MAX = 0.25;    // the most for a star cluster
var SH_HALOS_MIN = -0.5;      // the least BlurXTerminator takes
var SH_NEBULA_MIN = 0.3, SH_NEBULA_MAX = 0.9;
var SH_HAZE_STEP = 0.01;      // a halo step must take out this part of the original haze
var SH_DETAIL_STEP = 0.1;     // a nebula step must bring this part of the detail gained by then
var SH_RING_NOISE = 1.5;      // a ring this deep, in times the sky's noise, shows once stretched
var SH_NOISE_RISE = 0.05;     // the sky's noise may rise by this part
var SH_PSF_TILE = 512;        // BlurXTerminator measures the stars in tiles of this size
var SH_PSF_STARS = 3;         // and pyx leaves it to that with this many stars in each
var SH_TILE = 48, SH_BORDER = 32, SH_RING_RADIUS = 16;

function shMedian(a) {
   if (!a.length) return NaN;
   var b = Float64Array.from(a).sort();
   return b[b.length >> 1];
}

function shSpread(a) {
   var m = shMedian(a);
   return 1.4826 * shMedian(a.map(function (v) { return Math.abs(v - m); }));
}

function shRound(v) { return Math.round(v * 100) / 100; }

// The channels' mean.
function shMean(image) {
   if (image.data.length == 1) return image.data[0];
   var n = image.w * image.h, out = new Float32Array(n), d = image.data;
   for (var i = 0; i < n; ++i) out[i] = (d[0][i] + d[1][i] + d[2][i]) / 3;
   return out;
}

// The local maxima that stand well above the sky around them, down the image.
function shStars(L, w, h) {
   var T = 64, tw = Math.ceil(w / T), th = Math.ceil(h / T), sky = [], noise = [], a = new Float32Array(T * T);
   for (var ty = 0; ty < th; ++ty)
      for (var tx = 0; tx < tw; ++tx) {
         var x0 = Math.min(tx * T, w - T), y0 = Math.min(ty * T, h - T);
         for (var j = 0; j < T; ++j) a.set(L.subarray((y0 + j) * w + x0, (y0 + j) * w + x0 + T), j * T);
         a.sort();
         sky.push(a[a.length >> 1]);
         noise.push(a[a.length >> 1] - a[Math.floor(a.length * 0.16)]);
      }
   function isPeak(p, v) {
      for (var j = -3; j <= 3; ++j)
         for (var i = -3; i <= 3; ++i) {
            if (!i && !j) continue;
            var q = L[p + j * w + i];
            if (q > v || (q == v && (j < 0 || (j == 0 && i < 0)))) return false;
         }
      return true;
   }
   var out = [];
   for (var y = SH_BORDER; y < h - SH_BORDER; ++y)
      for (var x = SH_BORDER; x < w - SH_BORDER; ++x) {
         var p = y * w + x, v = L[p], t = Math.floor(y / T) * tw + Math.floor(x / T);
         if (noise[t] > 0 && v - sky[t] >= 8 * noise[t] && isPeak(p, v))
            out.push({ x: x, y: y, value: v, height: v - sky[t], snr: (v - sky[t]) / noise[t] });
      }
   return out;
}

// A star's full width at half maximum, from a Gaussian fitted to its middle; null if none fits.
function shWidth(L, w, s) {
   var around = [], R = 3, i, j, k, l, m;
   for (j = -12; j <= 12; ++j)
      for (i = -12; i <= 12; ++i) {
         var d2 = i * i + j * j;
         if (d2 >= 64 && d2 <= 144) around.push(L[(s.y + j) * w + s.x + i]);
      }
   var sky = shMedian(around), A = L[s.y * w + s.x] - sky, cx = 0, cy = 0, sg = 1.2;
   if (!(A > 0)) return null;
   for (var turn = 0; turn < 12; ++turn) {
      var M = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]];
      for (j = -R; j <= R; ++j)
         for (i = -R; i <= R; ++i) {
            var dx = i - cx, dy = j - cy, r2 = dx * dx + dy * dy, e = Math.exp(-r2 / 2 / sg / sg);
            var left = L[(s.y + j) * w + s.x + i] - sky - A * e;
            var J = [e, A * e * dx / sg / sg, A * e * dy / sg / sg, A * e * r2 / sg / sg / sg];
            for (k = 0; k < 4; ++k) {
               for (l = 0; l < 4; ++l) M[k][l] += J[k] * J[l];
               M[k][4] += J[k] * left;
            }
         }
      for (k = 0; k < 4; ++k) {
         var d = M[k][k];
         if (!(Math.abs(d) > 1e-30)) return null;
         for (l = k; l < 5; ++l) M[k][l] /= d;
         for (m = 0; m < 4; ++m)
            if (m != k) {
               var f = M[m][k];
               for (l = k; l < 5; ++l) M[m][l] -= f * M[k][l];
            }
      }
      A += M[0][4]; cx += M[1][4]; cy += M[2][4]; sg += M[3][4];
      if (!(sg > 0.25 && sg < 5 && Math.abs(cx) < 1.5 && Math.abs(cy) < 1.5 && A > 0)) return null;
   }
   return 2.3548 * sg;
}

// The median at each whole distance from a star, out to n pixels.
function shProfile(L, w, s, n) {
   var rings = [], r;
   for (r = 0; r <= n; ++r) rings.push([]);
   for (var j = -n; j <= n; ++j)
      for (var i = -n; i <= n; ++i) {
         r = Math.round(Math.sqrt(i * i + j * j));
         if (r <= n) rings[r].push(L[(s.y + j) * w + s.x + i]);
      }
   return rings.map(shMedian);
}

// How far a star's surroundings dip below what lies farther out, outside its core.
function shDip(profile) {
   var peak = Math.max.apply(null, profile), high = -Infinity, dip = 0;
   for (var r = profile.length - 1; r >= 2 && profile[r] <= 0.1 * peak; --r) {
      high = Math.max(high, profile[r]);
      dip = Math.max(dip, high - profile[r]);
   }
   return dip;
}

// What the trials are measured against: the original's stars, areas of sky and of nebula, and
// its own figures.
function shPrepare(image) {
   var w = image.w, h = image.h, L = shMean(image), stars = shStars(L, w, h);
   var P = { w: w, h: h, L: L };
   function brightest(list, n) { return list.slice().sort(function (a, b) { return b.height - a.height; }).slice(0, n); }

   // Stars to measure the width on: not saturated, and with no other close by (the list goes down
   // the image, so only its neighbours in the list can be near).
   function alone(s, n) {
      for (var way = -1; way <= 1; way += 2)
         for (var i = n + way; i >= 0 && i < stars.length && Math.abs(stars[i].y - s.y) < 10; i += way)
            if (Math.abs(stars[i].x - s.x) < 10 && stars[i].height > 0.05 * s.height) return false;
      return true;
   }
   var usable = stars.filter(function (s, n) { return s.snr > 30 && s.value < 0.7 && alone(s, n); });
   P.fit = brightest(usable, 600);

   // Stars to look for rings and halos around; a red star can be missing from the mean, so rings
   // are looked for around the bright ones of every channel.
   P.bright = brightest(stars, 40);
   var seen = {};
   P.ringStars = [];
   [L].concat(image.data.length > 1 ? image.data : []).forEach(function (c, k) {
      brightest(k ? shStars(c, w, h) : stars, 150).forEach(function (s) {
         for (var j = -2; j <= 2; ++j)
            for (var i = -2; i <= 2; ++i) if (seen[(s.y + j) * w + s.x + i]) return;
         seen[s.y * w + s.x] = true;
         P.ringStars.push(s);
      });
   });

   // The fewest usable stars in any of BlurXTerminator's tiles.
   var nx = Math.max(1, Math.floor(w / SH_PSF_TILE)), ny = Math.max(1, Math.floor(h / SH_PSF_TILE)), counts = [];
   for (var t = 0; t < nx * ny; ++t) counts.push(0);
   usable.forEach(function (s) {
      ++counts[Math.min(ny - 1, Math.floor(s.y * ny / h)) * nx + Math.min(nx - 1, Math.floor(s.x * nx / w))];
   });
   P.tileStars = Math.min.apply(null, counts);

   var mask = new Uint8Array(w * h);
   stars.forEach(function (s) {
      var r = Math.min(24, Math.round(5 + 4.5 * Math.log10(Math.max(1, s.snr / 8))));
      for (var j = -r; j <= r; ++j)
         for (var i = -r; i <= r; ++i)
            if (i * i + j * j <= r * r) mask[(s.y + j) * w + s.x + i] = 1;
   });
   // Areas between the stars, by brightness: the dark ones are sky, the brightest nebula. In a
   // dense field, areas with less left between the stars have to do.
   function areas(least) {
      var out = [], T = SH_TILE;
      for (var y = T; y + 2 * T <= h; y += T)
         for (var x = T; x + 2 * T <= w; x += T) {
            var at = [], empty = 0;
            for (var j = 0; j < T; ++j)
               for (var i = 0; i < T; ++i) {
                  var p = (y + j) * w + x + i;
                  if (L[p] <= 0) ++empty;
                  if (!mask[p]) at.push(p);
               }
            if (at.length > least * T * T && empty < 0.05 * T * T)
               out.push({ at: at, level: shMedian(at.map(function (p) { return L[p]; })) });
         }
      return out.sort(function (a, b) { return a.level - b.level; });
   }
   var all = areas(0.4);
   if (all.length < 100) all = areas(0.05);
   var n = all.length;
   P.sky = all.slice(Math.floor(n * 0.03), Math.ceil(n * 0.13));
   P.nebula = all.slice(Math.floor(n * 0.9), Math.ceil(n * 0.995));

   // By the noise alone, not the sky's level: that has an offset, which says nothing about what shows.
   P.ringLimit = image.data.map(function (c) {
      return SH_RING_NOISE * shMedian(P.sky.map(function (a) { return shSpread(a.at.map(function (p) { return c[p]; })); }));
   });
   P.dips = image.data.map(function (c) {
      return P.ringStars.map(function (s) { return shDip(shProfile(c, w, s, SH_RING_RADIUS)); });
   });
   P.fwhm = shFwhm(P, L);
   P.haze = shHaze(P, L);
   P.noise = shNoise(P, L);
   return P;
}

function shFwhm(P, L) {
   return shMedian(P.fit.map(function (s) { return shWidth(L, P.w, s); }).filter(function (v) { return v !== null; }));
}

// The light 10 pixels from the brightest stars, above that 30 away.
function shHaze(P, L) {
   return shMedian(P.bright.map(function (s) {
      var p = shProfile(L, P.w, s, 30);
      return p[10] - p[30];
   }));
}

// The sky's noise from pixel to pixel.
function shNoise(P, L) {
   var w = P.w;
   return shMedian(P.sky.map(function (a) {
      return shSpread(a.at.map(function (p) { return L[p] - (L[p - 1] + L[p + 1] + L[p - w] + L[p + w]) / 4; }));
   }));
}

// A trial's figures: { fwhm, haze, noise (its rise, as a part), ring: { depth (1: the limit), x, y,
// channel } }, and L, for shDetail.
function shMeasure(P, image) {
   var L = shMean(image), ring = { depth: 0 };
   image.data.forEach(function (c, k) {
      P.ringStars.forEach(function (s, n) {
         var depth = (shDip(shProfile(c, P.w, s, SH_RING_RADIUS)) - P.dips[k][n]) / P.ringLimit[k];
         if (depth > ring.depth) ring = { depth: depth, x: s.x, y: s.y, channel: k };
      });
   });
   return { fwhm: shFwhm(P, L), haze: shHaze(P, L), noise: shNoise(P, L) / P.noise - 1, ring: ring, L: L };
}

// The detail in the nebula that L has over base, the same trial without nebula sharpening. The
// two have the same noise, so little of it is left in the difference.
function shDetail(P, L, base) {
   return shMedian(P.nebula.map(function (a) {
      return shSpread(a.at.map(function (p) { return L[p] - base[p]; }));
   }));
}

// Find the settings. P is from shPrepare; run(settings) gives the image BlurXTerminator makes of the
// original with { stars, halos, nebula }. want: { floor: the smallest star width, cluster, and any of
// stars, halos and nebula, used as given instead of searched for }.
// Returns { stars, halos, nebula, trials, warnings, measured }; throws with .trials when no trial passes.
function shSearch(P, run, want) {
   var trials = [], warnings = [], cache = {}, base = null;
   var given = { stars: want.stars !== undefined, halos: want.halos !== undefined, nebula: want.nebula !== undefined };
   if (P.fit.length < SH_MIN_STARS)
      throw new Error("only " + P.fit.length + " stars to measure, and the search needs " + SH_MIN_STARS +
                      ": give Sharpen Stars, Adjust Star Halos and Sharpen Nonstellar yourself");
   if (P.sky.length < 3) throw new Error("no areas between the stars to measure the sky on: give all three settings yourself");

   function trial(stars, halos, nebula) {
      stars = shRound(stars); halos = shRound(halos) || 0; nebula = shRound(nebula);
      var key = stars + "/" + halos + "/" + nebula;
      if (!cache[key]) {
         var t = shMeasure(P, run({ stars: stars, halos: halos, nebula: nebula }));
         t.stars = stars; t.halos = halos; t.nebula = nebula; t.verdict = "";
         cache[key] = t;
         trials.push(t);
      }
      return cache[key];
   }
   // Why a trial is no good, or "". ringBefore: a ring that is there already, with settings given.
   function fault(t, ringBefore) {
      if (t.ring.depth > Math.max(1, (ringBefore || 0) * 1.05)) return "dark ring";
      if (t.noise > SH_NOISE_RISE) return "sky noise";
      return "";
   }
   function tooSmall(t) { return !given.stars && t.stars > 0 && t.fwhm < want.floor; }
   function finish(best) {
      trials.forEach(function (t) { delete t.L; });
      return { stars: best.stars, halos: best.halos, nebula: best.nebula, trials: trials, warnings: warnings, measured: best };
   }

   // Halos: down in steps while each takes out a worthwhile part of the haze.
   var most = want.cluster ? SH_CLUSTER_MAX : SH_STARS_MAX;
   var stars = given.stars ? want.stars : Math.min(SH_STARS_START, most), halos = given.halos ? want.halos : 0;
   if (!given.halos) {
      var now = trial(stars, 0, 0), next;
      while (shRound(halos - SH_STEP) >= SH_HALOS_MIN && !fault(now)) {
         next = trial(stars, halos - SH_STEP, 0);
         if (fault(next)) { next.verdict = "halos: " + fault(next); break; }
         if (now.haze - next.haze < SH_HAZE_STEP * Math.abs(P.haze)) { next.verdict = "halos: too little less haze"; break; }
         now = next;
         halos = next.halos;
      }
   }

   // Stars: the most that keeps them at the floor or above. Then back off, first the halos and
   // then the stars, while there is a ring or more noise.
   if (!given.stars) {
      if (tooSmall(trial(stars, halos, 0)))
         while (tooSmall(trial(stars, halos, 0))) {
            trial(stars, halos, 0).verdict = "stars: too small";
            stars = Math.max(0, shRound(stars - (want.cluster ? SH_STEP / 2 : SH_STEP)));
         }
      else
         while (shRound(stars + SH_STEP) <= most) {
            var up = trial(stars + SH_STEP, halos, 0);
            if (tooSmall(up)) { up.verdict = "stars: too small"; break; }
            if (fault(up)) { up.verdict = "stars: " + fault(up); break; }
            stars = up.stars;
         }
   }
   for (;;) {
      base = trial(stars, halos, 0);
      if (!fault(base) && !tooSmall(base)) break;
      if (!tooSmall(base) && !given.halos && halos < 0) halos = Math.min(0, shRound(halos + SH_STEP));
      else if (!given.stars && stars > 0) stars = Math.max(0, shRound(stars - SH_STEP));
      else if (given.stars || given.halos) {
         base.verdict = fault(base);   // settings given are used all the same
         break;
      } else {
         base.verdict = fault(base);
         var e = new Error("no settings pass, not even the gentlest: " + fault(base));
         e.trials = finish(base).trials;
         throw e;
      }
      base.verdict = fault(base) || "stars: too small";
   }

   // Nebula: up in steps while each brings a worthwhile part of the detail so far.
   var ringBefore = fault(base) ? base.ring.depth : 0, noisy = base.noise > SH_NOISE_RISE;
   function nebula(n) {
      var t = trial(stars, halos, n);
      if (t !== base) t.detail = shDetail(P, t.L, base.L);
      return t;
   }
   function nebulaFault(t) {
      var f = fault(t, ringBefore);
      return f == "sky noise" && noisy ? "" : f || (tooSmall(t) ? "stars too small" : "");
   }
   var best = base;
   if (given.nebula) {
      best = nebula(want.nebula);
   } else {
      for (var n = SH_NEBULA_MIN; shRound(n) <= SH_NEBULA_MAX; n += SH_STEP) {
         var t = nebula(n), f = nebulaFault(t);
         if (f) { t.verdict = "nebula: " + f; break; }
         if (best !== base && t.detail - best.detail < SH_DETAIL_STEP * t.detail) { t.verdict = "nebula: too little more detail"; break; }
         best = t;
      }
      for (n = SH_NEBULA_MIN - SH_STEP; best === base && shRound(n) > 0; n -= SH_STEP) {
         t = nebula(n);
         f = nebulaFault(t);
         if (f) t.verdict = "nebula: " + f; else best = t;
      }
      if (best === base) warnings.push("no nebula sharpening passes, so there is none");
   }
   if (fault(best)) warnings.push("the settings given don't pass: " + fault(best));
   if (!given.stars && best.fwhm < want.floor) warnings.push("the stars end up smaller than " + want.floor + " pixels");
   best.verdict = "chosen";
   return finish(best);
}
