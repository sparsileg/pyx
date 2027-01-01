// core.js — what every process on a PixInsight project's images shares, and the runner that takes a
// batch of them through, each step on its own image. It is run by pis_project_job (lib/pi-common.sh) in a PixInsight that
// has the project loaded. Not runnable on its own: the wrapper puts these in one script, in
// this order: "#engine v8", a line defining CFG, slot1-databases.js (configureGaia, provideMARS), the
// measuring code (ha-removal.js, background.js, halos.js, sharpen.js, noise.js), engines.js, this file, the
// processes (in process/), and run-batch.js, which calls main(). CFG is the job lib/batch.py writes:
//   { add: [{ id, path, ...target }],     image files to put in the project first, each as a clone named id (or
//                                         id1, id2... when the project has an image of that name);
//                                         open-images.js has opened them
//     steps: [{ process, title, settings, target, makes }],   run in this order;
//                                         target: { view, narrowband, haWidth, oiiiWidth, object }, the
//                                         project's image it works on: the widths are in nm, or absent:
//                                         PixInsight's; object: "nebula", "galaxy" or "cluster". A step
//                                         without a target is run on each added image;
//                                         makes: the names of the images it adds, if any
//     count, runBy, resultPath, progressPath }
//                                         position, of count: a step's place in the list the run shows (absent: no
//                                         list). What happens goes in progressPath + ".events", see note()
//
// A process is an entry of PROCESSES, under its name in processes.json, which has its title and its
// settings with their defaults, limits and command-line options:
//   needs(settings)                    the databases it uses: { gaia, mars }
//   run(w, target, settings, say)      does it on the window w's image, or throws; say(part, label) shows
//                                      how far it is (part from 0 to 1). It returns { results, changed,
//                                      created }: what to report (each { name, seconds, ... }), whether
//                                      it changed the project, and the names of the images it made
// It must leave nothing on screen or in the project but its result. An image where it throws is put
// back as it was before that step; the later steps on that image, and on the images the step would have
// made, are left out, and the other steps go on.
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

// Tell of something that happened, for the log and for the list of steps on pyx's job card: the wrapper passes
// on each new line of this file (pis_relay_events in lib/pi-common.sh). The file is written anew each time, always
// with the same lines first, so reading it halfway only means reading the rest later.
var events = [];
function note() {
   if (!CFG.progressPath) return;
   for (var i = 0; i < arguments.length; ++i) events.push(String(arguments[i]).replace(/\s*\n\s*/g, " "));
   var f = new File;
   f.createForWriting(CFG.progressPath + ".events");
   f.outTextLn(events.join("\n"));
   f.close();
}

// Tell how a step stands: running, ok, failed or left (not run, after a failure). how: the same in words.
function noteStep(step, state, how, why) {
   if (!step.position) return;
   note("@step " + step.position + " " + state,
        (CFG.count > 1 ? "step " + step.position + " of " + CFG.count + " " : "") + how + ": " +
        step.target.view + ": " + step.title + (why ? ": " + why : ""));
}

