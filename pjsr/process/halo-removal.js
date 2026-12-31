// process/halo-removal.js — the process that takes the wide halos of very bright stars out of a linear image, and the
// stars with them (found and measured by ../halos.js). What it took out is kept with the image, in HALOS_PROPERTY,
// for star removal to smooth the speckles left there. See core.js for how a process is run.

var HR_NEAR = 30;             // a star is looked for this near a place that was given

PROCESSES["halo-removal"] = {
   needs: function () { return {}; },
   run: function (w, target, settings, say) {
      var t0 = Date.now(), v = w.mainView, before = workDone(v), notes = [], warnings = [];
      requireLinear(v.image);
      if (before.stars) throw new Error("the stars have been taken out of this image already; halos must go before them");
      if (before.sharpen || before.denoise)
         warnings.push((before.sharpen || before.denoise) + " has been run on this image already; this works best before it");
      function place(s) { return "x " + Math.round(s.x) + ", y " + Math.round(s.y); }
      function levels(a) { return a.map(function (q) { return Math.round(1e6 * q); }).join(" / "); }

      say(0, "looking for halos");
      var image = channels(v.image), noise = image.data.map(function (a) { return haLevel(a, image.w).noise; }), stars;
      if (settings.at)
         stars = settings.at.split(";").map(function (p) {
            var xy = p.split(",").map(Number);
            if (!(xy[0] < image.w && xy[1] < image.h)) throw new Error("the image has no place " + p.trim() + ": it is " + image.w + " x " + image.h + " pixels");
            return hlStar(image, xy[0], xy[1], HR_NEAR);
         }).filter(function (s, i, all) {   // two places by one star
            return !all.slice(0, i).some(function (o) { return Math.hypot(o.x - s.x, o.y - s.y) < HR_NEAR; });
         });
      else stars = hlFind(image, noise);

      say(0.2, "measuring and taking out " + stars.length + " halo" + (stars.length == 1 ? "" : "s"));
      var found = hlRemove(image, stars, noise), n = found.done.length, names = image.data.length == 3 ? "red / green / blue, " : "";
      found.done.forEach(function (m) {
         notes.push("star at " + place(m) + ": halo out to " + m.outer + " pixels, star's core of " + m.core + " pixels filled in");
         notes.push("  " + m.at + " pixels from it, " + names + "in millionths: " + levels(m.before) + " before, " +
                    levels(m.after) + " after; sky " + levels(m.sky));
      });
      found.left.forEach(function (m) { warnings.push("the star at " + place(m) + " is left as it is: " + m.why); });
      if (!stars.length) notes.push("no star has a halo that stands out clearly; places can be given with --at");
      else if (!settings.at)
         notes.push("to choose the stars yourself, change this list: --at \"" +
                    stars.map(function (s) { return Math.round(s.x) + "," + Math.round(s.y); }).join("; ") + "\"");
      var change = n > 0 && !settings.reportOnly;
      if (change) {
         say(0.9, "changing the image");
         putChannels(v, image.data, "Halo removal", { stars: found.done.map(function (m) { return Math.round(m.x) + "," + Math.round(m.y); }).join("; ") });
         var record = hlRecord(image, found.done), old = halosOut(v);
         if (old && old.w == record.w && old.h == record.h) {   // those taken out by an earlier run, but not this one's
            record.halos = old.halos.filter(function (o) {
               return !record.halos.some(function (m) { return Math.hypot(o.x - m.x, o.y - m.y) < HR_NEAR; });
            }).concat(record.halos);
         }
         keep(v, HALOS_PROPERTY, record);
      }
      return { changed: change, results: [{
         name: "Halo removal", seconds: (Date.now() - t0) / 1000, notes: notes, warnings: warnings,
         summary: n ? n + (n > 1 ? " halos" : " halo") + (change ? " taken out" : " could be taken out") : "no halo taken out" }] };
   }
};
