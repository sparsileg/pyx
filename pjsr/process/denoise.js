// process/denoise.js — the process that takes out noise, as much of it as leaves faint stars and nebula
// (measured by ../noise.js, on copies in memory); the image itself gets one run. See core.js for how a
// process is run.

var DENOISE_CROP = 3072;   // the trials are on the middle of a larger image

PROCESSES["denoise"] = {
   needs: function () { return {}; },
   run: function (w, target, settings, say) {
      var t0 = Date.now(), v = w.mainView, image = v.image, engine = engineOf("denoise", settings.engine), before = workDone(v);
      var colour = image.numberOfNominalChannels == 3;
      requireLinear(image);
      if (before.denoise) throw new Error(before.denoise + " has been run on this image already: undo that first");
      function given(k) { return typeof settings[k] == "number" ? settings[k] : undefined; }
      var want = { strength: settings.strength, intensity: given("intensity"), color: given("color") }, notes = [], warnings = [];
      var all = want.intensity !== undefined && (want.color !== undefined || !colour);
      function make(s) { return engine.make({ intensity: s.intensity, color: s.color, colour: colour }); }
      function percent(x) { return Math.round(100 * x) + "%"; }

      var found = { intensity: want.intensity, color: want.color === undefined ? 0 : want.color };
      if (!all || settings.reportOnly) {
         say(0, "measuring its noise");
         var cw = Math.min(image.width, DENOISE_CROP), ch = Math.min(image.height, DENOISE_CROP);
         var x0 = (image.width - cw) >> 1, y0 = (image.height - ch) >> 1, runs = 0;
         var N = nrPrepare(channels(image, new Rect(x0, y0, x0 + cw, y0 + ch)));
         found = nrSearch(N, function (part, s) {
            say(0.05 + 0.85 * Math.min(1, runs / 10), "noise reduction trial " + (Math.floor(runs / 2) + 1) + ", intensity " + s.intensity + (colour ? ", color " + s.color : ""));
            ++runs;
            return trialOf(make(s), part, engine.name);
         }, want);
         warnings = found.warnings;
         notes.push("left of made-up faint stars, gray nebula" + (colour ? " and red nebula" : "") + ", and of the image's noise:");
         found.trials.forEach(function (t) {
            var short = [];
            if (!t.faintOk && want.intensity === undefined) short.push("too little faint light");
            if (!t.redOk && want.color === undefined) short.push("too little red");
            notes.push("  intensity " + t.intensity + (colour ? ", color " + t.color : "") + ": stars " + percent(t.star) + ", gray " + percent(t.gray) +
                       (colour ? ", red " + percent(t.red) : "") + "; noise " + percent(t.noise) +
                       (colour ? " (red / green / blue " + t.channels.map(percent).join(" / ") + ")" : "") +
                       (t === found.chosen ? "; chosen" : short.length ? "; " + short.join(", ") : ""));
         });
         if (!all) notes.push("asked for (" + settings.strength + "): at least " + percent(NR_KEEP[settings.strength].faint) + " of the stars and gray" +
                              (colour ? ", " + percent(NR_KEEP[settings.strength].red) + " of the red" : ""));
      }
      if (!settings.reportOnly) {
         say(0.92, "noise reduction");
         if (!make(found).executeOn(v)) throw new Error(engine.name + " failed");
      }
      var summary = "intensity " + found.intensity + (colour ? ", color " + found.color : "") +
                    (found.chosen ? "; " + percent(found.chosen.noise) + " of the noise left" : "");
      notes.push((settings.reportOnly ? "would use " : "used ") + summary);
      return { changed: !settings.reportOnly, results: [{
         name: "Noise reduction (" + engine.name + ")", seconds: (Date.now() - t0) / 1000, summary: summary, notes: notes, warnings: warnings,
         denoise: { intensity: found.intensity, color: found.color } }] };
   }
};
