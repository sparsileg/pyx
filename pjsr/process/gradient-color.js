// gradient-color.js — the process that corrects an image's gradients and colours, with the steps that
// come first: ImageSolver, correcting the optics' blur, Ha removal (dual-band images only),
// SpectrophotometricFluxCalibration, MultiscaleGradientCorrection, and SpectrophotometricColorCalibration
// with a linked stretch on screen. See core.js for how a process is run; ha-removal.js and
// background.js have the measuring. When one of its steps fails, the whole process is undone.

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

function correctBlur(w, target, settings) {
   var engine = engineOf("correct", settings.engine);
   if (!engine.make().executeOn(w.mainView)) throw new Error(engine.name + " failed");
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
// to apply, measured on the image (ha-removal.js). Around a bright red star, red counts only up
// to the level around it, so the star's own light stays and it doesn't turn into a dark hole.
function removeHa(w, target, settings) {
   var v = w.mainView, image = v.image;
   if (image.numberOfNominalChannels != 3) throw new Error("not a colour image");
   requireLinear(image);
   var r = reduced(image);
   var found = haWeights(r.data[0], r.data[1], r.data[2], r.w, r.h);
   function measure(c, data) {
      if (settings.haStrength) c.strength = settings.haStrength;
      else {
         c.chosen = haStrength(r.data[0], data, c.weight, r.w, r.h);
         c.strength = c.chosen.strength;
      }
      c.applied = Math.round(c.weight * c.strength * 10) / 1000;
   }
   measure(found.green, r.data[1]);
   measure(found.blue, r.data[2]);
   var all = channels(image);
   var stars = haRedStars(all.data[0], [{ data: all.data[1], applied: found.green.applied },
                                        { data: all.data[2], applied: found.blue.applied }], all.w, all.h);
   var red = "$T[0]";
   if (stars.length)
      red = "min($T[0], " + stars.map(function (s) {
         return "iif(rdist(" + s.x + "," + s.y + ") < " + s.radius + ", " + s.level.toFixed(7) + ", 1)";
      }).join(", ") + ")";
   function expression(c) { return "$T - (" + red + " - med($T[0]))*" + c.applied.toFixed(3); }
   var P = new PixelMath;
   P.expression = "$T";
   P.expression1 = expression(found.green);
   P.expression2 = expression(found.blue);
   P.useSingleExpression = false;
   P.createNewImage = false;
   P.rescale = false;
   P.truncate = true;
   if (!P.executeOn(v)) throw new Error("PixelMath failed");
   return { ha: found, redStars: stars.length };
}

function calibrateFlux(w, target, settings) {
   var narrowband = target.narrowband;
   if (!w.hasAstrometricSolution)
      throw new Error(w.mainView.id + " has no astrometric solution: run ImageSolver on it first");
   var S = new SpectrophotometricFluxCalibration;
   S.narrowbandMode = !!narrowband;
   S.generateGraphs = false;   // the project would keep its window, which opens empty ("No data")
   if (narrowband && target.haWidth) {
      S.grayFilterBandwidth = S.redFilterBandwidth = target.haWidth;
      S.greenFilterBandwidth = S.blueFilterBandwidth = target.oiiiWidth;
   }
   if (!S.executeOn(w.mainView)) throw new Error("SpectrophotometricFluxCalibration failed");
   return { filters: narrowband
               ? ["Ha " + S.redFilterWavelength.toFixed(1) + " nm, " + S.redFilterBandwidth + " nm wide",
                  "OIII " + S.greenFilterWavelength.toFixed(1) + " nm, " + S.greenFilterBandwidth + " nm wide"]
               : [S.redFilterName, S.greenFilterName, S.blueFilterName],
            catalog: S.catalogId };
}

// Correct the gradients against the MARS survey, with the scale factors MGC finds itself.
function correctGradients(w, target, settings) {
   var narrowband = target.narrowband;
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
   M.gradientScale = settings.mgcScale;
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
function calibrateColour(w, target, settings) {
   var narrowband = target.narrowband;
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
      if (target.haWidth) {
         S.redFilterBandwidth = target.haWidth;
         S.greenFilterBandwidth = S.blueFilterBandwidth = target.oiiiWidth;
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

PROCESSES["gradient-color"] = {
   needs: function (s) { return { gaia: s.solve || s.spfc || s.spcc, mars: s.mgc }; },
   run: function (w, target, settings, say) {
      var v = w.mainView, results = [];
      if (settings.mgc && !settings.spfc && !v.hasProperty("PCL:SPFC:ScaleFactors"))
         throw new Error(v.id + " has no flux calibration, which MGC needs: run SPFC on it too");
      var steps = [
         { on: settings.solve, name: "ImageSolver", run: solve },
         { on: settings.correctBlur, name: engineOf("correct", settings.engine).name + ", correct only", run: correctBlur },
         { on: settings.haRemoval, name: "Ha removal", run: removeHa, dual: true },
         { on: settings.spfc, name: "SpectrophotometricFluxCalibration", run: calibrateFlux },
         { on: settings.mgc, name: "MultiscaleGradientCorrection", run: correctGradients },
         { on: settings.spcc, name: "SpectrophotometricColorCalibration", run: calibrateColour }
      ].filter(function (s) { return s.on; });
      steps.forEach(function (step, n) {
         say(n / steps.length, step.name);
         var t0 = Date.now(), done;
         if (step.dual && !target.narrowband) done = { skipped: "the image is broadband" };
         else
            try {
               done = step.run(w, target, settings);
            } catch (e) {
               throw new Error(step.name + ": " + messageOf(e));
            }
         done.name = step.name;
         done.seconds = (Date.now() - t0) / 1000;
         results.push(done);
      });
      return { results: results, changed: true };
   }
};
