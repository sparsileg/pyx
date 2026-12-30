// correct.js — body of the PixInsight (PJSR) script that works on the images of a PixInsight
// project, run by bin/pi-mgc.sh, bin/pi-sharpen.sh and bin/pi-wbpp.sh in a PixInsight that has the project
// loaded (see pis_project_job in lib/pi-common.sh). Not runnable on its own: the wrapper
// prepends "#engine v8", slot1-databases.js (configureGaia, provideMARS), ha-removal.js,
// background.js, sharpen.js and a line defining CFG:
//   var CFG = { add: [{ id, path, narrowband }], correct: [{ view, narrowband }], correctAdded,
//               keepGoing, solve, bxt, haRemoval, haStrength, spfc, haWidth, oiiiWidth,
//               mgc, mgcScale, spcc, sharpen, cluster, minStar, stars, halos, nebula,
//               reportOnly, runBy, resultPath, progressPath };
//   add           image files to put in the project, each as a clone named id (or id1, id2...
//                 when the project has an image of that name); open-images.js has opened them
//   correct       images of the project to run the steps on; correctAdded: the added ones too
//   keepGoing     a step that fails is undone on its image, and the others go on; without it
//                 the first failure ends the job
// The steps, in this order: ImageSolver, BlurXTerminator (correct only), Ha removal (dual-band
// images only), SpectrophotometricFluxCalibration, MultiscaleGradientCorrection and
// SpectrophotometricColorCalibration with a linked stretch on screen; or, on its own, sharpening
// with BlurXTerminator (reportOnly: the search for its settings only). It writes a JSON
// result to CFG.resultPath. The wrapper saves the project only when the result says ok, so a failure
// leaves the project as it was.

#define SETTINGS_MODULE "pyx"
#define TITLE "pyx"
#include <pjsr/astrometry/ImageSolverEngine.js>

function writeResult(o) {
   var f = new File;
   f.createForWriting(CFG.resultPath);
   f.outTextLn(JSON.stringify(o));
   f.close();
}

function progress(percent, label) {
   if (!CFG.progressPath) return;
   var f = new File;
   f.createForWriting(CFG.progressPath);
   f.outTextLn(Math.round(percent) + " " + label);
   f.close();
}

function messageOf(e) { return (e && e.message) ? e.message : String(e); }

// The view named id, or null (the V8 engine gives null for one that isn't there, not a null view).
function viewOf(id) {
   var v = View.viewById(id);
   return v && !v.isNull ? v : null;
}

function freeId(id) {
   if (!viewOf(id)) return id;
   for (var n = 1;; ++n)
      if (!viewOf(id + n)) return id + n;
}

// Name the clone of the image file CFG.add[n], which the duplicate command made (see
// open-images.js), and close the file's own images. The clone has the image's history, header
// data and astrometric solution, and no tie to the file. Returns its name.
function addImage(n) {
   ImageWindow.windows.forEach(function (w) {
      if (new RegExp("^pyx_src_" + n + "(_\\d+)?$").test(w.mainView.id)) w.forceClose();
   });
   var v = viewOf("pyx_new_" + n);
   if (!v) throw new Error("could not open " + CFG.add[n].path);
   v.window.removeMask();
   v.id = freeId(CFG.add[n].id);
   return v.id;
}

function solve(w) {
   // The history has this step as "Script", with the script's file name and these parameters.
   Parameters.set("step", "ImageSolver");
   Parameters.set("run_by", CFG.runBy);
   var S = new ImageSolver;
   S.useDefaultSettings = true;
   S.interactive = false;
   S.initialize(w, false);
   S.solveImage(w);
   if (!w.hasAstrometricSolution) throw new Error("no astrometric solution was found");
   return {};
}

function correctBlur(w) {
   var B = new BlurXTerminator;
   B.correct_only = true;
   if (!B.executeOn(w.mainView)) throw new Error("BlurXTerminator failed");
   return {};
}

