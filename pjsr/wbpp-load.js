// wbpp-load.js — load a set of files into WBPP and run it. Part of pi-wbpp.sh, which puts
// "#engine v8", "var CFG = {...};", the #include of WBPP's BPP-Main.js and slot1-databases.js
// above this file.
//
// WBPP's automation parameters can't set cosmetic correction or drizzle per group, so this
// replaces the few BPP functions that read the command line and lets WBPP do the rest.
//
// CFG.mode: "run" executes WBPP, "gui" opens its window with the files loaded, "check" only
// reports the groups.

function writeJSON(path, obj) {
   var f = new File;
   f.createForWriting(path);
   f.outTextLn(JSON.stringify(obj));
   f.close();
}

function writeProgress(pct, label) {
   if (!CFG.progressPath) return;
   try {
      var f = new File;
      f.createForWriting(CFG.progressPath);
      f.outTextLn(Math.round(pct) + " " + label);
      f.close();
   } catch (e) {}
}

// Every new light group: Automatic cosmetic correction off, template set ("apply to all").
var defaultCC = FrameGroup.prototype.setDefaultCosmeticCorrectionData;
FrameGroup.prototype.setDefaultCosmeticCorrectionData = function () {
   defaultCC.call(this);
   if (this.imageType == ImageType.Light) {
      this.ccData.enabled = false;
      this.ccData.CCTemplate = CFG.template;
   }
};

// Every light group that can drizzle: drizzle enabled with the configured settings, or off when
// CFG.drizzle.scale is 0. WBPP
// sets a group's drizzle data in several places, so it is set again after each of them; in
// the window (--gui) only until the files are loaded, so that it can still be changed there.
var forceDrizzle = true;
function applyDrizzle(g) {
   if (!forceDrizzle || g.imageType != ImageType.Light || !g.isDrizzleAvailable()) return;
   g.drizzleData.enabled = CFG.drizzle.scale > 0;
   if (!g.drizzleData.enabled) return;
   g.drizzleData.scale = CFG.drizzle.scale;
   g.drizzleData.dropShrink = CFG.drizzle.dropShrink;
   g.drizzleData.function = DrizzleIntegration.Kernel_Square;
}
["setDrizzleDataDefaults", "setDrizzleData", "isDrizzleEnabled"].forEach(function (name) {
   var original = FrameGroup.prototype[name];
   FrameGroup.prototype[name] = function () {
      if (name == "isDrizzleEnabled") applyDrizzle(this);
      var r = original.apply(this, arguments);
      if (name != "isDrizzleEnabled") applyDrizzle(this);
      return r;
   };
});

// Gradient correction of the local normalization references (CFG.gradient). WBPP has one dual
// narrowband setting for the whole run; here each group gets its own, by its filter, while WBPP
// works on it. (In the window, --gui, ticking WBPP's own box still turns it on for the others.)
// WBPP goes on without a correction it can't make, so what became of each group is kept.
var DUAL_BAND = /^(duo|.*(extreme|enhance|ultimate|nbz).*|alp-?t.*)$/i;
function isDualBand(g) { return g.isCFA === true && DUAL_BAND.test(String(g.filter || "").trim()); }
function groupName(g) { return (g.filter || "no filter") + " " + g.exposureTime + "s"; }
var gradientDone = [];
if (CFG.gradient) {
   ["correct", "channelsOf"].forEach(function (name) {
      var original = WBPPGradientCorrection.prototype[name];
      WBPPGradientCorrection.prototype[name] = function (group) {
         var e = this.engine, setting = e.localNormalizationDualNarrowband;
         e.localNormalizationDualNarrowband = setting || isDualBand(group);
         try {
            var r = original.apply(this, arguments);
            if (name == "correct")
               gradientDone.push({ of: group, corrected: true, detail: r.cached ? "from WBPP's cache"
                  : (r.channelData || []).map(function (c) {
                       return c.filter + ": correlation " + c.correlation.toFixed(3);
                    }).join(", ") });
            return r;
         } catch (x) {
            if (name == "correct")
               gradientDone.push({ of: group, corrected: false, detail: String((x && x.message) || x) });
            throw x;
         } finally {
            e.localNormalizationDualNarrowband = setting;
         }
      };
   });
}

// Turn the correction on in WBPP; throws when this PixInsight can't do it at all.
function setUpGradientCorrection(engine) {
   configureGaia();
   provideMARS();
   var problem = WBPPGradientCorrection.unavailabilityReason() || WBPPGradientCorrection.marsUnavailabilityReason();
   if (problem) throw new Error("the gradient correction is not possible: " + problem);
   var width = CFG.gradient;
   engine.localNormalization = true;
   engine.localNormalizationGradientCorrection = true;
   engine.localNormalizationGradientReferences = "";   // MARS for every group
   engine.localNormalizationFluxCalibration = width.ha
      ? JSON.stringify({ Ha: { bandwidth: width.ha }, OIII: { bandwidth: width.oiii } }) : "";
}

