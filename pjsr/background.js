// background.js — find a patch of empty sky in a colour image, for SPCC's background reference in
// process/gradient-color.js. Plain JavaScript on arrays, so the tests run it without PixInsight.
//
// The image comes as square tiles away from its borders, each { x, y, median, spread, top }: for
// each channel the median, the median less the 16th percentile (its noise, which stars don't
// change), and the 99th percentile less the median (its stars).

var BG_TILE = 50;       // pixels
var BG_STARS = 3.5;     // a clean tile: top at most this many times the usual spread...
var BG_NOISE = 1.1;     // ...and spread at most this many times it
var BG_HOLE = 2.5;      // darker than the sky by this many times its variation: a dark nebula or a
                        // hole left by a correction, not sky
var BG_MIN_TILES = 10;  // with fewer clean tiles than this, the tenth with the least stars instead

function bgMedian(values) {
   var a = Float64Array.from(values).sort();
   return a[a.length >> 1];
}

// The darkest clean tile that isn't a hole, judged by its brightest channel against the sky's
// variation, so that nebula in any channel counts: { x, y, size, clean, tiles }.
function findBackground(tiles) {
   var all = tiles.filter(function (t) { return t.median.every(function (m) { return m > 0; }); });
   if (!all.length) throw new Error("no background found: the image has no tile with data everywhere");
   function usual(f) { return [0, 1, 2].map(function (c) { return bgMedian(all.map(function (t) { return f(t, c); })); }); }
   var sky = usual(function (t, c) { return t.median[c]; });
   var spread = usual(function (t, c) { return t.spread[c]; });
   var varies = usual(function (t, c) { return Math.abs(t.median[c] - sky[c]); })
                   .map(function (v) { return Math.max(1.4826 * v, 1e-9); });
   function stars(t) { return Math.max.apply(null, t.top.map(function (v, c) { return v / spread[c]; })); }
   function noise(t) { return Math.max.apply(null, t.spread.map(function (v, c) { return v / spread[c]; })); }
   function levels(t) { return t.median.map(function (m, c) { return (m - sky[c]) / varies[c]; }); }
   var whole = all.filter(function (t) { return Math.min.apply(null, levels(t)) > -BG_HOLE; });
   var clean = whole.filter(function (t) { return stars(t) <= BG_STARS && noise(t) <= BG_NOISE; });
   if (clean.length < BG_MIN_TILES)
      clean = whole.sort(function (a, b) { return stars(a) - stars(b); }).slice(0, Math.max(1, Math.floor(whole.length / 10)));
   if (!clean.length) throw new Error("no background found");
   var best = clean.reduce(function (a, b) {
      return Math.max.apply(null, levels(b)) < Math.max.apply(null, levels(a)) ? b : a;
   });
   return { x: best.x, y: best.y, size: BG_TILE, clean: clean.length, tiles: all.length };
}
