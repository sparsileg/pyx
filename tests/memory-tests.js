// memory-tests.js — the memory pi-wbpp.sh lets ImageIntegration use (pjsr/wbpp-load.js):
//   node tests/memory-tests.js
const fs = require("fs"), path = require("path"), assert = require("assert");
const source = fs.readFileSync(path.join(__dirname, "../pjsr/wbpp-load.js"), "utf8")
  .match(/^function integrationMemoryLimit[\s\S]*?^}/m)[0];
const limit = new Function(source + "; return integrationMemoryLimit;")();
const GiB = 1024 * 1024;
const at = (total, available) => limit(`MemTotal:  ${total * GiB} kB\nMemFree:  1 kB\nMemAvailable:  ${available * GiB} kB\n`);
assert.equal(at(128, 120), 0.75);   // plenty: WBPP's own
assert.equal(at(31, 23.5), 0.61);   // leaves 3.1 + 6 GiB
assert.equal(at(16, 6), 0.1);       // hardly any: the smallest
assert.equal(limit(""), 0.75);      // not known
console.log("all limits right");