// What became of each group's correction, those WBPP never got to included.
function gradientResults(ops) {
   var results = gradientDone.map(function (d) {
      return { group: groupName(d.of), corrected: d.corrected, detail: d.detail };
   });
   ops.forEach(function (op) {
      if (!/gradient correction/i.test(op.name || "")) return;
      if (gradientDone.some(function (d) { return d.of === op.group; })) return;
      results.push({ group: op.group ? groupName(op.group) : "?", corrected: false,
                     detail: op.statusMessage || "WBPP did not get to it" });
   });
   if (!results.length)
      results.push({ group: "all groups", corrected: false, detail: "WBPP had no local normalization reference to correct" });
   return results;
}

// Progress: the operation of WBPP's queue it's on, by name. The percentage counts operations;
// pi-wbpp.sh's bar follows its time estimate instead where it has one. The label leaves the
// count out: operations differ hugely in length, so "5/32" stalls while the bar moves.
var executeTask = OperationQueue.prototype.executeTask;
OperationQueue.prototype.executeTask = function (index) {
   var op = this.operations[index] && this.operations[index].operation;
   var n = this.operations.length;
   writeProgress(100 * index / n, op && op.name ? op.name.trim() : "working");
   executeTask.call(this, index);
};

// The memory ImageIntegration may use. WBPP lets it take 75% of what is available, beside what
// PixInsight already holds and the images it makes, and a large set of frames then uses up the
// computer's. Here it leaves some free: a tenth of all memory, where Linux systems start to stop
// programs, and 6 GiB for the rest. With less memory it works in smaller pieces, to the same result.
// It is set between WBPP's look in its execution cache, whose key has WBPP's own limit in it, and the
// run: WBPP calls flushProcessContainer() there, but doesn't hand it the instance.
function integrationMemoryLimit(meminfo) {
   var kb = function (name) { return Number((new RegExp("^" + name + ":\\s*(\\d+)", "m").exec(meminfo) || [])[1]); };
   var available = kb("MemAvailable"), reserve = kb("MemTotal") / 10 + 6 * 1024 * 1024;
   if (!(available > 0 && reserve > 0)) return 0.75;   // not known: as WBPP has it
   return Math.max(0.1, Math.min(0.75, Math.floor(100 * (available - reserve) / available) / 100));
}
var nextIntegration = null;
ImageIntegration = new Proxy(ImageIntegration, {
   construct: function (Original, args) { return nextIntegration = new Original(...args); }
});
function limitIntegrationMemory() {
   var pipeline = engine.pipelineManager, flush = pipeline.flushProcessContainer;
   pipeline.flushProcessContainer = function () {
      if (nextIntegration) {
         try {
            var limit = integrationMemoryLimit(File.readTextFile("/proc/meminfo"));
            nextIntegration.autoMemoryLimit = limit;
            console.noteln("* ImageIntegration may use " + Math.round(100 * limit) + "% of the available memory");
         } catch (e) {
            console.warningln("** Warning: ImageIntegration's memory limit is WBPP's own: " + e);
         }
         nextIntegration = null;
      }
      return flush.apply(this, arguments);
   };
}

// The light groups WBPP integrates.
function lightGroups() {
   return engine.groupsManager.groupsForMode(BPP.GroupingMode.POST).filter(function (g) {
      return g.imageType == ImageType.Light;
   });
}

// The image name a group's master gets in a project (pi-wbpp.sh --to-project): its filter.
function imageName(g) {
   var id = String(g.filter || "").trim().replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
   if (id == "" || id == "NoFilter") return "master";
   return /^[0-9]/.test(id) ? "_" + id : id;
}

// Each light group's autocropped master of this run, for pi-wbpp.sh --to-project: the drizzled
// one, else the one that isn't. (With separate RGB masters, only the group that combines them.)
function mastersToAdd() {
   return lightGroups().filter(function (g) {
      return [BPP.AssociatedChannel.R, BPP.AssociatedChannel.G, BPP.AssociatedChannel.B]
                .indexOf(g.associatedRGBchannel) < 0;
   }).map(function (g) {
      var m = { group: groupName(g), id: imageName(g), narrowband: isDualBand(g), path: "", kind: "" };
      [[BPP.MasterType.DRIZZLE, "drizzle " + CFG.drizzle.scale + "x, autocrop"],
       [BPP.MasterType.MASTER_LIGHT, "autocrop"]].forEach(function (c) {
         var path = g.getMasterFileName(c[0], BPP.MasterVariant.CROPPED);
         if (!m.path && path && File.exists(path)) { m.path = path; m.kind = c[1]; }
      });
      return m;
   });
}

function groupsSummary(engine) {
   return engine.groupsManager.groupsForMode(BPP.GroupingMode.PRE).map(function (g) {
      var kw = g.keywords || {};
      return {
         type: ["bias", "dark", "flat", "light"][BPP.imageTypeIndex(g.imageType)],
         filter: g.filter, exposure: g.exposureTime, frames: g.fileItems.length,
         master: g.hasMaster === true,
         keywords: Object.keys(kw).map(function (k) { return k + "=" + kw[k]; }).join(" "),
         cc: g.imageType == ImageType.Light ? (g.ccData.CCTemplate || "automatic") : "",
         cfa: g.isCFA === true
      };
   });
}