// The image's channels reduced to the medians of square blocks: { data: [R, G, B], w, h }.
function reduced(image) {
   var size = Math.max(1, Math.round(Math.max(image.width, image.height) / HA_LONG_SIDE));
   var w = Math.floor(image.width / size), h = Math.floor(image.height / size), data = [];
   var block = new Float32Array(size * size), rows = new Float32Array(image.width * size);
   for (var c = 0; c < 3; ++c) {
      var out = new Float32Array(w * h);
      for (var y = 0; y < h; ++y) {
         image.getSamples(rows, new Rect(0, y * size, image.width, (y + 1) * size), c);
         for (var x = 0; x < w; ++x) {
            for (var j = 0; j < size; ++j)
               for (var i = 0; i < size; ++i)
                  block[j * size + i] = rows[j * image.width + x * size + i];
            block.sort();
            out[y * w + x] = block[block.length >> 1];
         }
      }
      data.push(out);
   }
   return { data: data, w: w, h: h };
}

// Take the Ha out of green and blue, with the weights, and unless given how much of them
// to apply, measured on the image (ha-removal.js).
function removeHa(w, narrowband) {
   if (!narrowband) throw new Error("only for a dual-band image");
   var v = w.mainView, image = v.image;
   if (image.numberOfNominalChannels != 3) throw new Error("not a colour image");
   var r = reduced(image);
   if (haQuantile(r.data[0], 0.5) > 0.15) throw new Error("the image looks stretched; it must be linear");
   var found = haWeights(r.data[0], r.data[1], r.data[2], r.w, r.h);
   function expression(c, data) {
      if (CFG.haStrength) c.strength = parseFloat(CFG.haStrength);
      else {
         c.chosen = haStrength(r.data[0], data, c.weight, r.w, r.h);
         c.strength = c.chosen.strength;
      }
      c.applied = Math.round(c.weight * c.strength * 10) / 1000;
      return "$T - ($T[0] - med($T[0]))*" + c.applied.toFixed(3);
   }
   var P = new PixelMath;
   P.expression = "$T";
   P.expression1 = expression(found.green, r.data[1]);
   P.expression2 = expression(found.blue, r.data[2]);
   P.useSingleExpression = false;
   P.createNewImage = false;
   P.rescale = false;
   P.truncate = true;
   if (!P.executeOn(v)) throw new Error("PixelMath failed");
   return { ha: found };
}

function calibrateFlux(w, narrowband) {
   if (!w.hasAstrometricSolution)
      throw new Error(w.mainView.id + " has no astrometric solution: run ImageSolver on it first");
   var S = new SpectrophotometricFluxCalibration;
   S.narrowbandMode = !!narrowband;
   S.generateGraphs = false;   // the project would keep its window, which opens empty ("No data")
   if (narrowband && CFG.haWidth) {
      S.grayFilterBandwidth = S.redFilterBandwidth = parseFloat(CFG.haWidth);
      S.greenFilterBandwidth = S.blueFilterBandwidth = parseFloat(CFG.oiiiWidth);
   }
   if (!S.executeOn(w.mainView)) throw new Error("SpectrophotometricFluxCalibration failed");
   return { filters: narrowband
               ? ["Ha " + S.redFilterWavelength.toFixed(1) + " nm, " + S.redFilterBandwidth + " nm wide",
                  "OIII " + S.greenFilterWavelength.toFixed(1) + " nm, " + S.greenFilterBandwidth + " nm wide"]
               : [S.redFilterName, S.greenFilterName, S.blueFilterName],
            catalog: S.catalogId };
}

// Run a process on a view; its output, which is only on the console, is returned. Throws when it
// fails. main()'s log goes on after it.
function logged(process, view, name) {
   var before = console.endLog().toString(), ok = false;
   console.beginLog();
   try {
      ok = process.executeOn(view) && process.isValid !== false;
   } finally {
      var log = console.endLog().toString().replace(/<[^>]*>/g, "");
      console.beginLog();
      if (!ok) console.writeln(before.split("\n").slice(-10).join("\n") + "\n" + log);
   }
   if (!ok) throw new Error(name + " failed");
   return log;
}

