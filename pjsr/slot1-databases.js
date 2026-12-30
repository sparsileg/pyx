// slot1-databases.js — give a PixInsight in another slot the star and gradient databases of the
// usual one. Put before a job's own code by the scripts that need it (pi-mgc.sh, pi-wbpp.sh).
//
// A PixInsight started with -n runs in a slot of its own when slot 1 is in use, and that slot's
// settings don't have the database files chosen in the Gaia and MultiscaleGradientCorrection
// processes of the usual PixInsight (slot 1). These read them from slot 1's settings.

// The values in slot 1's settings whose key matches the regular expression source KEY, as
// [the match's groups..., value]; none in slot 1 itself, which has them already.
function slot1Settings(key) {
   if (CoreApplication.instance == 1) return [];
   var path = CoreApplication.configDirPath + "/core-001-pxi.settings";
   if (!File.exists(path)) return [];
   var re = new RegExp('<v k="' + key + '" t="s">([^<]*)<', "g");
   var text = File.readTextFile(path), found = [], m;
   while ((m = re.exec(text)) !== null) {
      var row = m.slice(1);
      row.push(row.pop().replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
                        .replace(/&apos;/g, "'").replace(/&amp;/g, "&"));
      found.push(row);
   }
   return found;
}

// The Gaia database files. Returns the data releases configured.
function configureGaia() {
   var byRelease = {}, order = [];
   slot1Settings("(E?)DR(\\d)(SP|PT|BVR)?DatabaseFilePath\\d+").forEach(function (m) {
      var key = m[0] + m[1] + (m[2] ? "_" + m[2] : "");
      if (!byRelease[key]) { byRelease[key] = []; order.push(key); }
      byRelease[key].push([m[3]]);
   });
   var done = [];
   order.forEach(function (key) {
      var G = new Gaia;
      // the constants are the constructor's in PixInsight's V8 engine, each instance's in the older one
      var release = Gaia["DataRelease_" + key];
      if (release === undefined) release = G["DataRelease_" + key];
      if (release === undefined) return;
      G.command = "configure";
      G.dataRelease = release;
      G.databaseFilePaths = byRelease[key];
      if (G.executeGlobal()) done.push(key.replace("_", "/"));
   });
   return done;
}

// The MARS database files. MultiscaleGradientCorrection has no command that sets its default
// files, only one that loads them (set-default-database-files); where this slot has none, that
// command gives slot 1's instead, for this run only. Returns the files.
function provideMARS() {
   var files = slot1Settings("MARSDatabaseFilePath\\d+").map(function (m) { return m[0]; })
                  .filter(function (f) { return f != "" && File.exists(f); });
   if (files.length) {
      // An instance's own executeGlobal() can't be replaced in the V8 engine, so the constructor
      // is, by one that makes stand-ins: they pass everything on to a real instance.
      var Original = MultiscaleGradientCorrection;
      MultiscaleGradientCorrection = function () {
         var M = new Original;
         return new Proxy({}, {
            has: function (_, name) { return name in M; },
            set: function (_, name, value) { M[name] = value; return true; },
            get: function (_, name) {
               if (typeof M[name] != "function") return M[name];
               return function () {
                  var r = M[name].apply(M, arguments);
                  if (name == "executeGlobal" && M.command == "set-default-database-files"
                      && M.marsDatabaseFiles.length == 0) {
                     M.marsDatabaseFiles = files.map(function (f) { return [true, f]; });
                     r = true;
                  }
                  return r;
               };
            }
         });
      };
   }
   return files;
}