var loaded = null;

runsInAutomationMode = function () { return true; };
getTestFile = function () { return false; };
parseCommandLineParameters = function (engine) {
   engine.parametersManager.setDefaultParameters();
   // setDefaultParameters() turned automation mode off. Off, BPPmain's next step,
   // importParameters(), loads the settings WBPP stored when it was last used in a window,
   // its frame groups included, and those files would be added to ours (in a PixInsight
   // with a window, which reads those settings). On, it starts from the defaults.
   engine.automationMode = true;
   return { doPerform: CFG.mode == "run", dottedParams: {} };
};
parseFileParameters = function (engine) {
   // WBPP's dialog loop can come back here: the files are loaded once.
   if (loaded) return;
   try {
      var icon = ProcessInstance.fromIcon(CFG.template);
      if (icon == null || !(icon instanceof CosmeticCorrection))
         throw new Error("no CosmeticCorrection process icon named '" + CFG.template + "' in " + CFG.icons);

      // setDefaultParameters() turned automation mode off: without it WBPP ends a run by
      // showing its report windows, which nobody can close in a hidden PixInsight.
      engine.automationMode = CFG.mode != "gui";
      engine.groupingKeywordsEnabled = true;
      CFG.keywords.forEach(function (k) { engine.keywords.add(k, BPP.KeywordMode.PRE); });

      if (CFG.gradient) setUpGradientCorrection(engine);
      limitIntegrationMemory();

      engine.groupsManager.clear();   // only our files, whatever was loaded before
      loaded = { ok: true, added: 0, failed: [], groups: [] };
      CFG.files.forEach(function (path) {
         var r = engine.addFile(path);
         if (r.success) ++loaded.added;
         else loaded.failed.push(path + ": " + r.message);
      });
      if (CFG.outputDir) engine.outputDirectory = CFG.outputDir;
      var post = lightGroups();
      loaded.drizzle = post.map(function (g) {
         var d = g.drizzleData;
         return g.filter + " " + g.exposureTime + "s: " + (g.isDrizzleEnabled()
            ? "scale " + d.scale + ", drop shrink " + d.dropShrink + ", function " + (d.function == DrizzleIntegration.Kernel_Square ? "Square" : d.function) : "off");
      });
      if (CFG.gradient) {
         var flux = WBPPGradientCorrection.fluxCalibrationFromText(engine.localNormalizationFluxCalibration);
         loaded.gradient = post.map(function (g) {
            var c = engine.gradientCorrection.channelsOf(g, g.isCFA === true);
            return groupName(g) + ": " + (c.error || c.channels.join(", ")
               + (c.dualNarrowband ? " (Ha " + flux.Ha.bandwidth + " nm, OIII " + flux.OIII.bandwidth + " nm)" : ""));
         });
      }
      loaded.groups = groupsSummary(engine);
      loaded.images = post.map(function (g) { return { group: groupName(g), id: imageName(g), narrowband: isDualBand(g) }; });
      // for pi-wbpp.sh's time estimate
      var first = post.length ? post[0] : null;
      loaded.estimate = {
         width: first && first.size ? first.size.width : 0,
         height: first && first.size ? first.size.height : 0,
         localNormalization: engine.localNormalization === true,
         gradient: engine.localNormalizationGradientCorrection === true,
         drizzleScale: CFG.drizzle.scale,
         post: post.map(function (g) { return { frames: g.fileItems.length, drizzle: g.isDrizzleEnabled() }; })
      };

      if (CFG.mode == "gui") forceDrizzle = false;
      engine.parametersManager.saveSettings = function () {};   // keep the stored WBPP settings
      writeJSON(CFG.loadedPath, loaded);
      writeProgress(0, "loaded " + loaded.added + " files");
   } catch (e) {
      writeJSON(CFG.loadedPath, { ok: false, error: String(e.message || e) });
      throw e;
   }
};

if (CFG.mode == "check") StackDialog.prototype.execute = function () { return false; };

var result = { ok: false };
try {
   BPPmain(false, BPP.Version.WBPP_ID, BPP.Version.WBPP_TITLE,
           BPP.Version.WBPP_SETTINGS_KEY_BASE, BPP.Version.WBPP_VERSION);
   if (CFG.mode == "run") {
      var ops = engine.operationQueue.operations.map(function (o) { return o.operation; });
      result.failedSteps = ops.filter(function (op) {
         return op.status == OperationBlockStatus.FAILED;
      }).map(function (op) { return op.name ? op.name.trim() : "?"; });
      if (CFG.gradient) result.gradient = gradientResults(ops);
      result.steps = ops.length;
      result.drizzleScale = CFG.drizzle.scale;
      result.masters = mastersToAdd();
      result.log = engine.logsFileName || "";
      result.ok = Runtime.jsScriptResult !== false && ops.length > 0;
      if (!result.ok) result.error = ops.length ? "WBPP stopped with an error" : "WBPP did not start";
   } else
      result.ok = true;
} catch (e) {
   result.error = String(e.message || e);
}
writeJSON(CFG.resultPath, result);