// Correct the gradients against the MARS survey, with the scale factors MGC finds itself.
function correctGradients(w, narrowband) {
   var v = w.mainView, colour = v.image.numberOfNominalChannels == 3;
   if (narrowband && !colour) throw new Error("not a colour image");
   var M = new MultiscaleGradientCorrection;
   M.command = "set-default-database-files";
   M.executeGlobal();
   M.command = "";
   if (M.marsDatabaseFiles.length == 0)
      throw new Error("no MARS database files: choose them in MultiscaleGradientCorrection in the usual PixInsight");
   M.useMARSDatabase = true;
   if (colour) {
      M.redMARSFilter = narrowband ? "Ha" : "R";
      M.greenMARSFilter = narrowband ? "OIII" : "G";
      M.blueMARSFilter = narrowband ? "OIII" : "B";
   }
   M.dualNarrowbandMode = !!narrowband;
   M.gradientScale = parseInt(CFG.mgcScale);
   M.autoScaleFactors = true;
   M.edgeCorrection = false;
   M.showGradientModel = false;   // the project would keep its window
   var log = logged(M, v, "MultiscaleGradientCorrection");
   var warnings = [], m, re = /\*\* Warning: *(.*)/g;
   while ((m = re.exec(log)) !== null) warnings.push(m[1].trim());
   var names = colour ? ["red", "green", "blue"] : ["gray"];
   return { mgc: M.channelData.slice(0, names.length).map(function (r, i) {
               return { channel: names[i], filter: r[0], scale: r[5], correlation: r[6] };
            }), warnings: warnings };
}

// The image's tiles, for findBackground (background.js), without a border of two tiles.
function backgroundTiles(image) {
   var T = BG_TILE, tiles = [], a = new Float32Array(T * T), n = T * T;
   for (var y = 2 * T; y + 3 * T <= image.height; y += T)
      for (var x = 2 * T; x + 3 * T <= image.width; x += T) {
         var t = { x: x, y: y, median: [], spread: [], top: [] };
         for (var c = 0; c < 3; ++c) {
            image.getSamples(a, new Rect(x, y, x + T, y + T), c);
            a.sort();
            var m = a[0] > 0 ? a[n >> 1] : 0;   // 0: no data in part of it
            t.median.push(m);
            t.spread.push(m - a[Math.floor(0.16 * n)]);
            t.top.push(a[Math.floor(0.99 * n)] - m);
         }
         tiles.push(t);
      }
   return tiles;
}

// Show the image with the same stretch in every channel, as AutoSTF's linked one.
function linkedStretch(v) {
   var image = v.image, level = 0, noise = 0;
   for (var c = 0; c < 3; ++c) {
      var m = image.median(new Rect, c, c);
      level += m / 3;
      noise += 1.4826 * image.MAD(m, new Rect, c, c) / 3;
   }
   var shadows = Math.max(0, level - 2.8 * noise);
   var row = [Math.mtf(0.25, level - shadows), shadows, 1, 0, 1];
   v.stf = [row, row, row, [0.5, 0, 1, 0, 1]];
}

// Calibrate the colours on the stars, with the background neutral in a patch of empty sky.
function calibrateColour(w, narrowband) {
   var v = w.mainView, image = v.image;
   if (image.numberOfNominalChannels != 3) return { skipped: "not a colour image" };
   if (!w.hasAstrometricSolution)
      throw new Error("the image has no astrometric solution: run ImageSolver on it too");
   var patch = findBackground(backgroundTiles(image));
   var rect = new Rect(patch.x, patch.y, patch.x + patch.size, patch.y + patch.size);
   function levels() { return [0, 1, 2].map(function (c) { return v.image.median(rect, c, c); }); }
   var S = new SpectrophotometricColorCalibration;   // broadband: Average Spiral Galaxy, SPFC's filters
   S.generateGraphs = false;   // the project would keep their window
   S.narrowbandMode = !!narrowband;
   if (narrowband) {
      S.whiteReferenceName = "Photon Flux";
      S.whiteReferenceSpectrum = "1,1.0,500,1.0,1000,1.0,1500,1.0,2000,1.0,2500,1.0";
      if (CFG.haWidth) {
         S.redFilterBandwidth = parseFloat(CFG.haWidth);
         S.greenFilterBandwidth = S.blueFilterBandwidth = parseFloat(CFG.oiiiWidth);
      }
   }
   S.backgroundUseROI = true;
   S.backgroundROIX0 = rect.x0;
   S.backgroundROIY0 = rect.y0;
   S.backgroundROIX1 = rect.x1;
   S.backgroundROIY1 = rect.y1;
   patch.before = levels();
   var log = logged(S, v, "SpectrophotometricColorCalibration");
   patch.after = levels();
   patch.white = S.whiteReferenceName;
   patch.factors = ["R", "G", "B"].map(function (c) {
      var m = new RegExp("W_" + c + " *: *([0-9.]+)").exec(log);
      return m ? m[1] : "?";
   });
   linkedStretch(v);
   return { spcc: patch };
}

