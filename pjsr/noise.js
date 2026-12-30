// noise.js — find how much noise reduction an image takes, for process/denoise.js. A noise reducer
// can't tell the faintest stars and nebula from noise, so more of it always dims them. How much is
// measured by adding to a copy of the image made-up faint stars and patches of nebula of known
// brightness, in empty places, and comparing the copy after noise reduction with the image after the
// same: what is left of them is what the settings do to real light as faint. Plain JavaScript on
// arrays, so the tests run it without PixInsight. Uses sharpen.js's measuring.
//
// An image here is { w, h, data }, data being one Float32Array a channel (linear values). Intensity and
// color are the noise reducer's two settings, from 0 to 1: brightness noise and color noise.

// The least part of the light that must be left: faint, of stars and gray patches; red, of patches in red
// only (in a colour image, faint Ha), which reducing color noise dims.
var NR_KEEP = {
   gentle: { faint: 0.85, red: 0.75 },
   normal: { faint: 0.75, red: 0.65 },
   strong: { faint: 0.65, red: 0.55 }
};
var NR_KINDS = [
   { kind: "star", height: 10 },             // the height of its middle, in times the noise
   { kind: "gray", height: 1, sigma: 4 },    // sigma: in pixels; a star's is that of the image's own
   { kind: "red", height: 2, sigma: 4 }
];
var NR_EACH = 200;                           // made-up objects of each kind
var NR_LEAST = 25;                           // fewer than this fitting in: no search
var NR_APART = 45, NR_EDGE = 60;             // pixels between them, and from the image's edge
var NR_TOP = 0.9;                            // the most to try

function nrRandom(seed) { return function () { return (seed = (seed * 16807) % 2147483647) / 2147483647; }; }

// The image's noise, and a copy of it with the made-up objects: { P, image, injected, list, sigma }.
function nrPrepare(image) {
   var w = image.w, h = image.h, colour = image.data.length == 3, P = shPrepare(image);
   if (P.sky.length < 3) throw new Error("no areas between the stars to measure the noise on: give the intensity" + (colour ? " and the color" : "") + " yourself");
   var flat = Math.sqrt(1.25);   // shNoise's figure is of a pixel less the mean of four
   var N = { P: P, image: image, list: [], sigma: image.data.map(function (c) { return shNoise(P, c) / flat; }),
             injected: { w: w, h: h, data: image.data.map(function (c) { return new Float32Array(c); }) } };
   var noise = P.noise / flat, random = nrRandom(7), wanted = [], cells = {}, tries = 0, L = P.L;
   for (var n = 0; n < NR_EACH; ++n)
      NR_KINDS.forEach(function (k) { if (colour || k.kind != "red") wanted.push(k); });
   function free(x, y) {
      var cx = Math.floor(x / NR_APART), cy = Math.floor(y / NR_APART);
      for (var j = -1; j <= 1; ++j)
         for (var i = -1; i <= 1; ++i) {
            var o = cells[(cx + i) + "/" + (cy + j)];
            if (o && (o.x - x) * (o.x - x) + (o.y - y) * (o.y - y) < NR_APART * NR_APART) return false;
         }
      return true;
   }
   wanted.forEach(function (k) {
      var sigma = k.sigma || (P.fwhm > 0 ? P.fwhm : 3) / 2.3548, r = k.sigma ? 14 : 7;
      while (++tries < 60000) {
         var x = NR_EDGE + Math.floor(random() * (w - 2 * NR_EDGE)), y = NR_EDGE + Math.floor(random() * (h - 2 * NR_EDGE));
         if (!free(x, y)) continue;
         var around = [], most = -Infinity, i, j, v;
         for (j = -r; j <= r; ++j)
            for (i = -r; i <= r; ++i) {
               v = L[(y + j) * w + x + i];
               around.push(v);
               if (v > most) most = v;
            }
         if (most - shMedian(around) > 7 * noise || !(shMedian(around) > 0)) continue;   // a star, or no data
         var R = k.sigma ? Math.ceil(2.5 * sigma) : 6;
         var o = { x: x, y: y, kind: k.kind, height: k.height, sigma: sigma, R: R, channels: k.kind == "red" ? 1 : image.data.length };
         cells[Math.floor(x / NR_APART) + "/" + Math.floor(y / NR_APART)] = o;
         N.list.push(o);
         for (var c = 0; c < o.channels; ++c)
            for (j = -R; j <= R; ++j)
               for (i = -R; i <= R; ++i)
                  N.injected.data[c][(y + j) * w + x + i] += k.height * N.sigma[c] * Math.exp(-(i * i + j * j) / 2 / sigma / sigma);
         return;
      }
   });
   NR_KINDS.forEach(function (k) {
      if ((colour || k.kind != "red") && N.list.filter(function (o) { return o.kind == k.kind; }).length < NR_LEAST)
         throw new Error("too little empty room in the image to measure on: give the intensity" + (colour ? " and the color" : "") + " yourself");
   });
   return N;
}

