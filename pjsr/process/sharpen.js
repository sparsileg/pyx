// process/sharpen.js — the process that sharpens an image, with the settings that suit it (found by
// ../sharpen.js). They are tried on copies of the image in memory; the image itself gets one run,
// with the settings chosen. See core.js for how a process is run.

PROCESSES["sharpen"] = {
   needs: function () { return {}; },
   run: function (w, target, settings, say) {
      var t0 = Date.now(), v = w.mainView, engine = engineOf("sharpen", settings.engine), before = workDone(v);
      requireLinear(v.image);
      if (before.sharpen) throw new Error(before.sharpen + " has sharpened this image already: undo that first");
      var want = { floor: settings.minStar, cluster: target.object == "cluster" }, names = ["stars", "halos", "nebula"];
      names.forEach(function (k) { if (typeof settings[k] == "number") want[k] = settings[k]; });
      var given = names.filter(function (k) { return want[k] !== undefined; });

      say(0, "measuring its stars and sky");
      var image = channels(v.image), P = shPrepare(image), count = 0;
      var psf = P.tileStars >= SH_PSF_STARS || !(P.fwhm > 0) ? 0 : Math.min(8, P.fwhm);
      function make(s) { return engine.make({ stars: s.stars, halos: s.halos, nebula: s.nebula, psf: psf }); }
      function trial(s) {
         say(0.04 + 0.86 * Math.min(1, count++ / 16), "sharpening trial " + count + ", stars " + s.stars + ", halos " + s.halos + ", nebula " + s.nebula);
         return trialOf(make(s), image, engine.name);
      }
      var few = P.fit.length < SH_MIN_STARS || P.sky.length < 3;
      var found = given.length == 3 && few
         ? { stars: want.stars, halos: want.halos, nebula: want.nebula, trials: [], warnings: ["too few stars or too little sky to measure"] }
         : shSearch(P, trial, want);
      if (!settings.reportOnly) {
         say(0.92, "sharpening");
         if (!make(found).executeOn(v)) throw new Error(engine.name + " failed");
      }
      return { changed: !settings.reportOnly, results: [{
         name: "Sharpening (" + engine.name + ")", seconds: (Date.now() - t0) / 1000, warnings: found.warnings,
         summary: "Sharpen Stars " + found.stars + ", Adjust Star Halos " + found.halos + ", Sharpen Nonstellar " + found.nebula,
         sharpen: { stars: found.stars, halos: found.halos, nebula: found.nebula, trials: found.trials, given: given,
                    before: { fwhm: P.fwhm, haze: P.haze }, floor: want.floor, applied: !settings.reportOnly,
                    psf: psf ? psf.toFixed(2) + " pixels, as measured" : "automatic", tileStars: P.tileStars }
      }] };
   }
};