// An image as sharpen.js takes it.
function channels(image) {
   var data = [], rect = new Rect(0, 0, image.width, image.height);
   for (var c = 0; c < image.numberOfNominalChannels; ++c) {
      var a = new Float32Array(image.width * image.height);
      image.getSamples(a, rect, c);
      data.push(a);
   }
   return { w: image.width, h: image.height, data: data };
}

// Whether BlurXTerminator has sharpened the image already, by its history.
function sharpenedBefore(v) {
   function has(steps, n) {
      for (var i = 0; i < n; ++i) {
         var p = steps.at(i);
         if (p.processId() == "BlurXTerminator" && !p.correct_only) return true;
      }
      return false;
   }
   return has(v.initialProcessing, v.initialProcessing.length)
       || has(v.processing, Math.min(v.historyIndex, v.processing.length));
}

// Sharpen with BlurXTerminator, with the settings that suit the image (sharpen.js). They are tried
// on copies of the image in memory; the image itself gets one run, with the settings chosen.
function sharpen(w) {
   var v = w.mainView, image = v.image;
   for (var c = 0; c < image.numberOfNominalChannels; ++c)
      if (image.median(new Rect, c, c) > 0.15) throw new Error("the image looks stretched; it must be linear");
   if (sharpenedBefore(v)) throw new Error("BlurXTerminator has sharpened this image already: undo that first");
   var want = { floor: parseFloat(CFG.minStar), cluster: CFG.cluster };
   ["stars", "halos", "nebula"].forEach(function (k) { if (CFG[k]) want[k] = parseFloat(CFG[k]); });
   var all = want.stars !== undefined && want.halos !== undefined && want.nebula !== undefined;

   progress(5, v.id + ": measuring its stars and sky");
   var P = shPrepare(channels(image)), count = 0;
   var auto = P.tileStars >= SH_PSF_STARS || !(P.fwhm > 0);
   function process(s) {
      var B = new BlurXTerminator;
      B.correct_only = false;
      B.sharpen_stars = s.stars;
      B.adjust_star_halos = s.halos;
      B.sharpen_nonstellar = s.nebula;
      B.auto_nonstellar_psf = auto;
      if (!auto) B.nonstellar_diameter = Math.min(8, P.fwhm);
      return B;
   }
   function trial(s) {
      progress(8 + 77 * Math.min(1, count++ / 16), v.id + ": trial " + count + ", stars " + s.stars + ", halos " + s.halos + ", nebula " + s.nebula);
      var t = new ImageWindow(image.width, image.height, image.numberOfNominalChannels, 32, true, image.numberOfNominalChannels == 3, "pyx_trial");
      try {
         t.mainView.beginProcess(UndoFlag.NoSwapFile);
         t.mainView.image.assign(image);
         t.mainView.endProcess();
         if (!process(s).executeOn(t.mainView, false)) throw new Error("BlurXTerminator failed");
         return channels(t.mainView.image);
      } finally {
         t.forceClose();
      }
   }
   var few = P.fit.length < SH_MIN_STARS || P.sky.length < 3;
   var found = all && few ? { stars: want.stars, halos: want.halos, nebula: want.nebula, trials: [], warnings: ["too few stars or too little sky to measure"] }
                          : shSearch(P, trial, want);
   if (!CFG.reportOnly) {
      progress(88, v.id + ": sharpening");
      if (!process(found).executeOn(v)) throw new Error("BlurXTerminator failed");
   }
   delete found.measured;
   found.before = { fwhm: P.fwhm, haze: P.haze };
   found.floor = want.floor;
   found.given = ["stars", "halos", "nebula"].filter(function (k) { return want[k] !== undefined; });
   found.psf = auto ? "automatic" : Math.min(8, P.fwhm).toFixed(2) + " pixels, as measured";
   found.tileStars = P.tileStars;
   found.applied = !CFG.reportOnly;
   var warnings = found.warnings;
   delete found.warnings;
   return { sharpen: found, warnings: warnings };
}