// What a trial left: { star, gray, red: the part of the made-up light, noise: that of the brightness
// noise, channels: that of each channel's }. plain and injected: the two images after it.
function nrMeasure(N, plain, injected) {
   var w = N.image.w, kept = {}, out = {};
   N.list.forEach(function (o) {
      var up = 0, down = 0;
      for (var c = 0; c < o.channels; ++c)
         for (var j = -o.R; j <= o.R; ++j)
            for (var i = -o.R; i <= o.R; ++i) {
               var p = (o.y + j) * w + o.x + i, t = o.height * N.sigma[c] * Math.exp(-(i * i + j * j) / 2 / o.sigma / o.sigma);
               var g = 1 / N.sigma[c] / N.sigma[c];
               up += g * t * (injected.data[c][p] - plain.data[c][p]);
               down += g * t * t;
            }
      (kept[o.kind] = kept[o.kind] || []).push(up / down);
   });
   for (var k in kept) out[k] = kept[k].reduce(function (a, b) { return a + b; }, 0) / kept[k].length;
   out.noise = shNoise(N.P, shMean(plain)) / N.P.noise;
   out.channels = plain.data.map(function (c, k) { return shNoise(N.P, c) / shNoise(N.P, N.image.data[k]); });
   return out;
}

// The most intensity and color that leave enough of the faint light, in steps of 0.1. run(image,
// { intensity, color }) gives the image after noise reduction. want: { strength: a key of NR_KEEP, and
// intensity or color when given }. The two hardly affect each other, so they are searched for together,
// halving what is left of each at every trial. Returns { intensity, color, trials, chosen, warnings }.
function nrSearch(N, run, want) {
   var keep = NR_KEEP[want.strength], colour = N.image.data.length == 3, cache = {}, trials = [], warnings = [];
   function axis(given) {
      // good: the most known to pass (0: nothing tried does); bad: the least known to fail
      return given !== undefined ? { given: given } : { good: 0, bad: Math.round(NR_TOP * 10) + 1 };
   }
   var a = axis(want.intensity), b = axis(colour ? want.color : 0);
   function middle(x) { return x.given !== undefined ? x.given : Math.max(1, Math.floor((x.good + x.bad) / 2)) / 10; }
   function open(x) { return x.given === undefined && x.bad - x.good > 1; }
   function trial(i, c) {
      var key = i + "/" + c;
      if (!cache[key]) {
         var s = { intensity: i, color: c }, t = nrMeasure(N, run(N.image, s), run(N.injected, s));
         t.intensity = i;
         t.color = c;
         t.faintOk = Math.min(t.star, t.gray) >= keep.faint;
         t.redOk = !colour || t.red >= keep.red;
         cache[key] = t;
         trials.push(t);
      }
      return cache[key];
   }
   function settle(x, value, passed) {
      if (x.given !== undefined) return;
      var n = Math.round(value * 10);
      if (passed) x.good = Math.max(x.good, n);
      else x.bad = Math.min(x.bad, n);
   }
   while (open(a) || open(b)) {
      // The settled one of the two stays at the value found while the other is halved on.
      var i = open(a) || a.given !== undefined ? middle(a) : Math.max(1, a.good) / 10;
      var c = open(b) || b.given !== undefined ? middle(b) : Math.max(1, b.good) / 10;
      var t = trial(i, c);
      if (open(a)) settle(a, i, t.faintOk);
      if (open(b)) settle(b, c, t.redOk);
   }
   function found(x) { return x.given !== undefined ? x.given : Math.max(1, x.good) / 10; }
   // The pair found, together: it may not have been tried yet, and may fall just short.
   var best = trial(found(a), found(b));
   for (;;) {
      var lessI = !best.faintOk && a.given === undefined && best.intensity > 0.1;
      var lessC = !best.redOk && b.given === undefined && best.color > 0.1;
      if (!lessI && !lessC) break;
      best = trial(lessI ? Math.round(best.intensity * 10 - 1) / 10 : best.intensity, lessC ? Math.round(best.color * 10 - 1) / 10 : best.color);
   }
   if (!best.faintOk && a.given === undefined) warnings.push("even the least noise reduction dims faint stars or nebula more than asked for");
   if (!best.redOk && b.given === undefined) warnings.push("even the least color noise reduction dims faint red nebula more than asked for");
   return { intensity: best.intensity, color: best.color, trials: trials, chosen: best, warnings: warnings };
}