function spent(since) {
   var s = Math.round((Date.now() - since) / 1000);
   return s < 60 ? s + " s" : Math.floor(s / 60) + " min " + s % 60 + " s";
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

// What halo removal took out of an image, for star removal: as hlRecord in halos.js gives it, or null.
var HALOS_PROPERTY = "PYX:Halos";
function halosOut(v) {
   return v.hasProperty(HALOS_PROPERTY) ? JSON.parse(v.propertyValue(HALOS_PROPERTY)) : null;
}

function keep(v, property, value) {
   v.setPropertyValue(property, JSON.stringify(value), PropertyType.UTF8String, PropertyAttribute.Storable | PropertyAttribute.Permanent);
}

// Say what the script does next to an image: the history has that as "Script", with the script's file
// name and these parameters: step, more ({ name: value }), who ran it and when.
function nameStep(step, more) {
   Parameters.clear();   // those of an earlier step
   Parameters.set("step", step);
   for (var p in more) Parameters.set(p, more[p]);
   Parameters.set("run_by", CFG.runBy);
   Parameters.set("time", new Date().toISOString());
}

// Change an image to what is in data, as one state of its history, named as above.
function putChannels(v, data, step, more) {
   nameStep(step, more);
   var rect = new Rect(0, 0, v.image.width, v.image.height);
   v.beginProcess();
   data.forEach(function (a, c) { v.image.setSamples(a, rect, c); });
   v.endProcess();
}

// Run one step, adding to res what it did. Returns whether it worked.
function runStep(step, res, tick) {
   var target = step.target, v = viewOf(target.view), start = 0;
   var open = ImageWindow.windows.map(function (w) { return w.mainView.id; });
   console.beginLog();
   try {
      if (!v || !v.isMainView) throw new Error("the project has no image " + target.view);
      start = v.historyIndex;
      tick(0, step.title);
      var done = PROCESSES[step.process].run(v.window, target, step.settings, tick);
      done.results.forEach(function (r) {
         r.view = target.view;
         r.process = step.process;
         res.steps.push(r);
      });
      res.changed = res.changed || done.changed;
      res.created = res.created.concat(done.created || []);
      console.endLog();
      return true;
   } catch (e) {
      var log = console.endLog().toString().replace(/<[^>]*>/g, "").split("\n").slice(-40).join("\n");
      ImageWindow.windows.forEach(function (w) { if (open.indexOf(w.mainView.id) < 0) w.forceClose(); });
      if (v && v.historyIndex > start) v.window.undo(v.historyIndex - start);
      res.failed.push({ view: target.view, process: step.process, title: step.title, error: messageOf(e), log: log,
                        trials: e.trials, left: [] });
      return false;
   }
}

// Run the steps in order. After a failure, the steps that would build on what it left undone are
// left out, and listed with it.
function runSteps(steps, res, at) {
   var stopped = {};   // by image: the failure its steps are left out for
   steps.forEach(function (step, n) {
      var view = step.target.view, why = stopped[view];
      if (why) {
         why.left.push(step.title + " on " + view);
         noteStep(step, "left", "not run");
      } else {
         var since = Date.now(), last = step.title;
         noteStep(step, "running", "started");
         if (runStep(step, res, function (part, label) {
            at(n + Math.min(1, part), view + ": " + label);
            if (label != last && step.position) note("  " + label);
            last = label;
         })) noteStep(step, "ok", "done in " + spent(since));
         else {
            why = stopped[view] = res.failed[res.failed.length - 1];
            noteStep(step, "failed", "failed after " + spent(since), why.error);
         }
      }
      if (why) (step.makes || []).forEach(function (id) { stopped[id] = why; });
   });
}

function main() {
   var res = { ok: false, changed: false, added: [], created: [], steps: [], failed: [] };
   var adds = CFG.add.length, added = [], steps = CFG.steps.filter(function (s) { return s.target; });
   var forAdded = CFG.steps.filter(function (s) { return !s.target; });
   var count = adds + adds * forAdded.length + steps.length;
   function at(done, label) { progress(5 + 87 * done / Math.max(count, 1), label); }
   try {
      CFG.add.forEach(function (a, n) {
         at(n, "adding " + a.id + " to the project");
         if (CFG.count) note("adding " + a.id + " to the project");
         var id = addImage(n), t = {};
         for (var k in a) t[k] = a[k];
         t.view = id;
         res.added.push({ id: id, path: a.path });
         res.changed = true;
         added.push(t);
      });
      added.forEach(function (t) {
         forAdded.forEach(function (s) {
            steps.push({ process: s.process, title: s.title, settings: s.settings, target: t });
         });
      });
      var needs = {};
      steps.forEach(function (s) {
         var n = PROCESSES[s.process].needs(s.settings);
         for (var k in n) needs[k] = needs[k] || n[k];
      });
      if (needs.mars) provideMARS();
      if (needs.gaia) res.gaia = configureGaia();
      runSteps(steps, res, function (done, label) { at(adds + done, label); });
      progress(94, res.changed ? "saving the project" : "done");
      if (res.changed && CFG.count) note("saving the project");
      res.ok = true;
   } catch (e) {
      res.error = messageOf(e);
   }
   return res;
}