var STEPS = [];
if (CFG.solve) STEPS.push({ name: "ImageSolver", run: solve });
if (CFG.bxt) STEPS.push({ name: "BlurXTerminator, correct only", run: correctBlur });
if (CFG.haRemoval) STEPS.push({ name: "Ha removal", run: removeHa });
if (CFG.spfc) STEPS.push({ name: "SpectrophotometricFluxCalibration", run: calibrateFlux });
if (CFG.mgc) STEPS.push({ name: "MultiscaleGradientCorrection", run: correctGradients });
if (CFG.spcc) STEPS.push({ name: "SpectrophotometricColorCalibration", run: calibrateColour });
if (CFG.sharpen) STEPS.push({ name: "Sharpening", run: sharpen });

// Run the steps on a view. A step that fails throws, with everything done to the view undone.
function correct(target, res, tick) {
   var v = viewOf(target.view);
   if (!v || !v.isMainView) throw new Error("the project has no image " + target.view);
   var w = v.window, start = v.historyIndex;
   STEPS.forEach(function (step) {
      tick(target.view + ": " + step.name);
      var t0 = Date.now();
      try {
         var done = step.run(w, target.narrowband);
      } catch (e) {
         if (e.trials) res.trials = e.trials;
         var n = v.historyIndex - start;
         if (n > 0) w.undo(n);
         res.steps = res.steps.filter(function (s) { return s.view != target.view; });
         throw new Error(step.name + " on " + target.view + ": " + messageOf(e));
      }
      done.view = target.view;
      done.name = step.name;
      done.seconds = (Date.now() - t0) / 1000;
      res.steps.push(done);
   });
}

function main() {
   var res = { ok: false, added: [], steps: [], failed: [] };
   var targets = CFG.correct.slice(), done = 0;
   var count = CFG.add.length + (targets.length + (CFG.correctAdded ? CFG.add.length : 0)) * STEPS.length;
   function tick(label) { progress(5 + 85 * done++ / Math.max(count, 1), label); }
   function lastLog(log) { return log.toString().replace(/<[^>]*>/g, "").split("\n").slice(-40).join("\n"); }

   console.beginLog();
   try {
      CFG.add.forEach(function (a, n) {
         tick("adding " + a.id + " to the project");
         var id = addImage(n);
         res.added.push({ id: id, path: a.path, narrowband: a.narrowband });
         if (CFG.correctAdded) targets.push({ view: id, narrowband: a.narrowband });
      });
      if (CFG.mgc) {
         provideMARS();
         if (!CFG.spfc) targets.forEach(function (t) {
            var v = viewOf(t.view);
            if (v && !v.hasProperty("PCL:SPFC:ScaleFactors"))
               throw new Error(t.view + " has no flux calibration, which MGC needs: run SPFC on it too");
         });
      }
      if (targets.length && (CFG.solve || CFG.spfc || CFG.spcc)) res.gaia = configureGaia();
      targets.forEach(function (t) {
         try {
            correct(t, res, tick);
         } catch (e) {
            if (!CFG.keepGoing) throw e;
            res.failed.push({ view: t.view, error: messageOf(e), log: lastLog(console.endLog()) });
            console.beginLog();
         }
      });
      progress(92, CFG.reportOnly ? "done" : "saving the project");
      res.ok = true;
   } catch (e) {
      res.error = messageOf(e);
   }
   var log = console.endLog();
   if (!res.ok) res.log = lastLog(log);
   return res;
}

writeResult(main());
