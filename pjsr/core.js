// core.js — what every process on a PixInsight project's images shares, and the runner that takes a
// batch of them over a set of images. It is run by pis_project_job (lib/pi-common.sh) in a PixInsight that
// has the project loaded. Not runnable on its own: the wrapper puts these in one script, in
// this order: "#engine v8", a line defining CFG, slot1-databases.js (configureGaia, provideMARS), the
// measuring code (ha-removal.js, background.js, sharpen.js, noise.js), engines.js, this file, the
// processes (in process/), and run-batch.js, which calls main(). CFG is the job lib/batch.py writes:
//   { add: [{ id, path, ...target }],     image files to put in the project first, each as a clone named id (or
//                                         id1, id2... when the project has an image of that name);
//                                         open-images.js has opened them
//     targets: [{ view, narrowband, haWidth, oiiiWidth, object }],   the project's images to work on;
//                                         the widths are in nm, or absent: PixInsight's; object:
//                                         "nebula", "galaxy" or "cluster"
//     processAdded: true,                 the added images are targets too
//     steps: [{ process, settings }],     in the order to run them on each image
//     runBy, resultPath, progressPath }
//
// A process is an entry of PROCESSES, under its name in processes.json, which has its title and its
// settings with their defaults, limits and command-line options:
//   needs(settings)                    the databases it uses: { gaia, mars }
//   run(w, target, settings, say)      does it on the window w's image, or throws; say(part, label) shows
//                                      how far it is (part from 0 to 1). It returns { results, changed,
//                                      created }: what to report (each { name, seconds, ... }), whether
//                                      it changed the project, and the names of the images it made
// It must leave nothing on screen or in the project but its result. An image where it throws is put
// back as it was before that step, the image's later steps are left out, and the other images go on.
// The runner writes a JSON result to CFG.resultPath; the wrapper keeps the saved project only
// when something in it changed.

#define SETTINGS_MODULE "pyx"
#define TITLE "pyx"
#include <pjsr/astrometry/ImageSolverEngine.js>

var PROCESSES = {};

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

// Run a process on a view; its output, which is only on the console, is returned. Throws when it
// fails. The runner's log goes on after it.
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

// An image, or the part of it in rect, as the measuring code takes it.
function channels(image, rect) {
   rect = rect || new Rect(0, 0, image.width, image.height);
   var data = [];
   for (var c = 0; c < image.numberOfNominalChannels; ++c) {
      var a = new Float32Array(rect.width * rect.height);
      image.getSamples(a, rect, c);
      data.push(a);
   }
   return { w: rect.width, h: rect.height, data: data };
}

function looksStretched(image) {
   for (var c = 0; c < image.numberOfNominalChannels; ++c)
      if (image.median(new Rect, c, c) > 0.15) return true;
   return false;
}

function requireLinear(image) {
   if (looksStretched(image)) throw new Error("the image looks stretched; it must be linear");
}

// Run a process on an image held in memory ({ w, h, data }), leaving that as it is; returns the
// result in the same form.
function trialOf(process, image, name) {
   var n = image.data.length, t = new ImageWindow(image.w, image.h, n, 32, true, n == 3, "pyx_trial");
   try {
      var v = t.mainView, rect = new Rect(0, 0, image.w, image.h);
      v.beginProcess(UndoFlag.NoSwapFile);
      image.data.forEach(function (a, c) { v.image.setSamples(a, rect, c); });
      v.endProcess();
      if (!process.executeOn(v, false)) throw new Error(name + " failed");
      return channels(v.image);
   } finally {
      t.forceClose();
   }
}

// The kinds of work in ENGINES that have been done on an image, each with its tool's name, by the
// image's history, and for a copy pyx made, the history of the image it was made from.
var DONE_PROPERTY = "PYX:Done";
function workDone(v) {
   var done = v.hasProperty(DONE_PROPERTY) ? JSON.parse(v.propertyValue(DONE_PROPERTY)) : {};
   function look(steps, n) {
      for (var i = 0; i < n; ++i)
         for (var kind in ENGINES)
            for (var key in ENGINES[kind])
               if (ENGINES[kind][key].did(steps[i])) done[kind] = ENGINES[kind][key].name;
   }
   look(v.initialProcessing, v.initialProcessing.length);
   look(v.processing, Math.min(v.historyIndex, v.processing.length));
   return done;
}

// Run the job's steps on the target, adding to res what they did.
function processImage(target, res, tick) {
   for (var n = 0; n < CFG.steps.length; ++n) {
      var step = CFG.steps[n], title = step.title, v = viewOf(target.view), start = 0;
      var open = ImageWindow.windows.map(function (w) { return w.mainView.id; });
      console.beginLog();
      try {
         if (!v || !v.isMainView) throw new Error("the project has no image " + target.view);
         start = v.historyIndex;
         tick(n, 0, title);
         var done = PROCESSES[step.process].run(v.window, target, step.settings, function (part, label) { tick(n, part, label); });
         done.results.forEach(function (r) {
            r.view = target.view;
            r.process = step.process;
            res.steps.push(r);
         });
         res.changed = res.changed || done.changed;
         res.created = res.created.concat(done.created || []);
         console.endLog();
      } catch (e) {
         var log = console.endLog().toString().replace(/<[^>]*>/g, "").split("\n").slice(-40).join("\n");
         ImageWindow.windows.forEach(function (w) { if (open.indexOf(w.mainView.id) < 0) w.forceClose(); });
         if (v && v.historyIndex > start) v.window.undo(v.historyIndex - start);
         res.failed.push({ view: target.view, process: step.process, title: title, error: messageOf(e), log: log, trials: e.trials,
                           left: CFG.steps.slice(n + 1).map(function (s) { return s.title; }) });
         return;
      }
   }
}

function main() {
   var res = { ok: false, changed: false, added: [], created: [], steps: [], failed: [] };
   var targets = CFG.targets.slice(), adds = CFG.add.length;
   var count = adds + (targets.length + (CFG.processAdded ? adds : 0)) * CFG.steps.length;
   function at(done, label) { progress(5 + 87 * done / Math.max(count, 1), label); }
   try {
      CFG.add.forEach(function (a, n) {
         at(n, "adding " + a.id + " to the project");
         var id = addImage(n), t = {};
         for (var k in a) t[k] = a[k];
         t.view = id;
         res.added.push({ id: id, path: a.path });
         res.changed = true;
         if (CFG.processAdded) targets.push(t);
      });
      var needs = {};
      if (targets.length) CFG.steps.forEach(function (s) {
         var n = PROCESSES[s.process].needs(s.settings);
         for (var k in n) needs[k] = needs[k] || n[k];
      });
      if (needs.mars) provideMARS();
      if (needs.gaia) res.gaia = configureGaia();
      targets.forEach(function (t, i) {
         processImage(t, res, function (n, part, label) {
            at(adds + i * CFG.steps.length + n + Math.min(1, part), t.view + ": " + label);
         });
      });
      progress(94, res.changed ? "saving the project" : "done");
      res.ok = true;
   } catch (e) {
      res.error = messageOf(e);
   }
   return res;
}
