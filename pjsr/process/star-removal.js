// process/star-removal.js — the process that takes the stars out of a copy of an image: the image stays
// as it is, and the project gets IMAGE_starless and, if asked for, IMAGE_stars, which has the stars alone. See
// core.js for how a process is run.
//
// On a linear image the stars image is the image less the starless one, so adding the two gives the
// image back (but for places the tool made brighter, where the stars image is 0). On a stretched one the stars are unscreened, and screening gives it back.

var GLOW_STARS = 60;          // the brightest stars looked at for a glow left behind
var GLOW_SKY = 0.05;          // a glow this high, as a part of the sky level, shows
var GLOW_NEAR = 8, GLOW_FAR = 40;   // it is looked for between these distances, in pixels

// A copy of an image's window, with its header data, astrometric solution, properties and stretch on
// screen. A script can't copy the history: DONE_PROPERTY says what matters of it to pyx.
function copyWindow(w, id) {
   var v = w.mainView, image = v.image, n = image.numberOfNominalChannels;
   var c = new ImageWindow(image.width, image.height, n, 32, true, n == 3, id), to = c.mainView;
   to.beginProcess(UndoFlag.NoSwapFile);
   to.image.assign(image);
   to.endProcess();
   c.keywords = w.keywords;
   if (w.hasAstrometricSolution) c.copyAstrometricSolution(w);
   v.properties.forEach(function (p) {
      if (/^(PCL:SPFC|Instrument|Observation|Observer)/.test(p) && !to.hasProperty(p))
         to.setPropertyValue(p, v.propertyValue(p), v.propertyType(p), PropertyAttribute.Storable | PropertyAttribute.Permanent);
   });
   to.setPropertyValue(DONE_PROPERTY, JSON.stringify(workDone(v)), PropertyType.UTF8String, PropertyAttribute.Storable | PropertyAttribute.Permanent);
   to.stf = v.stf;
   return c;
}

// The bright stars that left a glow: how far the starless image rises towards each one's place, just
// outside its core, against what lies farther out. Returns [{ x, y, height }], height in sky levels.
function glows(image, starless) {
   var L = shMean(image), S = shMean(starless), w = image.w, h = image.h, sky = shMedian(S), out = [];
   shStars(L, w, h).sort(function (a, b) { return b.height - a.height; }).slice(0, GLOW_STARS).forEach(function (s) {
      if (s.x < GLOW_FAR || s.y < GLOW_FAR || s.x >= w - GLOW_FAR || s.y >= h - GLOW_FAR) return;
      var p = shProfile(S, w, s, GLOW_FAR);
      out.push({ x: s.x, y: s.y, height: (shMedian(p.slice(0, GLOW_NEAR + 1)) - shMedian(p.slice(-5))) / sky });
   });
   return out;
}

PROCESSES["star-removal"] = {
   needs: function () { return {}; },
   run: function (w, target, settings, say) {
      var t0 = Date.now(), v = w.mainView, engine = engineOf("stars", settings.engine), before = workDone(v);
      if (before.stars) throw new Error(before.stars + " has been run on this image already");
      var stretched = looksStretched(v.image), notes = [];
      say(0, "copying the image");
      var starless = copyWindow(w, freeId(v.id + "_starless")), made = [starless.mainView.id];
      say(0.1, "taking the stars out");
      if (!engine.make().executeOn(starless.mainView)) throw new Error(engine.name + " failed");
      notes.push(starless.mainView.id + ": the image without its stars");
      if (settings.starsImage) {
         say(0.6, "making the stars image");
         var stars = copyWindow(w, freeId(v.id + "_stars")), P = new PixelMath;
         made.push(stars.mainView.id);
         P.expression = stretched ? "($T - " + made[0] + ")/(1 - " + made[0] + ")" : "$T - " + made[0];
         P.useSingleExpression = true;
         P.createNewImage = false;
         P.rescale = false;
         P.truncate = true;
         if (!P.executeOn(stars.mainView)) throw new Error("PixelMath failed");
         before.stars = engine.name;   // so that this isn't run on the stars image
         stars.mainView.setPropertyValue(DONE_PROPERTY, JSON.stringify(before), PropertyType.UTF8String, PropertyAttribute.Storable | PropertyAttribute.Permanent);
         notes.push(made[1] + ": the stars alone; to put them back: " +
                    (stretched ? "~(~" + made[0] + "*~" + made[1] + ")" : made[0] + " + " + made[1]) + " in PixelMath");
      }
      say(0.75, "looking for glows left by bright stars");
      var found = glows(channels(v.image), channels(starless.mainView.image));
      var left = found.filter(function (g) { return g.height > GLOW_SKY; }).sort(function (a, b) { return b.height - a.height; });
      if (left.length)
         notes.push(left.length + " bright star" + (left.length > 1 ? "s" : "") + " left a glow; the strongest at " +
                    left.slice(0, 3).map(function (g) { return "x " + g.x + ", y " + g.y; }).join("; "));
      starless.show();
      if (stars) stars.show();
      return { changed: true, created: made, results: [{
         name: "Star removal (" + engine.name + ")", seconds: (Date.now() - t0) / 1000, notes: notes, warnings: [],
         summary: "added " + made.join(" and ") }] };
   }
};
