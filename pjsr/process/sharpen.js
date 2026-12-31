// process/sharpen.js — the process that sharpens an image, with the settings that suit it (found by
// ../sharpen.js). They are tried on copies of the image in memory; the image itself gets one run,
// with the settings chosen. Where halo removal has worked, it left speckles that BlurXTerminator takes for nebula
// and digs dark rings into: there the nebula is taken from a second run, without nebula sharpening.
// See core.js for how a process is run.

// The halos taken out of an image ({ w, h, data }, as it is before sharpening), or a warning if their places aren't
// known any more: { halos, warning }. record: from halosOut.
function halosToSpare(image, record, noise) {
   if (!record) return { halos: [] };
   if (record.w != image.w || record.h != image.h)
      return { halos: [], warning: "the image has been cropped or resized since halos were removed, so the nebula is sharpened there too: look for dark rings" };
   return { halos: record.halos.filter(function (m) { return hlIsOut(image, m, noise); }) };
}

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
      var notes = [];
      if (!settings.reportOnly) {
         say(0.9, "sharpening");
         if (!make(found).executeOn(v)) throw new Error(engine.name + " failed");
         var noise = image.data.map(function (a) { return haLevel(a, image.w).noise; });
         var spare = found.nebula > 0 ? halosToSpare(image, halosOut(v), noise) : { halos: [] }, n = spare.halos.length;
         if (spare.warning) found.warnings.push(spare.warning);
         if (n) {
            say(0.95, "leaving the nebula unsharpened where halos were removed");
            var plain = trialOf(make({ stars: found.stars, halos: found.halos, nebula: 0 }), image, engine.name).data;
            var share = hlShare(image.w, image.h, spare.halos, noise), sharp = channels(v.image).data;
            sharp.forEach(function (a, c) {
               for (var i = 0; i < a.length; ++i) if (share[i]) a[i] += (plain[c][i] - a[i]) * share[i];
            });
            putChannels(v, sharp, "Leave the nebula unsharpened where halos were removed", { halos: n });
            notes.push("the nebula is left unsharpened where " + (n > 1 ? n + " halos were" : "a halo was") + " removed");
         }
      }
      return { changed: !settings.reportOnly, results: [{
         name: "Sharpening (" + engine.name + ")", seconds: (Date.now() - t0) / 1000, notes: notes, warnings: found.warnings,
         summary: "Sharpen Stars " + found.stars + ", Adjust Star Halos " + found.halos + ", Sharpen Nonstellar " + found.nebula,
         sharpen: { stars: found.stars, halos: found.halos, nebula: found.nebula, trials: found.trials, given: given,
                    before: { fwhm: P.fwhm, haze: P.haze }, floor: want.floor, applied: !settings.reportOnly,
                    psf: psf ? psf.toFixed(2) + " pixels, as measured" : "automatic", tileStars: P.tileStars }
      }] };
   }
};
