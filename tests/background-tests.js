// background-tests.js — pjsr/background.js on tiles made here:
//   node tests/background-tests.js
const fs = require("fs"), path = require("path");
const { findBackground } = new Function(fs.readFileSync(path.join(__dirname, "../pjsr/background.js"), "utf8")
  + "; return { findBackground };")();

// 400 tiles of sky, each a little different, with the given ones changed.
function tiles(change) {
  return Array.from({ length: 400 }, (_, i) => {
    const wave = 1e-5 * Math.sin(i * 1.7);
    const t = { x: 50 * (i % 20), y: 50 * Math.floor(i / 20), median: [1e-3, 2e-3, 1.5e-3].map(m => m + wave),
                spread: [1e-4, 1e-4, 1e-4], top: [3e-4, 3e-4, 3e-4] };
    change(t, i);
    return t;
  });
}
const at = (t, i) => t.x == 50 * (i % 20) && t.y == 50 * Math.floor(i / 20);
let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : "  " + JSON.stringify(detail)));
  if (!ok) failed = 1;
}
const lower = (t, by) => { t.median = t.median.map(m => m - by); };
const dark = t => { t.median = [1e-3 - 1.5e-5, 2e-3 - 1.5e-5, 1.5e-3 - 1.5e-5]; };
let b = findBackground(tiles((t, i) => { if (i == 77) dark(t); }));
check("the darkest tile", at(b, 77), b);
b = findBackground(tiles((t, i) => { if (i == 77) dark(t); if (i == 90) lower(t, 2e-4); }));
check("not a hole", at(b, 77), b);
b = findBackground(tiles((t, i) => { if (i == 77 || i == 90) dark(t); if (i == 90) t.top = [3e-3, 3e-3, 3e-3]; }));
check("not one with stars", at(b, 77), b);
b = findBackground(tiles((t, i) => { if (i == 77 || i == 90) dark(t); if (i == 90) t.median[0] += 1e-4; }));
check("not one with nebula in red only", at(b, 77), b);
b = findBackground(tiles((t, i) => { if (i == 90) t.median = [0, 0, 0]; }));
check("not one without data", !at(b, 90) && b.tiles == 399, b);
let e = "";
try { findBackground(tiles(t => { t.median = [0, 0, 0]; })); } catch (x) { e = x.message; }
check("no data anywhere", /no background found/.test(e), e);
process.exit(failed);
